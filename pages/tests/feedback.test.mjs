import {test} from 'node:test';import assert from 'node:assert/strict';
import {fixture,password} from './fixture.mjs';import {onRequest} from '../functions/api/[[path]].js';
const origin='https://fixture.example';
function client(env){return async(path,{cookie,data,status=200,originHeader=origin}={})=>{
 const response=await onRequest({env,request:new Request(origin+path,{method:data?'POST':'GET',headers:{...(cookie?{Cookie:cookie}:{}),Origin:originHeader,'Content-Type':'application/json','X-Conduct-Request':'1'},body:data?JSON.stringify(data):undefined})});
 const value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return {value,response};
};}
async function login(call,no){const r=await call('/api/login',{data:{studentNo:no,password}});return r.response.headers.get('set-cookie').split(';')[0];}
test('反馈角标仅班长可查，解决后清零',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env);
 const student=await login(call,'A003'),cookie=await login(call,'A001'),path='/api/feedback/pending-count';
 await call(path,{cookie:student,status:403});
 const {value:{id}}=await call('/api/feedback',{cookie:student,data:data('badge'),status:201});
 const check=async count=>assert.deepEqual((await call(path,{cookie})).value,{count});
 await check(1);
 await call('/api/feedback/'+id,{cookie,data:{version:1,status:'processing',reply:'处理中'}});
 await check(1);
 await call('/api/feedback/'+id,{cookie,data:{version:2,status:'resolved',reply:'已解决'}});
 await check(0);
});
const data=(id,extra={})=>({submissionId:id,category:'issue',title:'页面显示问题',message:'提交具体问题和建议。',...extra});
test('反馈：学生、班委、班长、导员都能提交，学生和班委仅看本人，跨班隔离',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env),people={};
 for(const [role,no] of [['student','A003'],['cadre','A002'],['admin','A001'],['advisor','T-ADVISOR'],['second','B003']]){
  people[role]=await login(call,no);await call('/api/feedback',{cookie:people[role],data:data(role),status:201});
  const own=(await call('/api/feedback?scope=mine',{cookie:people[role]})).value;assert.equal(own.count,1);assert.equal(own.rows[0].submission_id,role);
 }
 for(const role of ['student','cadre','second','advisor'])await call('/api/feedback?scope=all',{cookie:people[role],status:403});
 const admin=(await call('/api/feedback',{cookie:people.admin})).value;assert(admin.rows.some(r=>r.submission_id==='student'));assert(!admin.rows.some(r=>r.submission_id==='second'));
});
test('反馈：拒绝未登录、跨站、身份伪造、非法内容及非班长处理请求',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env),student=await login(call,'A003'),cadre=await login(call,'A002');
 await call('/api/feedback',{status:401});await call('/api/feedback',{cookie:student,data:data('csrf'),originHeader:'https://other.example',status:403});
 for(const patch of [{account_id:'Aadmin-user'},{category:'bad'},{title:' '},{message:' '},{message:'x'.repeat(2001)}])await call('/api/feedback',{cookie:student,data:data('invalid',patch),status:400});
 await call('/api/feedback?page=-1',{cookie:student,status:400});await call('/api/feedback?status=bad',{cookie:student,status:400});
 const r=(await call('/api/feedback',{cookie:student,data:data('good'),status:201})).value;
 for(const cookie of [student,cadre])await call('/api/feedback/'+r.id,{cookie,data:{version:1,status:'resolved',reply:'unauthorized'},status:403});
 s.env.DB.sqlite.prepare('UPDATE users SET must_change_password=1 WHERE id=?').run('Aalpha-user');
 await call('/api/feedback',{cookie:student,data:data('forced-password'),status:403});
 assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM feedback').get().n,1);
});
test('反馈：重复和并发提交保持一条记录，冲突内容拒绝，回复与处理状态对本人可见',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env),student=await login(call,'A003'),admin=await login(call,'A001');
 const create=()=>call('/api/feedback',{cookie:student,data:data('same-submission'),status:201});
 const rows=await Promise.all([create(),create()]);assert.equal(rows[0].value.id,rows[1].value.id);const id=rows[0].value.id;
 await call('/api/feedback',{cookie:student,data:data('same-submission',{title:'另一个问题'}),status:409});
 assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM feedback').get().n,1);assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM feedback_events').get().n,1);
 await call('/api/feedback/'+id,{cookie:admin,data:{version:1,status:'processing',reply:'正在核实'}});
 await call('/api/feedback/'+id,{cookie:admin,data:{version:1,status:'resolved',reply:'过期更新'},status:409});
 await call('/api/feedback/'+id,{cookie:admin,data:{version:2,status:'resolved',reply:'问题已处理'}});
 const own=(await call('/api/feedback?status=resolved',{cookie:student})).value;assert.equal(own.rows[0].reply,'问题已处理');assert.equal(own.rows[0].version,3);
 assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM feedback_events').get().n,3);
 const backup=(await call('/api/backup',{cookie:admin,data:{}})).value;assert.equal(backup.version,11);assert.equal(backup.tables.feedback.length,1);assert.equal(backup.tables.feedback_events.length,3);
 assert.equal(backup.tables.users.length>0,true);
 for(const table of ['advisor_accounts','advisor_sessions','advisor_classes','advisor_audit_logs','advisor_class_grants']){
   assert.equal(Object.hasOwn(backup.tables,table),false,table);
 }
});
test('反馈：同时处理时只有一个版本成功，另一请求不能覆盖处理结果',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env),admin=await login(call,'A001');
 const {value:{id}}=await call('/api/feedback',{cookie:admin,data:data('race'),status:201});
 const raw=async reply=>{const response=await onRequest({env:s.env,request:new Request(origin+'/api/feedback/'+id,{method:'POST',headers:{Cookie:admin,Origin:origin,'Content-Type':'application/json','X-Conduct-Request':'1'},body:JSON.stringify({version:1,status:'processing',reply})})});return response.status;};
 assert.deepEqual((await Promise.all([raw('核实A'),raw('核实B')])).sort(),[200,409]);
 assert.equal(s.env.DB.sqlite.prepare('SELECT version FROM feedback WHERE id=?').get(id).version,2);assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM feedback_events').get().n,2);
});
test('安全加固：开发者邮件反馈幂等去重、5分钟频控与失败回滚',async t=>{
 const s=await fixture();t.after(()=>s.close());
 let sent=[],failNext=false;
 const mailEnv={...s.env,DEVELOPER_FEEDBACK_EMAIL_ONLY:'true',DEVELOPER_FEEDBACK_QQ_MAILBOX:'dev@qq.com',DEVELOPER_FEEDBACK_QQ_SMTP_CODE:'abcdefghijklmnop',SEND_DEVELOPER_FEEDBACK:async payload=>{if(failNext)throw new Error('smtp down');sent.push(payload);}};
 const call=client(mailEnv),student=await login(call,'A003');
 const first=await call('/api/developer-feedback',{cookie:student,data:{submissionId:'mail-1',category:'issue',message:'测试正文内容'},status:201});
 assert.equal(first.value.delivery,'email');assert.equal(sent.length,1);
 const stored=s.env.DB.sqlite.prepare('SELECT message FROM developer_feedback WHERE submission_id=?').get('mail-1');
 assert.equal(stored.message,'[已通过邮件发送]');
 const dup=await call('/api/developer-feedback',{cookie:student,data:{submissionId:'mail-1',category:'issue',message:'测试正文内容'},status:201});
 assert.equal(dup.value.alreadySaved,true);assert.equal(sent.length,1);
 await call('/api/developer-feedback',{cookie:student,data:{submissionId:'mail-2',category:'suggestion',message:'立刻再发一条'},status:429});
 s.env.DB.sqlite.prepare('UPDATE developer_feedback SET created_at=? WHERE submission_id=?').run('2026-01-01T00:00:00.000Z','mail-1');
 failNext=true;
 await call('/api/developer-feedback',{cookie:student,data:{submissionId:'mail-3',category:'issue',message:'发信失败应回滚'},status:503});
 assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM developer_feedback WHERE submission_id=?').get('mail-3').n,0);
 failNext=false;
 await call('/api/developer-feedback',{cookie:student,data:{submissionId:'mail-3',category:'issue',message:'重试应成功'},status:201});
 assert.equal(sent.length,2);
});
test('安全加固：统一登录错误文案且限制单账号有效接入令牌上限为30个',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env);
 const badStudent=(await call('/api/login',{data:{studentNo:'A003',password:'wrong-pass-123'},status:401})).value;
 const badAdvisor=(await call('/api/login',{data:{studentNo:'T-ADVISOR',password:'wrong-pass-123'},status:401})).value;
 assert.equal(badStudent.error,badAdvisor.error);
 const student=await login(call,'A003');
 let firstId='';
 for(let i=1;i<=30;i++){
  const issued=(await call('/api/agent-tokens',{cookie:student,data:{action:'issue',label:'tok-'+i,days:1},status:201})).value;
  if(i===1)firstId=issued.id;
 }
 await call('/api/agent-tokens',{cookie:student,data:{action:'issue',label:'tok-31',days:1},status:409});
 await call('/api/agent-tokens',{cookie:student,data:{action:'revoke',id:firstId},status:200});
 await call('/api/agent-tokens',{cookie:student,data:{action:'issue',label:'tok-31',days:1},status:201});
});
