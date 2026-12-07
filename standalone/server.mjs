import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import worker from './src/worker.js';
import {SQLiteDatabase} from './sqlite.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
const publicDir=path.resolve(root,'public');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.ttf':'font/ttf','.txt':'text/plain; charset=utf-8','.md':'text/plain; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
async function assets(request){
  if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405});
  let pathname;try{pathname=decodeURIComponent(new URL(request.url).pathname);}catch{return new Response('Bad path',{status:400});}
  if(pathname.split('/').some(p=>p.startsWith('.')&&p!==''))return new Response('Not found',{status:404});
  const filename=path.resolve(publicDir,'.'+(pathname==='/'?'/index.html':pathname));
  if(!filename.startsWith(publicDir+path.sep))return new Response('Not found',{status:404});
  try{
    const content=await fs.readFile(filename),etag='"'+createHash('sha256').update(content).digest('hex')+'"';
    if(request.headers.get('if-none-match')===etag)return new Response(null,{status:304,headers:{ETag:etag}});
    return new Response(request.method==='HEAD'?null:content,{headers:{'Content-Type':types[path.extname(filename)]||'application/octet-stream','Content-Length':String(content.length),'Cache-Control':'no-cache',ETag:etag}});
  }catch{return new Response('Not found',{status:404});}
}

export function createApplication(options={}){
  const database=options.database||new SQLiteDatabase(options.databasePath||path.join(root,'data/class-10001.sqlite'));
  const origin=String(options.publicOrigin||'').replace(/\/$/,'');
  if(origin&&new URL(origin).origin!==origin)throw Error('PUBLIC_ORIGIN只能填写完整网站来源，例如https://class.example.cn');
  if(options.production&&!origin)throw Error('正式部署需要设置PUBLIC_ORIGIN');
  const env={DB:database,SETUP_KEY:options.setupKey||'',ASSETS:{fetch:assets}};
  const server=http.createServer(async(req,res)=>{
    try{
      if(!req.url?.startsWith('/')||req.url.startsWith('//')){res.writeHead(400);res.end('Bad request');return;}
      const host=req.headers.host||'localhost';
      if(!/^[a-zA-Z0-9.\-:\[\]]+$/.test(host)){res.writeHead(400);res.end('Bad host');return;}
      let size=0;const chunks=[];
      for await(const chunk of req){size+=chunk.length;if(size>180000){res.writeHead(413,{'Content-Type':'application/json'});res.end('{"error":"提交内容过大"}');return;}chunks.push(chunk);}
      const headers=new Headers();
      for(const [key,value] of Object.entries(req.headers)){if(value!==undefined)headers.set(key,Array.isArray(value)?value.join(', '):value);}
      const request=new Request((origin||'http://'+host)+req.url,{method:req.method,headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})});
      const response=await worker.fetch(request,env);
      res.writeHead(response.status,Object.fromEntries(response.headers));
      if(req.method==='HEAD'||!response.body){res.end();return;}
      for await(const chunk of response.body){if(!res.write(chunk))await new Promise(resolve=>res.once('drain',resolve));}
      res.end();
    }catch{
      if(!res.headersSent)res.writeHead(500,{'Content-Type':'application/json; charset=utf-8'});
      res.end('{"error":"服务暂不可用，请稍后重试"}');
    }
  });
  server.requestTimeout=30000;server.headersTimeout=15000;
  return {server,database};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{process.loadEnvFile(path.join(root,'.env'));}catch(e){if(e.code!=='ENOENT')throw e;}
  const databasePath=path.resolve(root,process.env.DATABASE_PATH||'./data/class-10001.sqlite');
  const app=createApplication({databasePath,setupKey:process.env.SETUP_KEY,publicOrigin:process.env.PUBLIC_ORIGIN,production:process.env.NODE_ENV==='production'});
  const initialized=app.database.sqlite.prepare('SELECT id FROM users LIMIT 1').get();
  if(!initialized&&(!process.env.SETUP_KEY||process.env.SETUP_KEY.length<24)){
    app.database.close();throw Error('首次运行请先执行npm run setup，生成初始化密钥；不会创建默认管理员或覆盖旧数据。');
  }
  const port=Number(process.env.PORT||3000),host=process.env.HOST||'127.0.0.1';
  app.server.listen(port,host,()=>console.log(`操行分系统已启动：http://${host}:${port}\n数据文件：${databasePath}\n${initialized?'现有数据已加载。':'请在浏览器首次页面填写.env中的初始化密钥及你的学号姓名。'}`));
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.server.close(()=>{app.database.close();process.exit(0);}));
}
