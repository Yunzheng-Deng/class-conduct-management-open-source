import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,password} from './fixture.mjs';
import {onRequest} from '../functions/api/[[path]].js';

const origin='https://fixture.example';

function client(env){
  return async(path,{cookie,data,status=200}={})=>{
    const response=await onRequest({
      env,
      request:new Request(origin+path,{
        method:data!==undefined?'POST':'GET',
        headers:{
          ...(cookie?{Cookie:cookie}:{}),
          Origin:origin,
          'Content-Type':'application/json',
          'X-Conduct-Request':'1'
        },
        body:data!==undefined?JSON.stringify(data):undefined
      })
    });
    const value=await response.json();
    assert.equal(response.status,status,JSON.stringify(value));
    return {value,response};
  };
}

async function login(call,no){
  const r=await call('/api/login',{data:{studentNo:no,password}});
  return r.response.headers.get('set-cookie').split(';')[0];
}

test('记录恢复：班委可恢复已作废的操行分和考勤记录（含联动扣分同步），学生与导员拒绝',async t=>{
  const s=await fixture();
  t.after(()=>s.close());
  const call=client(s.env);
  const cadre=await login(call,'A002');
  const student=await login(call,'A003');
  const advisor=await login(call,'T-ADVISOR');

  // 1) 操行分：班委新增 -> 班委作废 -> 学生/导员恢复被拒 -> 班委恢复成功
  await call('/api/records',{
    cookie:cadre,
    data:{semesterId:'Acurrent',memberIds:['Acurrent-alpha'],date:'2026-10-12',reason:'值日加分',points:1.5,submissionId:'sub-restore-score-1'},
    status:201
  });
  const scoreRow=s.env.DB.sqlite.prepare("SELECT id,version FROM score_records WHERE submission_id='sub-restore-score-1'").get();
  await call('/api/records/'+scoreRow.id,{cookie:cadre,data:{action:'void',version:scoreRow.version}});
  const voidedScore=s.env.DB.sqlite.prepare('SELECT status,version FROM score_records WHERE id=?').get(scoreRow.id);
  assert.equal(voidedScore.status,'void');

  await call('/api/records/'+scoreRow.id,{cookie:student,data:{action:'restore',version:voidedScore.version},status:403});
  await call('/api/records/'+scoreRow.id,{cookie:advisor,data:{action:'restore',version:voidedScore.version},status:403});
  await call('/api/records/'+scoreRow.id,{cookie:cadre,data:{action:'restore',version:voidedScore.version}});
  const restoredScore=s.env.DB.sqlite.prepare('SELECT status FROM score_records WHERE id=?').get(scoreRow.id);
  assert.equal(restoredScore.status,'valid');

  // 2) 考勤：班委新增旷课(联动扣分) -> 作废(联动扣分同步作废) -> 班委恢复(联动扣分同步恢复)
  await call('/api/attendance',{
    cookie:cadre,
    data:{semesterId:'Acurrent',memberIds:['Acurrent-beta'],date:'2026-10-15',kind:'absent',periods:[3,4],lessonCount:2,reason:'旷课',submissionId:'sub-restore-att-1'},
    status:201
  });
  const attRow=s.env.DB.sqlite.prepare("SELECT id,version FROM attendance_records WHERE submission_id='sub-restore-att-1'").get();
  await call('/api/attendance/'+attRow.id,{cookie:cadre,data:{action:'void',version:attRow.version}});
  const voidedAtt=s.env.DB.sqlite.prepare('SELECT status,version FROM attendance_records WHERE id=?').get(attRow.id);
  assert.equal(voidedAtt.status,'void');
  assert.equal(s.env.DB.sqlite.prepare('SELECT status FROM score_records WHERE submission_id=?').get('attendance:'+attRow.id).status,'void');

  await call('/api/attendance/'+attRow.id,{cookie:cadre,data:{action:'restore',version:voidedAtt.version}});
  assert.equal(s.env.DB.sqlite.prepare('SELECT status FROM attendance_records WHERE id=?').get(attRow.id).status,'valid');
  assert.equal(s.env.DB.sqlite.prepare('SELECT status FROM score_records WHERE submission_id=?').get('attendance:'+attRow.id).status,'valid');
});

test('DeepSeek AI：班级独立接入、按人自定义额度、智能登记人工确认入库、数据分析与7天历史清理',async t=>{
  const s=await fixture();
  t.after(()=>s.close());

  const mockEnv={
    ...s.env,
    AI_FETCH:async(_url,init)=>{
      const req=JSON.parse(init.body);
      assert.equal(req.model,'deepseek-flash');
      assert.equal(req.thinking.type,'disabled');
      const isParse=req.response_format?.type==='json_object';
      const content=isParse
        ? JSON.stringify({
            items:[
              {type:'attendance',studentName:'测试乙',date:'2026-10-20',kind:'absent',periodText:'第一节大课',periods:[1],reason:'旷课'},
              {type:'score',studentName:'测试甲',studentNo:'A003',date:'2026-10-20',reason:'团日活动',points:2.0}
            ]
          })
        : '【班级分析报告】本学期整体操行分与考勤表现稳定。';
      return new Response(JSON.stringify({
        choices:[{message:{content}}],
        usage:{prompt_tokens:60,completion_tokens:80,total_tokens:140}
      }),{status:200,headers:{'Content-Type':'application/json'}});
    }
  };

  const call=client(mockEnv);
  const adminA=await login(call,'A001');
  const cadreA=await login(call,'A002');
  const studentA=await login(call,'A003');
  const adminB=await login(call,'B001');

  // 非班长无权配置或管理额度
  await call('/api/ai/config',{cookie:cadreA,status:403});
  await call('/api/ai/quotas',{cookie:studentA,status:403});

  // 一班班长独立接入 DeepSeek（密钥加密存储、仅返回掩码）
  const savedCfg=(await call('/api/ai/config',{
    cookie:adminA,
    data:{apiKey:'sk-test-deepseek-secret-9988',model:'deepseek-chat',enabled:true}
  })).value;
  assert.equal(savedCfg.configured,true);
  assert.equal(savedCfg.model,'deepseek-flash');
  s.env.DB.sqlite.prepare("UPDATE ai_config SET model='deepseek-reasoner' WHERE id='default'").run();
  assert.equal((await call('/api/ai/config',{cookie:adminA})).value.model,'deepseek-flash');
  assert.ok(!savedCfg.apiKeyMask.includes('secret'));
  const rawStored=s.env.DB.sqlite.prepare("SELECT api_key_enc FROM ai_config WHERE id='default'").get();
  assert.ok(rawStored.api_key_enc.startsWith('v1:'),'API Key 必须加密存储');
  assert.ok(!rawStored.api_key_enc.includes('sk-test-deepseek-secret-9988'));

  // 连通性测试
  const testRes=(await call('/api/ai/config/test',{cookie:adminA,data:{}})).value;
  assert.equal(testRes.ok,true);

  // 班级独立隔离：二班班长此时仍为未配置
  const cfgB=(await call('/api/ai/config',{cookie:adminB})).value;
  assert.equal(cfgB.configured,false);

  // 班长自由分配个人开关与额度（给班委 50000，给学生仅 100）
  await call('/api/ai/quotas',{cookie:adminA,data:{userId:'Acadre-user',enabled:true,tokenLimit:50000}});
  await call('/api/ai/quotas',{cookie:adminA,data:{userId:'Aalpha-user',enabled:true,tokenLimit:100}});
  // 批量关闭后再批量开启
  await call('/api/ai/quotas',{cookie:adminA,data:{userIds:['Acadre-user','Aalpha-user'],enabled:true}});

  const cadreMe=(await call('/api/ai/me',{cookie:cadreA})).value;
  assert.equal(cadreMe.canUse,true);
  assert.equal(cadreMe.canParse,true);
  assert.equal(cadreMe.tokenLimit,50000);

  // AI 智能登记：先解析预览，不自动入库
  const beforeScoreCnt=s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n;
  const beforeAttCnt=s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM attendance_records').get().n;
  const parsed=(await call('/api/ai/parse-entry',{
    cookie:cadreA,
    data:{semesterId:'Acurrent',text:'今天第一节大课测试乙旷课；测试甲(A003)团日活动加2分'}
  })).value;
  assert.equal(parsed.items.length,2);
  assert.deepEqual(parsed.items[0].periods,[1,2]);
  assert.equal(parsed.items[0].deductionTenths,40);
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n,beforeScoreCnt,'解析阶段不得自动入库');
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM attendance_records').get().n,beforeAttCnt,'解析阶段不得自动入库');

  // 人工确认后正式提交入库
  const committed=(await call('/api/ai/commit-entry',{
    cookie:cadreA,
    data:{semesterId:'Acurrent',items:parsed.items}
  })).value;
  assert.equal(committed.saved,2);
  assert.deepEqual(JSON.parse(s.env.DB.sqlite.prepare('SELECT periods FROM attendance_records ORDER BY rowid DESC LIMIT 1').get().periods),['第一节大课']);
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM attendance_records').get().n,beforeAttCnt+1);
  // 1 条直接操行分 + 1 条旷课联动扣分 = +2
  assert.equal(s.env.DB.sqlite.prepare('SELECT COUNT(*) n FROM score_records').get().n,beforeScoreCnt+2);

  // 普通学生无权 AI 智能登记
  await call('/api/ai/parse-entry',{cookie:studentA,data:{semesterId:'Acurrent',text:'测试'},status:403});
  await call('/api/ai/commit-entry',{cookie:studentA,data:{semesterId:'Acurrent',items:parsed.items},status:403});

  // AI 数据分析 + 额度扣减与超额拦截（学生初始 100 Token，一次消耗 140 后第二次应 403）
  const chat1=(await call('/api/ai/chat',{
    cookie:studentA,
    data:{semesterId:'Acurrent',reportType:'weekly',message:'生成我的本周总结'}
  })).value;
  assert.ok(chat1.reply.includes('班级分析报告'));
  assert.equal(chat1.remaining,0);
  await call('/api/ai/chat',{
    cookie:studentA,
    data:{semesterId:'Acurrent',reportType:'monthly',message:'再生成一次月报'},
    status:403
  });

  // 7 天对话历史保留与超期自动清理
  const convId=chat1.conversationId;
  const listNow=(await call('/api/ai/conversations',{cookie:studentA})).value;
  assert.equal(listNow.rows.length,1);
  assert.equal(listNow.rows[0].id,convId);

  const eightDaysAgo=new Date(Date.now()-8*24*3600*1000).toISOString();
  s.env.DB.sqlite.prepare('UPDATE ai_conversations SET updated_at=? WHERE id=?').run(eightDaysAgo,convId);
  const listAfterPrune=(await call('/api/ai/conversations',{cookie:studentA})).value;
  assert.equal(listAfterPrune.rows.length,0,'超过7天的对话必须自动清理');
});
