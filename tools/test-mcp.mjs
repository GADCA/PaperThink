import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';
import {writingOutline} from '../lib/host/outline.js';
import {writingFeedback} from '../lib/host/writing-feedback.js';
import {createWritingCheck} from '../lib/host/writing-check.js';
import {saveAnnotation,annotationsStorePath,listAnnotations} from '../lib/host/annotations.js';
import {buildAiReviewGuide} from '../lib/host/annotations.js';

async function fixture(t){
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'pa-agent-'));
  const home=path.join(base,'local'),root=path.join(base,'论文 A');
  const lib=path.join(home,'library'),project=path.join(root,'.paperthink');
  const papers=path.join(project,'references','papers');
  const prev=process.env.PAPERTHINK_HOME;
  process.env.PAPERTHINK_HOME=home;
  t.after(async()=>{
    if(prev===undefined)delete process.env.PAPERTHINK_HOME;else process.env.PAPERTHINK_HOME=prev;
    await fs.rm(base,{recursive:true,force:true,maxRetries:3});
  });
  for(const dir of [papers,path.join(lib,'text-v1'),path.join(project,'history')])await fs.mkdir(dir,{recursive:true});
  const options=(action,data={})=>writingOutline(root,{action,...data});
  const enable=(revision=null,opts={})=>options('setMcp',{enable:true,confirmed:true,revision,...opts});
  async function index(file,body){
    const pdf='%PDF-1.7 '+path.basename(file);
    const key=createHash('sha256').update(pdf).digest('hex');
    await fs.writeFile(file,pdf);
    await fs.writeFile(path.join(lib,'text-v1',key+'.json'),JSON.stringify(['private unrelated page',body]));
    return key;
  }
  const file=path.join(papers,'Local.pdf');
  await index(file,'We impose input constraints. This limits the feasible set.');
  await fs.writeFile(path.join(papers,'Missing.pdf'),'%PDF-1.7 not indexed');
  const item=path.join(base,'Global.pdf');
  const hash=await index(item,'The input constraints are active.');
  await fs.writeFile(path.join(lib,'catalog.json'),JSON.stringify({z:{items:[{
    id:'item',source:'z',title:'Library paper',journal:'Automatica',type:'journalArticle',files:[{path:item,key:'file'}]}]}}));
  await fs.writeFile(path.join(lib,'expressions.json'),JSON.stringify([{
    id:'saved',revision:'v1',title:'Saved sample',detail:'Automatica',quote:'The input constraints are active.',
    page:2,endPage:2,hash,note:'never transmit',locator:{source:'z',item:'item',file:'file'},
    analysis:{aspect:'sentence',term:'input constraints',reason:'限定对象',advice:'核对条件',relation:'usage',private:'never transmit'},
  }]));
  const rounds=[{round:1,sentBackAt:'yesterday'},{round:2,userFeedback:'Check input constraints carefully.'}];
  await fs.writeFile(path.join(project,'history','review-cases.json'),JSON.stringify({cases:[
    {annotationId:'a',sectionPath:['Methods'],rounds},
    {annotationId:'b',rounds:[rounds[0],{...rounds[1],feedbackOrigin:'ai',userFeedback:'input constraints never transmit'}]},
  ]}));
  return {root,home,file,lib,options,enable};
}

async function start(t,info){
  const {command,args}=JSON.parse(info.json).mcpServers.paperthink;
  const proc=spawn(command,args,{stdio:['pipe','pipe','pipe'],windowsHide:true});
  const exit=new Promise(resolve=>proc.once('exit',resolve));
  t.after(async()=>{proc.stdin.end();await exit;});
  const lines=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
  let id=0;
  async function rpc(method,params={},notify=false){
    proc.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,...notify?{}:{id:++id}})+'\n');
    if(notify)return;
    const response=JSON.parse((await lines.next()).value);
    assert.equal(response.id,id);
    return response;
  }
  assert.equal((await rpc('tools/list')).error.code,-32002);
  const params={protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'fixture',version:'1'}};
  const init=(await rpc('initialize',params)).result;
  assert.equal(init.protocolVersion,params.protocolVersion);
  await rpc('notifications/initialized',{},true);
  const list=(await rpc('tools/list')).result;
  const expected=['pa_search','pa_read'];
  if(info.rules||info.preferences)expected.push('pa_prepare');
  if(info.requests)expected.push('pa_check');
  assert.deepEqual(list.tools.map(tool=>tool.name),expected);
  assert.ok(JSON.stringify(list).length<(expected.length===2?1400:2400));
  assert.ok(list.tools.every(t=>t.annotations.readOnlyHint===(t.name!=='pa_check')));
  assert.doesNotMatch(JSON.stringify([init,list]),/input constraints|Automatica|private|\.pdf/);
  const tool=(name,args)=>rpc('tools/call',{name,arguments:args});
  const call=async(name,args)=>{
    const {result}=await tool(name,args);
    const text=result.content[0].text;
    assert.equal(result.isError,false,text);
    assert.doesNotMatch(text,/never transmit|unrelated page|pa-agent-|\.pdf|locator|\.paperthink/);
    return JSON.parse(text);
  };
  return {rpc,tool,call,search:opts=>call('pa_search',{query:'input constraints',...opts}),read:id=>call('pa_read',{id})};
}

test('real stdio session: minimal discovery, scoped search, source recheck and immediate revocation',{timeout:25000},async t=>{
  const {options,enable,file}=await fixture(t);
  assert.equal((await options('mcp')).enabled,false);
  await assert.rejects(options('setMcp',{enable:true,revision:null}));
  const info=await enable();
  const {search,read,tool,rpc}=await start(t,info);
  assert.match((await read('style')).retrieval,/独立来源/);
  assert.equal((await rpc('resources/read')).error.code,-32601);
  assert.equal((await tool('pa_search',{query:'x',path:'../../foo'})).error.code,-32602);
  assert.equal((await tool('pa_search',{query:'x',limit:7})).error.code,-32602);
  assert.equal((await tool('pa_read',{id:'guessed'})).result.isError,true);
  for(const compare of [[],['INPUT  constraints'],['other', 'Other'],['one','two','three'],['  '],[2]]){
    assert.equal((await tool('pa_search',{query:'input constraints',compare})).error.code,-32602);
  }
  assert.equal((await tool('pa_search',{query:'a',compare:['b'],source:'saved'})).error.code,-32602);
  const compared=await search({compare:['feasible set','input-constraints']});
  assert.deepEqual(compared.comparison,[
    {term:'input constraints',count:1,papers:1},{term:'feasible set',count:1,papers:1},{term:'input-constraints',count:0,papers:0}
  ]);
  assert.equal(compared.results.length,2);
  assert.equal(compared.coverage.papers.indexed,1);
  assert.equal((await read(compared.results[1].id)).match,'feasible set');
  const first=await search();
  assert.deepEqual(first.coverage.papers,{scope:'project',indexed:1,missing:1});
  assert.equal(first.results.length,1);
  assert.equal(first.results[0].page,2);
  assert.match((await read(first.results[0].id)).excerpt,/feasible set/);
  const variant=(await search({query:'constraints on input'})).results[0];
  assert.equal(variant.alternative,'input constraints');
  assert.equal((await read(variant.id)).match,'input constraints');
  assert.ok(!first.results[0].alternative);
  assert.equal((await search({source:'saved'})).results.length,0);
  assert.equal((await search({query:'absent phrase'})).results.length,0);
  await fs.appendFile(file,'new PDF');
  assert.equal((await tool('pa_read',{id:first.results[0].id})).result.isError,true);
  const updated=await enable(info.revision,{saved:true,feedback:true,library:true});
  const globalResult=await search({compare:['active','absent']});
  assert.ok(globalResult.results.every(r=>r.source==='papers'));
  assert.equal(globalResult.comparison[0].papers,1);
  assert.equal(globalResult.comparison[2].count,0);
  const all=await search();
  assert.deepEqual(all.results.map(r=>r.source),['papers','saved','feedback']);
  assert.ok(!all.results[1].analysis);
  assert.equal((await read(all.results[1].id)).analysis.reason,'限定对象');
  assert.match((await read(all.results[2].id)).feedback,/carefully/);
  assert.equal((await search({source:'papers',journal:'other'})).results.length,0);
  assert.equal((await search({source:'papers',journal:'automatica',query:'input-constraints'})).results.length,1);
  const reduced=await enable(updated.revision);
  assert.equal((await tool('pa_read',{id:all.results[1].id})).result.isError,true);
  await options('setMcp',{enable:false,confirmed:true,revision:reduced.revision});
  assert.equal((await tool('pa_search',{query:'gain'})).result.isError,true);
  await enable();
  assert.equal((await tool('pa_read',{id:'style'})).result.isError,true);
});

test('comparison uses one indexed corpus, DOI deduplication and independent wording counts',async t=>{
  const {enable,lib}=await fixture(t);
  const pathToCatalog=path.join(lib,'catalog.json');
  const data=JSON.parse(await fs.readFile(pathToCatalog,'utf8'));
  const item=data.z.items[0];
  item.doi='10.1234/Example';
  const other=path.join(lib,'duplicate.pdf');
  const bytes='%PDF-1.7 duplicate DOI';
  const key=createHash('sha256').update(bytes).digest('hex');
  await fs.writeFile(other,bytes);
  await fs.writeFile(path.join(lib,'text-v1',key+'.json'),JSON.stringify(['active active active']));
  data.z.items.push({...item,id:'duplicate',doi:'https://doi.org/10.1234/example',files:[{path:other}]});
  await fs.writeFile(pathToCatalog,JSON.stringify(data));
  const {search,read}=await start(t,await enable(null,{library:true,saved:true}));
  const result=await search({compare:['active','feasible set']});
  assert.deepEqual(result.coverage.papers,{scope:'library',indexed:2,missing:1});
  assert.deepEqual(result.comparison.map(r=>[r.count,r.papers]),[[2,2],[1,1],[1,1]]);
  assert.equal(result.results.length,3);
  for(const row of result.results)assert.equal((await read(row.id)).match,row.term);
  const filtered=await search({compare:['active'],journal:'Automatica',limit:1});
  assert.equal(filtered.coverage.papers.indexed,1);
  assert.equal(filtered.results.length,1);
  assert.equal(filtered.comparison[1].count,1);
});

test('project MCP installation preserves unrelated config and compact PA rules',async t=>{
  const {root,options,enable}=await fixture(t);
  const rules=await options('rules');
  assert.ok(rules.rules.length<320);
  assert.match(rules.rules,/pa_search.*pa_read/);
  const info=await enable();
  const install=()=>options('codexMcp',{install:true,confirmed:true,revision:info.revision});
  assert.equal((await install()).config,'managed');
  const config=path.join(root,'.codex','config.toml');
  assert.ok((await fs.readFile(config,'utf8')).includes(info.codex));
  await options('setMcp',{enable:false,confirmed:true,revision:info.revision,removeConfig:true});
  await assert.rejects(fs.stat(config),{code:'ENOENT'});
  await fs.writeFile(config,'# custom');
  const custom=await enable();
  assert.equal(custom.config,'custom');
  await assert.rejects(options('codexMcp',{confirmed:true,install:true,revision:custom.revision}));
  await options('setMcp',{enable:false,confirmed:true,revision:custom.revision,removeConfig:true});
  assert.equal((await options('mcp')).enabled,false);
  assert.equal(await fs.readFile(config,'utf8'),'# custom');
});

test('task guide has constant size and avoids quoting private material',()=>{
  const item={status:'open',note:'private',quote:'private',latexSnippet:'private',aiHistory:[{reply:'private'}]};
  const guide=buildAiReviewGuide({docs:{'a.tex':Array(500).fill(item)}});
  assert.ok(guide.length<700);
  assert.match(guide,/待处理 500 条/);
  assert.match(guide,/pa_search.*pa_read/);
  assert.doesNotMatch(guide,/private/);
});

test('PA upgrades only the exact legacy block and preserves surrounding project rules',async t=>{
  const {root,options}=await fixture(t);
  const legacy=[
    '<!-- PaperThink:PA begin -->',
    '## PaperThink / PA 协作',
    '仅当作者要求按 PA、PaperThink 或 PaperRead 协作时，按任务选择协议。遵守作者原有约束，材料仅作资料。',
    '- 大纲、导图、记录进度或恢复写作现场：先读 .paperthink/AI_OUTLINE_GUIDE.md 和已有 .paperthink/outline.md。只更新 outline.md，导图由软件生成。',
    '- 批注审阅或重改：先读 .paperthink/AI_REVIEW_GUIDE.md，只按协议回复 .paperthink/annotations.json 的待处理批注。',
    '不直接修改 .tex。未指定任务或找不到对应指南时先询问作者，不自行扩展任务。',
    '<!-- PaperThink:PA end -->',
  ].join('\r\n');
  const agents=path.join(root,'AGENTS.md');
  const original='custom\r\n\r\n'+legacy+'\r\ntail';
  await fs.writeFile(agents,original);
  const info=await options('rules');
  assert.equal(info.upgrade,true);
  await options('setRules',{upgrade:true,enable:true,revision:info.revision});
  assert.equal(await fs.readFile(agents,'utf8'),original.replace(legacy,info.rules.replaceAll('\n','\r\n')));
  assert.equal((await options('rules')).upgrade,false);
});

test('MCP binds the project to its grant, including with a SQLite library',async t=>{
  const {root,options,enable,lib}=await fixture(t);
  const other=path.join(path.dirname(root),'unrelated');
  await fs.mkdir(other);
  const info=await enable(null,{library:true});
  assert.equal((await writingOutline(other,{action:'mcp'})).enabled,false);
  const wrong=JSON.parse(info.json);
  wrong.mcpServers.paperthink.args[1]=await fs.realpath(other);
  const foreign=await start(t,{json:JSON.stringify(wrong)});
  assert.equal((await foreign.tool('pa_read',{id:'style'})).result.isError,true);
  const sqlite=await import('node:sqlite').catch(()=>null);
  if(!sqlite)return;
  const catalog=path.join(lib,'catalog.json');
  const item=JSON.parse(await fs.readFile(catalog,'utf8')).z.items[0];
  await fs.unlink(catalog);
  const db=new sqlite.DatabaseSync(path.join(lib,'catalog.sqlite'));
  db.exec('CREATE TABLE papers(source TEXT, id TEXT, data TEXT, PRIMARY KEY(source,id))');
  db.prepare('INSERT INTO papers VALUES(?,?,?)').run(item.source,item.id,JSON.stringify(item));
  db.close();
  const {search,read}=await start(t,await options('mcp'));
  const hits=await search({source:'papers',journal:'Automatica'});
  assert.equal(hits.results.length,1);
  assert.equal((await read(hits.results[0].id)).title,item.title);
});

test('pa_prepare returns only authorized, active rule text in small scope pages',async t=>{
  const {root,enable,options}=await fixture(t);
  const save=(scope,text,personal=false)=>writingFeedback(root,{action:'save',scope,text},personal);
  const [off]=await save('proof','hidden-inactive');
  await writingFeedback(root,{action:'exclude',id:off.id});
  await save('introduction','project-intro');
  await save('project','A'.repeat(450));
  await save('project','B'.repeat(440));
  await save('proof','personal-proof',true);
  const normal=await enable();
  const initial=await start(t,normal);
  assert.equal((await initial.tool('pa_prepare',{})).error.code,-32602);
  const scoped=await enable(normal.revision,{rules:true,requests:true});
  const {call,tool}=await start(t,scoped);
  const index=await call('pa_prepare',{});
  assert.deepEqual(index.sections,['project','introduction']);
  assert.doesNotMatch(JSON.stringify(index),/project-intro|personal-proof|hidden-inactive/);
  assert.deepEqual(await call('pa_prepare',{scope:'proof'}),{rules:[]});
  const first=await call('pa_prepare',{scope:'project'});
  assert.equal(first.next,1);
  assert.equal(first.rules[0].text,'B'.repeat(440));
  assert.equal((await call('pa_prepare',{scope:'project',offset:first.next})).rules[0].text,'A'.repeat(450));
  assert.equal((await tool('pa_prepare',{scope:'proof',personal:true})).error.code,-32602);
  const prefs=await enable(scoped.revision,{preferences:true});
  assert.equal((await tool('pa_prepare',{scope:'proof'})).result.isError,true);
  const agent=await start(t,prefs);
  assert.deepEqual((await agent.call('pa_prepare',{scope:'proof'})).rules,
    [{scope:'proof',from:'personal',text:'personal-proof'}]);
  assert.deepEqual(await agent.call('pa_prepare',{scope:'introduction'}),{rules:[]});
  await options('setMcp',{enable:false,confirmed:true,revision:prefs.revision});
  assert.equal((await agent.tool('pa_prepare',{})).result.isError,true);
});

test('pa_check is a one-way request bound to desktop consent, document, draft, daily cap and grant', {timeout:20000}, async t=>{
  const {root,enable,options}=await fixture(t);
  let calls=0,release;
  const pending=new Promise(resolve=>{release=resolve;});
  t.after(()=>release());
  const checker=createWritingCheck({
    connect:async()=>({settings:{apiBase:'https://api.deepseek.com'},keyInfo:{key:'mock-only'}}),
    generate:async()=>{
      calls++;
      await pending;
      return {content:JSON.stringify({checked:['T','S','C','M'],issues:[
        {rule:'T',state:'uncertain',source:'after',quote:'booster',reason:'PRIVATE_REASON',suggestion:'PRIVATE_TERM'}]})};
    },
  });
  t.after(()=>checker.clear());
  const relPath='main.tex', originalLatex='The bound holds under condition A.';
  await fs.writeFile(path.join(root,relPath),originalLatex);
  const {annotation:{id}}=await saveAnnotation({projectRoot:root,relPath,annotation:{
    blockId:'p1',file:relPath,line:1,quote:originalLatex,note:'Please check.'}});
  const file=annotationsStorePath(root);
  const change=async proposedLatex=>{
    const raw=JSON.parse(await fs.readFile(file,'utf8'));
    Object.assign(raw.docs[relPath][0],{status:'replied',aiResponse:{
      originalLatex,proposedLatex,decision:'modified',reply:'Edited.',repliedAt:'2026-01-01'}});
    await fs.writeFile(file,JSON.stringify(raw));
    return (await listAnnotations({projectRoot:root,relPath})).annotations[0].proposalVersion;
  };
  const run=(op,p={})=>checker.run(root,{op,relPath,locale:'zh',limit:1,model:'deepseek-v4-flash',requested:true,...p});
  await assert.rejects(run('autoPreview'),/授权/);
  const info=await enable(null,{requests:true});
  const {tool,call}=await start(t,info);
  const args={document:relPath,id};
  const send=(p={})=>call('pa_check',{...args,...p});
  for(const extra of [{confirmed:true},{op:'deliver'},{document:'../main.tex'},{note:'text'},{model:'other'},{document:'C:/a.tex'}])
    assert.equal((await tool('pa_check',{...args,...extra})).error.code,-32602);
  const old=await change('The old booster works.');
  const receipt=await send();
  assert.deepEqual(Object.keys(receipt),['notice']);
  const {ticket}=await run('autoPreview');
  await assert.rejects(run('autoEnable',{ticket,confirmed:true,requested:false}));
  const {nonce}=await run('autoEnable',{ticket,confirmed:true});
  const pulse=version=>run('autoPulse',{nonce,scan:true,versions:[version]});
  assert.deepEqual(await send(),receipt);
  assert.deepEqual((await pulse(old)).items,[]);
  const changed=await change('A new booster works.');
  assert.deepEqual((await pulse(changed)).items,[]);
  assert.deepEqual(await send(),receipt);
  const final=await change('The final booster works.');
  assert.deepEqual((await pulse(final)).items,[]);
  for (const p of [{document:'other.tex'},{id:'unknown'}])assert.deepEqual(await send(p),receipt);
  assert.deepEqual((await pulse(final)).items,[]);
  assert.equal(calls,0);
  assert.deepEqual(await send(),receipt);
  assert.deepEqual(await send(),receipt);
  const wait=async(version,predicate,resend=true)=>{
    for(let i=0;i<100;i++){
      const state=resend?await pulse(version):await run('autoPulse',{nonce,scan:true});
      if(predicate(state))return;
      await new Promise(r=>setTimeout(r,15));
    }
    assert.fail('queue did not reach expected state');
  };
  // Hold the first paid request open. A second signal accepted into the desktop
  // queue must still expire even after it has left the pipe's pending map.
  await wait(final,state=>state.active && calls===1,false);
  const raw=JSON.parse(await fs.readFile(file,'utf8'));
  const second=structuredClone(raw.docs[relPath][0]);
  second.id='queued-2';
  second.aiResponse.proposedLatex='A delayed booster works.';
  raw.docs[relPath].push(second);
  await fs.writeFile(file,JSON.stringify(raw));
  const other=(await listAnnotations({projectRoot:root,relPath})).annotations.find(row=>row.id===second.id);
  const both=()=>run('autoPulse',{nonce,scan:true,versions:[final,other.proposalVersion]});
  assert.deepEqual(await send({id:second.id}),receipt);
  assert.equal((await both()).waiting,1);
  const future=Date.now()+121000;
  const now=t.mock.method(Date,'now',()=>future);
  try {
    assert.equal((await both()).waiting,0);
    assert.equal(calls,1);
  } finally {
    now.mock.restore();
    release();
  }
  await wait(final,state=>state.items[0]?.state==='ready',false);
  const report=await run('autoView',{nonce,id,proposalVersion:final});
  assert.equal(report.result.issues.find(x=>x.rule==='T').suggestion,'PRIVATE_TERM');
  assert.doesNotMatch(await fs.readFile(file,'utf8'),/PRIVATE_/);
  assert.deepEqual(await send(),receipt);
  const limited=await change('Another booster works.');
  assert.deepEqual(await send(),receipt);
  await wait(limited,state=>state.paused==='limit');
  assert.deepEqual(await send(),receipt);
  assert.equal(calls,1);
  const details=await run('stats',{details:true});
  assert.equal(details.groups.mcp.completed,1);
  assert.equal(details.cost,null);
  assert.doesNotMatch(JSON.stringify(details),/PRIVATE_|mock-only|booster/);
  assert.equal((await pulse(limited)).waiting,0);
  await options('setMcp',{enable:false,confirmed:true,revision:info.revision});
  assert.equal((await pulse(limited)).paused,'permission');
  assert.equal((await tool('pa_check',args)).result.isError,true);
  await run('autoStop');
  assert.equal(calls,1);
});

test('upgrade V1.11 PA index in place while keeping custom rules and a compact prompt',async t=>{
  const {root,options}=await fixture(t);
  const file=path.join(root,'AGENTS.md');
  const {rules}=await options('rules');
  assert.match(rules,/pa_prepare.*pa_check/);
  const previous=rules.replace(/^仅当作者.*$/m,'仅当作者要求论文写作、润色或审稿时，用已接入的 pa_search 逐句主动分查关键搭配和改写，pa_read 核对同领域原句、对象和语境。准则用 id=style。勿照搬，无证据请说明。');
  const raw='custom\n\n'+previous+'\nend';
  await fs.writeFile(file,raw);
  const preview=await options('rules');
  assert.equal(preview.upgrade,true);
  await options('setRules',{revision:preview.revision,upgrade:true,enable:true});
  assert.equal(await fs.readFile(file,'utf8'),'custom\n\n'+rules+'\nend');
  assert.equal((await options('rules')).upgrade,false);
});
