import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,password} from './fixture.mjs';
import {onRequest} from '../functions/api/[[path]].js';

const origin='https://fixture.example';
function client(env){
  return async(path,{cookie,data,status=200}={})=>{
    const response=await onRequest({env,request:new Request(origin+path,{
      method:data?'POST':'GET',
      headers:{...(cookie?{Cookie:cookie}:{}),Origin:origin,'Content-Type':'application/json','X-Conduct-Request':'1'},
      body:data?JSON.stringify(data):undefined
    })});
    const value=await response.json();
    assert.equal(response.status,status,`${path}: ${JSON.stringify(value)}`);
    return {response,value};
  };
}
async function login(call,studentNo){
  const {response}=await call('/api/login',{data:{studentNo,password}});
  return response.headers.get('set-cookie').split(';')[0];
}

test('0.5 分步长限制：操行分、考勤扣分、批量导入与常用事由拦截非 0.5 倍数',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),admin=await login(call,'A001');

  // 操行分新增：拒绝 0.1 / 0.3 / -1.2，允许 0.5 / -1.5
  for(const bad of [0.1,0.3,-1.2,0.25]){
    await call('/api/records',{cookie:admin,status:400,data:{
      semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'测试加分',points:bad,date:'2026-11-10',submissionId:'hp-bad-'+bad
    }});
  }
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务',points:0.5,date:'2026-11-10',submissionId:'hp-ok-1'
  }});
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'纪律扣分',points:-1.5,date:'2026-11-11',submissionId:'hp-ok-2'
  }});

  // 操行分修改：拒绝改为 0.2，允许改为 1.5
  const rec=(await call('/api/records?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.reason_name==='志愿服务');
  await call('/api/records/'+rec.id,{cookie:admin,status:400,data:{
    action:'update',version:rec.version,reason:'志愿服务',points:0.2,date:'2026-11-10'
  }});
  await call('/api/records/'+rec.id,{cookie:admin,data:{
    action:'update',version:rec.version,reason:'志愿服务',points:1.5,date:'2026-11-10'
  }});

  // 批量导入预检：拒绝 0.4，允许 0.5
  await call('/api/records/batch-import/preview',{cookie:admin,status:400,data:{
    semesterId:'Acurrent',rows:[{memberId:'Acurrent-beta',date:'2026-11-12',reason:'值日',points:0.4}]
  }});
  await call('/api/records/batch-import/preview',{cookie:admin,data:{
    semesterId:'Acurrent',rows:[{memberId:'Acurrent-beta',date:'2026-11-12',reason:'值日',points:0.5}]
  }});

  // 常用事由：拒绝 0.3，允许 0.5
  await call('/api/common-reasons',{cookie:admin,status:400,data:{
    action:'create',groupType:'plus',name:'微加分',points:0.3
  }});
  await call('/api/common-reasons',{cookie:admin,status:201,data:{
    action:'create',groupType:'plus',name:'微加分',points:0.5
  }});

  // 考勤扣分：拒绝 0.2，允许 0 与 0.5
  await call('/api/attendance',{cookie:admin,status:400,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'late',date:'2026-11-12',timeText:'上午',deductionPoints:0.2,submissionId:'hp-att-bad'
  }});
  await call('/api/attendance',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'late',date:'2026-11-12',timeText:'上午',deductionPoints:0,submissionId:'hp-att-zero'
  }});
  await call('/api/attendance',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'late',date:'2026-11-13',timeText:'下午',deductionPoints:0.5,submissionId:'hp-att-half'
  }});
});

test('历史非 0.5 分值数据不受影响：可正常查询、汇总、作废、恢复及删除旧常用事由',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),admin=await login(call,'A001');
  const db=s.env.DB.sqlite;
  const adminId=db.prepare("SELECT u.id FROM users u JOIN students st ON st.id=u.student_id WHERE st.student_no='A001'").get().id;
  const ts='2026-10-01T00:00:00.000Z';

  // 直接注入一条历史 +0.3 分操行分记录和一条历史 0.2 分常用事由（模拟旧库历史数据）
  db.prepare("INSERT INTO reason_versions VALUES ('rv-legacy-3','free_legacy3',1,'历史零星加分',3,1,?,?)").run(adminId,ts);
  db.prepare(`INSERT INTO score_records (id,submission_id,semester_student_id,reason_version_id,reason_code,score_tenths,occurred_on,source_note,status,version,created_by,created_at,updated_by,updated_at,voided_at,operation_reason,duplicate_confirmed)
    VALUES ('sr-legacy-3','legacy-sub-1','Acurrent-alpha','rv-legacy-3','free_legacy3',3,'2026-10-01','','valid',1,?,?,?,?,NULL,'历史记录',0)`)
    .run(adminId,ts,adminId,ts);
  db.prepare("INSERT INTO reason_versions VALUES ('rv-common-legacy','common:legacy02',1,'历史0.2事由',2,1,?,?)").run(adminId,ts);

  // 查询与汇总完整保留 0.3 分
  const sumBefore=(await call('/api/summary?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.member_id==='Acurrent-alpha');
  assert.equal(sumBefore.plus,3);
  assert.equal(sumBefore.total,2903);

  // 历史 0.3 分记录可正常作废与恢复
  await call('/api/records/sr-legacy-3',{cookie:admin,data:{action:'void',version:1}});
  const sumVoid=(await call('/api/summary?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.member_id==='Acurrent-alpha');
  assert.equal(sumVoid.total,2900);

  await call('/api/records/sr-legacy-3',{cookie:admin,data:{action:'restore',version:2}});
  const sumRestored=(await call('/api/summary?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.member_id==='Acurrent-alpha');
  assert.equal(sumRestored.total,2903);

  // 历史 0.2 分常用事由可正常删除
  await call('/api/common-reasons',{cookie:admin,data:{action:'delete',id:'common:legacy02',version:1}});
  assert.equal((await call('/api/common-reasons',{cookie:admin})).value.rows.length,0);
});
