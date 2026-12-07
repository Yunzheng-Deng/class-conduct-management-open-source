import {recordOperator} from './record-operators.js';
import {attendanceTimeText} from '../public/attendance-time.js';
export function createAttendanceScoring({first,stmt,freeReason}){
  return async function syncScore(db,user,row,isNew=false){
    const key='attendance:'+row.id;
    const old=isNew?null:await first(db,'SELECT r.*,v.name AS reason_name FROM score_records r JOIN reason_versions v ON v.id=r.reason_version_id WHERE r.submission_id=? AND r.semester_student_id=?',[key,row.semester_student_id]);
    const active=row.status==='valid'&&row.kind!=='leave'&&row.deduction_tenths>0;
    const scoreChange={scoreId:old?.id??(active?key:null),deltaTenths:(active?-row.deduction_tenths:0)-(old?.status==='valid'?old.score_tenths:0)};
    const operation='考勤同步：'+row.operation_reason,t=row.updated_at;
    if(!active){
      const statements=old?.status==='valid'?[...recordOperator(db,user,'record',old.id,old.version+1,t),stmt(db,"UPDATE score_records SET status='void',version=?,updated_by=?,updated_at=?,voided_at=?,operation_reason=? WHERE id=?",[old.version+1,user.id,t,t,operation,old.id])]:[];
      return {...scoreChange,statements};
    }
    const name=row.kind==='late'?'迟到':'旷课',time=attendanceTimeText(row.periods),source=`考勤自动关联：${name}${time?'；时间说明：'+time:''}`;
    const same=old&&(old.reason_name===name||row.original_text&&old.original_text)&&old.score_tenths===-row.deduction_tenths;
    const keepOriginal=same&&row.original_text&&old.original_text&&old.occurred_on===row.occurred_on;
    const nextSource=keepOriginal?old.source_note:source;
    const prepared=same?null:freeReason(db,user,name,-row.deduction_tenths/10);
    const reason=prepared?.reason||{id:old.reason_version_id,reason_code:old.reason_code,score_tenths:old.score_tenths};
    const statements=prepared?[prepared.statement]:[];
    if(old){
      if(same&&old.status==='valid'&&old.occurred_on===row.occurred_on&&old.source_note===nextSource)return {...scoreChange,statements};
      statements.push(...recordOperator(db,user,'record',old.id,old.version+1,t),stmt(db,`UPDATE score_records SET reason_version_id=?,reason_code=?,score_tenths=?,occurred_on=?,source_note=?,status='valid',version=?,updated_by=?,updated_at=?,voided_at=NULL,operation_reason=?,duplicate_confirmed=?,original_text=? WHERE id=?`,[
        reason.id,reason.reason_code,reason.score_tenths,row.occurred_on,nextSource,old.version+1,user.id,t,operation,row.duplicate_confirmed,keepOriginal?old.original_text:'',old.id]));
    }else{
      statements.push(...recordOperator(db,user,'record',key,1,t),stmt(db,'INSERT INTO score_records (id,submission_id,semester_student_id,reason_version_id,reason_code,score_tenths,occurred_on,source_note,status,version,created_by,created_at,updated_by,updated_at,voided_at,operation_reason,duplicate_confirmed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[
        key,key,row.semester_student_id,reason.id,reason.reason_code,reason.score_tenths,row.occurred_on,source,'valid',1,user.id,t,user.id,t,null,operation,row.duplicate_confirmed]));
    }
    return {...scoreChange,statements};
  };
}
