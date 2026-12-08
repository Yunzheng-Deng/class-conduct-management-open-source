import {strict as assert} from 'node:assert';
import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {onRequest} from '../functions/api/[[path]].js';
import {digest} from '../src/worker.js';
import {fixture,password,serve} from './fixture.mjs';

const origin='https://fixture.example';
const agent='/api/agent/v1';
const day='2026-10-12';
const run=promisify(execFile);

function client(env){
  return async (path,{cookie,token,data,status=200}={})=>{
    const response=await onRequest({env,request:new Request(origin+path,{
      method:data===undefined?'GET':'POST',
      headers:{...(cookie?{Cookie:cookie,Origin:origin,'X-Conduct-Request':'1'}:{}),
        ...(token?{Authorization:'Bearer '+token}:{}),
        ...(data!==undefined?{'Content-Type':'application/json'}:{})},
      body:data===undefined?undefined:JSON.stringify(data)
    })});
    const value=await response.json();
    assert.equal(response.status,status,JSON.stringify(value));
    return {value,response};
  };
}
async function login(call,studentNo){
  const {response}=await call('/api/login',{cookie:'logged_out=1',data:{studentNo,password}});
  return response.headers.get('set-cookie').split(';')[0];
}
async function issue(call,cookie,scope,params=''){
  const {value}=await call('/api/agent-tokens'+params,{cookie,status:201,data:{action:'issue',label:'本地验收',...(scope===undefined?{}:{scope}),days:7}});
  return value;
}
const late={type:'attendance',action:'create',memberId:'Acurrent-alpha',date:day,kind:'late',timeText:'上午第一大节',deductionPoints:2};
const leave={type:'attendance',action:'create',memberId:'Acurrent-beta',date:day,kind:'leave',periods:[3,4],reason:'测试请假'};
const manual={type:'score',action:'create',memberId:'Acurrent-beta',date:day,reason:'测试活动',points:5,source:'虚构活动'};
const operations=(...items)=>({semesterId:'Acurrent',operations:items});

test('主班级令牌可查询本班，学生只能查询本人',async t=>{
  const state=await fixture({upgrade:true});t.after(()=>state.close());
  const call=client(state.env);
  const cadre=await login(call,'A002'),student=await login(call,'A003');
  const first=await issue(call,cadre),own=await issue(call,student);
  assert.equal(first.scope,'write');
  assert.equal(own.scope,'read');
  assert(!JSON.stringify((await call('/api/agent-tokens',{cookie:cadre})).value).includes(first.token));
  const stored=state.env.DB.sqlite.prepare('SELECT token_hash FROM agent_tokens WHERE id=?').get(first.id);
  assert.equal(stored.token_hash,await digest(first.token));
  assert.equal((await call(agent+'/context?class=10001',{token:first.token})).value.classNumber,'10001');
  await call(agent+'/students',{cookie:cadre,status:401});
  await call(agent+'/students?class=10001&class=10002',{token:first.token,status:400});
  await call(agent+'/students?class=10002',{token:first.token,status:403});
  assert.deepEqual((await call(agent+'/students?student=B003',{token:first.token})).value.rows,[]);
  const everyone=(await call(agent+'/students',{token:first.token})).value.rows;
  assert.equal(everyone.length,5);
  const query=new URLSearchParams();
  query.append('student','测试甲');
  query.append('student','A004');
  const multiple=(await call(agent+'/students?'+query,{token:first.token})).value.rows;
  assert.deepEqual(multiple.map(r=>r.student_no),['A003','A004','A005']);
  assert.deepEqual((await call(agent+'/students?'+query,{token:own.token})).value.rows.map(r=>r.student_no),['A003']);
  assert.deepEqual((await call(agent+'/scores?student=A004',{token:own.token})).value.summary,[]);
  const ownScores=(await call(agent+'/scores',{token:own.token})).value;
  assert.deepEqual(ownScores.summary.map(r=>[r.student_no,r.total]),[['A003',2900]]);
  const all=(await call(agent+'/attendance',{token:first.token})).value;
  assert.deepEqual(all,(await call('/api/attendance',{cookie:cadre})).value);
  assert.deepEqual(all.totals,[{kind:'absent',records:2}]);
  assert.equal(all.count,0);
  const dated=(await call(agent+'/attendance?date='+day,{token:first.token})).value;
  assert.deepEqual(dated.totals,[]);
  const past=(await call(agent+'/attendance?semester=Apast',{token:first.token})).value;
  assert.deepEqual(past.totals,[{kind:'late',records:3}]);
  assert.deepEqual((await call(agent+'/semesters',{token:first.token})).value.rows.map(r=>r.status),['current','archived']);
  await call(agent+'/attendance?date=2026-02-30',{token:first.token,status:400});
  await call(agent+'/attendance?kind=all',{token:first.token,status:400});
  await call(agent+'/attendance?student=A003&from=2026-10-13&to='+day,{token:first.token,status:400});
});

test('两班班干部各自读写本班，导员分别签发且日志用本人姓名',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env);
  const first=await login(call,'A002'),second=await login(call,'B002'),admin=await login(call,'A001'),advisor=await login(call,'T-ADVISOR');
  const firstToken=await issue(call,first),secondToken=await issue(call,second),adminToken=await issue(call,admin);
  assert.equal(adminToken.scope,'write');
  for(const [cookie,other,data] of [[first,'10002',operations(late)],[second,'10001',{semesterId:'Bcurrent',operations:[{...late,memberId:'Bcurrent-alpha'}]}]]){
    const token=cookie===first?firstToken.token:secondToken.token;
    await call('/api/agent-tokens?class='+other,{cookie,status:403});
    await call(agent+'/students?class='+other,{token,status:403});
    await call(agent+'/preview?class='+other,{token,status:403,data});
    await call(agent+'/commit?class='+other,{token,status:403,data:{}});
    const foreign=cookie===first?'Bcurrent-alpha':'Acurrent-alpha';
    await call(agent+'/preview',{token,status:400,data:{...data,operations:[{...late,memberId:foreign}]}});
    const preview=(await call(agent+'/preview',{token,data,status:201})).value;
    await call(agent+'/commit',{token,data:{previewId:preview.previewId,confirmed:true}});
  }
  const delegatedA=await issue(call,advisor,'write','?class=10001');
  const delegatedB=await issue(call,advisor,'write','?class=10002');
  const token=delegatedB.token;
  await call(agent+'/context?class=10001',{token,status:403});
  const changes={semesterId:'Bcurrent',operations:[{...late,date:'2026-10-13',memberId:'Bcurrent-alpha'}]};
  const preview=(await call(agent+'/preview',{token,data:changes,status:201})).value;
  const saved=(await call(agent+'/commit',{token,data:{previewId:preview.previewId,confirmed:true}})).value;
  const target=saved.rows[0].id;
  const history=(await call('/api/attendance/'+target+'/history?class=10002',{cookie:advisor})).value;
  assert.equal(history.rows[0].operator_name_snapshot,'测试导员');
  const batch=state.env.DB_10002.sqlite.prepare("SELECT operator_name_snapshot,after_data FROM audit_logs WHERE entity_id=? AND action='agent_batch'").get(preview.previewId);
  assert.equal(batch.operator_name_snapshot,'测试导员');
  assert.equal(JSON.parse(batch.after_data).operator.id,'advisor');
  const update={type:'attendance',action:'update',id:target,version:1,date:'2026-10-13',kind:'absent',timeText:'复核',deductionPoints:4,explanation:'测试修改'};
  const revised=(await call(agent+'/preview',{token,status:201,data:{semesterId:'Bcurrent',operations:[update]}})).value;
  await call(agent+'/commit',{token,data:{previewId:revised.previewId,confirmed:true}});
  await call(agent+'/preview',{token,status:403,data:{semesterId:'Bcurrent',operations:[{type:'attendance',action:'void',id:target,version:2,explanation:'超出导员权限'}]}});
  state.env.DB.sqlite.prepare("DELETE FROM advisor_classes WHERE advisor_id='advisor' AND class_number='10002'").run();
  await call(agent+'/context',{token,status:401});
  await call(agent+'/context?class=10001',{token:delegatedA.token});
});

test('原网页登录和登记、Agent 批量登记、更正、作废、计分与审计共用一套记录',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env);
  const admin=await login(call,'A001'),cadre=await login(call,'A002');
  const {token}=await issue(call,cadre);
  const webData={semesterId:'Acurrent',memberIds:['Acurrent-alpha'],date:day,kind:'late',timeText:'网页第三节',deductionPoints:2,submissionId:'web-test'};
  await call('/api/attendance',{cookie:cadre,status:201,data:webData});
  assert.equal((await call('/api/attendance',{cookie:cadre,data:webData})).value.alreadySaved,true);
  const webScore={semesterId:'Acurrent',memberIds:['Acurrent-beta'],date:day,reason:'网页活动',points:3,submissionId:'web-score'};
  await call('/api/records',{cookie:cadre,status:201,data:webScore});
  assert.equal((await call('/api/records',{cookie:cadre,data:webScore})).value.alreadySaved,true);

  const before=(await call('/api/summary',{cookie:cadre})).value;
  const p=(await call(agent+'/preview',{token,status:201,data:operations(late,leave,manual)})).value;
  assert.deepEqual(p.rows.map(r=>[r.student.student_no,r.after.timeText??null,r.deltaTenths]),[
    ['A003','上午第一大节',-20],['A004','第3、4节',0],['A004',null,50]
  ]);
  assert.deepEqual((await call('/api/summary',{cookie:cadre})).value,before);
  const unconfirmed=(await call(agent+'/commit',{token,status:400,data:{previewId:p.previewId,confirmed:false}})).value;
  assert.equal(unconfirmed.code,'CONFIRMATION_REQUIRED');
  assert.deepEqual((await call('/api/summary',{cookie:cadre})).value,before);
  const commit={token,data:{previewId:p.previewId,confirmed:true}};
  const [first,retry]=await Promise.all([call(agent+'/commit',commit),call(agent+'/commit',commit)]);
  assert.deepEqual(first.value,retry.value);
  assert.equal(first.value.saved,3);
  const [lateResult,leaveResult,scoreResult]=first.value.rows;
  assert(lateResult.scoreId);
  assert.equal(leaveResult.scoreId,null);
  const agentAttendance=(await call(agent+'/attendance?student=A003&date='+day+'&kind=late&status=valid',{token})).value;
  const webAttendance=(await call(`/api/attendance?student=Aalpha&from=${day}&to=${day}&kind=late&status=valid`,{cookie:cadre})).value;
  assert.deepEqual(agentAttendance,webAttendance);
  assert.equal(agentAttendance.count,2);
  const {value:scores}=await call(agent+'/scores?student=A004',{token});
  const {value:webDetails}=await call('/api/records?student=Abeta',{cookie:cadre});
  assert.deepEqual(scores.rows,webDetails.rows);
  assert.equal(scores.summary[0].total,2980);

  const submit=async (...changes)=>{
    const {value:planned}=await call(agent+'/preview',{token,status:201,data:operations(...changes)});
    return (await call(agent+'/commit',{token,data:{previewId:planned.previewId,confirmed:true}})).value;
  };
  const updateLate={type:'attendance',action:'update',id:lateResult.id,version:1,date:day,kind:'absent',timeText:'下午一大节',deductionPoints:4,explanation:'核实为旷课'};
  const updateScore={type:'score',action:'update',id:scoreResult.id,version:1,date:day,reason:'测试活动核实',points:6,explanation:'复核分值'};
  await submit(updateLate,updateScore);
  const updated=(await call(agent+'/scores',{token})).value.rows.find(r=>r.id===lateResult.scoreId);
  assert.equal(updated.score_tenths,-40);
  assert.equal(updated.reason_name,'旷课');
  await call(agent+'/preview',{token,status:409,data:operations(updateLate)});
  await call(agent+'/preview',{token,status:409,data:operations({...updateScore,id:lateResult.scoreId,version:2})});
  const voidLate={type:'attendance',action:'void',id:lateResult.id,version:2,explanation:'记录作废核验'};
  const voidScore={type:'score',action:'void',id:scoreResult.id,version:2,explanation:'加分作废核验'};
  await submit(voidLate,voidScore);
  const final=(await call(agent+'/scores?status=void',{token})).value;
  assert.equal(final.rows.find(r=>r.id===lateResult.scoreId).status,'void');
  assert.equal(final.rows.find(r=>r.id===scoreResult.id).status,'void');
  assert.equal(final.summary.find(r=>r.student_no==='A003').total,2880);
  assert.equal(final.summary.find(r=>r.student_no==='A004').total,2930);
  const history=(await call('/api/attendance/'+lateResult.id+'/history',{cookie:cadre})).value.rows;
  assert.deepEqual(history.map(r=>r.action),['create','update','void']);
  assert.equal(JSON.parse(history[1].before_data).kind,'late');
  assert.equal(JSON.parse(history[1].after_data).deductionPoints,4);
  assert.equal(history[1].operation_reason,'核实为旷课');
  assert.equal(history[1].operator_name_snapshot,'测试班委');
  assert(Number.isFinite(Date.parse(history[1].operated_at)));
  const scoreAudit=(await call('/api/logs?student=Abeta',{cookie:admin})).value.rows.find(r=>r.entity_id===scoreResult.id&&r.action==='void');
  assert.equal(scoreAudit.operation_reason,'加分作废核验');
  assert.equal(scoreAudit.operator_id,'Acadre-user');
  assert.equal(JSON.parse(scoreAudit.before_data).status,'valid');
  assert.equal(JSON.parse(scoreAudit.after_data).status,'void');

  await call('/api/semesters',{cookie:admin,data:{action:'switch',name:'测试下一学期',startDate:'2027-02-01',endDate:'2027-07-31',explanation:'归档验收'}});
  assert.equal((await call(agent+'/attendance?semester=Acurrent',{token})).value.rows.length,3);
  await call(agent+'/preview',{token,status:409,data:operations(late)});
  assert.deepEqual((await call(agent+'/commit',commit)).value,first.value);
  const journal=state.env.DB.sqlite.prepare("SELECT operator_name_snapshot FROM audit_logs WHERE action='agent_batch'").all();
  assert.equal(journal.length,3);
  assert(journal.every(row=>row.operator_name_snapshot==='测试班委'));
});

test('无效行拒绝整批，事务中途失败回滚正式记录、分数、审计与回执',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env),cookie=await login(call,'A002'),{token}=await issue(call,cookie);
  const sqlite=state.env.DB.sqlite;
  const counts=()=>['attendance_records','score_records','audit_logs','agent_receipts'].map(table=>sqlite.prepare('SELECT COUNT(*) AS n FROM '+table).get().n);
  const original=counts();
  const invalid=(await call(agent+'/preview',{token,status:400,data:operations(late,{...leave,memberId:'Bcurrent-beta'})})).value;
  assert.equal(invalid.row,2);
  assert.deepEqual(counts(),original);
  const duplicate=(await call(agent+'/preview',{token,status:409,data:operations(late,late)})).value;
  assert.equal(duplicate.code,'BATCH_DUPLICATE');
  assert.deepEqual(counts(),original);

  const {value:planned}=await call(agent+'/preview',{token,status:201,data:operations(late,leave)});
  sqlite.exec("CREATE TRIGGER test_rollback BEFORE INSERT ON attendance_records WHEN NEW.kind='leave' BEGIN SELECT RAISE(ABORT,'TEST_ROLLBACK'); END");
  const data={previewId:planned.previewId,confirmed:true};
  await call(agent+'/commit',{token,data,status:500});
  assert.deepEqual(counts(),original);
  sqlite.exec('DROP TRIGGER test_rollback');
  assert.equal((await call(agent+'/commit',{token,data})).value.saved,2);
  assert.deepEqual(counts(),[2,1,4,1]);
});

test('过期、撤销、跨令牌提交和账号降级被拒绝，旧预览不能覆盖网页修改',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env),cadre=await login(call,'A002'),student=await login(call,'A003');
  const write=await issue(call,cadre),read=await issue(call,cadre),alternate=await issue(call,cadre);
  const sqlite=state.env.DB.sqlite;
  sqlite.prepare("UPDATE agent_tokens SET scope='read' WHERE id=?").run(read.id);
  await call('/api/agent-tokens',{cookie:student,status:403,data:{action:'issue',label:'测试',scope:'write',days:1}});
  await call('/api/agent-tokens',{cookie:student,status:404,data:{action:'revoke',id:write.id}});
  await call('/api/agent-tokens',{token:write.token,status:403,data:{action:'issue',label:'测试',scope:'write',days:1}});
  await call(agent+'/preview',{token:read.token,status:403,data:operations(late)});
  const token=write.token;
  const {value:p}=await call(agent+'/preview',{token,status:201,data:operations(late)});
  const confirmation={previewId:p.previewId,confirmed:true};
  await call(agent+'/commit',{token:alternate.token,status:404,data:confirmation});
  sqlite.prepare("UPDATE users SET role='student',office_name='' WHERE id='Acadre-user'").run();
  await call(agent+'/commit',{token,status:403,data:confirmation});
  sqlite.prepare("UPDATE users SET role='cadre',office_name='学习委员' WHERE id='Acadre-user'").run();
  const {value:result}=await call(agent+'/commit',{token,data:confirmation});
  const id=result.rows[0].id;
  const edit={type:'attendance',action:'update',id,version:1,date:day,kind:'late',timeText:'待确认的新时间',deductionPoints:2,explanation:'准备更正'};
  const {value:stale}=await call(agent+'/preview',{token,status:201,data:operations(edit)});
  await call('/api/attendance/'+id,{cookie:cadre,data:{...edit,timeText:'网页先更新'}});
  await call(agent+'/commit',{token,status:409,data:{previewId:stale.previewId,confirmed:true}});

  const {value:expiring}=await call(agent+'/preview',{token,status:201,data:operations(leave)});
  sqlite.prepare("UPDATE agent_previews SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(expiring.previewId);
  assert.equal((await call(agent+'/commit',{token,status:409,data:{previewId:expiring.previewId,confirmed:true}})).value.code,'PREVIEW_EXPIRED');
  sqlite.prepare("UPDATE agent_tokens SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(read.id);
  await call(agent+'/students',{token:read.token,status:401});
  await call('/api/agent-tokens',{cookie:cadre,data:{action:'revoke',id:write.id}});
  await call(agent+'/commit',{token,status:401,data:confirmation});
  await call('/api/password',{cookie:cadre,data:{oldPassword:password,newPassword:'Fictional-New-2026'}});
  await call(agent+'/students',{token:alternate.token,status:401});
});

test('Node CLI 通过 HTTP 查询、预览和确认，并返回稳定的回执',async t=>{
  const server=await serve();t.after(()=>server.close());
  const call=client(server.env),cookie=await login(call,'A002'),issued=await issue(call,cookie);
  const script=fileURLToPath(new URL('../tools/agent.mjs',import.meta.url));
  const env={...process.env,CONDUCT_AGENT_URL:server.url,CONDUCT_AGENT_TOKEN:issued.token};
  async function cli(args,input=''){
    const running=run(process.execPath,[script,...args],{env,timeout:15000});
    running.child.stdin.end(input);
    return JSON.parse((await running).stdout);
  }
  const roster=await cli(['students','--student','A003','--student','A004']);
  assert.equal(roster.rows.length,2);
  const {previewId}=await cli(['preview','--file','-'],JSON.stringify(operations(late,leave)));
  await assert.rejects(cli(['commit','--preview',previewId]),error=>error.code===1&&error.stderr.includes('--confirm'));
  assert.equal((await call('/api/attendance',{cookie})).value.count,0);
  const committed=await cli(['commit','--preview',previewId,'--confirm']);
  assert.equal(committed.saved,2);
  assert.deepEqual(await cli(['commit','--preview',previewId,'--confirm']),committed);
  assert.equal((await call('/api/attendance',{cookie})).value.count,2);
});


test('签发权限由角色决定，永久令牌可读取、限班、撤销和改密失效',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env),admin=await login(call,'A001'),student=await login(call,'A003');
  const data={action:'issue',label:'永久测试',days:null};
  await call('/api/agent-tokens',{cookie:admin,status:403,data:{...data,scope:'read'}});
  await call('/api/agent-tokens',{cookie:student,status:403,data:{...data,scope:'write'}});
  await call('/api/agent-tokens',{cookie:admin,status:400,data:{...data,days:0}});
  const permanent=(await call('/api/agent-tokens',{cookie:admin,status:201,data})).value;
  const finite=await issue(call,admin);
  assert.equal(permanent.scope,'write');
  assert.equal(permanent.permanent,true);
  assert.equal(permanent.expiresAt,'9999-12-31T23:59:59.999Z');
  assert.equal(finite.permanent,false);
  const rows=(await call('/api/agent-tokens',{cookie:admin})).value.rows;
  assert.equal(rows.find(row=>row.id===permanent.id).permanent,true);
  assert.equal(rows.find(row=>row.id===finite.id).permanent,false);
  await call(agent+'/students',{token:permanent.token});
  await call(agent+'/students?class=10002',{token:permanent.token,status:403});
  await call('/api/agent-tokens',{cookie:admin,data:{action:'revoke',id:permanent.id}});
  await call(agent+'/students',{token:permanent.token,status:401});
  const second=(await call('/api/agent-tokens',{cookie:admin,status:201,data})).value;
  await call('/api/password',{cookie:admin,data:{oldPassword:password,newPassword:'Revoked-Permanent-2026'}});
  await call(agent+'/students',{token:second.token,status:401});
});

test('等价课节（数字数组与文本）在批内、跨次提交及存量旧数据下均阻止重复扣分',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env),cadre=await login(call,'A002'),{token}=await issue(call,cadre);
  const numLate={type:'attendance',action:'create',memberId:'Acurrent-alpha',date:day,kind:'late',periods:[3,4],deductionPoints:2};
  const textLate={type:'attendance',action:'create',memberId:'Acurrent-alpha',date:day,kind:'late',timeText:'第3、4节',deductionPoints:2};
  const commaLate={type:'attendance',action:'create',memberId:'Acurrent-alpha',date:day,kind:'late',timeText:' 第3,4节 ',deductionPoints:2};

  // 1. 同一批内混用数字课节与等价文本
  const batchDup=(await call(agent+'/preview',{token,status:409,data:operations(numLate,textLate)})).value;
  assert.equal(batchDup.code,'BATCH_DUPLICATE');
  const batchDupComma=(await call(agent+'/preview',{token,status:409,data:operations(numLate,commaLate)})).value;
  assert.equal(batchDupComma.code,'BATCH_DUPLICATE');

  // 2. 先提交数字课节，再提交等价文本被拒且只扣一次分
  const {value:p1}=await call(agent+'/preview',{token,status:201,data:operations(numLate)});
  await call(agent+'/commit',{token,data:{previewId:p1.previewId,confirmed:true}});
  const dupAfter=(await call(agent+'/preview',{token,status:409,data:operations(textLate)})).value;
  assert.equal(dupAfter.code,'ATTENDANCE_DUPLICATE');
  const dupAfterComma=(await call(agent+'/preview',{token,status:409,data:operations(commaLate)})).value;
  assert.equal(dupAfterComma.code,'ATTENDANCE_DUPLICATE');
  assert.equal((await call(agent+'/scores?student=A003',{token})).value.summary[0].total,2880);

  // 3. 模拟旧库中已存在的原始数字 JSON 数组 '[1,2]'，再提交文本 '第1、2节' 在应用层与触发器均被拒
  const legacyTime='2026-10-12T01:00:00.000Z';
  state.env.DB.sqlite.prepare(`INSERT INTO attendance_records
    (id,submission_id,semester_student_id,kind,occurred_on,periods,reason_text,status,version,created_by,created_at,updated_by,updated_at,voided_at,operation_reason,duplicate_confirmed,deduction_tenths)
    VALUES ('legacy-1','legacy-sub','Acurrent-beta','late',?,'[1,2]','','valid',1,'Acadre-user',?,'Acadre-user',?,NULL,'旧版导入',0,20)`).run(day,legacyTime,legacyTime);
  const legacyDup=(await call(agent+'/preview',{token,status:409,data:operations({
    type:'attendance',action:'create',memberId:'Acurrent-beta',date:day,kind:'late',timeText:'第1、2节',deductionPoints:2
  })})).value;
  assert.equal(legacyDup.code,'ATTENDANCE_DUPLICATE');
  assert.throws(()=>{
    state.env.DB.sqlite.prepare(`INSERT INTO attendance_records
      (id,submission_id,semester_student_id,kind,occurred_on,periods,reason_text,status,version,created_by,created_at,updated_by,updated_at,voided_at,operation_reason,duplicate_confirmed,deduction_tenths)
      VALUES ('legacy-2','legacy-sub-2','Acurrent-beta','late',?,'["第1、2节"]','','valid',1,'Acadre-user',?,'Acadre-user',?,NULL,'直插测试',0,20)`).run(day,legacyTime,legacyTime);
  },/ATTENDANCE_DUPLICATE/);
  assert.throws(()=>{
    state.env.DB.sqlite.prepare(`INSERT INTO attendance_records
      (id,submission_id,semester_student_id,kind,occurred_on,periods,reason_text,status,version,created_by,created_at,updated_by,updated_at,voided_at,operation_reason,duplicate_confirmed,deduction_tenths)
      VALUES ('legacy-3','legacy-sub-3','Acurrent-beta','late',?,'[" 第 2 , 1 节 "]','','valid',1,'Acadre-user',?,'Acadre-user',?,NULL,'逗号空格直插测试',0,20)`).run(day,legacyTime,legacyTime);
  },/ATTENDANCE_DUPLICATE/);

  // 4. 网页原文保留、跨版本幂等重试、历史 original_text 保留，且不误并 "第 1 2 节"
  const webNum={semesterId:'Acurrent',memberIds:['Acurrent-same'],date:day,kind:'late',periods:[1,2],deductionPoints:2,submissionId:'web-num-retry'};
  await call('/api/attendance',{cookie:cadre,status:201,data:webNum});
  assert.equal((await call('/api/attendance',{cookie:cadre,data:webNum})).value.alreadySaved,true);
  const literal={semesterId:'Acurrent',memberIds:['Acurrent-same'],date:'2026-10-13',kind:'leave',timeText:' 上午第一大节 ',reason:'身体不适',submissionId:'web-literal'};
  await call('/api/attendance',{cookie:cadre,status:201,data:literal});
  const savedLiteral=(await call('/api/attendance?student=Asame&from=2026-10-13&to=2026-10-13',{cookie:cadre})).value.rows[0];
  assert.deepEqual(savedLiteral.periods,[' 上午第一大节 ']);
  // 历史带 original_text 的数字课节，仅补说明并用等价文本 "第1、2节" 提交时应保留 original_text
  state.env.DB.sqlite.prepare(`INSERT INTO attendance_records
    (id,submission_id,semester_student_id,kind,occurred_on,periods,reason_text,status,version,created_by,created_at,updated_by,updated_at,voided_at,operation_reason,duplicate_confirmed,deduction_tenths,original_text)
    VALUES ('orig-1','orig-sub','Acurrent-same','late','2026-10-15','[1,2]','','valid',1,'Acadre-user',?,'Acadre-user',?,NULL,'旧版导入',0,20,'原始导入说明')`).run(legacyTime,legacyTime);
  await call('/api/attendance/orig-1',{cookie:cadre,data:{action:'update',version:1,date:'2026-10-15',kind:'late',timeText:'第1、2节',deductionPoints:2,explanation:'补充复核说明'}});
  assert.equal(state.env.DB.sqlite.prepare("SELECT original_text FROM attendance_records WHERE id='orig-1'").get().original_text,'原始导入说明');
  // "第 1 2 节"（无分隔符）不应被误合并为 "第12节"
  await call('/api/attendance',{cookie:cadre,status:201,data:{semesterId:'Acurrent',memberIds:['Acurrent-same'],date:'2026-10-14',kind:'late',timeText:'第12节',deductionPoints:2,submissionId:'p-12'}});
  await call('/api/attendance',{cookie:cadre,status:201,data:{semesterId:'Acurrent',memberIds:['Acurrent-same'],date:'2026-10-14',kind:'late',timeText:'第 1 2 节',deductionPoints:2,submissionId:'p-1-2'}});
});

test('旧库与新库并发恢复旧作废课节与等价新增：两种提交顺序均只落一条并只扣一次分',async t=>{
  for(const scenario of [
    {label:'旧触发器+旧数字数组恢复先于等价新增',oldTrigger:true,voidPeriods:'[1,2]',newPayload:{timeText:'第1、2节'},restoreFirst:true},
    {label:'旧触发器+旧数字数组新增先于恢复',oldTrigger:true,voidPeriods:'[1,2]',newPayload:{timeText:' 第 1 , 2 节 '},restoreFirst:false},
    {label:'新触发器+逗号空格文本恢复先于新增',oldTrigger:false,voidPeriods:'[" 第 1 , 2 节 "]',newPayload:{periods:[1,2]},restoreFirst:true},
    {label:'新触发器+逗号空格文本新增先于恢复',oldTrigger:false,voidPeriods:'[" 第 1 , 2 节 "]',newPayload:{periods:[1,2]},restoreFirst:false},
    {label:'旧触发器+不换行空格U+00A0恢复先于数字课节新增',oldTrigger:true,voidPeriods:'["第1、\u00a02节"]',newPayload:{periods:[1,2]},restoreFirst:true},
    {label:'旧触发器+不换行空格U+00A0数字课节新增先于恢复',oldTrigger:true,voidPeriods:'["第1、\u00a02节"]',newPayload:{periods:[1,2]},restoreFirst:false},
    {label:'新触发器+不换行空格U+00A0与EN空格恢复先于数字课节新增',oldTrigger:false,voidPeriods:'["\u00a0第\u20021、\u00a02\u3000节\u00a0"]',newPayload:{periods:[1,2]},restoreFirst:true}
  ]){
    await t.test(scenario.label,async t2=>{
      const state=await fixture();t2.after(()=>state.close());
      const call=client(state.env),admin=await login(call,'A001'),cadre=await login(call,'A002');
      if(scenario.oldTrigger){
        state.env.DB.sqlite.exec(`DROP TRIGGER attendance_insert_guard; DROP TRIGGER attendance_update_guard;
          CREATE TRIGGER attendance_insert_guard BEFORE INSERT ON attendance_records BEGIN
            SELECT CASE WHEN NEW.duplicate_confirmed=0 AND EXISTS(SELECT 1 FROM attendance_records r WHERE r.semester_student_id=NEW.semester_student_id AND r.occurred_on=NEW.occurred_on AND r.status='valid' AND r.kind=NEW.kind AND r.periods=NEW.periods) THEN RAISE(ABORT,'ATTENDANCE_DUPLICATE') END;
          END;
          CREATE TRIGGER attendance_update_guard BEFORE UPDATE ON attendance_records BEGIN
            SELECT CASE WHEN NEW.status='valid' AND NEW.duplicate_confirmed=0 AND EXISTS(SELECT 1 FROM attendance_records r WHERE r.id!=OLD.id AND r.semester_student_id=NEW.semester_student_id AND r.occurred_on=NEW.occurred_on AND r.status='valid' AND r.kind=NEW.kind AND r.periods=NEW.periods) THEN RAISE(ABORT,'ATTENDANCE_DUPLICATE') END;
          END;`);
      }
      const ts='2026-10-12T01:00:00.000Z';
      state.env.DB.sqlite.prepare(`INSERT INTO attendance_records
        (id,submission_id,semester_student_id,kind,occurred_on,periods,reason_text,status,version,created_by,created_at,updated_by,updated_at,voided_at,operation_reason,duplicate_confirmed,deduction_tenths)
        VALUES ('void-old','sub-old','Acurrent-alpha','late',?,?,'','valid',1,'Aadmin-user',?,'Aadmin-user',?,NULL,'初始',0,20)`).run(day,scenario.voidPeriods,ts,ts);
      await call('/api/attendance/void-old',{cookie:admin,data:{action:'void',version:1,explanation:'先作废'}});

      // 模拟两笔请求同时通过 warn() 后按指定顺序进入 db.batch()
      const origPrepare=state.env.DB.prepare.bind(state.env.DB);
      state.env.DB.prepare=sql=>{
        const prepared=origPrepare(sql);
        const origBind=prepared.bind.bind(prepared);
        prepared.bind=(...args)=>{const bound=origBind(...args);bound.__sql=sql;return bound;};
        prepared.__sql=sql;
        return prepared;
      };
      const origBatch=state.env.DB.batch.bind(state.env.DB);
      const pending=[];
      let barrierHit=0;
      state.env.DB.batch=async statements=>{
        const writeKind=statements.some(s=>s.__sql?.includes('UPDATE attendance_records'))?'restore'
          : statements.some(s=>s.__sql?.includes('INSERT INTO attendance_records'))?'create':null;
        if(writeKind){
          barrierHit++;
          if(pending.length===0){
            return new Promise((resolve,reject)=>pending.push({writeKind,statements,resolve,reject}));
          }
          const first=pending.pop();
          state.env.DB.batch=origBatch;
          state.env.DB.prepare=origPrepare;
          const runTx=async stmts=>origBatch(stmts);
          const second={writeKind,statements};
          const [winner,loser]=scenario.restoreFirst
            ? (first.writeKind==='restore'?[first,second]:[second,first])
            : (first.writeKind==='create'?[first,second]:[second,first]);
          const winRes=await runTx(winner.statements);
          let loseErr=null;
          try{await runTx(loser.statements);}catch(err){loseErr=err;}
          if(winner===first){first.resolve(winRes);if(loseErr)throw loseErr;return null;}
          if(loseErr)first.reject(loseErr);else first.resolve(null);
          return winRes;
        }
        return origBatch(statements);
      };

      const restoreReq=call('/api/attendance/void-old',{cookie:admin,status:scenario.restoreFirst?200:409,data:{action:'restore',version:2,explanation:'恢复旧记录'}});
      const createReq=call('/api/attendance',{cookie:cadre,status:scenario.restoreFirst?409:201,data:{
        semesterId:'Acurrent',memberIds:['Acurrent-alpha'],date:day,kind:'late',...scenario.newPayload,deductionPoints:2,submissionId:'race-create'
      }});
      const [rRestore,rCreate]=await Promise.all([restoreReq,createReq]);
      assert.equal(barrierHit,2,'两笔并发请求均须真正到达 db.batch 竞争点');
      const failed=scenario.restoreFirst?rCreate.value:rRestore.value;
      assert.equal(failed.code,'ATTENDANCE_DUPLICATE');
      assert.equal(state.env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM attendance_records WHERE status='valid'").get().n,1);
      assert.equal(state.env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM score_records WHERE status='valid'").get().n,1);
      assert.equal((await call('/api/summary',{cookie:admin})).value.rows.find(r=>r.student_no==='A003').total,2880);
    });
  }
});

test('账号停用重启用与班干降级后，旧永久令牌保持永久失效不复活',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env),admin=await login(call,'A001'),cadre=await login(call,'A002'),advisor=await login(call,'T-ADVISOR');
  const perm=(await call('/api/agent-tokens',{cookie:cadre,status:201,data:{action:'issue',label:'永久班委',days:null}})).value;
  await call(agent+'/students',{token:perm.token});

  // 停用账号 -> 401；重新启用 -> 旧永久令牌仍为 401，不能复活读写
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'status',status:'disabled',explanation:'停用核验'}});
  await call(agent+'/students',{token:perm.token,status:401});
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'status',status:'enabled',explanation:'恢复核验'}});
  await call(agent+'/students',{token:perm.token,status:401});
  await call(agent+'/preview',{token:perm.token,status:401,data:operations(late)});

  // 重新登录签发新令牌后降级为学生再恢复班干 -> 旧写令牌仍永久失效
  const cadre2=await login(call,'A002');
  const perm2=(await call('/api/agent-tokens',{cookie:cadre2,status:201,data:{action:'issue',label:'降级测试',days:null}})).value;
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'role',role:'student'}});
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'role',role:'cadre',officeName:'学习委员'}});
  await call(agent+'/preview',{token:perm2.token,status:401,data:operations(late)});

  // 导员通过 /api/cadres/manage 降级班委 -> 旧写令牌同样永久失效
  const perm3=(await call('/api/agent-tokens',{cookie:cadre2,status:201,data:{action:'issue',label:'导员降级测试',days:null}})).value;
  const currentCadres=(await call('/api/cadres?class=10001',{cookie:advisor})).value.rows;
  const cadreRow=currentCadres.find(row=>row.id==='Acadre-user');
  await call('/api/cadres/manage?class=10001',{cookie:advisor,data:{
    targetId:'Acadre-user',role:'student',submissionId:'demote-test-1',versions:{'Acadre-user':cadreRow.updated_at}
  }});
  await call(agent+'/preview',{token:perm3.token,status:401,data:operations(late)});

  // 模拟补丁部署前已停用/已降级的存量旧永久令牌：补丁上线后恢复启用或重新升为班干，旧令牌同样被补偿撤销
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'role',role:'cadre',officeName:'学习委员'}});
  const cadre3=await login(call,'A002');
  const prePatchDisabled=(await call('/api/agent-tokens',{cookie:cadre3,status:201,data:{action:'issue',label:'升级前停用',days:null}})).value;
  state.env.DB.sqlite.prepare("UPDATE users SET status='disabled' WHERE id='Acadre-user'").run();
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'status',status:'enabled',explanation:'补丁后恢复'}});
  await call(agent+'/students',{token:prePatchDisabled.token,status:401});

  const cadre4=await login(call,'A002');
  const prePatchDemoted=(await call('/api/agent-tokens',{cookie:cadre4,status:201,data:{action:'issue',label:'升级前降级',days:null}})).value;
  state.env.DB.sqlite.prepare("UPDATE users SET role='student',office_name='' WHERE id='Acadre-user'").run();
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'role',role:'cadre',officeName:'学习委员'}});
  await call(agent+'/preview',{token:prePatchDemoted.token,status:401,data:operations(late)});

  // 在途签发竞态：鉴权通过后、INSERT INTO agent_tokens 前账号被停用 -> 签发原子失败且不落表
  const cadre5=await login(call,'A002');
  const origPrepare=state.env.DB.prepare.bind(state.env.DB);
  let raced=false;
  state.env.DB.prepare=sql=>{
    if(!raced&&sql.includes('INSERT INTO agent_tokens')){
      raced=true;
      state.env.DB.sqlite.prepare("UPDATE users SET status='disabled',updated_at='2099-01-01T00:00:00.000Z' WHERE id='Acadre-user'").run();
    }
    return origPrepare(sql);
  };
  await call('/api/agent-tokens',{cookie:cadre5,status:401,data:{action:'issue',label:'在途签发',days:null}});
  state.env.DB.prepare=origPrepare;
  assert.equal(raced,true);
  assert.equal(state.env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM agent_tokens WHERE label='在途签发'").get().n,0);

  // 模拟升级前已完成「停用→启用」和「降级→晋升」但 revoked_at 仍为 NULL 的历史旧永久令牌
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'status',status:'enabled',explanation:'测历史回填先启用'}});
  const cadre6=await login(call,'A002');
  const histTok=(await call('/api/agent-tokens',{cookie:cadre6,status:201,data:{action:'issue',label:'历史停用再启用',days:null}})).value;
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'status',status:'disabled',explanation:'模拟旧版停用'}});
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'status',status:'enabled',explanation:'模拟旧版再启用'}});
  // 人为清空 revoked_at 模拟旧版未写入 revoked_at 的存量库状态
  state.env.DB.sqlite.prepare('UPDATE agent_tokens SET revoked_at=NULL WHERE id=?').run(histTok.id);
  const cadre7=await login(call,'A002');
  assert.equal((await call('/api/agent-tokens',{cookie:cadre7})).value.rows.some(r=>r.id===histTok.id),false);
  await call(agent+'/students',{token:histTok.token,status:401});
  // 同理模拟旧版「降级→晋升」后 revoked_at 仍为 NULL
  const histDemoteTok=(await call('/api/agent-tokens',{cookie:cadre7,status:201,data:{action:'issue',label:'历史降级再晋升',days:null}})).value;
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'role',role:'student'}});
  await call('/api/users/Acadre-user',{cookie:admin,data:{action:'role',role:'cadre',officeName:'学习委员'}});
  state.env.DB.sqlite.prepare('UPDATE agent_tokens SET revoked_at=NULL WHERE id=?').run(histDemoteTok.id);
  assert.equal((await call('/api/agent-tokens',{cookie:cadre7})).value.rows.some(r=>r.id===histDemoteTok.id),false);
  await call(agent+'/preview',{token:histDemoteTok.token,status:401,data:operations(late)});
  // 跑迁移 SQL：旧历史令牌全部回填 revoked_at，且之后新签发的同毫秒令牌保持有效
  const freshAfter=(await call('/api/agent-tokens',{cookie:cadre7,status:201,data:{action:'issue',label:'恢复后新令牌',days:null}})).value;
  const migrationSql=await readFile(new URL('../agent-api-schema.sql',import.meta.url),'utf8');
  state.env.DB.sqlite.exec(migrationSql);
  assert(state.env.DB.sqlite.prepare('SELECT revoked_at FROM agent_tokens WHERE id=?').get(histTok.id).revoked_at);
  assert(state.env.DB.sqlite.prepare('SELECT revoked_at FROM agent_tokens WHERE id=?').get(histDemoteTok.id).revoked_at);
  assert.equal(state.env.DB.sqlite.prepare('SELECT revoked_at FROM agent_tokens WHERE id=?').get(freshAfter.id).revoked_at,null);
  await call(agent+'/students',{token:freshAfter.token});

  // 时钟漂移回归：即便审计时间比 users.updated_at 晚 5ms，立即签发的新令牌仍可用且重跑迁移不被误撤
  const futureAudit=new Date(Date.now()+5000).toISOString();
  state.env.DB.sqlite.prepare("INSERT INTO audit_logs VALUES ('skew-1','user','Acadre-user',NULL,'Acadre','status','{\"status\":\"disabled\"}','{\"status\":\"enabled\"}','Aadmin-user','测试班长','时钟漂移模拟',?,'skew-req-1')").run(futureAudit);
  const afterSkew=(await call('/api/agent-tokens',{cookie:cadre7,status:201,data:{action:'issue',label:'漂移后新令牌',days:null}})).value;
  await call(agent+'/students',{token:afterSkew.token});
  state.env.DB.sqlite.exec(migrationSql);
  assert.equal(state.env.DB.sqlite.prepare('SELECT revoked_at FROM agent_tokens WHERE id=?').get(afterSkew.id).revoked_at,null);
  await call(agent+'/students',{token:afterSkew.token});

  // D1 免费版查询预算回归：20 枚有效读写令牌下 GET /api/agent-tokens 仍为 O(1) 查询数（<= 10 次）
  for(let i=0;i<20;i++)await call('/api/agent-tokens',{cookie:cadre7,status:201,data:{action:'issue',label:'预算-'+i,days:null}});
  let queryCount=0;
  const origPrepare2=state.env.DB.prepare.bind(state.env.DB);
  state.env.DB.prepare=sql=>{queryCount++;return origPrepare2(sql);};
  const listed=(await call('/api/agent-tokens',{cookie:cadre7})).value;
  state.env.DB.prepare=origPrepare2;
  assert(listed.rows.length>=21);
  assert(queryCount<=10,`期望 O(1) 查询预算 (<=10)，实际 ${queryCount}`);
});

test('导员批次审计归属到导员 ID，且主库在途提交遇撤权时事务原子回滚',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env),admin=await login(call,'A001'),advisor=await login(call,'T-ADVISOR');
  const advTok=await issue(call,advisor,'write','?class=10001');

  // 1. 导员提交批次 -> /api/logs 按导员筛选可查到，按班长筛选不会误归入
  const {value:p1}=await call(agent+'/preview',{token:advTok.token,status:201,data:operations(late)});
  await call(agent+'/commit',{token:advTok.token,data:{previewId:p1.previewId,confirmed:true}});
  const advisorLogs=(await call('/api/logs?operator=advisor',{cookie:admin})).value.rows;
  const batchLog=advisorLogs.find(row=>row.entity_type==='agent_batch'&&row.entity_id===p1.previewId);
  assert(batchLog,'导员按 operator=advisor 应能查到 agent_batch 审计');
  assert.equal(batchLog.operator_id,'advisor');
  assert.equal(batchLog.operator_name_snapshot,'测试导员');
  const adminLogs=(await call('/api/logs?operator=Aadmin-user',{cookie:admin})).value.rows;
  assert(!adminLogs.some(row=>row.entity_type==='agent_batch'&&row.entity_id===p1.previewId),'导员批次不应误归到班长名下');
  const viewRow=state.env.DB.sqlite.prepare("SELECT operator_id,operator_name_snapshot FROM effective_audit_logs WHERE entity_type='agent_batch' AND entity_id=?").get(p1.previewId);
  assert.equal(viewRow.operator_id,'advisor');
  assert.equal(viewRow.operator_name_snapshot,'测试导员');

  // 2. 并发竞态模拟：在 commit 鉴权通过后、db.batch 执行前撤销导员班级授权 -> 事务原子回滚，零记录落库
  const {value:p2}=await call(agent+'/preview',{token:advTok.token,status:201,data:operations(leave)});
  const origBatch=state.env.DB.batch.bind(state.env.DB);
  let revokedMidFlight=false;
  state.env.DB.batch=async statements=>{
    if(!revokedMidFlight&&statements.length>1){
      revokedMidFlight=true;
      state.env.DB.sqlite.prepare("DELETE FROM advisor_classes WHERE advisor_id='advisor' AND class_number='10001'").run();
    }
    return origBatch(statements);
  };
  await call(agent+'/commit',{token:advTok.token,status:401,data:{previewId:p2.previewId,confirmed:true}});
  state.env.DB.batch=origBatch;
  assert.equal(revokedMidFlight,true);
  assert.equal(state.env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM attendance_records').get().n,1);
  assert.equal(state.env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM agent_receipts').get().n,1);

  // 3. 跨库（二班 DB_10002）导员在途提交遇本地撤权 -> 事务原子回滚，且以新 grant_version 重新授权后旧令牌仍不可复活
  const advTokB=await issue(call,advisor,'write','?class=10002');
  const bOp={semesterId:'Bcurrent',operations:[{...late,memberId:'Bcurrent-alpha'}]};
  const {value:pB}=await call(agent+'/preview',{token:advTokB.token,status:201,data:bOp});
  const origBatchB=state.env.DB_10002.batch.bind(state.env.DB_10002);
  let revokedB=false;
  state.env.DB_10002.batch=async statements=>{
    if(!revokedB&&statements.length>1){
      revokedB=true;
      state.env.DB_10002.sqlite.prepare("UPDATE advisor_class_grants SET active=0,updated_at='2026-10-12T02:00:00.000Z' WHERE class_number='10002' AND advisor_id='advisor'").run();
    }
    return origBatchB(statements);
  };
  await call(agent+'/commit',{token:advTokB.token,status:401,data:{previewId:pB.previewId,confirmed:true}});
  state.env.DB_10002.batch=origBatchB;
  assert.equal(revokedB,true);
  assert.equal(state.env.DB_10002.sqlite.prepare('SELECT COUNT(*) AS n FROM attendance_records').get().n,0);
  assert.equal(state.env.DB_10002.sqlite.prepare('SELECT COUNT(*) AS n FROM score_records').get().n,0);
  assert.equal(state.env.DB_10002.sqlite.prepare('SELECT COUNT(*) AS n FROM agent_receipts').get().n,0);
  assert.equal(state.env.DB_10002.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_type='agent_batch'").get().n,0);

  // 以新版本 grant-v2 重新授权二班：旧 grant-v1 令牌与旧预览均不可复活，新令牌可正常提交
  state.env.DB_10002.sqlite.prepare("UPDATE advisor_class_grants SET active=1,grant_version='grant-v2',updated_at='2026-10-12T03:00:00.000Z' WHERE class_number='10002' AND advisor_id='advisor'").run();
  await call(agent+'/students',{token:advTokB.token,status:401});
  await call(agent+'/commit',{token:advTokB.token,status:401,data:{previewId:pB.previewId,confirmed:true}});
  const advTokB2=await issue(call,advisor,'write','?class=10002');
  const {value:pB2}=await call(agent+'/preview',{token:advTokB2.token,status:201,data:bOp});
  assert.equal((await call(agent+'/commit',{token:advTokB2.token,data:{previewId:pB2.previewId,confirmed:true}})).value.saved,1);

  // 4. 导员网页改密自动轮换所有绑定班库（含二班 DB_10002）的 grant_version 并撤销旧令牌，阻断在途跨库提交
  const {value:pB3}=await call(agent+'/preview',{token:advTokB2.token,status:201,data:{semesterId:'Bcurrent',operations:[{...leave,memberId:'Bcurrent-beta'}]}});
  const origBatchB2=state.env.DB_10002.batch.bind(state.env.DB_10002);
  let pwRotatedMidFlight=false;
  state.env.DB_10002.batch=async statements=>{
    if(!pwRotatedMidFlight&&statements.length>1){
      pwRotatedMidFlight=true;
      state.env.DB_10002.batch=origBatchB2;
      await call('/api/password',{cookie:advisor,data:{oldPassword:password,newPassword:'Advisor-New-Pass-2026'}});
    }
    return origBatchB2(statements);
  };
  await call(agent+'/commit',{token:advTokB2.token,status:401,data:{previewId:pB3.previewId,confirmed:true}});
  state.env.DB_10002.batch=origBatchB2;
  assert.equal(pwRotatedMidFlight,true);
  assert.notEqual(state.env.DB_10002.sqlite.prepare("SELECT grant_version FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get().grant_version,'grant-v2');
  assert(state.env.DB_10002.sqlite.prepare('SELECT revoked_at FROM agent_tokens WHERE id=?').get(advTokB2.id).revoked_at);
  assert.equal(state.env.DB_10002.sqlite.prepare('SELECT COUNT(*) AS n FROM attendance_records').get().n,1);

  // 4b. 导员改密两阶段过渡期（班库已冻结、中心密码未落库前）尝试签发二班新令牌必须被拒，0 令牌漏网
  const advLoginMid=await call('/api/login',{cookie:'logged_out=1',data:{studentNo:'T-ADVISOR',password:'Advisor-New-Pass-2026'}});
  const advCookieMid=advLoginMid.response.headers.get('set-cookie').split(';')[0];
  const origCentralBatch=state.env.DB.batch.bind(state.env.DB);
  let checkedMidTransition=false;
  state.env.DB.batch=async statements=>{
    const isPwUpdate=statements.some(s=>typeof s==='object'&&s);
    if(!checkedMidTransition&&isPwUpdate&&state.env.DB_10002.sqlite.prepare("SELECT active FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get().active===0){
      checkedMidTransition=true;
      state.env.DB.batch=origCentralBatch;
      await call('/api/agent-tokens?class=10002',{cookie:advCookieMid,status:403,data:{action:'issue',label:'改密过渡期漏网令牌',days:null}});
    }
    return origCentralBatch(statements);
  };
  await call('/api/password',{cookie:advCookieMid,data:{oldPassword:'Advisor-New-Pass-2026',newPassword:'Advisor-Final-Pass-2026'}});
  state.env.DB.batch=origCentralBatch;
  assert.equal(checkedMidTransition,true);
  assert.equal(state.env.DB_10002.sqlite.prepare("SELECT COUNT(*) AS n FROM agent_tokens WHERE label='改密过渡期漏网令牌'").get().n,0);
  assert.equal(state.env.DB_10002.sqlite.prepare("SELECT active FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get().active,1);

  // 4c. 导员改密中心落库失败：自动回滚班库为 active=1 且换用新 grant_version，旧撤销令牌不可复活
  const advLoginFail=await call('/api/login',{cookie:'logged_out=1',data:{studentNo:'T-ADVISOR',password:'Advisor-Final-Pass-2026'}});
  const advCookieFail=advLoginFail.response.headers.get('set-cookie').split(';')[0];
  const tokBeforeFail=await issue(call,advCookieFail,'write','?class=10002');
  const grantBeforeFail=state.env.DB_10002.sqlite.prepare("SELECT grant_version FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get().grant_version;
  const origCentralFail=state.env.DB.batch.bind(state.env.DB);
  state.env.DB.batch=async()=>{state.env.DB.batch=origCentralFail;throw Error('simulated central D1 outage');};
  await call('/api/password',{cookie:advCookieFail,status:500,data:{oldPassword:'Advisor-Final-Pass-2026',newPassword:'Advisor-Rollback-Pass-2026'}});
  const afterRollback=state.env.DB_10002.sqlite.prepare("SELECT active,grant_version FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get();
  assert.equal(afterRollback.active,1);
  assert.notEqual(afterRollback.grant_version,grantBeforeFail);
  await call(agent+'/students',{token:tokBeforeFail.token,status:401});

  // 4d. 中心失败且回滚也瞬断：残留 rotating 冻结态对令牌管理保持 fail-closed（403），重试改密后自动恢复 active=1
  const origCentralFail2=state.env.DB.batch.bind(state.env.DB);
  const origPrepareB=state.env.DB_10002.prepare.bind(state.env.DB_10002);
  let blockRollback=false;
  state.env.DB.batch=async()=>{state.env.DB.batch=origCentralFail2;blockRollback=true;throw Error('simulated central outage 2');};
  state.env.DB_10002.prepare=sql=>{
    if(blockRollback&&sql.includes('SET active=1,grant_version=?')){
      blockRollback=false;state.env.DB_10002.prepare=origPrepareB;
      return {bind(){return {run:async()=>{throw Error('simulated rollback outage');}};}};
    }
    return origPrepareB(sql);
  };
  await call('/api/password',{cookie:advCookieFail,status:500,data:{oldPassword:'Advisor-Final-Pass-2026',newPassword:'Advisor-Retry-Pass-2026'}});
  state.env.DB_10002.prepare=origPrepareB;
  const stuckGrant=state.env.DB_10002.sqlite.prepare("SELECT active,grant_version,updated_at FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get();
  assert.equal(stuckGrant.active,0);
  assert.equal(stuckGrant.grant_version,'rotating:'+stuckGrant.updated_at);
  await call('/api/agent-tokens?class=10002',{cookie:advCookieFail,status:403});
  const retryRes=await call('/api/password',{cookie:advCookieFail,data:{oldPassword:'Advisor-Final-Pass-2026',newPassword:'Advisor-Retry-Pass-2026'}});
  const advCookieRetry=retryRes.response.headers.get('set-cookie').split(';')[0];
  assert.equal(state.env.DB_10002.sqlite.prepare("SELECT active FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get().active,1);

  // 4e. 中心改密成功但 Phase 3 解冻瞬断：仍返回 200 新会话，后续管理令牌按已提交的中心时间戳原子自愈并可正常签发
  const origPrepareB2=state.env.DB_10002.prepare.bind(state.env.DB_10002);
  let blockReopen=true;
  state.env.DB_10002.prepare=sql=>{
    if(blockReopen&&sql.includes('SET active=1,grant_version=?')){
      blockReopen=false;state.env.DB_10002.prepare=origPrepareB2;
      return {bind(){return {run:async()=>{throw Error('simulated phase3 reopen outage');}};}};
    }
    return origPrepareB2(sql);
  };
  const p3Res=await call('/api/password',{cookie:advCookieRetry,data:{oldPassword:'Advisor-Retry-Pass-2026',newPassword:'Advisor-SelfHeal-Pass-2026'}});
  state.env.DB_10002.prepare=origPrepareB2;
  const advCookieHealed=p3Res.response.headers.get('set-cookie').split(';')[0];
  assert.equal(state.env.DB_10002.sqlite.prepare("SELECT active FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get().active,0);
  await call('/api/agent-tokens?class=10002',{cookie:advCookieHealed});
  assert.equal(state.env.DB_10002.sqlite.prepare("SELECT active FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get().active,1);
  const healedTok=await issue(call,advCookieHealed,'write','?class=10002');
  await call(agent+'/students',{token:healedTok.token});

  // 4f. 改密冻结期间管理员手动撤权（修改 updated_at）：Phase 3 解冻与自愈均不得覆盖管理员撤权
  const origCentralAdminRevoke=state.env.DB.batch.bind(state.env.DB);
  let adminRevokedMid=false;
  state.env.DB.batch=async statements=>{
    if(!adminRevokedMid){
      adminRevokedMid=true;
      state.env.DB.batch=origCentralAdminRevoke;
      const g=state.env.DB_10002.sqlite.prepare("SELECT updated_at FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get();
      const later=new Date(Date.parse(g.updated_at)+1000).toISOString();
      state.env.DB_10002.sqlite.prepare("UPDATE advisor_class_grants SET active=0,updated_at=? WHERE class_number='10002' AND advisor_id='advisor'").run(later);
    }
    return origCentralAdminRevoke(statements);
  };
  const afterAdminRevoke=await call('/api/password',{cookie:advCookieHealed,data:{oldPassword:'Advisor-SelfHeal-Pass-2026',newPassword:'Advisor-AdminRevoke-Pass-2026'}});
  const advCookieNew=afterAdminRevoke.response.headers.get('set-cookie').split(';')[0];
  assert.equal(adminRevokedMid,true);
  assert.equal(state.env.DB_10002.sqlite.prepare("SELECT active FROM advisor_class_grants WHERE class_number='10002' AND advisor_id='advisor'").get().active,0);
  await call('/api/agent-tokens?class=10002',{cookie:advCookieNew,status:403});
  await call(agent+'/students',{token:healedTok.token,status:401});

  // 5. 主库无本地 advisor_class_grants 行时严格 fail-closed（403），不回退到无版本指纹
  state.env.DB.sqlite.prepare("INSERT OR REPLACE INTO advisor_classes VALUES ('advisor','10001')").run();
  state.env.DB.sqlite.prepare("DELETE FROM advisor_class_grants WHERE class_number='10001' AND advisor_id='advisor'").run();
  await call('/api/agent-tokens?class=10001',{cookie:advCookieNew,status:403});
});
