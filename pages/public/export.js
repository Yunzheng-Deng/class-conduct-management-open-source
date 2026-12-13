const enc = new TextEncoder();
const xml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c])).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'');
const safeCellText = value => {
  const text = String(value ?? '');
  return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
};
export function download(blob, name) {
  if (typeof window !== 'undefined' && window.YunBanJiDownload?.saveBase64File) {
    const reader = new FileReader();
    reader.onloadend = () => window.YunBanJiDownload.saveBase64File(String(reader.result || ''), name, blob?.type || 'application/octet-stream');
    reader.readAsDataURL(blob);
    return;
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const crcTable = Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0;}
function zip(files) {
  let offset=0;const locals=[],central=[];
  for(const [name,content] of Object.entries(files)) {
    const n=enc.encode(name),d=enc.encode(content),crc=crc32(d),l=new Uint8Array(30+n.length+d.length),v=new DataView(l.buffer);
    v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(12,0x21,true);v.setUint32(14,crc,true);v.setUint32(18,d.length,true);v.setUint32(22,d.length,true);v.setUint16(26,n.length,true);l.set(n,30);l.set(d,30+n.length);locals.push(l);
    const c=new Uint8Array(46+n.length),cv=new DataView(c.buffer);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint16(14,0x21,true);cv.setUint32(16,crc,true);cv.setUint32(20,d.length,true);cv.setUint32(24,d.length,true);cv.setUint16(28,n.length,true);cv.setUint32(42,offset,true);c.set(n,46);central.push(c);offset+=l.length;
  }
  const end=new Uint8Array(22),ev=new DataView(end.buffer),cs=central.reduce((s,c)=>s+c.length,0);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,central.length,true);ev.setUint16(10,central.length,true);ev.setUint32(12,cs,true);ev.setUint32(16,offset,true);
  return new Blob([...locals,...central,end],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
function col(n){let s='';for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;}
export function xlsx(sheets) {
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files={
    '[Content_Types].xml':`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels':`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${sheets.map((s,i)=>`<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml':`<styleSheet xmlns="${ns}"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF142C48"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="top" wrapText="1"/></xf><xf fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"><alignment vertical="center"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  };
  sheets.forEach((s,i)=>{
    files[`xl/worksheets/sheet${i+1}.xml`]=`<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.headers.map((_,j)=>`<col min="${j+1}" max="${j+1}" width="${s.widths?.[j]||20}" customWidth="1"/>`).join('')}</cols><sheetData>${[s.headers,...s.rows].map((row,ri)=>`<row r="${ri+1}"${ri===0?' ht="28" customHeight="1"':''}>${row.map((value,ci)=>typeof value==='number'&&Number.isFinite(value)?`<c r="${col(ci)}${ri+1}" s="2"><v>${value}</v></c>`:`<c r="${col(ci)}${ri+1}" t="inlineStr" s="${ri===0?1:0}"><is><t xml:space="preserve">${xml(ri===0?value:safeCellText(value))}</t></is></c>`).join('')}</row>`).join('')}</sheetData><autoFilter ref="A1:${col(s.headers.length-1)}${s.rows.length+1}"/><pageSetup orientation="landscape" paperSize="9"/></worksheet>`;
  });return zip(files);
}
let fontBytes;
export async function pdf(title, subtitle, sheet, progress=()=>{}) {
  await loadPdfLibraries();
  progress('正在加载本地中文字体，首次导出可能需要稍等…');
  if(!fontBytes){const response=await fetch('/fonts/Class10001Sans.ttf');if(!response.ok)throw Error('中文字体缺失，请检查部署文件');fontBytes=new Uint8Array(await response.arrayBuffer());}
  const {PDFDocument,rgb}=globalThis.PDFLib,doc=await PDFDocument.create();doc.registerFontkit(globalThis.fontkit);
  // Full embedding preserves every CJK glyph across PDF readers; some subsetters lose glyph mappings.
  const font=await doc.embedFont(fontBytes,{subset:false}),W=841.89,H=595.28,margin=34,usable=W-2*margin;
  const weights=sheet.widths||sheet.headers.map(()=>20),sum=weights.reduce((a,b)=>a+b,0),widths=weights.map(w=>usable*w/sum);
  let page,y;const pages=[];const navy=rgb(.08,.17,.28),gray=rgb(.4,.46,.54);
  const safe=value=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/[\u{10000}-\u{10ffff}]/gu,'□');
  function wrap(text,width,size){let line='',lines=[];for(const ch of safe(text)){if(line&&font.widthOfTextAtSize(line+ch,size)>width){lines.push(line);line=ch;}else line+=ch;}if(line||!lines.length)lines.push(line);return lines;}
  function text(str,x,pos,size=9,color=navy){page.drawText(safe(str),{x,y:pos,size,font,color});}
  function start(){page=doc.addPage([W,H]);pages.push(page);y=H-margin;text(title,margin,y,17);y-=23;text(subtitle,margin,y,8,gray);y-=26;page.drawRectangle({x:margin,y:y-22,width:usable,height:25,color:navy});let x=margin;sheet.headers.forEach((h,i)=>{text(h,x+6,y-13,8,rgb(1,1,1));x+=widths[i];});y-=25;}
  start();
  for(let rowIndex=0;rowIndex<sheet.rows.length;rowIndex++){
    const row=sheet.rows[rowIndex],cells=row.map((v,i)=>wrap(typeof v==='number'?v.toFixed(1):v,widths[i]-12,8));
    // Split very long source notes across pages rather than clipping them.
    let lineOffset=0,maxLines=Math.max(1,...cells.map(c=>c.length));
    while(lineOffset<maxLines){if(y<margin+45)start();const fit=Math.max(1,Math.floor((y-margin-22)/12)),take=Math.min(maxLines-lineOffset,fit),height=take*12+12;
      if(rowIndex%2===0)page.drawRectangle({x:margin,y:y-height,width:usable,height,color:rgb(.96,.97,.985)});
      let x=margin;cells.forEach((lines,i)=>{lines.slice(lineOffset,lineOffset+take).forEach((line,j)=>text(line,x+6,y-14-j*12,8));x+=widths[i];});
      y-=height;page.drawLine({start:{x:margin,y},end:{x:W-margin,y},color:rgb(.88,.91,.94),thickness:.5});lineOffset+=take;if(lineOffset<maxLines)start();
    }
    if(rowIndex%20===0){progress(`正在生成PDF：${rowIndex+1}/${sheet.rows.length}`);await new Promise(r=>setTimeout(r,0));}
  }
  pages.forEach((p,i)=>p.drawText(`第 ${i+1} / ${pages.length} 页`,{x:W-margin-90,y:18,size:8,font,color:gray}));
  doc.setTitle(title);doc.setAuthor('软件技术10001班');doc.setSubject(subtitle);progress('正在完成PDF…');return new Blob([await doc.save()],{type:'application/pdf'});
}

const pdfScripts=new Map();
export function loadPdfLibraries(){
  return Promise.all([['PDFLib','/vendor/pdf-lib.min.js'],['fontkit','/vendor/fontkit.umd.min.js']].map(([key,src])=>{
    if(globalThis[key])return Promise.resolve();
    if(!pdfScripts.has(key)){
      const load=new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src=src;
        script.onload=()=>globalThis[key]?resolve():reject(Error('PDF组件加载失败，请重试'));
        script.onerror=()=>reject(Error('PDF组件加载失败，请重试'));
        document.head.append(script);
      }).catch(error=>{pdfScripts.delete(key);throw error;});
      pdfScripts.set(key,load);
    }
    return pdfScripts.get(key);
  }));
}
