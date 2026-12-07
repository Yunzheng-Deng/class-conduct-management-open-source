import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApplication} from '../server.mjs';

test('国内版真实HTTP、数据库持久化、自定义加扣分和历史记录',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'class10001-test-')),filename=path.join(directory,'test.sqlite');
  let app,origin,cookie='';
  async function start(){
    app=createApplication({databasePath:filename,setupKey:'local-test-key-at-least-24-characters'});
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+app.server.address().port;
  }
  async function stop(){if(app){await new Promise(resolve=>app.server.close(resolve));app.database.close();app=null;}}
  async function api(route,data){
    const r=await fetch(origin+'/api'+route,{method:data===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Conduct-Request':'1',Cookie:cookie},...(data===undefined?{}:{body:JSON.stringify(data)})});
    if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
    return {status:r.status,data:await r.json()};
  }
  try{
    await start();assert.equal((await fetch(origin+'/')).status,200);assert.equal((await fetch(origin+'/.env')).status,404);
    const setup=await api('/setup',{setupKey:'local-test-key-at-least-24-characters',studentNo:'0001',name:'本机测试班长'});assert.equal(setup.status,201);assert.match(setup.data.password,/^[a-f0-9]{32}$/);
    await api('/login',{studentNo:'0001',password:setup.data.password});assert.equal((await api('/summary')).status,403);
    await api('/password',{oldPassword:setup.data.password,newPassword:'DomesticTest2026!'});await api('/login',{studentNo:'0001',password:'DomesticTest2026!'});
    const summary=(await api('/summary')).data;
    const item={code:'custom_activity',version:0,name:'自定义班级活动',points:0.5,enabled:true,explanation:'新增加分标准'};
    const created=await api('/reasons/item',item);assert.equal(created.status,201);
    let reason=(await api('/reasons')).data.rows.find(r=>r.reason_code===item.code);
    const record={semesterId:summary.semester.id,memberIds:[summary.rows[0].member_id],reasonId:reason.id,date:'2026-11-11',source:'本机运行验收',submissionId:crypto.randomUUID()};
    assert.equal((await api('/records',record)).status,201);
    assert.equal((await api('/reasons/item',{...item,version:1,name:'自定义未完成任务',points:-1.5,explanation:'改为扣分标准'})).status,200);
    assert.equal((await api('/summary')).data.rows[0].total,2905);
    reason=(await api('/reasons')).data.rows.find(r=>r.reason_code===item.code);
    assert.equal((await api('/records',{...record,reasonId:reason.id,date:'2026-11-12',submissionId:crypto.randomUUID()})).status,201);
    assert.equal((await api('/summary')).data.rows[0].total,2890);
    const backup=(await api('/backup',{})).data;assert.equal(backup.tables.score_records.length,2);
    await stop();cookie='';await start();
    assert.equal((await api('/status')).data.initialized,true);
    assert.equal((await api('/login',{studentNo:'0001',password:'DomesticTest2026!'})).status,200);
    assert.equal((await api('/summary')).data.rows[0].total,2890);
    const rows=(await api('/records')).data.rows;assert.deepEqual(rows.map(r=>r.score_tenths).sort((a,b)=>a-b),[-15,5]);
    const log=(await api('/logs')).data.rows;assert.equal(log.filter(l=>l.entity_type==='standards').length,2);
    const crossSite=await fetch(origin+'/api/logout',{method:'POST',headers:{Origin:'https://other.test','Content-Type':'application/json','X-Conduct-Request':'1',Cookie:cookie},body:'{}'});assert.equal(crossSite.status,403);
  }finally{await stop();await fs.rm(directory,{recursive:true,force:true});}
});
