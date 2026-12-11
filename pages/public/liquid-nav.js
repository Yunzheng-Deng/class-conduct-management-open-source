let current, ignoredClick, clickGuardInstalled=false, filtersInstalled=false;
export function captureLiquidNav(){return current?.snapshot()||null;}

function ensureGooeyFilter(){
  if(filtersInstalled||typeof document==='undefined')return;
  filtersInstalled=true;
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('width','0');svg.setAttribute('height','0');
  svg.style.cssText='position:fixed;width:0;height:0;pointer-events:none;overflow:hidden';
  svg.innerHTML='<defs><filter id="lg-gooey" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur in="SourceGraphic" stdDeviation="7" result="blur"/><feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8" result="goo"/><feComposite in="SourceGraphic" in2="goo" operator="atop"/></filter></defs>';
  document.body.prepend(svg);
}

export function mountLiquidNav(nav,previous){
  ensureGooeyFilter();
  current?.destroy();current=null;if(!nav)return;
  if(!clickGuardInstalled){document.addEventListener('click',event=>{if(event.isTrusted&&ignoredClick&&event.pointerId===ignoredClick.id&&performance.now()<ignoredClick.until){event.preventDefault();event.stopImmediatePropagation();ignoredClick=null;}},true);clickGuardInstalled=true;}
  const controller=new AbortController(),events={signal:controller.signal},buttons=[...nav.querySelectorAll('button[data-nav]')],signature=buttons.map(b=>b.dataset.nav).join('|');
  const reduced=matchMedia('(prefers-reduced-motion:reduce)');
  const gooLayer=document.createElement('div');gooLayer.className='nav-liquid-goo';gooLayer.setAttribute('aria-hidden','true');gooLayer.hidden=true;
  const blobMain=document.createElement('div');blobMain.className='nav-liquid-blob';
  const blobDrop=document.createElement('div');blobDrop.className='nav-liquid-drop';
  gooLayer.append(blobMain,blobDrop);
  const lens=document.createElement('div');lens.className='nav-liquid-lens';lens.setAttribute('aria-hidden','true');
  nav.prepend(gooLayer,lens);nav.classList.add('liquid-nav-ready');
  let animation,blobAnim,dropAnim,drag,target=buttons.find(b=>b.classList.contains('active')),frame;
  let dropState={x:0,y:0};
  function box(button){const a=button.getBoundingClientRect(),b=nav.getBoundingClientRect();return {x:a.left-b.left+nav.scrollLeft,y:a.top-b.top+nav.scrollTop,width:a.width,height:a.height};}
  function resetPreview(){buttons.forEach(b=>b.classList.remove('liquid-preview'));}
  function place(rect){
    const style=`translate3d(${rect.x}px,${rect.y}px,0)`;
    lens.style.width=rect.width+'px';lens.style.height=rect.height+'px';lens.style.transform=style;
    blobMain.style.width=rect.width+'px';blobMain.style.height=rect.height+'px';blobMain.style.transform=style;
  }
  function placeDrop(x,y,size,visible=true){
    blobDrop.style.width=size+'px';blobDrop.style.height=size+'px';
    blobDrop.style.transform=`translate3d(${x}px,${y}px,0)`;
    blobDrop.style.opacity=visible?'1':'0';
  }
  function settle(button,from){
    target=button;animation?.cancel();blobAnim?.cancel();dropAnim?.cancel();
    nav.classList.remove('liquid-dragging');resetPreview();
    if(!button){lens.hidden=true;gooLayer.hidden=true;return;}
    lens.hidden=false;
    const rect=box(button);place(rect);
    const dropSize=Math.min(rect.height*0.84,36);
    placeDrop(rect.x+(rect.width-dropSize)/2,rect.y+(rect.height-dropSize)/2,dropSize,false);
    if(!from||reduced.matches){gooLayer.hidden=true;return;}
    const base=nav.getBoundingClientRect(),dx=from.left-base.left+nav.scrollLeft-rect.x,dy=from.top-base.top+nav.scrollTop-rect.y,sx=from.width/rect.width,sy=from.height/rect.height;
    if(Math.abs(dx)+Math.abs(dy)+Math.abs(sx-1)+Math.abs(sy-1)<.5){gooLayer.hidden=true;return;}
    gooLayer.hidden=false;
    const transform=(x,y,w,h)=>`translate3d(${rect.x+x}px,${rect.y+y}px,0) scale(${w},${h})`;
    const stretchX=Math.abs(dx)>Math.abs(dy)?1.08:0.96,stretchY=Math.abs(dy)>=Math.abs(dx)?1.08:0.96;
    const keyframes=[
      {transform:transform(dx,dy,sx,sy),offset:0},
      {transform:transform(dx*.30,dy*.30,stretchX,stretchY),offset:.36},
      {transform:transform(-dx*.035,-dy*.035,1.025,1.025),offset:.76},
      {transform:transform(0,0,1,1),offset:1}
    ];
    const timing={duration:420,easing:'cubic-bezier(.22,.88,.24,1)'};
    animation=lens.animate(keyframes,timing);
    blobAnim=blobMain.animate(keyframes,timing);
    const startDropX=rect.x+dx+(from.width-dropSize)/2,startDropY=rect.y+dy+(from.height-dropSize)/2;
    const endDropX=rect.x+(rect.width-dropSize)/2,endDropY=rect.y+(rect.height-dropSize)/2;
    dropAnim=blobDrop.animate([
      {transform:`translate3d(${startDropX}px,${startDropY}px,0) scale(0.92)`,opacity:0.95,offset:0},
      {transform:`translate3d(${startDropX+(endDropX-startDropX)*0.22}px,${startDropY+(endDropY-startDropY)*0.22}px,0) scale(1.05)`,opacity:1,offset:0.34},
      {transform:`translate3d(${endDropX}px,${endDropY}px,0) scale(0.85)`,opacity:0.90,offset:0.82},
      {transform:`translate3d(${endDropX}px,${endDropY}px,0) scale(0.5)`,opacity:0,offset:1}
    ],{duration:460,easing:'cubic-bezier(.25,.75,.2,1)'});
    dropAnim.onfinish=()=>{if(!drag)gooLayer.hidden=true;};
    dropAnim.oncancel=()=>{if(!drag)gooLayer.hidden=true;};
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
    if(!drag.moved){if(Math.hypot(dx,dy)<7)return;if(drag.touch&&(!horizontal()||Math.abs(dy)>Math.abs(dx))) {drag=null;return;}drag.moved=true;animation?.cancel();blobAnim?.cancel();dropAnim?.cancel();nav.setPointerCapture(drag.id);nav.classList.add('liquid-dragging');lens.hidden=false;gooLayer.hidden=false;const base0=nav.getBoundingClientRect(),o0=drag.origin;dropState={x:o0.left-base0.left+nav.scrollLeft+o0.width/2-18,y:o0.top-base0.top+nav.scrollTop+o0.height/2-18};}
    event.preventDefault();const base=nav.getBoundingClientRect(),origin=drag.origin,width=origin.width*1.05,height=origin.height*1.07;
    const x=Math.min(Math.max(origin.left-base.left+nav.scrollLeft+dx,0),Math.max(0,nav.scrollWidth-width)),y=horizontal()?origin.top-base.top+nav.scrollTop:Math.min(Math.max(origin.top-base.top+nav.scrollTop+dy,0),Math.max(0,nav.scrollHeight-height));
    place({x,y,width,height});
    const tx=x+width/2-18,ty=y+height/2-18;
    dropState.x+=(tx-dropState.x)*0.28;dropState.y+=(ty-dropState.y)*0.28;
    placeDrop(dropState.x,dropState.y,36,true);
    drag.candidate=nearest(event.clientX,event.clientY)||drag.button;resetPreview();drag.candidate.classList.add('liquid-preview');
  },{...events,passive:false});
  nav.addEventListener('pointerup',event=>finish(event),events);nav.addEventListener('pointercancel',event=>finish(event,true),events);nav.addEventListener('lostpointercapture',event=>{if(event.target===nav)finish(event,true);},events);
  nav.addEventListener('keydown',event=>{if(event.key==='Escape'&&drag){finish({pointerId:drag.id},true);event.preventDefault();}},events);
  const media=()=>settle(target);reduced.addEventListener('change',media,events);nav.addEventListener('scroll',()=>{if(!drag)settle(target);},{...events,passive:true});
  const valid=previous&&previous.signature===signature&&performance.now()-previous.time<1500&&previous.horizontal===horizontal()&&previous.selected!==target?.dataset.nav;
  settle(target,valid?previous.rect:null);
  let initialSize=true;const sizeObserver=new ResizeObserver(()=>{if(initialSize){initialSize=false;return;}cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{if(!drag)settle(buttons.find(b=>b.classList.contains('active')));});});sizeObserver.observe(nav);buttons.forEach(b=>sizeObserver.observe(b));
  current={snapshot,destroy(){controller.abort();sizeObserver.disconnect();cancelAnimationFrame(frame);animation?.cancel();blobAnim?.cancel();dropAnim?.cancel();gooLayer.remove();lens.remove();nav.classList.remove('liquid-nav-ready','liquid-dragging');resetPreview();}};
}
