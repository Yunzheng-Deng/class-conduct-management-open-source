import test from 'node:test';
import assert from 'node:assert/strict';
import {navigation} from '../public/bottom-nav.js';
import {nextOverviewSort,filterAndSortOverview} from '../public/overview-sort.js';

test('学生、班委、班长、导员的底栏和管理入口按身份区分',()=>{
  const student=navigation({role:'student'});
  assert.deepEqual(student.items,['mine','notice','manage']);
  assert.deepEqual(student.groups.flatMap(g=>g[1]),['feedback','settings','termSwitch']);
  assert.equal(student.active('feedback'),'manage');
  assert.equal(student.active('settings'),'manage');
  assert.equal(student.active('termSwitch'),'manage');
  for(const view of ['attendance','entry','overview','cadres'])assert.equal(student.active(view),null);
  const member=navigation({role:'cadre',officeName:'学习委员'});
  assert.deepEqual(member.items,['mine','overview','register','notice','manage']);
  assert.deepEqual(member.groups.flatMap(g=>g[1]),['feedback','settings','termSwitch']);
  assert.equal(member.active('cadres'),null);
  assert.equal(member.active('developerFeedback'),'manage');
  assert.equal(member.active('settings'),'manage');
  assert.equal(member.active('termSwitch'),'manage');
  assert.equal(member.active('entry'),'register');
  const admin=navigation({role:'admin'});
  for(const view of ['users','cadres','permissions','semesters','logs','exports','feedback','settings','termSwitch','aiAdmin'])assert.equal(admin.active(view),'manage');
  assert.equal(admin.active('aiEntry'),'register');
  assert.equal(admin.active('aiChat'),'mine');
  const advisor=navigation({role:'advisor'});
  assert.equal(advisor.active('cadres'),'cadres');
  assert.equal(advisor.active('mine'),null);
  assert.equal(advisor.active('exports'),'manage');
  assert.equal(advisor.active('settings'),'manage');
  assert.equal(advisor.active('termSwitch'),'manage');
});
test('副班长管理中心只有班委管理、反馈、个人设置和切换学期',()=>{
  const deputy=navigation({role:'cadre',officeName:'副班长'});
  assert.deepEqual(deputy.items,['mine','overview','register','notice','manage']);
  assert.deepEqual(deputy.groups.flatMap(g=>g[1]),['cadres','feedback','settings','termSwitch']);
  assert.equal(deputy.active('developerFeedback'),'manage');
  assert.equal(deputy.active('settings'),'manage');
  assert.equal(deputy.active('termSwitch'),'manage');
  for(const view of ['logs','users','exports','semesters'])assert.equal(deputy.active(view),null);
});
test('考勤汇总按小节数及迟到次数数值排序',()=>{
  for(const key of ['absent_count','late_count']){
    const sort=nextOverviewSort(null,key);
    assert.equal(sort.dir,'desc');
    assert.equal(filterAndSortOverview([{[key]:2},{[key]:12}],{sort})[0][key],12);
  }
});
