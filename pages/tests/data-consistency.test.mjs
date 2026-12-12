import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,password} from './fixture.mjs';
import {onRequest} from '../functions/api/[[path]].js';
import {renderClassReport,unzipTemplate} from '../src/class-report.js';
import {verifyConsistencySnapshot} from '../src/consistency.js';
import map from '../src/report-map.json' with {type:'json'};

const origin='https://fixture.example';
function client(env){
  return async(path,{cookie,data,status=200,raw=false}={})=>{
    const response=await onRequest({env,request:new Request(origin+path,{
      method:data?'POST':'GET',
      headers:{...(cookie?{Cookie:cookie}:{}),Origin:origin,'Content-Type':'application/json','X-Conduct-Request':'1'},
      body:data?JSON.stringify(data):undefined
    })});
    assert.equal(response.status,status,`${path}: status ${response.status}`);
    if(raw)return {response,bytes:Buffer.from(await response.arrayBuffer())};
    return {response,value:await response.json()};
  };
}
async function login(call,studentNo){
  const {response}=await call('/api/login',{data:{studentNo,password}});
  return response.headers.get('set-cookie').split(';')[0];
}
function cellValue(sheetXml,ref){
  const m=new RegExp(`<c\\b[^>]*\\br="${ref}"[^>]*>([\\s\\S]*?)<\\/c>`).exec(sheetXml);
  if(!m)return '';
  const v=/<v>([\s\S]*?)<\/v>/.exec(m[1])?.[1];
  if(v!==undefined)return v;
  return [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x=>x[1]).join('');
}

test('考勤作废/恢复/类型切换联动扣分严格同步且绝不产生重复关联扣分',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env),admin=await login(call,'A001');
  const db=s.env.DB.sqlite;
  const before=(await call('/api/summary?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.member_id==='Acurrent-alpha');

  // 1. 新增旷课扣 4 分（2 小节） -> 同步生成 1 条有效关联扣分
  await call('/api/attendance',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'absent',date:'2026-11-10',timeText:'第一节大课',deductionPoints:4,submissionId:'cons-att-1'
  }});
  const att=(await call('/api/attendance?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.occurred_on==='2026-11-10');
  const key='attendance:'+att.id;
  assert.equal(db.prepare('SELECT COUNT(*) n FROM score_records WHERE submission_id=?').get(key).n,1);
  assert.equal(db.prepare("SELECT score_tenths FROM score_records WHERE submission_id=? AND status='valid'").get(key).score_tenths,-40);

  // 2. 作废考勤 -> 关联扣分同步作废，汇总扣分与旷课小节数回到操作前
  await call('/api/attendance/'+att.id,{cookie:admin,data:{action:'void',version:1}});
  assert.equal(db.prepare("SELECT COUNT(*) n FROM score_records WHERE submission_id=? AND status='valid'").get(key).n,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM score_records WHERE submission_id=? AND status='void'").get(key).n,1);
  let sumAlpha=(await call('/api/summary?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.member_id==='Acurrent-alpha');
  assert.equal(sumAlpha.minus,before.minus);
  assert.equal(sumAlpha.absent_count,before.absent_count);

  // 3. 恢复考勤 -> 关联扣分同步恢复且仍只有 1 条记录（不重复创建）
  await call('/api/attendance/'+att.id,{cookie:admin,data:{action:'restore',version:2}});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM score_records WHERE submission_id=?').get(key).n,1);
  assert.equal(db.prepare("SELECT score_tenths FROM score_records WHERE submission_id=? AND status='valid'").get(key).score_tenths,-40);
  sumAlpha=(await call('/api/summary?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.member_id==='Acurrent-alpha');
  assert.equal(sumAlpha.minus,before.minus+40);
  assert.equal(sumAlpha.absent_count,before.absent_count+2);

  // 4. 修改为请假 -> 关联扣分自动作废；再改回迟到扣 1.5 分 -> 复用原关联扣分恢复并更新分值，始终仅 1 条
  await call('/api/attendance/'+att.id,{cookie:admin,data:{
    action:'update',version:3,kind:'leave',date:'2026-11-10',timeText:'上午',reason:'病假',deductionPoints:0
  }});
  assert.equal(db.prepare("SELECT COUNT(*) n FROM score_records WHERE submission_id=? AND status='valid'").get(key).n,0);
  await call('/api/attendance/'+att.id,{cookie:admin,data:{
    action:'update',version:4,kind:'late',date:'2026-11-11',timeText:'下午',deductionPoints:1.5
  }});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM score_records WHERE submission_id=?').get(key).n,1);
  const linked=db.prepare('SELECT status,score_tenths,occurred_on FROM score_records WHERE submission_id=?').get(key);
  assert.deepEqual({...linked},{status:'valid',score_tenths:-15,occurred_on:'2026-11-11'});
});

test('数据一致性自动检查：汇总、个人明细、Excel 与 PDF 统计口径完全一致，且能拦截孤儿/重复扣分',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const db=s.env.DB.sqlite;
  const env={...s.env,CLASS_REPORT:report=>renderClassReport({...report,classNumber:report.classNumber==='10001'?'10002':'10002'})};
  const call=client(env),admin=await login(call,'A001');
  const before=(await call('/api/summary?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.member_id==='Acurrent-alpha');

  // 构造混合数据：手动加分、手动扣分、迟到扣分、旷课扣分(2小节)、请假、已作废记录
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务',points:2.5,date:'2026-11-01',submissionId:'c-s1'
  }});
  await call('/api/records',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'晚归',points:-0.5,date:'2026-11-02',submissionId:'c-s2'
  }});
  await call('/api/attendance',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'late',date:'2026-11-03',timeText:'上午',deductionPoints:1,submissionId:'c-a1'
  }});
  await call('/api/attendance',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'absent',date:'2026-11-04',timeText:'第一节大课',deductionPoints:4,submissionId:'c-a2'
  }});
  await call('/api/attendance',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'leave',date:'2026-11-05',timeText:'下午',reason:'事假',deductionPoints:0,submissionId:'c-a3'
  }});
  // 写入一条再作废，确认不影响汇总与导出
  await call('/api/attendance',{cookie:admin,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],kind:'late',date:'2026-11-06',timeText:'下午',deductionPoints:2,submissionId:'c-a4'
  }});
  const voidTarget=(await call('/api/attendance?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.occurred_on==='2026-11-06');
  await call('/api/attendance/'+voidTarget.id,{cookie:admin,data:{action:'void',version:1}});

  // 1. 读取汇总 & 个人明细（操行分+考勤）
  const sumRow=(await call('/api/summary?semester=Acurrent',{cookie:admin})).value.rows.find(r=>r.member_id==='Acurrent-alpha');
  const recRows=(await call('/api/records?semester=Acurrent&status=valid&student='+sumRow.student_id,{cookie:admin})).value.rows;
  const attRows=(await call('/api/attendance?semester=Acurrent&status=valid&student='+sumRow.student_id,{cookie:admin})).value.rows;

  const detailPlus=recRows.filter(r=>r.score_tenths>0).reduce((n,r)=>n+r.score_tenths,0);
  const detailMinus=-recRows.filter(r=>r.score_tenths<0).reduce((n,r)=>n+r.score_tenths,0);
  assert.equal(sumRow.plus,detailPlus);
  assert.equal(sumRow.minus,detailMinus);
  assert.equal(sumRow.total,2900+detailPlus-detailMinus);
  assert.equal(sumRow.leave_count,before.leave_count+1);
  assert.equal(sumRow.absent_count,before.absent_count+2);
  assert.equal(sumRow.late_count,before.late_count+1);
  assert.ok(attRows.length>=3);

  // 2. 导出 PDF 数据并核对与汇总完全一致
  const pdfRows=(await call('/api/class-report',{cookie:admin,data:{semesterId:'Acurrent',format:'pdf'}})).value.rows;
  const rowIndex=pdfRows.findIndex(row=>row[0]===sumRow.name);
  assert.ok(rowIndex>=0);
  const pdfRow=pdfRows[rowIndex];
  assert.equal(pdfRow[1],sumRow.leave_count);
  assert.equal(pdfRow[3],sumRow.absent_count);
  assert.equal(pdfRow[5],sumRow.late_count);
  assert.equal(pdfRow[9],sumRow.minus/10);
  assert.equal(pdfRow[10],sumRow.plus/10);
  assert.equal(pdfRow[11],sumRow.total/10);

  // 3. 导出 Excel 并解析工作表单元格，核对与汇总/PDF 完全一致
  const {bytes}=await call('/api/class-report',{cookie:admin,data:{semesterId:'Acurrent',format:'xlsx'},raw:true});
  const sheetXml=unzipTemplate(bytes).find(e=>e.name===map.sheet).data.toString('utf8');
  const r=map.rows[rowIndex].row;
  assert.equal(Number(cellValue(sheetXml,'B'+r)),sumRow.leave_count);
  assert.equal(Number(cellValue(sheetXml,'D'+r)),sumRow.absent_count);
  assert.equal(Number(cellValue(sheetXml,'F'+r)),sumRow.late_count);
  assert.equal(Number(cellValue(sheetXml,'J'+r)),sumRow.minus/10);
  assert.equal(Number(cellValue(sheetXml,'K'+r)),sumRow.plus/10);
  assert.equal(Number(cellValue(sheetXml,'L'+r)),sumRow.total/10);

  // 4. 模拟异常孤儿有效扣分（考勤已作废但关联扣分被异常置为有效）-> 自动一致性检查必须拦截导出！
  const orphanKey='attendance:'+voidTarget.id;
  const orphanRow=db.prepare('SELECT id,version FROM score_records WHERE submission_id=?').get(orphanKey);
  db.prepare("UPDATE score_records SET status='valid',version=?,voided_at=NULL,operation_reason='模拟异常孤儿扣分' WHERE id=?").run(orphanRow.version+1,orphanRow.id);
  const blocked=await call('/api/class-report',{cookie:admin,status:409,data:{semesterId:'Acurrent',format:'pdf'}});
  assert.equal(blocked.value.code,'CONSISTENCY_ERROR');
  assert.ok(blocked.value.issues.some(i=>i.code==='ORPHAN_LINKED_SCORE'));

  // 5. 纯函数检查：重复关联扣分也能被精准识别
  const dupCheck=verifyConsistencySnapshot({
    students:[{student_id:'st1'}],
    attendance:[{id:'a1',student_id:'st1',semester_student_id:'m1',kind:'late',occurred_on:'2026-11-01',deduction_tenths:10,status:'valid'}],
    scores:[
      {id:'s1',submission_id:'attendance:a1',student_id:'st1',semester_student_id:'m1',occurred_on:'2026-11-01',score_tenths:-10,status:'valid'},
      {id:'s2',submission_id:'attendance:a1',student_id:'st1',semester_student_id:'m1',occurred_on:'2026-11-01',score_tenths:-10,status:'valid'}
    ]
  });
  assert.equal(dupCheck.ok,false);
  assert.ok(dupCheck.issues.some(i=>i.code==='DUPLICATE_LINKED_SCORE'));
});

for(const format of ['pdf','xlsx']){
  test(format+' 导出与班委记分交错时，本次保留旧分数，下次包含新增分数',async t=>{
    const s=await fixture();t.after(()=>s.close());
    const env={...s.env,CLASS_REPORT:report=>renderClassReport({...report,classNumber:'10002'})};
    const call=client(env),admin=await login(call,'A001'),cadre=await login(call,'A002');
    const students=(await call('/api/summary?semester=Acurrent',{cookie:admin})).value.rows;
    const index=students.findIndex(r=>r.member_id==='Acurrent-alpha');
    const before=students[index];
    const batch=env.DB.batch.bind(env.DB);
    let inserted=false;
    env.DB.batch=async statements=>{
      const result=await batch(statements);
      // 在导出查询返回之后、应用层校验之前插入一笔，稳定复现并发窗口。
      if(!inserted&&result[0]?.results?.some(r=>r.student_no===before.student_no)){
        inserted=true;
        await call('/api/records',{cookie:cadre,status:201,data:{
          semesterId:'Acurrent',memberIds:[before.member_id],date:'2026-11-12',
          reason:'导出期间加分',points:0.5,submissionId:'concurrent-'+format
        }});
      }
      return result;
    };
    async function exportedTotal(){
      const report=await call('/api/class-report',{cookie:admin,data:{semesterId:'Acurrent',format},raw:format==='xlsx'});
      if(format==='pdf')return report.value.rows.find(r=>r[0]===before.name)[11];
      const xml=unzipTemplate(report.bytes).find(e=>e.name===map.sheet).data.toString('utf8');
      return Number(cellValue(xml,'L'+map.rows[index].row));
    }
    assert.equal(await exportedTotal(),before.total/10);
    assert.ok(inserted);
    assert.equal(await exportedTotal(),before.total/10+0.5);
  });
}
