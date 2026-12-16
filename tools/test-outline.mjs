import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { writingOutline } from '../lib/host/outline.js';

async function project(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'paperthink-plan-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  return {root,file:path.join(root,'.paperthink','outline.md'),
    load:()=>writingOutline(root,{action:'load'}),
    save:(text,revision=null)=>writingOutline(root,{action:'save',text,revision})};
}

test('outline works before TeX and preserves a previous revision',async t=>{
  const a=await project(t),b=await project(t);
  assert.deepEqual(await a.load(),{text:'',revision:null});
  assert.deepEqual(await fs.readdir(a.root),[]);
  const text='# 研究\n## Model $x(t)$\n- [ ] 推导';
  const first=await a.save(text);
  assert.equal((await a.load()).text,text);
  assert.equal((await b.load()).revision,null);
  await a.save('# New',first.revision);
  assert.equal(await fs.readFile(a.file+'.bak','utf8'),text);
});

test('concurrent saves, external edits and deletions require a fresh revision',async t=>{
  const a=await project(t);
  const both=await Promise.allSettled([a.save('one'),a.save('two')]);
  assert.deepEqual(both.map(x=>x.status),['fulfilled','rejected']);
  const old=await a.load();
  await fs.writeFile(a.file,'\ufeff# 外部\r\n');
  await assert.rejects(a.save('stale',old.revision),/重新加载/);
  const latest=await a.load();
  assert.equal(latest.text,'# 外部\n');
  await fs.unlink(a.file);
  await assert.rejects(a.save('stale',latest.revision),/重新加载/);
});

test('reject invalid and oversized outlines and leave TeX unchanged',async t=>{
  const a=await project(t);
  const tex=path.join(a.root,'main.tex');
  await fs.writeFile(tex,'original');
  await assert.rejects(a.save('汉'.repeat(400000)));
  await a.save('ok');
  await fs.writeFile(a.file,Buffer.from([255]));
  await assert.rejects(a.load());
  await assert.rejects(a.save('bad'));
  assert.equal(await fs.readFile(tex,'utf8'),'original');
});
