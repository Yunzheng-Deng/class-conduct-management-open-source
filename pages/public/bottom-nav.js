import {canManageCadres} from './roles.js';

export function navigation(user){
  const advisor=user.role==='advisor',admin=user.role==='admin';
  const manager=canManageCadres(user);
  const groups=admin?[
    ['班级管理',['users','cadres','semesters']],
    ['数据与反馈',['logs','exports','feedback']]
  ]:advisor?[
    ['班级数据',['exports']],['问题与建议',['feedback']]
  ]:manager?[
    ['班级管理',['cadres']],['问题与建议',['feedback']]
  ]:[];
  const items=advisor?['overview','notice','register','cadres','manage']:
    user.role==='student'?['mine','notice','feedback']:
    ['mine','overview','register','notice',manager?'manage':'feedback'];
  const names={mine:'我的',overview:'班级汇总',notice:items.length===3?'操行分公示':'公示',
    register:'登记',manage:'管理',feedback:'反馈',cadres:'班委管理',users:'名单与账号',
    semesters:'学期管理',logs:'修订日志',exports:advisor?'数据导出':'导出与备份',
    entry:'操行分登记',attendance:'考勤登记'};
  const groupItems=groups.flatMap(([,ids])=>ids);
  function active(view){
    if(view==='developerFeedback')view='feedback';
    if(view==='attendance'||view==='entry')return items.includes('register')?'register':null;
    if(items.includes(view))return view;
    return groupItems.includes(view)?'manage':null;
  }
  return {items,names,groups,active};
}

export function createNavigation({user,view,icon,paths,heading}){
  const {items,names,groups,active}=navigation(user);
  const current=active(view),index=items.indexOf(current);
  const descriptions={cadres:'查看或调整班委职位',users:'名单导入与账号设置',semesters:'当前学期和历史档案',
    logs:'查看每笔修改与作废',exports:user.role==='advisor'?'按原表下载 Excel':'导出公示表、明细与备份',
    feedback:user.role==='admin'?'处理班级反馈或联系开发者':'联系班长或开发者',
    attendance:'请假、旷课、迟到',entry:'加分、扣分与常用事由'};
  const link=id=>`<button type="button" data-nav="${id}" class="hub-link"><i>${icon(paths[id])}</i><span><strong>${names[id]}</strong><small>${descriptions[id]}</small></span>${icon('<path d="m9 5 7 7-7 7"/>')}</button>`;
  const management=()=>heading('管理中心','')+'<div class="hub-grid">'+groups.map(([name,ids])=>
    `<section class="card"><h2>${name}</h2>${ids.map(link).join('')}</section>`).join('')+'</div>';
  const buttons=items.map(id=>{
    const register=id==='register';
    return `<button type="button" data-nav="${id}" ${current===id?'aria-current="page"':''} ${register?'aria-controls="register-menu" aria-expanded="false"':''}><i>${icon(paths[id])}</i><span>${names[id]}</span></button>`;
  }).join('');
  const pop=items.includes('register')?`<div class="hub-shade" hidden></div><section id="register-menu" aria-label="选择登记类型" hidden>${link('attendance')}${link('entry')}</section>`:'';
  const html=pop+`<nav class="bottom-dock" aria-label="主导航" style="--slots:${items.length};--pos:${index}"><span class="dock-lens" ${index<0||current==='register'?'hidden':''}></span>${buttons}</nav>`;
  return {html,management};
}

export function bindNavigation(root,go,signal,previous){
  const menu=root.querySelector('#register-menu'),toggle=root.querySelector('[data-nav="register"]');
  const shade=root.querySelector('.hub-shade'),lens=root.querySelector('.dock-lens');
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
  root.addEventListener('click',event=>{
    const b=event.target.closest('button[data-nav]');
    if(!b){close();return;}
    if(b===toggle){
      if(!menu.hidden){close(false);return;}
      menu.hidden=shade.hidden=false;
      toggle.setAttribute('aria-expanded','true');
      menu.querySelector('button').focus({preventScroll:true});
      return;
    }
    close();
    go(b.dataset.nav,b.dataset.category);
  },{signal});
  root.addEventListener('keydown',e=>{if(e.key==='Escape')close(true);},{signal});
  root.addEventListener('focusin',e=>{if(menu&&!menu.contains(e.target)&&e.target!==toggle)close();},{signal});
}
