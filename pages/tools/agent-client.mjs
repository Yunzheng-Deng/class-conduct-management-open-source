export function resolveAgentConfig(env=process.env){
  const base=env.CONDUCT_AGENT_URL,token=env.CONDUCT_AGENT_TOKEN;
  if(!base||!token)throw Object.assign(new Error('请设置 CONDUCT_AGENT_URL 和 CONDUCT_AGENT_TOKEN'),{status:400});
  let site;
  try{site=new URL(base);}
  catch{throw Object.assign(new Error('CONDUCT_AGENT_URL 格式无效'),{status:400});}
  const loopback=['localhost','127.0.0.1','[::1]'].includes(site.hostname);
  if(site.username||site.password||site.search||site.hash||site.pathname!=='/'||
      !(site.protocol==='https:'||(site.protocol==='http:'&&loopback))){
    throw Object.assign(new Error('CONDUCT_AGENT_URL 须为 HTTPS 站点地址，本地回环可用 HTTP'),{status:400});
  }
  return {site,token};
}

export async function callAgentApi({site,token,path,method='GET',query={},body,timeoutMs=30000}){
  const normalized=path.startsWith('/')?path:'/'+path;
  const url=new URL('/api/agent/v1'+normalized,site);
  for(const [key,value] of Object.entries(query)){
    if(value===undefined||value===null||value==='')continue;
    for(const item of Array.isArray(value)?value:[value])url.searchParams.append(key,String(item));
  }
  const hasBody=body!==undefined;
  const response=await fetch(url,{
    method:hasBody?'POST':method,
    redirect:'error',
    signal:AbortSignal.timeout(timeoutMs),
    headers:{
      Authorization:'Bearer '+token,
      Accept:'application/json',
      ...(hasBody?{'Content-Type':'application/json'}:{})
    },
    body:hasBody?JSON.stringify(body):undefined
  });
  let result;
  try{result=await response.json();}
  catch{throw Object.assign(new Error(`服务未返回 JSON（HTTP ${response.status}）`),{status:response.status});}
  return {ok:response.ok,status:response.status,body:result};
}
