const prefix='/api/agent/v1';
export const agentClassNumber='10001';
const reads={
  '/context':[],
  '/semesters':[],
  '/students':['semester','student'],
  '/scores':['semester','student','date','from','to','status','page'],
  '/attendance':['semester','student','date','from','to','kind','status','page']
};

export function createAgentRoutes({
  stmt,first,all,fail,json,clean,date,body,digest,now,hours,uuid,hex,current,
  publicUser,semesterRows,roster,summary,records,attendance,advisorAccount
}){
  function fields(data,allowed){
    if(!data||typeof data!=='object'||Array.isArray(data))fail(400,'提交格式无效');
    for(const key of Object.keys(data))if(!allowed.includes(key))fail(400,`不支持字段 ${key}`);
  }

  async function manageTokens(request,db,user,url){
    const requestedClasses=url.searchParams.getAll('class');
    if(user.classNumber!==agentClassNumber||requestedClasses.length>1||requestedClasses.some(number=>number!==agentClassNumber))
      fail(403,'接入程序仅可访问主班级');
    const accountType=user.role==='advisor'?'advisor':'class';
    const owner=[user.classNumber,accountType,user.id];
    const t=now();
    if(request.method==='GET'){
      const rows=await all(db,`SELECT id,label,scope,created_at,expires_at FROM agent_tokens
        WHERE class_number=? AND account_type=? AND account_id=? AND revoked_at IS NULL AND expires_at>?
          AND password_fingerprint=? ORDER BY created_at DESC,id`,[...owner,t,await digest(user.password_hash)]);
      return json({rows});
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
    if(data.scope!=='read')fail(403,'接入程序只允许签发只读令牌');
    if(!Number.isInteger(data.days)||data.days<1||data.days>30)fail(400,'有效期须为1至30天');
    const id=uuid(),expiresAt=hours(data.days*24);
    const token=`conduct_v1_${user.classNumber}_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
    await stmt(db,`INSERT INTO agent_tokens
      (id,class_number,account_type,account_id,token_hash,password_fingerprint,label,scope,created_at,expires_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,[id,...owner,await digest(token),await digest(user.password_hash),label,data.scope,t,expiresAt]).run();
    return json({id,label,scope:data.scope,expiresAt,token},201);
  }

  async function authenticate(request,env){
    const match=/^Bearer (conduct_v1_(\d{5})_[0-9a-f]{64})$/i.exec(request.headers.get('authorization')||'');
    if(!match)fail(401,'请提供有效的个人接入令牌');
    const [,secret,classNumber]=match;
    if(classNumber!==agentClassNumber)fail(403,'接入程序仅可访问主班级');
    const db=env.DB;
    const token=await first(db,`SELECT * FROM agent_tokens WHERE token_hash=? AND class_number=?
      AND revoked_at IS NULL AND expires_at>?`,[await digest(secret),classNumber,now()]);
    if(!token||token.scope!=='read')fail(401,'令牌已失效，请重新签发只读令牌');
    const user=token.account_type==='advisor'?await advisorAccount(env,token.account_id,classNumber)
      : await first(db,`SELECT u.*,s.name,s.student_no FROM users u JOIN students s ON s.id=u.student_id
        WHERE u.id=? AND u.status='enabled'`,[token.account_id]);
    if(!user||user.must_change_password||await digest(user.password_hash)!==token.password_fingerprint)
      fail(401,'账号权限或密码已变更，令牌已失效');
    return {db,user:{...user,classNumber}};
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

  async function api(request,env,url){
    const path=url.pathname.slice(prefix.length)||'/context';
    if(path==='/preview'||path==='/commit')fail(403,'接入程序仅供查询');
    if(!Object.hasOwn(reads,path))fail(404,'接口不存在');
    if(request.method!=='GET')fail(405,'不支持此请求方式');
    const params=queryParams(url,reads[path]);
    if(params.has('class')&&params.get('class')!==agentClassNumber)fail(403,'接入程序仅可访问主班级');
    const {db,user}=await authenticate(request,env);
    return read(path,db,user,params);
  }
  return {api,manageTokens};
}
