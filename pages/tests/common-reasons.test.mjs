import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,password} from './fixture.mjs';
import {onRequest} from '../functions/api/[[path]].js';
import {groupCommonReasons,formatDefaultPoints} from '../public/reason-picker.js';

const origin='https://fixture.example';
function client(env){
  return async(path,{cookie,data,status=200}={})=>{
    const response=await onRequest({env,request:new Request(origin+path,{
      method:data?'POST':'GET',
      headers:{...(cookie?{Cookie:cookie}:{}),Origin:origin,'Content-Type':'application/json','X-Conduct-Request':'1'},
      body:data?JSON.stringify(data):undefined
    })});
    const value=await response.json();
    assert.equal(response.status,status,`${path}: ${JSON.stringify(value)}`);
    return {response,value};
  };
}
async function login(call,studentNo){
  const {response}=await call('/api/login',{data:{studentNo,password}});
  return response.headers.get('set-cookie').split(';')[0];
}

test('常用事由分组与默认分值格式化',()=>{
  const rows=[
    {id:'1',group_type:'plus',name:'志愿服务',default_tenths:20},
    {id:'2',group_type:'minus',name:'未做值日',default_tenths:15}
  ];
  const grouped=groupCommonReasons(rows);
  assert.equal(grouped.plus.length,1);
  assert.equal(grouped.minus.length,1);
  assert.equal(formatDefaultPoints(rows[0]),'+2');
  assert.equal(formatDefaultPoints(rows[1]),'-1.5');
});

test('常用事由：班长增改删、班委只读、学生拒绝、双班独立且不影响历史记录',async t=>{
  const s=await fixture();t.after(()=>s.close());
  const call=client(s.env);
  const adminA=await login(call,'A001');
  const cadreA=await login(call,'A002');
  const studentA=await login(call,'A003');
  const adminB=await login(call,'B001');

  // 学生禁止读写，班委禁止增改删
  await call('/api/common-reasons',{cookie:studentA,status:403});
  await call('/api/common-reasons',{cookie:studentA,status:403,data:{action:'create',groupType:'plus',name:'测试',points:1}});
  await call('/api/common-reasons',{cookie:cadreA,status:403,data:{action:'create',groupType:'plus',name:'测试',points:1}});

  // 班长新增两条（加分 + 扣分）
  const c1=(await call('/api/common-reasons',{cookie:adminA,status:201,data:{
    action:'create',groupType:'plus',name:'志愿服务（校级）',points:2
  }})).value;
  assert.equal(c1.rows.length,1);
  const c2=(await call('/api/common-reasons',{cookie:adminA,status:201,data:{
    action:'create',groupType:'minus',name:'未按时值日',points:1.5
  }})).value;
  assert.equal(c2.rows.length,2);

  // 同组规范化重名拦截 409
  await call('/api/common-reasons',{cookie:adminA,status:409,data:{
    action:'create',groupType:'plus',name:'志愿服务 (校级)',points:3
  }});

  // 班委可读本班常用事由
  const cadreList=(await call('/api/common-reasons',{cookie:cadreA})).value.rows;
  assert.deepEqual(cadreList.map(r=>[r.group_type,r.name,r.default_tenths]),[
    ['plus','志愿服务（校级）',20],
    ['minus','未按时值日',15]
  ]);

  // 双班独立隔离：另一班看不到 A 班常用事由，且各自可独立维护
  assert.equal((await call('/api/common-reasons',{cookie:adminB})).value.rows.length,0);
  await call('/api/common-reasons',{cookie:adminB,status:201,data:{
    action:'create',groupType:'plus',name:'四班专属加分',points:1
  }});
  assert.equal((await call('/api/common-reasons',{cookie:adminA})).value.rows.length,2);
  assert.equal((await call('/api/common-reasons',{cookie:adminB})).value.rows.length,1);

  // 用常用事由登记一条历史操行分，然后修改并删除该常用事由 -> 历史记录不受影响
  await call('/api/records',{cookie:cadreA,status:201,data:{
    semesterId:'Acurrent',memberIds:['Acurrent-alpha'],reason:'志愿服务（校级）',points:2,date:'2026-11-15',submissionId:'cr-hist-1'
  }});
  const upd=(await call('/api/common-reasons',{cookie:adminA,data:{
    action:'update',id:c1.id,version:1,groupType:'plus',name:'志愿服务（院级）',points:3
  }})).value;
  assert.equal(upd.rows.find(r=>r.id===c1.id).default_tenths,30);
  await call('/api/common-reasons',{cookie:adminA,status:409,data:{action:'delete',id:c1.id,version:1}});
  await call('/api/common-reasons',{cookie:adminB,status:409,data:{action:'delete',id:c1.id,version:2}});
  await call('/api/common-reasons',{cookie:adminA,data:{action:'delete',id:c1.id,version:2}});
  assert.equal((await call('/api/common-reasons',{cookie:cadreA})).value.rows.length,1);

  // 验证历史记录完好无损
  const rec=(await call('/api/records?semester=Acurrent',{cookie:adminA})).value.rows[0];
  assert.equal(rec.reason_name,'志愿服务（校级）');
  assert.equal(rec.score_tenths,20);
  // 审计日志留痕（create + create + update + delete = 4）
  assert.equal(s.env.DB.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE entity_type='common_reason'").get().n,4);
});
