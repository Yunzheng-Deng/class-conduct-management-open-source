import {noticeHeaders,legacyNoticeHeaders} from '../public/notice-workbook.js';
import {renderNoticeImage} from '../public/notice-image.js';
export function createConductNotice({stmt,first,all,fail,json,body,current,writeSemester,admin,audit,validDate,now,uuid}){
  const revisions="entity_type='conduct_notice' AND action IN ('update_notice','void_notice')";
  async function load(db,semester,id){
    const original=await first(db,"SELECT rowid AS revision_order,* FROM audit_logs WHERE entity_type='conduct_notice' AND action='publish_notice' AND semester_id=? AND id=?",[semester,id]);
    if(!original)fail(404,'未找到这次公示');
    const last=await first(db,`SELECT rowid AS revision_order,* FROM audit_logs WHERE ${revisions} AND entity_id=? AND semester_id=? ORDER BY rowid DESC LIMIT 1`,[id,semester]);
    const latest=last||original,snapshot=JSON.parse(latest.after_data);
    if(snapshot.deleted||latest.action==='void_notice')fail(404,'这次公示已删除');
    return {original,latest,snapshot,version:Number(snapshot.version)||1};
  }
  async function validate(db,data,sem){
    if(!validDate(data.date)||data.date<sem.start_date||data.date>sem.end_date)fail(400,'请选择本学期内的公示日期');
    const rows=data.rows;
    if(!Array.isArray(rows)||rows.length<1||rows.length>47||rows.some(row=>!Array.isArray(row)||row.length!==12||row.some(cell=>typeof cell!=='string'||cell.length>5000)))fail(400,'公示表须包含 1 至 47 行学生记录及原表的 12 列');
    const cleaned=rows.map(row=>row.map(cell=>cell.trim()));
    const roster=await all(db,'SELECT name_snapshot FROM semester_students WHERE semester_id=?',[sem.id]);
    const expected=roster.map(row=>row.name_snapshot).sort(),actual=cleaned.map(row=>row[0]).sort();
    if(expected.length!==actual.length||expected.some((name,i)=>name!==actual[i]))fail(400,'公示表中的姓名须与所选学期的全班名单一致');
    for(const row of cleaned)if([1,3,5].some(i=>row[i]&&!/^\d+$/.test(row[i]))||[9,10].some(i=>row[i]&&!/^\d+(\.\d+)?$/.test(row[i]))||!/^-?\d+(\.\d+)?$/.test(row[11]))fail(400,'请检查考勤次数、累计分值和合计是否为数字');
    for(const [key,limit] of [['title',200],['footer',1000]])if(data[key]!==undefined&&(typeof data[key]!=='string'||data[key].length>limit))fail(400,'表格标题或说明过长');
    const headers=data.headers??legacyNoticeHeaders;
    if(!Array.isArray(headers)||headers.length!==12||!headers.every((label,index)=>index===3?['旷课次数','旷课小节数','旷课小节次数'].includes(label):label===noticeHeaders[index]))fail(400,'公示表头格式无效');
    return {rows:cleaned,headers:[...headers],date:data.date,title:data.title?.trim()||'',footer:data.footer?.trim()||'',coverMode:'generated'};
  }
  return async function conductNotice(request,db,user,url){
    if(request.method==='GET'){
      const sem=await current(db,url.searchParams.get('semester')),id=url.searchParams.get('id');
      if(id){
        const {snapshot,version,original}=await load(db,sem.id,id);
        const date=snapshot.date||original.operated_at.slice(0,10);
        if(url.searchParams.get('cover')==='1'){
          const image=renderNoticeImage(snapshot.rows,{headers:snapshot.headers||legacyNoticeHeaders,title:snapshot.title||`软件技术${user.classNumber}班考勤操行分记录表`,...(snapshot.footer?{footer:snapshot.footer}:{})});
          return new Response(image,{headers:{'Content-Type':'image/svg+xml; charset=utf-8','Cache-Control':'no-store'}});
        }
        return json({rows:snapshot.rows,headers:snapshot.headers||legacyNoticeHeaders,date,version,title:snapshot.title||'',footer:snapshot.footer||''});
      }
      const rows=await all(db,`WITH items AS (
        SELECT p.rowid AS publication_order,p.id,p.operated_at,COALESCE((SELECT r.after_data FROM audit_logs r WHERE r.entity_type='conduct_notice' AND r.entity_id=p.id AND r.semester_id=p.semester_id AND r.action IN ('update_notice','void_notice') ORDER BY r.rowid DESC LIMIT 1),p.after_data) AS data
        FROM audit_logs p WHERE p.entity_type='conduct_notice' AND p.action='publish_notice' AND p.semester_id=? ORDER BY p.rowid
      ) SELECT id,operated_at,json_extract(data,'$.date') AS date,COALESCE(json_extract(data,'$.version'),1) AS version,COALESCE(json_extract(data,'$.deleted'),0) AS deleted FROM items ORDER BY publication_order`,[sem.id]);
      return json({nextNumber:rows.length+1,publications:rows.map((row,i)=>({id:row.id,number:i+1,date:row.date||(i===0&&sem.start_date<='2026-11-10'&&sem.end_date>='2026-11-10'?'2026-11-10':row.operated_at.slice(0,10)),hasCover:true,version:row.version,deleted:Boolean(row.deleted)})).filter(row=>!row.deleted).reverse()});
    }
    admin(user);const data=await body(request);
    if(!data||typeof data!=='object'||Array.isArray(data))fail(400,'公示内容格式无效');
    const action=data.action||'publish';
    if(!['publish','update','void'].includes(action))fail(400,'未知公示操作');
    if(typeof data.semesterId!=='string'||!data.semesterId||data.semesterId.length>80)fail(400,'请选择公示学期');
    const sem=await current(db,data.semesterId);writeSemester(sem);
    if(action==='publish'){
      const snapshot=await validate(db,data,sem);
      await audit(db,user,'conduct_notice',sem.id,'publish_notice',null,{...snapshot,version:1},'发布全班操行分和考勤公示',null,sem.id).run();
      return json({published:true},201);
    }
    if(typeof data.id!=='string'||!data.id||data.id.length>80)fail(400,'请选择要修改的公示');
    const old=await load(db,sem.id,data.id);
    if(!Number.isInteger(data.version)||data.version!==old.version)fail(409,'公示已被修改，请刷新后重试');
    const next=action==='void'?{deleted:true,version:old.version+1}: {...await validate(db,data,sem),version:old.version+1};
    const t=now(),logAction=action==='void'?'void_notice':'update_notice';
    const result=await stmt(db,`INSERT INTO audit_logs (id,entity_type,entity_id,semester_id,student_id,action,before_data,after_data,operator_id,operator_name_snapshot,operation_reason,operated_at,request_id)
      SELECT ?,'conduct_notice',?,?,NULL,?,?,?,?,?,?,?,?
      WHERE NOT EXISTS(SELECT 1 FROM audit_logs WHERE ${revisions} AND entity_id=? AND semester_id=? AND rowid>?)`,
      [uuid(),data.id,sem.id,logAction,JSON.stringify(old.snapshot),JSON.stringify(next),user.id,user.name,action==='void'?'删除操行分公示':'修改操行分公示',t,uuid(),data.id,sem.id,old.latest.revision_order]).run();
    if(!result.meta.changes)fail(409,'公示已被修改，请刷新后重试');
    return json({updated:action==='update',deleted:action==='void',version:next.version});
  };
}
