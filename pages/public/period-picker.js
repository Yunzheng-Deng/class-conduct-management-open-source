
const labels=['全天','上午','下午','晚自习'];
const blocks=['第一节大课','第二节大课','第三节大课','第四节大课'];
const halves=['第一小节','第二小节'];

export function formatPeriods(selected){
  if(selected.has('全天'))return '全天';
  const parts=[];
  for(const [index,title] of blocks.entries()){
    if(index%2===0&&selected.has(labels[1+index/2]))parts.push(labels[1+index/2]);
    const a=selected.has(String(index*2+1)),b=selected.has(String(index*2+2));
    if(a||b)parts.push(title+(a&&b?'':halves[a?0:1]));
  }
  if(selected.has('晚自习'))parts.push('晚自习');
  return parts.join('、');
}

export function togglePeriod(selected,key){
  const keys=key.split(',');
  const remove=keys.every(k=>selected.has(k));
  if(key==='全天')selected.clear();
  else selected.delete('全天');
  if(key==='上午'||key==='下午'){
    const start=key==='上午'?1:5;
    for(let n=start;n<start+4;n++)selected.delete(String(n));
  }
  if(Number(keys[0]))selected.delete(Number(keys[0])<=4?'上午':'下午');
  for(const k of keys)remove?selected.delete(k):selected.add(k);
}

// Only interpret exact picker output. Leave all free text and legacy descriptions intact.
export function parsePeriods(text){
  const selected=new Set();
  for(const part of text.split('、')){
    if(labels.includes(part))togglePeriod(selected,part);
    else blocks.forEach((title,i)=>{
      const a=i*2+1;
      if(part===title)togglePeriod(selected,`${a},${a+1}`);
      halves.forEach((half,j)=>{if(part===title+half)togglePeriod(selected,String(a+j));});
    });
  }
  return formatPeriods(selected)===text?selected:null;
}

const svg=body=>`<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const suns=[
  svg('<path d="M2 17h20M5 21h14M6 17a6 6 0 0 1 12 0M12 2v5m-8 2 2 2m14-2-2 2"/>'),
  svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>')
];
const groups=blocks.map((title,i)=>{
  const a=i*2+1;
  const heading=i%2?'':`<div class="period">${suns[i/2]}${labels[i/2+1]}${i?'':'<small>可多选</small>'}</div>`;
  return `${heading}<div class="group" role="group" aria-label="${title}">
    <button class="pair" data-key="${a},${a+1}">${title}</button>
    ${halves.map((h,j)=>`<button data-key="${a+j}" aria-label="${title}${h}">${h}</button>`).join('')}
  </div>`;
}).join('');

export function bindPeriodPicker(input){
  const trigger=input.nextElementSibling;
  trigger.onclick=()=>{
    const dialog=document.createElement('dialog');
    dialog.id='period-picker';
    dialog.setAttribute('aria-label','选择时间与课节');
    dialog.innerHTML=`<div class="sheet"><div class="handle"></div>
      <div class="title"><i>${svg('<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>')}</i>
        <h2>选择时间与课节</h2><button class="close" aria-label="关闭">${svg('<path d="M5 5l14 14M19 5 5 19"/>')}</button></div>
      <div class="choices">${labels.map(x=>`<button data-key="${x}">${x}</button>`).join('')}</div>${groups}</div>
      <footer><div class="summary">已选择<b aria-live="polite"></b></div>
        <div class="controls"><button class="clear">清空</button><button class="ok">确定</button></div></footer>`;
    document.body.append(dialog);
    const parsed=parsePeriods(input.value),selected=parsed||new Set();
    let custom=parsed?'':input.value;
    const paint=()=>{
      for(const button of dialog.querySelectorAll('[data-key]')){
        const keys=button.dataset.key.split(','),n=keys.filter(k=>selected.has(k)).length;
        button.setAttribute('aria-pressed',n===keys.length?'true':n?'mixed':'false');
      }
      dialog.querySelector('b').textContent=custom||formatPeriods(selected)||'未选择';
    };
    dialog.onclick=event=>{
      const button=event.target.closest('button');
      if(!button){
        const box=dialog.getBoundingClientRect();
        if(event.clientX<box.left||event.clientY<box.top||event.clientX>box.right||event.clientY>box.bottom)dialog.close();
        return;
      }
      if(button.matches('.close'))return dialog.close();
      if(button.matches('.ok')){
        const value=custom||formatPeriods(selected);
        if(input.isConnected&&value!==input.value){
          input.value=value;
          input.dispatchEvent(new Event('input',{bubbles:true}));
          input.dispatchEvent(new Event('change',{bubbles:true}));
        }
        return dialog.close();
      }
      custom='';
      if(button.matches('.clear'))selected.clear();
      else togglePeriod(selected,button.dataset.key);
      paint();
    };
    const position=()=>{
      if(innerWidth<=768){dialog.style.left=dialog.style.top='';return;}
      const box=input.getBoundingClientRect();
      dialog.style.left=Math.max(8,Math.min(innerWidth-dialog.offsetWidth-10,box.right-dialog.offsetWidth))+'px';
      dialog.style.top=Math.max(8,Math.min(innerHeight-dialog.offsetHeight-10,box.bottom+8))+'px';
    };
    dialog.onclose=()=>{
      window.removeEventListener('resize',position);
      trigger.setAttribute('aria-expanded','false');
      dialog.remove();
    };
    paint();
    trigger.setAttribute('aria-expanded','true');
    dialog.showModal();
    position();
    window.addEventListener('resize',position);
  };
}
