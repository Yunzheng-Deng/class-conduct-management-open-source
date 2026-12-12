import {test} from 'node:test';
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
    assert.equal(response.status,status,JSON.stringify(value));
    return {value,response};
  };
}
async function login(call,no){
  const r=await call('/api/login',{data:{studentNo:no,password}});
  return r.response.headers.get('set-cookie').split(';')[0];
}

test('跨日期查重：忽略空格与全半角标点差异提醒历史日期，确认后可写入且不误判相近事由',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),admin=await login(call,'A001');

  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务（校级）',points:2,date:'2026-09-18',submissionId:'cd-1'
  }});

  // 同日重复 -> 一级 DUPLICATE
  const sameDay=await call('/api/records',{cookie:admin,status:409,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务 (校级) ',points:2,date:'2026-09-18',submissionId:'cd-same'
  }});
  assert.equal(sameDay.value.code,'DUPLICATE');

  // 跨日期 + 空格/半角标点差异 + 同分值 -> 二级 CROSS_DATE_DUPLICATE
  const cross=await call('/api/records',{cookie:admin,status:409,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务 (校级)',points:2,date:'2026-11-12',submissionId:'cd-2'
  }});
  assert.equal(cross.value.code,'CROSS_DATE_DUPLICATE');
  assert.equal(cross.value.duplicates.length,1);
  assert.equal(cross.value.duplicates[0].occurred_on,'2026-09-18');

  // 确认后可写入
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务 (校级)',points:2,date:'2026-11-12',submissionId:'cd-2',confirmDuplicate:true
  }});

  // 不启用子串包含：志愿服务培训 不应被 志愿服务 误判
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务（校级）培训',points:2,date:'2026-11-13',submissionId:'cd-3'
  }});

  // 同事由不同分值不触发跨日查重
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务（校级）',points:3,date:'2026-11-14',submissionId:'cd-4'
  }});
});

test('批量作废：班委/班长可多选单事务作废，拒绝学生与导员，拦截考勤联动与过期版本',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),admin=await login(call,'A001'),cadre=await login(call,'A002'),student=await login(call,'A003'),advisor=await login(call,'T-ADVISOR');

  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha','Acurrent-beta'],reason:'九月重复测试项',points:2,date:'2026-10-10',submissionId:'bv-1'
  }});
  await call('/api/attendance',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'late',date:'2026-10-11',timeText:'上午第一节',deductionPoints:2,submissionId:'bv-att-1'
  }});

  const listed=(await call('/api/records?semester=Acurrent&status=valid',{cookie:admin})).value.rows;
  const manualRows=listed.filter(r=>!r.submission_id.startsWith('attendance:'));
  const attRow=listed.find(r=>r.submission_id.startsWith('attendance:'));
  assert.equal(manualRows.length,2);
  assert.ok(attRow);

  // 学生与导员无权批量作废
  await call('/api/records/batch-void',{cookie:student,status:403,data:{items:[{id:manualRows[0].id,version:1}],explanation:'越权测试'}});
  await call('/api/records/batch-void?class=10001',{cookie:advisor,status:403,data:{items:[{id:manualRows[0].id,version:1}],explanation:'导员不能作废'}});

  // 包含考勤联动扣分 -> 409 且不作废任何一条
  await call('/api/records/batch-void',{cookie:cadre,status:409,data:{
    items:[{id:manualRows[0].id,version:1},{id:attRow.id,version:attRow.version}],explanation:'混入考勤扣分'
  }});

  // 包含过期版本 -> 409 且整批回滚
  await call('/api/records/batch-void',{cookie:cadre,status:409,data:{
    items:[{id:manualRows[0].id,version:1},{id:manualRows[1].id,version:99}],explanation:'版本冲突'
  }});
  assert.equal(s.env.DB.sqlite.prepare("SELECT COUNT(*) n FROM score_records WHERE status='void'").get().n,0);

  // 班委正常批量作废 2 条手工记录
  const res=(await call('/api/records/batch-void',{cookie:cadre,status:200,data:{
    items:manualRows.map(r=>({id:r.id,version:r.version})),explanation:'核对为重复补录，统一作废'
  }})).value;
  assert.equal(res.saved,2);
  assert.equal(res.studentCount,2);
  assert.equal(res.deltaTenths,-40);
  assert.equal(s.env.DB.sqlite.prepare("SELECT COUNT(*) n FROM score_records WHERE status='void'").get().n,2);
  assert.equal(s.env.DB.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE entity_type='score_batch_void'").get().n,1);
});
