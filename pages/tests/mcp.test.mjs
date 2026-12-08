import {strict as assert} from 'node:assert';
import {spawn} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {onRequest} from '../functions/api/[[path]].js';
import {beijingTime} from '../src/mcp-core.js';
import {fixture,password,serve} from './fixture.mjs';

const origin='https://fixture.example';
const mcpPath='/api/agent/v1/mcp';
const day='2026-10-12';
const mcpScript=fileURLToPath(new URL('../tools/mcp.mjs',import.meta.url));

function client(env){
  return async (path,{method,cookie,token,data,rawBody,headers={},status=200}={})=>{
    const resolvedMethod=method||(data===undefined&&rawBody===undefined?'GET':'POST');
    const response=await onRequest({env,request:new Request(origin+path,{
      method:resolvedMethod,
      headers:{
        ...(cookie?{Cookie:cookie,Origin:origin,'X-Conduct-Request':'1'}:{}),
        ...(token?{Authorization:'Bearer '+token}:{}),
        ...(data!==undefined||rawBody!==undefined?{'Content-Type':'application/json'}:{}),
        ...headers
      },
      body:rawBody!==undefined?rawBody:(data===undefined?undefined:JSON.stringify(data))
    })});
    const text=await response.text();
    const value=text?JSON.parse(text):null;
    assert.equal(response.status,status,JSON.stringify({status:response.status,value}));
    return {value,response};
  };
}

async function login(call,studentNo){
  const {response}=await call('/api/login',{cookie:'logged_out=1',data:{studentNo,password}});
  return response.headers.get('set-cookie').split(';')[0];
}

async function issue(call,cookie,params=''){
  const {value}=await call('/api/agent-tokens'+params,{cookie,status:201,data:{action:'issue',label:'MCP验收',days:7}});
  return value;
}

function parseToolJson(rpcResponse){
  assert.equal(rpcResponse.jsonrpc,'2.0');
  assert(!rpcResponse.error,JSON.stringify(rpcResponse.error));
  assert(rpcResponse.result?.content?.[0]?.type==='text');
  return {
    isError:Boolean(rpcResponse.result.isError),
    data:JSON.parse(rpcResponse.result.content[0].text)
  };
}

function spawnStdioClient(env,{contentLength=false}={}){
  const child=spawn(process.execPath,[mcpScript],{env:{...process.env,...env},stdio:['pipe','pipe','pipe']});
  let buffer=Buffer.alloc(0);
  let stderr='';
  const pending=[];
  child.stderr.on('data',chunk=>{stderr+=chunk.toString('utf8');});
  child.stdout.on('data',chunk=>{
    buffer=Buffer.concat([buffer,chunk]);
    while(buffer.length>0){
      if(contentLength){
        const sep=buffer.indexOf('\r\n\r\n');
        if(sep===-1)return;
        const header=buffer.subarray(0,sep).toString('utf8');
        const match=/Content-Length:\s*(\d+)/i.exec(header);
        assert(match,`unexpected header: ${header}`);
        const length=Number(match[1]);
        if(buffer.length<sep+4+length)return;
        const text=buffer.subarray(sep+4,sep+4+length).toString('utf8');
        buffer=buffer.subarray(sep+4+length);
        const resolve=pending.shift();
        if(resolve)resolve(JSON.parse(text));
      }else{
        const nl=buffer.indexOf(0x0a);
        if(nl===-1)return;
        const line=buffer.subarray(0,nl).toString('utf8').trim();
        buffer=buffer.subarray(nl+1);
        if(!line)continue;
        const resolve=pending.shift();
        if(resolve)resolve(JSON.parse(line));
      }
    }
  });
  function writeRaw(text){
    if(contentLength){
      child.stdin.write(`Content-Length: ${Buffer.byteLength(text,'utf8')}\r\n\r\n${text}`);
    }else{
      child.stdin.write(text+'\n');
    }
  }
  return {
    sendRaw(text){
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error(`stdio timeout; stderr=${stderr}`)),15000);
        pending.push(msg=>{clearTimeout(timer);resolve(msg);});
        writeRaw(text);
      });
    },
    request(msg){
      return this.sendRaw(JSON.stringify(msg));
    },
    notify(msg){
      writeRaw(JSON.stringify(msg));
    },
    async close(){
      child.stdin.end();
      const code=await new Promise(resolve=>child.once('exit',resolve));
      return {code,stderr};
    }
  };
}

test('云端 Streamable HTTP MCP：鉴权、握手、工具发现、批量 JSON-RPC、查询与同名/缺人提示',async t=>{
  const state=await fixture({upgrade:true});t.after(()=>state.close());
  const call=client(state.env);
  const cadre=await login(call,'A002'),student=await login(call,'A003'),second=await login(call,'B002');
  const cadreTok=await issue(call,cadre),studentTok=await issue(call,student),secondTok=await issue(call,second);

  // Auth & HTTP method checks
  const unauth=await call(mcpPath,{data:{jsonrpc:'2.0',id:1,method:'ping'},status:401});
  assert.equal(unauth.response.headers.get('www-authenticate'),'Bearer');
  const getDenied=await call(mcpPath,{method:'GET',token:cadreTok.token,status:405});
  assert.equal(getDenied.response.headers.get('allow'),'POST');
  await call(mcpPath+'?class=10002',{token:cadreTok.token,data:{jsonrpc:'2.0',id:1,method:'ping'},status:403});
  const badJson=await call(mcpPath,{token:cadreTok.token,rawBody:'{bad',status:400});
  assert.equal(badJson.value.error.code,-32700);
  // Unknown or blank MCP-Protocol-Version header must be rejected with HTTP 400
  const badVer=await call(mcpPath,{
    token:cadreTok.token,
    headers:{'MCP-Protocol-Version':'2099-01-01'},
    data:{jsonrpc:'2.0',id:1,method:'ping'},
    status:400
  });
  assert(badVer.value.error.includes('2099-01-01'));
  await call(mcpPath,{
    token:cadreTok.token,
    headers:{'MCP-Protocol-Version':'   '},
    data:{jsonrpc:'2.0',id:1,method:'ping'},
    status:400
  });
  const okVer=await call(mcpPath,{
    token:cadreTok.token,
    headers:{'MCP-Protocol-Version':'2025-03-26'},
    data:{jsonrpc:'2.0',id:1,method:'ping'}
  });
  assert.equal(okVer.response.headers.get('mcp-protocol-version'),'2025-03-26');

  // Initialize + notification + tools/list
  const init=await call(mcpPath,{token:cadreTok.token,data:{
    jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'mobile-test',version:'1.0'}}
  }});
  assert.equal(init.response.headers.get('mcp-protocol-version'),'2025-06-18');
  assert.equal(init.value.result.protocolVersion,'2025-06-18');
  assert(init.value.result.instructions.includes('北京时间'));
  assert(init.value.result.instructions.includes('旷课一大节'));

  const notif=await call(mcpPath,{token:cadreTok.token,data:{jsonrpc:'2.0',method:'notifications/initialized'},status:202});
  assert.equal(notif.value,null);

  // JSON-RPC batch (ping + tools/list)
  const batch=await call(mcpPath,{token:cadreTok.token,data:[
    {jsonrpc:'2.0',id:2,method:'ping'},
    {jsonrpc:'2.0',id:3,method:'tools/list'}
  ]});
  assert.equal(batch.value.length,2);
  const tools=batch.value[1].result.tools;
  assert.deepEqual(tools.map(item=>item.name),[
    'get_context','list_semesters','list_students','query_scores','query_attendance','preview_write','commit_write'
  ]);
  assert.equal(tools.find(item=>item.name==='query_scores').annotations.readOnlyHint,true);
  assert.equal(tools.find(item=>item.name==='commit_write').annotations.destructiveHint,true);

  // Context with Beijing time + Semesters
  const ctx=parseToolJson((await call(mcpPath,{token:cadreTok.token,data:{
    jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'get_context',arguments:{}}
  }})).value);
  assert.equal(ctx.isError,false);
  assert.equal(ctx.data.classNumber,'10001');
  assert.equal(ctx.data.currentSemesterId,'Acurrent');
  assert.equal(ctx.data.beijingTime.timezone,'Asia/Shanghai');
  assert.match(ctx.data.beijingTime.date,/^\d{4}-\d{2}-\d{2}$/);
  // Beijing weekday accuracy across midnight UTC/CST boundary
  assert.equal(beijingTime(new Date('2026-12-08T00:00:01+08:00')).date,'2026-12-08');
  assert.equal(beijingTime(new Date('2026-12-08T00:00:01+08:00')).weekday,'星期二');
  assert.equal(beijingTime(new Date('2026-12-08T23:59:59+08:00')).weekday,'星期二');
  assert.equal(beijingTime(new Date('2026-12-06T12:00:00+08:00')).weekday,'星期日');
  assert.equal(beijingTime(new Date('2026-12-12T12:00:00+08:00')).weekday,'星期六');
  assert.equal(beijingTime(new Date('2026-10-12T08:00:00+08:00')).weekday,'星期一');

  const sems=parseToolJson((await call(mcpPath,{token:cadreTok.token,data:{
    jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'list_semesters',arguments:{}}
  }})).value);
  assert.deepEqual(sems.data.rows.map(r=>r.status),['current','archived']);

  // Homonym + missing student disambiguation for cadre vs student isolation
  const lookup=parseToolJson((await call(mcpPath,{token:cadreTok.token,data:{
    jsonrpc:'2.0',id:6,method:'tools/call',params:{name:'list_students',arguments:{students:['测试甲','查无此人']}}
  }})).value);
  assert.equal(lookup.isError,false);
  assert.equal(lookup.data.lookup.needsDisambiguation,true);
  assert.deepEqual(lookup.data.lookup.missing,['查无此人']);
  assert.equal(lookup.data.lookup.ambiguous.length,1);
  assert.deepEqual(lookup.data.lookup.ambiguous[0].matches.map(m=>m.student_no),['A003','A005']);

  const studentSelf=parseToolJson((await call(mcpPath,{token:studentTok.token,data:{
    jsonrpc:'2.0',id:7,method:'tools/call',params:{name:'list_students',arguments:{students:['测试甲']}}
  }})).value);
  assert.deepEqual(studentSelf.data.rows.map(r=>r.student_no),['A003']);
  assert.equal(studentSelf.data.lookup.needsDisambiguation,false);

  // Cross-class argument inside tool call blocked
  const cross=parseToolJson((await call(mcpPath,{token:secondTok.token,data:{
    jsonrpc:'2.0',id:8,method:'tools/call',params:{name:'list_students',arguments:{class:'10001'}}
  }})).value);
  assert.equal(cross.isError,true);
  assert.equal(cross.data.status,403);

  // Attendance undated historical totals vs date-filtered totals parity with Web API
  const allAtt=parseToolJson((await call(mcpPath,{token:cadreTok.token,data:{
    jsonrpc:'2.0',id:9,method:'tools/call',params:{name:'query_attendance',arguments:{}}
  }})).value);
  assert.deepEqual(allAtt.data,(await call('/api/attendance',{cookie:cadre})).value);
  const datedAtt=parseToolJson((await call(mcpPath,{token:cadreTok.token,data:{
    jsonrpc:'2.0',id:10,method:'tools/call',params:{name:'query_attendance',arguments:{date:day}}
  }})).value);
  assert.deepEqual(datedAtt.data.totals,[]);

  // Revocation immediately blocks Streamable HTTP MCP
  await call('/api/agent-tokens',{cookie:cadre,data:{action:'revoke',id:cadreTok.id}});
  await call(mcpPath,{token:cadreTok.token,data:{jsonrpc:'2.0',id:11,method:'ping'},status:401});
});

test('云端 Streamable HTTP MCP：自然语言扣分规则、预览取消、确认新增/更正/作废、幂等与审计留痕',async t=>{
  const state=await fixture();t.after(()=>state.close());
  const call=client(state.env);
  const admin=await login(call,'A001'),cadre=await login(call,'A002'),student=await login(call,'A003');
  const cadreTok=await issue(call,cadre),studentTok=await issue(call,student);

  const callMcp=(token,name,args)=>call(mcpPath,{token,data:{
    jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}
  }}).then(r=>parseToolJson(r.value));

  // Student read-only token cannot preview writes
  const studentWrite=await callMcp(studentTok.token,'preview_write',{
    semesterId:'Acurrent',
    operations:[{type:'attendance',action:'create',memberId:'Acurrent-alpha',date:day,kind:'late',periods:[3,4],deductionPoints:2}]
  });
  assert.equal(studentWrite.isError,true);
  assert.equal(studentWrite.data.status,403);

  // Scenario: 上午第 3、4 小节，测试甲迟到(扣2分)、测试乙旷了两小节/一大节(扣4分)，另测旷课一小节(扣2分)与手工加分
  const beforeSummary=(await call('/api/summary',{cookie:cadre})).value;
  const preview1=await callMcp(cadreTok.token,'preview_write',{
    semesterId:'Acurrent',
    operations:[
      {type:'attendance',action:'create',memberId:'Acurrent-alpha',date:day,kind:'late',periods:[3,4],deductionPoints:2},
      {type:'attendance',action:'create',memberId:'Acurrent-beta',date:day,kind:'absent',periods:[3,4],deductionPoints:4},
      {type:'attendance',action:'create',memberId:'Acurrent-same',date:day,kind:'absent',timeText:'上午第三小节',deductionPoints:2},
      {type:'score',action:'create',memberId:'Acurrent-beta',date:day,reason:'课堂加分',points:3,source:'验收'}
    ]
  });
  assert.equal(preview1.isError,false);
  assert.deepEqual(preview1.data.rows.map(r=>r.deltaTenths),[-20,-40,-20,30]);

  // Cancelling / confirmed:false leaves formal data untouched
  const rejectedCommit=await callMcp(cadreTok.token,'commit_write',{previewId:preview1.data.previewId,confirmed:false});
  assert.equal(rejectedCommit.isError,true);
  assert.equal(rejectedCommit.data.code,'CONFIRMATION_REQUIRED');
  assert.deepEqual((await call('/api/summary',{cookie:cadre})).value,beforeSummary);

  // Confirmed commit + idempotent replay
  const commit1=await callMcp(cadreTok.token,'commit_write',{previewId:preview1.data.previewId,confirmed:true});
  assert.equal(commit1.isError,false);
  assert.equal(commit1.data.saved,4);
  const commit2=await callMcp(cadreTok.token,'commit_write',{previewId:preview1.data.previewId,confirmed:true});
  assert.deepEqual(commit2.data,commit1.data);

  // Parity with Web UI & MCP query_scores
  const [lateRow,absentBigRow,,scoreRow]=commit1.data.rows;
  const mcpScores=await callMcp(cadreTok.token,'query_scores',{students:['A003','A004']});
  assert.equal(mcpScores.data.summary.find(s=>s.student_no==='A003').total,2880);
  assert.equal(mcpScores.data.summary.find(s=>s.student_no==='A004').total,2890);

  // Update attendance (absent 4 -> late 2) and manual score (3 -> 5), then void both
  const previewUpdate=await callMcp(cadreTok.token,'preview_write',{
    semesterId:'Acurrent',
    operations:[
      {type:'attendance',action:'update',id:absentBigRow.id,version:1,date:day,kind:'late',periods:[3,4],deductionPoints:2,explanation:'核实为迟到'},
      {type:'score',action:'update',id:scoreRow.id,version:1,date:day,reason:'课堂加分核实',points:5,explanation:'复核分值'}
    ]
  });
  assert.equal(previewUpdate.isError,false);
  assert.deepEqual(previewUpdate.data.rows.map(r=>r.deltaTenths),[20,20]);
  await callMcp(cadreTok.token,'commit_write',{previewId:previewUpdate.data.previewId,confirmed:true});

  const previewVoid=await callMcp(cadreTok.token,'preview_write',{
    semesterId:'Acurrent',
    operations:[
      {type:'attendance',action:'void',id:absentBigRow.id,version:2,explanation:'作废核验'},
      {type:'score',action:'void',id:scoreRow.id,version:2,explanation:'作废加分核验'}
    ]
  });
  assert.equal(previewVoid.isError,false);
  await callMcp(cadreTok.token,'commit_write',{previewId:previewVoid.data.previewId,confirmed:true});

  const finalScores=await callMcp(cadreTok.token,'query_scores',{students:['A004']});
  assert.equal(finalScores.data.summary[0].total,2900);
  const logs=(await call('/api/logs',{cookie:admin})).value.rows;
  assert(logs.some(log=>log.entity_type==='agent_batch'&&log.entity_id===preview1.data.previewId));
  assert(lateRow.scoreId);
});

test('本地 stdio MCP 子进程（换行 JSON 与 Content-Length 双帧格式）：工具发现、查询、预览、提交与异常边界',async t=>{
  const server=await serve();t.after(()=>server.close());
  const call=client(server.env),cookie=await login(call,'A002'),issued=await issue(call,cookie);

  // 1. Standard newline-delimited JSON framing
  const stdio=spawnStdioClient({CONDUCT_AGENT_URL:server.url,CONDUCT_AGENT_TOKEN:issued.token});
  const init=await stdio.request({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26'}});
  assert.equal(init.result.protocolVersion,'2025-03-26');
  assert.equal(init.result.serverInfo.name,'class-conduct-mcp');
  stdio.notify({jsonrpc:'2.0',method:'notifications/initialized'});
  assert.deepEqual((await stdio.request({jsonrpc:'2.0',id:2,method:'ping'})).result,{});

  const list=await stdio.request({jsonrpc:'2.0',id:3,method:'tools/list'});
  assert.equal(list.result.tools.length,7);

  const students=parseToolJson(await stdio.request({
    jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'list_students',arguments:{students:['A003','A004']}}
  }));
  assert.deepEqual(students.data.rows.map(r=>r.student_no),['A003','A004']);

  // Batch preview with invalid row reports row=2
  const invalidBatch=parseToolJson(await stdio.request({
    jsonrpc:'2.0',id:5,method:'tools/call',params:{
      name:'preview_write',
      arguments:{
        semesterId:'Acurrent',
        operations:[
          {type:'attendance',action:'create',memberId:'Acurrent-alpha',date:day,kind:'leave',timeText:'上午第一大节',reason:'生病'},
          {type:'attendance',action:'create',memberId:'Bcurrent-beta',date:day,kind:'late',timeText:'上午第一大节',deductionPoints:2}
        ]
      }
    }
  }));
  assert.equal(invalidBatch.isError,true);
  assert.equal(invalidBatch.data.row,2);

  // Valid batch preview -> confirm -> idempotent replay -> verify via web API
  const preview=parseToolJson(await stdio.request({
    jsonrpc:'2.0',id:6,method:'tools/call',params:{
      name:'preview_write',
      arguments:{
        semesterId:'Acurrent',
        operations:[
          {type:'attendance',action:'create',memberId:'Acurrent-alpha',date:day,kind:'leave',timeText:'上午第一大节',reason:'生病'},
          {type:'attendance',action:'create',memberId:'Acurrent-beta',date:day,kind:'late',periods:[3,4],deductionPoints:2}
        ]
      }
    }
  }));
  assert.equal(preview.isError,false);
  const c1=parseToolJson(await stdio.request({
    jsonrpc:'2.0',id:7,method:'tools/call',params:{name:'commit_write',arguments:{previewId:preview.data.previewId,confirmed:true}}
  }));
  const c2=parseToolJson(await stdio.request({
    jsonrpc:'2.0',id:8,method:'tools/call',params:{name:'commit_write',arguments:{previewId:preview.data.previewId,confirmed:true}}
  }));
  assert.deepEqual(c1.data,c2.data);
  assert.equal((await call('/api/attendance',{cookie})).value.count,2);

  // Protocol error handling: malformed JSON, unknown method, unknown tool
  assert.equal((await stdio.sendRaw('{invalid')).error.code,-32700);
  assert.equal((await stdio.request({jsonrpc:'2.0',id:9,method:'unknown/method'})).error.code,-32601);
  assert.equal((await stdio.request({jsonrpc:'2.0',id:10,method:'tools/call',params:{name:'no_such_tool',arguments:{}}})).error.code,-32602);
  assert.equal((await stdio.close()).code,0);

  // 2. Content-Length framing + missing credentials still allows initialize/tools/list
  const framed=spawnStdioClient({CONDUCT_AGENT_URL:'',CONDUCT_AGENT_TOKEN:''},{contentLength:true});
  const init2=await framed.request({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05'}});
  assert.equal(init2.result.protocolVersion,'2024-11-05');
  const missingEnv=parseToolJson(await framed.request({
    jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'get_context',arguments:{}}
  }));
  assert.equal(missingEnv.isError,true);
  assert(missingEnv.data.error.includes('CONDUCT_AGENT_URL'));
  assert.equal((await framed.close()).code,0);
});
