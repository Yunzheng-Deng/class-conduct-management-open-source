import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_OVERVIEW_SORT,nextOverviewSort,filterAndSortOverview} from '../public/overview-sort.js';

const sample=[
  {student_no:'2026001',name:'张三',leave_count:2,plus:20,minus:0,total:2920},
  {student_no:'2026002',name:'李四',leave_count:5,plus:10,minus:60,total:2850},
  {student_no:'2026003',name:'王五',leave_count:0,plus:0,minus:0,total:2900},
  {student_no:'2026004',name:'赵六',leave_count:5,plus:40,minus:80,total:2860}
];

test('班级汇总排序切换：数值列首次降序、再点升序，学号列默认升序',()=>{
  const s1=nextOverviewSort(DEFAULT_OVERVIEW_SORT,'total');
  assert.deepEqual(s1,{key:'total',dir:'desc'});
  assert.deepEqual(nextOverviewSort(s1,'total'),{key:'total',dir:'asc'});
  assert.deepEqual(nextOverviewSort(s1,'student_no'),{key:'student_no',dir:'asc'});
  assert.deepEqual(nextOverviewSort(DEFAULT_OVERVIEW_SORT,'student_no'),{key:'student_no',dir:'desc'});
});

test('班级汇总过滤与排序：支持低于基础分、关键词与同值按学号稳定排序',()=>{
  // 按最终得分降序
  const byTotalDesc=filterAndSortOverview(sample,{sort:{key:'total',dir:'desc'}});
  assert.deepEqual(byTotalDesc.map(r=>r.student_no),['2026001','2026003','2026004','2026002']);

  // 按请假次数降序（李四与赵六同为 5 次，按学号升序兜底）
  const byLeaveDesc=filterAndSortOverview(sample,{sort:{key:'leave_count',dir:'desc'}});
  assert.deepEqual(byLeaveDesc.map(r=>r.student_no),['2026002','2026004','2026001','2026003']);

  // 仅看低于基础分（<2900）并按最终得分升序（最低分在前）
  const below=filterAndSortOverview(sample,{belowBase:true,baseTenths:2900,sort:{key:'total',dir:'asc'}});
  assert.deepEqual(below.map(r=>r.student_no),['2026002','2026004']);

  // 低于基础分 + 搜索词叠加
  const belowSearch=filterAndSortOverview(sample,{search:'赵',belowBase:true,baseTenths:2900,sort:{key:'total',dir:'asc'}});
  assert.deepEqual(belowSearch.map(r=>r.student_no),['2026004']);
});
