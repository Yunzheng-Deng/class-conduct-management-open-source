import {noticeHeaders} from './notice-workbook.js';
const widths=[92,74,194,116,194,74,194,250,230,90,90,104];
const escape=value=>String(value??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function lines(value,width){
  const result=[];
  for(const paragraph of String(value??'').replaceAll('\r','').split('\n')){
    let line='',used=0;
    for(const char of paragraph){const size=/[\u0000-\u00ff]/u.test(char)?7.2:14;if(used+size>width&&line){result.push(line);line='';used=0;}line+=char;used+=size;}
    result.push(line);
  }
  return result;
}
export function renderNoticeImage(rows,{title='班级考勤操行分记录表',footer='注：基础分为290分；最终得分＝基础分＋累计加分－累计扣分',headers=noticeHeaders}={}){
  const width=widths.reduce((a,b)=>a+b,0),margin=12,totalWidth=width+margin*2,parts=[];let y=margin;
  const text=(value,x,top,anchor='start',size=14,bold=false)=>`<text x="${x}" y="${top}" text-anchor="${anchor}" font-size="${size}"${bold?' font-weight="700"':''}>${escape(value)}</text>`;
  const titleLines=lines(title,totalWidth-60);const titleHeight=Math.max(54,titleLines.length*28+20);
  parts.push(`<rect x="${margin}" y="${y}" width="${width}" height="${titleHeight}" fill="#ffffff" stroke="#54665c"/>`);titleLines.forEach((line,i)=>parts.push(text(line,totalWidth/2,y+30+i*28,'middle',22,true)));y+=titleHeight;
  const tableRows=[headers,...rows];
  for(let index=0;index<tableRows.length;index++){
    const cells=tableRows[index].map((cell,i)=>lines(cell,widths[i]-16)),height=Math.max(index===0?44:42,...cells.map(cell=>cell.length*20+16));let x=margin;
    for(let col=0;col<12;col++){
      parts.push(`<rect x="${x}" y="${y}" width="${widths[col]}" height="${height}" fill="${index===0?'#eaf4ee':'#ffffff'}" stroke="#7c8981" stroke-width="1"/>`);
      const left=index>0&&[2,4,6,7,8].includes(col),top=y+(height-cells[col].length*20)/2+15;
      cells[col].forEach((line,i)=>parts.push(text(line,left?x+8:x+widths[col]/2,top+i*20,left?'start':'middle',14,index===0)));
      x+=widths[col];
    }
    y+=height;
  }
  const footerLines=lines(footer,width-20);const footerHeight=footerLines.length*20+18;
  parts.push(`<rect x="${margin}" y="${y}" width="${width}" height="${footerHeight}" fill="#ffffff" stroke="#7c8981"/>`);footerLines.forEach((line,i)=>parts.push(text(line,margin+10,y+23+i*20)));y+=footerHeight+margin;
  const scale=Math.min(1,16384/y);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(totalWidth*scale)}" height="${Math.round(y*scale)}" viewBox="0 0 ${totalWidth} ${y}" role="img" aria-label="完整班级考勤操行分记录表"><rect width="${totalWidth}" height="${y}" fill="#ffffff"/><g fill="#172d21" font-family="Microsoft YaHei, PingFang SC, sans-serif">${parts.join('')}</g></svg>`;
}
