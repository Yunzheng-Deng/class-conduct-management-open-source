import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,password} from './fixture.mjs';
import {onRequest} from '../functions/api/[[path]].js';
import {
  permissionGroups, groupStatus, togglePermissionGroup, canRegisterItem, canRegisterAny,
  PERMISSION_CATALOG,
  allowedCatalogForRole,
  normalizePermissions
} from '../public/permissions.js';

const origin='https://fixture.example';

function client(env){
  return async(path,{cookie,data,status=200}={})=>{
    const response=await onRequest({
      env,
      request:new Request(origin+path,{
        method:data!==undefined?'POST':'GET',
        headers:{
          ...(cookie?{Cookie:cookie}:{}),
          Origin:origin,
          'Content-Type':'application/json',
          'X-Conduct-Request':'1'
        },
        body:data!==undefined?JSON.stringify(data):undefined
      })
    });
    const value=await response.json();
    assert.equal(response.status,status,JSON.stringify(value));
    return {value,response};
  };
}

async function login(call,no){
  const r=await call('/api/login',{data:{studentNo:no,password}});
  return r.response.headers.get('set-cookie').split(';')[0];
}

test('权限目录：8 组 24 项按 5 种身份精确裁剪并自动补齐前置依赖',()=>{
  assert.equal(PERMISSION_CATALOG.length,24);
  assert.equal(allowedCatalogForRole('admin').length,24);
  assert.equal(allowedCatalogForRole('deputy').length,22);
  assert.equal(allowedCatalogForRole('cadre').length,20);
  assert.equal(allowedCatalogForRole('advisor').length,17);
  assert.deepEqual(allowedCatalogForRole('student').map(c=>c.key),['ai.analysis','ai.report']);

  // 选恢复自动补齐查看全班
  const normalized=normalizePermissions('cadre',['score.restore','feedback.handle','cadre.manage']);
  assert.deepEqual(normalized,['score.view','score.restore']);

  // 导员不含任何 AI 和班级反馈
  assert.equal(allowedCatalogForRole('advisor').some(c=>c.group==='DeepSeek'||c.group==='班级反馈'),false);
});

test('分身份权限接口：班长控制班委/导员/学生权限即时生效，关掉查看全班不影响看本人',async t=>{
  const s=await fixture();
  t.after(()=>s.close());
  const call=client(s.env);

  const adminCookie=await login(call,'A001');
  const cadreCookie=await login(call,'A002');
  const studentCookie=await login(call,'A003');
  const advisorCookie=await login(call,'T-ADVISOR');

  // 非班长不能读取或修改全班权限
  await call('/api/permissions',{cookie:cadreCookie,status:403});
  await call('/api/permissions',{cookie:studentCookie,status:403});

  // 班长读取成员列表包含导员与本班成员
  const list=(await call('/api/permissions',{cookie:adminCookie})).value;
  assert.ok(list.members.some(m=>m.accountType==='advisor'&&m.allowedCount===17));
  assert.ok(list.members.some(m=>m.accountId==='Aadmin-user'&&m.locked===true&&m.allowedCount===24));
  assert.ok(list.members.some(m=>m.accountId==='Acadre-user'&&m.allowedCount===20));
  assert.ok(list.members.some(m=>m.accountId==='Aalpha-user'&&m.allowedCount===2));

  // 班长本人权限不可关闭
  await call('/api/permissions',{
    cookie:adminCookie,
    data:{accountType:'class',accountId:'Aadmin-user',permissions:[]},
    status:403
  });

  // 班长关闭普通班委的 score.plus 与 attendance.view
  const savedCadre=(await call('/api/permissions',{
    cookie:adminCookie,
    data:{accountType:'class',accountId:'Acadre-user',permissions:['score.minus','score.view','summary.view']}
  })).value;
  assert.deepEqual(savedCadre.permissions,['score.minus','score.view','summary.view']);

  // 立即生效：该班委加分被拒 403，扣分仍允许 201
  await call('/api/records',{
    cookie:cadreCookie,
    data:{semesterId:'Acurrent',memberIds:['Acurrent-alpha'],date:'2026-10-18',reason:'测试加分',points:1,submissionId:'perm-test-plus'},
    status:403
  });
  await call('/api/records',{
    cookie:cadreCookie,
    data:{semesterId:'Acurrent',memberIds:['Acurrent-alpha'],date:'2026-10-18',reason:'测试扣分',points:-1,submissionId:'perm-test-minus'},
    status:201
  });

  // 关掉 attendance.view 后：查全班考勤被拒 403，但查本人考勤依然 200 正常
  await call('/api/attendance?semester=Acurrent',{cookie:cadreCookie,status:403});
  await call('/api/attendance?semester=Acurrent&student=Acadre',{cookie:cadreCookie,status:200});

  // 班长可自由控制导员权限，且导员无法被授予 AI 权限
  const savedAdv=(await call('/api/permissions',{
    cookie:adminCookie,
    data:{accountType:'advisor',accountId:'advisor',permissions:['score.view','ai.analysis','feedback.handle']}
  })).value;
  assert.deepEqual(savedAdv.permissions,['score.view']);
  await call('/api/records?class=10001',{
    cookie:advisorCookie,
    data:{semesterId:'Acurrent',memberIds:['Acurrent-alpha'],date:'2026-10-18',reason:'导员加分',points:1,submissionId:'perm-adv-plus'},
    status:403
  });
  const advAi=(await call('/api/ai/me?class=10001',{cookie:advisorCookie})).value;
  assert.equal(advAi.canUse,false);

  // 普通同学即使被传入班委权限，也自动裁剪只保留允许的 2 项
  const savedStu=(await call('/api/permissions',{
    cookie:adminCookie,
    data:{accountType:'class',accountId:'Aalpha-user',permissions:['attendance.leave','ai.register','ai.analysis','ai.report']}
  })).value;
  assert.deepEqual(savedStu.permissions,['ai.analysis','ai.report']);
});

test('六项业务开关按身份显示，旧的部分授权不会因修改其他项被扩大',()=>{
  const labels=tier=>permissionGroups(tier).map(g=>g.label);
  assert.deepEqual(labels('deputy'),['考勤登记','操行分登记','记录管理','数据查看','班级管理','AI 助手']);
  assert.deepEqual(labels('student'),['AI 助手']);
  assert.ok(!labels('advisor').includes('AI 助手'));
  assert.ok(!labels('cadre').includes('班级管理'));
  const old=new Set(['score.minus']);
  const group=permissionGroups('cadre').find(g=>g.id==='score');
  const grants=togglePermissionGroup('cadre',old,'attendance');
  assert.equal(groupStatus(group,grants),'mixed');
  assert.equal(grants.has('score.plus'),false);
  assert.equal(grants.has('attendance.view'),false);
  assert.equal(grants.has('attendance.late'),true);
  const all=togglePermissionGroup('cadre',grants,'score');
  assert.equal(groupStatus(group,all),'on');
  assert.equal(groupStatus(group,togglePermissionGroup('cadre',all,'score')),'off');
});

test('记录管理与查看联动，AI 登记受业务开关约束',()=>{
  const keys=togglePermissionGroup('cadre',new Set(),'records');
  assert.ok(['attendance.edit','score.void','attendance.restore','student.detail','summary.view'].every(k=>keys.has(k)));
  assert.equal(togglePermissionGroup('cadre',keys,'view').size,0);
  const ai=togglePermissionGroup('cadre',new Set(),'ai');
  assert.equal(canRegisterAny(ai),false);
  const grants=togglePermissionGroup('cadre',ai,'score');
  assert.equal(canRegisterItem(grants,{type:'score',scoreTenths:-10}),true);
  assert.equal(canRegisterItem(grants,{type:'attendance',kind:'late'}),false);
});

test('仅开考勤登记时，班委可以登记迟到，首页仅显示本人',async t=>{
  const s=await fixture();
  t.after(()=>s.close());
  const call=client(s.env);
  const admin=await login(call,'A001');
  const cookie=await login(call,'A002');
  const permissions=[...togglePermissionGroup('cadre',new Set(),'attendance')];
  await call('/api/permissions',{cookie:admin,data:{accountType:'class',accountId:'Acadre-user',permissions}});
  const {value}=await call('/api/bootstrap',{cookie});
  assert.deepEqual(value.initial.rows.map(r=>r.student_id),['Acadre']);
  await call('/api/attendance',{cookie,status:201,data:{semesterId:'Acurrent',memberIds:['Acurrent-alpha'],date:'2026-10-18',kind:'late',timeText:'上午',deductionPoints:1,submissionId:'test-attendance-only'}});
});
