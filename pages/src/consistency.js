import {attendanceRecordCount} from './attendance-counts.js';

/**
 * 考勤 ↔ 关联扣分 事务内原子一致性守卫：
 * 放在考勤新增/修改/作废/恢复的同一个 db.batch() 末尾，确保：
 * 1. 同一考勤最多只有 1 条关联扣分记录（杜绝重复关联扣分）；
 * 2. 考勤作废 / 请假 / 扣分为 0 时，不得存在有效的关联扣分；
 * 3. 考勤有效且非请假且扣分 > 0 时，必须恰好存在 1 条有效关联扣分，且分值与发生日期严格一致。
 */
export function attendanceLinkConsistencyGuard(db,stmt,attendanceId){
  const key='attendance:'+attendanceId;
  return stmt(db,`SELECT abs(CASE WHEN
    (SELECT COUNT(*) FROM score_records WHERE submission_id=?) > 1
    OR EXISTS (
      SELECT 1 FROM attendance_records a WHERE a.id=?
      AND (
        ((a.status!='valid' OR a.kind='leave' OR a.deduction_tenths<=0)
          AND EXISTS (SELECT 1 FROM score_records s WHERE s.submission_id=? AND s.status='valid'))
        OR ((a.status='valid' AND a.kind!='leave' AND a.deduction_tenths>0)
          AND (SELECT COUNT(*) FROM score_records s
               WHERE s.submission_id=? AND s.semester_student_id=a.semester_student_id
                 AND s.status='valid' AND s.score_tenths=-a.deduction_tenths
                 AND s.occurred_on=a.occurred_on) != 1)
      )
    )
    THEN CAST('-9223372036854775808' AS INTEGER) ELSE 0 END)`,[key,attendanceId,key,key]);
}

/**
 * 内部只读数据一致性自动检查（不增加新页面、不写库）：
 * 核对同一学期内考勤与关联扣分的双向一致性、无重复关联扣分，
 * 以及汇总统计与有效明细、原表导出（Excel/PDF）口径的严格一致。
 */
export function verifyConsistencySnapshot({
  students=[],
  attendance=[],
  scores=[],
  attendanceCounts=[],
  summaryRows=null,
  baseTenths=2900
}){
  const issues=[];
  const validAttendance=attendance.filter(r=>r.status==='valid');
  const validScores=scores.filter(r=>r.status==='valid');

  // 1. 检查重复关联扣分 & 考勤 <-> 关联扣分双向一致性
  const linkedByKey=new Map();
  for(const s of validScores){
    if(!String(s.submission_id||'').startsWith('attendance:'))continue;
    const list=linkedByKey.get(s.submission_id)||[];
    list.push(s);
    linkedByKey.set(s.submission_id,list);
  }
  for(const [key,list] of linkedByKey){
    if(list.length>1)issues.push({code:'DUPLICATE_LINKED_SCORE',key,count:list.length});
  }

  const validAttMap=new Map(validAttendance.map(a=>['attendance:'+a.id,a]));
  for(const a of validAttendance){
    const key='attendance:'+a.id;
    const list=linkedByKey.get(key)||[];
    const needsScore=a.kind!=='leave'&&Number(a.deduction_tenths)>0;
    if(needsScore){
      if(list.length!==1){
        issues.push({code:'MISSING_LINKED_SCORE',attendanceId:a.id,found:list.length});
      }else{
        const s=list[0];
        if(Number(s.score_tenths)!==-Number(a.deduction_tenths)||s.occurred_on!==a.occurred_on||s.semester_student_id!==a.semester_student_id){
          issues.push({code:'LINKED_SCORE_MISMATCH',attendanceId:a.id,scoreId:s.id});
        }
      }
    }else if(list.length>0){
      issues.push({code:'UNEXPECTED_LINKED_SCORE',attendanceId:a.id,count:list.length});
    }
  }
  for(const [key,list] of linkedByKey){
    const a=validAttMap.get(key);
    if(!a||a.kind==='leave'||Number(a.deduction_tenths)<=0){
      issues.push({code:'ORPHAN_LINKED_SCORE',key,scoreIds:list.map(s=>s.id)});
    }
  }

  // 2. 检查汇总统计与有效明细聚合（及导出原表口径）的一致性
  if(Array.isArray(summaryRows)){
    const byStudent=new Map();
    for(const st of students){
      byStudent.set(st.student_id,{plus:0,minus:0,leave_count:0,absent_count:0,late_count:0});
    }
    for(const s of validScores){
      const stat=byStudent.get(s.student_id);
      if(!stat)continue;
      const val=Number(s.score_tenths)||0;
      if(val>0)stat.plus+=val;
      else if(val<0)stat.minus+=-val;
    }
    for(const a of validAttendance){
      const stat=byStudent.get(a.student_id);
      if(!stat)continue;
      const cnt=attendanceRecordCount(a);
      if(a.kind==='leave')stat.leave_count+=cnt;
      else if(a.kind==='absent')stat.absent_count+=cnt;
      else if(a.kind==='late')stat.late_count+=cnt;
    }
    for(const c of attendanceCounts){
      const stat=byStudent.get(c.student_id);
      if(!stat)continue;
      const cnt=Number(c.count)||0;
      if(c.kind==='leave')stat.leave_count+=cnt;
      else if(c.kind==='absent')stat.absent_count+=cnt;
      else if(c.kind==='late')stat.late_count+=cnt;
    }

    if(summaryRows.length!==students.length){
      issues.push({code:'SUMMARY_STUDENT_COUNT_MISMATCH',summary:summaryRows.length,students:students.length});
    }
    for(const row of summaryRows){
      const stat=byStudent.get(row.student_id);
      if(!stat){
        issues.push({code:'SUMMARY_UNKNOWN_STUDENT',studentId:row.student_id});
        continue;
      }
      const expectedTotal=baseTenths+stat.plus-stat.minus;
      if(Number(row.plus)!==stat.plus||Number(row.minus)!==stat.minus||Number(row.total)!==expectedTotal
        ||Number(row.leave_count)!==stat.leave_count||Number(row.absent_count)!==stat.absent_count||Number(row.late_count)!==stat.late_count){
        issues.push({
          code:'SUMMARY_DETAIL_MISMATCH',
          studentId:row.student_id,
          expected:{...stat,total:expectedTotal},
          actual:{
            plus:Number(row.plus),minus:Number(row.minus),total:Number(row.total),
            leave_count:Number(row.leave_count),absent_count:Number(row.absent_count),late_count:Number(row.late_count)
          }
        });
      }
    }
  }

  return {ok:issues.length===0,issues};
}
