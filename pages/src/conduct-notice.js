export function createConductNotice({first,all,fail,json,body,current,writeSemester,admin,audit,validDate}){
  return async function conductNotice(request,db,user,url){
    if(request.method==='GET'){
      const sem=await current(db,url.searchParams.get('semester'));
      const id=url.searchParams.get('id');
      const scope="entity_type='conduct_notice' AND action='publish_notice' AND semester_id=?";
      if(id){
        const cover=url.searchParams.get('cover')==='1';
        const field=cover?'$.cover':'$.rows';
        const row=await first(db,`SELECT json_extract(after_data,?) AS content FROM audit_logs WHERE ${scope} AND id=?`,[field,sem.id,id]);
        if(!row)fail(404,'未找到这次公示');
        if(!cover)return json({rows:JSON.parse(row.content)});
        const jpeg=/^data:image\/jpeg;base64,(\/9j\/[A-Za-z0-9+/]+={0,2})$/.exec(row.content);
        if(!jpeg)fail(404,'未找到公示截图');
        const bytes=Uint8Array.from(atob(jpeg[1]),char=>char.charCodeAt(0));
        return new Response(bytes,{headers:{'Content-Type':'image/jpeg','Cache-Control':'no-store'}});
      }
      const rows=await all(db,`SELECT id, operated_at, json_extract(after_data,'$.date') AS date, json_type(after_data,'$.cover')='text' AS has_cover FROM audit_logs WHERE ${scope} ORDER BY rowid`,[sem.id]);
      return json({publications:rows.map((row,i)=>({id:row.id,number:i+1,date:row.date||(i===0&&sem.start_date<='2026-11-10'&&sem.end_date>='2026-11-10'?'2026-11-10':row.operated_at.slice(0,10)),hasCover:Boolean(row.has_cover)})).reverse()});
    }
    admin(user);
    const data=await body(request);
    if(typeof data.semesterId!=='string'||!data.semesterId||data.semesterId.length>80)fail(400,'请选择公示学期');
    const sem=await current(db,data.semesterId);
    writeSemester(sem);
    if(!validDate(data.date)||data.date<sem.start_date||data.date>sem.end_date)fail(400,'请选择本学期内的公示日期');
    if(typeof data.cover!=='string'||data.cover.length>96000||!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data.cover))fail(400,'请上传有效的公示截图');
    const rows=data.rows;
    if(!Array.isArray(rows)||rows.length<1||rows.length>47||rows.some(row=>!Array.isArray(row)||row.length!==12||row.some(cell=>typeof cell!=='string'||cell.length>5000)))fail(400,'公示表须包含 1 至 47 行学生记录及原表的 12 列');
    const cleaned=rows.map(row=>row.map(cell=>cell.trim()));
    const roster=await all(db,'SELECT name_snapshot FROM semester_students WHERE semester_id=?',[sem.id]);
    const expected=roster.map(row=>row.name_snapshot).sort(),actual=cleaned.map(row=>row[0]).sort();
    if(expected.length!==actual.length||expected.some((name,i)=>name!==actual[i]))fail(400,'公示表中的姓名须与所选学期的全班名单一致');
    for(const row of cleaned){
      if([1,3,5].some(i=>row[i]&&!/^\d+$/.test(row[i]))||[9,10].some(i=>row[i]&&!/^\d+(\.\d+)?$/.test(row[i]))||!/^-?\d+(\.\d+)?$/.test(row[11]))fail(400,'请检查考勤次数、累计分值和合计是否为数字');
    }
    await audit(db,user,'conduct_notice',sem.id,'publish_notice',null,{rows:cleaned,date:data.date,cover:data.cover},'发布全班操行分和考勤公示',null,sem.id).run();
    return json({published:true},201);
  };
}
