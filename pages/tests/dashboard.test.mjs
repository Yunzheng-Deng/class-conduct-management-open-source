import test from 'node:test';
import assert from 'node:assert/strict';
import {hero,attendanceChart,scoreMonths,details} from '../public/dashboard.js';

const ctx={esc:v=>String(v).replaceAll('<','&lt;'),points:n=>(n/10).toFixed(1),signed:n=>String(n/10)};

test('按月对账合并月份标签并按跨年时间倒序，保留自定义期间与零净变化',()=>{
  const term={start_date:'2026-09-01',end_date:'2027-01-31'};
  const rows=[['9月',15],['2026-09-12',-15],['军训期间',-5],['1月',20],['2027-01-05',10]]
    .map(([occurred_on,score_tenths])=>({occurred_on,score_tenths}));
  const groups=scoreMonths(rows,term);
  assert.deepEqual(groups.map(g=>[g.key,g.plus,g.minus,g.rows.length]),[
    ['2027-01',30,0,2],['2026-09',15,-15,2],['',0,-5,1]
  ]);
  assert.equal(groups.reduce((n,g)=>n+g.plus+g.minus,0),25);
  assert.deepEqual(scoreMonths([],term),[]);
});

test('attendance groups days and month labels without converting periods into days',()=>{
  const term={start_date:'2026-09-07',end_date:'2027-01-24'};
  const html=attendanceChart(['2026-09-10','9月','军训期间'].map(occurred_on=>({occurred_on})),{...ctx,term});
  assert.match(html,/9 月.*<strong>2<\/strong>/);
  assert.match(html,/军训期间/);
  assert.doesNotMatch(html,/NaN|undefined/);
});

test('dashboard does not expose audit text in the list or insert raw markup',()=>{
  const html=details([{reason_name:'<script>',score_tenths:15,name:'<img>',occurred_on:'9月',audit:'hidden-note'}],false,ctx,true);
  assert.doesNotMatch(html,/<script>|<img>|hidden-note/);
  assert.match(html,/&lt;img>/);
  assert.match(hero('本学期操行分','290','分',[]),/290/);
});

