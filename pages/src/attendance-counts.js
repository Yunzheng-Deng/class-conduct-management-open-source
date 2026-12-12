import exceptions from '../attendance-count-exclusions.json' with {type:'json'};
import {POINTS_PER_LESSON} from '../public/attendance-time.js';
export const ABSENCE_TENTHS_PER_LESSON=POINTS_PER_LESSON*10;
const training=row=>[row.occurred_on,row.periods,row.original_text].join('').includes('军训');
export const attendanceRecordCount=(row,excluded=exceptions.recordIds)=>row.kind==='absent'?(excluded.includes(row.id)&&training(row)?0:Number(row.deduction_tenths||0)/ABSENCE_TENTHS_PER_LESSON):1;
export function attendanceCountSource(excluded=exceptions.recordIds){
 const ids=excluded.map(id=>"'"+id.replaceAll("'","''")+"'").join(',')||"NULL";
 return `(SELECT semester_student_id,kind,CASE WHEN kind='absent' AND id IN (${ids}) AND instr(COALESCE(occurred_on,'')||COALESCE(periods,'')||COALESCE(original_text,''),'军训')>0 THEN 0 WHEN kind='absent' THEN deduction_tenths/${ABSENCE_TENTHS_PER_LESSON}.0 ELSE 1 END AS count,occurred_on,status FROM attendance_records WHERE status='valid' UNION ALL SELECT semester_student_id,kind,count,NULL AS occurred_on,'valid' AS status FROM attendance_count_imports)`;
}
export const attendanceCountItems=attendanceCountSource();
