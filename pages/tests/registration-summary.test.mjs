import test from 'node:test';
import assert from 'node:assert/strict';
import {summaryRows} from '../public/student-picker.js';
const summary=fields=>Object.fromEntries(summaryRows(fields));

test('请假与迟到只显示当前考勤类型的字段',()=>{
  const fields={date:'军训期间',reason:'事假',timeText:'上午',lessonCount:'3',deductionPoints:'0.5'};
  assert.deepEqual(summary({...fields,kind:'leave'}),{日期:'军训期间',类型:'请假',时间:'上午',原因:'事假',每人扣分:'不扣分'});
  assert.deepEqual(summary({...fields,kind:'late'}),{日期:'军训期间',类型:'迟到',时间:'上午',每人扣分:'−0.5 分'});
});
test('旷课使用现有扣分规则，无效节数不展示计算结果',()=>{
  assert.equal(summary({kind:'absent',lessonCount:'3'}).每人扣分,'−6 分');
  assert.equal(summary({kind:'absent',lessonCount:'0.5'}).每人扣分,'待填写');
});
test('操行分摘要支持月份、正负号和半分步进',()=>{
  assert.deepEqual(summary({date:'9月',amount:'1.5',direction:'minus',reason:'值日'}),{日期:'9月',事由:'值日',每人分值:'−1.5 分'});
  assert.equal(summary({amount:'2',direction:'plus'}).每人分值,'+2.0 分');
  assert.equal(summary({amount:'0.3'}).每人分值,'待填写');
});
