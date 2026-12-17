import {createCampusRefresh} from './campus-refresh.js';
export function enablePullRefresh({canRefresh,refresh}){
  const indicator=document.createElement('div');
  indicator.className='campus-refresh';
  indicator.hidden=true;
  document.body.append(indicator);
  const scene=createCampusRefresh(indicator);
  let gesture=null,refreshing=false,hideTimer;
  const threshold=64;
  const atTop=()=>Math.max(window.scrollY,document.scrollingElement?.scrollTop||0)<=1;
  const available=()=>!refreshing&&!document.querySelector('dialog[open], .nav-open')&&canRefresh();

  function hide(){
    gesture=null;
    scene.settle();
  }
  function nestedScroller(target){
    for(let node=target;node&&node!==document.body;node=node.parentElement){
      if(node.scrollHeight>node.clientHeight+1&&/auto|scroll/.test(getComputedStyle(node).overflowY))return true;
    }
    return false;
  }
  document.addEventListener('touchstart',event=>{
    if(event.touches.length!==1||!available()||!atTop())return;
    const target=event.target;
    if(!(target instanceof Element)||target.closest('input,select,textarea,button,a,label,summary,[contenteditable="true"],.sidebar,.topbar')||nestedScroller(target))return;
    clearTimeout(hideTimer);
    scene.hide();
    const touch=event.touches[0];
    gesture={id:touch.identifier,x:touch.clientX,y:touch.clientY,distance:0};
  },{passive:true});
  document.addEventListener('touchmove',event=>{
    if(!gesture)return;
    if(event.touches.length!==1||!available()||!atTop()){hide();return;}
    const touch=[...event.touches].find(touch=>touch.identifier===gesture.id);
    if(!touch){hide();return;}
    const dx=touch.clientX-gesture.x,dy=touch.clientY-gesture.y;
    if(dy<=0||Math.abs(dx)>dy){hide();return;}
    if(dy<8)return;
    if(!event.cancelable){hide();return;}
    event.preventDefault();
    gesture.distance=Math.min(96,dy*.5);
    scene.show(gesture.distance,gesture.distance>=threshold?'松开刷新':'下拉刷新');
  },{passive:false});
  document.addEventListener('touchend',async event=>{
    if(!gesture||![...event.changedTouches].some(touch=>touch.identifier===gesture.id))return;
    const ready=gesture.distance>=threshold&&available();
    gesture=null;
    if(!ready){hide();return;}
    refreshing=true;
    scene.show(72,'正在刷新…');
    scene.spin();
    const start=performance.now();
    let failed=false;
    try{
      await refresh();
      const wait=650-(performance.now()-start);
      if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
      scene.show(72,'刷新完成');
    }catch(error){
      scene.show(72,error.message||'刷新失败，请重试');
      failed=true;
    }finally{
      refreshing=false;
      hideTimer=setTimeout(hide,failed?1600:400);
    }
  },{passive:true});
  document.addEventListener('touchcancel',()=>{if(!refreshing)hide();},{passive:true});
}
