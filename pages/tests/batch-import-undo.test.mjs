import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,password} from './fixture.mjs';
import {onRequest} from '../functions/api/[[path]].js';
import {parseExcelTable} from '../public/document-import.js';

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

test('Excel 粘贴解析：支持明细表与二维表、学号优先匹配与同名拦截',()=>{
  const sem={start_date:'2026-09-01',end_date:'2027-01-31'};
  const members=[
    {member_id:'m1',student_no:'2026001',name:'张三'},
    {member_id:'m2',student_no:'2026002',name:'李四'},
    {member_id:'m3',student_no:'2026003',name:'李四'}
  ];
  // 明细表：学号优先可区分同名“李四”，保留 9月 / 军训期间 写法
  const detailText=[
    '学号\t姓名\t日期\t事由\t分值',
    '2026001\t张三\t9月\t志愿服务\t+2',
    '2026002\t李四\t军训期间\t优秀标兵\t+3',
    '\t李四\t2026-11-12\t卫生值日\t+1'
  ].join('\n');
  const detail=parseExcelTable(detailText,members,sem);
  assert.equal(detail.mode,'detail');
  assert.equal(detail.rows.length,3);
  assert.equal(detail.rows[0].memberId,'m1');
  assert.equal(detail.rows[0].date,'9月');
  assert.equal(detail.rows[1].memberId,'m2');
  assert.equal(detail.rows[1].date,'军训期间');
  assert.equal(detail.rows[2].memberId,'');
  assert.match(detail.rows[2].matchError,/同名/);

  // 二维矩阵表：一人多项、一项多人，自动跳过 0 和合计列
  const matrixText=[
    '学号\t姓名\t志愿服务\t早自习全勤\t合计',
    '2026001\t张三\t+2\t+1\t3',
    '2026002\t李四\t0\t-1\t-1'
  ].join('\n');
  const matrix=parseExcelTable(matrixText,members,sem);
  assert.equal(matrix.mode,'matrix');
  assert.equal(matrix.rows.length,3);
  assert.deepEqual(matrix.rows.map(r=>[r.memberId,r.detail,r.points]),[
    ['m1','志愿服务',2],
    ['m1','早自习全勤',1],
    ['m2','早自习全勤',-1]
  ]);
});

test('批量导入预检、整批原子写入、幂等防重与并发冲突拦截',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env);
  const admin=await login(call,'A001'),cadre=await login(call,'A002'),student=await login(call,'A003');

  // 学生禁止预检与导入
  await call('/api/records/batch-import/preview',{cookie:student,status:403,data:{
    semesterId:'Acurrent',rows:[{memberId:'Acurrent-alpha',date:'2026-10-10',reason:'志愿服务',points:2}]
  }});

  // 先写入一条 10 月历史记录
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务（校级）',points:2,date:'2026-10-10',submissionId:'hist-1'
  }});

  // 预检：同一学生多项（其中 1 条跨日期重复，1 条新事项）+ 另一学生新事项
  const importRows=[
    {memberId:'Acurrent-alpha',date:'2026-11-12',reason:'志愿服务 (校级)',points:2},
    {memberId:'Acurrent-alpha',date:'2026-11-12',reason:'早自习全勤',points:1},
    {memberId:'Acurrent-beta',date:'9月',reason:'志愿服务（校级）',points:2}
  ];
  const prev=(await call('/api/records/batch-import/preview',{cookie:cadre,data:{
    semesterId:'Acurrent',rows:importRows
  }})).value;
  assert.equal(prev.rows[0].duplicateKind,'cross_date');
  assert.equal(prev.rows[0].duplicates[0].occurred_on,'2026-10-10');
  assert.equal(prev.rows[1].duplicateKind,null);
  assert.equal(prev.rows[2].duplicateKind,null);

  // 未确认重复时整批拒绝，不写入半批
  const blocked=await call('/api/records/batch-import',{cookie:cadre,status:409,data:{
    semesterId:'Acurrent',batchId:'batch_test_0001',previewToken:prev.previewToken,rows:importRows
  }});
  assert.equal(blocked.value.code,'IMPORT_CONFLICT');
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n,1);

  // 模拟预览后有人并发写入了 beta 的同日同事项 -> 即使携带旧 previewToken 也应拦住
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-beta'],reason:'志愿服务（校级）',points:2,date:'9月',submissionId:'concurrent-beta'
  }});
  const confirmedRows=importRows.map((r,i)=>i===0?{...r,confirmDuplicate:true}:r);
  const staleConflict=await call('/api/records/batch-import',{cookie:cadre,status:409,data:{
    semesterId:'Acurrent',batchId:'batch_test_0001',previewToken:prev.previewToken,rows:confirmedRows
  }});
  assert.equal(staleConflict.value.code,'IMPORT_CONFLICT');
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n,2);

  // 重新预检并确认两条重复后整批原子写入（含同一学生两项，验证 batch:<id>:<row> 无唯一键冲突）
  const prev2=(await call('/api/records/batch-import/preview',{cookie:cadre,data:{
    semesterId:'Acurrent',rows:importRows
  }})).value;
  const allConfirmed=importRows.map((r,i)=>(i===0||i===2)?{...r,confirmDuplicate:true}:r);
  const saved=(await call('/api/records/batch-import',{cookie:cadre,status:201,data:{
    semesterId:'Acurrent',batchId:'batch_test_0001',previewToken:prev2.previewToken,rows:allConfirmed
  }})).value;
  assert.equal(saved.saved,3);
  assert.equal(saved.studentCount,2);
  assert.equal(saved.deltaTenths,50);
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n,5);

  // 重复点击同一 batchId 幂等返回，不重复入账
  const replay=(await call('/api/records/batch-import',{cookie:cadre,status:200,data:{
    semesterId:'Acurrent',batchId:'batch_test_0001',previewToken:prev2.previewToken,rows:allConfirmed
  }})).value;
  assert.equal(replay.alreadySaved,true);
  assert.equal(replay.saved,3);
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n,5);
});

test('批量导入日志折叠与管理员整批撤销：冲突拦截、跳过已作废、权限隔离且无物理删除',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env);
  const admin=await login(call,'A001'),cadre=await login(call,'A002');

  const rows=[
    {memberId:'Acurrent-alpha',date:'2026-11-10',reason:'活动加分',points:2},
    {memberId:'Acurrent-alpha',date:'2026-11-11',reason:'卫生值日',points:1},
    {memberId:'Acurrent-beta',date:'2026-11-10',reason:'活动加分',points:2}
  ];
  const prev=(await call('/api/records/batch-import/preview',{cookie:cadre,data:{semesterId:'Acurrent',rows}})).value;
  const imp=(await call('/api/records/batch-import',{cookie:cadre,status:201,data:{
    semesterId:'Acurrent',batchId:'batch_undo_0001',previewToken:prev.previewToken,rows
  }})).value;

  // 修订日志 groupBatches=1 折叠 3 条 create 为 1 条 score_batch_import，且按学生筛选能命中
  const grouped=(await call('/api/logs?semester=Acurrent&groupBatches=1',{cookie:admin})).value;
  const batchLog=grouped.rows.find(r=>r.entity_type==='score_batch_import'&&r.entity_id===imp.batchId);
  assert.ok(batchLog);
  assert.equal(batchLog.can_undo,1);
  assert.equal(grouped.rows.filter(r=>r.entity_type==='record'&&r.action==='create').length,0);

  // 班委禁止查询导入明细与整批撤销
  await call('/api/logs/batch-import/'+imp.batchId,{cookie:cadre,status:403});
  await call('/api/records/batch-import/'+imp.batchId+'/undo',{cookie:cadre,status:403,data:{explanation:'班委越权测试'}});

  // 管理员可展开查看全部 3 条导入明细
  const details=(await call('/api/logs/batch-import/'+imp.batchId,{cookie:admin})).value;
  assert.equal(details.rows.length,3);
  assert.equal(details.summary.validCount,3);

  // 修改其中 1 条记录 -> 整批撤销应拦截并返回 BATCH_UNDO_CONFLICT
  const recList=(await call('/api/records?semester=Acurrent',{cookie:admin})).value.rows;
  const firstRec=recList.find(r=>r.reason_name==='卫生值日');
  const secondRec=recList.find(r=>r.student_id===details.rows[2].student_id);
  await call('/api/records/'+firstRec.id,{cookie:admin,data:{
    action:'update',version:firstRec.version,reason:'卫生值日（更正）',points:1.5,date:'2026-11-11',explanation:'人工更正分值'
  }});
  const conflict=await call('/api/records/batch-import/'+imp.batchId+'/undo',{cookie:admin,status:409,data:{explanation:'尝试撤销'}});
  assert.equal(conflict.value.code,'BATCH_UNDO_CONFLICT');
  assert.equal(conflict.value.conflicts.length,1);
  assert.equal(conflict.value.conflicts[0].id,firstRec.id);

  // 管理员手动把那条修改过的记录作废，并把另一条也先作废 -> 整批撤销自动跳过已作废，只作废剩余 1 条
  await call('/api/records/'+firstRec.id,{cookie:admin,data:{action:'void',version:firstRec.version+1,explanation:'先作废冲突项'}});
  await call('/api/records/'+secondRec.id,{cookie:admin,data:{action:'void',version:secondRec.version,explanation:'提前作废一条'}});
  const impact=(await call('/api/records/batch-import/'+imp.batchId+'/undo',{cookie:admin})).value;
  assert.equal(impact.skippedVoid,2);
  assert.equal(impact.items.length,1);
  assert.equal(impact.deltaTenths,-impact.items[0].scoreTenths);
  const undone=(await call('/api/records/batch-import/'+imp.batchId+'/undo',{cookie:admin,data:{review:impact.review,explanation:'整批撤销剩余项'}})).value;
  assert.equal(undone.saved,1);
  assert.equal(undone.skippedVoid,2);
  assert.equal(s.env.DB.sqlite.prepare("SELECT COUNT(*) n FROM score_records WHERE status='valid'").get().n,0);
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n,3); // 无物理删除

  // 撤销完成后该批次 can_undo 变为 0，再次撤销返 409
  const groupedAfter=(await call('/api/logs?semester=Acurrent&groupBatches=1',{cookie:admin})).value;
  assert.equal(groupedAfter.rows.find(r=>r.entity_id===imp.batchId).can_undo,0);
  await call('/api/records/batch-import/'+imp.batchId+'/undo',{cookie:admin,status:409,data:{explanation:'重复撤销'}});
});

test('导入表头与身份核对，统计列、数字日期及正负方向',()=>{
  const members=[{member_id:'a',name:'张三',student_no:'1001'},{member_id:'b',name:'李四',student_no:'1002'}];
  const sem={start_date:'2026-09-07',end_date:'2027-01-24'};
  const parse=(data,opts)=>parseExcelTable(data,members,sem,opts).rows;
  const header='学号\t姓名\t日期\t事由\t扣 分（分）\n';
  const rows=parse(header+'1001\t李四\t46338\t迟到\t2\n9999\t张三\t9月\t漏签\t-1\n1002\t李四\t军训期间\t漏签\t2');
  assert.deepEqual(rows.map(r=>r.points),[-2,-1,-2]);
  assert.deepEqual(rows.map(r=>r.memberId),['','','b']);
  assert.equal(rows[0].date,'2026-11-12');
  assert.equal(parse(header+'1001\t张三\t44876\t漏签\t2',{date1904:true})[0].date,'2026-11-12');
  assert.equal(parse(header+'1001\t张三\t43000\t漏签\t2')[0].dateError,true);
  assert.equal(parse(header.replace('扣 分（分）','加分')+'1001\t张三\t9月\t活动\t-2')[0].direction,'加分');
  const matrix=parse('姓名\t日期\t值日\t累计 加分\t"最终\n得分"\t旷课小节次数\t排名\t基础分\n张三\t11月12日\t1\t5\t295\t4\t1\t290');
  assert.deepEqual(matrix.map(r=>[r.detail,r.points]),[['值日',1]]);
});
test('部分勾选仅核对所选行，拒绝无凭证确认及批次号错用',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),cookie=await login(call,'A001');
  const base='/api/records/batch-import',semesterId='Acurrent';
  const row={memberId:'Acurrent-alpha',date:'2026-12-12',reason:'志愿服务',points:2};
  const other={...row,reason:'活动'};
  await call('/api/records',{cookie,status:201,data:{...row,date:'2026-11-12',semesterId,submissionId:'old',memberIds:[row.memberId]}});
  const preview=(await call(base+'/preview',{cookie,data:{semesterId,rows:[row,other]}})).value;
  const first={semesterId,batchId:'first_001',previewToken:preview.previewToken,rows:[other]};
  await call(base,{cookie,data:first,status:201});
  await call(base,{cookie,status:409,data:{...first,rows:[row]}});
  const confirmed={...row,confirmDuplicate:true};
  const next={semesterId,batchId:'second_001',rows:[confirmed]};
  await call(base,{cookie,status:409,data:next});
  const data={...next,previewToken:preview.previewToken,rows:[{...confirmed,review:preview.rows[0].review}]};
  await call(base,{cookie,status:409,data:{...data,rows:[{...data.rows[0],date:'2026-12-13'}]}});
  await call(base,{cookie,status:409,data:{...data,previewToken:undefined}});
  await call(base,{cookie,status:201,data});
  assert.equal((await call(base,{cookie,data})).value.alreadySaved,true);
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n,3);
});
test('100 条导入与撤销，预览后发生作废须重新核对，事务内并发保护',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),cookie=await login(call,'A001'),db=s.env.DB;
  const base='/api/records/batch-import',semesterId='Acurrent',batchId='large_001';
  const rows=Array.from({length:100},(_,i)=>({memberId:'Acurrent-alpha',reason:'项目'+i,points:1,date:'2026-12-12'}));
  const preview=(await call(base+'/preview',{cookie,data:{semesterId,rows}})).value;
  const saved=await call(base,{cookie,status:201,data:{semesterId,batchId,rows,previewToken:preview.previewToken}});
  assert.equal(saved.value.saved,100);
  const path=base+'/'+batchId+'/undo';
  const impact=async()=>(await call(path,{cookie})).value;
  const ids=db.sqlite.prepare('SELECT id FROM score_records').all();
  const voidOne=i=>call('/api/records/'+ids[i].id,{cookie,data:{version:1,action:'void',explanation:'测试'}});
  const post=(review,status)=>call(path,{cookie,status,data:{explanation:'测试撤销',review}});
  const original=await impact();
  await voidOne(0);
  await post(original.review,409);
  const fresh=await impact();
  assert.equal(fresh.deltaTenths,-990);
  const batch=db.batch.bind(db);
  db.batch=async statements=>{db.batch=batch;await voidOne(1);return batch(statements);};
  await post(fresh.review,409);
  const final=await impact();
  assert.equal(final.items.length,98);
  assert.equal((await post(final.review,200)).value.saved,98);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) n FROM score_records WHERE status='void'").get().n,100);
});
