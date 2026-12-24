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

test('PA opt-in preserves existing rules and refuses stale revisions or modified blocks',async t=>{
  const a=await project(t);
  const agents=path.join(a.root,'AGENTS.md');
  const custom='\ufeff# 我的规则\r\n禁止写入正文。';
  await fs.writeFile(agents,custom);
  const call=(action,options={})=>writingOutline(a.root,{action,...options});
  const before=await call('rules');
  assert.equal(before.enabled,false);
  assert.deepEqual(await fs.readdir(a.root),['AGENTS.md']);
  const enabled=await call('setRules',{enable:true,revision:before.revision});
  assert.equal(enabled.enabled,true);
  const full=await fs.readFile(agents,'utf8');
  assert.ok(full.startsWith(custom));
  assert.match(full,/AI_OUTLINE_GUIDE/);
  assert.match(full,/AI_REVIEW_GUIDE/);
  await assert.rejects(call('setRules',{enable:false,revision:before.revision}));
  await call('setRules',{enable:false,revision:enabled.revision});
  assert.equal(await fs.readFile(agents,'utf8'),custom);
  await fs.writeFile(agents,full.replace('仅当作者','手动调整'));
  await assert.rejects(call('rules'),/手动/);
  assert.equal((await a.load()).revision,null);
});

test('external guide, refresh and hand-written guides remain isolated',async t=>{
  const a=await project(t);
  await writingOutline(a.root,{action:'guide'});
  const guide=path.join(a.root,'.paperthink','AI_OUTLINE_GUIDE.md');
  assert.match(await fs.readFile(guide,'utf8'),/outline\.md/);
  assert.match(await fs.readFile(guide,'utf8'),/核心主轴.*## 写作进度/);
  const poll=()=>writingOutline(a.root,{action:'poll',revision:null});
  assert.deepEqual(await poll(),{unchanged:true});
  await fs.writeFile(a.file,'# 外部');
  assert.equal((await poll()).text,'# 外部');
  await fs.writeFile(guide,'custom');
  await assert.rejects(writingOutline(a.root,{action:'guide'}),/自定义/);
  assert.equal(await fs.readFile(guide,'utf8'),'custom');
  assert.deepEqual(await fs.readdir(a.root),['.paperthink']);
});
