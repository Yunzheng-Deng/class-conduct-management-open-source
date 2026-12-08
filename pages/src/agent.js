import {attendancePeriodKey} from '../public/attendance-time.js';
import {SUPPORTED_PROTOCOLS,createMcpHandler} from './mcp-core.js';

const prefix='/api/agent/v1';
const previewMinutes=15;
const maxOperations=12;
const permanentExpiry='9999-12-31T23:59:59.999Z';
const classBindings={'10001':'DB','10002':'DB_10002'};
export const isAgentClass=number=>Object.hasOwn(classBindings,number);
const canWriteAgent=user=>['admin','cadre','advisor'].includes(user.role)&&!user.must_change_password;
const reads={
  '/context':[],
  '/semesters':[],
  '/students':['semester','student'],
  '/scores':['semester','student','date','from','to','status','page'],
  '/attendance':['semester','student','date','from','to','kind','status','page']
};

export function createAgentRoutes({
  stmt,first,all,fail,json,clean,date,body,digest,now,hours,uuid,hex,current,writeSemester,
  publicUser,semesterRows,roster,summary,records,attendance,prepareAddRecords,prepareChangeRecord,
  recordWriter,staff,advisorAccount,audit
}){
  function fields(data,allowed){
    if(!data||typeof data!=='object'||Array.isArray(data))fail(400,'提交格式无效');
    for(const key of Object.keys(data))if(!allowed.includes(key))fail(400,`不支持字段 ${key}`);
  }

  async function advisorGrant(db,env,classNumber,advisorId,recoverUser=null){
    const sameDb=db===(env.ADVISOR_DB||env.DB);
    const hasTable=await first(db,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='advisor_class_grants'",[]);
    if(!hasTable)return {sameDb,required:true,grant:null};
    const row=await first(db,'SELECT grant_version,active,updated_at FROM advisor_class_grants WHERE class_number=? AND advisor_id=?',[classNumber,advisorId]);
    if(row&&row.active===0&&row.updated_at&&row.grant_version==='rotating:'+row.updated_at
        &&recoverUser&&!recoverUser.must_change_password&&recoverUser.updated_at&&recoverUser.updated_at>=row.updated_at){
      const nextVersion=uuid(),reopenAt=now();
      const healed=await stmt(db,'UPDATE advisor_class_grants SET active=1,grant_version=?,updated_at=? WHERE class_number=? AND advisor_id=? AND active=0 AND grant_version=? AND updated_at=?',
        [nextVersion,reopenAt,classNumber,advisorId,row.grant_version,row.updated_at]).run();
      if(healed.meta.changes)return {sameDb,required:true,grant:{grant_version:nextVersion,active:1}};
      const fresh=await first(db,'SELECT grant_version,active,updated_at FROM advisor_class_grants WHERE class_number=? AND advisor_id=?',[classNumber,advisorId]);
      return {sameDb,required:true,grant:fresh&&fresh.active===1&&fresh.grant_version?fresh:null};
    }
    return {sameDb,required:true,grant:row&&row.active===1&&row.grant_version?row:null};
  }
  async function tokenFingerprint(user,grantInfo){
    return digest(user.password_hash+(grantInfo?.grant?':grant:'+grantInfo.grant.grant_version:''));
  }
  async function historyCutoffs(db,accountId){
    const [auditRow,hasCadreLogs]=await Promise.all([
      first(db,`SELECT
        MAX(CASE WHEN action IN ('status','reset','password_change') THEN operated_at END) AS all_ts,
        MAX(CASE WHEN action='role' AND (json_extract(after_data,'$.role')='student' OR json_extract(before_data,'$.role')='student') THEN operated_at END) AS write_ts
        FROM audit_logs WHERE entity_type='user' AND entity_id=?`,[accountId]),
      first(db,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='cadre_management_logs'",[])
    ]);
    let writeTs=auditRow?.write_ts||null;
    if(hasCadreLogs){
      const cadreRow=await first(db,`SELECT MAX(c.operated_at) AS ts FROM cadre_management_logs c
        WHERE EXISTS(SELECT 1 FROM json_each(c.after_data) j WHERE json_extract(j.value,'$.id')=? AND json_extract(j.value,'$.role')='student')
          OR EXISTS(SELECT 1 FROM json_each(c.before_data) j WHERE json_extract(j.value,'$.id')=? AND json_extract(j.value,'$.role')='student')`,[accountId,accountId]);
      if(cadreRow?.ts&&(!writeTs||cadreRow.ts>writeTs))writeTs=cadreRow.ts;
    }
    return {allTs:auditRow?.all_ts||null,writeTs};
  }
  function isSuperseded(token,cutoffs){
    if(cutoffs.allTs&&cutoffs.allTs>=token.created_at)return true;
    if(token.scope==='write'&&cutoffs.writeTs&&cutoffs.writeTs>=token.created_at)return true;
    return false;
  }

  async function manageTokens(request,env,db,user,url){
    const requestedClasses=url.searchParams.getAll('class');
    if(!isAgentClass(user.classNumber)||requestedClasses.length>1||requestedClasses.some(number=>number!==user.classNumber))
      fail(403,'本账号未授权访问该班级');
    const accountType=user.role==='advisor'?'advisor':'class';
    const owner=[user.classNumber,accountType,user.id];
    const t=now();
    const grantInfo=accountType==='advisor'?await advisorGrant(db,env,user.classNumber,user.id,user):null;
    if(grantInfo?.required&&!grantInfo.grant)fail(403,'当前班库尚未配置有效的导员本地授权');
    const fingerprint=await tokenFingerprint(user,grantInfo);
    if(request.method==='GET'){
      const [rows,cutoffs]=await Promise.all([
        all(db,`SELECT id,label,scope,created_at,expires_at FROM agent_tokens
          WHERE class_number=? AND account_type=? AND account_id=? AND revoked_at IS NULL AND expires_at>?
            AND password_fingerprint=? ORDER BY created_at DESC,id`,[...owner,t,fingerprint]),
        accountType==='class'?historyCutoffs(db,user.id):Promise.resolve({allTs:null,writeTs:null})
      ]);
      const activeRows=accountType==='class'?rows.filter(row=>!isSuperseded(row,cutoffs)):rows;
      return json({rows:activeRows.map(row=>({...row,permanent:row.expires_at===permanentExpiry})),writeAllowed:canWriteAgent(user)});
    }
    const data=await body(request);
    if(data.action==='revoke'){
      fields(data,['action','id']);
      const result=await stmt(db,`UPDATE agent_tokens SET revoked_at=COALESCE(revoked_at,?)
        WHERE id=? AND class_number=? AND account_type=? AND account_id=?`,[t,clean(data.id,'令牌ID',80),...owner]).run();
      if(!result.meta.changes)fail(404,'令牌不存在');
      return json({saved:true});
    }
    fields(data,['action','label','scope','days']);
    if(data.action!=='issue')fail(400,'未知令牌操作');
    const label=clean(data.label,'名称',60);
    const scope=canWriteAgent(user)?'write':'read';
    if(Object.hasOwn(data,'scope')&&data.scope!==scope)fail(403,'该账号的令牌权限由系统分配');
    const permanent=data.days===null;
    if(!permanent&&(!Number.isInteger(data.days)||data.days<1||data.days>30))fail(400,'有效期须为1至30天或永久');
    const id=uuid(),expiresAt=permanent?permanentExpiry:hours(data.days*24);
    const cutoffs=accountType==='class'?await historyCutoffs(db,user.id):{allTs:null,writeTs:null};
    const floor=[user.updated_at,cutoffs.allTs,cutoffs.writeTs].filter(Boolean).sort().at(-1);
    const createdAt=floor&&t<=floor?new Date(Date.parse(floor)+1).toISOString():t;
    const token=`conduct_v1_${user.classNumber}_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
    const guards=[],guardArgs=[];
    if(accountType==='class'){
      guards.push(`EXISTS(SELECT 1 FROM users u WHERE u.id=? AND u.status='enabled' AND u.must_change_password=0 AND u.password_hash=? AND u.updated_at=? AND (?='read' OR u.role IN ('admin','cadre')))`);
      guardArgs.push(user.id,user.password_hash,user.updated_at,scope);
    }else{
      if(grantInfo.sameDb){
        guards.push(`EXISTS(SELECT 1 FROM advisor_accounts a JOIN advisor_classes c ON c.advisor_id=a.id WHERE a.id=? AND c.class_number=? AND a.status='enabled' AND a.must_change_password=0 AND a.password_hash=? AND a.updated_at=?)`);
        guardArgs.push(user.id,user.classNumber,user.password_hash,user.updated_at);
      }
      guards.push(`EXISTS(SELECT 1 FROM advisor_class_grants g WHERE g.class_number=? AND g.advisor_id=? AND g.active=1 AND g.grant_version=?)`);
      guardArgs.push(user.classNumber,user.id,grantInfo.grant.grant_version);
    }
    const inserted=await stmt(db,`INSERT INTO agent_tokens
      (id,class_number,account_type,account_id,token_hash,password_fingerprint,label,scope,created_at,expires_at)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${guards.join(' AND ')}`,[
      id,...owner,await digest(token),fingerprint,label,scope,createdAt,expiresAt,...guardArgs
    ]).run();
    if(!inserted.meta.changes)fail(401,'账号权限或状态已变更，请重新登录后再签发');
    return json({id,label,scope,expiresAt,permanent,token},201);
  }

  async function authenticate(request,env,requestedClass){
    const match=/^Bearer (conduct_v1_(\d{5})_[0-9a-f]{64})$/i.exec(request.headers.get('authorization')||'');
    if(!match)fail(401,'请提供有效的个人接入令牌');
    const [,secret,classNumber]=match;
    if(!isAgentClass(classNumber)||(requestedClass!==null&&requestedClass!==classNumber))
      fail(403,'此令牌仅可访问签发班级');
    const db=env[classBindings[classNumber]];
    if(!db)fail(503,'所选班级的数据尚未配置');
    const token=await first(db,`SELECT * FROM agent_tokens WHERE token_hash=? AND class_number=?
      AND revoked_at IS NULL AND expires_at>?`,[await digest(secret),classNumber,now()]);
    if(!token)fail(401,'令牌无效、已过期或已撤销');
    const user=token.account_type==='advisor'?await advisorAccount(env,token.account_id,classNumber)
      : await first(db,`SELECT u.*,s.name,s.student_no FROM users u JOIN students s ON s.id=u.student_id
        WHERE u.id=? AND u.status='enabled'`,[token.account_id]);
    const grantInfo=token.account_type==='advisor'?await advisorGrant(db,env,classNumber,token.account_id):null;
    const cutoffs=token.account_type==='class'?await historyCutoffs(db,token.account_id):null;
    if(!user||user.must_change_password||(grantInfo?.required&&!grantInfo.grant)||await tokenFingerprint(user,grantInfo)!==token.password_fingerprint||(cutoffs&&isSuperseded(token,cutoffs)))
      fail(401,'账号权限或密码已变更，令牌已失效');
    return {db,token,grantInfo,user:{...user,classNumber}};
  }

  function writeAccess(token,user){
    if(token.scope!=='write'||!canWriteAgent(user))fail(403,'当前令牌或账号没有写入权限');
  }
  function queryParams(url,allowed){
    const params=new URLSearchParams(url.search);
    for(const key of new Set(params.keys())){
      if(key!=='class'&&!allowed.includes(key))fail(400,`不支持查询参数 ${key}`);
      if(key!=='student'&&params.getAll(key).length!==1)fail(400,`查询参数 ${key} 只能传一次`);
    }
    const day=params.get('date');
    if(params.has('date')){
      if(params.has('from')||params.has('to'))fail(400,'指定日期和日期范围不能同时使用');
      params.set('from',date(day));
      params.set('to',day);
    }
    for(const key of ['from','to'])if(params.has(key))date(params.get(key));
    if(params.has('from')&&params.has('to')&&params.get('from')>params.get('to'))fail(400,'开始日期不能晚于结束日期');
    if(params.has('page')&&!/^(?:[1-9]\d{0,4}|100000)$/.test(params.get('page')))fail(400,'页码须为1至100000的整数');
    for(const [key,values] of [['kind',['leave','absent','late']],['status',['valid','void']]]){
      if(params.has(key)&&!values.includes(params.get(key)))fail(400,`查询参数 ${key} 无效`);
    }
    return params;
  }
  async function read(path,db,user,params){
    if(path==='/context'||path==='/semesters'){
      const semesters=await semesterRows(db);
      if(path==='/semesters')return json({classNumber:user.classNumber,rows:semesters});
      return json({classNumber:user.classNumber,user:publicUser(user),currentSemesterId:semesters.find(s=>s.status==='current')?.id??null});
    }
    const semester=await current(db,params.has('semester')?clean(params.get('semester'),'学期ID',80):undefined);
    const selectors=params.getAll('student');
    if(selectors.length>47)fail(400,'最多按47个姓名或学号查询');
    const lookup=new Set(selectors.map(value=>clean(value,'姓名或学号',30)));
    const members=path==='/students'||lookup.size?await roster(db,user,semester):[];
    const selected=lookup.size?members.filter(row=>lookup.has(row.student_no)||lookup.has(row.name)):members;
    if(path==='/students')return json({classNumber:user.classNumber,semester,rows:selected});
    const ids=lookup.size?selected.map(row=>row.student_id):undefined;
    if(path==='/attendance')return json(await attendance.list(db,user,params,semester,ids));
    const [totals,detail]=await Promise.all([
      summary(db,user,semester.id,semester,ids),records(db,user,params,semester,ids)
    ]);
    return json({...detail,summary:totals.rows});
  }

  function duplicate(left,right){
    if(left.student.member_id!==right.student.member_id||left.after.date!==right.after.date||right.after.status!=='valid')return false;
    if(left.type===right.type){
      if(left.type==='score')return left.after.reason===right.after.reason;
      return left.after.kind===right.after.kind&&attendancePeriodKey(left.after.periods)===attendancePeriodKey(right.after.periods);
    }
    const attend=left.type==='attendance'?left.after:right.after;
    const score=left.type==='score'?left.after:right.after;
    return attend.deductionTenths>0&&score.reason===(attend.kind==='late'?'迟到':'旷课');
  }
  async function prepare(db,user,data,previewId){
    fields(data,['semesterId','operations']);
    if(!Array.isArray(data.operations)||data.operations.length<1||data.operations.length>maxOperations)
      fail(400,`每批须包含1至${maxOperations}条操作`);
    const semester=await current(db,clean(data.semesterId,'学期ID',80));
    writeSemester(semester);
    const members=new Map((await roster(db,user,semester)).map(member=>[member.member_id,member]));
    const actor=await recordWriter(db,user,staff,fail);
    const statements=[],changes=[],receiptRows=[],targets=new Set();
    for(const [index,operation] of data.operations.entries()){
      const row=index+1;
      try{
        const {type,action}=operation||{};
        if(!['attendance','score'].includes(type)||!['create','update','void'].includes(action))fail(400,'记录类型或操作无效');
        const creating=action==='create',editing=action!=='void';
        const content=type==='attendance'?['date','kind','timeText','periods','reason','deductionPoints']:['date','reason','points','source'];
        fields(operation,['type','action',...(creating?['memberId']:['id','version','explanation']),
          ...(editing?[...content,'confirmDuplicate']:[])]);
        if(Object.hasOwn(operation,'confirmDuplicate')&&typeof operation.confirmDuplicate!=='boolean')fail(400,'重复确认须为布尔值');
        if(type==='attendance'&&Object.hasOwn(operation,'timeText')&&Object.hasOwn(operation,'periods'))fail(400,'请选用一种课节表示');
        if(type==='score'&&creating&&(!Object.hasOwn(operation,'reason')||!Object.hasOwn(operation,'points')))fail(400,'请填写事由和分值');
        const input={...operation};
        if(creating){
          const memberId=clean(operation.memberId,'名单成员ID',80);
          if(!members.has(memberId))fail(400,'所选学生不属于本学期');
          input.memberIds=[memberId];
          input.submissionId=`agent:${previewId}:${row}`;
        }else{
          input.id=clean(operation.id,'记录ID',80);
          const key=type+':'+input.id;
          if(targets.has(key))fail(400,'同一条记录在一批中只能操作一次');
          targets.add(key);
        }
        const plan=type==='attendance'
          ? await (creating?attendance.prepareAdd(db,actor,input,semester):attendance.prepareChange(db,actor,input.id,input,semester))
          : await (creating?prepareAddRecords(db,actor,input,semester):prepareChangeRecord(db,actor,input.id,input,semester));
        const change=plan.changes[0];
        const visible={row,type,action,id:creating?null:change.id,student:members.get(change.memberId),
          before:change.before,after:change.after,deltaTenths:change.deltaTenths,
          ...(creating?{}:{explanation:operation.explanation.trim()}),confirmDuplicate:operation.confirmDuplicate===true};
        if(editing&&!visible.confirmDuplicate&&changes.some(previous=>duplicate(visible,previous)))fail(409,'本批含重复事项，请核对后重新预览',{code:'BATCH_DUPLICATE'});
        changes.push(visible);
        statements.push(...plan.statements);
        receiptRows.push({row,type,action,id:change.id,version:change.after.version,
          ...(type==='attendance'?{scoreId:change.scoreId}:{})});
      }catch(error){
        if(error.status)fail(error.status,error.message,{...error.extra,row});
        throw error;
      }
    }
    return {changes,statements,receiptRows};
  }

  async function preview(db,token,user,data){
    const id=uuid();
    const plan=await prepare(db,user,data,id);
    const t=now(),expiresAt=hours(previewMinutes/60);
    await db.batch([
      stmt(db,`DELETE FROM agent_previews WHERE
        (expires_at<=? AND NOT EXISTS(SELECT 1 FROM agent_receipts WHERE preview_id=agent_previews.id))
        OR token_id IN (SELECT id FROM agent_tokens WHERE expires_at<=? OR revoked_at IS NOT NULL)`,[t,t]),
      stmt(db,'INSERT INTO agent_previews (id,token_id,expires_at,operations,fingerprint) VALUES (?,?,?,?,?)',
        [id,token.id,expiresAt,JSON.stringify(data),await digest(JSON.stringify(plan.changes))])
    ]);
    return json({previewId:id,classNumber:user.classNumber,semesterId:data.semesterId,expiresAt,rows:plan.changes},201);
  }
  async function commit(request,env,db,token,user,data){
    fields(data,['previewId','confirmed']);
    if(data.confirmed!==true)fail(400,'提交前须明确确认写入预览',{code:'CONFIRMATION_REQUIRED'});
    const id=clean(data.previewId,'预览ID',80);
    const load=()=>first(db,`SELECT p.expires_at,p.operations,p.fingerprint,r.response FROM agent_previews p
      LEFT JOIN agent_receipts r ON r.preview_id=p.id WHERE p.id=? AND p.token_id=?`,[id,token.id]);
    const pending=await load();
    if(!pending)fail(404,'预览不存在或不属于当前令牌');
    if(pending.response)return json(JSON.parse(pending.response));
    if(pending.expires_at<=now())fail(409,'预览已过期，请重新预览',{code:'PREVIEW_EXPIRED'});
    try{
      const operations=JSON.parse(pending.operations);
      const plan=await prepare(db,user,operations,id);
      if(await digest(JSON.stringify(plan.changes))!==pending.fingerprint)fail(409,'预览内容已变化，请重新预览',{code:'STALE_PREVIEW'});
      const latest=await authenticate(request,env,user.classNumber);
      writeAccess(latest.token,latest.user);
      const actor=await recordWriter(db,latest.user,staff,fail);
      const isAdvisor=latest.user.role==='advisor';
      const latestGrant=latest.grantInfo;
      const latestFingerprint=await tokenFingerprint(latest.user,latestGrant);
      const receipt={previewId:id,classNumber:user.classNumber,semesterId:operations.semesterId,saved:plan.receiptRows.length,rows:plan.receiptRows};
      // The claim and business changes commit in one D1 transaction. A losing retry cannot write a second copy.
      const clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
      const extraGuards=[],guardArgs=[];
      if(!isAdvisor){
        extraGuards.push(`AND EXISTS(
              SELECT 1 FROM users u WHERE u.id=t.account_id AND u.status='enabled' AND u.must_change_password=0
                AND u.role IN ('admin','cadre') AND u.password_hash=?
            )`);
        guardArgs.push(latest.user.password_hash);
      }else{
        if(latestGrant.sameDb){
          extraGuards.push(`AND EXISTS(
              SELECT 1 FROM advisor_accounts a JOIN advisor_classes c ON c.advisor_id=a.id
              WHERE a.id=t.account_id AND c.class_number=t.class_number
                AND a.status='enabled' AND a.must_change_password=0 AND a.password_hash=?
            )`);
          guardArgs.push(latest.user.password_hash);
        }
        if(latestGrant.grant){
          extraGuards.push(`AND EXISTS(
              SELECT 1 FROM advisor_class_grants g
              WHERE g.class_number=t.class_number AND g.advisor_id=t.account_id
                AND g.active=1 AND g.grant_version=?
            )`);
          guardArgs.push(latestGrant.grant.grant_version);
        }
      }
      await db.batch([
        stmt(db,`INSERT INTO agent_receipts (preview_id,response) VALUES (?,(
          SELECT ? FROM agent_previews p JOIN agent_tokens t ON t.id=p.token_id
          WHERE p.id=? AND p.token_id=? AND p.expires_at>${clock} AND p.operations IS NOT NULL
            AND t.scope='write' AND t.revoked_at IS NULL AND t.expires_at>${clock}
            AND t.class_number=? AND t.account_type=? AND t.account_id=? AND t.password_fingerprint=?
            ${extraGuards.join('\n')}
        ))`,[id,JSON.stringify(receipt),id,token.id,user.classNumber,isAdvisor?'advisor':'class',latest.user.id,
          latestFingerprint,...guardArgs]),
        ...plan.statements,
        audit(db,actor,'agent_batch',id,'agent_batch',null,{...receipt,operator:{id:latest.user.id,role:latest.user.role,name:latest.user.name}},'接入程序确认写入',null,operations.semesterId),
        stmt(db,'UPDATE agent_previews SET operations=NULL,fingerprint=NULL WHERE id=?',[id])
      ]);
      return json(receipt);
    }catch(error){
      if(error.status===401||error.status===403)throw error;
      const saved=await load();
      if(saved?.response)return json(JSON.parse(saved.response));
      if(String(error.message).includes('agent_receipts.response')){
        const latest=await authenticate(request,env,user.classNumber);
        writeAccess(latest.token,latest.user);
        fail(409,'预览已失效，请重新预览',{code:'PREVIEW_EXPIRED'});
      }
      throw error;
    }
  }
  async function readJsonRpcBody(request){
    if(!request.headers.get('content-type')?.toLowerCase().includes('application/json'))fail(415,'请求需要JSON格式');
    const maxBody=180000;
    if(Number(request.headers.get('content-length')||0)>maxBody)fail(413,'提交内容过大');
    const reader=request.body?.getReader();
    if(!reader)return {parseError:true};
    let length=0;const chunks=[];
    while(true){
      const {done,value}=await reader.read();if(done)break;
      length+=value.length;if(length>maxBody){await reader.cancel();fail(413,'提交内容过大');}
      chunks.push(value);
    }
    const buffer=new Uint8Array(length);let offset=0;
    for(const c of chunks){buffer.set(c,offset);offset+=c.length;}
    try{return {value:JSON.parse(new TextDecoder().decode(buffer))};}
    catch{return {parseError:true};}
  }
  async function handleMcpHttp(request,env,url){
    if(request.method!=='POST')return json({error:'不支持此请求方式'},405,{Allow:'POST'});
    const params=queryParams(url,[]);
    let auth;
    try{
      auth=await authenticate(request,env,params.get('class'));
    }catch(error){
      if(error?.status===401)return json({error:error.message,...error.extra},401,{'WWW-Authenticate':'Bearer'});
      throw error;
    }
    const {db,token,user}=auth;
    const rawHeaderVersion=request.headers.get('mcp-protocol-version');
    if(rawHeaderVersion!==null&&!SUPPORTED_PROTOCOLS.includes(rawHeaderVersion.trim())){
      return json({error:`不支持的 MCP 协议版本：${rawHeaderVersion.trim()||'空值'}`,supportedVersions:SUPPORTED_PROTOCOLS},400);
    }
    const headerVersion=rawHeaderVersion===null?SUPPORTED_PROTOCOLS[0]:rawHeaderVersion.trim();
    const parsed=await readJsonRpcBody(request);
    if(parsed.parseError){
      return json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}},400);
    }
    const payload=parsed.value;
    const mcp=createMcpHandler({
      invoke:async({path:subPath,query={},body:data})=>{
        const subUrl=new URL(url.origin+prefix+subPath);
        for(const [key,value] of Object.entries(query)){
          if(value===undefined||value===null||value==='')continue;
          for(const item of Array.isArray(value)?value:[value])subUrl.searchParams.append(key,String(item));
        }
        const isRead=Object.hasOwn(reads,subPath);
        try{
          const subParams=queryParams(subUrl,isRead?reads[subPath]:[]);
          if(subParams.has('class')&&subParams.get('class')!==user.classNumber)
            fail(403,'此令牌仅可访问签发班级');
          let response;
          if(isRead){
            response=await read(subPath,db,user,subParams);
          }else{
            writeAccess(token,user);
            response=subPath==='/preview'
              ? await preview(db,token,user,data)
              : await commit(request,env,db,token,user,data);
          }
          return {ok:response.ok,status:response.status,body:await response.json()};
        }catch(error){
          if(error?.status)return {ok:false,status:error.status,body:{error:error.message,...error.extra}};
          throw error;
        }
      }
    });
    const headersFor=version=>({'MCP-Protocol-Version':version||headerVersion});
    if(Array.isArray(payload)){
      if(!payload.length)return json({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid Request'}},400);
      const responses=[];
      let version=headerVersion;
      for(const item of payload){
        const out=await mcp.handleMessage(item);
        if(out){
          if(out.result?.protocolVersion)version=out.result.protocolVersion;
          responses.push(out);
        }
      }
      if(!responses.length)return new Response(null,{status:202,headers:headersFor(version)});
      return json(responses,200,headersFor(version));
    }
    const out=await mcp.handleMessage(payload);
    if(!out)return new Response(null,{status:202,headers:headersFor(headerVersion)});
    return json(out,200,headersFor(out.result?.protocolVersion||headerVersion));
  }
  async function api(request,env,url){
    const path=url.pathname.slice(prefix.length)||'/context';
    if(path==='/mcp')return handleMcpHttp(request,env,url);
    const isRead=Object.hasOwn(reads,path);
    if(!isRead&&path!=='/preview'&&path!=='/commit')fail(404,'接口不存在');
    if(request.method!==(isRead?'GET':'POST'))fail(405,'不支持此请求方式');
    const params=queryParams(url,isRead?reads[path]:[]);
    const {db,token,user}=await authenticate(request,env,params.get('class'));
    if(isRead)return read(path,db,user,params);
    writeAccess(token,user);
    const data=await body(request);
    return path==='/preview'?preview(db,token,user,data):commit(request,env,db,token,user,data);
  }
  return {api,manageTokens};
}
