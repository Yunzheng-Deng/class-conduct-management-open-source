// Isolated in-memory preview. No Cloudflare account or real student data is used.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import worker from '../src/worker.js';
import {D1} from '../tests/d1.mjs';
const publicDir=path.resolve(fileURLToPath(new URL('../public/',import.meta.url))),DB=new D1();
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.ttf':'font/ttf','.txt':'text/plain; charset=utf-8'};
const env={DB,SETUP_KEY:'preview-only-key-not-for-production',ASSETS:{async fetch(request){const url=new URL(request.url);const file=path.resolve(publicDir,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));if(!file.startsWith(publicDir+path.sep))return new Response('Not found',{status:404});try{return new Response(await fs.readFile(file),{headers:{'Content-Type':types[path.extname(file)]||'application/octet-stream'}});}catch{return new Response('Not found',{status:404});}}}};
let cookie='';
async function call(route,data){const response=await worker.fetch(new Request('http://127.0.0.1:8787/api'+route,{method:'POST',headers:{origin:'http://127.0.0.1:8787','content-type':'application/json','x-conduct-request':'1',cookie},body:JSON.stringify(data)}),env);if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];const result=await response.json();if(!response.ok)throw Error(result.error);return result;}
const setup=await call('/setup',{setupKey:env.SETUP_KEY,studentNo:'1000101',name:'测试班长'});
await call('/login',{studentNo:setup.studentNo,password:setup.password});await call('/password',{oldPassword:setup.password,newPassword:'Preview10001!'});await call('/login',{studentNo:setup.studentNo,password:'Preview10001!'});
await call('/roster',{rows:Array.from({length:46},(_,i)=>({studentNo:'10001'+String(i+2).padStart(2,'0'),name:'测试学生'+String(i+2).padStart(2,'0')}))});
const sem=DB.sqlite.prepare("SELECT id FROM semesters WHERE status='current'").get(),members=DB.sqlite.prepare('SELECT id FROM semester_students LIMIT 5').all(),reason=DB.sqlite.prepare("SELECT id FROM reason_versions WHERE reason_code='duty_done'").get();
await call('/records',{semesterId:sem.id,memberIds:members.map(m=>m.id),reasonId:reason.id,date:'2026-11-11',source:'仅用于界面预览的模拟数据',submissionId:crypto.randomUUID()});
const server=http.createServer(async(req,res)=>{try{const chunks=[];for await(const c of req)chunks.push(c);const request=new Request('http://127.0.0.1:8787'+req.url,{method:req.method,headers:req.headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})});const response=await worker.fetch(request,env);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));}catch{res.writeHead(500);res.end('preview error');}});
server.listen(8787,'127.0.0.1',()=>console.log('Local: http://127.0.0.1:8787\n仅模拟数据。学号1000101，密码Preview10001!。关闭后数据消失。'));
