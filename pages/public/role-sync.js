let sequence=0;
export function createRoleSync({getUser,request,apply,env=globalThis}){
 const events=new AbortController(),options={signal:events.signal},doc=env.document,win=env.window||env;
 const prefix='conduct.role-sync.v1:',tabId=env.crypto?.randomUUID?.()||String(++sequence)+Math.random(),channel=typeof env.BroadcastChannel==='function'?new env.BroadcastChannel('conduct-role-sync-v1'):null;
 let timer,pending=false,accountKey='',lastSuccess=0,lastVersion='',blockedUntil=0,failures=0,observations=0,disposed=false;
 const now=()=>env.Date.now(),clear=()=>{if(timer!==undefined){env.clearTimeout(timer);timer=undefined;}};
 const active=()=>{const user=getUser();return !disposed&&user&&['admin','cadre','student'].includes(user.role)&&!user.mustChangePassword?user:null;};
 const key=user=>user.classNumber+':'+user.id,interval=()=>getUser()?.role==='student'?60000:30000;
 const eligible=()=>active()&&!doc.hidden&&env.navigator?.onLine!==false;
 const read=name=>{try{return JSON.parse(env.localStorage.getItem(name)||'null');}catch{return null;}};
 const write=(name,value)=>{try{env.localStorage.setItem(name,JSON.stringify(value));}catch{/* Private browsing can fall back to per-tab checks. */}};
 function align(){const user=active();if(user&&key(user)!==accountKey){accountKey=key(user);lastSuccess=0;lastVersion='';blockedUntil=0;failures=0;}return user;}
 function schedule(){clear();if(!eligible()||pending)return;const due=Math.max(blockedUntil,lastSuccess+interval());timer=env.setTimeout(()=>refresh(),Math.max(200,due-now()));}
 function accept(identity,checkedAt,shared=false){
  const user=align();if(!user||!identity||identity.id!==user.id||identity.classNumber!==user.classNumber||!['admin','cadre','student'].includes(identity.role)||typeof identity.officeName!=='string'||identity.officeName.length>80||!Number.isFinite(checkedAt)||checkedAt>now()+1000)return false;
  const version=typeof identity.version==='string'?identity.version:'';if(lastVersion&&(!version||version<lastVersion))return false;
  const newer=version&&(!lastVersion||version>lastVersion);
  if(shared&&checkedAt<=lastSuccess&&!newer)return false;
  if(version)lastVersion=version;lastSuccess=Math.max(lastSuccess,checkedAt);blockedUntil=0;failures=0;observations++;
  const record={identity:{id:identity.id,classNumber:identity.classNumber,role:identity.role,officeName:identity.officeName,version},checkedAt:lastSuccess};
  if(!shared){write(prefix+accountKey,record);channel?.postMessage(record);}
  if(user.role!==identity.role||(user.officeName||'')!==identity.officeName)Promise.resolve(apply(record.identity)).catch(()=>{});
  schedule();return true;
 }
 function observe(identity,owner){observations++;if(owner&&(owner.id!==getUser()?.id||owner.classNumber!==getUser()?.classNumber))return false;return accept(identity,now());}
 function shared(){const user=align();if(!user)return;const record=read(prefix+accountKey);if(record&&now()-record.checkedAt<interval())accept(record.identity,record.checkedAt,true);}
 async function run(force){
  if(!eligible())return;shared();if(now()<blockedUntil||now()-lastSuccess<(force?15000:interval()))return;
  const leaseName=prefix+accountKey+':lease',lease=read(leaseName);if(lease?.owner!==tabId&&lease?.until>now())return;
  write(leaseName,{owner:tabId,until:now()+15000});
  const user=active(),before=observations;
  try{const result=await request();if(active()?.id!==user.id||active()?.classNumber!==user.classNumber)return;if(observations===before&&result?.user)accept({...result.user,version:lastVersion},now());}
  catch(error){if(active()?.id!==user.id||active()?.classNumber!==user.classNumber)return;failures++;const backoff=Math.min(300000,30000*2**Math.min(failures,4));blockedUntil=now()+Math.max(backoff,Math.min(86400000,Number(error.retryAfterMs)||0));}
  finally{const current=read(leaseName);if(current?.owner===tabId){try{env.localStorage.removeItem(leaseName);}catch{}}}
 }
 async function refresh({force=false}={}){
  clear();if(pending||!eligible())return;pending=true;
  try{const user=align();if(env.navigator?.locks?.request){await env.navigator.locks.request(prefix+key(user),{ifAvailable:true},lock=>lock?run(force):undefined);}else await run(force);}
  finally{pending=false;schedule();}
 }
 function seed(){const user=align();if(!user){clear();return;}lastSuccess=now();schedule();}
 function receive(record){if(record&&now()-record.checkedAt<interval())accept(record.identity,record.checkedAt,true);}
 channel?.addEventListener('message',event=>receive(event.data),options);
 win.addEventListener('storage',event=>{if(event.key===prefix+accountKey){try{receive(JSON.parse(event.newValue));}catch{}}},options);
 doc.addEventListener('visibilitychange',()=>doc.hidden?clear():refresh({force:true}),options);
 win.addEventListener('focus',()=>refresh({force:true}),options);win.addEventListener('online',()=>refresh({force:true}),options);win.addEventListener('offline',clear,options);
 win.addEventListener('pageshow',event=>{if(event.persisted)refresh({force:true});},options);
 return {observe,seed,refresh,dispose(){disposed=true;clear();events.abort();channel?.close();}};
}
