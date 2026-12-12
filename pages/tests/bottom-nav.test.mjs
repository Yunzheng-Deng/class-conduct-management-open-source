import test from 'node:test';
import assert from 'node:assert/strict';
import {navigation} from '../public/bottom-nav.js';
import {nextOverviewSort,filterAndSortOverview} from '../public/overview-sort.js';

test('学生、班委、班长、导员的底栏和管理入口按身份区分',()=>{
  const student=navigation({role:'student'});
  assert.deepEqual(student.items,['mine','notice','feedback']);
  for(const view of ['attendance','entry','manage','overview','cadres'])assert.equal(student.active(view),null);
  const member=navigation({role:'cadre',officeName:'学习委员'});
  assert.equal(member.active('cadres'),null);
  assert.equal(member.active('developerFeedback'),'feedback');
  assert.equal(member.active('entry'),'register');
  const admin=navigation({role:'admin'});
  for(const view of ['users','cadres','semesters','logs','exports','feedback'])assert.equal(admin.active(view),'manage');
  const advisor=navigation({role:'advisor'});
  assert.equal(advisor.active('cadres'),'cadres');
  assert.equal(advisor.active('mine'),null);
  assert.equal(advisor.active('exports'),'manage');
});
test('副班长管理中心只有班委管理和反馈',()=>{
  const deputy=navigation({role:'cadre',officeName:'副班长'});
  assert.deepEqual(deputy.items,['mine','overview','register','notice','manage']);
  assert.deepEqual(deputy.groups.flatMap(g=>g[1]),['cadres','feedback']);
  assert.equal(deputy.active('developerFeedback'),'manage');
  for(const view of ['logs','users','exports','semesters'])assert.equal(deputy.active(view),null);
});
test('考勤汇总按小节数及迟到次数数值排序',()=>{
  for(const key of ['absent_count','late_count']){
    const sort=nextOverviewSort(null,key);
    assert.equal(sort.dir,'desc');
    assert.equal(filterAndSortOverview([{[key]:2},{[key]:12}],{sort})[0][key],12);
  }
});
