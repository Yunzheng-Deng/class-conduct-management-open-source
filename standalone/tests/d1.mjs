import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
export class D1 {
  constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec(fs.readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));}
  prepare(sql){const db=this.sqlite;let args=[];const result={bind(...v){args=v;return result;},async first(){return db.prepare(sql).get(...args)||null;},async all(){return {results:db.prepare(sql).all(...args),success:true,meta:{}};},async run(){const r=db.prepare(sql).run(...args);return {success:true,meta:{changes:Number(r.changes)},results:[]};},_execute(){const s=db.prepare(sql);if(s.columns().length)return {results:s.all(...args),success:true,meta:{}};const r=s.run(...args);return {results:[],success:true,meta:{changes:Number(r.changes)}};}};return result;}
  async batch(statements){this.sqlite.exec('BEGIN');try{const out=statements.map(s=>s._execute());this.sqlite.exec('COMMIT');return out;}catch(e){this.sqlite.exec('ROLLBACK');throw e;}}
  close(){this.sqlite.close();}
}
