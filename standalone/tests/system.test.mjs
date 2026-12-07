import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{digest,validDate,validateReasons,initialPassword} from '../src/worker.js';
import {D1} from './d1.mjs';
import {recoverySql} from '../tools/restore.mjs';

async function fixture(){
  const DB=new D1(),env={DB,SETUP_KEY:'test-initialization-key-at-least-20',ASSETS:{fetch:()=>new Response('asset')}};
  function client(){let cookie='';return async(path,data,rawHeaders={})=>{const response=await worker.fetch(new Request('https://class.test/api'+path,{method:data===undefined?'GET':'POST',headers:{cookie,origin:'https://class.test','content-type':'application/json','x-conduct-request':'1',...rawHeaders},...(data===undefined?{}:{body:JSON.stringify(data)})}),env);if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];return {status:response.status,data:await response.json()};};}
  const admin=client();const setup=await admin('/setup',{setupKey:env.SETUP_KEY,studentNo:'0001',name:'班长'});assert.equal(setup.status,201);
  const login=await admin('/login',{studentNo:'0001',password:setup.data.password});assert.equal(login.status,200);
  assert.equal((await admin('/summary')).status,403);
  assert.equal((await admin('/password',{oldPassword:setup.data.password,newPassword:'AdminTest2026!'})).status,200);
  await admin('/login',{studentNo:'0001',password:'AdminTest2026!'});
  const sem=(await admin('/semesters')).data.rows[0];
  return {DB,env,client,admin,sem};
}
test('日期和分值校验',()=>{
  assert.match(initialPassword(),/^[a-f0-9]{32}$/);
  assert.notEqual(initialPassword(),initialPassword());
  assert.equal(validDate('2027-02-29'),false);assert.equal(validDate('2026-09-07'),true);
  assert.throws(()=>validateReasons([{code:'x',name:'测试',points:.25,enabled:true}]));
  assert.equal(validateReasons([{code:'x',name:'测试',points:.5,enabled:true}])[0].points,.5);
});
test('完整业务、三级权限、重复确认、并发修订、归档与恢复',async t=>{
  const f=await fixture(),{DB,env,client,admin,sem}=f; t.after(()=>DB.close());
  let imported,users,summary,reasons,student,cadre,studentId,cadreId,firstRecord;
  await t.test('初始化不可重复，跨站提交被拒绝',async()=>{
    assert.equal((await admin('/setup',{setupKey:env.SETUP_KEY,studentNo:'0009',name:'其他人'})).status,409);
    assert.equal((await admin('/logout',{}, {origin:'https://evil.test'})).status,403);
    assert.equal((await client()('/summary')).status,401);
  });
  await t.test('名单导入、固定学号、随机初始密码与强制改密',async()=>{
    imported=await admin('/roster',{rows:[{studentNo:'0001',name:'班长'},{studentNo:'0002',name:'班干部'},{studentNo:'0003',name:'普通同学'}]});
    assert.equal(imported.status,200);assert.equal(imported.data.count,3);assert.equal(imported.data.credentials.length,2);
    assert.ok(imported.data.credentials.every(r=>/^[a-f0-9]{32}$/.test(r.password)));
    assert.equal(new Set(imported.data.credentials.map(r=>r.password)).size,2);
    assert.equal((await admin('/roster',{rows:[{studentNo:'0002',name:'班干部'}]})).data.credentials.length,0);
    assert.throws(()=>DB.sqlite.exec("UPDATE students SET student_no='999' WHERE student_no='0002'"));
    users=(await admin('/users')).data.rows;studentId=users.find(u=>u.student_no==='0003').student_id;cadreId=users.find(u=>u.student_no==='0002').id;
    await admin('/users/'+cadreId,{action:'role',role:'cadre',explanation:'指定班干部'});
    for(const no of ['0002','0003']){
      const c=client(),pw=imported.data.credentials.find(x=>x.studentNo===no).password;
      await c('/login',{studentNo:no,password:pw});assert.equal((await c('/records')).status,403);
      await c('/password',{oldPassword:pw,newPassword:'ChangedTest2026!'});await c('/login',{studentNo:no,password:'ChangedTest2026!'});
      if(no==='0002')cadre=c;else student=c;
    }
    summary=(await admin('/summary?semester='+sem.id)).data.rows;reasons=(await admin('/reasons')).data.rows;
  });
  const submission=(overrides={})=>({semesterId:sem.id,memberIds:[summary.find(s=>s.student_id===studentId).member_id],reasonId:reasons.find(r=>r.reason_code==='duty_done').id,date:'2026-11-11',source:'考勤表核实',submissionId:crypto.randomUUID(),...overrides});
  await t.test('普通学生只能查看本人，不能写入或查管理数据',async()=>{
    const own=await student('/summary?semester='+sem.id);assert.equal(own.data.rows.length,1);assert.equal(own.data.rows[0].student_id,studentId);
    assert.equal((await student('/records',submission())).status,403);
    assert.equal((await student('/users')).status,403);assert.equal((await student('/logs')).status,403);assert.equal((await student('/backup',{})).status,403);
    const other=summary.find(s=>s.student_id!==studentId);assert.equal((await student('/records?semester='+sem.id+'&student='+other.student_id)).data.count,0);
  });
  await t.test('多人记分，服务器决定分值，重复需确认，同次提交重试不重复',async()=>{
    const data=submission({score_tenths:99999});assert.equal((await cadre('/records',data)).status,201);
    assert.equal((await cadre('/records',data)).data.alreadySaved,true);
    const repeated=submission();assert.equal((await cadre('/records',repeated)).data.code,'DUPLICATE');
    assert.equal((await cadre('/records',{...repeated,confirmDuplicate:true})).status,201);
    const rows=(await student('/records?semester='+sem.id)).data.rows;assert.equal(rows.length,2);assert.equal(rows[0].score_tenths,5);firstRecord=rows[0];
    const own=(await student('/summary?semester='+sem.id)).data.rows[0];assert.equal(own.total,2910);
    assert.equal((await admin('/records',submission({memberIds:summary.map(s=>s.member_id),date:'2026-11-12'}))).data.saved,3);
    const bulkBad=submission({memberIds:summary.map(s=>s.member_id),date:'2026-11-12'});assert.equal((await cadre('/records',bulkBad)).status,409);
    assert.equal((await admin('/records?semester='+sem.id)).data.count,5);
  });
  await t.test('修订冲突保护、作废不计分、只有管理员恢复、日志不可删除',async()=>{
    const update={action:'update',version:firstRecord.version,date:'2026-11-13',source:'更正来源',explanation:'日期误记'};
    assert.equal((await cadre('/records/'+firstRecord.id,update)).status,200);
    assert.equal((await cadre('/records/'+firstRecord.id,update)).status,409);
    assert.equal((await cadre('/records/'+firstRecord.id,{action:'void',version:2,explanation:'重复作废'})).status,200);
    assert.equal((await cadre('/records/'+firstRecord.id,{action:'restore',version:3,explanation:'恢复'})).status,403);
    assert.equal((await admin('/records/'+firstRecord.id,{action:'restore',version:3,explanation:'经核实恢复'})).status,200);
    const logs=DB.sqlite.prepare("SELECT * FROM audit_logs WHERE entity_id=? ORDER BY operated_at").all(firstRecord.id);
    assert.deepEqual(logs.map(l=>l.action),['create','update','void','restore']);assert.ok(logs.every(l=>l.operator_id&&l.operation_reason));
    assert.throws(()=>DB.sqlite.exec('DELETE FROM audit_logs'));assert.throws(()=>DB.sqlite.exec("UPDATE audit_logs SET operation_reason='静默修改'"));
  });
  await t.test('旧标准不回算，新增用最新标准，日期边界拒绝',async()=>{
    const current=(await admin('/reasons')).data.rows;
    const config=current.map(r=>({code:r.reason_code,name:r.name,points:r.reason_code==='duty_done'?1.5:r.score_tenths/10,enabled:!!r.enabled}));
    assert.equal((await cadre('/reasons',{reasons:config,explanation:'尝试越权'})).status,403);
    assert.equal((await admin('/reasons',{reasons:config,explanation:'调整标准'})).status,200);
    const changed=(await admin('/reasons')).data.rows.find(r=>r.reason_code==='duty_done');
    assert.equal((await cadre('/records',submission({date:'2026-11-14'}))).status,409);
    assert.equal((await cadre('/records',submission({date:'2026-11-14',reasonId:changed.id}))).status,201);
    assert.equal(DB.sqlite.prepare('SELECT score_tenths FROM score_records WHERE id=?').get(firstRecord.id).score_tenths,5);
    assert.equal((await cadre('/records',submission({date:'2027-01-25',reasonId:changed.id}))).status,409);
  });
  await t.test('自定义事由可新增、改名改分、停用，并检查权限与修订冲突',async()=>{
    const item={code:'custom_help',version:0,name:'主动帮助同学',points:2.5,enabled:true,explanation:'新增班级标准'};
    assert.equal((await student('/reasons/item',item)).status,403);
    assert.equal((await cadre('/reasons/item',item)).status,403);
    assert.equal((await admin('/reasons/item',item)).status,201);
    let r=(await admin('/reasons')).data.rows.find(r=>r.reason_code==='custom_help');
    assert.equal((await admin('/records',submission({reasonId:r.id,date:'2026-11-16'}))).status,201);
    assert.equal((await admin('/reasons/item',{...item,version:1,name:'未完成约定任务',points:-1.5,explanation:'调整事由和扣分'})).status,200);
    assert.equal((await admin('/reasons/item',{...item,version:1,points:3,explanation:'过期编辑'})).status,409);
    r=(await admin('/reasons')).data.rows.find(r=>r.reason_code==='custom_help');assert.equal(r.score_tenths,-15);
    const original=DB.sqlite.prepare("SELECT score_tenths FROM score_records WHERE reason_code='custom_help'").get();assert.equal(original.score_tenths,25);
    assert.equal((await admin('/reasons/item',{...item,version:2,name:r.name,points:-1.5,enabled:false,explanation:'暂不使用'})).status,200);
    r=(await admin('/reasons')).data.rows.find(r=>r.reason_code==='custom_help');assert.equal(r.enabled,0);
    assert.equal((await admin('/records',submission({reasonId:r.id,date:'2026-11-17'}))).status,409);
    assert.equal((await admin('/reasons/item',{...item,code:'custom_bad',points:0.25})).status,400);
  });
  await t.test('账号停用撤销会话；恢复启用后仍需重新登录',async()=>{
    const uid=users.find(u=>u.student_no==='0003').id;
    await admin('/users/'+uid,{action:'status',status:'disabled',explanation:'停用测试'});assert.equal((await student('/me')).status,401);
    await admin('/users/'+uid,{action:'status',status:'enabled',explanation:'启用测试'});assert.equal((await student('/me')).status,401);
    await student('/login',{studentNo:'0003',password:'ChangedTest2026!'});assert.equal((await student('/me')).status,200);
  });
  await t.test('学期切换后290起算，旧学期无法修改',async()=>{
    const result=await admin('/semesters',{action:'switch',name:'2026-2027学年第2学期',startDate:'2027-02-22',endDate:'2027-07-01',explanation:'新学期开始'});assert.equal(result.status,200);
    const newSummary=await admin('/summary?semester='+result.data.semesterId);assert.equal(newSummary.data.rows.length,3);assert.ok(newSummary.data.rows.every(r=>r.total===2900));
    assert.equal((await admin('/records/'+firstRecord.id,{action:'void',version:4,explanation:'尝试改归档'})).status,409);
    assert.equal((await admin('/records',submission({date:'2026-11-15',reasonId:(await admin('/reasons')).data.rows.find(r=>r.reason_code==='duty_done').id}))).status,409);
  });
  await t.test('完整备份校验、恢复到新库、会话失效、历史日志保留',async()=>{
    const backup=(await admin('/backup',{})).data;const {sha256,...payload}=backup;assert.equal(await digest(JSON.stringify(payload)),sha256);
    const sql=await recoverySql(backup),{DatabaseSync}=await import('node:sqlite'),restored=new DatabaseSync(':memory:');restored.exec(sql);
    assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM score_records').get().n,DB.sqlite.prepare('SELECT COUNT(*) AS n FROM score_records').get().n);
    assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,0);
    assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM audit_logs').get().n,backup.tables.audit_logs.length+1);
    assert.throws(()=>restored.exec('DELETE FROM audit_logs'));restored.close();
    backup.tables.students[0].name='被修改';await assert.rejects(()=>recoverySql(backup));
  });
});
test('47人名单和多人提交可在D1免费查询预算内批量处理',async t=>{
  const {DB,admin,sem}=await fixture();t.after(()=>DB.close());const rows=Array.from({length:46},(_,i)=>({studentNo:String(i+2).padStart(4,'0'),name:'同学'+i}));
  const result=await admin('/roster',{rows});assert.equal(result.status,200);assert.equal(result.data.count,47);
  const summary=(await admin('/summary?semester='+sem.id)).data.rows;const reasons=(await admin('/reasons')).data.rows;
  assert.equal((await admin('/records',{semesterId:sem.id,memberIds:summary.map(s=>s.member_id),reasonId:reasons[0].id,date:'2026-11-11',source:'全班核验',submissionId:crypto.randomUUID()})).data.saved,47);
  assert.equal((await admin('/roster',{rows:[{studentNo:'9999',name:'额外同学'}]})).status,400);
});
