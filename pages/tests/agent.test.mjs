import {strict as assert} from 'node:assert';
import {execFile} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {onRequest} from '../functions/api/[[path]].js';
import {digest} from '../src/worker.js';
import {fixture,password,serve} from './fixture.mjs';

const origin='https://fixture.example';
const agent='/api/agent/v1';
const day='2026-10-12';
const run=promisify(execFile);

function client(env){
  return async (path,{cookie,token,data,status=200}={})=>{
    const response=await onRequest({env,request:new Request(origin+path,{
      method:data===undefined?'GET':'POST',
      headers:{...(cookie?{Cookie:cookie,Origin:origin,'X-Conduct-Request':'1'}:{}),
        ...(token?{Authorization:'Bearer '+token}:{}),
        ...(data!==undefined?{'Content-Type':'application/json'}:{})},
      body:data===undefined?undefined:JSON.stringify(data)
    })});
    const value=await response.json();
    assert.equal(response.status,status,JSON.stringify(value));
    return {value,response};
  };
}
async function login(call,studentNo){
  const {response}=await call('/api/login',{cookie:'logged_out=1',data:{studentNo,password}});
  return response.headers.get('set-cookie').split(';')[0];
}
async function issue(call,cookie,scope='read',params=''){
  const {value}=await call('/api/agent-tokens'+params,{cookie,status:201,data:{action:'issue',label:'本地验收',scope,days:7}});
  return value;
}
test('主班级令牌可查询本班，学生只能查询本人',async t=>{
  const state=await fixture({upgrade:true});t.after(()=>state.close());
  const call=client(state.env);
  const cadre=await login(call,'A002'),student=await login(call,'A003');
  const first=await issue(call,cadre),own=await issue(call,student);
  assert(!JSON.stringify((await call('/api/agent-tokens',{cookie:cadre})).value).includes(first.token));
  const stored=state.env.DB.sqlite.prepare('SELECT token_hash FROM agent_tokens WHERE id=?').get(first.id);
  assert.equal(stored.token_hash,await digest(first.token));
  assert.equal((await call(agent+'/context?class=10001',{token:first.token})).value.classNumber,'10001');
  await call(agent+'/students',{cookie:cadre,status:401});
  await call(agent+'/students?class=10001&class=10002',{token:first.token,status:400});
  await call(agent+'/students?class=10002',{token:first.token,status:403});
  assert.deepEqual((await call(agent+'/students?student=B003',{token:first.token})).value.rows,[]);
  const everyone=(await call(agent+'/students',{token:first.token})).value.rows;
  assert.equal(everyone.length,5);
  const query=new URLSearchParams();
  query.append('student','测试甲');
  query.append('student','A004');
  const multiple=(await call(agent+'/students?'+query,{token:first.token})).value.rows;
  assert.deepEqual(multiple.map(r=>r.student_no),['A003','A004','A005']);
  assert.deepEqual((await call(agent+'/students?'+query,{token:own.token})).value.rows.map(r=>r.student_no),['A003']);
  assert.deepEqual((await call(agent+'/scores?student=A004',{token:own.token})).value.summary,[]);
  const ownScores=(await call(agent+'/scores',{token:own.token})).value;
  assert.deepEqual(ownScores.summary.map(r=>[r.student_no,r.total]),[['A003',2900]]);
  const all=(await call(agent+'/attendance',{token:first.token})).value;
  assert.deepEqual(all,(await call('/api/attendance',{cookie:cadre})).value);
  assert.deepEqual(all.totals,[{kind:'absent',records:2}]);
  assert.equal(all.count,0);
  const dated=(await call(agent+'/attendance?date='+day,{token:first.token})).value;
  assert.deepEqual(dated.totals,[]);
  const past=(await call(agent+'/attendance?semester=Apast',{token:first.token})).value;
  assert.deepEqual(past.totals,[{kind:'late',records:3}]);
  assert.deepEqual((await call(agent+'/semesters',{token:first.token})).value.rows.map(r=>r.status),['current','archived']);
  await call(agent+'/attendance?date=2026-02-30',{token:first.token,status:400});
  await call(agent+'/attendance?kind=all',{token:first.token,status:400});
  await call(agent+'/attendance?student=A003&from=2026-10-13&to='+day,{token:first.token,status:400});
});

test('第二班网页仍可用，第二班令牌管理和旧令牌均被拒绝',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env),second=await login(call,'B002'),advisor=await login(call,'T-ADVISOR');
  assert.equal((await call('/api/me',{cookie:second})).value.user.agentAvailable,false);
  assert.equal((await call('/api/me?class=10001',{cookie:advisor})).value.user.agentAvailable,true);
  assert.equal((await call('/api/me?class=10002',{cookie:advisor})).value.user.agentAvailable,false);
  assert.equal((await call('/api/summary?class=10002',{cookie:advisor})).value.rows.length,5);
  for(const [cookie,query] of [[second,''],[advisor,'?class=10002']]){
    await call('/api/agent-tokens'+query,{cookie,status:403});
    await call('/api/agent-tokens'+query,{cookie,status:403,data:{action:'issue',label:'第二班',scope:'read',days:1}});
  }
  const legacy='conduct_v1_10002_'+'a'.repeat(64),sqlite=state.env.DB_10002.sqlite;
  const account=sqlite.prepare('SELECT password_hash FROM users WHERE id=?').get('Bcadre-user');
  sqlite.prepare('INSERT INTO agent_tokens (id,class_number,account_type,account_id,token_hash,password_fingerprint,label,scope,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run('old-second','10002','class','Bcadre-user',await digest(legacy),await digest(account.password_hash),'旧令牌','read','2026-01-01','2099-01-01');
  await call(agent+'/context',{token:legacy,status:403});
  await call(agent+'/scores?class=10001',{token:legacy,status:403});
  const primary=await issue(call,advisor,'read','?class=10001');
  assert.equal((await call(agent+'/context',{token:primary.token})).value.classNumber,'10001');
});

test('旧读写令牌和直接写入均被拒绝，网页仍可保存考勤与操行分',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env),cookie=await login(call,'A002');
  const read=await issue(call,cookie),legacy=await issue(call,cookie);
  state.env.DB.sqlite.prepare("UPDATE agent_tokens SET scope='write' WHERE id=?").run(legacy.id);
  await call('/api/agent-tokens',{cookie,status:403,data:{action:'issue',label:'读写',scope:'write',days:1}});
  await call(agent+'/students',{token:legacy.token,status:401});
  for(const token of [read.token,legacy.token]){
    await call(agent+'/preview',{token,status:403,data:{}});
    await call(agent+'/commit',{token,status:403,data:{previewId:'old',confirmed:true}});
    await call(agent+'/attendance',{token,status:405,data:{}});
  }
  assert.equal((await call(agent+'/attendance',{token:read.token})).value.count,0);
  await call('/api/attendance',{cookie,status:201,data:{semesterId:'Acurrent',memberIds:['Acurrent-alpha'],date:day,kind:'late',timeText:'第一节',deductionPoints:2,submissionId:'web'}});
  await call('/api/records',{cookie,status:201,data:{semesterId:'Acurrent',memberIds:['Acurrent-beta'],date:day,reason:'网页登记',points:3,submissionId:'web-score'}});
  assert.equal((await call(agent+'/attendance',{token:read.token})).value.count,1);
  assert.equal((await call(agent+'/scores',{token:read.token})).value.count,2);
  await call('/api/agent-tokens',{cookie,data:{action:'revoke',id:read.id}});
  await call(agent+'/context',{token:read.token,status:401});
});

test('命令行可查询主班级且没有写入命令',async t=>{
  const server=await serve();t.after(()=>server.close());
  const call=client(server.env),cookie=await login(call,'A002');
  const {token}=await issue(call,cookie);
  const script=fileURLToPath(new URL('../tools/agent.mjs',import.meta.url));
  const cli=args=>run(process.execPath,[script,...args],{env:{...process.env,CONDUCT_AGENT_URL:server.url,CONDUCT_AGENT_TOKEN:token},timeout:15000});
  const data=JSON.parse((await cli(['students','--student','A003'])).stdout);
  assert.deepEqual(data.rows.map(row=>row.student_no),['A003']);
  await assert.rejects(cli(['students','--class','10002']),error=>error.code===1&&error.stderr.includes('403'));
  await assert.rejects(cli(['preview']),error=>error.code===1&&error.stderr.includes('未知命令'));
});
