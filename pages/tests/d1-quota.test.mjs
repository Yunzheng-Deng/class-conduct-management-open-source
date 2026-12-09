import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
for(const kind of ['read','write'])test('D1 '+kind+' daily quota has an explicit retryable response',async()=>{
 const message="D1_ERROR: Your account has exceeded D1's free tier daily row "+kind+" limit.";
 const original=console.error;const messages=[];console.error=(...args)=>messages.push(args);
 try{const response=await worker.fetch(new Request('https://example.com/api/status'),{DB:{prepare(){throw Error(message);}}});const body=await response.json();assert.equal(response.status,503);assert.equal(body.code,'D1_'+kind.toUpperCase()+'_LIMIT');assert(body.error.includes('08:00'));const retry=Number(response.headers.get('retry-after'));assert(retry>0&&retry<=86400);assert.equal(messages.length,1);assert(!JSON.stringify(messages).includes('Authorization'));}finally{console.error=original;}
});

import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
test('attendance revision lookup uses a covering index instead of scanning audit logs',async()=>{const db=new DatabaseSync(':memory:');try{db.exec(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));const plan=db.prepare("EXPLAIN QUERY PLAN SELECT r.id,EXISTS(SELECT 1 FROM audit_logs l WHERE l.entity_type='attendance' AND l.entity_id=r.id AND l.action='update') FROM attendance_records r").all().map(row=>row.detail);assert(plan.some(detail=>detail.includes('SEARCH l USING COVERING INDEX')));assert(!plan.some(detail=>detail==='SCAN l'));db.exec(await readFile(new URL('../audit-query-index.sql',import.meta.url),'utf8'));}finally{db.close();}});
