import {readFileSync} from 'node:fs';
import {parseArgs} from 'node:util';

const help=`用法：node tools/agent.mjs <命令> [选项]
环境变量：CONDUCT_AGENT_URL、CONDUCT_AGENT_TOKEN

  context | semesters                 班级和学期
  students [--student 姓名或学号]      按姓名或学号查名单，可重复 --student
  scores | attendance                 查操行分或考勤
  preview --file <JSON 文件或 ->       预览一条或多条登记，- 从标准输入读取
  commit --preview <ID> --confirm     确认写入并取得回执

查询选项：--class 班级、--semester 学期ID、--student 姓名或学号、
          --date YYYY-MM-DD 或 --from YYYY-MM-DD --to YYYY-MM-DD、
          --status valid|void、--page 页码、考勤专用 --kind leave|absent|late`;
const filters={
  context:[],semesters:[],
  students:['semester','student'],
  scores:['semester','student','date','from','to','status','page'],
  attendance:['semester','student','date','from','to','status','page','kind'],
  preview:['file'],commit:['preview','confirm']
};
const options={
  class:{type:'string'},semester:{type:'string'},student:{type:'string',multiple:true},
  date:{type:'string'},from:{type:'string'},to:{type:'string'},kind:{type:'string'},status:{type:'string'},page:{type:'string'},
  file:{type:'string'},preview:{type:'string'},confirm:{type:'boolean'},help:{type:'boolean',short:'h'}
};

async function main(){
  const {values,positionals}=parseArgs({options,allowPositionals:true});
  if(values.help||!positionals.length){console.log(help);return;}
  const [command]=positionals;
  if(positionals.length!==1||!Object.hasOwn(filters,command))throw Error('未知命令，请使用 --help');
  for(const key of Object.keys(values)){
    if(key!=='class'&&!filters[command].includes(key))throw Error(`${command} 不支持 --${key}`);
  }
  const base=process.env.CONDUCT_AGENT_URL,token=process.env.CONDUCT_AGENT_TOKEN;
  if(!base||!token)throw Error('请设置 CONDUCT_AGENT_URL 和 CONDUCT_AGENT_TOKEN');
  const site=new URL(base);
  const loopback=['localhost','127.0.0.1','[::1]'].includes(site.hostname);
  if(site.username||site.password||site.search||site.hash||site.pathname!=='/'||
      !(site.protocol==='https:'||(site.protocol==='http:'&&loopback)))
    throw Error('CONDUCT_AGENT_URL 须为 HTTPS 站点地址，本地回环可用 HTTP');
  const url=new URL('/api/agent/v1/'+command,site);
  let data;
  if(command==='preview'){
    if(!values.file)throw Error('预览需要 --file <JSON 文件或 ->');
    data=JSON.parse(readFileSync(values.file==='-'?0:values.file,'utf8').replace(/^\uFEFF/,''));
  }else if(command==='commit'){
    if(!values.preview||values.confirm!==true)throw Error('写入需要 --preview <ID> --confirm');
    data={previewId:values.preview,confirmed:true};
  }else{
    for(const key of filters[command]){
      const value=values[key];
      for(const item of Array.isArray(value)?value:value===undefined?[]:[value])url.searchParams.append(key,item);
    }
  }
  if(values.class!==undefined)url.searchParams.set('class',values.class);
  const response=await fetch(url,{
    method:data===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{Authorization:'Bearer '+token,Accept:'application/json',...(data===undefined?{}:{'Content-Type':'application/json'})},
    body:data===undefined?undefined:JSON.stringify(data)
  });
  let result;
  try{result=await response.json();}
  catch{throw Error(`服务未返回 JSON（HTTP ${response.status}）`);}
  if(!response.ok){
    console.error(JSON.stringify({status:response.status,...result}));
    process.exitCode=1;
    return;
  }
  console.log(JSON.stringify(result,null,2));
}

main().catch(error=>{
  console.error(JSON.stringify({error:error.message}));
  process.exitCode=1;
});
