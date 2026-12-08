let activeManager,sequence=0;
export function enableGlassSelects(){
  if(activeManager)return activeManager;
  const widgets=new Map();
  const scan=()=>{
    for(const [select,widget] of widgets)if(!select.isConnected){widget.destroy();widgets.delete(select);}
    for(const select of document.querySelectorAll('select'))if(!widgets.has(select)&&!select.multiple&&select.size<=1)widgets.set(select,enhance(select));
  };
  const observer=new MutationObserver(records=>{scan();if(records.some(r=>r.type==='attributes'&&r.target.tagName==='FIELDSET'))for(const widget of widgets.values())widget.sync();});
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
  const formSignal=event=>{if(event.target instanceof HTMLFormElement)queueMicrotask(()=>{for(const [select,widget] of widgets)if(select.form===event.target&&select.isConnected)widget.sync();});};
  document.addEventListener('input',formSignal);document.addEventListener('change',formSignal);scan();
  activeManager=()=>{observer.disconnect();document.removeEventListener('input',formSignal);document.removeEventListener('change',formSignal);for(const widget of widgets.values())widget.destroy();widgets.clear();activeManager=null;};return activeManager;
}
function enhance(select){
  const id='glass-select-'+(++sequence),controller=new AbortController(),events={signal:controller.signal};
  const labels=[...select.labels];if(!labels.length&&select.previousElementSibling?.tagName==='LABEL')labels.push(select.previousElementSibling);
  const originals=labels.map(label=>[label,label.getAttribute('for')]);
  const labelText=labels.map(label=>{const clone=label.cloneNode(true);clone.querySelectorAll('select,button,input,textarea').forEach(node=>node.remove());return clone.textContent.trim();}).filter(Boolean).join(' ')||select.getAttribute('aria-label')||select.name||'请选择';
  const oldTabindex=select.getAttribute('tabindex'),oldAria=select.getAttribute('aria-hidden');
  const wrapper=document.createElement('div');wrapper.className='glass-select'+(select.closest('.topbar')?' glass-select--topbar':'');
  const trigger=document.createElement('button');trigger.type='button';trigger.id=id+'-trigger';trigger.className='glass-select-trigger';trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-controls',id+'-list');trigger.setAttribute('aria-expanded','false');
  const value=document.createElement('span');value.className='glass-select-value';
  const chevron=document.createElementNS('http://www.w3.org/2000/svg','svg');chevron.setAttribute('viewBox','0 0 20 20');chevron.setAttribute('aria-hidden','true');chevron.innerHTML='<path d="m5 8 5 5 5-5"/>';trigger.append(value,chevron);
  select.before(wrapper);wrapper.append(select,trigger);select.classList.add('glass-select-native');select.setAttribute('tabindex','-1');select.setAttribute('aria-hidden','true');labels.forEach(label=>label.htmlFor=trigger.id);
  const menu=document.createElement('ul');menu.id=id+'-list';menu.className='glass-select-menu';menu.setAttribute('role','listbox');menu.setAttribute('aria-label',labelText);menu.tabIndex=-1;menu.hidden=true;
  const popover=typeof menu.showPopover==='function';if(popover)menu.setAttribute('popover','manual');
  let opened=false,options=[],nodes=new Map(),signature='',focused=-1,invalidShown=false;
  const disabled=option=>option.disabled||option.parentElement?.tagName==='OPTGROUP'&&option.parentElement.disabled;
  const eligible=index=>index>=0&&index<options.length&&!options[index].hidden&&!disabled(options[index]);
  function place(){
    if(!opened)return;const rect=trigger.getBoundingClientRect(),dialog=select.closest('dialog');
    const viewport={left:0,top:0,right:document.documentElement.clientWidth,bottom:window.innerHeight};
    const bounds=!popover&&dialog?dialog.getBoundingClientRect():viewport;
    const width=Math.min(Math.max(rect.width,260),bounds.right-bounds.left-24),left=Math.max(bounds.left+12,Math.min(rect.left,bounds.right-width-12));
    const below=bounds.bottom-rect.bottom-16,above=rect.top-bounds.top-16,up=below<Math.min(160,nodes.size*48+16)&&above>below;
    const maxHeight=Math.max(48,Math.min(320,up?above:below));menu.style.width=width+'px';menu.style.maxHeight=maxHeight+'px';
    const height=Math.min(menu.scrollHeight,maxHeight);let top=up?rect.top-height-8:rect.bottom+8;
    if(!popover&&dialog){menu.style.position='absolute';menu.style.left=(left-bounds.left+dialog.scrollLeft)+'px';menu.style.top=(top-bounds.top+dialog.scrollTop)+'px';}
    else{menu.style.position='fixed';menu.style.left=left+'px';menu.style.top=top+'px';}
  }
  function focusOption(index,scroll=true){
    if(!eligible(index))return;focused=index;
    for(const [i,node] of nodes)node.classList.toggle('is-focused',i===index);
    menu.setAttribute('aria-activedescendant',nodes.get(index).id);
    if(scroll)nodes.get(index).scrollIntoView({block:'nearest'});
  }
  function close(restoreFocus=false){
    if(!opened)return;opened=false;trigger.setAttribute('aria-expanded','false');
    if(popover&&menu.matches(':popover-open'))menu.hidePopover();menu.hidden=true;
    if(restoreFocus&&trigger.isConnected&&!trigger.disabled)trigger.focus({preventScroll:true});
  }
  function choose(index){
    if(!eligible(index)||select.matches(':disabled'))return;
    const changed=select.selectedIndex!==index;select.selectedIndex=index;invalidShown=false;sync();close(true);
    if(changed){select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));}
  }
  function sync(){
    options=[...select.options];const nextSignature=JSON.stringify(options.map(option=>[option.value,option.text,option.label,option.hidden,Boolean(disabled(option)),option.parentElement?.tagName==='OPTGROUP'?option.parentElement.label:'']));
    if(signature!==nextSignature){
      signature=nextSignature;menu.replaceChildren();nodes=new Map();let group='';
      options.forEach((option,index)=>{
        if(option.hidden)return;
        const parent=option.parentElement,caption=parent?.tagName==='OPTGROUP'?parent.label:'';
        if(caption&&caption!==group){const label=document.createElement('li');label.className='glass-select-group';label.setAttribute('role','presentation');label.textContent=caption;menu.append(label);}group=caption;
        const node=document.createElement('li');node.id=id+'-option-'+index;node.className='glass-select-option';node.setAttribute('role','option');node.setAttribute('aria-disabled',String(Boolean(disabled(option))));
        const text=document.createElement('span');text.className='glass-select-option-label';text.textContent=option.label||option.text;
        const check=document.createElement('span');check.className='glass-select-check';check.setAttribute('aria-hidden','true');check.textContent='✓';node.append(text,check);
        node.addEventListener('click',()=>choose(index),events);node.addEventListener('pointermove',()=>focusOption(index,false),events);menu.append(node);nodes.set(index,node);
      });
    }
    const current=options[select.selectedIndex],text=current?.label||current?.text||'请选择';value.textContent=text;trigger.title=text;trigger.setAttribute('aria-label',labelText+'：'+text);trigger.setAttribute('aria-required',String(select.required));
    const shouldDisable=select.matches(':disabled')||!options.some((_,index)=>eligible(index));if(trigger.disabled!==shouldDisable)trigger.disabled=shouldDisable;
    if(invalidShown&&!select.validity.valid)trigger.setAttribute('aria-invalid','true');else trigger.removeAttribute('aria-invalid');
    for(const [index,node] of nodes)node.setAttribute('aria-selected',String(index===select.selectedIndex));
    if(trigger.disabled)close();else if(opened){if(!eligible(focused))focusOption(eligible(select.selectedIndex)?select.selectedIndex:options.findIndex((_,index)=>eligible(index)),false);place();}
  }
  function open(){
    sync();if(trigger.disabled||!select.isConnected)return;
    const host=select.closest('dialog')||document.body;if(menu.parentElement!==host)host.append(menu);
    menu.hidden=false;opened=true;trigger.setAttribute('aria-expanded','true');if(popover)menu.showPopover();place();menu.focus({preventScroll:true});
    focusOption(eligible(select.selectedIndex)?select.selectedIndex:options.findIndex((_,index)=>eligible(index)));place();
  }
  trigger.addEventListener('click',()=>opened?close(true):open(),events);
  trigger.addEventListener('keydown',event=>{if(['ArrowDown','ArrowUp','Enter',' '].includes(event.key)){event.preventDefault();open();}},events);
  menu.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);return;}
    if(event.key==='Tab'){close(true);return;}
    if(['Enter',' '].includes(event.key)){event.preventDefault();choose(focused);return;}
    const enabled=options.map((_,index)=>index).filter(eligible),position=enabled.indexOf(focused);let next;
    if(event.key==='ArrowDown')next=enabled[(position+1)%enabled.length];else if(event.key==='ArrowUp')next=enabled[(position-1+enabled.length)%enabled.length];else if(event.key==='Home')next=enabled[0];else if(event.key==='End')next=enabled.at(-1);
    if(next!==undefined){event.preventDefault();focusOption(next);}
  },events);
  document.addEventListener('pointerdown',event=>{if(opened&&!wrapper.contains(event.target)&&!menu.contains(event.target))close();},{capture:true,...events});
  document.addEventListener('scroll',event=>{if(opened&&event.target!==menu)close();},{capture:true,passive:true,...events});
  window.addEventListener('resize',()=>close(),events);
  select.addEventListener('change',sync,events);select.addEventListener('input',sync,events);
  select.addEventListener('invalid',event=>{event.preventDefault();invalidShown=true;sync();const first=select.form?[...select.form.elements].find(field=>field.willValidate&&!field.validity.valid):select;if(first===select){trigger.focus();open();}},events);
  if(select.form)select.form.addEventListener('reset',()=>queueMicrotask(()=>{if(select.isConnected){invalidShown=false;sync();}}),events);
  const observer=new MutationObserver(sync);observer.observe(select,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['disabled','required','selected','value','label','hidden']});sync();
  return {sync,destroy(){close();controller.abort();observer.disconnect();menu.remove();select.classList.remove('glass-select-native');if(oldTabindex===null)select.removeAttribute('tabindex');else select.setAttribute('tabindex',oldTabindex);if(oldAria===null)select.removeAttribute('aria-hidden');else select.setAttribute('aria-hidden',oldAria);for(const [label,oldFor] of originals){if(oldFor===null)label.removeAttribute('for');else label.setAttribute('for',oldFor);}if(wrapper.parentNode)wrapper.replaceWith(select);}};
}
