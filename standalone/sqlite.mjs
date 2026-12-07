import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export class SQLiteDatabase {
  constructor(filename,initialize=true){
    if(filename!==':memory:')fs.mkdirSync(path.dirname(path.resolve(filename)),{recursive:true});
    this.sqlite=new DatabaseSync(filename);
    this.sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
    if(initialize&&!this.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get())
      this.sqlite.exec(fs.readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  }
  prepare(sql){
    const database=this.sqlite;
    function statement(args=[]){
      const execute=()=>{
        const s=database.prepare(sql);
        if(s.columns().length)return {results:s.all(...args),success:true,meta:{changes:0}};
        const result=s.run(...args);return {results:[],success:true,meta:{changes:Number(result.changes)}};
      };
      return {
        bind(...values){return statement(values);},
        async first(){return database.prepare(sql).get(...args)||null;},
        async all(){return {results:database.prepare(sql).all(...args),success:true,meta:{}};},
        async run(){return execute();},
        _execute:execute
      };
    }
    return statement();
  }
  async batch(statements){
    this.sqlite.exec('BEGIN IMMEDIATE');
    try{const results=statements.map(s=>s._execute());this.sqlite.exec('COMMIT');return results;}
    catch(error){this.sqlite.exec('ROLLBACK');throw error;}
  }
  close(){this.sqlite.close();}
}
