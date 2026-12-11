export function canReadDeveloperFeedback(user, env) {
  const studentNo = env?.DEVELOPER_FEEDBACK_STUDENT_NO?.trim();
  return Boolean(studentNo && user?.role === 'admin' && (user.classNumber ?? '10001') === '10001' && user.student_no === studentNo && !user.must_change_password);
}

export function createDeveloperFeedbackRoutes({stmt,first,fail,json,clean,body,now,uuid}){
  const categories=['issue','suggestion'];
  const accountType=user=>user.role==='advisor'?'advisor':'class';
  const fields=(value,keys)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))fail(400,'反馈内容格式无效');};
  return async function developerFeedback(request,db,user,url,env){
    if(url.pathname==='/api/developer-feedback'&&request.method==='GET'){
      if(!canReadDeveloperFeedback(user,env))fail(403,'开发者反馈记录仅开发者本人可查看');
      const page=Number(url.searchParams.get('page')||1);if(!Number.isInteger(page)||page<1||page>50)fail(400,'页码无效');
      const sources=[['10001',env.DB],['10002',env.DB_10002]].filter(([,handle])=>handle),limit=page*20;
      const parts=await Promise.all(sources.map(async([classNumber,handle])=>{
        const [count,rows]=await handle.batch([stmt(handle,'SELECT COUNT(*) AS n FROM developer_feedback',[]),stmt(handle,'SELECT * FROM developer_feedback ORDER BY created_at DESC,id DESC LIMIT ?',[limit])]);
        return {classNumber,count:count.results[0].n,rows:rows.results};
      }));
      const count=parts.reduce((sum,part)=>sum+part.count,0),rows=parts.flatMap(part=>part.rows.map(row=>({...row,class_number:part.classNumber})))
        .sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id)).slice((page-1)*20,page*20);
      return json({rows,count,page});
    }
    if(url.pathname==='/api/developer-feedback'&&request.method==='POST'){
      const data=await body(request);fields(data,['submissionId','category','title','message']);
      if(!categories.includes(data.category))fail(400,'请选择使用问题或功能建议');
      const title=data.title===undefined ? ' ' : clean(data.title,'反馈标题',80);
      const message=clean(data.message,'反馈内容',2000),submission=clean(data.submissionId,'提交标识',80),owner=[accountType(user),user.id,submission];
      const existing=()=>first(db,'SELECT * FROM developer_feedback WHERE account_type=? AND account_id=? AND submission_id=?',owner);
      const savedResponse=row=>{if(row.title!==title||row.message!==message||row.category!==data.category)fail(409,'本次反馈已提交，请重新发起反馈');return json({saved:true,id:row.id,alreadySaved:true},201);};
      const old=await existing();if(old)return savedResponse(old);
      const id=uuid(),created=now(),classNumber=user.classNumber||'10001';
      const result=await stmt(db,`INSERT INTO developer_feedback (id,submission_id,account_type,account_id,author_name,author_number,class_number,category,title,message,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_type,account_id,submission_id) DO NOTHING`,[id,submission,...owner.slice(0,2),user.name,user.student_no,classNumber,data.category,title,message,created]).run();
      if(!result.meta.changes)return savedResponse(await existing());
      return json({saved:true,id},201);
    }
    fail(404,'开发者反馈接口不存在');
  };
}
