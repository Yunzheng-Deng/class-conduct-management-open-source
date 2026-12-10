import {attendanceRecordCount} from './attendance-counts.js';
import {formatReportScore,formatReportAttendance} from './report-score.js';
import { Buffer } from 'node:buffer';
import { inflateRawSync, deflateRawSync } from 'node:zlib';
import map from './report-map.json' with { type: 'json' };
import { blankWorkbook } from './report-template.js';

const template = Buffer.from(blankWorkbook, 'base64');
function templateRows({students,attendance,scores,classNumber,attendanceCounts=[]}){
  if(students.length>map.rows.length)throw Error('名单人数超过导出模板容量');
  return map.rows.map((slot,index)=>{
    const person=students[index];
    const ownAttendance=person?attendance.filter(r=>r.student_id===person.student_id&&r.status==='valid'):[];
    const ownScores=person?scores.filter(r=>r.student_id===person.student_id&&r.status==='valid'):[];
    const plus=ownScores.filter(r=>r.score_tenths>0).reduce((sum,r)=>sum+r.score_tenths,0),minus=-ownScores.filter(r=>r.score_tenths<0).reduce((sum,r)=>sum+r.score_tenths,0);
    const attendanceCount=kind=>ownAttendance.filter(r=>r.kind===kind).reduce((sum,row)=>sum+attendanceRecordCount(row),0)+(person?attendanceCounts.filter(r=>r.student_id===person.student_id&&r.kind===kind).reduce((sum,r)=>sum+r.count,0):0);
    const attendanceDetails=kind=>ownAttendance.filter(r=>r.kind===kind).map(r=>formatReportAttendance(r,monthDay)).join('；');
    const scoreDetails=positive=>ownScores.filter(r=>positive?r.score_tenths>0:r.score_tenths<0).map(r=>formatReportScore(r,ownAttendance,monthDay)).join('；');
    const values=[person?.name||'',attendanceCount('leave')||'',attendanceDetails('leave'),attendanceCount('absent')||'',attendanceDetails('absent'),attendanceCount('late')||'',attendanceDetails('late'),scoreDetails(true),scoreDetails(false),minus?minus/10:'',plus?plus/10:''];
    return {row:slot.row,values,total:person?(2900+plus-minus)/10:''};
  });
}
const xml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const crcTable=Array.from({length:256},(_,i)=>{let n=i;for(let b=0;b<8;b++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
const crc32=bytes=>{let n=0xffffffff;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return (n^0xffffffff)>>>0;};
export function unzipTemplate(buffer){
  const minimum=Math.max(0,buffer.length-65557);let end=buffer.length-22;while(end>=minimum&&buffer.readUInt32LE(end)!==0x06054b50)end--;
  if(end<minimum)throw Error('Excel模板文件损坏');const entries=[];let offset=buffer.readUInt32LE(end+16);
  for(let i=0;i<buffer.readUInt16LE(end+10);i++){
    if(buffer.readUInt32LE(offset)!==0x02014b50)throw Error('Excel模板目录损坏');
    const central=buffer.subarray(offset,offset+46+buffer.readUInt16LE(offset+28)+buffer.readUInt16LE(offset+30)+buffer.readUInt16LE(offset+32));
    const name=central.subarray(46,46+central.readUInt16LE(28)).toString('utf8'),position=central.readUInt32LE(42),size=central.readUInt32LE(20);
    const local=buffer.subarray(position,position+30+buffer.readUInt16LE(position+26)+buffer.readUInt16LE(position+28));
    const compressed=buffer.subarray(position+local.length,position+local.length+size),method=central.readUInt16LE(10);
    if(![0,8].includes(method)||central.readUInt16LE(8)&1)throw Error('Excel模板压缩格式不支持');
    entries.push({name,central,local,compressed,data:method===8?inflateRawSync(compressed):compressed});offset+=central.length;
  }return entries;
}
function repack(entries,changes){
  const local=[],central=[];let offset=0;
  for(const entry of entries){
    const changed=changes[entry.name],data=changed===undefined?entry.data:Buffer.from(changed),compressed=changed===undefined?entry.compressed:deflateRawSync(data);
    const l=Buffer.from(entry.local),c=Buffer.from(entry.central),method=changed===undefined?c.readUInt16LE(10):8,crc=changed===undefined?c.readUInt32LE(16):crc32(data);
    l.writeUInt16LE(l.readUInt16LE(6)&~8,6);c.writeUInt16LE(c.readUInt16LE(8)&~8,8);l.writeUInt16LE(method,8);c.writeUInt16LE(method,10);
    l.writeUInt32LE(crc,14);c.writeUInt32LE(crc,16);l.writeUInt32LE(compressed.length,18);c.writeUInt32LE(compressed.length,20);l.writeUInt32LE(data.length,22);c.writeUInt32LE(data.length,24);c.writeUInt32LE(offset,42);
    local.push(l,compressed);central.push(c);offset+=l.length+compressed.length;
  }
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(central.reduce((n,c)=>n+c.length,0),12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...central,end]);
}
const monthDay=date=>/^\d{4}-\d{2}-\d{2}$/.test(date)?`${Number(date.slice(5,7))}月${Number(date.slice(8,10))}日`:date;
export function templateWorkbook({students,attendance,scores,classNumber,attendanceCounts=[]}){
  const entries=unzipTemplate(template),source=entries.find(e=>e.name===map.sheet);let sheet=source.data.toString('utf8');
  const put=(ref,value,formula)=>{
    if(typeof value==='string'&&value.length>32767)throw Error('单元格'+ref+'的明细超过Excel上限，请缩短来源说明后重试');
    const regex=new RegExp(`<c\\b([^>]*\\br="${ref}"[^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/c>)`);
    if(!regex.test(sheet))throw Error('原模板缺少单元格：'+ref);
    sheet=sheet.replace(regex,(_,attrs)=>{
      attrs=attrs.replace(/\s+t="[^"]*"/g,'');
      if(formula)return `<c${attrs}><f>${formula}</f><v>${value}</v></c>`;
      if(value===''||value===null)return `<c${attrs}/>`;
      return typeof value==='number'?`<c${attrs}><v>${value}</v></c>`:`<c${attrs} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    });
  };
  // Widen only column D; split a grouped <col> definition without changing its neighbours.
  sheet=sheet.replace(/<col\b[^>]*\/>/g,tag=>{
    const min=Number(/\bmin="(\d+)"/.exec(tag)?.[1]),max=Number(/\bmax="(\d+)"/.exec(tag)?.[1]);
    if(!(min<=4&&max>=4))return tag;
    const part=(start,end)=>tag.replace(/\bmin="\d+"/,'min="'+start+'"').replace(/\bmax="\d+"/,'max="'+end+'"');
    let wide=part(4,4).replace(/\bwidth="[^"]*"/,'width="16"');
    if(!/\bcustomWidth=/.test(wide))wide=wide.replace('/>',' customWidth="1"/>');
    return (min<4?part(min,3):'')+wide+(max>4?part(5,max):'');
  });
  put('D2','旷课小节次数');
  for(const {row,values,total} of templateRows({students,attendance,scores,classNumber,attendanceCounts})){
    values.forEach((v,i)=>put(String.fromCharCode(65+i)+row,v));
    put('L'+row,total,total===''?null:`290+K${row}-J${row}`);
  }
  put('A1','班级考勤操行分记录 · '+classNumber);
  return repack(entries,{[map.sheet]:sheet});
}

export function renderClassReport(report) {
  if(report.format==='xlsx')return templateWorkbook(report);
  return JSON.stringify({rows:templateRows(report).map(({values,total})=>[...values,total])});
}
