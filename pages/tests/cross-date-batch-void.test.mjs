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
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务 (校级)',points:2,date:'2026-11-12',documentImport:true,submissionId:'cd-2'
  }});
  assert.equal(cross.value.code,'CROSS_DATE_DUPLICATE');
  assert.equal(cross.value.duplicates.length,1);
  assert.equal(cross.value.duplicates[0].occurred_on,'2026-09-18');

  // 确认后可写入
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务 (校级)',points:2,date:'2026-11-12',documentImport:true,submissionId:'cd-2',confirmDuplicate:true,duplicateReview:cross.value.duplicateReview
  }});

  // 不启用子串包含：志愿服务培训 不应被 志愿服务 误判
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务（校级）培训',points:2,date:'2026-11-13',documentImport:true,submissionId:'cd-3'
  }});

  // 同事由不同分值不触发跨日查重
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务（校级）',points:3,date:'2026-11-14',documentImport:true,submissionId:'cd-4'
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
  const grouped=(await call('/api/logs?semester=Acurrent&groupBatches=1',{cookie:admin})).value;
  assert.equal(grouped.rows.filter(r=>r.action==='void').length,1);
  assert.equal(grouped.rows.find(r=>r.action==='void').entity_id,res.batchId);
  const path='/api/logs/batch-void/'+res.batchId;
  await call(path,{cookie:cadre,status:403});
  const details=(await call(path,{cookie:admin})).value.rows;
  assert.deepEqual(details.map(r=>r.entity_id).sort(),manualRows.map(r=>r.id).sort());
  assert.ok(details.every(r=>r.can_restore&&JSON.parse(r.before_data).status==='valid'&&JSON.parse(r.after_data).status==='void'));
  const filtered=(await call('/api/logs?groupBatches=1&student='+manualRows[0].student_id,{cookie:admin})).value;
  assert.equal(filtered.rows.filter(r=>r.action==='void').length,1);
  const raw=(await call('/api/logs?semester=Acurrent',{cookie:admin})).value;
  assert.equal(raw.rows.filter(r=>r.action==='void').length,3);
});


test('日常多选跨月直接保存，同日并发新增仍须确认且仅显示当日记录',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),admin=await login(call,'A001'),cadre=await login(call,'A002');
  const base={semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务',points:2};
  await call('/api/records',{cookie:admin,status:201,data:{...base,date:'2026-11-12',submissionId:'nov'}});
  const dec={...base,memberIds:['Acurrent-alpha','Acurrent-beta'],date:'2026-12-12',submissionId:'dec'};
  await call('/api/records',{cookie:admin,status:201,data:dec});
  const db=s.env.DB,batch=db.batch.bind(db);
  const next={...base,date:'2026-12-13',submissionId:'next'};
  db.batch=async statements=>{
    db.batch=batch;
    await call('/api/records',{cookie:cadre,status:201,data:{...next,submissionId:'cadre'}});
    return batch(statements);
  };
  const {value}=await call('/api/records',{cookie:admin,status:409,data:next});
  assert.equal(value.code,'DUPLICATE');
  assert.deepEqual(value.duplicates.map(r=>r.occurred_on),['2026-12-13']);
  await call('/api/records',{cookie:admin,status:201,data:{...next,confirmDuplicate:true,duplicateReview:value.duplicateReview}});
});

test('并发导入：事务内发现新记录后，重新确认才能保存跨月加分',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),admin=await login(call,'A001'),cadre=await login(call,'A002');
  const record={semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务',points:2};
  const db=s.env.DB,batch=db.batch.bind(db);
  let inject;
  db.batch=async statements=>{
    const insert=inject;
    inject=null;
    if(insert)await insert();
    return batch(statements);
  };
  inject=()=>call('/api/records',{cookie:cadre,status:201,data:{...record,date:'2026-11-12',submissionId:'other-nov'}});
  const dec={...record,documentImport:true,date:'2026-12-12',submissionId:'mine-dec'};
  const first=await call('/api/records',{cookie:admin,status:409,data:dec});
  assert.equal(first.value.code,'CROSS_DATE_DUPLICATE');
  assert.equal(first.value.duplicates[0].occurred_on,'2026-11-12');
  inject=async()=>{
    const data={...record,documentImport:true,date:'2026-11-20',submissionId:'other-nov-2'};
    const review=await call('/api/records',{cookie:cadre,status:409,data});
    await call('/api/records',{cookie:cadre,status:201,data:{...data,confirmDuplicate:true,duplicateReview:review.value.duplicateReview}});
  };
  const second=await call('/api/records',{cookie:admin,status:409,data:{...dec,confirmDuplicate:true,duplicateReview:first.value.duplicateReview}});
  assert.equal(second.value.duplicates.length,2);
  assert.notEqual(second.value.duplicateReview,first.value.duplicateReview);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n,2);
  await call('/api/records',{cookie:admin,status:201,data:{...dec,confirmDuplicate:true,duplicateReview:second.value.duplicateReview}});
  assert.equal(db.sqlite.prepare('SELECT SUM(score_tenths) total FROM score_records').get().total,60);
});

test('修改、作废与批量作废可不填操作原因，后端自动补齐默认审计说明',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),admin=await login(call,'A001');
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务',points:2,date:'2026-11-10',submissionId:'no-exp-1'
  }});
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-beta'],reason:'卫生值日',points:1,date:'2026-11-11',submissionId:'no-exp-2'
  }});
  const list=(await call('/api/records?semester=Acurrent',{cookie:admin})).value.rows;
  const r1=list.find(r=>r.reason_name==='志愿服务'),r2=list.find(r=>r.reason_name==='卫生值日');

  // 操行分修改与作废不传 explanation
  await call('/api/records/'+r1.id,{cookie:admin,data:{action:'update',version:r1.version,reason:'志愿服务（校级）',points:2.5,date:'2026-11-10'}});
  await call('/api/records/'+r1.id,{cookie:admin,data:{action:'void',version:r1.version+1}});
  // 批量作废不传 explanation
  await call('/api/records/batch-void',{cookie:admin,data:{items:[{id:r2.id,version:r2.version}]}});

  // 考勤修改与作废不传 explanation
  await call('/api/attendance',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'late',date:'2026-11-12',timeText:'上午',deductionPoints:1,submissionId:'no-exp-att-1'
  }});
  const att=(await call('/api/attendance?semester=Acurrent',{cookie:admin})).value.rows[0];
  await call('/api/attendance/'+att.id,{cookie:admin,data:{
    action:'update',version:att.version,kind:'late',date:'2026-11-12',timeText:'下午',deductionPoints:1
  }});
  await call('/api/attendance/'+att.id,{cookie:admin,data:{action:'void',version:att.version+1}});

  const reasons=s.env.DB.sqlite.prepare("SELECT operation_reason FROM audit_logs WHERE action IN ('update','void')").all().map(x=>x.operation_reason);
  assert.ok(reasons.includes('修改记录'));
  assert.ok(reasons.includes('作废记录'));
  assert.ok(reasons.includes('批量作废记录'));
  assert.ok(reasons.includes('修改考勤'));
  assert.ok(reasons.includes('作废考勤'));
});
