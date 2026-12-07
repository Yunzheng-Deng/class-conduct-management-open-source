export function enablePullRefresh({canRefresh,refresh}){
  const indicator=document.createElement('div');
  indicator.className='pull-refresh';
  indicator.setAttribute('role','status');
  indicator.setAttribute('aria-live','polite');
  indicator.hidden=true;
  document.body.append(indicator);

  let gesture=null,refreshing=false,hideTimer;
  const threshold=64;
  const atTop=()=>Math.max(window.scrollY,document.scrollingElement?.scrollTop||0)<=1;
  const available=()=>!refreshing&&!document.querySelector('dialog[open], .nav-open')&&canRefresh();

  function hide(){
    gesture=null;
    indicator.hidden=true;
    indicator.classList.remove('is-refreshing');
  }
  function show(distance,message){
    clearTimeout(hideTimer);
    const topbar=document.querySelector('.topbar');
    const top=Math.max(8,(topbar?.getBoundingClientRect().bottom||0)+8);
    indicator.style.top=top+'px';
    indicator.style.opacity=String(Math.min(1,distance/threshold));
    indicator.style.transform='translate(-50%,'+Math.min(12,distance/6)+'px)';
    indicator.textContent=message;
    indicator.hidden=false;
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
    show(gesture.distance,gesture.distance>=threshold?'松开刷新':'下拉刷新');
  },{passive:false});
  document.addEventListener('touchend',async event=>{
    if(!gesture||![...event.changedTouches].some(touch=>touch.identifier===gesture.id))return;
    const ready=gesture.distance>=threshold&&available();
    gesture=null;
    if(!ready){hide();return;}
    refreshing=true;
    show(threshold,'正在刷新…');
    indicator.classList.add('is-refreshing');
    try{
      await refresh();
      show(threshold,'刷新完成');
    }catch(error){
      show(threshold,error.message||'刷新失败，请重试');
    }finally{
      refreshing=false;
      indicator.classList.remove('is-refreshing');
      hideTimer=setTimeout(hide,1600);
    }
  },{passive:true});
  document.addEventListener('touchcancel',()=>{if(!refreshing)hide();},{passive:true});
}
