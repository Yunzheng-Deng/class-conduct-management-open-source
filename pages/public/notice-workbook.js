export const noticeHeaders=['姓名','请假次数','请假详情','旷课小节次数','旷课详情','迟到次数','迟到详情','加分事项','扣分事项','累计扣分','累计加分','合计'];
export const legacyNoticeHeaders=noticeHeaders.map((label,index)=>index===3?'旷课次数':label);
const maxFileBytes=2*1024*1024;
const maxXmlBytes=2*1024*1024;
const decoder=new TextDecoder();

export function openWorkbook(bytes){
  const view=new DataView(bytes);
  const u16=offset=>view.getUint16(offset,true),u32=offset=>view.getUint32(offset,true);
  let end=bytes.byteLength-22;
  const first=Math.max(0,end-65535);
  while(end>=first && (u32(end)!==0x06054b50||end+22+u16(end+20)!==bytes.byteLength))end--;
  if(end<first||u16(end+4)||u16(end+6)||u16(end+10)>512)throw Error('无法读取 Excel 文件');
  let offset=u32(end+16);
  const entries=new Map();
  for(let i=0;i<u16(end+10);i++){
    if(u32(offset)!==0x02014b50)throw Error('Excel 文件目录无效');
    const nameLength=u16(offset+28);
    const name=decoder.decode(bytes.slice(offset+46,offset+46+nameLength));
    entries.set(name,{method:u16(offset+10),compressed:u32(offset+20),size:u32(offset+24),offset:u32(offset+42)});
    offset+=46+nameLength+u16(offset+30)+u16(offset+32);
  }
  return async name=>{
    const entry=entries.get(name);
    if(!entry)return null;
    if(entry.size>maxXmlBytes||u32(entry.offset)!==0x04034b50)throw Error('Excel 表格过大或格式无效');
    const start=entry.offset+30+u16(entry.offset+26)+u16(entry.offset+28);
    if(start+entry.compressed>end)throw Error('Excel 文件不完整');
    let content=bytes.slice(start,start+entry.compressed);
    if(entry.method===8){
      const reader=new Blob([content]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const result=new Uint8Array(entry.size);
      let size=0;
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          if(size+value.length>result.length)throw Error('Excel 表格解压大小无效');
          result.set(value,size);
          size+=value.length;
        }
      }finally{await reader.cancel().catch(()=>{});}
      content=result.subarray(0,size);
    }else if(entry.method!==0)throw Error('Excel 压缩格式不支持');
    if(content.byteLength!==entry.size)throw Error('Excel 文件内容不完整');
    const xml=new DOMParser().parseFromString(decoder.decode(content),'application/xml');
    if(xml.doctype||xml.getElementsByTagName('parsererror').length)throw Error('Excel 表格内容无效');
    return xml;
  };
}

export async function readNoticeWorkbook(file,{details=false}={}){
  if(!/\.xlsx$/i.test(file.name)||file.size>maxFileBytes||file.size<22)throw Error('请选择不超过 2 MB 的 .xlsx 文件');
  const read=openWorkbook(await file.arrayBuffer());
  const book=await read('xl/workbook.xml'),rels=await read('xl/_rels/workbook.xml.rels');
  const sheets=book?.getElementsByTagNameNS('*','sheet');
  if(!sheets?.length||!rels)throw Error('Excel 文件没有工作表');
  const shared=await read('xl/sharedStrings.xml');
  const elements=(node,tag)=>Array.from(node?.getElementsByTagNameNS('*',tag)||[]);
  const text=node=>elements(node,'t').map(t=>t.textContent).join('');
  const strings=elements(shared,'si').map(text);
  const paths=new Map(elements(rels,'Relationship').filter(rel=>rel.getAttribute('Type')?.endsWith('/worksheet')&&rel.getAttribute('TargetMode')!=='External').map(rel=>[rel.getAttribute('Id'),rel.getAttribute('Target')]));
  for(const sheet of sheets){
    const id=Array.from(sheet.attributes).find(attr=>attr.localName==='id')?.value;
    const target=paths.get(id);
    if(!target)continue;
    const path=target.startsWith('/')?target.slice(1):'xl/'+target;
    if(!/^xl\/worksheets\/[\w.-]+\.xml$/.test(path))continue;
    const xml=await read(path);
    const grid=new Map();
    for(const row of elements(xml,'row')){
      const index=Number(row.getAttribute('r'));
      if(index<1||index>50)continue;
      const values=Array(12).fill('');
      for(const cell of elements(row,'c')){
        const col=/^([A-L])\d+$/.exec(cell.getAttribute('r'))?.[1];
        if(!col)continue;
        const raw=elements(cell,'v')[0]?.textContent??'';
        const type=cell.getAttribute('t');
        values[col.charCodeAt(0)-65]=type==='s'?(strings[Number(raw)]??''):type==='inlineStr'?text(cell):raw;
      }
      grid.set(index,values);
    }
    const alternatives={3:['旷课次数','旷课小节数','旷课小节次数'],7:['加分事项','加分详情'],8:['扣分事项','扣分详情'],9:['累计扣分','总扣分'],10:['累计加分','总加分'],11:['合计','总分']};
    if(!noticeHeaders.every((header,i)=>(alternatives[i]||[header]).includes(grid.get(2)?.[i]?.replace(/\s/g,''))))continue;
    const rows=[];
    for(let i=3;i<=49;i++){
      const values=grid.get(i)?.map(cell=>cell.trim());
      if(!values?.some(Boolean))continue;
      if(!values[11])values[11]=String((2900+Math.round(Number(values[10])*10)-Math.round(Number(values[9])*10))/10);
      rows.push(values);
    }
    if(!rows.length)throw Error('表格中没有可公示的学生记录');
    return details?{rows,headers:noticeHeaders.map((label,index)=>index===3?grid.get(2)[3].replace(/\s/g,''):label),title:grid.get(1)?.[0]?.trim()||'',footer:grid.get(50)?.[0]?.trim()||''}:rows;
  }
  throw Error('找不到原表的 12 列表头，请上传本系统按原表导出的 Excel 或相同格式的班级记录表');
}
