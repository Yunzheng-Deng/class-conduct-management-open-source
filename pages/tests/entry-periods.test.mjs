import {test} from 'node:test';
import assert from 'node:assert/strict';
import {entryTime,entryPeriods} from '../public/entry-periods.js';
import {parsePeriods} from '../public/period-picker.js';

test('大课和小课按每人原文独立换算，与手动选择器一致',()=>{
  assert.deepEqual(['第一节大课','第一节小课','第二节大课第二小节','第四大课第一节小课'].map(entryPeriods),[[1,2],[1],[4],[7]]);
  for(let i=1;i<=8;i++){
    const periods=entryPeriods('第'+i+'节小课');
    assert.deepEqual(periods,[i]);
    assert.deepEqual([...parsePeriods(entryTime(periods))],[String(i)]);
  }
  assert.deepEqual(entryPeriods(['第三节大课',6,'晚自习']),[5,6,'晚自习']);
  for(const invalid of [null,[],0,'第五节大课','第九节小课'])assert.deepEqual(entryPeriods(invalid),[]);
});
