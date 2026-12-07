import fs from 'node:fs/promises';
import { createHash,randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const TABLES=['students','users','semesters','semester_students','reason_versions','score_records','audit_logs'];
const quote=value=>value===null?'NULL':typeof value==='number'&&Number.isFinite(value)?String(value):typeof value==='string'?"'"+value.replace(/'/g,"''")+"'":(()=>{throw Error('备份包含不支持的字段类型');})();
export async function recoverySql(data){
  if(data.format!=='class-10001-backup'||data.version!==1||!data.tables)throw Error('不支持的备份格式');
  const {sha256,...payload}=data;
  if(createHash('sha256').update(JSON.stringify(payload)).digest('hex')!==sha256)throw Error('完整性校验失败，备份可能已被修改');
  if(Object.keys(data.tables).sort().join(',')!==[...TABLES].sort().join(','))throw Error('备份缺少或多出数据表');
  const schema=await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8');
  const [base,triggers]=schema.split('-- TRIGGERS');
  const local=new DatabaseSync(':memory:');local.exec(base);
  const lines=[base];
  try{
    for(const table of TABLES){
      const columns=local.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name);
      if(!Array.isArray(data.tables[table]))throw Error('备份表格式无效：'+table);
      for(const row of data.tables[table]){
        if(Object.keys(row).sort().join(',')!==[...columns].sort().join(','))throw Error('备份字段不完整：'+table);
        const sql=`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(c=>quote(row[c])).join(',')});`;
        local.exec(sql);lines.push(sql);
      }
    }
    if(local.prepare('PRAGMA foreign_key_check').all().length)throw Error('备份数据关联校验失败');
    if(local.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='enabled'").get().n!==1)throw Error('备份必须包含唯一启用的管理员');
    if(local.prepare("SELECT COUNT(*) AS n FROM semesters WHERE status='current'").get().n!==1)throw Error('备份必须包含唯一当前学期');
    const bad=local.prepare(`SELECT r.id FROM score_records r JOIN reason_versions v ON v.id=r.reason_version_id
      JOIN semester_students m ON m.id=r.semester_student_id JOIN semesters s ON s.id=m.semester_id
      WHERE r.score_tenths!=v.score_tenths OR r.reason_code!=v.reason_code OR r.occurred_on<s.start_date OR r.occurred_on>s.end_date LIMIT 1`).get();
    if(bad)throw Error('备份记分记录与分值标准或学期不一致');
    local.exec(triggers);
    const admin=local.prepare("SELECT u.id,s.name FROM users u JOIN students s ON s.id=u.student_id WHERE u.role='admin'").get();
    const values=[randomUUID(),'system','recovery',null,null,'restore_backup',null,JSON.stringify({exportedAt:data.exportedAt,restoredAt:new Date().toISOString(),sessionsRevoked:true}),admin.id,admin.name,'从完整备份恢复到新建空数据库',new Date().toISOString(),randomUUID()];
    const recovery=`INSERT INTO audit_logs VALUES (${values.map(quote).join(',')});`;
    local.exec(recovery);lines.push('-- TRIGGERS\n'+triggers,recovery);
    return lines.join('\n');
  }finally{local.close();}
}
if(process.argv[1]&&new URL('file:///'+process.argv[1].replaceAll('\\','/')).pathname.endsWith('/restore.mjs')){
  const [input,output]=process.argv.slice(2);
  if(!input||!output){console.error('用法：npm run restore -- "完整备份.json" "恢复数据.sql"');process.exitCode=1;}
  else{try{const data=JSON.parse(await fs.readFile(input,'utf8'));const sql=await recoverySql(data);await fs.writeFile(output,sql,{flag:'wx'});console.log('备份校验通过，已生成恢复SQL。仅可导入新建的空D1数据库；请勿发给其他人。');}catch(e){console.error(e.message);process.exitCode=1;}}
}
