import {canManageCadres} from './roles.js';

export function navigation(user,permissions){
  const has=k=>!permissions||permissions.has(k);
  const attendance=['leave','late','absent'].some(k=>has('attendance.'+k));
  const score=has('score.plus')||has('score.minus');
  const advisor=user.role==='advisor',admin=user.role==='admin';
  const manager=canManageCadres(user)&&has('cadre.manage');
  const groups=admin?[
    ['班级管理',['users','cadres','permissions','semesters','aiAdmin']],
    ['数据与反馈',['logs','exports','feedback']],
    ['个人与账号',['settings','termSwitch']]
  ]:advisor?[
    ...(has('summary.view')?[[ '班级数据',['exports'] ]]:[]),
    ['问题与建议',['feedback']],
    ['个人与账号',['settings','termSwitch']]
  ]:manager?[
    ['班级管理',['cadres']],
    ['问题与建议',['feedback']],
    ['个人与账号',['settings','termSwitch']]
  ]:[
    ['问题与建议',['feedback']],
    ['个人与账号',['settings','termSwitch']]
  ];
  const items=(advisor?['overview','notice','register','cadres','manage']:
    user.role==='student'?['mine','notice','manage']:
    ['mine','overview','register','notice','manage']).filter(id=>{
      if(id==='register')return attendance||score;
      if(id==='overview')return has('summary.view');
      if(id==='cadres')return manager;
      return true;
    });
  const names={mine:'我的',overview:'班级汇总',notice:items.length===3?'操行分公示':'公示',
    register:'登记',manage:'管理',feedback:'反馈',cadres:'班委管理',users:'名单与账号',
    semesters:'学期管理',logs:'修订日志',exports:advisor?'数据导出':'导出与备份',
    settings:'个人设置',termSwitch:'切换学期',permissions:'权限管理',aiAdmin:'AI 接入与额度',
    aiEntry:'AI 智能登记',aiChat:'AI 数据助手',entry:'操行分登记',attendance:'考勤登记'};
  const groupItems=groups.flatMap(([,ids])=>ids);
  function active(view){
    if(view==='developerFeedback')view='feedback';
    if(view==='aiChat')return items.includes('mine')?'mine':null;
    if(view==='attendance'||view==='entry'||view==='aiEntry')return items.includes('register')?'register':null;
    if(items.includes(view))return view;
    return groupItems.includes(view)?'manage':null;
  }
  return {attendance,score,items,names,groups,active};
}

export function createNavigation({user,view,icon,paths,heading,termLabel,aiStatus,permissions}){
  const {attendance,score,items,names,groups,active}=navigation(user,permissions);
  const current=active(view),index=items.indexOf(current);
  const descriptions={cadres:'查看或调整班委职位',users:'名单导入与账号设置',semesters:'当前学期和历史档案',
    logs:'查看每笔修改与作废',exports:user.role==='advisor'?'按原表下载 Excel':'导出公示表、明细与备份',
    feedback:user.role==='admin'?'处理班级反馈或联系开发者':'联系班长或开发者',
    settings:'修改密码与退出登录',termSwitch:termLabel||'选择当前或历史学期',
    permissions:'按成员设置六项业务权限',
    aiAdmin:'DeepSeek 接入、个人开关与 Token 额度分配',
    aiEntry:'一句话解析单人/批量记录，人工核对后提交',
    attendance:'请假、旷课、迟到',entry:'加分、扣分与常用事由'};
  const link=id=>`<button type="button" data-nav="${id}" class="hub-link"><i>${icon(paths[id])}</i><span><strong>${names[id]}</strong><small>${descriptions[id]}</small></span>${icon('<path d="m9 5 7 7-7 7"/>')}</button>`;
  const management=()=>heading('管理中心','')+'<div class="hub-grid">'+groups.map(([name,ids])=>
    `<section class="card"><h2>${name}</h2>${ids.map(link).join('')}</section>`).join('')+'</div>';
  const buttons=items.map(id=>{
    const register=id==='register';
    return `<button type="button" data-nav="${id}" ${current===id?'aria-current="page"':''} ${register?'aria-controls="register-menu" aria-expanded="false"':''}><i>${icon(paths[id])}</i><span>${names[id]}</span></button>`;
  }).join('');
  const aiEntryBtn=aiStatus?.canParse?link('aiEntry'):'';
  const pop=items.includes('register')?`<div class="hub-shade" hidden></div><section id="register-menu" aria-label="选择登记类型" hidden>${aiEntryBtn}${attendance?link('attendance'):''}${score?link('entry'):''}</section>`:'';
  const html=pop+`<nav class="bottom-dock" aria-label="主导航" style="--slots:${items.length};--pos:${index}"><span class="dock-lens" ${index<0||current==='register'?'hidden':''}></span>${buttons}</nav>`;
  return {html,management};
}

export function resolveDragTargetIndex({clientX,rectLeft,rectWidth,count}){
  if(!rectWidth||count<=0)return -1;
  const rel=(clientX-rectLeft)/rectWidth;
  return Math.floor(Math.max(0,Math.min(0.999999,rel))*count);
}

export function bindNavigation(root,go,signal,previous){
  const menu=root.querySelector('#register-menu'),toggle=root.querySelector('[data-nav="register"]');
  const shade=root.querySelector('.hub-shade'),lens=root.querySelector('.dock-lens');
  const dock=root.querySelector('.bottom-dock');
  const buttons=dock?[...dock.querySelectorAll('button[data-nav]')]:[];
  const currentIndex=buttons.findIndex(b=>b.getAttribute('aria-current')==='page');
  let suppressNextClick=false;
  if(previous&&lens&&!lens.hidden&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    const dx=previous.left-lens.getBoundingClientRect().left;
    if(dx)lens.animate?.([{translate:dx+'px'},{translate:'0px'}],{duration:300,easing:'cubic-bezier(.2,.8,.2,1)'});
  }
  function close(focus=false){
    if(!menu||menu.hidden)return;
    menu.hidden=shade.hidden=true;
    toggle.setAttribute('aria-expanded','false');
    if(focus)toggle.focus({preventScroll:true});
  }
  function toggleRegisterMenu(){
    if(!menu)return;
    if(!menu.hidden){close(false);return;}
    menu.hidden=shade.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    menu.querySelector('button').focus({preventScroll:true});
  }
  if(dock&&buttons.length){
    const slotWidth=()=>dock.clientWidth/buttons.length;
    const canSlide=()=>Boolean(lens&&!lens.hidden&&currentIndex>=0);
    const setLens=(x,sx=1,sy=1)=>{if(canSlide())lens.style.transform=`translate3d(${x}px, 0, 0) scale(${sx}, ${sy})`;};
    const resetLens=()=>{if(lens)lens.style.transform='';};
    let dragging=false,moved=false,startX=0;
    dock.addEventListener('pointerdown',e=>{
      if(e.button&&e.button!==0)return;
      dragging=true;moved=false;
      startX=e.clientX;
    },{signal});
    dock.addEventListener('pointermove',e=>{
      if(!dragging)return;
      const dx=e.clientX-startX;
      if(!moved&&Math.abs(dx)>4){
        moved=true;
        dock.classList.add('is-dragging');
        try{dock.setPointerCapture(e.pointerId);}catch{}
      }
      if(!moved)return;
      const rect=dock.getBoundingClientRect();
      const sw=rect.width/buttons.length;
      const max=Math.max(0,rect.width-sw);
      const x=Math.max(0,Math.min(max,(e.clientX-rect.left)-sw/2));
      setLens(x,1.03,1.04);
      const hoverIdx=resolveDragTargetIndex({clientX:e.clientX,rectLeft:rect.left,rectWidth:rect.width,count:buttons.length});
      buttons.forEach((el,i)=>el.classList.toggle('is-hovering',i===hoverIdx));
    },{signal});
    const finishDrag=e=>{
      if(!dragging)return;
      dragging=false;
      dock.classList.remove('is-dragging');
      buttons.forEach(el=>el.classList.remove('is-hovering'));
      if(!moved){resetLens();return;}
      suppressNextClick=true;
      setTimeout(()=>{suppressNextClick=false;},0);
      if(e.type==='pointercancel'){resetLens();return;}
      const rect=dock.getBoundingClientRect();
      const idx=resolveDragTargetIndex({clientX:e.clientX,rectLeft:rect.left,rectWidth:rect.width,count:buttons.length});
      const target=buttons[idx];
      if(!target||target===toggle){
        resetLens();
        if(target===toggle)toggleRegisterMenu();
        return;
      }
      if(idx===currentIndex){close();resetLens();return;}
      close();
      go(target.dataset.nav,target.dataset.category);
    };
    dock.addEventListener('pointerup',finishDrag,{signal});
    dock.addEventListener('pointercancel',finishDrag,{signal});
  }
  root.addEventListener('click',event=>{
    if(suppressNextClick){suppressNextClick=false;return;}
    const b=event.target.closest('button[data-nav]');
    if(!b){close();return;}
    if(b===toggle){toggleRegisterMenu();return;}
    close();
    go(b.dataset.nav,b.dataset.category);
  },{signal});
  root.addEventListener('keydown',e=>{if(e.key==='Escape')close(true);},{signal});
  root.addEventListener('focusin',e=>{if(menu&&!menu.contains(e.target)&&e.target!==toggle)close();},{signal});
}
