import test from 'node:test';
import assert from 'node:assert/strict';
import {nextScene} from '../public/campus-refresh.js';

test('首次可选全部八景，后续可选其余七景且不会连续重复',()=>{
  for(let last=-1;last<8;last++){
    const options=Array.from({length:8},(_,i)=>i).filter(i=>i!==last);
    const sampled=options.map((_,i)=>nextScene(last,()=>i/options.length));
    assert.deepEqual(sampled.sort(),options);
  }
});
