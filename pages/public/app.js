import {DEFAULT_OVERVIEW_SORT,nextOverviewSort,filterAndSortOverview} from './overview-sort.js';
import {bindReasonPicker} from './reason-picker.js';
import {createRoleSync} from './role-sync.js';
import {navigation,createNavigation,bindNavigation} from './bottom-nav.js';
import {enableGlassSelects} from './glass-select.js';
import {enableAutoHideScrollbars} from './scrollbars.js';
import {createFeedbackPage} from './feedback.js';
import {createDeveloperFeedbackPage} from './developer-feedback.js';
import {openAgentTokens} from './agent-tokens.js';
import {createAdvisorCadrePage} from './advisor-cadres.js';
import {enablePullRefresh} from './pull-refresh.js';
import {openDocumentImport} from './document-import.js';
import {newSubmissionId} from './submission-id.js';
import {createNoticePage} from './notice-page.js';
import {hero,recent,management} from './dashboard.js';
import {createPersonalPage} from './personal.js';
import {createAiPages} from './ai-page.js';
import {createPermissionsPage} from './permissions-page.js';
import {recordDateFields,bindRecordDate} from './record-date.js';
import {bindStudentPicker,confirmRegistration} from './student-picker.js';
import {OFFICES,roleTitle,canManageCadres} from './roles.js';
import {createAttendancePage} from './attendance.js';
import {createTemplateExport} from './template-export.js';
import {lastStudentNo,rememberStudentNo,rememberLogin,loadRememberedLogin,forgetPassword,updateRememberedLogin} from './login-memory.js';
import { download, xlsx, pdf } from './export.js';

enableAutoHideScrollbars();
enableGlassSelects();

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const actionName = {delete:'删除',agent_batch:'程序批量写入',create:'新增',update:'修改',void:'作废',restore:'恢复',import:'导入',role:'权限调整',status:'启停账号',reset:'重置密码',name:'姓名更正',publish:'发布标准',publish_notice:'发布操行分公示',update_notice:'修改操行分公示',void_notice:'删除操行分公示',archive:'归档',setup:'初始化',backup:'班级备份',export:'导出',password_change:'本人改密'};
const points = n => (Number(n) / 10).toFixed(1);
const signed = n => (Number(n) > 0 ? '+' : '') + points(n);
const dateTime = value => value ? new Date(value).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai',hour12:false}) : '—';
const today = () => new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const stamp = () => today()+'-'+Date.now();
const state = { user:null,semesters:[],semester:'',reasons:[],members:[],users:[],view:'overview',page:1,filters:{},logsPage:1,logFilters:{},requestId:newSubmissionId() };
const roleSync=createRoleSync({getUser:()=>state.user,request:()=>requestApi('/me',undefined,'GET'),apply:applyRoleIdentity});
const advisorClassKey='conduct.advisorClass';
function rememberAdvisorClass(number){
  try{
    if(number)sessionStorage.setItem(advisorClassKey,number);
    else sessionStorage.removeItem(advisorClassKey);
  }catch{/* The class picker still works if browser storage is unavailable. */}
}
function rememberedAdvisorClass(){
  try{return sessionStorage.getItem(advisorClassKey)||'';}
  catch{return '';}
}
let toastTimer, renderSequence=0, shellMediaController;
function toast(message){const box=$('#toast');box.textContent=message;box.style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>box.style.display='none',5000);}
function notice(message,type=''){return `<div class="notice ${type}">${esc(message)}</div>`;}
function openDialog(html){$('#dialog-body').innerHTML=html;$('#dialog').showModal();}
function closeDialog(){$('#dialog').close();}
$('.dialog-close').onclick=closeDialog;
$('#dialog').addEventListener('click',e=>{if(e.target===$('#dialog'))closeDialog();});
const readCache=new Map();
const cacheableReads=new Set(['/summary','/records','/attendance','/conduct-notice','/users','/cadres','/logs']);
let cacheOwner;
function loadMembers(){return api('/summary?semester='+encodeURIComponent(state.semester)).then(data=>data.rows);}
function api(path,data,method=data===undefined?'GET':'POST'){
  if(cacheOwner!==state.user){readCache.clear();cacheOwner=state.user;}
  if(method!=='GET'||!state.user||!cacheableReads.has(path.split('?')[0]))return requestApi(path,data,method);
  const cached=readCache.get(path);
  if(cached&&Date.now()<cached.until)return cached.promise;
  if(readCache.size>=32)readCache.delete(readCache.keys().next().value);
  const entry={until:Infinity};
  entry.promise=requestApi(path,data,method).then(result=>{
    entry.until=Date.now()+15000;
    return result;
  }).catch(error=>{
    if(readCache.get(path)===entry)readCache.delete(path);
    throw error;
  });
  readCache.set(path,entry);
  return entry.promise;
}
async function requestApi(path,data,method){
  let response,result,timer;
  const identityOwner=state.user;
  const controller=method==='GET'?new AbortController():null;
  const read=async()=>{
    const target=new URL('/api'+path,location.origin);
    if(state.user?.role==='advisor')target.searchParams.set('class',state.user.classNumber);
    response=await fetch(target,{method,credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','X-Conduct-Request':'1'},...(controller?{signal:controller.signal}:{}),...(data===undefined?{}:{body:JSON.stringify(data)})});
    try{return await response.json();}
    catch{throw Error('服务器返回的数据无法读取，请重试。');}
  };
  try{
    result=controller?await Promise.race([read(),new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        reject(Error('读取数据超时，请重试。'));
        controller.abort();
      },12000);
    })]):await read();
  }catch(error){
    if(controller?.signal.aborted||response)throw error;
    throw Error('无法连接系统，请检查网络后重试。');
  }finally{clearTimeout(timer);}
  $('#offline').hidden=true;
  const identityHeader=response.headers.get('X-Conduct-Role');
  if(identityHeader){try{roleSync.observe(JSON.parse(decodeURIComponent(identityHeader)),identityOwner);}catch{}}
  if(identityHeader&&identityOwner&&state.user&&result?.user&&result.user.id===state.user.id&&identityOwner.id===state.user.id&&state.user.role!=='advisor')result.user={...result.user,role:state.user.role,officeName:state.user.officeName,roleTitle:roleTitle(state.user)};
  if(!response.ok){const e=Object.assign(Error(result.error||'操作失败'),result,{status:response.status});
    if(response.status===401&&!['/login','/setup'].includes(path)){state.user=null;readCache.clear();closeDialog();renderLogin();}
    const retryAfter=response.headers.get('Retry-After');
    if(retryAfter)e.retryAfterMs=Math.max(0,Number.isFinite(Number(retryAfter))?Number(retryAfter)*1000:Date.parse(retryAfter)-Date.now());
    throw e;
  }
  if(method!=='GET')readCache.clear();
  return result;
}
async function busy(button,task){const label=button?.textContent;if(button){button.disabled=true;button.textContent='处理中…';}try{return await task();}catch(e){toast(e.message);return null;}finally{if(button?.isConnected){button.disabled=false;button.textContent=label;}}}
function authLayout(content){shellMediaController?.abort();$('#app').innerHTML='<div class="login-page auth-page"><header class="login-band-top" aria-hidden="true"></header><main class="login-form-area"><section class="login-form-card" aria-labelledby="auth-heading"><div class="login-card-brand"><img class="system-badge" src="/class-mark.svg" alt="考勤操行分管理系统徽章" width="112" height="112"><h1 id="auth-heading">班级考勤操行分管理系统</h1></div><div class="auth-content">'+content+'</div><p class="login-internal-note">仅供班级内部使用</p></section></main><footer class="login-band-bottom"><div class="login-footer-text"><span>开发者：Codex &amp; 邓伟禹</span><span>版本号 <strong>V2.1.7</strong></span></div></footer></div>';}
const icon=(paths,extra='')=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${paths}</svg>`;
function renderLogin(){resetOverview();
  rememberAdvisorClass('');
  shellMediaController?.abort();
  $('#offline').hidden=true;
  const eye=icon('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>');
  const eyeOff=icon('<path d="m3 3 18 18M10.6 5.1A12 12 0 0 1 12 5c6.5 0 10 7 10 7a19 19 0 0 1-3.1 3.7M6.1 6.1A21 21 0 0 0 2 12s3.5 7 10 7a11 11 0 0 0 5.1-1.3M10 10a2.8 2.8 0 0 0 4 4"/>');
  const remembered=lastStudentNo();
  $('#app').innerHTML=`<div class="login-page"><header class="login-band-top" aria-hidden="true"></header><main class="login-form-area"><section class="login-form-card" aria-labelledby="login-heading"><div class="login-card-brand"><img class="system-badge" src="/class-mark.svg" alt="考勤操行分管理系统徽章" width="112" height="112"><h1 id="login-heading">班级考勤操行分管理系统</h1></div><div id="login-error" class="login-error" role="alert" aria-live="assertive" hidden>${icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16h.01"/>')}<span id="login-error-text"></span></div><form id="login-form" novalidate><div class="login-field"><label for="login-no">登录账号</label><input id="login-no" name="studentNo" required maxlength="30" autocomplete="username" inputmode="numeric" placeholder="学号或手机号" value="${esc(remembered)}" aria-describedby="login-error-text"></div><div class="login-field"><label for="login-password">密码</label><div class="login-password-wrap"><input id="login-password" name="password" type="password" required maxlength="100" autocomplete="current-password" placeholder="请输入密码" aria-describedby="login-error-text"><button id="toggle-login-password" class="login-toggle-password" type="button" aria-label="显示密码" aria-pressed="false">${eye}</button></div></div><div class="login-options"><label class="login-remember" for="remember-login-password" title="请勿在公共电脑勾选"><input id="remember-login-password" type="checkbox">记住密码</label><span class="login-reset-note">忘记密码请联系班长</span></div><button class="login-submit" id="login-submit" type="submit"><span>登录</span>${icon('<path d="M5 12h14m-5-5 5 5-5 5"/>')}</button><p class="login-internal-note">仅供班级内部使用</p></form></section></main><footer class="login-band-bottom"><div class="login-footer-text"><span>开发者：Codex &amp; 邓伟禹</span><span>版本号 <strong>V2.1.7</strong></span></div></footer></div>`;
  const form=$('#login-form'),number=$('#login-no'),password=$('#login-password'),toggle=$('#toggle-login-password'),button=$('#login-submit');
  let autoFilled=false,autoFilledNo='',inputTouched=false;
  loadRememberedLogin().then(saved=>{
    if(!saved||!form.isConnected||inputTouched||password.value||form.getAttribute('aria-busy')==='true')return;
    if(number.value&&number.value.trim()!==saved.studentNo)return;
    number.value=saved.studentNo;password.value=saved.password;$('#remember-login-password').checked=true;autoFilled=true;autoFilledNo=saved.studentNo;
  });
  $('#remember-login-password').onchange=e=>{inputTouched=true;if(!e.target.checked)forgetPassword().catch(()=>{});};
  toggle.onclick=()=>{const visible=password.type==='password';password.type=visible?'text':'password';toggle.setAttribute('aria-label',visible?'隐藏密码':'显示密码');toggle.setAttribute('aria-pressed',String(visible));toggle.innerHTML=visible?eyeOff:eye;};
  function error(message,field){$('#login-error-text').textContent=message;$('#login-error').hidden=false;if(field){field.setAttribute('aria-invalid','true');field.focus();}}
  number.oninput=()=>{inputTouched=true;number.removeAttribute('aria-invalid');if(autoFilled&&number.value.trim()!==autoFilledNo){password.value='';$('#remember-login-password').checked=false;autoFilled=false;}};
  password.oninput=()=>{inputTouched=true;autoFilled=false;password.removeAttribute('aria-invalid');};
  form.onsubmit=async event=>{
    event.preventDefault();if(button.disabled)return;
    $('#login-error').hidden=true;number.removeAttribute('aria-invalid');password.removeAttribute('aria-invalid');
    const studentNo=number.value.trim();
    if(!studentNo){error('请先填写学号或手机号。',number);return;}
    if(!password.value){error('请先填写密码。',password);return;}
    const controls=[number,password,toggle,$('#remember-login-password'),button];controls.forEach(control=>control.disabled=true);form.setAttribute('aria-busy','true');
    button.innerHTML='<span class="login-spinner" aria-hidden="true"></span><span>正在登录…</span>';
    try{
      let response;try{response=await fetch('/api/login',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Conduct-Request':'1'},body:JSON.stringify({studentNo,password:password.value})});}catch{throw Error('暂时连接不到本地服务，请确认启动窗口仍在运行后重试。');}
      let data;try{data=await response.json();}catch{throw Error('服务暂时无法响应，请稍后重试。');}
      if(!response.ok){if(response.status===401){number.setAttribute('aria-invalid','true');password.setAttribute('aria-invalid','true');if(autoFilled){await forgetPassword().catch(()=>{});$('#remember-login-password').checked=false;autoFilled=false;}}throw Error(data.error||'登录未成功，请检查学号和密码。');}
      let memorySaved=true;
      try{await rememberLogin(studentNo,password.value,$('#remember-login-password').checked);}catch{memorySaved=false;}
      state.user=data.user;await enter();
      if(!memorySaved)toast('已登录，但浏览器未能保存密码，下次请手动输入。');
    }catch(e){
      if(form.isConnected)error(e.message);
      else{state.user=null;renderLogin();$('#login-error-text').textContent=e.message;$('#login-error').hidden=false;}
    }finally{
      if(form.isConnected){controls.forEach(control=>control.disabled=false);form.removeAttribute('aria-busy');button.innerHTML=`<span>登录</span>${icon('<path d="M5 12h14m-5-5 5 5-5 5"/>')}`;}
    }
  };
}

function renderSetup(){authLayout(`<h2>首次启用系统</h2>${notice('只创建班长本人账号。其余同学登录后再批量导入；旧Excel不迁入。')}<form id="setup-form"><label>初始化密钥</label><input name="setupKey" type="password" required autocomplete="off" placeholder="部署时配置的SETUP_KEY"><label>你的固定学号</label><input name="studentNo" required maxlength="30" autocomplete="off"><label>你的姓名</label><input name="name" required maxlength="30" autocomplete="off"><button type="submit" class="primary">创建管理员与本学期</button></form>`);
  $('#setup-form').onsubmit=e=>{e.preventDefault();busy($('button',e.target),async()=>{const r=await api('/setup',Object.fromEntries(new FormData(e.target)));authLayout(`<h2>管理员已创建</h2>${notice('初始密码只显示这一次，请先保存。登录后必须修改密码。','warn')}<div class="credentials">学号：${esc(r.studentNo)}<br>初始密码：${esc(r.password)}</div><button id="save-admin" class="primary" style="margin-top:20px">保存初始凭证</button><button id="to-login" style="margin-top:12px">进入登录</button>`);$('#save-admin').onclick=()=>download(new Blob([`软件技术26305班管理员初始凭证\n学号：${r.studentNo}\n初始密码：${r.password}\n请登录后立即改密，不要公开传播。`],{type:'text/plain;charset=utf-8'}),'管理员初始凭证.txt');$('#to-login').onclick=renderLogin;});};
}
async function enter(bootstrap){resetOverview();
  rememberStudentNo(state.user.studentNo);
  if(state.user.mustChangePassword){authLayout(`<h2>先修改初始密码</h2>${notice('新密码至少10位，须同时包含字母和数字。保存后直接进入系统。')}<div id="password-root"></div>`);passwordForm($('#password-root'));return;}
  if(!bootstrap)bootstrap=await api('/bootstrap?'+new URLSearchParams({semester:state.semester}));
  if(!bootstrap.user){state.user=null;renderLogin();return;}
  state.user=bootstrap.user;
  roleSync.seed();
  rememberAdvisorClass(state.user.role==='advisor'?state.user.classNumber:'');
  state.semesters=bootstrap.semesters;
  await Promise.all([refreshAiMe(),refreshPermissions()]);
  if(!state.semesters.some(s=>s.id===state.semester))state.semester=state.semesters.find(s=>s.status==='current')?.id||state.semesters[0]?.id;
  if(bootstrap?.initial?.semester.id===state.semester){
    cacheOwner=state.user;
    readCache.clear();
    readCache.set('/summary?semester='+encodeURIComponent(state.semester),{until:Date.now()+15000,promise:Promise.resolve(bootstrap.initial)});
  }
  state.detailTab=null;state.view=homeView();await renderShell();
}
const selectedSemester=()=>state.semesters.find(s=>s.id===state.semester);
const isStaff=()=>['admin','cadre'].includes(state.user?.role);
const isAdmin=()=>state.user?.role==='admin';
const canEditRecords=()=>isStaff()||state.user?.role==='advisor';
const hasPermission=key=>state.permissions?.has(key);
const canBrowseClass=()=>hasPermission('summary.view');
const homeView=()=>canBrowseClass()?'overview':state.user.role==='advisor'?'manage':'mine';
const canImportDocuments=()=>isStaff();
const exportTemplateReport=createTemplateExport({state,download,toast,busy,api,openDialog,esc});
function importDocuments(onSaved){
  const semester=selectedSemester(),user=state.user;
  if(!isStaff()||semester?.status!=='current')return;
  openDocumentImport({hasPermission,members:state.members,semester,api,openDialog,esc,withDuplicate,
    active:()=>state.user===user&&isStaff()&&state.semester===semester.id,onSaved});
}
function bindRegistrationTabs(root,title,form,list,importButton){
  if(!form)return;
  const cards=form.querySelectorAll('.attendance-entry-layout>section');
  const date=form.querySelector('[data-date-fields]');
  if(cards.length===2&&date){
    cards[0].append(date);
    cards[0].querySelector('h2').textContent='选择学生';
    cards[1].querySelector('h2').textContent=title+'信息';
  }
  if(!list)return;
  const head=$('.page-head',root);
  head.insertAdjacentHTML('afterend','<div class="sticky-tabs-bar"><div class="switch-tabs"><button data-register="new">登记'+title+'</button><button data-register="list">'+title+'记录</button></div></div>');
  const buttons=$$('[data-register]',root);
  function change(mode){
    state.registerTab=mode;
    form.hidden=mode==='list';list.hidden=!form.hidden;
    if(importButton)importButton.hidden=form.hidden;
    buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.register===mode)));
  }
  buttons.forEach(b=>b.onclick=()=>change(b.dataset.register));
  change(state.registerTab||'new');
}
const attendancePageOptions={hasPermission,canImportDocuments,bindRegistrationTabs,state,api,$,$$,esc,heading,notice,selectedSemester,isStaff,isAdmin,canEditRecords,openDialog,closeDialog,busy,toast,today,dateTime,download,xlsx,pdf,stamp,exportTemplateReport,importDocuments};
const renderAttendance=createAttendancePage(attendancePageOptions);
const renderAttendanceDetails=createAttendancePage({
  ...attendancePageOptions,
  detail: {
    active:()=>state.view==='overview'&&state.detailTab==='attendance',
    header:()=>detailsHeader('attendance'),
    bind:bindDetailsTabs,
    onFilter:({student,from,to,status})=>{
      state.filters={...state.filters,student,from,to,status};
    }
  }
});
const renderAdvisorCadres=createAdvisorCadrePage({state,api,$,$$,esc,heading,openDialog,closeDialog,busy,toast,dateTime});
const renderMine=createPersonalPage({state,api,$,$$,esc,heading,points,signed,openDialog,archivedNotice});
const renderNotice=createNoticePage({state,api,$,esc,heading,notice,busy,toast,dateTime,isAdmin,openDialog,closeDialog});
const renderFeedback=createFeedbackPage({state,api,$,esc,heading,busy,toast,dateTime,isAdmin,openDialog,closeDialog,newSubmissionId});
const isDeveloper=()=>state.user?.role==='admin'&&state.user.isDeveloper===true;
const renderDeveloperFeedback=createDeveloperFeedbackPage({state,api,$,esc,heading,busy,toast,dateTime,isDeveloper,newSubmissionId});
async function refreshAiMe(){
  if(!state.user){state.aiMe=null;return null;}
  try{state.aiMe=await api('/ai/me');}
  catch{state.aiMe={configured:false,enabled:false,canUse:false,canParse:false,tokenLimit:0,tokensUsed:0,remaining:0};}
  return state.aiMe;
}
const {renderAiEntry,renderAiChat,renderAiAdmin}=createAiPages({state,api,$,$$,esc,heading,busy,toast,points,signed,archivedNotice,refreshAiMe});
async function refreshPermissions(){
  if(!state.user){state.permissions=new Set();return state.permissions;}
  try{const res=await api('/permissions/me');state.permissions=new Set(res.permissions||[]);}
  catch{state.permissions=new Set();}
  return state.permissions;
}
const renderPermissions=createPermissionsPage({state,api,$,$$,esc,heading,busy,toast});
const navPaths={notice:'<path d="M4 5h16v14H4zM8 9h8M8 13h8M8 16h4"/>',mine:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',overview:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',entry:'<path d="M12 5v14M5 12h14"/><rect x="3" y="3" width="18" height="18" rx="4"/>',records:'<path d="M8 3H5v18h14V3h-3M9 3h6v4H9zM8 12h8M8 16h5"/>',logs:'<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2"/>',users:'<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 5"/>',cadres:'<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 10-6.3M18 11l1.5 3.2 3.5.5-2.5 2.5.6 3.5-3.1-1.6-3.1 1.6.6-3.5-2.5-2.5 3.5-.5Z"/>' ,standards:'<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',semesters:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18M8 15h2M14 15h2"/>',exports:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>'};
navPaths.feedback='<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-3 2V11.5A8.5 8.5 0 0 1 9.5 3h3a8.5 8.5 0 0 1 8.5 8.5Z"/><path d="M7 9h8M7 13h5"/>';
navPaths.manage=navPaths.overview;
navPaths.overview='<path d="M4 20V10M12 20V4M20 20v-7M2 21h20"/>';
navPaths.register='<path d="M4 12h16M12 4v16"/>';
navPaths.developerFeedback=navPaths.feedback;
navPaths.attendance='<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18m-11 5 2 2 5-5"/>';
navPaths.settings='<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>';
navPaths.termSwitch=navPaths.semesters;
navPaths.permissions='<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><rect x="8.5" y="10" width="7" height="5.5" rx="1"/><path d="M10 10V8a2 2 0 0 1 4 0v2"/>';
navPaths.aiAdmin='<rect x="3" y="7" width="18" height="13" rx="4"/><path d="M12 7V3H9M8.5 12v3m7-3v3M1 12v3m22-3v3"/>';
navPaths.aiEntry='<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z"/>';
navPaths.aiChat=navPaths.aiEntry;
async function logoutAccount(button){await busy(button,async()=>{await api('/logout',{});state.user=null;renderLogin();});}
async function renderShell(){
  const previous=$('.bottom-dock .dock-lens:not([hidden])')?.getBoundingClientRect();
  shellMediaController?.abort();shellMediaController=new AbortController();
  const nav=createNavigation({user:state.user,permissions:state.permissions,view:state.view,icon,paths:navPaths,heading,aiStatus:state.aiMe});
  const classSelector=state.user.role==='advisor'?'<div class="topbar-context"><div class="class-context"><label for="class-picker">查看班级</label><select id="class-picker">'+state.user.classes.map(number=>'<option value="'+esc(number)+'" '+(number===state.user.classNumber?'selected':'')+'>软件技术'+esc(number)+'班</option>').join('')+'</select></div></div>':'';
  $('#app').innerHTML='<div class="shell dock-shell'+(state.user.role==='advisor'?' advisor-shell':'')+'"><section class="workspace"><header class="topbar"><a class="brand" href="#" aria-label="返回首页"><img class="system-brand-badge" src="/class-mark.svg" alt="考勤操行分管理系统徽章" width="44" height="44"><span><strong>软件技术 '+esc(state.user.classNumber||'26305')+' 班</strong><small id="current-term">'+esc(selectedSemester()?.name||'')+'</small></span></a>'+classSelector+'<div class="topbar-account"><div class="identity"><span class="user-avatar" aria-hidden="true">'+esc(state.user.name.slice(-1))+'</span><span class="identity-text"><strong>'+esc(state.user.name)+'</strong><small class="identity-role role-'+esc(state.user.role)+'">'+esc(roleTitle(state.user))+'</small></span></div></div></header><main class="content" id="content" tabindex="-1"></main></section>'+nav.html+'</div>';
  const scrollTopNow=()=>{window.scrollTo({top:0,behavior:'instant'});document.documentElement.scrollTop=0;document.body.scrollTop=0;};
  const go=(view,category)=>{
    if(!navigation(state.user).active(view)&&view!=='settings')return;
    if(view==='feedback'||view==='developerFeedback'){
      if(state.view==='mine')state.returnView='mine';
      else if(state.view!=='feedback'&&state.view!=='developerFeedback')state.returnView='';
    }else{
      state.returnView='';
    }
    state.feedbackCategory=category||'';
    state.registerTab='new';
    overviewPosition=null;scrollTopNow();readCache.clear();state.detailTab=null;state.view=view;state.page=1;state.filters={};state.logsPage=1;state.logFilters={};renderShell().then(()=>scrollTopNow()).catch(e=>toast(e.message));};
  bindNavigation($('.dock-shell'),go,shellMediaController.signal,previous);
  const shellEl=$('.dock-shell'),topbarEl=$('.topbar',shellEl);
  if(shellEl&&topbarEl){
    const syncTopbarHeight=()=>shellEl.style.setProperty('--topbar-h',topbarEl.offsetHeight+'px');
    syncTopbarHeight();
    if(typeof ResizeObserver!=='undefined'){
      const ro=new ResizeObserver(syncTopbarHeight);
      ro.observe(topbarEl);
      shellMediaController.signal.addEventListener('abort',()=>ro.disconnect(),{once:true});
    }
  }
  $('.topbar .brand').onclick=e=>{e.preventDefault();go(homeView());};
  const classPicker=$('#class-picker');
  if(classPicker)classPicker.onchange=()=>switchAdvisorClass(classPicker.value);
  await renderContent();
}
async function switchAdvisorClass(number){
  const previous=state.user,semester=state.semester;
  if(previous.role!=='advisor'||number===previous.classNumber)return;
  ++renderSequence;
  readCache.clear();
  resetOverview();state.user={...previous,classNumber:number};
  state.semester='';state.members=[];state.users=[];
  state.filters={};state.page=1;state.detailTab=null;state.summarySearch='';
  $('#content').innerHTML='<div class="loading">正在切换班级…</div>';
  $('#class-picker').disabled=true;
  try{
    const data=await api('/bootstrap');
    if(!data.user){state.user=null;renderLogin();return;}
    await enter(data);
  }catch(error){
    if(state.user?.id!==previous.id)return;
    state.user=previous;state.semester=semester;
    readCache.clear();
    await renderShell();
    toast(error.message);
  }
}
function heading(title,description,action=''){
  if(title==='考勤操行分反馈'||title==='开发者反馈'){
    title='反馈';description='';
    action='<div class="switch-tabs"><button data-nav="feedback" aria-pressed="'+(state.view==='feedback')+'">考勤操行分反馈</button><button data-nav="developerFeedback" aria-pressed="'+(state.view==='developerFeedback')+'">开发者反馈</button></div>';
  }
  let tabsHtml='';
  const extracted=String(action).replace(/<div class="switch-tabs">[\s\S]*?<\/div>/,match=>{tabsHtml=match;return '';});
  const backTarget=state.view==='aiChat'||((state.view==='feedback'||state.view==='developerFeedback')&&state.returnView==='mine')?'mine':'manage';
  const backLabel=backTarget==='mine'?'我的':'管理中心';
  const showBack=state.view==='aiChat'||(state.user&&navigation(state.user).active(state.view)==='manage'&&state.view!=='manage');
  const backHub=showBack?'<button type="button" class="back-hub" data-nav="'+backTarget+'" aria-label="返回'+backLabel+'">'+icon('<path d="m15 18-6-6 6-6"/>')+'<span>'+backLabel+'</span></button>':'';
  return `<div class="page-head"><div class="page-head-main">${backHub}<div><h1>${title}</h1>${description?`<p class="muted">${description}</p>`:''}</div></div>${['mine','overview'].includes(state.view)?tabsHtml:''}${extracted}</div>${tabsHtml&&!['mine','overview'].includes(state.view)?`<div class="sticky-tabs-bar">${tabsHtml}</div>`:''}`;}
function archivedNotice(){const sem=selectedSemester();return sem?.status==='archived'?notice('当前正在查看已归档学期「'+esc(sem.name)+'」，只能查询和导出，不能修改、作废或恢复。','warn'):'';}
async function renderContent({silent=false}={}){const seq=++renderSequence,root=$('#content');root.dataset.page=state.detailTab?'detail':state.view;if(!silent)root.innerHTML='<div class="loading">正在读取数据…</div>';try{
  if(state.view==='manage'){
    const sem=selectedSemester();
    const termLabel=sem?(sem.name+' · '+(sem.status==='archived'?'已归档':'当前学期')):'';
    root.innerHTML=createNavigation({user:state.user,permissions:state.permissions,view:'manage',icon,paths:navPaths,heading,termLabel}).management();
    management(root,state.user);
    const feedbackIcon=root.querySelector('.hub-link[data-nav="feedback"] i');
    if(state.user.role==='admin'&&feedbackIcon){
      api('/feedback/pending-count').then(({count})=>{
        if(!feedbackIcon.isConnected||!count)return;
        const badge=document.createElement('span');
        badge.className='feedback-count';
        badge.textContent=count>99?'99+':String(count);
        badge.setAttribute('aria-label',count+' 条未解决反馈');
        feedbackIcon.append(badge);
      }).catch(()=>{/* 角标加载失败时仍可进入反馈列表 */});
    }
    return;
  }
  if(state.view==='attendance')return await renderAttendance(undefined,loadMembers());
  if(state.view==='overview'&&state.detailTab)return await renderDetails(loadMembers());
  if(['overview','entry','exports'].includes(state.view)){
    const rows=await loadMembers();if(seq!==renderSequence)return;state.members=rows;
  }
  if(seq!==renderSequence)return;
  await ({mine:renderMine,feedback:renderFeedback,developerFeedback:renderDeveloperFeedback,notice:()=>renderNotice(true),overview:renderOverview,entry:renderEntry,logs:renderLogs,users:renderUsers,cadres:renderCadres,semesters:renderSemesters,exports:renderExports,settings:renderSettings,termSwitch:renderTermSwitch,aiEntry:renderAiEntry,aiChat:renderAiChat,aiAdmin:renderAiAdmin,permissions:renderPermissions}[state.view]||renderOverview)();
}catch(e){
  if(seq!==renderSequence||!root.isConnected)return;
  root.innerHTML=notice(e.message,'error')+'<button type="button" class="primary" id="retry-content">重新读取</button>';
  $('#retry-content',root).onclick=()=>renderContent();
}}
// In-memory only. Keep the clicked row at its previous height even if the list order changes.
let overviewPosition=null;
function resetOverview(){
  state.summaryTab='scores';state.registerTab='new';state.feedbackCategory='';
  overviewPosition=null;
  state.summarySearch='';
  state.summaryBelowBase=false;
  state.summarySort={...DEFAULT_OVERVIEW_SORT};
}
function isElementVisible(el){
  if(!el)return false;
  const style=typeof getComputedStyle==='function'?getComputedStyle(el):null;
  if(style&&(style.display==='none'||style.visibility==='hidden'))return false;
  const rect=el.getBoundingClientRect();
  return rect.width>0||rect.height>0;
}
function overviewContainer(){
  const cards=$('#summary-cards'),body=$('#summary-body');
  if(isElementVisible(cards))return {container:cards,wrap:null};
  return {container:body,wrap:body?.closest('.table-wrap')||null};
}
function rememberOverview(anchor){
  if(state.view!=='overview'||state.detailTab||!canBrowseClass())return;
  const {container,wrap}=overviewContainer();
  if(!container)return;
  const items=$$('[data-detail]',container);
  const first=anchor&&container.contains(anchor)?anchor:items.find(b=>b.getBoundingClientRect().top>=0)||items[0];
  overviewPosition={user:state.user,semester:state.semester,student:first?.dataset.detail,
    offset:first?first.getBoundingClientRect().top:null,top:window.scrollY,left:wrap?.scrollLeft||0,inner:wrap?.scrollTop||0};
}
function restoreOverview(){
  const pos=overviewPosition;
  overviewPosition=null;
  if(!pos||pos.user!==state.user||pos.semester!==state.semester)return;
  const {container,wrap}=overviewContainer();
  if(!container)return;
  if(wrap){wrap.scrollTop=pos.inner;wrap.scrollLeft=pos.left;}
  const anchor=pos.student?$$('[data-detail]',container).find(b=>b.dataset.detail===pos.student):null;
  const top=anchor&&Number.isFinite(pos.offset)?Math.max(0,window.scrollY+anchor.getBoundingClientRect().top-pos.offset):pos.top;
  window.scrollTo({top,behavior:'instant'});
}
function renderOverview(){const rows=state.members,own=state.user.role==='student',sum=(key)=>rows.reduce((a,r)=>a+Number(r[key]),0);
  const baseTenths=Number(selectedSemester()?.base_score_tenths)||2900;
  const belowCount=rows.filter(r=>Number(r.total)<baseTenths).length;
  if(!state.summarySort)state.summarySort={...DEFAULT_OVERVIEW_SORT};
  const sortHead=(key,label)=>own?`<th>${label}</th>`:`<th data-sort-th="${key}" aria-sort="none"><button type="button" class="sort-btn" data-sort-key="${key}"><span>${label}</span><span class="sort-arrow" aria-hidden="true">↕</span></button></th>`;
  const attendance=state.summaryTab==='attendance';
  const tabs='<div class="switch-tabs"><button data-summary-tab="scores" aria-pressed="'+!attendance+'">操行分</button><button data-summary-tab="attendance" aria-pressed="'+attendance+'">考勤</button></div>';
  const badge=esc(state.user.classNumber||'')+' 班';
  const banner=attendance?hero('本学期请假',sum('leave_count'),'次',[['班级人数',rows.length],['旷课小节次数',sum('absent_count')],['迟到次数',sum('late_count')]],badge):
    hero('班级平均分',rows.length?points(sum('total')/rows.length):'—','分',[['班级人数',rows.length],['累计加分','+'+points(sum('plus'))],['累计扣分','−'+points(sum('minus'))]],badge);
  const heads=attendance?[['leave_count','请假次数'],['absent_count','旷课小节次数'],['late_count','迟到次数']]:
    [['plus','累计加分'],['minus','累计扣分'],['total','最终得分']];
  $('#content').innerHTML=heading('班级汇总','',tabs)+archivedNotice()+
    '<div class="dash-layout"><div class="dash-stack">'+banner+'<section class="card" id="dash-recent">正在读取…</section></div>'+
    '<section class="card dash-roster"><div class="table-title"><h2>学生名单</h2><span class="muted">'+esc(selectedSemester().name)+'</span></div>'+
    '<div class="summary-toolbar"><input id="summary-search" placeholder="按学号或姓名查找" aria-label="查找学生">'+
    (attendance?'':'<button type="button" id="summary-below-base" class="summary-filter-btn" aria-pressed="'+Boolean(state.summaryBelowBase)+'">仅看低于基础分（'+belowCount+'）</button>')+
    '</div><div class="table-wrap summary-wrap"><table class="summary-table"><thead><tr>'+sortHead('student_no','学号')+'<th>姓名</th>'+heads.map(h=>sortHead(...h)).join('')+'<th>操作</th></tr></thead><tbody id="summary-body"></tbody></table></div><div id="summary-cards" class="summary-cards"></div></section></div>';
  recent($('#dash-recent'),attendance,{state,api,esc,points,signed,openDialog});
  $$('[data-summary-tab]').forEach(b=>b.onclick=()=>{
    if(b.dataset.summaryTab===state.summaryTab)return;
    state.summaryTab=b.dataset.summaryTab;state.summarySort={...DEFAULT_OVERVIEW_SORT};renderOverview();
  });
  function syncSortHeaders(){
    if(own)return;
    const {key,dir}=state.summarySort||DEFAULT_OVERVIEW_SORT;
    $$('[data-sort-th]').forEach(th=>{
      const k=th.dataset.sortTh,active=k===key;
      th.setAttribute('aria-sort',active?(dir==='asc'?'ascending':'descending'):'none');
      const btn=$('.sort-btn',th),arrow=$('.sort-arrow',th);
      if(btn)btn.classList.toggle('is-active',active);
      if(arrow)arrow.textContent=active?(dir==='asc'?'↑':'↓'):'↕';
    });
  }
  function showRows(){
    const visible=own?rows:filterAndSortOverview(rows,{search:state.summarySearch||'',belowBase:!attendance&&Boolean(state.summaryBelowBase),baseTenths,sort:state.summarySort});
    $('#summary-body').innerHTML=visible.map(r=>`<tr><td>${esc(r.student_no)}</td><td><strong>${esc(r.name)}</strong></td>${attendance?'<td>'+(r.leave_count??0)+'</td><td>'+(r.absent_count??0)+'</td><td>'+(r.late_count??0)+'</td>':'<td class="positive">+'+points(r.plus)+'</td><td class="negative">−'+points(r.minus)+'</td><td><strong>'+points(r.total)+'</strong></td>'}<td><button data-detail="${esc(r.student_id)}">看明细</button></td></tr>`).join('')||'<tr><td colspan="6" class="empty">暂无匹配学生</td></tr>';
    $('#summary-cards').innerHTML=visible.map(r=>`<article class="summary-card"><div class="summary-card-head"><div class="summary-card-meta"><strong>${esc(r.name)}</strong><small>${esc(r.student_no)}</small></div><div class="summary-card-right">${attendance?'':`<strong class="summary-card-total">${points(r.total)}</strong>`}<button type="button" data-detail="${esc(r.student_id)}">看明细</button></div></div><div class="summary-card-stats">${attendance?`<span>请假 <b>${r.leave_count??0}</b> 次</span><span>旷课 <b>${r.absent_count??0}</b> 节</span><span>迟到 <b>${r.late_count??0}</b> 次</span>`:`<span class="positive">加分 +${points(r.plus)}</span><span class="negative">扣分 −${points(r.minus)}</span>`}</div></article>`).join('')||'<div class="empty">暂无匹配学生</div>';
    if(!hasPermission('student.detail')||!hasPermission(attendance?'attendance.view':'score.view')){
      $$('[data-detail]').forEach(b=>b.remove());
    }
    $$('[data-detail]').forEach(b=>b.onclick=()=>{rememberOverview(b);window.scrollTo({top:0,behavior:'instant'});state.detailTab=state.summaryTab;state.filters={student:b.dataset.detail};state.page=1;renderShell().catch(e=>toast(e.message));});
    syncSortHeaders();
  }
  showRows();restoreOverview();
  const search=$('#summary-search');
  if(search){
    search.value=state.summarySearch||'';
    search.oninput=e=>{state.summarySearch=e.target.value.trim();showRows();};
  }
  const belowBtn=$('#summary-below-base');
  if(belowBtn){
    belowBtn.onclick=()=>{
      state.summaryBelowBase=!state.summaryBelowBase;
      belowBtn.setAttribute('aria-pressed',state.summaryBelowBase?'true':'false');
      showRows();
    };
  }
  $$('[data-sort-key]').forEach(btn=>btn.onclick=()=>{
    state.summarySort=nextOverviewSort(state.summarySort,btn.dataset.sortKey);
    showRows();
  });
}
async function withDuplicate(task){
  let confirmed=false, review;
  while(true){
    try{return await task(confirmed,review);}
    catch(error){
      if(!['DUPLICATE','CROSS_DATE_DUPLICATE'].includes(error.code))throw error;
      if(confirmed&&review===error.duplicateReview)throw error;
      const rows=error.duplicates||[];
      const detail=rows.slice(0,8).map(row=>`${row.name} · ${row.occurred_on} · ${row.reason_name||''} · ${signed(row.score_tenths)}分`).join('\n');
      const tail=rows.length>8?`
…共 ${rows.length} 条历史记录`:'';
      const date=error.enteredDate?`
本次日期：${error.enteredDate}`:'';
      if(!confirm(`${error.message}${date}

${detail}${tail}

确定后继续保存。`))return null;
      confirmed=true;
      review=error.duplicateReview;
    }
  }
}
const canBatchVoid=()=>hasPermission('score.void')&&isStaff()&&selectedSemester()?.status==='current';
const isVoidableScore=r=>canBatchVoid()&&r.status==='valid'&&!r.submission_id?.startsWith('attendance:');
function batchVoidBarHtml(rows){
  const eligible=rows.filter(isVoidableScore);
  if(!eligible.length)return '';
  return `<div class="batch-void-bar" data-batch-bar><div class="batch-void-info"><button type="button" data-batch-all>全选本页（${eligible.length}）</button><button type="button" data-batch-clear>清空</button><span class="muted" data-batch-count>已选 0 条</span></div><button type="button" class="danger" data-batch-submit disabled>批量作废</button></div>`;
}
function batchVoidDialog(selectedRows,onSaved){
  const studentCount=new Set(selectedRows.map(r=>r.student_id)).size;
  const deltaTenths=selectedRows.reduce((sum,r)=>sum-r.score_tenths,0);
  const preview=selectedRows.slice(0,8).map(r=>`<li><strong>${esc(r.name)}</strong> · ${esc(r.occurred_on)} · ${esc(r.reason_name)} · <span class="${r.score_tenths>0?'positive':'negative'}">${signed(r.score_tenths)}分</span></li>`).join('');
  openDialog(`<h2>批量作废记录</h2>${notice(`将作废 ${selectedRows.length} 条操行分记录，涉及 ${studentCount} 名学生，分值合计变化 ${signed(deltaTenths)} 分。作废后保留历史，不计入总分。`,'warn')}<ul class="batch-void-preview">${preview}${selectedRows.length>8?`<li class="muted">…等共 ${selectedRows.length} 条记录</li>`:''}</ul><form id="batch-void-form"><div class="form-footer"><button type="submit" class="danger">确认作废（${selectedRows.length}条）</button></div></form>`);
  const form=$('#batch-void-form');
  form.onsubmit=event=>{
    event.preventDefault();
    busy($('button[type="submit"]',form),async()=>{
      const result=await api('/records/batch-void',{items:selectedRows.map(r=>({id:r.id,version:r.version}))});
      closeDialog();
      toast(`已批量作废 ${result.saved} 条记录（涉及 ${result.studentCount} 人）`);
      await onSaved();
    });
  };
}
function bindBatchVoid(container,rows,onSaved){
  const bar=container.querySelector('[data-batch-bar]');
  if(!bar)return;
  const selected=new Set(),rowMap=new Map(rows.filter(isVoidableScore).map(r=>[r.id,r]));
  const countEl=bar.querySelector('[data-batch-count]'),submitBtn=bar.querySelector('[data-batch-submit]');
  const sync=()=>{
    container.querySelectorAll('input[data-void-pick]').forEach(box=>{box.checked=selected.has(box.value);});
    countEl.textContent=`已选 ${selected.size} 条`;
    submitBtn.disabled=selected.size===0;
    submitBtn.textContent=selected.size?`批量作废（${selected.size}）`:'批量作废';
  };
  container.querySelectorAll('input[data-void-pick]').forEach(box=>{
    box.onchange=()=>{if(box.checked)selected.add(box.value);else selected.delete(box.value);sync();};
  });
  bar.querySelector('[data-batch-all]').onclick=()=>{rowMap.forEach((_,id)=>selected.add(id));sync();};
  bar.querySelector('[data-batch-clear]').onclick=()=>{selected.clear();sync();};
  submitBtn.onclick=()=>{
    const picked=[...selected].map(id=>rowMap.get(id)).filter(Boolean);
    if(!picked.length)return;
    batchVoidDialog(picked,onSaved);
  };
  sync();
}
function manualScoreFields(prefix,row={}){return '<label for="'+prefix+'-reason">事由</label><div class="period-field reason-field"><input id="'+prefix+'-reason" name="reason" required maxlength="80" placeholder="选择常用事由或直接填写" autocomplete="off" value="'+esc(row.reason_name||'')+'">'+(isStaff()?'<button type="button" class="period-toggle" aria-label="选择常用事由" aria-haspopup="dialog" aria-expanded="false"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button>':'')+'</div><div class="form-row"><div><label for="'+prefix+'-direction">加分／扣分</label><select id="'+prefix+'-direction" name="direction"><option value="plus" '+(row.score_tenths<0?'':'selected')+'>加分</option><option value="minus" '+(row.score_tenths<0?'selected':'')+'>扣分</option></select></div><div><label for="'+prefix+'-amount">分值（每人）</label><input id="'+prefix+'-amount" name="amount" type="number" min="0.5" max="10000" step="0.5" required inputmode="decimal" placeholder="如 0.5、1、2" value="'+(row.score_tenths?Math.abs(row.score_tenths)/10:'')+'"></div></div><div class="points-preview"><span class="muted">本次记分 · 每人</span><strong id="'+prefix+'-points">—</strong></div>';}
function readManualScore(form){const data=Object.fromEntries(new FormData(form)),amount=Number(data.amount);if(!Number.isFinite(amount)||amount<=0)throw Error('请填写大于0的分值');if(Math.abs(amount*2-Math.round(amount*2))>1e-8)throw Error('分值须为0.5的倍数（如 0.5、1、1.5）');return {reason:data.reason,points:(data.direction==='minus'?-1:1)*amount};}
function bindManualScore(form,prefix){bindRecordDate(form);
  if(isStaff())bindReasonPicker(form,prefix,{api,esc,toast,isAdmin,classKey:state.user});
  const show=()=>{const amount=Number($('#'+prefix+'-amount',form).value),negative=$('#'+prefix+'-direction',form).value==='minus';const preview=$('#'+prefix+'-points',form);preview.textContent=amount>0?(negative?'-':'+')+amount+' 分':'—';preview.className=negative?'negative':'positive';};form.addEventListener('input',show);form.addEventListener('change',show);show();}
function entryRecordsHtml(){
  const exports=isAdmin()?'<div class="export-choice"><button type="button" id="entry-export-xlsx">导出 Excel</button><button type="button" id="entry-export-pdf">导出 PDF</button></div>':'';
  return '<section class="card attendance-list" id="entry-records" aria-labelledby="entry-records-title">'+
    '<div class="table-title"><h2 id="entry-records-title">操行分记录</h2>'+exports+'</div>'+
    filterHtml({})+'<div class="attendance-records" aria-live="polite"><div class="loading">正在读取操行分记录…</div></div><div class="pagination"></div></section>';
}
function entryRecordCard(row){
  return `
    <article class="attendance-record">
      <div class="attendance-record-main">
        ${isVoidableScore(row)?`<label class="batch-void-pick" aria-label="选择 ${esc(row.name)} 的记录"><input type="checkbox" data-void-pick value="${esc(row.id)}"></label>`:''}
        <div class="attendance-student"><strong>${esc(row.name)}</strong><small>${esc(row.student_no)}</small></div>
        <div class="attendance-record-detail">
          <div class="attendance-tags">
            <strong class="record-value ${row.score_tenths>0?'positive':'negative'}">${signed(row.score_tenths)} 分</strong>
            <span class="muted">${esc(row.occurred_on)}</span>
          </div>
          <p class="attendance-reason-text record-value">${esc(row.reason_name)}</p>
          <p class="muted">最近操作：${esc(row.operator_name)} · ${esc(dateTime(row.updated_at))}</p>
        </div>
        ${rowActions(row)}
      </div>
    </article>`;
}
function mountEntryRecords(semester){
  const panel=$('#entry-records');
  const list=$('.attendance-records',panel);
  const pager=$('.pagination',panel);
  const filter=$('#filter-form',panel);
  let filters={},page=1,sequence=0;
  const active=()=>panel.isConnected&&state.view==='entry'&&state.semester===semester.id;

  async function refresh(){
    if(!active())return;
    const request=++sequence;
    try{
      const data=await api('/records?'+params({...filters,status:'valid'},page));
      if(!active()||request!==sequence)return;
      if(page>1&&!data.rows.length){
        page=Math.max(1,Math.ceil(data.count/100));
        return refresh();
      }
      list.innerHTML=data.rows.length?batchVoidBarHtml(data.rows)+data.rows.map(entryRecordCard).join(''):
        '<div class="empty"><strong>暂无操行分记录</strong><p>当前学期或筛选条件下没有记录。</p></div>';
      bindBatchVoid(list,data.rows,refresh);
      pager.innerHTML=`<span>共 ${data.count} 条 · 第 ${data.page} 页</span><button type="button" id="entry-previous" ${page<=1?'disabled':''}>上一页</button><button type="button" id="entry-next" ${page*100>=data.count?'disabled':''}>下一页</button>`;
      $('#entry-previous',pager).onclick=()=>{page=data.page-1;refresh();};
      $('#entry-next',pager).onclick=()=>{page=data.page+1;refresh();};
      $$('[data-record]',list).forEach(button=>{
        button.onclick=()=>recordDialog(data.rows.find(row=>row.id===button.dataset.record),button.dataset.op,refresh);
      });
    }catch(error){
      if(!active()||request!==sequence)return;
      list.innerHTML=notice(error.message,'error')+'<button type="button" id="retry-entry-records">重新读取</button>';
      pager.replaceChildren();
      $('#retry-entry-records',list).onclick=refresh;
    }
  }
  function showLatest(){
    if(!active())return;
    filter.reset();
    filters={};
    page=1;
    return refresh();
  }

  filter.onsubmit=event=>{
    event.preventDefault();
    const next=Object.fromEntries(new FormData(filter));
    if(next.from&&next.to&&next.from>next.to){toast('开始日期不能晚于结束日期');return;}
    filters=next;
    page=1;
    refresh();
  };
  $('#clear-filter',filter).onclick=showLatest;
  for(const format of ['xlsx','pdf']){
    const button=$('#entry-export-'+format,panel);
    if(button)button.onclick=()=>exportTemplateReport(format,button);
  }
  refresh();
  return showLatest;
}
function renderEntry(){
  const rows=state.members,sem=selectedSemester();
  if(!canEditRecords())return;
  const canView=hasPermission('score.view');
  if(!canView&&sem.status!=='current'){$('#content').innerHTML=archivedNotice();return;}
  if(sem.status!=='current'||!(hasPermission('score.plus')||hasPermission('score.minus'))){
    $('#content').innerHTML=heading('操行分登记','')+archivedNotice()+entryRecordsHtml();
    mountEntryRecords(sem);
    return;
  }
  $('#content').innerHTML=heading('操行分登记','',canImportDocuments()?'<button type="button" id="import-documents">导入文档</button>':'')+'<form id="entry-form"><div class="two-col attendance-entry-layout"><section class="card"><h2>1. 选择学生</h2><button type="button" class="mobile-student-trigger"><span class="trigger-main"><strong>选择学生</strong><small data-picker-count>已选0人</small></span><span class="trigger-action">点击选择 ›</span></button><div class="student-picker-panel"><input id="student-search" placeholder="搜索姓名或学号" aria-label="搜索学生"><div class="selection" style="margin-top:12px"><span id="selected-count">已选0人</span><div><button type="button" id="select-visible">选择搜索结果</button> <button type="button" id="clear-selected">清空</button></div></div><div class="students">'+rows.map(r=>'<label class="student-check" data-search="'+esc(r.student_no+' '+r.name)+'"><input type="checkbox" name="members" value="'+esc(r.member_id)+'"><span>'+esc(r.name)+'<small>'+esc(r.student_no)+'</small></span></label>').join('')+'</div></div></section><section class="card"><h2>2. 填写事项</h2>'+manualScoreFields('entry')+recordDateFields('entry','',sem,esc,today())+'<p class="muted">同一人、同一天、同一事由已有记录时，会先提醒，由你核对后决定是否继续。</p><div class="form-footer"><button type="submit" class="primary">确认登记</button></div></section></div></form>'+(canView?entryRecordsHtml():'');
  const direction=$('#entry-direction');
  for(const option of [...direction.options])if(!hasPermission('score.'+option.value))option.remove();
  const showLatest=canView?mountEntryRecords(sem):()=>{};
  bindRegistrationTabs($('#content'),'操行分',$('#entry-form'),$('#entry-records'),$('#import-documents'));
  if($('#import-documents'))$('#import-documents').onclick=()=>importDocuments(showLatest);
  const checked=()=>$$('input[name="members"]:checked'),selectionChanged=()=>{$('#selected-count').textContent='已选'+checked().length+'人';state.requestId=newSubmissionId();};
  bindStudentPicker($('#entry-form'),$('#selected-count'));
  $('#student-search').oninput=e=>$$('.student-check').forEach(l=>l.hidden=!l.dataset.search.includes(e.target.value.trim()));
  $('#select-visible').onclick=()=>{$$('.student-check:not([hidden]) input').forEach(i=>i.checked=true);selectionChanged();};$('#clear-selected').onclick=()=>{checked().forEach(i=>i.checked=false);selectionChanged();};$('#entry-form').oninput=selectionChanged;bindManualScore($('#entry-form'),'entry');
  const entryForm=$('#entry-form'),entryUser=state.user;
  const entryActive=()=>entryForm.isConnected&&state.user===entryUser&&state.semester===sem.id;
  entryForm.onsubmit=e=>{e.preventDefault();busy($('button[type="submit"]',e.target),async()=>{
    if(!entryActive())return;
    const ids=checked().map(i=>i.value);if(!ids.length)throw Error('请至少选择一名学生');
    const values=Object.fromEntries(new FormData(e.target)),score=readManualScore(e.target);
    const submissionId=state.requestId;
    if(!await confirmRegistration(entryForm)||!entryActive())return;
    const result=await withDuplicate((confirmed,duplicateReview)=>entryActive()?api('/records',{semesterId:sem.id,memberIds:ids,...score,date:values.date,submissionId,confirmDuplicate:confirmed,duplicateReview}):null);
    if(result&&entryActive()){$('#clear-selected').click();toast('已保存'+result.saved+'条记录'+(result.alreadySaved?'，本次未重复入账':''));state.requestId=newSubmissionId();await showLatest();}
  });};
}
function filterHtml(filters,forLogs=false){const students=state.members,users=state.users;return `<form id="filter-form" class="toolbar">${forLogs?`<div><label>操作人</label><select name="operator"><option value="">全部操作人</option>${users.map(u=>`<option value="${esc(u.id)}" ${filters.operator===u.id?'selected':''}>${esc(u.name)}</option>`).join('')}</select></div>`:''}<div><label>学生</label>${state.user.role==='student'?`<input value="${esc(state.user.name)}" disabled>`:`<select name="student"><option value="">全部学生</option>${students.map(r=>`<option value="${esc(r.student_id)}" ${filters.student===r.student_id?'selected':''}>${esc(r.name)} · ${esc(r.student_no)}</option>`).join('')}</select>`}</div>${!forLogs?`<div><label>事由</label><input name="reasonText" maxlength="80" value="${esc(filters.reasonText||'')}" placeholder="输入事由关键词"></div>`:''}<div><label>开始日期</label><input name="from" type="date" value="${esc(filters.from||'')}"></div><div><label>结束日期</label><input name="to" type="date" value="${esc(filters.to||'')}"></div><button class="primary" type="submit">查询</button><button type="button" id="clear-filter">清空</button></form>`;}
function params(filters,page=1){return new URLSearchParams({semester:state.semester,...Object.fromEntries(Object.entries(filters).filter(([,v])=>v)),page});}
function bindFilter(isLogs=false){$('#filter-form').onsubmit=e=>{e.preventDefault();const values=Object.fromEntries(new FormData(e.target));if(values.from&&values.to&&values.from>values.to){toast('开始日期不能晚于结束日期');return;}if(isLogs){state.logFilters=values;state.logsPage=1;renderLogs().catch(e=>toast(e.message));}else{state.filters=values;state.page=1;renderRecords().catch(e=>toast(e.message));}};$('#clear-filter').onclick=()=>{if(isLogs){state.logFilters={};state.logsPage=1;renderLogs().catch(e=>toast(e.message));}else{state.filters={};state.page=1;renderRecords().catch(e=>toast(e.message));}};}
function rowActions(r){
  if(!canEditRecords()||selectedSemester().status!=='current')return '';
  if(r.submission_id?.startsWith('attendance:'))return '<span class="badge">随考勤同步</span>';
  const button=(op,label)=>`<button ${op==='void'?'class="danger void-action"':''} data-record="${esc(r.id)}" data-op="${op}">${label}</button>`;
  const actions=r.status==='valid'
    ? (hasPermission('score.edit')?button('update','修改'):'')+(canBatchVoid()?button('void','作废'):'')
    : isStaff()&&hasPermission('score.restore')?button('restore','恢复'):'';
  return actions?`<div class="actions record-actions">${actions}</div>`:'';
}
function detailsHeader(active){
  const buttons=[['scores','操行分明细'],['attendance','考勤明细']].filter(([id])=>hasPermission(id==='scores'?'score.view':'attendance.view'));
  const selected=state.members?.find(r=>r.student_id===state.filters.student);
  return heading(selected?esc(selected.name):'班级汇总',selected?esc(selected.student_no):'','<button type="button" id="details-back">返回汇总名单</button>')+`<div class="export-choice detail-tabs" role="group" aria-label="明细类型">${buttons.map(([id,label])=>`<button type="button" data-detail-tab="${id}" class="${id===active?'primary':''}" aria-pressed="${id===active}">${label}</button>`).join('')}</div>`;
}
function bindDetailsTabs(){
  $('#details-back').onclick=()=>{
    state.detailTab=null;
    state.filters={};
    state.page=1;
    renderContent();
  };
  $$('[data-detail-tab]').forEach(button=>button.onclick=()=>{
    if(button.dataset.detailTab===state.detailTab)return;
    state.detailTab=button.dataset.detailTab;
    state.page=1;
    renderContent();
  });
}
function renderDetails(members){
  if(state.detailTab==='attendance'){
    const {student,from,to,status}=state.filters;
    return renderAttendanceDetails({student,from,to,status},members);
  }
  state.detailTab='scores';
  return renderRecords(members);
}
let recordsSequence=0;
async function renderRecords(members){
  const root=$('#content'),semester=state.semester,seq=++recordsSequence;
  const [data,roster]=await Promise.all([api('/records?'+params({...state.filters,status:'valid'},state.page)),members]);
  if(seq!==recordsSequence||!root.isConnected||state.view!=='overview'||state.detailTab!=='scores'||semester!==state.semester)return;
  if(roster)state.members=roster;
  if(state.page>1&&!data.rows.length){state.page=Math.max(1,Math.ceil(data.count/100));return renderRecords();}
  const showBatch=canBatchVoid()&&data.rows.some(isVoidableScore);
  $('#content').innerHTML=detailsHeader('scores')+archivedNotice()+`<div class="card" id="records-panel">${filterHtml(state.filters)}${data.count?`${batchVoidBarHtml(data.rows)}<div class="table-wrap records-table"><table><thead><tr>${showBatch?'<th style="width:42px">选</th>':''}<th>学生</th><th>日期</th><th>事项</th><th>分值</th>${canEditRecords()?'<th>最近操作人</th><th>操作</th>':''}</tr></thead><tbody>${data.rows.map(r=>`<tr>${showBatch?`<td>${isVoidableScore(r)?`<input type="checkbox" class="batch-void-box" data-void-pick value="${esc(r.id)}" aria-label="选择 ${esc(r.name)}">`:''}</td>`:''}<td>${esc(r.name)}<br><small class="muted">${esc(r.student_no)}</small></td><td class="record-value">${esc(r.occurred_on)}</td><td class="record-value wrap">${esc(r.reason_name)}</td><td class="record-value ${r.score_tenths>0?'positive':'negative'}">${signed(r.score_tenths)}</td>${canEditRecords()?`<td>${esc(r.operator_name)}<br><small class="muted">${esc(dateTime(r.updated_at))}</small></td><td>${rowActions(r)}</td>`:''}</tr>`).join('')}</tbody></table></div><div class="mobile-records">${data.rows.map(r=>`<article class="record-card"><div class="record-card-head"><div class="record-card-title">${isVoidableScore(r)?`<input type="checkbox" class="batch-void-box" data-void-pick value="${esc(r.id)}" aria-label="选择 ${esc(r.name)}">`:''}<strong>${esc(r.name)}</strong></div><strong class="record-value ${r.score_tenths>0?'positive':'negative'}">${signed(r.score_tenths)}分</strong></div><p class="record-value">${esc(r.reason_name)} · ${esc(r.occurred_on)}</p>${canEditRecords()?`<div class="muted">${esc(r.operator_name)} · ${esc(dateTime(r.updated_at))}</div>${rowActions(r)}`:''}</article>`).join('')}</div>`:'<div class="empty">当前条件下没有记录</div>'}<div class="pagination"><span>共${data.count}条 · 第${data.page}页</span><button id="previous" ${state.page<=1?'disabled':''}>上一页</button><button id="next" ${state.page*100>=data.count?'disabled':''}>下一页</button></div></div>`;
  bindBatchVoid($('#records-panel'),data.rows,renderRecords);
  bindDetailsTabs();bindFilter();$('#previous').onclick=()=>{state.page--;renderRecords().catch(e=>toast(e.message));};$('#next').onclick=()=>{state.page++;renderRecords().catch(e=>toast(e.message));};
  $$('[data-record]').forEach(b=>b.onclick=()=>recordDialog(data.rows.find(r=>r.id===b.dataset.record),b.dataset.op));
}
function recordDialog(r,op,onSaved=renderContent){const title={update:'修改记录',void:'作废记录',restore:'恢复记录'}[op];
  openDialog('<h2>'+title+'</h2><p class="muted">'+esc(r.name)+' · '+esc(r.student_no)+'</p>'+notice(r.reason_name+' / '+r.occurred_on+' / '+signed(r.score_tenths)+'分')+'<form id="record-form">'+(op==='update'?manualScoreFields('edit-score',r)+recordDateFields('edit-score',r.occurred_on,selectedSemester(),esc,today()):'')+'<div class="form-footer"><button type="submit" class="'+(op==='void'?'danger':'primary')+'">确认'+title.slice(0,2)+'</button></div></form>');
  const form=$('#record-form');if(op==='update')bindManualScore(form,'edit-score');form.onsubmit=e=>{e.preventDefault();const values=Object.fromEntries(new FormData(form));busy($('button[type="submit"]',form),async()=>{const score=op==='update'?readManualScore(form):{};const result=await withDuplicate((confirmDuplicate,duplicateReview)=>api('/records/'+r.id,{...values,...score,action:op,version:r.version,confirmDuplicate,duplicateReview}));if(result){closeDialog();toast('已保存，操作历史已记录');await onSaved();}});};
}
async function loadUsers(){state.users=(await api('/users')).rows;}
function restoreFromLog(log){
  const attendance=log.entity_type==='attendance';
  const version=JSON.parse(log.after_data).version;
  const title=attendance?'恢复考勤记录':'恢复操行分记录';
  openDialog('<h2>'+title+'</h2><form id="restore-record-form"><div class="form-footer"><button type="submit" class="primary">确认恢复</button></div></form>');
  const form=$('#restore-record-form');
  form.onsubmit=event=>{
    event.preventDefault();
    busy($('button[type="submit"]',form),async()=>{
      const route=(attendance?'/attendance/':'/records/')+encodeURIComponent(log.entity_id);
      const submit=(confirmDuplicate,duplicateReview)=>api(route,{action:'restore',version,confirmDuplicate,duplicateReview});
      let result;
      if(attendance){
        try{result=await submit(false);}catch(error){
          if(error.code!=='ATTENDANCE_DUPLICATE')throw error;
          if(!confirm(error.message+'\n\n确认恢复？'))return;
          result=await submit(true);
        }
      }else{
        result=await withDuplicate(submit);
      }
      if(result){closeDialog();toast('记录已恢复');await renderLogs();}
    });
  };
}

async function undoBatchImportDialog(log){
  const path='/records/batch-import/'+encodeURIComponent(log.entity_id)+'/undo';
  const semester=state.semester,user=state.user;
  const batch=await api(path);
  if(state.view!=='logs'||state.semester!==semester||user!==state.user)return;
  const blocked=batch.conflicts.length>0;
  const lines=(blocked?batch.conflicts:batch.items).map(item=>`<li>${esc(item.name)} · ${esc(item.date)} · ${esc(item.reason)} · ${signed(item.scoreTenths)}分</li>`).join('');
  const summary=`原始 ${batch.total} 条，已作废 ${batch.skippedVoid} 条，修改冲突 ${batch.conflicts.length} 条，未修改且有效 ${batch.items.length} 条。`;
  const impact=blocked?'存在修改冲突，整批暂停撤销，本次不会改变分数。请先核对以下记录。':
    `将撤销 ${batch.items.length} 条，影响 ${batch.studentCount} 人，合计分数变化 ${signed(batch.deltaTenths)} 分。`;
  const formHtml=blocked||!batch.items.length?'':`<form id="undo-batch-form"><div class="form-footer"><button type="submit" class="danger">确认整批撤销</button></div></form>`;
  openDialog(`<h2>整批撤销导入</h2>${notice(summary+impact,'warn')}<ul class="batch-void-preview">${lines}</ul>${formHtml}`);
  if(!formHtml)return;

  const form=$('#undo-batch-form');
  form.onsubmit=e=>{
    e.preventDefault();
    busy($('button[type="submit"]',form),async()=>{
      try{
        const res=await api(path,{review:batch.review});
        closeDialog();
        toast(`已整批撤销 ${res.saved} 条记录`+(res.skippedVoid?`（跳过已作废 ${res.skippedVoid} 条）`:''));
        await renderLogs();
      }catch(error){
        if(error.code==='BATCH_UNDO_CONFLICT'&&Array.isArray(error.conflicts)){
          const list=error.conflicts.slice(0,8).map(c=>`${c.name} · ${c.date} · ${c.reason} · ${signed(c.scoreTenths)}分（v${c.version}）`).join('\n');
          alert(`${error.message}\n\n冲突记录：\n${list}`);
          return;
        }
        throw error;
      }
    });
  };
}
function auditCard(l){
  if(l.entity_type==='score_batch_void'){
    const batch=JSON.parse(l.after_data);
    return `<article class="log"><div class="log-head"><strong>${esc(l.operator_name_snapshot)} · 批量作废 ${esc(batch.count)} 条</strong><time>${esc(dateTime(l.operated_at))}</time></div><p class="muted break">${esc(l.operation_reason)} · ${esc(batch.studentCount)} 人 · 合计 ${signed(batch.deltaTenths)} 分${batch.undoBatchId?` · 撤销批次 ${esc(String(batch.undoBatchId).slice(0,8))}`:''}</p><details data-batch-log="${esc(l.entity_id)}"><summary>查看每笔作废记录</summary><div data-batch-log-items></div></details></article>`;
  }
  if(l.entity_type==='score_batch_import'){
    const batch=JSON.parse(l.after_data);
    const canUndo=l.can_undo&&l.semester_id===state.semester&&selectedSemester().status==='current';
    return `<article class="log"><div class="log-head"><strong>${esc(l.operator_name_snapshot)} · 批量导入 ${esc(batch.count)} 条</strong><time>${esc(dateTime(l.operated_at))}</time></div><p class="muted break">${esc(l.operation_reason)} · ${esc(batch.studentCount)} 人 · 合计 ${signed(batch.deltaTenths)} 分 · 批次 ${esc(String(l.entity_id).slice(0,8))}</p><details data-batch-import="${esc(l.entity_id)}"><summary>查看每笔导入记录</summary><div data-batch-import-items></div></details>${canUndo?`<button type="button" class="danger" data-undo-batch="${esc(l.entity_id)}" style="margin-top:8px">整批撤销</button>`:''}</article>`;
  }
  return `<article class="log"><div class="log-head"><strong>${esc(l.operator_name_snapshot)} · ${esc(actionName[l.action]||l.action)} <span class="badge">${esc(l.entity_type)}</span></strong><time>${esc(dateTime(l.operated_at))}</time></div><p class="muted break" style="margin-top:10px">${esc(l.operation_reason)}<br>对象：${esc(l.entity_id)}</p><details><summary>查看原值与新值</summary><div class="form-row"><div><label>原值</label><pre>${esc(l.before_data?JSON.stringify(JSON.parse(l.before_data),null,2):'无')}</pre></div><div><label>新值</label><pre>${esc(l.after_data?JSON.stringify(JSON.parse(l.after_data),null,2):'无')}</pre></div></div></details>${l.can_restore&&l.semester_id===state.semester&&selectedSemester().status==='current'?`<button type="button" data-restore-log="${esc(l.id)}">恢复记录</button>`:''}</article>`;
}
let logsSequence=0;
async function renderLogs(){
  const root=$('#content'),semester=state.semester,seq=++logsSequence;
  const [users,members,data]=await Promise.all([api('/users'),loadMembers(),api('/logs?'+params({...state.logFilters,groupBatches:'1'},state.logsPage))]);
  if(seq!==logsSequence||!root.isConnected||state.view!=='logs'||semester!==state.semester)return;
  state.users=users.rows;state.members=members;
  $('#content').innerHTML=heading('修订日志','')+`<div class="card">${filterHtml(state.logFilters,true)}${data.rows.map(auditCard).join('')||'<div class="empty">当前条件下没有日志</div>'}<div class="pagination"><span>共${data.count}条 · 第${state.logsPage}页</span><button id="previous" ${state.logsPage<=1?'disabled':''}>上一页</button><button id="next" ${state.logsPage*100>=data.count?'disabled':''}>下一页</button></div></div>`;
  $$('[data-restore-log]').forEach(button=>button.onclick=()=>restoreFromLog(data.rows.find(log=>log.id===button.dataset.restoreLog)));
  $$('[data-undo-batch]',root).forEach(button=>button.onclick=()=>undoBatchImportDialog(data.rows.find(log=>log.entity_type==='score_batch_import'&&log.entity_id===button.dataset.undoBatch)).catch(error=>toast(error.message)));
  $$('[data-batch-log]',root).forEach(details=>{
    let loaded=false,loading=false;
    details.ontoggle=async()=>{
      if(!details.open||loaded||loading)return;
      loading=true;
      const items=$('[data-batch-log-items]',details);
      items.textContent='正在读取作废明细…';
      try{
        const {rows}=await api('/logs/batch-void/'+encodeURIComponent(details.dataset.batchLog));
        items.innerHTML=rows.map(auditCard).join('')||'<p class="muted">没有可显示的逐笔日志</p>';
        $$('[data-restore-log]',items).forEach(button=>button.onclick=()=>restoreFromLog(rows.find(log=>log.id===button.dataset.restoreLog)));
        loaded=true;
      }catch(error){
        items.textContent=error.message+'。收起后重新展开可重试。';
      }finally{loading=false;}
    };
  });
  $$('[data-batch-import]',root).forEach(details=>{
    let loaded=false,loading=false;
    details.ontoggle=async()=>{
      if(!details.open||loaded||loading)return;
      loading=true;
      const items=$('[data-batch-import-items]',details);
      items.textContent='正在读取导入明细…';
      try{
        const {rows,summary}=await api('/logs/batch-import/'+encodeURIComponent(details.dataset.batchImport));
        const stat=summary?`<p class="muted">当前状态：有效未改 ${summary.validCount} 条 · 导入后已修改 ${summary.modifiedCount} 条 · 已作废 ${summary.voidCount} 条</p>`:'';
        items.innerHTML=stat+(rows.map(auditCard).join('')||'<p class="muted">没有可显示的逐笔日志</p>');
        loaded=true;
      }catch(error){
        items.textContent=error.message+'。收起后重新展开可重试。';
      }finally{loading=false;}
    };
  });
  bindFilter(true);$('#previous').onclick=()=>{state.logsPage--;renderLogs().catch(e=>toast(e.message));};$('#next').onclick=()=>{state.logsPage++;renderLogs().catch(e=>toast(e.message));};
}
function parseRoster(text){const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/).filter(l=>l.trim());return lines.map((line,index)=>{const parts=line.split(/[,，\t ]+/).map(s=>s.trim().replace(/^"|"$/g,''));if(index===0&&/学号/.test(parts[0]))return null;if(parts.length!==2)throw Error(`第${index+1}行需要“学号 姓名”两列`);return {studentNo:parts[0],name:parts[1]};}).filter(Boolean);}
function credentialsDialog(rows,title='初始密码'){if(!rows.length){toast('没有新建账号，无需生成密码');return;}openDialog(`<h2>${esc(title)}</h2>${notice('密码仅显示这一次，请下载后单独发给本人。不要发到班级群。','warn')}<div class="credentials">${rows.map(r=>`${esc(r.studentNo)} ${esc(r.name)}\n${esc(r.password)}`).join('\n\n')}</div><div class="form-footer"><button id="download-credentials" class="primary">下载账号密码Excel</button></div>`);$('#download-credentials').onclick=()=>download(xlsx([{name:'初始密码',headers:['学号','姓名','初始密码'],rows:rows.map(r=>[r.studentNo,r.name,r.password])}]),stamp()+'.credentials.xlsx');}
async function renderUsers(){await loadUsers();$('#content').innerHTML=heading('名单与账号','','<button class="primary" id="import-roster">批量导入名单</button>')+notice('导入格式为“学号＋姓名”。已有学号识别为同一学生，不重新生成账号或覆盖密码。')+`<div class="card"><div class="table-title"><h2>账号列表</h2><span class="muted">${state.users.length}人</span></div><input id="users-search" type="search" placeholder="按学号或姓名查找" aria-label="查找账号" style="margin-bottom:14px"><div class="table-wrap users-wrap"><table><thead><tr><th>学号</th><th>姓名</th><th>角色</th><th>状态</th><th>首次改密</th><th>操作</th></tr></thead><tbody>${state.users.map(u=>`<tr data-user-row="${esc(u.student_no+' '+u.name)}"><td>${esc(u.student_no)}</td><td>${esc(u.name)}</td><td>${esc(roleTitle(u))}</td><td>${u.status==='enabled'?'启用':'停用'}</td><td>${u.must_change_password?'待修改':'已完成'}</td><td><div class="actions">${u.role!=='admin'?`<button data-user="${esc(u.id)}" data-action="status">${u.status==='enabled'?'停用':'启用'}</button>`:''}<button data-user="${esc(u.id)}" data-action="reset">重置密码</button><button data-user="${esc(u.id)}" data-action="name">更正姓名</button></div></td></tr>`).join('')}</tbody></table></div><div class="users-cards">${state.users.map(u=>`<article class="summary-card user-card" data-user-row="${esc(u.student_no+' '+u.name)}"><div class="summary-card-head"><div class="summary-card-meta"><strong>${esc(u.name)}</strong><small>${esc(u.student_no)} · ${esc(roleTitle(u))}</small></div><div class="user-card-badges"><span class="badge ${u.status==='enabled'?'':'void'}">${u.status==='enabled'?'启用':'停用'}</span><span class="badge">${u.must_change_password?'待改密':'已改密'}</span></div></div><div class="actions user-card-actions">${u.role!=='admin'?`<button type="button" data-user="${esc(u.id)}" data-action="status">${u.status==='enabled'?'停用':'启用'}</button>`:''}<button type="button" data-user="${esc(u.id)}" data-action="reset">重置密码</button><button type="button" data-user="${esc(u.id)}" data-action="name">更正姓名</button></div></article>`).join('')}</div></div>`;
  $('#users-search').oninput=e=>{const q=e.target.value.trim();$$('[data-user-row]').forEach(el=>el.hidden=!el.dataset.userRow.includes(q));};
  $('#import-roster').onclick=()=>{openDialog(`<h2>批量导入名单</h2><p class="muted">从Excel复制“学号、姓名”两列粘贴在下面，或选择UTF-8编码的CSV／TXT文件。不会导入历史分数。</p><input id="roster-file" type="file" accept=".csv,.txt,.tsv"><form id="roster-form"><label>每行一人，学号在前，姓名在后</label><textarea name="roster" rows="10" required placeholder="学号 姓名"></textarea><div class="form-footer"><button class="primary" type="submit">预览并确认导入</button></div></form>`);$('#roster-file').onchange=async e=>{const file=e.target.files[0];if(file){if(file.size>30000){toast('名单文件过大');return;}$('textarea[name="roster"]').value=await file.text();}};$('#roster-form').onsubmit=e=>{e.preventDefault();busy($('button',e.target),async()=>{const rows=parseRoster(new FormData(e.target).get('roster'));if(rows.length>47||!rows.length)throw Error('请提供1至47人的名单');if(new Set(rows.map(r=>r.studentNo)).size!==rows.length)throw Error('名单中有重复学号');if(!confirm(`导入预览：共${rows.length}人\n\n${rows.map(r=>r.studentNo+' '+r.name).join('\n')}\n\n同学号不覆盖密码。确认导入？`))return;const result=await api('/roster',{rows});closeDialog();await renderUsers();toast(`新增${result.added}名学期成员，当前共${result.count}人`);credentialsDialog(result.credentials);});};};
  $$('[data-user]').forEach(b=>b.onclick=()=>{const u=state.users.find(u=>u.id===b.dataset.user),action=b.dataset.action;openDialog(`<h2>${esc(b.textContent)}</h2><p class="muted">${esc(u.name)} · ${esc(u.student_no)}</p><form id="account-form">${action==='name'?`<label>更正后的姓名</label><input name="name" value="${esc(u.name)}" required maxlength="30">`:''}<label>操作原因</label><textarea name="explanation" required maxlength="500"></textarea><div class="form-footer"><button type="submit" class="primary">确认操作</button></div></form>`);$('#account-form').onsubmit=e=>{e.preventDefault();busy($('button',e.target),async()=>{const result=await api('/users/'+u.id,{...Object.fromEntries(new FormData(e.target)),action,status:u.status==='enabled'?'disabled':'enabled'});closeDialog();if(u.id===state.user.id&&action==='reset'){state.user=null;renderLogin();credentialsDialog([{studentNo:u.student_no,name:u.name,password:result.password}],'管理员重置密码');return;}await renderUsers();toast('账号已更新，原登录会话已撤销');if(result.password)credentialsDialog([{studentNo:u.student_no,name:u.name,password:result.password}],'重置后的初始密码');});};});
}
async function renderCadres(){
  if(state.user.role==='advisor')return renderAdvisorCadres();
  state.users=(await api('/cadres')).rows;
  const cadres=state.users.filter(u=>u.role==='cadre'),students=state.users.filter(u=>u.role==='student');
  const editable=u=>isAdmin()||u.id!==state.user.id&&!(u.role==='cadre'&&u.office_name==='副班长');
  const person=u=>'<article class="cadre-person"><div><strong>'+esc(u.name)+'</strong><p class="muted">'+esc(u.student_no)+' · '+(u.status==='enabled'?'账号启用':'账号停用')+'</p>'+(u.role==='cadre'?'<span class="badge">'+esc(u.office_name||'待设置职位')+'</span>':'')+'</div><div class="cadre-actions">'+(!editable(u)?'<span class="muted">由班长任免</span>':u.role==='cadre'?'<button type="button" data-cadre-user="'+esc(u.id)+'" data-cadre-op="position">'+(u.office_name?'更改职位':'设置职位')+'</button><button type="button" class="danger" data-cadre-user="'+esc(u.id)+'" data-cadre-op="remove">取消班委</button>':'<button type="button" class="primary" data-cadre-user="'+esc(u.id)+'" data-cadre-op="assign">设为班委</button>')+'</div></article>';
  $('#content').innerHTML=heading('班委管理','')+'<section class="card"><div class="table-title"><h2>当前班委</h2><span class="muted">'+cadres.length+'人</span></div><div class="cadre-list">'+(cadres.map(person).join('')||'<div class="empty">尚未指定班委，请从下方选择同学。</div>')+'</div></section><section class="card"><div class="table-title"><h2>从学生中选择</h2><span class="muted">'+students.length+'人</span></div><input id="cadre-search" aria-label="查找同学" placeholder="输入学号或姓名查找"><div id="cadre-candidates" class="cadre-list"></div></section>';
  function bind(){
    $$('[data-cadre-user]').forEach(button=>button.onclick=()=>{
      const target=state.users.find(u=>u.id===button.dataset.cadreUser),remove=button.dataset.cadreOp==='remove',nextRole=remove?'student':'cadre',label=remove?'取消班委':target.role==='cadre'?'更改班委职位':'设为班委';
      openDialog('<div class="attendance-dialog"><h2>'+label+'</h2><p class="muted">'+esc(target.name)+' · '+esc(target.student_no)+'</p><form id="cadre-role-form">'+(!remove?'<label for="cadre-position">班委职位</label><select id="cadre-position" name="officeName" required><option value="">请选择职位</option>'+OFFICES.filter(office=>isAdmin()||office!=='副班长').map(office=>'<option value="'+esc(office)+'" '+(target.office_name===office?'selected':'')+'>'+esc(office)+'</option>').join('')+'</select>':'')+'<div class="form-footer"><button type="submit" class="'+(remove?'danger':'primary')+'">确认'+label+'</button></div></form></div>');
      $('#cadre-role-form').onsubmit=e=>{e.preventDefault();busy($('button[type="submit"]',e.target),async()=>{
        const values=Object.fromEntries(new FormData(e.target));await api('/users/'+target.id,{action:'role',role:nextRole,...values});
        closeDialog();await renderCadres();toast(target.name+(remove?'已恢复为学生':'已设置为'+values.officeName)+'，操作已留痕');
      });};
    });
  }
  function show(query=''){$('#cadre-candidates').innerHTML=students.filter(u=>(u.name+' '+u.student_no).includes(query.trim())).map(person).join('')||'<div class="empty">没有匹配的同学</div>';bind();}
  show();$('#cadre-search').oninput=e=>show(e.target.value);
}
function renderSemesters(){const sem=state.semesters.find(s=>s.status==='current');$('#content').innerHTML=heading('学期管理','只有管理员能调整当前校历或切换学期；归档后所有人只读。')+`<div class="card"><h2>当前学期</h2><form id="semester-update"><label>学期名称</label><input name="name" value="${esc(sem.name)}" required maxlength="80"><div class="form-row"><div><label>开始日期</label><input name="startDate" type="date" value="${sem.start_date}" required></div><div><label>结束日期</label><input name="endDate" type="date" value="${sem.end_date}" required></div></div><label>校历说明</label><textarea name="note" maxlength="1000">${esc(sem.calendar_note)}</textarea><label>修改原因</label><input name="explanation" required maxlength="500"><div class="form-footer"><button class="primary" type="submit">保存当前学期设置</button></div></form></div><div class="card"><h2>创建并切换下一学期</h2>${notice('确认后当前学期永久转为只读，现有名单带入新学期，分数从290.0重新起算。系统会先下载班级备份。','warn')}<form id="semester-switch"><label>新学期名称</label><input name="name" required maxlength="80" placeholder="例如：2026-2027学年第2学期"><div class="form-row"><div><label>开始日期</label><input name="startDate" type="date" required></div><div><label>结束日期</label><input name="endDate" type="date" required></div></div><label>校历说明</label><textarea name="note" maxlength="1000"></textarea><label>切换原因</label><input name="explanation" required maxlength="500"><div class="form-footer"><button class="danger" type="submit">备份并确认切换</button></div></form></div><div class="card"><h2>学期档案</h2>${state.semesters.map(s=>`<p>${esc(s.name)} <span class="badge">${s.status==='current'?'当前':'已归档'}</span><br><small class="muted">${s.start_date} 至 ${s.end_date}</small></p>`).join('')}</div>`;
  for(const [id,action] of [['semester-update','update'],['semester-switch','switch']])$('#'+id).onsubmit=e=>{e.preventDefault();busy($('button[type="submit"]',e.target),async()=>{const values=Object.fromEntries(new FormData(e.target));if(action==='switch'){if(!confirm('确认归档当前学期并开启新学期？归档后不能再改旧学期记录。'))return;await backup();if(!confirm('请确认班级备份已经下载保存，再继续切换。'))return;}await api('/semesters',{...values,action});state.semesters=(await api('/semesters')).rows;state.semester=state.semesters.find(s=>s.status==='current').id;await renderShell();toast(action==='switch'?'新学期已开启，旧学期已归档':'学期设置已保存');});};
}
async function allPages(path,filters){const first=await api(path+'?'+params(filters,1)),rows=[...first.rows];for(let p=2;p<=Math.ceil(first.count/100);p++){const part=await api(path+'?'+params(filters,p));rows.push(...part.rows);}return rows;}
function sheetsFor(kind,rows){if(kind==='summary')return {name:'学期汇总',headers:['学号','姓名','基础分','累计加分','累计扣分','最终得分'],widths:[20,14,12,12,12,12],rows:rows.map(r=>[r.student_no,r.name,290,r.plus/10,r.minus/10,r.total/10])};if(kind==='records')return {name:'记分明细',headers:['学号','姓名','日期','事由','分值','来源说明','最近操作人','最近操作时间'],widths:[18,12,15,22,10,40,12,23],rows:rows.map(r=>[r.student_no,r.name,r.occurred_on,r.reason_name,r.score_tenths/10,r.source_note,r.operator_name,dateTime(r.updated_at)])};return {name:'操作日志',headers:['时间','操作人','操作','对象编号','原因','原值','新值'],widths:[22,12,12,22,30,45,45],rows:rows.map(r=>[dateTime(r.operated_at),r.operator_name_snapshot,actionName[r.action]||r.action,r.entity_id,r.operation_reason,r.before_data||'',r.after_data||''])};}
async function backup(){const data=await api('/backup',{});download(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),`${state.user.classNumber||'26305'}班级备份-${stamp()}.json`);return data;}
function renderAdvisorExports(){
  $('#content').innerHTML=heading('导出与备份','')+archivedNotice()+'<section class="card"><h2>按原表导出</h2><p class="muted">Excel沿用原表格式，包含所选班级、学期的考勤和操行分。</p><div class="export-choice"><button id="template-xlsx" class="primary">按原表下载 Excel</button></div></section>';
  $('#template-xlsx').onclick=e=>exportTemplateReport('xlsx',e.currentTarget);
}
function renderExports(){if(state.user.role==='advisor'){renderAdvisorExports();return;}$('#content').innerHTML=heading('导出与备份','考勤和操行分按原表导出，班级备份用于搬家恢复。')+archivedNotice()+`<section class="card"><h2>按原表导出</h2><p class="muted">Excel沿用原表格式；PDF单页展示完整表格，可放大查看。文件包含所选学期全班有效考勤和操行分。请假、迟到统计登记次数，旷课按每扣2分计1小节统计，时间说明按录入原文放在详情中。</p><div class="export-choice"><button id="template-xlsx" class="primary">按原表下载 Excel</button><button id="template-pdf">按原表下载 PDF</button></div></section><details class="card"><summary>其他数据导出（明细与修订日志）</summary><form id="export-form" style="margin-top:20px"><div class="form-row"><div><label>内容</label><select name="kind"><option value="records">记分明细</option><option value="logs">操作日志</option></select></div><div><label>学生范围（仅明细生效）</label><select name="student"><option value="">全部学生</option>${state.members.map(r=>`<option value="${esc(r.student_id)}">${esc(r.name)} · ${esc(r.student_no)}</option>`).join('')}</select></div></div><div class="form-row"><div><label>事由（仅明细生效）</label><input name="reasonText" maxlength="80" placeholder="输入事由关键词"></div></div><div class="form-row"><div><label>开始日期（明细／日志）</label><input name="from" type="date"></div><div><label>结束日期（明细／日志）</label><input name="to" type="date"></div></div><p class="muted">逐笔明细与修订日志用于核对；公示请使用上方原表导出。导出个人明细或日志前请核对接收范围。</p><div class="export-choice" style="margin-top:20px"><button type="submit" name="format" value="xlsx" class="primary">下载Excel</button><button type="submit" name="format" value="pdf">下载PDF</button></div><div id="export-progress" class="export-progress" role="status"></div></form></details><div class="card"><h2>班级备份与恢复</h2>${notice('备份含密码摘要和个人明细，请由你单独保管，不要发到班级群。恢复后所有账号需重新登录。','warn')}<p class="muted">每天启动会自动生成日备份。记分结束后仍建议下载班级备份，并额外存一份到另一台设备。</p><button class="primary" id="full-backup">下载班级数据备份</button><hr class="hr"><h3>核验恢复文件</h3><p class="muted">选择备份可检查完整性和数据数量，不会改动当前数据。正式恢复使用交付包中的恢复工具，导入到新建空数据库后再切换连接，保留原库便于回退。</p><input id="check-backup" type="file" accept=".json"><div id="backup-check-result" style="margin-top:15px"></div></div>`;
  for(const format of ['xlsx','pdf'])$('#template-'+format).onclick=e=>exportTemplateReport(format,e.currentTarget);
  $('#export-form').onsubmit=e=>{e.preventDefault();const button=e.submitter,format=button.value;busy(button,async()=>{const values=Object.fromEntries(new FormData(e.target)),{kind,...filters}=values;if(filters.from&&filters.to&&filters.from>filters.to)throw Error('开始日期不能晚于结束日期');const status=$('#export-progress');status.textContent='正在读取报表数据…';
    try{const rows=kind==='summary'?(await api('/summary?semester='+state.semester)).rows:await allPages(kind==='records'?'/records':'/logs',kind==='records'?{...filters,status:'valid'}:filters);
      const sheet=sheetsFor(kind,rows),time=dateTime(new Date().toISOString()),sem=selectedSemester();
      await api('/export-log',{kind,filters:{...filters,semester:state.semester,format}});
      let blob;if(format==='xlsx')blob=xlsx([sheet,{name:'导出说明',headers:['项目','内容'],rows:[['班级',`软件技术${state.user.classNumber||'26305'}班`],['学期',sem.name],['导出时间',time],['基础分','290.0'],['计算口径','仅有效记录参与汇总；按学号排列，不设排名'],['筛选条件',JSON.stringify(filters)]]}]);
      else blob=await pdf(`软件技术${state.user.classNumber||'26305'}班 · ${sheet.name}`,`${sem.name} | 导出时间 ${time} | 不设排名`,sheet,message=>status.textContent=message);
      download(blob,`${sheet.name}-${stamp()}.${format}`);status.textContent='文件已生成，请在浏览器下载列表中查看。';
    }catch(err){status.textContent='导出未完成，请重试。';throw err;}
  });};
  $('#full-backup').onclick=e=>busy(e.target,async()=>{await backup();toast('班级备份已生成，请保存到安全位置');});
  $('#check-backup').onchange=e=>busy(null,async()=>{const f=e.target.files[0];if(!f)return;if(f.size>100*1024*1024)throw Error('文件超过100MB，请使用恢复工具检查');const data=JSON.parse(await f.text());if(data.format!=='class-26305-backup'||![1,2,3,4,5,6,7,8,9,10,11].includes(data.version))throw Error('不是本系统支持的备份');const {sha256,...payload}=data;const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload))))].map(b=>b.toString(16).padStart(2,'0')).join('');if(hash!==sha256)throw Error('备份完整性校验失败，文件可能已被修改');$('#backup-check-result').innerHTML=notice(`校验通过。备份时间：${dateTime(data.exportedAt)}；学生${data.tables.students.length}人，学期${data.tables.semesters.length}个，记分${data.tables.score_records.length}条，考勤${data.tables.attendance_records?.length||0}条，日志${data.tables.audit_logs.length}条。当前系统未作任何修改。`);});
}
function passwordForm(root){
  const auth=!!root.closest('.login-page'),eye=icon('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>');
  const fields=[['oldPassword','原密码','current-password'],['newPassword','新密码','new-password'],['confirmPassword','再次输入新密码','new-password']];
  root.innerHTML='<form id="password-form" novalidate><div id="password-error" class="'+(auth?'login-error':'notice error')+'" role="alert" aria-live="assertive" hidden><span id="password-error-text"></span></div>'+fields.map(([name,label,autocomplete])=>'<div class="'+(auth?'login-field':'password-field')+'"><label for="password-'+name+'">'+label+'</label><div class="'+(auth?'login-password-wrap':'')+'"><input id="password-'+name+'" name="'+name+'" type="password" required '+(name==='oldPassword'?'':'minlength="10" ')+'maxlength="100" autocomplete="'+autocomplete+'" placeholder="'+(name==='oldPassword'?'请输入当前密码':name==='newPassword'?'至少10位，同时包含字母和数字':'请再次输入新密码')+'" aria-describedby="password-error-text">'+(auth?'<button class="login-toggle-password" type="button" data-password-toggle="'+name+'" aria-label="显示'+label+'" aria-pressed="false">'+eye+'</button>':'')+'</div></div>').join('')+'<div class="form-footer"><button class="'+(auth?'login-submit':'primary')+'" type="submit">保存新密码</button></div></form>';
  const form=$('#password-form'),button=$('button[type="submit"]',form),error=$('#password-error'),message=$('#password-error-text');
  const showError=(text,field)=>{message.textContent=text;error.hidden=false;if(field){field.setAttribute('aria-invalid','true');field.focus();}};
  $$('[data-password-toggle]',form).forEach(toggle=>toggle.onclick=()=>{const field=$('[name="'+toggle.dataset.passwordToggle+'"]',form),visible=field.type==='password';field.type=visible?'text':'password';toggle.setAttribute('aria-pressed',String(visible));toggle.setAttribute('aria-label',(visible?'隐藏':'显示')+fields.find(([name])=>name===field.name)[1]);});
  form.oninput=e=>e.target.removeAttribute('aria-invalid');
  form.onsubmit=async event=>{
    event.preventDefault();if(button.disabled)return;error.hidden=true;$$('input',form).forEach(i=>i.removeAttribute('aria-invalid'));
    const values=Object.fromEntries(new FormData(form)),old=$('[name="oldPassword"]',form),next=$('[name="newPassword"]',form),confirm=$('[name="confirmPassword"]',form);
    if(!values.oldPassword){showError('请填写原密码',old);return;}
    if(values.newPassword.length<10||values.newPassword.length>100||!/[A-Za-z]/.test(values.newPassword)||!/\d/.test(values.newPassword)){showError('新密码需要10至100位，同时包含字母和数字',next);return;}
    if(values.newPassword!==values.confirmPassword){showError('两次输入的新密码不一致',confirm);return;}
    const controls=$$('input,button',form);controls.forEach(i=>i.disabled=true);form.setAttribute('aria-busy','true');button.innerHTML=(auth?'<span class="login-spinner" aria-hidden="true"></span>':'')+'正在保存…';
    try{
      const result=await api('/password',values);try{await updateRememberedLogin(state.user.studentNo,values.newPassword);}catch{await forgetPassword().catch(()=>{});}state.user=result.user;await enter();toast('密码已修改');
    }catch(e){if(form.isConnected)showError(e.message,e.message.includes('原密码')?old:null);}
    finally{if(form.isConnected){controls.forEach(i=>i.disabled=false);form.removeAttribute('aria-busy');button.textContent='保存新密码';}}
  };
}
function renderTermSwitch(){
  const root=$('#content');
  const rows=state.semesters.map(s=>{
    const active=s.id===state.semester;
    const statusText=s.status==='archived'?'已归档':'当前学期';
    const range=s.start_date&&s.end_date?` · ${s.start_date} 至 ${s.end_date}`:'';
    return `<button type="button" class="hub-link${active?' is-selected':''}" data-term-id="${esc(s.id)}" aria-pressed="${active}"><i>${icon(navPaths.semesters)}</i><span><strong>${esc(s.name)}</strong><small>${statusText}${esc(range)}</small></span>${active?'<b style="color:var(--mint);font-size:13px;white-space:nowrap">当前查看 ✓</b>':icon('<path d="m9 5 7 7-7 7"/>')}</button>`;
  }).join('');
  root.innerHTML=heading('切换学期','选择要查看的当前或历史学期。')+`<div class="card">${rows||'<div class="empty">暂无学期数据</div>'}</div>`;
  $$('[data-term-id]',root).forEach(btn=>btn.onclick=()=>{
    const id=btn.dataset.termId;
    if(id===state.semester)return;
    resetOverview();readCache.clear();state.semester=id;state.detailTab=null;state.page=1;state.filters={};state.logsPage=1;
    const cur=selectedSemester();
    const termEl=$('#current-term');
    if(termEl)termEl.textContent=cur.name;
    renderTermSwitch();
    toast('已切换至 '+cur.name);
  });
}
function renderSettings(){$('#content').innerHTML=heading('个人设置','保存新密码后保持登录。')+`<div class="card"><h2>${esc(state.user.name)}</h2><p class="muted">${state.user.role==='advisor'?'登录账号':'固定学号'}：${esc(state.user.studentNo)} · ${esc(roleTitle(state.user))}</p><div id="password-root" style="max-width:460px"></div></div><div class="actions">${state.user.agentAvailable?'<button id="agent-tokens" type="button">接入令牌</button>':''}<button id="logout" class="danger">退出登录</button></div>`;$('#content').insertAdjacentHTML('beforeend','<div class="version-note"><span>仅供班级内部使用</span><span>开发者：Codex &amp; 邓伟禹</span><small>版本号 V2.1.7</small></div>');
  passwordForm($('#password-root'));const agentTokens=$('#agent-tokens');if(agentTokens)agentTokens.onclick=()=>openAgentTokens({user:state.user,api,esc,dateTime,openDialog,busy,toast});$('#logout').onclick=e=>logoutAccount(e.currentTarget);}
function offlineState(){$('#offline').hidden=true;}window.addEventListener('online',offlineState);window.addEventListener('offline',offlineState);offlineState();
async function applyRoleIdentity(identity){
  const previous=state.user;
  if(!previous||previous.id!==identity.id||previous.classNumber!==identity.classNumber||previous.role==='advisor')return;
  if(previous.role===identity.role&&(previous.officeName||'')===identity.officeName)return;
  resetOverview();state.user={...previous,role:identity.role,officeName:identity.officeName};
  state.members=[];state.users=[];state.filters={};state.page=1;readCache.clear();
  closeDialog();await Promise.all([refreshPermissions(),refreshAiMe()]);state.detailTab=null;state.view=homeView();
  await renderShell();toast('班委身份已更新');
}
function captureEntryForm(){
  const form=$('#entry-form, #attendance-entry-form, #feedback-form, #developer-feedback-form');
  if(!form)return null;
  const fields=$$('input[id], select[id], textarea[id]',form).map(field=>[field.id,field.value]);
  const members=new Set($$('input[name="members"]:checked',form).map(field=>field.value));
  return {id:form.id,fields,members};
}
function restoreEntryForm(draft){
  const form=$('#'+draft.id);
  if(!form)return;
  for(const [id,value] of draft.fields){
    const field=$('#'+id,form);
    if(field){
      field.value=value;
      if(field.tagName==='SELECT')field.dispatchEvent(new Event('change',{bubbles:false}));
    }
  }
  if(draft.id==='entry-form'||draft.id==='attendance-entry-form'){
    for(const field of $$('input[name="members"]',form))field.checked=draft.members.has(field.value);
    $('[data-date-mode]',form)?.dispatchEvent(new Event('change',{bubbles:true}));
    form.dispatchEvent(new Event('input',{bubbles:true}));
    const search=$(draft.id==='entry-form'?'#student-search':'#attendance-student-search',form);
    search?.dispatchEvent(new Event('input',{bubbles:true}));
  }
}
function hasUploadDraft(root=$('#content')){
  if(!root)return false;
  if(root.querySelector('.notice-editor, form input[type="file"]'))return true;
  return [...root.querySelectorAll('input[type="file"]')].some(input=>input.files?.length||input===document.activeElement);
}
let refreshOnReturn=false,returnRefreshTimer;
function queueReturnRefresh(){
  if(!refreshOnReturn||document.hidden)return;
  clearTimeout(returnRefreshTimer);
  returnRefreshTimer=setTimeout(refreshReturnedPage,100);
}
async function refreshReturnedPage(){
  if(!refreshOnReturn||document.hidden)return;
  if($('#dialog').open)return;
  const root=$('#content');
  if(!state.user||!root){refreshOnReturn=false;return;}
  if(hasUploadDraft(root)){refreshOnReturn=false;return;}
  if($('form button[type="submit"]:disabled',root)){queueReturnRefresh();return;}
  refreshOnReturn=false;
  readCache.clear();
  if(state.view==='settings')return;
  rememberOverview();
  const draft=captureEntryForm();
  const {user,view,semester}=state;
  await renderContent();
  if(draft&&state.user===user&&state.view===view&&state.semester===semester&&root.isConnected){
    restoreEntryForm(draft);
  }
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)refreshOnReturn=true;
  else queueReturnRefresh();
});
window.addEventListener('blur',()=>{refreshOnReturn=true;});
window.addEventListener('focus',queueReturnRefresh);
window.addEventListener('pageshow',event=>{
  if(event.persisted){refreshOnReturn=true;queueReturnRefresh();}
});
$('#dialog').addEventListener('close',queueReturnRefresh);
enablePullRefresh({
  canRefresh:()=>!document.hidden&&!hasUploadDraft()&&
    !document.querySelector('form button[type="submit"]:disabled, #content .loading')&&
    (!state.user||!!$('#content')),
  refresh:async()=>{
    clearTimeout(returnRefreshTimer);
    refreshOnReturn=false;
    readCache.clear();
    if(!state.user){
      await start();
      if($('#retry-start'))throw Error('刷新失败，请重试');
      return;
    }
    const {user,view,semester}=state;
    const root=$('#content');
    rememberOverview();
    const draft=captureEntryForm();
    const fields=$$('input[id]:not([type="file"]),select[id],textarea[id]',root)
      .map(field=>({id:field.id,value:field.value,checked:field.checked}));
    await renderContent({silent:true});
    if(state.user!==user||state.view!==view||state.semester!==semester||!root.isConnected)return;
    if($('#retry-content',root))throw Error('刷新失败，请重试');
    if(draft)restoreEntryForm(draft);
    else for(const saved of fields){
      const field=$('#'+saved.id,root);
      if(field){field.value=saved.value;field.checked=saved.checked;}
    }
  }
});

async function start(){
  try{
    const query=new URLSearchParams({semester:state.semester});
    const rememberedClass=rememberedAdvisorClass();
    if(rememberedClass)query.set('class',rememberedClass);
    let data;
    try{
      data=await api('/bootstrap?'+query);
    }catch(error){
      // If access to the remembered class was removed, load the current default.
      if(!rememberedClass||error.status!==403)throw error;
      rememberAdvisorClass('');
      query.delete('class');
      data=await api('/bootstrap?'+query);
    }
    if(!data.initialized){renderSetup();return;}
    state.user=data.user;
    if(!state.user){renderLogin();return;}
    await enter(data);
  }catch(e){
    authLayout(`<h2>暂时无法打开系统</h2>${notice(e.message,'error')}<button id="retry-start">重试</button>`);
    $('#retry-start').onclick=start;
  }
}
start();
