import fs from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
const file=new URL('../.env',import.meta.url);
const content=`HOST=127.0.0.1\nPORT=3000\nDATABASE_PATH=./data/class-10001.sqlite\nSETUP_KEY=${randomBytes(32).toString('hex')}\nPUBLIC_ORIGIN=\nNODE_ENV=development\n`;
try{await fs.writeFile(file,content,{flag:'wx',mode:0o600});console.log('已生成.env。初始化密钥保存在该文件的SETUP_KEY后面，请由管理员单独保管。\n现在执行npm start，然后打开http://localhost:3000。');}
catch(e){if(e.code==='EEXIST')console.log('.env已存在，保持原配置，不覆盖。');else throw e;}
