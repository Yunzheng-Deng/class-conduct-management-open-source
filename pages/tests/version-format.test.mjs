import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

function nextVersion(current){
  const match=/^(\d+)\.(\d)\.(\d)$/.exec(current);
  assert.ok(match,`版本号 ${current} 必须满足单数字段满10进1格式（如 1.8.0）`);
  let major=Number(match[1]),minor=Number(match[2]),patch=Number(match[3])+1;
  if(patch>=10){patch=0;minor+=1;}
  if(minor>=10){minor=0;major+=1;}
  return `${major}.${minor}.${patch}`;
}

test('版本号规则：每段仅保留一位数字且满 10 进 1，package.json 与 app.js 保持一致',()=>{
  const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  assert.match(pkg.version,/^\d+\.\d\.\d$/,`package.json 版本号 ${pkg.version} 必须为单数字段（满10进1）`);

  const appJs=fs.readFileSync(path.join(root,'public','app.js'),'utf8');
  const shown=[...appJs.matchAll(/V\d+\.\d+\.\d+/g)].map(m=>m[0]);
  assert.ok(shown.length>=3,'app.js 应包含登录页与工作区版本号展示');
  for(const tag of shown){
    assert.equal(tag,`V${pkg.version}`,`app.js 中发现不一致版本号 ${tag}，期望 V${pkg.version}`);
  }

  assert.equal(nextVersion('1.8.0'),'1.8.1');
  assert.equal(nextVersion('1.8.9'),'1.9.0');
  assert.equal(nextVersion('1.9.9'),'2.0.0');
});
