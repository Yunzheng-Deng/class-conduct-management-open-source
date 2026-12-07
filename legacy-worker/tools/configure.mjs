import fs from 'node:fs/promises';
import readline from 'node:readline/promises';
const rl=readline.createInterface({input:process.stdin,output:process.stdout});
try{
  const value=(await rl.question('请输入class-10001数据库详情页的Database ID：')).trim();
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value))throw Error('Database ID应为带短横线的UUID，不是数据库名称');
  const path=new URL('../wrangler.jsonc',import.meta.url),config=JSON.parse(await fs.readFile(path,'utf8'));
  config.d1_databases[0].database_id=value;await fs.writeFile(path,JSON.stringify(config,null,2)+'\n');
  console.log('已配置class-10001数据库，无需购买其他服务。');
}finally{rl.close();}
