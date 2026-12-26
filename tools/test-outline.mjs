import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { writingOutline } from '../lib/host/outline.js';

const originalHome=process.env.PAPERTHINK_HOME;
const historyHome=await fs.mkdtemp(path.join(os.tmpdir(),'pt-history-'));
process.env.PAPERTHINK_HOME=historyHome;
test.after(async()=>{
  if(originalHome===undefined)delete process.env.PAPERTHINK_HOME;
  else process.env.PAPERTHINK_HOME=originalHome;
  await fs.rm(historyHome,{recursive:true,force:true});
});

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

test('preview and restore preserve tasks, isolate projects and reject stale saves',async t=>{
  const a=await project(t),b=await project(t);
  const list=async root=>(await writingOutline(root,{action:'history'})).entries;
  const preview=(root,id)=>writingOutline(root,{action:'previewHistory',id});
  const text='# Original\n- [x] Done\n- [ ] Next <!-- paperthink:next -->';
  const first=await a.save(text);
  await fs.writeFile(a.file+'.bak','# Legacy');
  const [legacy]=await list(a.root);
  assert.equal((await preview(a.root,legacy.id)).text,'# Legacy');
  const second=await a.save('# Current',first.revision);
  const versions=await list(a.root);
  assert.equal(versions.length,2);
  assert.equal((await preview(a.root,versions[1].id)).text,'# Legacy');
  const {text:draft}=await preview(a.root,versions[0].id);
  assert.equal(draft,text);
  assert.equal((await a.load()).text,'# Current');
  await assert.rejects(preview(b.root,versions[0].id));
  await assert.rejects(preview(a.root,'../outline.md'));
  await fs.writeFile(a.file,'# External');
  await assert.rejects(a.save(draft,second.revision),/其他位置/);
  assert.equal((await a.load()).text,'# External');
  await a.save(draft,(await a.load()).revision);
  assert.equal((await a.load()).text,text);
  assert.equal((await preview(a.root,(await list(a.root))[0].id)).text,'# External');
  assert.equal((await list(b.root)).length,0);
});

test('history is bounded, ignores no-op saves and rejects corrupt versions',async t=>{
  const a=await project(t);
  let result=await a.save('# 0');
  for(let i=1;i<=34;i++)result=await a.save('# '+i,result.revision);
  await a.save('# 34',result.revision);
  const {entries}=await writingOutline(a.root,{action:'history'});
  assert.equal(entries.length,30);
  const preview=id=>writingOutline(a.root,{action:'previewHistory',id});
  assert.equal((await preview(entries.at(-1).id)).text,'# 4');
  const id=entries[0].id;
  assert.equal((await preview(id)).text,'# 33');
  const dir=path.join(historyHome,'outline-history');
  for(const key of await fs.readdir(dir)){
    const target=path.join(dir,key,id);
    if(await fs.stat(target).catch(()=>null))await fs.writeFile(target,'corrupt');
  }
  await assert.rejects(preview(id),/变更/);
  assert.equal((await a.load()).text,'# 34');
});

test('history storage failure leaves the single project backup and a visible warning',async t=>{
  const a=await project(t);
  const first=await a.save('# A');
  const blocked=path.join(a.root,'blocked');
  await fs.writeFile(blocked,'not a directory');
  process.env.PAPERTHINK_HOME=blocked;
  try{
    const result=await a.save('# B',first.revision);
    assert.equal(result.historyWarning,true);
    assert.equal((await a.load()).text,'# B');
    assert.equal(await fs.readFile(a.file+'.bak','utf8'),'# A');
  }finally{process.env.PAPERTHINK_HOME=historyHome;}
});
