import {attendanceCountItems} from './attendance-counts.js';
import {recordEditor,recordOperator,recordWriter} from './record-operators.js';
import {attendanceLinkConsistencyGuard} from './consistency.js';
import {recordDateOrder} from './record-order.js';
import {attendancePeriodKey,attendanceTimeText,absencePoints,POINTS_PER_LESSON} from '../public/attendance-time.js';
import {createAttendanceScoring} from './attendance-scoring.js';
import {isDateLabel} from '../public/record-date.js';
export function attendancePeriodKeySql(col){
  const ws='char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)';
  return `CASE
    WHEN json_type(${col},'$[0]')='integer' THEN
      '第'||(SELECT group_concat(v,'、') FROM (SELECT DISTINCT value AS v FROM json_each(${col}) ORDER BY value))||'节'
    ELSE COALESCE((
      WITH RECURSIVE
        ws(c) AS (SELECT ${ws}),
        norm(s) AS (
          SELECT replace(replace(trim(json_extract(${col},'$[0]'),(SELECT c FROM ws)),',','、'),'，','、')
        ),
        body(inner_text) AS (
          SELECT trim(substr(s,2,length(s)-2),(SELECT c FROM ws))
          FROM norm WHERE s LIKE '第%节' AND length(s)>=3
        ),
        parts(item,rest) AS (
          SELECT
            trim(CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,1,instr(inner_text,'、')-1) ELSE inner_text END,(SELECT c FROM ws)),
            CASE WHEN instr(inner_text,'、')>0 THEN substr(inner_text,instr(inner_text,'、')+1) ELSE '' END
          FROM body WHERE inner_text!='' AND substr(inner_text,1,1)!='、' AND substr(inner_text,length(inner_text),1)!='、'
          UNION ALL
          SELECT
            trim(CASE WHEN instr(rest,'、')>0 THEN substr(rest,1,instr(rest,'、')-1) ELSE rest END,(SELECT c FROM ws)),
            CASE WHEN instr(rest,'、')>0 THEN substr(rest,instr(rest,'、')+1) ELSE '' END
          FROM parts WHERE rest!=''
        )
      SELECT '第'||(SELECT group_concat(n,'、') FROM (SELECT DISTINCT CAST(item AS INTEGER) AS n FROM parts ORDER BY n))||'节'
      WHERE EXISTS(SELECT 1 FROM parts)
        AND NOT EXISTS(
          SELECT 1 FROM parts
          WHERE item='' OR item GLOB '*[^0-9]*' OR CAST(item AS INTEGER)<1 OR CAST(item AS INTEGER)>30
        )
    ), trim(json_extract(${col},'$[0]'),${ws}))
  END`;
}
export function createAttendanceHandlers({stmt,first,all,fail,json,current,writeSemester,staff,admin,clean,date,body,freeReason,studentFilter,requirePermission}){
  const syncScore=createAttendanceScoring({first,stmt,freeReason});
  const kinds=['leave','absent','late'];
  const periodKeySql=attendancePeriodKeySql('r.periods');
  function fields(data){
    if(!kinds.includes(data.kind))fail(400,'请选择请假、旷课或迟到');
    let periods;
    if(Object.hasOwn(data,'timeText')||!Object.hasOwn(data,'periods')){
      const text=data.timeText??'';if(typeof text!=='string'||text.length>300)fail(400,'时间／课节说明不能超过300字');
      periods=JSON.stringify([text]);
    }else{
      // Compatibility with older open pages; the new form never parses lesson numbers.
      if(!Array.isArray(data.periods)||!data.periods.length||data.periods.length>30||data.periods.some(n=>!Number.isInteger(n)||n<1||n>30))fail(400,'旧版考勤内容无效，请刷新页面后填写时间说明');
      periods=JSON.stringify([...new Set(data.periods)].sort((a,b)=>a-b));
    }
    let points=data.kind==='leave'?0:data.deductionPoints;
    if(data.kind==='absent'){
      // Older clients send points only. Accept them only for whole lessons.
      const count=Object.hasOwn(data,'lessonCount')?data.lessonCount:points/POINTS_PER_LESSON;
      points=absencePoints(count);
      if(points===null)fail(400,'旷课小节数须为正整数，每小节扣2分');
      if(data.deductionPoints!==undefined&&data.deductionPoints!==points)fail(400,'旷课小节数与扣分不一致，请重新核对');
    }
    if(typeof points!=='number'||!Number.isFinite(points)||points<0||points>10000||Math.abs(points*2-Math.round(points*2))>1e-8)fail(400,'请填写本次扣分（须为0.5的倍数；不扣分时填写0）');
    return {kind:data.kind,occurredOn:date(data.date),periods,reason:data.kind==='leave'?clean(data.reason,'请假原因',300):'',deduction:Math.round(points*10)};
  }
  async function warn(db,members,values,data,excluded=''){
    const slots=members.map(()=>'?').join(',');
    const targetKey=attendancePeriodKey(values.periods);
    const queries=[stmt(db,`SELECT r.id,r.kind,r.occurred_on,r.periods,m.name_snapshot AS name FROM attendance_records r
      JOIN semester_students m ON m.id=r.semester_student_id
      WHERE r.semester_student_id IN (${slots}) AND r.kind=? AND r.occurred_on=? AND r.status='valid' AND r.id!=?`,
      [...members,values.kind,values.occurredOn,excluded])];
    if(values.deduction>0){
      queries.push(stmt(db,`SELECT r.id,r.occurred_on,m.name_snapshot AS name,r.score_tenths FROM score_records r
        JOIN semester_students m ON m.id=r.semester_student_id JOIN reason_versions v ON v.id=r.reason_version_id
        WHERE r.semester_student_id IN (${slots}) AND r.status='valid' AND r.occurred_on=? AND v.name=?
        AND substr(r.submission_id,1,11)!='attendance:'`,[...members,values.occurredOn,values.kind==='late'?'迟到':'旷课']));
    }
    const [attendance,score]=await db.batch(queries);
    const matchedAttendance=attendance.results.filter(r=>attendancePeriodKey(r.periods)===targetKey);
    const existing=[...matchedAttendance,...(score?.results||[]).map(r=>({...r,kind:values.kind,periods:JSON.stringify([`已存在手工${r.score_tenths/10}分记录；继续会另计本次考勤扣分`])}))];
    if(existing.length&&data.confirmDuplicate!==true)fail(409,'同一学生当天已有相同类型和时间说明的考勤，请核对是否继续。',{code:'ATTENDANCE_DUPLICATE',duplicates:existing});
  }
  async function list(db,user,params,selected,studentIds){
    const sem=selected||await current(db,params.get('semester')),where=['m.semester_id=?'],args=[sem.id];
    studentFilter(where,args,user,studentIds);
    if(!selected&&params.get('student')){where.push('m.student_id=?');args.push(params.get('student'));}
    if(params.get('from')||params.get('to'))where.push("r.occurred_on GLOB '????-??-??'");
    if(kinds.includes(params.get('kind'))){where.push('r.kind=?');args.push(params.get('kind'));}
    for(const [key,op] of [['from','>='],['to','<=']])if(params.get(key)){where.push('r.occurred_on'+op+'?');args.push(date(params.get(key)));}
    if(params.get('from')&&params.get('to')&&params.get('from')>params.get('to'))fail(400,'开始日期不能晚于结束日期');
    if(['valid','void'].includes(params.get('status'))){where.push('r.status=?');args.push(params.get('status'));}
    const page=Math.max(1,Math.min(100000,Math.floor(Number(params.get('page'))||1)));
    const base=`FROM attendance_records r JOIN semester_students m ON m.id=r.semester_student_id JOIN users u ON u.id=r.updated_by JOIN students s ON s.id=u.student_id WHERE ${where.join(' AND ')}`;
    const [countResult,totalsResult,rowsResult]=await db.batch([
      stmt(db,'SELECT COUNT(*) AS n '+base,args),
      stmt(db,`SELECT r.kind,SUM(r.count) AS records FROM ${attendanceCountItems} r JOIN semester_students m ON m.id=r.semester_student_id WHERE ${where.join(' AND ')} AND r.status='valid' GROUP BY r.kind`,args),
      stmt(db,`SELECT r.*,m.student_id,m.student_no_snapshot AS student_no,m.name_snapshot AS name,COALESCE((SELECT advisor_name FROM advisor_record_operators o WHERE o.entity_type='attendance' AND o.entity_id=r.id AND o.version=r.version),s.name) AS operator_name,
      EXISTS(SELECT 1 FROM audit_logs l WHERE l.entity_type='attendance' AND l.entity_id=r.id AND l.action='update') AS revised
      ${base} ORDER BY ${recordDateOrder} LIMIT 100 OFFSET ?`,[...args,sem.start_date,sem.start_date,(page-1)*100])
    ]);
    const count=countResult.results[0],totals=totalsResult.results,rows=rowsResult.results;
    return {rows:rows.map(r=>{const value={...r,timeText:attendanceTimeText(r.periods),periods:JSON.parse(r.periods)};return user.role==='student'?Object.fromEntries(['id','student_id','student_no','name','kind','occurred_on','timeText','periods','reason_text','original_text','deduction_tenths','status'].map(k=>[k,value[k]])):value;}),count:count.n,page,totals,semester:sem};
  }
  function snapshot(values,status,version){
    return {date:values.occurredOn,kind:values.kind,periods:JSON.parse(values.periods),timeText:attendanceTimeText(values.periods),
      reason:values.reason,deductionTenths:values.deduction,status,version};
  }
  async function prepareAdd(db,user,data,selected){
    user=await recordWriter(db,user,staff,fail);
    const sem=selected||await current(db,clean(data.semesterId,'学期ID',80));writeSemester(sem);
    if(!Array.isArray(data.memberIds))fail(400,'请选择学生');
    const members=[...new Set(data.memberIds)];if(!members.length||members.length>47||members.some(n=>typeof n!=='string'||n.length>80))fail(400,'请选择1至47名学生');
    const values=fields(data),submission=clean(data.submissionId,'提交编号',80);
    if(!isDateLabel(values.occurredOn)&&(values.occurredOn<sem.start_date||values.occurredOn>sem.end_date))fail(400,'考勤日期必须在所选学期范围内');
    const existing=selected?[]:await all(db,`SELECT r.*,COALESCE(o.advisor_id,r.created_by) AS submitted_by
      FROM attendance_records r LEFT JOIN advisor_record_operators o
      ON o.entity_type='attendance' AND o.entity_id=r.id AND o.version=1
      WHERE r.submission_id=?`,[submission]);
    if(existing.length){
      const submitter=user.advisorIdentity?.id??user.id;
      if(existing.length===members.length&&existing.every(r=>members.includes(r.semester_student_id)&&r.submitted_by===submitter&&r.kind===values.kind&&r.occurred_on===values.occurredOn&&(r.periods===values.periods||attendancePeriodKey(r.periods)===attendancePeriodKey(values.periods))&&r.reason_text===values.reason&&r.deduction_tenths===values.deduction))return {alreadySaved:existing.length};
      fail(409,'本次提交已保存，请重新发起录入');
    }
    const valid=await all(db,`SELECT id FROM semester_students WHERE semester_id=? AND id IN (${members.map(()=>'?').join(',')})`,[sem.id,...members]);
    if(valid.length!==members.length)fail(400,'所选学生不属于本学期');
    await warn(db,members,values,data);const t=new Date().toISOString(),confirmed=data.confirmDuplicate===true?1:0;
    const targetKey=attendancePeriodKey(values.periods);
    const statements=[],changes=[];
    for(const member of members){
      const row={id:crypto.randomUUID(),semester_student_id:member,kind:values.kind,occurred_on:values.occurredOn,periods:values.periods,status:'valid',deduction_tenths:values.deduction,updated_at:t,duplicate_confirmed:confirmed,operation_reason:confirmed?'新增考勤；已确认重复录入':'新增考勤'};
      statements.push(...recordOperator(db,user,'attendance',row.id,1,t));
      const dupExpr=confirmed?'?':`(SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM attendance_records r WHERE r.semester_student_id=? AND r.occurred_on=? AND r.status='valid' AND r.kind=? AND (${periodKeySql})=?))`;
      const dupArgs=confirmed?[1]:[member,values.occurredOn,values.kind,targetKey];
      statements.push(stmt(db,`INSERT INTO attendance_records (id,submission_id,semester_student_id,kind,occurred_on,periods,reason_text,status,version,created_by,created_at,updated_by,updated_at,voided_at,operation_reason,duplicate_confirmed,deduction_tenths) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,${dupExpr},?)`,[
        row.id,submission,member,values.kind,values.occurredOn,values.periods,values.reason,'valid',1,user.id,t,user.id,t,null,row.operation_reason,...dupArgs,values.deduction]));
      const score=await syncScore(db,user,row,true);
      statements.push(...score.statements,attendanceLinkConsistencyGuard(db,stmt,row.id));
      changes.push({id:row.id,memberId:member,before:null,after:snapshot(values,'valid',1),scoreId:score.scoreId,deltaTenths:score.deltaTenths});
    }
    return {statements,changes};
  }
  async function record(db,id){
    const r=await first(db,'SELECT r.*,m.semester_id,m.student_id FROM attendance_records r JOIN semester_students m ON m.id=r.semester_student_id WHERE r.id=?',[id]);
    if(!r)fail(404,'考勤记录不存在');return r;
  }
  async function prepareChange(db,user,id,data,selected){
    user=await recordEditor(db,user,data,staff,fail);
    const old=await record(db,id);
    if(selected&&old.semester_id!==selected.id)fail(404,'该考勤不属于所选学期');
    const sem=selected||await current(db,old.semester_id);writeSemester(sem);
    if(!Number.isInteger(data.version)||old.version!==data.version)fail(409,'该考勤已被修改，请刷新后重试');
    if(!['update','void','restore'].includes(data.action))fail(400,'未知操作');
    if(data.action==='restore'){staff(user);if(old.status!=='void')fail(409,'考勤已经有效');}
    else if(old.status!=='valid')fail(409,'作废考勤请先恢复');
    const previous={kind:old.kind,occurredOn:old.occurred_on,periods:old.periods,reason:old.reason_text,deduction:old.deduction_tenths};
    const values=data.action==='update'?fields(data):previous;
    if(!isDateLabel(values.occurredOn)&&(values.occurredOn<sem.start_date||values.occurredOn>sem.end_date))fail(400,'考勤日期必须在所选学期范围内');
    const explanation=data.explanation!==undefined&&String(data.explanation).trim()?clean(data.explanation,'操作原因',500):({update:'修改考勤',void:'作废考勤',restore:'恢复考勤'}[data.action]);
    if(data.action!=='void')await warn(db,[old.semester_student_id],values,data,id);
    const t=new Date().toISOString(),confirmed=data.confirmDuplicate===true?1:0;
    const status=data.action==='void'?'void':'valid',operation=explanation+(confirmed?'；已确认重复录入':'');
    const periodChanged=values.periods!==old.periods&&attendancePeriodKey(values.periods)!==attendancePeriodKey(old.periods);
    const original=values.kind!==old.kind||values.occurredOn!==old.occurred_on||periodChanged||values.reason!==old.reason_text||values.deduction!==old.deduction_tenths?'':old.original_text;
    const attribution=recordOperator(db,user,'attendance',id,old.version+1,t);
    const guardDuplicate=status==='valid'&&!confirmed;
    const targetKey=attendancePeriodKey(values.periods);
    const dupExpr=guardDuplicate?`(SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM attendance_records r WHERE r.id!=? AND r.semester_student_id=? AND r.occurred_on=? AND r.status='valid' AND r.kind=? AND (${periodKeySql})=?))`:'?';
    const dupArgs=guardDuplicate?[id,old.semester_student_id,values.occurredOn,values.kind,targetKey]:[confirmed];
    const statements=[...attribution,stmt(db,`UPDATE attendance_records SET kind=?,occurred_on=?,periods=?,reason_text=?,status=?,version=?,
      updated_by=?,updated_at=?,voided_at=?,operation_reason=?,duplicate_confirmed=${dupExpr},deduction_tenths=?,original_text=? WHERE id=?`,[
      values.kind,values.occurredOn,values.periods,values.reason,status,old.version+1,user.id,t,data.action==='void'?t:null,operation,...dupArgs,values.deduction,original,id])];
    const score=await syncScore(db,user,{...old,original_text:original,kind:values.kind,occurred_on:values.occurredOn,periods:values.periods,status,updated_at:t,operation_reason:operation,duplicate_confirmed:confirmed,deduction_tenths:values.deduction});
    statements.push(...score.statements,attendanceLinkConsistencyGuard(db,stmt,id));
    const changes=[{id,memberId:old.semester_student_id,before:snapshot(previous,old.status,old.version),
      after:snapshot(values,status,old.version+1),scoreId:score.scoreId,deltaTenths:score.deltaTenths}];
    return {statements,changes,updateIndex:attribution.length};
  }
  async function route({request,db,user,path,url}){
    if(path==='/api/attendance'){
      if(request.method==='GET'){
        const targetStudent=url.searchParams.get('student')||'';
        if(user.role!=='student'&&(!user.student_id||targetStudent!==user.student_id)&&requirePermission){
          await requirePermission(db,user,'attendance.view','当前账号未开通查看全班考勤记录权限');
        }
        return json(await list(db,user,url.searchParams));
      }
      const data=await body(request);
      if(requirePermission&&['leave','late','absent'].includes(data.kind)){
        await requirePermission(db,user,'attendance.'+data.kind,'当前账号未开通该类考勤登记权限');
      }
      const plan=await prepareAdd(db,user,data);
      if(plan.alreadySaved)return json({saved:plan.alreadySaved,alreadySaved:true});
      await db.batch(plan.statements);
      return json({saved:plan.changes.length},201);
    }
    const match=/^\/api\/attendance\/([^/]+)(\/history)?$/.exec(path);
    if(!match)fail(404,'接口不存在');
    if(match[2]&&request.method==='GET'){
      if(user.role!=='advisor')staff(user);
      if(requirePermission)await requirePermission(db,user,'attendance.view','当前账号未开通查看全班考勤记录权限');
      const r=await record(db,match[1]);
      const rows=await all(db,"SELECT action,before_data,after_data,operator_name_snapshot,operation_reason,operated_at FROM effective_audit_logs WHERE entity_type='attendance' AND entity_id=? ORDER BY CAST(json_extract(after_data,'$.version') AS INTEGER),operated_at,id",[r.id]);
      return json({rows});
    }
    if(!match[2]&&request.method==='POST'){
      const data=await body(request);
      const permMap={update:'attendance.edit',void:'attendance.void',restore:'attendance.restore'};
      if(requirePermission&&permMap[data.action]){
        await requirePermission(db,user,permMap[data.action],'当前账号未开通该考勤操作权限');
      }
      const plan=await prepareChange(db,user,match[1],data);
      const result=(await db.batch(plan.statements))[plan.updateIndex];
      if(!result.meta.changes)fail(409,'该考勤已被修改，请刷新后重试');
      return json({saved:true});
    }
    fail(405,'不支持此请求方式');
  }
  return {route,list,prepareAdd,prepareChange};
}
