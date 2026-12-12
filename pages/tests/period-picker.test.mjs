import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePeriods,formatPeriods,togglePeriod} from '../public/period-picker.js';
test('课节按大课分组，支持单选、组合与取消',()=>{
  const selected=new Set();
  const pick=key=>{togglePeriod(selected,key);return formatPeriods(selected)};
  assert.equal(pick('3'),'第二节大课第一小节');
  assert.equal(pick('4'),'第二节大课');
  assert.equal(pick('3,4'),'');
  assert.equal(pick('6'),'第三节大课第二小节');
  assert.equal(pick('下午'),'下午');
  assert.equal(pick('晚自习'),'下午、晚自习');
  assert.equal(pick('全天'),'全天');
  assert.equal(pick('上午'),'上午');
  assert.equal(pick('1,2'),'第一节大课');
});
test('课节回显可逆，旧记录及自由文本不自动改写',()=>{
  for(const text of ['','全天','上午、晚自习','第一节大课、第二节大课第二小节、第四节大课第一小节、晚自习'])
    assert.equal(formatPeriods(parsePeriods(text)),text);
  for(const text of ['第1、2节','半天','第二节大课前半小时','上午、上午'])assert.equal(parsePeriods(text),null);
});
