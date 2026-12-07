// Legacy record foreign keys refer to roster users. Keep those storage references
// while recording the independent advisor identity atomically for each version.
export async function recordEditor(db,user,data,staff,fail){
  if(user.role==='advisor'&&data.action!=='update')fail(403,'导员不能作废或恢复记录');
  return recordWriter(db,user,staff,fail);
}
export async function recordWriter(db,user,staff,fail){
  if(user.role!=='advisor'){staff(user);return user;}
  if(user.advisorIdentity)return user;
  const actor=await db.prepare("SELECT id FROM users WHERE role='admin' AND status='enabled' AND must_change_password=0").first();
  if(!actor)fail(409,'当前班长账号尚未就绪，请联系班长');
  return {...user,id:actor.id,advisorIdentity:{id:user.id,name:user.name,classNumber:user.classNumber}};
}
export function recordOperator(db,user,entity,id,version,time){
  if(!user.advisorIdentity)return [];
  const actor=user.advisorIdentity;
  return [db.prepare('INSERT INTO advisor_record_operators VALUES (?,?,?,?,?,?,?)')
    .bind(entity,id,version,actor.id,actor.name,actor.classNumber,time)];
}
