let dispose;
export function enableAutoHideScrollbars(){
  if(dispose)return dispose;
  const mobile=window.matchMedia('(max-width: 767.98px)'),timers=new Map();
  const clear=()=>{for(const [node,timer] of timers){clearTimeout(timer);node.classList.remove('scrollbar-active');}timers.clear();};
  const reveal=event=>{
    if(!mobile.matches)return;
    const node=event.target===document||event.target===document.body?document.documentElement:event.target;
    if(!(node instanceof Element)||node.scrollHeight<=node.clientHeight&&node.scrollWidth<=node.clientWidth)return;
    node.classList.add('scrollbar-active');clearTimeout(timers.get(node));
    timers.set(node,setTimeout(()=>{node.classList.remove('scrollbar-active');timers.delete(node);},1000));
  };
  document.addEventListener('scroll',reveal,{capture:true,passive:true});
  mobile.addEventListener('change',clear);
  dispose=()=>{clear();document.removeEventListener('scroll',reveal,true);mobile.removeEventListener('change',clear);dispose=null;};
  return dispose;
}
