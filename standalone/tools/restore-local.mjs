import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {recoverySql} from './restore.mjs';
const input=process.argv[2];
if(!input){console.error('用法：npm run restore -- "完整备份.json"');process.exitCode=1;}
else{
  const dataDir=fileURLToPath(new URL('../data/',import.meta.url));await fs.mkdir(dataDir,{recursive:true});
  const output=path.join(dataDir,'restored-'+Date.now()+'.sqlite');let db;
  try{
    const data=JSON.parse(await fs.readFile(input,'utf8')),sql=await recoverySql(data);
    await fs.writeFile(output,'',{flag:'wx',mode:0o600});db=new DatabaseSync(output);db.exec('PRAGMA foreign_keys=ON;');db.exec(sql);db.close();db=null;
    console.log('恢复成功，新数据库：'+output+'\n原数据库未改动。停止服务，在.env中把DATABASE_PATH改为新文件路径，再重新启动。恢复后所有账号需要重新登录。');
  }catch(e){console.error('恢复失败：'+e.message);process.exitCode=1;}
  finally{db?.close();}
}
