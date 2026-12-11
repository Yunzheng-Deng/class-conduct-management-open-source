let current, ignoredClick, clickGuardInstalled=false, filtersInstalled=false, specularInstalled=false;
export function captureLiquidNav(){return current?.snapshot()||null;}

function createLensDisplacementMap(){
  const w=160,h=80,canvas=document.createElement('canvas');
  canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d');if(!ctx)return '';
  const img=ctx.createImageData(w,h),data=img.data;
  const rx=w/2,ry=h/2,rad=ry,bx=rx-rad,by=0,rim=18;
  for(let y=0;y<h;y++){
    for(let x=0;x<w;x++){
      const px=Math.abs(x-rx)-bx,py=Math.abs(y-ry)-by;
      const qx=Math.max(px,0),qy=Math.max(py,0);
      const dist=Math.min(Math.max(px,py),0)+Math.hypot(qx,qy)-rad;
      let r=128,g=128;
      if(dist<0){
        const edge=Math.max(0,Math.min(1,1-(-dist)/rim));
        const slope=Math.pow(edge,2.1);
        const gx=x<rx?-1:1,gy=y<ry?-1:1;
        const nx=px>0?gx*(qx/(Math.hypot(qx,qy)||1)):(px>py?gx:0);
        const ny=py>0?gy*(qy/(Math.hypot(qx,qy)||1)):(py>=px?gy:0);
        r=Math.round(128-nx*slope*110);
        g=Math.round(128-ny*slope*110);
      }
      const idx=(y*w+x)*4;
      data[idx]=r;data[idx+1]=g;data[idx+2]=128;data[idx+3]=255;
    }
  }
  ctx.putImageData(img,0,0);
  return canvas.toDataURL('image/png');
}

function ensureLiquidFilters(){
  if(filtersInstalled||typeof document==='undefined')return;
  filtersInstalled=true;
  const mapUrl=createLensDisplacementMap();
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('width','0');svg.setAttribute('height','0');
  svg.style.cssText='position:fixed;width:0;height:0;pointer-events:none;overflow:hidden';
  svg.innerHTML=`<defs>
    <filter id="lg-refract" x="-12%" y="-12%" width="124%" height="124%" color-interpolation-filters="sRGB">
      ${mapUrl?`<feImage href="${mapUrl}" result="lensMap" preserveAspectRatio="none"/>
      <feDisplacementMap in="SourceGraphic" in2="lensMap" scale="16" xChannelSelector="R" yChannelSelector="G"/>`:`<feGaussianBlur stdDeviation="0"/>`}
    </filter>
    <filter id="lg-gooey" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur in="SourceGraphic" stdDeviation="7" result="blur"/>
      <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8" result="goo"/>
      <feComposite in="SourceGraphic" in2="goo" operator="atop"/>
    </filter>
  </defs>`;
  document.body.prepend(svg);
}

function installGlassSpecular(){
  if(specularInstalled||typeof window==='undefined')return;
  specularInstalled=true;
  if(!matchMedia('(hover:hover) and (pointer:fine)').matches)return;
  const reduced=matchMedia('(prefers-reduced-motion:reduce)');
  let pending=false,lastEvent=null;
  const selector='.shell .topbar,.shell .sidebar,.shell .card,.shell .metric,.login-page .login-form-card,dialog';
  function update(){
    pending=false;if(!lastEvent||reduced.matches)return;
    const e=lastEvent;
    document.querySelectorAll(selector).forEach(el=>{
      const r=el.getBoundingClientRect();
      if(e.clientX>=r.left-90&&e.clientX<=r.right+90&&e.clientY>=r.top-90&&e.clientY<=r.bottom+90){
        const x=e.clientX-r.left,y=e.clientY-r.top;
        el.style.setProperty('--mx',x.toFixed(1)+'px');
        el.style.setProperty('--my',y.toFixed(1)+'px');
        const angle=Math.atan2(y-r.height/2,x-r.width/2)*(180/Math.PI)+90;
        el.style.setProperty('--angle',angle.toFixed(1)+'deg');
      }
    });
  }
  document.addEventListener('pointermove',e=>{lastEvent=e;if(!pending){pending=true;requestAnimationFrame(update);}},{passive:true});
}

export function mountLiquidNav(nav,previous){
  ensureLiquidFilters();
  installGlassSpecular();
  current?.destroy();current=null;if(!nav)return;
  if(!clickGuardInstalled){document.addEventListener('click',event=>{if(event.isTrusted&&ignoredClick&&event.pointerId===ignoredClick.id&&performance.now()<ignoredClick.until){event.preventDefault();event.stopImmediatePropagation();ignoredClick=null;}},true);clickGuardInstalled=true;}
  const controller=new AbortController(),events={signal:controller.signal},buttons=[...nav.querySelectorAll('button[data-nav]')],signature=buttons.map(b=>b.dataset.nav).join('|');
  const reduced=matchMedia('(prefers-reduced-motion:reduce)');
  const gooLayer=document.createElement('div');gooLayer.className='nav-liquid-goo';gooLayer.setAttribute('aria-hidden','true');
  const blobMain=document.createElement('div');blobMain.className='nav-liquid-blob';
  const blobDrop=document.createElement('div');blobDrop.className='nav-liquid-drop';
  gooLayer.append(blobMain,blobDrop);
  const lens=document.createElement('div');lens.className='nav-liquid-lens';lens.setAttribute('aria-hidden','true');
  nav.prepend(gooLayer,lens);nav.classList.add('liquid-nav-ready');
  let animation,blobAnim,dropAnim,drag,target=buttons.find(b=>b.classList.contains('active')),frame;
  let dropState={x:0,y:0,w:0,h:0,active:false};
  function box(button){const a=button.getBoundingClientRect(),b=nav.getBoundingClientRect();return {x:a.left-b.left+nav.scrollLeft,y:a.top-b.top+nav.scrollTop,width:a.width,height:a.height};}
  function resetPreview(){buttons.forEach(b=>b.classList.remove('liquid-preview'));}
  function place(rect){
    const style=`translate3d(${rect.x}px,${rect.y}px,0)`;
    lens.style.width=rect.width+'px';lens.style.height=rect.height+'px';lens.style.transform=style;
    blobMain.style.width=rect.width+'px';blobMain.style.height=rect.height+'px';blobMain.style.transform=style;
  }
  function placeDrop(x,y,w,h,visible=true){
    blobDrop.style.width=w+'px';blobDrop.style.height=h+'px';
    blobDrop.style.transform=`translate3d(${x}px,${y}px,0)`;
    blobDrop.style.opacity=visible?'1':'0';
  }
  function settle(button,from){
    target=button;animation?.cancel();blobAnim?.cancel();dropAnim?.cancel();
    nav.classList.remove('liquid-dragging');resetPreview();
    if(!button){lens.hidden=true;gooLayer.hidden=true;return;}
    lens.hidden=false;
    const rect=box(button);place(rect);
    const dropSize=Math.min(rect.height*0.86,38);
    placeDrop(rect.x+(rect.width-dropSize)/2,rect.y+(rect.height-dropSize)/2,dropSize,dropSize,false);
    if(!from||reduced.matches){gooLayer.hidden=true;return;}
    const base=nav.getBoundingClientRect(),dx=from.left-base.left+nav.scrollLeft-rect.x,dy=from.top-base.top+nav.scrollTop-rect.y,sx=from.width/rect.width,sy=from.height/rect.height;
    if(Math.abs(dx)+Math.abs(dy)+Math.abs(sx-1)+Math.abs(sy-1)<.5){gooLayer.hidden=true;return;}
    gooLayer.hidden=false;
    const transform=(x,y,w,h)=>`translate3d(${rect.x+x}px,${rect.y+y}px,0) scale(${w},${h})`;
    const stretchX=Math.abs(dx)>Math.abs(dy)?1.10:0.95,stretchY=Math.abs(dy)>=Math.abs(dx)?1.10:0.95;
    const keyframes=[
      {transform:transform(dx,dy,sx,sy),offset:0},
      {transform:transform(dx*.32,dy*.32,stretchX,stretchY),offset:.36},
      {transform:transform(-dx*.04,-dy*.04,1.03,1.03),offset:.76},
      {transform:transform(0,0,1,1),offset:1}
    ];
    const timing={duration:460,easing:'cubic-bezier(.22,.88,.24,1)'};
    animation=lens.animate(keyframes,timing);
    blobAnim=blobMain.animate(keyframes,timing);
    const startDropX=rect.x+dx+(from.width-dropSize)/2,startDropY=rect.y+dy+(from.height-dropSize)/2;
    const endDropX=rect.x+(rect.width-dropSize)/2,endDropY=rect.y+(rect.height-dropSize)/2;
    dropAnim=blobDrop.animate([
      {transform:`translate3d(${startDropX}px,${startDropY}px,0) scale(0.92)`,opacity:0.95,offset:0},
      {transform:`translate3d(${startDropX+(endDropX-startDropX)*0.22}px,${startDropY+(endDropY-startDropY)*0.22}px,0) scale(1.06)`,opacity:1,offset:0.34},
      {transform:`translate3d(${endDropX}px,${endDropY}px,0) scale(0.85)`,opacity:0.92,offset:0.82},
      {transform:`translate3d(${endDropX}px,${endDropY}px,0) scale(0.5)`,opacity:0,offset:1}
    ],{duration:500,easing:'cubic-bezier(.25,.75,.2,1)'});
    dropAnim.onfinish=()=>{if(!drag)gooLayer.hidden=true;};
    dropAnim.oncancel=()=>{if(!drag)gooLayer.hidden=true;};
  }
  function snapshot(){if(!nav.isConnected||lens.hidden||!target)return null;return {rect:lens.getBoundingClientRect().toJSON(),signature,selected:buttons.find(b=>b.classList.contains('active'))?.dataset.nav,time:performance.now(),horizontal:nav.closest('.shell').classList.contains('student-shell')};}
  const horizontal=()=>nav.closest('.shell').classList.contains('student-shell');
  function nearest(x,y){return buttons.filter(b=>!b.disabled).reduce((best,b)=>{const r=b.getBoundingClientRect(),distance=Math.hypot(x-r.left-r.width/2,y-r.top-r.height/2);return !best||distance<best.distance?{button:b,distance}:best;},null)?.button;}
  function finish(event,cancel=false){
    if(!drag||event.pointerId!==drag.id)return;const old=drag;drag=null;dropState.active=false;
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
    if(!drag.moved){if(Math.hypot(dx,dy)<7)return;if(drag.touch&&(!horizontal()||Math.abs(dy)>Math.abs(dx))) {drag=null;return;}drag.moved=true;animation?.cancel();blobAnim?.cancel();dropAnim?.cancel();nav.setPointerCapture(drag.id);nav.classList.add('liquid-dragging');lens.hidden=false;gooLayer.hidden=false;const base0=nav.getBoundingClientRect(),o0=drag.origin;dropState={x:o0.left-base0.left+nav.scrollLeft+o0.width/2-18,y:o0.top-base0.top+nav.scrollTop+o0.height/2-18,w:36,h:36,active:true};}
    event.preventDefault();const base=nav.getBoundingClientRect(),origin=drag.origin,width=origin.width*1.06,height=origin.height*1.08;
    const x=Math.min(Math.max(origin.left-base.left+nav.scrollLeft+dx,0),Math.max(0,nav.scrollWidth-width)),y=horizontal()?origin.top-base.top+nav.scrollTop:Math.min(Math.max(origin.top-base.top+nav.scrollTop+dy,0),Math.max(0,nav.scrollHeight-height));
    place({x,y,width,height});
    // 拖拽时尾迹水滴弹性滞后跟随，形成真实液态拉丝
    const tx=x+width/2-18,ty=y+height/2-18;
    dropState.x+=(tx-dropState.x)*0.28;dropState.y+=(ty-dropState.y)*0.28;
    placeDrop(dropState.x,dropState.y,36,36,true);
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
