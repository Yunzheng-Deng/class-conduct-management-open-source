import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {SQLiteDatabase} from '../../standalone/sqlite.mjs';
import {onRequest} from '../functions/api/[[path]].js';
import {hashPassword} from '../src/worker.js';

export const password='Fictional-P1-2026';
const time='2026-01-01T00:00:00.000Z';
const passwordHash=hashPassword(password);
const schema=readFile(new URL('../schema.sql',import.meta.url),'utf8');
const migration=readFile(new URL('../agent-api-schema.sql',import.meta.url),'utf8');
const publicDir=fileURLToPath(new URL('../public',import.meta.url));
const contentTypes={'.svg':'image/svg+xml','.webp':'image/webp','.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json'};

async function classDb(prefix,upgrade){
  const db=new SQLiteDatabase(':memory:',false),sqlite=db.sqlite;
  const sql=await schema;
  sqlite.exec(upgrade?sql.slice(0,sql.indexOf('-- Personal API credentials')):sql);
  const students=[
    ['admin',prefix+'001','测试班长','admin',''],
    ['cadre',prefix+'002','测试班委','cadre','学习委员'],
    ['alpha',prefix+'003','测试甲','student',''],
    ['beta',prefix+'004','测试乙','student',''],
    ['same',prefix+'005','测试甲','student','']
  ];
  for(const [id,no,name,role,office] of students){
    sqlite.prepare('INSERT INTO students VALUES (?,?,?,1,?,?)').run(prefix+id,no,name,time,time);
    sqlite.prepare(`INSERT INTO users (id,student_id,role,password_hash,must_change_password,created_at,updated_at,office_name)
      VALUES (?,?,?,?,0,?,?,?)`).run(prefix+id+'-user',prefix+id,role,await passwordHash,time,time,office);
  }
  for(const [id,start,end] of [['past','2026-03-01','2026-07-31'],['current','2026-09-01','2027-01-31']]){
    sqlite.prepare('INSERT INTO semesters VALUES (?,?,?,?,2900,?,?,?,?,?,NULL)').run(prefix+id,id,start,end,'current','',prefix+'admin-user',time,time);
    for(const [student,no,name] of students){
      sqlite.prepare('INSERT INTO semester_students VALUES (?,?,?,?,?,?)').run(`${prefix}${id}-${student}`,prefix+id,prefix+student,no,name,time);
    }
    if(id==='past')sqlite.prepare("UPDATE semesters SET status='archived',archived_at=? WHERE id=?").run(time,prefix+id);
  }
  sqlite.prepare('INSERT INTO attendance_count_imports VALUES (?,?,?,?,?,?,?,?)').run(prefix+'past-import',prefix+'past-alpha','late',3,prefix+'past-hash','虚构历史汇总','测试导入',time);
  sqlite.prepare('INSERT INTO attendance_count_imports VALUES (?,?,?,?,?,?,?,?)').run(prefix+'current-import',prefix+'current-alpha','absent',2,prefix+'current-hash','虚构历史汇总','测试导入',time);
  if(upgrade){
    sqlite.exec(await migration);
    sqlite.exec(await migration);
  }
  return db;
}

export async function fixture({upgrade=false}={}){
  const [DB,DB_10002]=await Promise.all([classDb('A',upgrade),classDb('B',upgrade)]);
  DB.sqlite.prepare('INSERT INTO advisor_accounts (id,login_name,name,password_hash,created_at,updated_at) VALUES (?,?,?,?,?,?)')
    .run('advisor','T-ADVISOR','测试导员',await passwordHash,time,time);
  DB.sqlite.prepare("INSERT INTO advisor_classes VALUES ('advisor','10001'),('advisor','10002')").run();
  DB.sqlite.prepare("INSERT INTO advisor_class_grants VALUES ('10001','advisor','grant-v1',1,?)").run(time);
  DB_10002.sqlite.prepare("INSERT INTO advisor_class_grants VALUES ('10002','advisor','grant-v1',1,?)").run(time);
  const env={DB,DB_10002};
  return {env,close(){DB.close();DB_10002.close();}};
}

export async function serve(port=0){
  const state=await fixture();
  const server=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,`http://127.0.0.1:${server.address().port}`);
      if(url.pathname.startsWith('/api/')){
        const request=new Request(url,{method:req.method,headers:req.headers,
          ...(req.method==='POST'?{body:req,duplex:'half'}:{})});
        const response=await onRequest({request,env:state.env});
        res.writeHead(response.status,Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      const path=resolve(publicDir,'.'+(url.pathname==='/'?'/index.html':url.pathname));
      if(!path.startsWith(publicDir+sep)){res.writeHead(404).end();return;}
      const asset=await readFile(path);
      res.writeHead(200,{'content-type':contentTypes[extname(path)]||'application/octet-stream'});
      res.end(asset);
    }catch(error){
      if(!res.headersSent)res.writeHead(error.code==='ENOENT'?404:500);
      res.end();
    }
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve));
  return {...state,url:`http://127.0.0.1:${server.address().port}`,async close(){
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    state.close();
  }};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const server=await serve(Number(process.argv[2]||8788));
  console.log(server.url);
}
