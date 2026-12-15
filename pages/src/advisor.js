// Advisor accounts and sessions are independent of class rosters and student users.
export function createAdvisorAccess({first,all,stmt,fail,json,clean,hashPassword,verifyPassword,digest,sessionCookie,publicUser,passwordPolicy,body,now,hours,uuid,hex}){
  const tokenFor=()=> 'advisor.'+hex(crypto.getRandomValues(new Uint8Array(32)));
  const store=env=>env.ADVISOR_DB||env.DB;
  const available=db=>first(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='advisor_accounts'",[]);
  const nextTime=(...prevs)=>{const t=now(),floor=prevs.filter(Boolean).sort().at(-1);return floor&&t<=floor?new Date(Date.parse(floor)+1).toISOString():t;};
  async function classes(db,id){
    return (await all(db,'SELECT class_number FROM advisor_classes WHERE advisor_id=? ORDER BY class_number DESC',[id])).map(row=>row.class_number);
  }
  function profile(account,allowed,classNumber){
    return {...account,student_no:account.login_name,student_id:null,role:'advisor',office_name:'',classes:allowed,classNumber};
  }
  async function login(request,env,data){
    const db=store(env);
    if(!await available(db))return null;
    const number=clean(data.studentNo,'登录账号',30);
    const account=await first(db,'SELECT * FROM advisor_accounts WHERE login_name=?',[number]);
    if(!account)return null;
    const password=clean(data.password,'密码',100);
    const t=now();
    if(account.locked_until&&account.locked_until>t)fail(429,'登录失败次数过多，请15分钟后再试或联系管理员重置');
    if(!await verifyPassword(password,account.password_hash)||account.status!=='enabled'){
      await stmt(db,`UPDATE advisor_accounts SET
        failed_attempts=CASE WHEN locked_until IS NOT NULL AND locked_until<=? THEN 1 ELSE failed_attempts+1 END,
        locked_until=CASE WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until<=? THEN 1 ELSE failed_attempts+1 END)>=5 THEN ? ELSE NULL END
        WHERE id=?`,[t,t,hours(.25),account.id]).run();
      fail(401,'账号或密码错误，或账号已停用');
    }
    const allowed=await classes(db,account.id);
    if(!allowed.length)fail(403,'导员账号尚未授权查看班级');
    const token=tokenFor();
    await db.batch([
      stmt(db,'DELETE FROM advisor_sessions WHERE expires_at<? OR revoked_at IS NOT NULL',[t]),
      stmt(db,'INSERT INTO advisor_sessions VALUES (?,?,?,?,?,NULL)',[uuid(),account.id,await digest(token),t,hours(12)]),
      stmt(db,'UPDATE advisor_accounts SET failed_attempts=0,locked_until=NULL,last_login_at=? WHERE id=?',[t,account.id]),
      stmt(db,'INSERT INTO advisor_audit_logs VALUES (?,?,?,?)',[uuid(),account.id,'login',t])
    ]);
    return json({user:publicUser(profile(account,allowed,allowed[0]))},200,{'Set-Cookie':sessionCookie(token,request)});
  }
  async function authenticate(request,env,url){
    const token=/(?:^|;\s*)conduct_session=([^;]+)/.exec(request.headers.get('cookie')||'')?.[1];
    if(!token?.startsWith('advisor.'))return null;
    const db=store(env);
    if(token.length>200||!await available(db))fail(401,'请重新登录');
    const account=await first(db,`SELECT a.*,s.id AS session_id FROM advisor_sessions s
      JOIN advisor_accounts a ON a.id=s.advisor_id
      WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='enabled'`,[await digest(token),now()]);
    if(!account)fail(401,'登录已过期或账号已停用，请重新登录');
    const allowed=await classes(db,account.id);
    const classNumber=url.searchParams.get('class')||allowed[0];
    if(!allowed.includes(classNumber))fail(403,'没有查看该班级的权限');
    const classDb=classNumber==='10002'?env.DB_10002:env.DB;
    if(!classDb)fail(503,'所选班级的数据尚未配置');
    return {user:profile(account,allowed,classNumber),db:classDb};
  }
  async function ownAction(request,env,user,path){
    const db=store(env);
    if(path==='/api/logout'){
      await stmt(db,'UPDATE advisor_sessions SET revoked_at=? WHERE id=?',[now(),user.session_id]).run();
      return json({saved:true},200,{'Set-Cookie':sessionCookie('',request,true)});
    }
    const data=await body(request),password=passwordPolicy(data.newPassword);
    if(!await verifyPassword(String(data.oldPassword||''),user.password_hash))fail(400,'原密码不正确');
    if(await verifyPassword(password,user.password_hash))fail(400,'新密码不能与原密码相同');
    const t=nextTime(user.updated_at),freezeVersion='rotating:'+t;
    const token=tokenFor(),newHash=await hashPassword(password);
    // Two-phase transition: freeze class grants under 'rotating:<t>' & revoke advisor tokens first
    // (blocking concurrent issue/commit), commit central password change, then reopen with fresh grant_version.
    const boundClasses=await classes(db,user.id);
    const frozen=[];
    try{
      for(const classNumber of boundClasses){
        const classDb=classNumber==='10002'?env.DB_10002:env.DB;
        if(!classDb)continue;
        const [hasGrants,hasTokens]=await Promise.all([
          first(classDb,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='advisor_class_grants'",[]),
          first(classDb,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_tokens'",[])
        ]);
        const sync=[];
        if(hasGrants){
          sync.push(stmt(classDb,"UPDATE advisor_class_grants SET active=0,grant_version=?,updated_at=? WHERE class_number=? AND advisor_id=? AND (active=1 OR (active=0 AND grant_version='rotating:'||updated_at))",[freezeVersion,t,classNumber,user.id]));
        }
        if(hasTokens){
          sync.push(stmt(classDb,"UPDATE agent_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE class_number=? AND account_type='advisor' AND account_id=? AND revoked_at IS NULL",[t,classNumber,user.id]));
        }
        if(sync.length){
          const results=await classDb.batch(sync);
          if(hasGrants&&results[0]?.meta?.changes)frozen.push({classNumber,classDb});
        }
      }
      await db.batch([
        stmt(db,'UPDATE advisor_accounts SET password_hash=?,must_change_password=0,updated_at=? WHERE id=?',[newHash,t,user.id]),
        stmt(db,'UPDATE advisor_sessions SET revoked_at=? WHERE advisor_id=?',[t,user.id]),
        stmt(db,'INSERT INTO advisor_sessions VALUES (?,?,?,?,?,NULL)',[uuid(),user.id,await digest(token),t,hours(12)]),
        stmt(db,'INSERT INTO advisor_audit_logs VALUES (?,?,?,?)',[uuid(),user.id,'password_change',t])
      ]);
    }catch(error){
      const rollbackTime=nextTime(t);
      for(const {classNumber,classDb} of frozen){
        try{
          await stmt(classDb,'UPDATE advisor_class_grants SET active=1,grant_version=?,updated_at=? WHERE class_number=? AND advisor_id=? AND active=0 AND grant_version=? AND updated_at=?',[uuid(),rollbackTime,classNumber,user.id,freezeVersion,t]).run();
        }catch{}
      }
      throw error;
    }
    const reopenTime=nextTime(t);
    for(const {classNumber,classDb} of frozen){
      try{
        await stmt(classDb,'UPDATE advisor_class_grants SET active=1,grant_version=?,updated_at=? WHERE class_number=? AND advisor_id=? AND active=0 AND grant_version=? AND updated_at=?',[uuid(),reopenTime,classNumber,user.id,freezeVersion,t]).run();
      }catch{}
    }
    return json({saved:true,user:publicUser({...user,must_change_password:0})},200,{'Set-Cookie':sessionCookie(token,request)});
  }
  const readPaths=new Set(['/api/bootstrap','/api/me','/api/semesters','/api/summary','/api/records','/api/conduct-notice','/api/cadres','/api/cadres/history','/api/attendance']);
  function authorize(request,user,path){
    if(user.role!=='advisor')return;
    if(path==='/api/feedback'&&['GET','POST'].includes(request.method))return;
    if(path==='/api/developer-feedback'&&request.method==='POST')return;
    if(path==='/api/permissions/me'&&request.method==='GET')return;
    if(path==='/api/ai/me'&&request.method==='GET')return;
    if(request.method==='POST'&&['/api/class-report','/api/class-report-link','/api/cadres/manage','/api/records','/api/attendance'].includes(path))return;
    if(request.method==='POST'&&/^\/api\/(records|attendance)\/[^/]+$/.test(path))return;
    if(request.method==='GET'&&/^\/api\/attendance\/[^/]+\/history$/.test(path))return;
    if(request.method!=='GET'||!readPaths.has(path))fail(403,'导员可查看班级数据、登记和修改考勤与操行分、导出Excel及管理班干');
  }
  async function authorizeReportLink(env,{sessionId,userId,classNumber}){
    const db=store(env);
    if(!await available(db))return null;
    const row=await first(db,`SELECT a.*,s.token_hash FROM advisor_sessions s
      JOIN advisor_accounts a ON a.id=s.advisor_id
      JOIN advisor_classes c ON c.advisor_id=a.id AND c.class_number=?
      WHERE s.id=? AND a.id=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='enabled'`,[classNumber,sessionId,userId,now()]);
    if(!row)return null;
    return {tokenHash:row.token_hash,user:profile(row,[classNumber],classNumber)};
  }
  async function recordExport(env,user,semesterId,actionName='export_xlsx'){
    const action=JSON.stringify({action:actionName,classNumber:user.classNumber,semesterId});
    await stmt(store(env),'INSERT INTO advisor_audit_logs VALUES (?,?,?,?)',[uuid(),user.id,action,now()]).run();
  }
  async function agentAccount(env,id,classNumber){
    const account=await first(store(env),`SELECT a.* FROM advisor_accounts a JOIN advisor_classes c ON c.advisor_id=a.id
      WHERE a.id=? AND c.class_number=? AND a.status='enabled'`,[id,classNumber]);
    return account&&profile(account,[classNumber],classNumber);
  }
  return {login,authenticate,ownAction,authorize,authorizeReportLink,recordExport,agentAccount};
}
