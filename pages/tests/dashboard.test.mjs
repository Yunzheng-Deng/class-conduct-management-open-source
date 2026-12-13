import test from 'node:test';
import assert from 'node:assert/strict';
import {hero,chart,details} from '../public/dashboard.js';

const ctx={esc:v=>String(v).replaceAll('<','&lt;'),points:n=>(n/10).toFixed(1),signed:n=>String(n/10)};

test('score trend starts from the semester base and keeps custom dates',()=>{
  const html=chart([{occurred_on:'2026-12-12',score_tenths:-60},{occurred_on:'9月',score_tenths:15}],true,2900,ctx);
  assert.match(html,/9月 · 291.5/);
  assert.match(html,/285.5 分/);
  assert.doesNotMatch(html,/NaN|undefined/);
});

test('attendance groups days and month labels without converting periods into days',()=>{
  const term={start_date:'2026-09-07',end_date:'2027-01-24'};
  const html=chart(['2026-09-10','9月','军训期间'].map(occurred_on=>({occurred_on})),false,2900,{...ctx,term});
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

