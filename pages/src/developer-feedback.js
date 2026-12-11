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
      const classNumber=user.classNumber||'10001';
      const created=now(),dayAgo=new Date(Date.parse(created)-86400000).toISOString();
      if(env.DEVELOPER_FEEDBACK_EMAIL_ONLY==='true'){
        const mailbox=env.DEVELOPER_FEEDBACK_QQ_MAILBOX?.trim();
        const authorization=env.DEVELOPER_FEEDBACK_QQ_SMTP_CODE?.trim();
        if(!mailbox||!authorization||!env.SEND_DEVELOPER_FEEDBACK)fail(503,'邮件服务尚未配置，请稍后再试');
        const sentMarker='[已通过邮件发送]', pendingMarker='[邮件发送待确认]';
        const existing=()=>first(db,'SELECT message FROM developer_feedback WHERE account_type=? AND account_id=? AND submission_id=?',owner);
        const duplicate=row=>{
          if(row.message!==sentMarker)fail(409,'该反馈已提交或正在等待发送确认');
          return json({saved:true,delivery:'email',alreadySaved:true},201);
        };
        const old=await existing();if(old)return duplicate(old);
        const fiveMinAgo=new Date(Date.parse(created)-300000).toISOString();
        const placeholderId=uuid(),account=owner.slice(0,2);
        const claimed=await stmt(db,`INSERT INTO developer_feedback (id,submission_id,account_type,account_id,author_name,author_number,class_number,category,title,message,created_at)
          SELECT ?,?,?,?,?,?,?,?,?,?,?
          WHERE (SELECT COUNT(*) FROM developer_feedback WHERE account_type=? AND account_id=? AND created_at>=?)<5
          AND NOT EXISTS (SELECT 1 FROM developer_feedback WHERE account_type=? AND account_id=? AND created_at>=?)
          ON CONFLICT(account_type,account_id,submission_id) DO NOTHING`,
          [placeholderId,submission,...account,user.name,user.student_no,classNumber,data.category,' ',pendingMarker,created,...account,dayAgo,...account,fiveMinAgo]).run();
        if(!claimed.meta.changes){
          const row=await existing();if(row)return duplicate(row);
          fail(429,'提交过于频繁，请稍后再试（每5分钟1次，24小时最多5次）');
        }
        const kind=data.category==='issue'?'使用问题':'功能建议';
        const subject='开发者反馈 · '+classNumber+'班 · '+kind;
        const content=['班级：'+classNumber,'类型：'+kind,'提交时间：'+created,'','具体内容：',message].join('\n');
        try{await env.SEND_DEVELOPER_FEEDBACK({mailbox,authorization,subject,message:content});}
        catch{
          if(placeholderId){try{await stmt(db,'DELETE FROM developer_feedback WHERE id=?',[placeholderId]).run();}catch{}}
          fail(503,'邮件暂未确认发送，请稍后重试');
        }
        await stmt(db,'UPDATE developer_feedback SET message=? WHERE id=?',[sentMarker,placeholderId]).run();
        return json({saved:true,delivery:'email'},201);
      }
      const existing=()=>first(db,'SELECT * FROM developer_feedback WHERE account_type=? AND account_id=? AND submission_id=?',owner);
      const savedResponse=row=>{if(row.title!==title||row.message!==message||row.category!==data.category)fail(409,'本次反馈已提交，请重新发起反馈');return json({saved:true,id:row.id,alreadySaved:true},201);};
      const old=await existing();if(old)return savedResponse(old);
      const daily=await first(db,'SELECT COUNT(*) AS n FROM developer_feedback WHERE account_type=? AND account_id=? AND created_at>=?',[...owner.slice(0,2),dayAgo]);
      if(Number(daily?.n||0)>=10)fail(429,'今日开发者反馈次数已达上限，请明天再试');
      const id=uuid();
      const result=await stmt(db,`INSERT INTO developer_feedback (id,submission_id,account_type,account_id,author_name,author_number,class_number,category,title,message,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_type,account_id,submission_id) DO NOTHING`,[id,submission,...owner.slice(0,2),user.name,user.student_no,classNumber,data.category,title,message,created]).run();
      if(!result.meta.changes)return savedResponse(await existing());
      return json({saved:true,id},201);
    }
    fail(404,'开发者反馈接口不存在');
  };
}
