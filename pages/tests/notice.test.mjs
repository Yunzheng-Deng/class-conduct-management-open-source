import {test} from 'node:test';import assert from 'node:assert/strict';
import {fixture,password} from './fixture.mjs';import {onRequest} from '../functions/api/[[path]].js';import {renderNoticeImage} from '../public/notice-image.js';
const origin='https://fixture.example',date='2026-11-10';
function client(env){return async(path,{cookie,data,status=200,image=false}={})=>{const response=await onRequest({env,request:new Request(origin+path,{method:data?'POST':'GET',headers:{...(cookie?{Cookie:cookie}:{}),Origin:origin,'Content-Type':'application/json','X-Conduct-Request':'1'},body:data?JSON.stringify(data):undefined})});const value=image?await response.text():await response.json();assert.equal(response.status,status,JSON.stringify(value));return {value,response};};}
async function login(call,no){const r=await call('/api/login',{data:{studentNo:no,password}});return r.response.headers.get('set-cookie').split(';')[0];}
function rows(db,sem='Acurrent'){return db.sqlite.prepare('SELECT name_snapshot FROM semester_students WHERE semester_id=? ORDER BY student_no_snapshot').all(sem).map(r=>[r.name_snapshot,'0','','0','','0','','','','0','0','290.0']);}
const snapshot=s=>({semesterId:'Acurrent',date,rows:rows(s.env.DB),title:'测试班考勤操行分记录表'});
test('公示：只提交表格数据即可发布，自动图片覆盖所有行列，学生仍可只读查看',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env),admin=await login(call,'A001'),student=await login(call,'A003');
 await call('/api/conduct-notice',{cookie:admin,data:snapshot(s),status:201});const list=(await call('/api/conduct-notice',{cookie:student})).value;assert.equal(list.publications.length,1);assert.equal(list.publications[0].number,1);assert.equal(list.nextNumber,2);
 const item=list.publications[0],detail=(await call('/api/conduct-notice?id='+item.id,{cookie:student})).value;assert.equal(detail.rows.length,5);assert.equal(detail.rows[0].length,12);assert.equal(detail.version,1);
 const cover=await call('/api/conduct-notice?id='+item.id+'&cover=1',{cookie:student,image:true});assert.match(cover.response.headers.get('content-type'),/image\/svg\+xml/);assert(cover.value.includes('测试班长'));assert(cover.value.includes('测试乙'));assert(cover.value.includes('累计加分'));
});
test('公示：修改日期及表格、删除均追加留痕，删除后编号不重用、不改变操行分',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env),admin=await login(call,'A001'),student=await login(call,'A003'),db=s.env.DB.sqlite;
 const before=db.prepare('SELECT COUNT(*) n FROM score_records').get().n;
 await call('/api/conduct-notice',{cookie:admin,data:snapshot(s),status:201});const id=(await call('/api/conduct-notice',{cookie:admin})).value.publications[0].id;
 const changed=snapshot(s);changed.rows[0][7]='更新后的公示事项';changed.rows[0][10]='2';changed.rows[0][11]='292.0';
 await call('/api/conduct-notice',{cookie:admin,data:{...changed,action:'update',id,version:1,date:'2026-11-11'}});
 let detail=(await call('/api/conduct-notice?id='+id,{cookie:student})).value;assert.equal(detail.version,2);assert.equal(detail.date,'2026-11-11');assert.equal(detail.rows[0][7],'更新后的公示事项');
 await call('/api/conduct-notice',{cookie:admin,data:{...changed,action:'update',id,version:1},status:409});
 await call('/api/conduct-notice',{cookie:admin,data:{action:'void',semesterId:'Acurrent',id,version:2}});
 assert.equal((await call('/api/conduct-notice',{cookie:student})).value.publications.length,0);
 await call('/api/conduct-notice?id='+id,{cookie:student,status:404});await call('/api/conduct-notice?id='+id+'&cover=1',{cookie:student,status:404});
 await call('/api/conduct-notice',{cookie:admin,data:snapshot(s),status:201});const list=(await call('/api/conduct-notice',{cookie:student})).value;assert.equal(list.publications[0].number,2);assert.equal(list.nextNumber,3);
 assert.deepEqual(db.prepare("SELECT action FROM audit_logs WHERE entity_type='conduct_notice' ORDER BY rowid").all().map(r=>r.action),['publish_notice','update_notice','void_notice','publish_notice']);assert.equal(JSON.parse(db.prepare("SELECT before_data FROM audit_logs WHERE action='void_notice'").get().before_data).rows[0][7],'更新后的公示事项');assert.equal(db.prepare('SELECT COUNT(*) n FROM score_records').get().n,before);
});
test('公示：旧截图自动改用全表图，旧数据可修改，不删除或覆盖原审计记录',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env),admin=await login(call,'A001'),db=s.env.DB.sqlite;
 const old={rows:rows(s.env.DB),date,cover:'data:image/jpeg;base64,/9j/AAAA'};
 db.prepare('INSERT INTO audit_logs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run('legacy','conduct_notice','Acurrent','Acurrent',null,'publish_notice',null,JSON.stringify(old),'Aadmin-user','测试班长','历史公示',new Date().toISOString(),'legacy-request');
 const original=db.prepare("SELECT after_data FROM audit_logs WHERE id='legacy'").get().after_data;
 const image=await call('/api/conduct-notice?id=legacy&cover=1',{cookie:admin,image:true});assert.match(image.value,/<svg/);assert(!image.value.includes('base64,/9j/'));
 await call('/api/conduct-notice',{cookie:admin,data:{...snapshot(s),id:'legacy',version:1,action:'update'}});assert.equal(db.prepare("SELECT after_data FROM audit_logs WHERE id='legacy'").get().after_data,original);
});
test('公示：非班长不能增改删，跨班、跨学期及归档修改被阻止',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env),admin=await login(call,'A001');await call('/api/conduct-notice',{cookie:admin,data:snapshot(s),status:201});const id=(await call('/api/conduct-notice',{cookie:admin})).value.publications[0].id;
 for(const no of ['A002','A003','T-ADVISOR']){const cookie=await login(call,no);for(const action of ['publish','update','void'])await call('/api/conduct-notice',{cookie,data:{...snapshot(s),id,version:1,action},status:403});}
 const second=await login(call,'B001');await call('/api/conduct-notice?id='+id,{cookie:second,status:404});
 await call('/api/conduct-notice',{cookie:admin,data:{...snapshot(s),rows:rows(s.env.DB).slice(1)},status:400});
 await call('/api/conduct-notice',{cookie:admin,data:{...snapshot(s),semesterId:'Apast',action:'void',id,version:1},status:409});
});
test('公示：并发修订只接受一条，过期请求不会覆盖已更新内容',async t=>{
 const s=await fixture();t.after(()=>s.close());const call=client(s.env),admin=await login(call,'A001');await call('/api/conduct-notice',{cookie:admin,data:snapshot(s),status:201});const id=(await call('/api/conduct-notice',{cookie:admin})).value.publications[0].id;
 const send=async title=>onRequest({env:s.env,request:new Request(origin+'/api/conduct-notice',{method:'POST',headers:{Cookie:admin,Origin:origin,'Content-Type':'application/json','X-Conduct-Request':'1'},body:JSON.stringify({...snapshot(s),action:'update',id,version:1,title})})});
 assert.deepEqual((await Promise.all([send('修订A'),send('修订B')])).map(r=>r.status).sort(),[200,409]);assert.equal(s.env.DB.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='update_notice'").get().n,1);
});
test('完整表格图：47名学生、最后一列及长文本全部保留，特殊字符安全转义',()=>{
 const records=Array.from({length:47},(_,i)=>['学生'+(i+1),'1','请假说明','2','旷课说明','3','迟到说明','加分事项','扣分事项','4','5',String(290+i)]);records[46][8]='<script>内容</script>\n'+('长内容'.repeat(80))+'末尾标记';const svg=renderNoticeImage(records,{title:'完整表格'});assert(svg.includes('学生47'));assert(svg.includes('336'));assert(svg.includes('末尾标记'));assert(!svg.includes('<script>'));assert(svg.includes('&lt;script&gt;'));assert.equal((svg.match(/<rect /g)||[]).length,12*48+3);
});
