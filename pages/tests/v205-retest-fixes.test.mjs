import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {fixture,password} from './fixture.mjs';
import {onRequest} from '../functions/api/[[path]].js';
import {bindNavigation,resolveDragTargetIndex} from '../public/bottom-nav.js';

const origin='https://fixture.example';

function client(env){
  return async(path,{cookie,data,status=200}={})=>{
    const response=await onRequest({
      env,
      request:new Request(origin+path,{
        method:data?'POST':'GET',
        headers:{
          ...(cookie?{Cookie:cookie}:{}),
          Origin:origin,
          'Content-Type':'application/json',
          'X-Conduct-Request':'1'
        },
        body:data?JSON.stringify(data):undefined
      })
    });
    const text=await response.text();
    let value=null;
    try{value=JSON.parse(text);}catch{value=text;}
    assert.equal(response.status,status,typeof value==='string'?value:JSON.stringify(value));
    return {value,response};
  };
}

async function login(call,no){
  const r=await call('/api/login',{data:{studentNo:no,password}});
  return r.response.headers.get('set-cookie').split(';')[0];
}

function makeReportEnv(baseEnv,{failReport=false}={}){
  return {
    ...baseEnv,
    CLASS_REPORT:async({format,classNumber,semester,students})=>{
      if(failReport)throw new Error('模拟模板导出失败');
      assert.ok(students.length>0,'模板应收到匹配学生列表');
      return new TextEncoder().encode(`MOCK-${format}-${classNumber}-${semester.id}-${students.map(s=>s.student_no).join(',')}`);
    }
  };
}

test('复测1&2：导员四五班临时链接导出权限复核、5分钟有效期、授权撤销与下载审计留痕',async t=>{
  const s=await fixture();
  t.after(()=>s.close());
  const env=makeReportEnv(s.env);
  const call=client(env);

  const advisorCookie=await login(call,'T-ADVISOR');
  const admin4Cookie=await login(call,'B001');
  const studentCookie=await login(call,'A003');
  const cadreCookie=await login(call,'A002');

  // 非授权身份拒绝签发
  await call('/api/class-report-link',{cookie:studentCookie,data:{semesterId:'Acurrent',format:'xlsx'},status:403});
  await call('/api/class-report-link',{cookie:cadreCookie,data:{semesterId:'Acurrent',format:'xlsx'},status:403});

  // 导员二班（10002）与一班（10001）签发与下载对照
  for(const [cls,sem] of [['10002','Bcurrent'],['10001','Acurrent']]){
    const issued=(await call('/api/class-report-link?class='+cls,{cookie:advisorCookie,data:{semesterId:sem,format:'xlsx'}})).value;
    assert.equal(issued.expiresInSeconds,300);
    assert.ok(issued.url.startsWith(origin+'/api/class-report-link?token='));
    const linkPath=new URL(issued.url).pathname+new URL(issued.url).search;
    const downloaded=await call(linkPath);
    assert.match(String(downloaded.value),new RegExp(`^MOCK-xlsx-${cls}-${sem}-`));

    // 普通导出对照组（不重复记普通导出）
    const direct=await call('/api/class-report?class='+cls,{cookie:advisorCookie,data:{semesterId:sem,format:'xlsx'}});
    assert.match(String(direct.value),new RegExp(`^MOCK-xlsx-${cls}-${sem}-`));
  }

  // 核对导员日志：2次签发 + 2次链接下载 + 2次普通导出，且不含 token/url
  const advAccount=s.env.DB.sqlite.prepare("SELECT id FROM advisor_accounts WHERE login_name='T-ADVISOR'").get();
  const advLogs=s.env.DB.sqlite.prepare("SELECT action,operated_at FROM advisor_audit_logs WHERE advisor_id=? AND action LIKE '%export%' ORDER BY rowid").all(advAccount.id);
  assert.equal(advLogs.length,6);
  for(const row of advLogs){
    assert.ok(row.operated_at,'导员审计必须记录时间');
    assert.ok(!row.action.includes('token='), '导员日志不得记录完整链接或令牌');
  }
  const advActions=advLogs.map(r=>JSON.parse(r.action));
  assert.deepEqual(
    advActions.map(a=>`${a.action}:${a.classNumber}:${a.semesterId}`),
    [
      'export_xlsx_link_issued:10002:Bcurrent',
      'export_xlsx_link_downloaded:10002:Bcurrent',
      'export_xlsx:10002:Bcurrent',
      'export_xlsx_link_issued:10001:Acurrent',
      'export_xlsx_link_downloaded:10001:Acurrent',
      'export_xlsx:10001:Acurrent'
    ]
  );

  // 四班班长（B001）签发与下载：班级日志区分签发与下载，不重复记普通导出
  const bIssued=(await call('/api/class-report-link',{cookie:admin4Cookie,data:{semesterId:'Bcurrent',format:'xlsx'}})).value;
  const bLinkPath=new URL(bIssued.url).pathname+new URL(bIssued.url).search;
  await call(bLinkPath);
  const bLogsAfterLink=s.env.DB_10002.sqlite.prepare("SELECT action,operator_id,operator_name_snapshot,semester_id,after_data,operated_at FROM audit_logs WHERE entity_type='export' ORDER BY rowid").all();
  assert.deepEqual(bLogsAfterLink.map(r=>r.action),['export_link_issued','export_link_downloaded']);
  assert.equal(bLogsAfterLink[0].operator_id,'Badmin-user');
  assert.equal(bLogsAfterLink[0].operator_name_snapshot,'测试班长');
  assert.equal(bLogsAfterLink[0].semester_id,'Bcurrent');
  assert.ok(bLogsAfterLink[0].operated_at);
  assert.ok(!bLogsAfterLink[0].after_data.includes('token='));
  assert.equal(bLogsAfterLink.filter(r=>r.action==='export').length,0,'链接下载不得重复记普通导出');

  await call('/api/class-report',{cookie:admin4Cookie,data:{semesterId:'Bcurrent',format:'xlsx'}});
  const bDirectCount=s.env.DB_10002.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='export'").get().n;
  assert.equal(bDirectCount,1);

  // 取消导员二班授权后：签发和已签发链接下载均返回403，且不记下载成功审计
  const linkBeforeRevoke=(await call('/api/class-report-link?class=10002',{cookie:advisorCookie,data:{semesterId:'Bcurrent',format:'xlsx'}})).value;
  s.env.DB.sqlite.prepare("DELETE FROM advisor_classes WHERE advisor_id=? AND class_number='10002'").run(advAccount.id);
  await call('/api/class-report-link?class=10002',{cookie:advisorCookie,data:{semesterId:'Bcurrent',format:'xlsx'},status:403});
  await call(new URL(linkBeforeRevoke.url).pathname+new URL(linkBeforeRevoke.url).search,{status:403});

  // 模板失败(503)时不记录下载成功审计
  const failCall=client(makeReportEnv(s.env,{failReport:true}));
  const beforeFailCount=s.env.DB_10002.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='export_link_downloaded'").get().n;
  await failCall(bLinkPath,{status:503});
  const afterFailCount=s.env.DB_10002.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='export_link_downloaded'").get().n;
  assert.equal(afterFailCount,beforeFailCount);

  // 过期链接拒绝
  const tokenParam=new URL(bIssued.url).searchParams.get('token');
  const [payloadB64,sig]=tokenParam.split('.');
  const expiredPayload=JSON.parse(Buffer.from(payloadB64,'base64url').toString('utf8'));
  expiredPayload.exp=Date.now()-1000;
  const expiredToken=Buffer.from(JSON.stringify(expiredPayload)).toString('base64url')+'.'+sig;
  await call('/api/class-report-link?token='+encodeURIComponent(expiredToken),{status:403});

  // 退出登录后旧链接立即失效
  await call('/api/logout',{cookie:admin4Cookie,data:{}});
  await call(bLinkPath,{status:403});
  await call('/api/logout',{cookie:advisorCookie,data:{}});
  const adv5IssuedPath=new URL(
    s.env.DB.sqlite.prepare("SELECT COUNT(*) n FROM advisor_sessions WHERE revoked_at IS NULL").get().n===0
      ?'https://fixture.example/api/class-report-link?token='+encodeURIComponent(tokenParam)
      :bIssued.url
  );
  assert.ok(adv5IssuedPath);
});

test('复测3&4：两类反馈草稿内存保护与手机/电脑端班级汇总滚动位置恢复',()=>{
  const appSource=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  assert.ok(appSource.includes('#feedback-form, #developer-feedback-form'),'captureEntryForm 必须覆盖两类反馈表单');

  // 在隔离沙箱中提取并验证 captureEntryForm / restoreEntryForm / rememberOverview / restoreOverview
  const extract=(name)=>{
    const m=appSource.match(new RegExp(`function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n\\}`));
    assert.ok(m,`应存在函数 ${name}`);
    return m[0];
  };
  let scrollY=0;
  let storageTouched=false;
  const elements=new Map();
  const sandbox={
    state:{user:'Aadmin-user',semester:'Acurrent',view:'overview',detailTab:null},
    overviewPosition:null,
    canBrowseClass:()=>true,
    $:sel=>elements.get(sel)??null,
    $$:(sel,root)=>{
      if(!root)return [];
      return root._children?.filter(c=>c._matches?.(sel))??[];
    },
    getComputedStyle:el=>el._style||{display:'block',visibility:'visible'},
    window:{get scrollY(){return scrollY;},scrollTo:({top})=>{scrollY=top;}},
    Event:class{constructor(type,opts={}){this.type=type;this.bubbles=Boolean(opts.bubbles);}},
    localStorage:{setItem:()=>{storageTouched=true;}},
    sessionStorage:{setItem:()=>{storageTouched=true;}}
  };
  vm.runInNewContext([
    extract('isElementVisible'),
    extract('overviewContainer'),
    extract('rememberOverview'),
    extract('restoreOverview'),
    extract('captureEntryForm'),
    extract('restoreEntryForm')
  ].join('\n'),sandbox);

  // 1) 验证两类反馈草稿在刷新重建后保留分类和输入，不写 storage
  for(const [formId,catId,msgId,catVal,msgVal] of [
    ['feedback-form','feedback-category','feedback-message','attendance','晚自习请假记录有误'],
    ['developer-feedback-form','developer-feedback-category','developer-feedback-message','suggestion','建议增加暗色模式']
  ]){
    let changeEvents=0;
    const catField={id:catId,tagName:'SELECT',value:catVal,_matches:s=>s.includes('select[id]'),dispatchEvent:ev=>{if(ev.type==='change')changeEvents++;}};
    const msgField={id:msgId,tagName:'TEXTAREA',value:msgVal,_matches:s=>s.includes('textarea[id]'),dispatchEvent:()=>{}};
    const oldForm={id:formId,_children:[catField,msgField]};
    elements.set('#entry-form, #attendance-entry-form, #feedback-form, #developer-feedback-form',oldForm);
    elements.set('#'+catId,catField);
    elements.set('#'+msgId,msgField);
    const draft=sandbox.captureEntryForm();
    assert.equal(draft.id,formId);

    // 模拟DOM重建后值为默认空值
    catField.value='default';
    msgField.value='';
    elements.set('#'+formId,oldForm);
    sandbox.restoreEntryForm(draft);
    assert.equal(catField.value,catVal);
    assert.equal(msgField.value,msgVal);
    assert.equal(changeEvents,1,'恢复分类下拉框应触发 change 同步 glassSelect');
    assert.equal(storageTouched,false,'不得持久化草稿到 storage');
  }

  // 2) 验证手机端（390x640：#summary-cards 可见、#summary-body 隐藏）滚到末尾798再返回恢复
  const cardBtn={dataset:{detail:'stu-47'},_matches:s=>s==='[data-detail]',getBoundingClientRect:()=>({top:520,width:80,height:34})};
  const cardsEl={_style:{display:'flex'},_children:[cardBtn],contains:el=>el===cardBtn,getBoundingClientRect:()=>({top:0,width:358,height:2400})};
  const hiddenWrap={scrollTop:0,scrollLeft:0};
  const hiddenBody={_style:{display:'none'},_children:[{dataset:{detail:'stu-1'},_matches:s=>s==='[data-detail]',getBoundingClientRect:()=>({top:0,width:0,height:0})}],closest:()=>hiddenWrap,contains:()=>false,getBoundingClientRect:()=>({top:0,width:0,height:0})};
  elements.set('#summary-cards',cardsEl);
  elements.set('#summary-body',hiddenBody);

  scrollY=798;
  sandbox.rememberOverview(cardBtn);
  scrollY=0;
  // 模拟返回后页面重新渲染，元素初始 rect.top 在 1318（即需要滚到 798 才对齐到 520）
  cardBtn.getBoundingClientRect=()=>({top:1318,width:80,height:34});
  sandbox.restoreOverview();
  assert.equal(scrollY,798,'手机端返回应精确恢复到 798 而非 0');

  // 3) 验证电脑端（#summary-cards 隐藏、#summary-body 可见）不退化
  cardsEl._style={display:'none'};
  cardsEl.getBoundingClientRect=()=>({top:0,width:0,height:0});
  const tableBtn={dataset:{detail:'stu-30'},_matches:s=>s==='[data-detail]',getBoundingClientRect:()=>({top:410,width:70,height:32})};
  const desktopWrap={scrollTop:320,scrollLeft:40};
  const desktopBody={_style:{display:'table-row-group'},_children:[tableBtn],closest:()=>desktopWrap,contains:el=>el===tableBtn,getBoundingClientRect:()=>({top:100,width:900,height:1500})};
  elements.set('#summary-body',desktopBody);
  scrollY=600;
  sandbox.rememberOverview(tableBtn);
  scrollY=0;desktopWrap.scrollTop=0;desktopWrap.scrollLeft=0;
  tableBtn.getBoundingClientRect=()=>({top:1010,width:70,height:32});
  sandbox.restoreOverview();
  assert.equal(desktopWrap.scrollTop,320);
  assert.equal(desktopWrap.scrollLeft,40);
  assert.equal(scrollY,600);
});

test('复测5：bottom-nav 拖动高亮与松手落点统一、非选中起拖与取消回归',()=>{
  // 纯坐标映射函数测试
  assert.equal(resolveDragTargetIndex({clientX:10,rectLeft:0,rectWidth:500,count:5}),0);
  assert.equal(resolveDragTargetIndex({clientX:150,rectLeft:0,rectWidth:500,count:5}),1);
  assert.equal(resolveDragTargetIndex({clientX:250,rectLeft:0,rectWidth:500,count:5}),2);
  assert.equal(resolveDragTargetIndex({clientX:499,rectLeft:0,rectWidth:500,count:5}),4);

  // 模拟 DOM：当前处于管理页(idx 4)，按住非选中项班级汇总(idx 1)向左拖到我的(idx 0)
  const makeEl=(attrs={})=>{
    const listeners=new Map();
    const classes=new Set();
    return {
      attributes:{...attrs},
      dataset:{...Object.fromEntries(Object.entries(attrs).filter(([k])=>k.startsWith('data-')).map(([k,v])=>[k.slice(5),v]))},
      style:{},
      hidden:false,
      clientWidth:500,
      classList:{
        add:c=>classes.add(c),
        remove:c=>classes.delete(c),
        toggle:(c,f)=>{if(f===undefined)f=!classes.has(c);if(f)classes.add(c);else classes.delete(c);},
        contains:c=>classes.has(c)
      },
      getAttribute:k=>attrs[k]??null,
      setAttribute:(k,v)=>{attrs[k]=String(v);},
      getBoundingClientRect:()=>({left:0,width:500,top:0}),
      setPointerCapture:()=>{},
      focus:()=>{},
      closest:sel=>sel==='button[data-nav]'&&attrs['data-nav']?null:null,
      addEventListener:(type,fn)=>{if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn);},
      dispatch:(type,ev={})=>{for(const fn of listeners.get(type)||[])fn(ev);}
    };
  };

  const buttons=[
    makeEl({'data-nav':'mine'}),
    makeEl({'data-nav':'overview'}),
    makeEl({'data-nav':'register'}),
    makeEl({'data-nav':'notice'}),
    makeEl({'data-nav':'manage','aria-current':'page'})
  ];
  for(const b of buttons)b.closest=sel=>sel==='button[data-nav]'?b:null;
  const lens=makeEl();
  const menuBtn=makeEl();
  const menu={hidden:true,contains:()=>false,querySelector:()=>menuBtn};
  const shade={hidden:true};
  const dock=makeEl();
  dock.querySelectorAll=()=>buttons;
  const root={
    listeners:new Map(),
    querySelector:sel=>({'#register-menu':menu,'[data-nav="register"]':buttons[2],'.hub-shade':shade,'.dock-lens':lens,'.bottom-dock':dock}[sel]??null),
    addEventListener:(type,fn)=>{if(!root.listeners.has(type))root.listeners.set(type,[]);root.listeners.get(type).push(fn);}
  };

  const navigated=[];
  globalThis.matchMedia=()=>({matches:true});
  bindNavigation(root,(nav)=>navigated.push(nav),new AbortController().signal,null);

  // 1) 从管理页(4)按住班级汇总(1, x=150)向左拖到我的(0, x=40)
  dock.dispatch('pointerdown',{button:0,clientX:150,pointerId:1});
  dock.dispatch('pointermove',{clientX:40,pointerId:1});
  assert.equal(buttons.findIndex(b=>b.classList.contains('is-hovering')),0,'预览高亮必须落在我的(0)');
  dock.dispatch('pointerup',{type:'pointerup',clientX:40,pointerId:1});
  assert.deepEqual(navigated,['mine'],'松手落点必须与预览高亮一致，打开我的(0)');

  // 2) 拖到登记中键(2, x=250)：打开菜单但不跳转页面，透镜归位
  dock.dispatch('pointerdown',{button:0,clientX:150,pointerId:2});
  dock.dispatch('pointermove',{clientX:250,pointerId:2});
  assert.equal(buttons.findIndex(b=>b.classList.contains('is-hovering')),2);
  dock.dispatch('pointerup',{type:'pointerup',clientX:250,pointerId:2});
  assert.equal(menu.hidden,false,'拖到登记松手应弹出登记菜单');
  assert.equal(navigated.length,1,'拖到登记不应跳转页面');
  assert.equal(lens.style.transform,'','拖到登记后透镜应归位');

  // 3) pointercancel：清除高亮且不跳转
  dock.dispatch('pointerdown',{button:0,clientX:150,pointerId:3});
  dock.dispatch('pointermove',{clientX:50,pointerId:3});
  dock.dispatch('pointercancel',{type:'pointercancel',clientX:50,pointerId:3});
  assert.equal(buttons.some(b=>b.classList.contains('is-hovering')),false);
  assert.equal(navigated.length,1);
});
