export function createAdvisorCadres({first,all,stmt,fail,json,body,clean,digest,now,offices}){
  const columns='u.id,u.student_id,u.role,u.office_name,u.status,u.updated_at,s.student_no,s.name';
  const list=db=>all(db,'SELECT '+columns+' FROM users u JOIN students s ON s.id=u.student_id ORDER BY s.student_no',[]);
  const snapshot=user=>({id:user.id,student_no:user.student_no,name:user.name,role:user.role,office_name:user.office_name,status:user.status,updated_at:user.updated_at});
  async function change(request,db,actor){
    const data=await body(request);
    const targetId=clean(data.targetId,'学生账号',80);
    const submission=clean(data.submissionId,'提交编号',80);
    const role=data.role;
    if(!['admin','cadre','student'].includes(role))fail(400,'请选择班干职位');
    const officeName=role==='cadre'?data.officeName:'';
    if(role==='cadre'&&!offices.includes(officeName))fail(400,'请选择班委职位');
    const successorId=data.successorId?clean(data.successorId,'接任班长',80):'';
    const requestHash=await digest(JSON.stringify({targetId,role,officeName,successorId,classNumber:actor.classNumber}));
    const existing=await first(db,'SELECT advisor_id,request_hash FROM cadre_management_logs WHERE id=?',[submission]);
    if(existing){
      if(existing.advisor_id!==actor.id||existing.request_hash!==requestHash)fail(409,'提交编号已经使用，请重新打开职位设置');
      return json({saved:true,alreadySaved:true});
    }
    const users=await list(db),target=users.find(user=>user.id===targetId);
    if(!target)fail(404,'该学生账号不在当前班级');
    const current=users.find(user=>user.role==='admin');
    if(!current||current.status!=='enabled')fail(409,'当前班长账号状态需要核对');
    if(target.role===role&&target.office_name===officeName)return json({saved:true,unchanged:true});
    const changes=new Map([[target.id,{...target,role,office_name:officeName}]]);
    if(role==='admin'){
      if(target.status!=='enabled')fail(400,'请先启用接任班长的账号');
      changes.set(current.id,{...current,role:'student',office_name:''});
    }else if(target.role==='admin'){
      const successor=users.find(user=>user.id===successorId);
      if(!successor||successor.id===target.id||successor.status!=='enabled')fail(400,'请同时选择一名账号已启用的接任班长');
      changes.set(successor.id,{...successor,role:'admin',office_name:''});
    }else if(successorId){
      fail(400,'本次职位调整不需要选择接任班长');
    }
    const before=[...changes.keys()].map(id=>snapshot(users.find(user=>user.id===id)));
    if(!data.versions||before.some(user=>data.versions[user.id]!==user.updated_at))fail(409,'班干职位已被更新，请刷新后重新设置');
    const floor=before.map(user=>user.updated_at).filter(Boolean).sort().at(-1),rawStamp=now();
    const stamp=floor&&rawStamp<=floor?new Date(Date.parse(floor)+1).toISOString():rawStamp;
    const after=[...changes.values()].map(user=>snapshot({...user,updated_at:stamp}));
    const title=user=>user.role==='admin'?'班长（团支书）':user.role==='cadre'?user.office_name:'学生';
    const reason=before.map(user=>user.name+'：'+title(user)+' → '+title(after.find(next=>next.id===user.id))).join('；');
    const statements=[stmt(db,'INSERT INTO cadre_management_logs VALUES (?,?,?,?,?,?,?,?,?,?,?)',[
      submission,actor.id,actor.name,actor.classNumber,target.id,target.student_id,requestHash,
      JSON.stringify(before),JSON.stringify(after),reason,stamp
    ])];
    // Demote the outgoing leader before promotion, within the same transaction.
    // A failed precondition, uniqueness check or promotion rolls the whole batch back.
    const updates=after.sort((a,b)=>Number(a.role==='admin')-Number(b.role==='admin'));
    const priorRoles=new Map(before.map(user=>[user.id,user.role]));
    const needsTokenRevoke=user=>user.role==='student'||priorRoles.get(user.id)==='student';
    const hasAgentTokens=updates.some(needsTokenRevoke)&&await first(db,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_tokens'",[]);
    for(const user of updates){
      statements.push(stmt(db,'UPDATE users SET role=?,office_name=?,updated_at=? WHERE id=?',[
        user.role,user.office_name,stamp,user.id
      ]));
      if(hasAgentTokens&&needsTokenRevoke(user)){
        statements.push(stmt(db,"UPDATE agent_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE account_type='class' AND account_id=? AND scope='write' AND revoked_at IS NULL",[stamp,user.id]));
      }
    }
    await db.batch(statements);
    return json({saved:true});
  }
  return async({request,db,user,path,url})=>{
    if(user.role!=='advisor')fail(403,'班长交接及导员班干管理仅限导员操作');
    if(path==='/api/cadres'&&request.method==='GET')return json({rows:await list(db)});
    if(path==='/api/cadres/manage'&&request.method==='POST')return change(request,db,user);
    if(path==='/api/cadres/history'&&request.method==='GET'){
      const page=Math.max(1,Math.min(100000,Math.floor(Number(url.searchParams.get('page'))||1)));
      const count=await first(db,'SELECT COUNT(*) AS n FROM cadre_management_logs',[]);
      const rows=await all(db,'SELECT id,advisor_name,before_data,after_data,operation_reason,operated_at FROM cadre_management_logs ORDER BY operated_at DESC,rowid DESC LIMIT 100 OFFSET ?',[(page-1)*100]);
      return json({rows,page,count:count.n});
    }
    fail(405,'不支持此班干管理操作');
  };
}
