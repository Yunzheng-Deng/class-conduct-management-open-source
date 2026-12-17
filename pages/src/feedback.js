export function createFeedbackRoutes({stmt,first,fail,json,clean,body,now,uuid}){
  const categories=['issue','suggestion','other'],statuses=['open','processing','resolved'];
  const topics=['attendance','conduct'];
  const accountType=user=>user.role==='advisor'?'advisor':'class';
  const fields=(value,keys)=>{
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))fail(400,'反馈内容格式无效');
  };
  return async function feedback(request,db,user,url){
    if(url.pathname==='/api/feedback/pending-count'&&request.method==='GET'){
      if(user.role!=='admin')fail(403,'只有班长可以查看全部反馈');
      const row=await first(db,"SELECT COUNT(*) AS n FROM feedback WHERE status IN ('open','processing')",[]);
      return json({count:row.n});
    }
    if(url.pathname==='/api/feedback'&&request.method==='GET'){
      const p=url.searchParams,scope=p.get('scope')|| (user.role==='admin'?'all':'mine');
      if(!['all','mine'].includes(scope))fail(400,'反馈范围无效');
      if(scope==='all'&&user.role!=='admin')fail(403,'只有班长可以查看全部反馈');
      const where=[],args=[],status=p.get('status')||'all';
      if(scope==='mine'){where.push('account_type=? AND account_id=?');args.push(accountType(user),user.id);}
      if(status!=='all'){if(!statuses.includes(status))fail(400,'反馈状态无效');where.push('status=?');args.push(status);}
      const page=Number(p.get('page')||1);if(!Number.isInteger(page)||page<1||page>100000)fail(400,'页码无效');
      const clause=where.length?' WHERE '+where.join(' AND '):'';
      const [count,rows]=await db.batch([
        stmt(db,'SELECT COUNT(*) AS n FROM feedback'+clause,args),
        stmt(db,'SELECT * FROM feedback'+clause+' ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET ?',[...args,(page-1)*20])
      ]);
      return json({rows:rows.results,count:count.results[0].n,page,scope});
    }
    if(url.pathname==='/api/feedback'&&request.method==='POST'){
      const data=await body(request);fields(data,['submissionId','category','title','message']);
      const topic=topics.includes(data.category) ? data.category : null;
      const category=topic ? 'issue' : data.category;
      if(!categories.includes(category))fail(400,'请选择反馈类型');
      const title=data.title===undefined ? ' ' : clean(data.title,'反馈标题',80);
      const message=clean(data.message,'反馈内容',2000),submission=clean(data.submissionId,'提交标识',80);
      const owner=[accountType(user),user.id,submission];
      const existing=()=>first(db,'SELECT * FROM feedback WHERE account_type=? AND account_id=? AND submission_id=?',owner);
      const savedResponse=row=>{
        if(row.title!==title||row.message!==message||row.category!==category||(row.topic??null)!==topic)fail(409,'本次反馈已提交，请重新发起反馈');
        return json({saved:true,id:row.id,alreadySaved:true},201);
      };
      const old=await existing();if(old)return savedResponse(old);
      const id=uuid(),t=now(),dayAgo=new Date(Date.parse(t)-86400000).toISOString();
      const daily=await first(db,'SELECT COUNT(*) AS n FROM feedback WHERE account_type=? AND account_id=? AND created_at>=?',[...owner.slice(0,2),dayAgo]);
      if(Number(daily?.n||0)>=15)fail(429,'今日反馈提交次数已达上限，请明天再试');
      const results=await db.batch([
        stmt(db,`INSERT INTO feedback (id,submission_id,account_type,account_id,author_name,author_number,category,title,message,created_at,updated_at,topic)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_type,account_id,submission_id) DO NOTHING`,
          [id,submission,...owner.slice(0,2),user.name,user.student_no,category,title,message,t,t,topic]),
        stmt(db,`INSERT INTO feedback_events (id,feedback_id,version,status,reply,operator_id,operator_name,created_at)
          SELECT ?,id,1,'open','',?,?,? FROM feedback WHERE id=?`,[uuid(),user.id,user.name,t,id])
      ]);
      if(!results[0].meta.changes)return savedResponse(await existing());
      return json({saved:true,id},201);
    }
    if(request.method==='POST'&&/^\/api\/feedback\/[^/]+$/.test(url.pathname)){
      if(user.role!=='admin')fail(403,'只有班长可以处理反馈');
      const id=clean(decodeURIComponent(url.pathname.split('/')[3]),'反馈ID',80),data=await body(request);
      fields(data,['version','status','reply']);
      if(!statuses.includes(data.status))fail(400,'处理状态无效');
      if(typeof data.reply!=='string'||data.reply.length>2000)fail(400,'回复不能超过2000字');
      const old=await first(db,'SELECT * FROM feedback WHERE id=?',[id]);if(!old)fail(404,'反馈不存在');
      if(!Number.isInteger(data.version)||data.version!==old.version)fail(409,'反馈已被更新，请刷新后重试');
      const t=now(),reply=data.reply.trim(),version=old.version+1;
      try{
        const result=await db.batch([
          stmt(db,'UPDATE feedback SET status=?,reply=?,version=?,updated_at=?,replied_by=?,replied_name=? WHERE id=? AND version=?',
            [data.status,reply,version,t,user.id,user.name,id,old.version]),
          stmt(db,`INSERT INTO feedback_events (id,feedback_id,version,status,reply,operator_id,operator_name,created_at)
            SELECT ?,id,?,?,?,?,?,? FROM feedback WHERE id=? AND version=?`,[uuid(),version,data.status,reply,user.id,user.name,t,id,version])
        ]);
        if(!result[0].meta.changes)fail(409,'反馈已被更新，请刷新后重试');
      }catch(error){if(String(error.message).includes('UNIQUE constraint failed: feedback_events.'))fail(409,'反馈已被更新，请刷新后重试');throw error;}
      return json({saved:true,version});
    }
    fail(404,'反馈接口不存在');
  };
}
