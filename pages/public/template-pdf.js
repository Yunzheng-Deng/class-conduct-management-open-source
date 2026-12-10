import {loadPdfLibraries} from './export.js';

const headers = ['姓名','请假次数','请假详情','旷课小节次数','旷课详情','迟到次数','迟到详情','加分事项','扣分事项','累计扣分','累计加分','合计'];
const widths = [96,66,240,108,159,66,159,433,216,120,102,120];
let fontBytes;

export async function templatePdf(rows,classNumber='10001') {
  await loadPdfLibraries();
  if (!fontBytes) {
    const response = await fetch('/fonts/Class10001Sans.ttf');
    if (!response.ok) throw Error('中文字体加载失败，请重试');
    fontBytes = new Uint8Array(await response.arrayBuffer());
  }
  const {PDFDocument,rgb} = globalThis.PDFLib;
  const doc = await PDFDocument.create();
  doc.registerFontkit(globalThis.fontkit);
  const font = await doc.embedFont(fontBytes,{subset:false});
  const size=12, pad=6, lineHeight=17, margin=20, titleHeight=38, headerHeight=30, footerHeight=28;
  const ink=rgb(0.08,0.08,0.08), fill=rgb(0.94,0.94,0.94);
  const safe = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g,' ');
  function wrap(value,width) {
    const lines=[];
    let line='', used=0;
    for(const char of safe(value)){
      const w=font.widthOfTextAtSize(char,size);
      if(line && used+w>width){lines.push(line);line='';used=0;}
      line+=char;
      used+=w;
    }
    lines.push(line);
    return lines;
  }
  const tableWidth=widths.reduce((a,b)=>a+b,0);
  const wrapped=rows.map(row=>row.map((value,i)=>wrap(value,widths[i]-2*pad)));
  const heights=wrapped.map(row=>Math.max(1,...row.map(lines=>lines.length))*lineHeight+2*pad);
  const fullHeight=margin*2+titleHeight+headerHeight+footerHeight+heights.reduce((a,b)=>a+b,0);
  const scale=Math.min(1,14000/fullHeight);
  const page=doc.addPage([(tableWidth+margin*2)*scale,fullHeight*scale]);
  const text=(value,x,y,fontSize=size)=>page.drawText(value,{x:x*scale,y:y*scale,size:fontSize*scale,font,color:ink});
  const box=(x,y,width,height,shade)=>page.drawRectangle({x:x*scale,y:y*scale,width:width*scale,height:height*scale,borderWidth:0.55*scale,borderColor:ink,...(shade?{color:shade}:{})});
  const center=(value,x,y,width,fontSize=size)=>text(value,x+(width-font.widthOfTextAtSize(value,fontSize))/2,y,fontSize);
  let y=fullHeight-margin-titleHeight;
  box(margin,y,tableWidth,titleHeight);
  center(`软件技术${classNumber}班考勤操行分记录表`,margin,y+12,tableWidth,20);
  y-=headerHeight;
  let x=margin;
  for(const [i,label] of headers.entries()){
    box(x,y,widths[i],headerHeight,fill);
    const lines=wrap(label,widths[i]-2*pad);
    lines.forEach((line,k)=>center(line,x,y+(lines.length===1?9:17-k*13),widths[i]));
    x+=widths[i];
  }
  const details=new Set([2,4,6,7,8]);
  for(const [i,row] of wrapped.entries()){
    const height=heights[i];
    y-=height;
    x=margin;
    for(const [j,lines] of row.entries()){
      box(x,y,widths[j],height);
      for(const [k,line] of lines.entries()){
        if(details.has(j))text(line,x+pad,y+height-pad-size-k*lineHeight);
        else center(line,x,y+height-pad-size-k*lineHeight,widths[j]);
      }
      x+=widths[j];
    }
  }
  y-=footerHeight;
  box(margin,y,tableWidth,footerHeight);
  text('注：基础分为290分；最终得分＝基础分＋累计加分－累计扣分',margin+pad,y+8);
  doc.setTitle(`软件技术${classNumber}班考勤操行分记录表`);
  return new Blob([await doc.save()],{type:'application/pdf'});
}
