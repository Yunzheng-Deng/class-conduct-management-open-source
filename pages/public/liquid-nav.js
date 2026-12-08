let current, ignoredClick, clickGuardInstalled=false;
export function captureLiquidNav(){return current?.snapshot()||null;}
export function mountLiquidNav(nav,previous){
  current?.destroy();current=null;if(!nav)return;
  if(!clickGuardInstalled){document.addEventListener('click',event=>{if(event.isTrusted&&ignoredClick&&event.pointerId===ignoredClick.id&&performance.now()<ignoredClick.until){event.preventDefault();event.stopImmediatePropagation();ignoredClick=null;}},true);clickGuardInstalled=true;}
  const controller=new AbortController(),events={signal:controller.signal},buttons=[...nav.querySelectorAll('button[data-nav]')],signature=buttons.map(b=>b.dataset.nav).join('|');
  const reduced=matchMedia('(prefers-reduced-motion:reduce)'),lens=document.createElement('div');lens.className='nav-liquid-lens';lens.setAttribute('aria-hidden','true');nav.prepend(lens);nav.classList.add('liquid-nav-ready');
  let animation,drag,target=buttons.find(b=>b.classList.contains('active')),frame;
  function box(button){const a=button.getBoundingClientRect(),b=nav.getBoundingClientRect();return {x:a.left-b.left+nav.scrollLeft,y:a.top-b.top+nav.scrollTop,width:a.width,height:a.height};}
  function resetPreview(){buttons.forEach(b=>b.classList.remove('liquid-preview'));}
  function place(rect){lens.style.width=rect.width+'px';lens.style.height=rect.height+'px';lens.style.transform=`translate3d(${rect.x}px,${rect.y}px,0)`;}
  function settle(button,from){
    target=button;animation?.cancel();nav.classList.remove('liquid-dragging');resetPreview();if(!button){lens.hidden=true;return;}lens.hidden=false;
    const rect=box(button);place(rect);if(!from||reduced.matches)return;
    const base=nav.getBoundingClientRect(),dx=from.left-base.left+nav.scrollLeft-rect.x,dy=from.top-base.top+nav.scrollTop-rect.y,sx=from.width/rect.width,sy=from.height/rect.height;
    if(Math.abs(dx)+Math.abs(dy)+Math.abs(sx-1)+Math.abs(sy-1)<.5)return;
    const transform=(x,y,w,h)=>`translate3d(${rect.x+x}px,${rect.y+y}px,0) scale(${w},${h})`;
    animation=lens.animate([{transform:transform(dx,dy,sx,sy),offset:0},{transform:transform(-dx*.035,-dy*.035,1.025,1.035),offset:.76},{transform:transform(0,0,1,1),offset:1}],{duration:reduced.matches?0:430,easing:'cubic-bezier(.22,.8,.22,1)'});
  }
  function snapshot(){if(!nav.isConnected||lens.hidden||!target)return null;return {rect:lens.getBoundingClientRect().toJSON(),signature,selected:buttons.find(b=>b.classList.contains('active'))?.dataset.nav,time:performance.now(),horizontal:nav.closest('.shell').classList.contains('student-shell')};}
  const horizontal=()=>nav.closest('.shell').classList.contains('student-shell');
  function nearest(x,y){return buttons.filter(b=>!b.disabled).reduce((best,b)=>{const r=b.getBoundingClientRect(),distance=Math.hypot(x-r.left-r.width/2,y-r.top-r.height/2);return !best||distance<best.distance?{button:b,distance}:best;},null)?.button;}
  function finish(event,cancel=false){
    if(!drag||event.pointerId!==drag.id)return;const old=drag;drag=null;
    if(!old.moved)return;
    ignoredClick={id:old.id,until:performance.now()+350};const rect=lens.getBoundingClientRect().toJSON();
    if(nav.hasPointerCapture(old.id))nav.releasePointerCapture(old.id);
    const next=cancel?buttons.find(b=>b.classList.contains('active')):old.candidate;
    settle(next,rect);if(!cancel&&next&&!next.classList.contains('active'))next.click();
  }
  nav.addEventListener('pointerdown',event=>{const button=event.target.closest('button[data-nav]');if(!button||button.disabled||event.button!==0||!event.isPrimary)return;
    drag={id:event.pointerId,startX:event.clientX,startY:event.clientY,button,candidate:button,moved:false,touch:event.pointerType==='touch',origin:button.classList.contains('active')&&!lens.hidden?lens.getBoundingClientRect().toJSON():button.getBoundingClientRect().toJSON()};
  },events);
  nav.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.id)return;const dx=event.clientX-drag.startX,dy=event.clientY-drag.startY;
    if(!drag.moved){if(Math.hypot(dx,dy)<7)return;if(drag.touch&&(!horizontal()||Math.abs(dy)>Math.abs(dx))) {drag=null;return;}drag.moved=true;animation?.cancel();nav.setPointerCapture(drag.id);nav.classList.add('liquid-dragging');lens.hidden=false;}
    event.preventDefault();const base=nav.getBoundingClientRect(),origin=drag.origin,width=origin.width*1.05,height=origin.height*1.07;
    const x=Math.min(Math.max(origin.left-base.left+nav.scrollLeft+dx,0),Math.max(0,nav.scrollWidth-width)),y=horizontal()?origin.top-base.top+nav.scrollTop:Math.min(Math.max(origin.top-base.top+nav.scrollTop+dy,0),Math.max(0,nav.scrollHeight-height));
    place({x,y,width,height});drag.candidate=nearest(event.clientX,event.clientY)||drag.button;resetPreview();drag.candidate.classList.add('liquid-preview');
  },{...events,passive:false});
  nav.addEventListener('pointerup',event=>finish(event),events);nav.addEventListener('pointercancel',event=>finish(event,true),events);nav.addEventListener('lostpointercapture',event=>{if(event.target===nav)finish(event,true);},events);
  nav.addEventListener('keydown',event=>{if(event.key==='Escape'&&drag){finish({pointerId:drag.id},true);event.preventDefault();}},events);
  const media=()=>settle(target);reduced.addEventListener('change',media,events);nav.addEventListener('scroll',()=>{if(!drag)settle(target);},{...events,passive:true});
  const valid=previous&&previous.signature===signature&&performance.now()-previous.time<1500&&previous.horizontal===horizontal()&&previous.selected!==target?.dataset.nav;
  settle(target,valid?previous.rect:null);
  // Initial ResizeObserver delivery must not cancel the page-switch animation.
  let initialSize=true;const sizeObserver=new ResizeObserver(()=>{if(initialSize){initialSize=false;return;}cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{if(!drag)settle(buttons.find(b=>b.classList.contains('active')));});});sizeObserver.observe(nav);buttons.forEach(b=>sizeObserver.observe(b));
  current={snapshot,destroy(){controller.abort();sizeObserver.disconnect();cancelAnimationFrame(frame);animation?.cancel();lens.remove();nav.classList.remove('liquid-nav-ready','liquid-dragging');resetPreview();}};
}
