import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createPaperThinkHandler } from '../lib/host/rpc.js';
import { submitWritingReviews, pendingWritingAnnotations } from '../lib/host/annotations.js';
import path from 'node:path';
import { createWritingCheck } from '../lib/host/writing-check.js';
import { localFindings } from '../lib/host/writing-check-local.js';
import { checkGenre } from '../lib/host/writing-style.js';
import { listAnnotations, saveAnnotation, authorWritingFeedback, annotationsStorePath } from '../lib/host/annotations.js';
import { writingFeedback } from '../lib/host/writing-feedback.js';
import { __setFetchImpl, __resetForTests } from '../lib/host/chat.js';

const before = 'The tracking error converges under condition A.';
const after = 'A booster guarantees convergence.';
const reply = () => ({checked:['T','S','M'],issues:[
  {rule:'T',state:'uncertain',source:'after',quote:'booster',reason:'PRIVATE_REASON',suggestion:'PRIVATE_TERM'},
  {rule:'M',state:'issue',source:'before',quote:'condition A',reason:'PRIVATE_OMISSION',suggestion:'PRIVATE_SCOPE'},
]});
async function setup(t) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'pt-check-'));
  t.after(async()=>{__resetForTests(); await fs.rm(tmp,{recursive:true,force:true});});
  process.env.PAPERTHINK_HOME = path.join(tmp,'settings');
  process.env.DEEPSEEK_API_KEY = 'mock-only';
  process.env.PAPERREAD_DISABLE_STATS = '1';
  const root = path.join(tmp,'project');
  await fs.mkdir(root);
  const relPath='main.tex', project={projectRoot:root,relPath};
  await fs.writeFile(path.join(root,relPath),before);
  const doc = {blockId:'p1',sentenceId:'p1:0',file:relPath,line:1,sectionPath:['Introduction'],quote:before,note:'Author note'};
  const {annotation:{id}} = await saveAnnotation({...project,annotation:doc});
  const file=annotationsStorePath(root);
  const store=JSON.parse(await fs.readFile(file,'utf8'));
  Object.assign(store.docs[relPath][0],{status:'replied',aiResponse:{
    decision:'modified',originalLatex:before,proposedLatex:after,reply:'Changed',repliedAt:'2026-01-01'}});
  await fs.writeFile(file,JSON.stringify(store));
  const read=async()=> (await listAnnotations(project)).annotations[0];
  const {proposalVersion}=await read();
  assert.ok(proposalVersion);
  const auth={settings:{apiBase:'https://api.deepseek.com',chatModel:'deepseek-v4-pro'},keyInfo:{key:'mock-only'}};
  const connect=async()=>auth;
  const calls=[];
  const fixture={next:reply};
  __setFetchImpl(async(url,options)=>{
    const request=JSON.parse(options.body);
    calls.push(request);
    const data=await fixture.next();
    return data instanceof Response ? data : new Response(JSON.stringify({
      choices:[{finish_reason:'stop',message:{content:JSON.stringify(data)}}],
      usage:{prompt_tokens:1000,prompt_cache_hit_tokens:650,completion_tokens:70}
    }));
  });
  const checker=createWritingCheck({connect});
  const params={relPath,model:'deepseek-v4-flash',id,proposalVersion};
  const invoke=(op,opts={})=>checker.run(root,{...params,...opts,op});
  const run=async(opts={})=>{
    const {ticket}=await invoke('preview',opts);
    return invoke('run',{...opts,confirmed:true,ticket});
  };
  return {root,read,file,invoke,run,calls,fixture,auth,params,checker};
}

const glossaryText=[
  '| 中文概念 | 锁定标准英文术语 | 严禁使用 / 旧稿自造词 | 核验 |',
  '| --- | --- | --- | --- |',
  '| 控制 | **~preferred term~**（详见 ~other~） | ~booster~、~bloated~（允许 ~convergence~） | PRIVATE_GLOSSARY |',
].join('\n').replaceAll('~',String.fromCharCode(96));

test('offline checking, rule scope and local-only explicit delivery without a model',async t=>{
  const {root,params,file,read}=await setup(t);
  const offline=createWritingCheck({connect:()=>assert.fail('unexpected model access')});
  const request=(op,opts={})=>offline.run(root,{...params,model:'',op,...opts});
  const original=await fs.readFile(file,'utf8');
  const first=await request('local');
  assert.equal(first.meta.glossary,'absent');
  assert.deepEqual(first.issues,[]);
  await fs.writeFile(path.join(root,'GLOSSARY.md'),glossaryText);
  await writingFeedback(root,{action:'save',scope:'introduction',text:'禁止使用“guarantees”',audit:true});
  await writingFeedback(root,{action:'save',scope:'project',text:'Avoid using "convergence".'},true);
  await writingFeedback(root,{action:'save',scope:'project',text:'不要使用“booster”，除非已经定义。'});
  await writingFeedback(root,{action:'save',scope:'proof',text:'禁止使用“booster”'});
  const local=await request('local');
  assert.equal(local.meta.entries,2);
  assert.deepEqual(local.meta.coverage.map(x=>x.hits).sort(),[1,1,null]);
  assert.equal(local.issues.length,3);
  const term=local.issues.find(i=>i.title==='工程术语');
  assert.match(term.reason,/L3.*preferred term/);
  assert.doesNotMatch(term.reason,/other|PRIVATE/);
  assert.equal((await request('local')).id,local.id);
  const choice={report:local.id,local:true,selected:[{id:term.id,text:'请核对推荐写法。'}]};
  await assert.rejects(request('deliver',choice));
  await assert.rejects(request('deliver',{...choice,confirmed:true,selected:[{id:1,text:'unrecognized'}]}));
  assert.equal(await fs.readFile(file,'utf8'),original);
  await request('deliver',{...choice,confirmed:true});
  assert.match(JSON.stringify(await read()),/请核对推荐写法。/);
  assert.doesNotMatch(await fs.readFile(file,'utf8'),/preferred term|禁止使用|PRIVATE/);
});

test('local and AI reports share snapshot, no glossary on wire, changed glossary blocks stale approvals',async t=>{
  const {root,invoke,run,calls,file}=await setup(t);
  const filename=path.join(root,'GLOSSARY.md');
  await fs.writeFile(filename,glossaryText);
  const local=await invoke('local');
  const report=await run({localReport:local.id});
  assert.deepEqual(report.issues.map(r=>r.id),['L1',1,2]);
  assert.equal(calls.length,1);
  assert.doesNotMatch(JSON.stringify(calls),/preferred term|PRIVATE_GLOSSARY|GLOSSARY.md/);
  const original=await fs.readFile(file,'utf8');
  await fs.writeFile(filename,glossaryText.replace('booster','alternative'));
  await assert.rejects(invoke('preview',{localReport:local.id}),/过期/);
  for(const r of [local,report]) await assert.rejects(invoke('deliver',{report:r.id,local:r.local,confirmed:true,
    selected:[{id:'L1',text:'OLD'}]}),/过期/);
  assert.equal(await fs.readFile(file,'utf8'),original);
  assert.equal((await invoke('local')).issues.length,0);
  assert.equal(calls.length,1);
});

test('TeX-aware local comparison skips comments, code and math spacing, preserves repeated keys and command boundaries',()=>{
  const check=(before,after)=>localFindings({before,after},[{text:'禁止使用“very good”或“rare”'}],{entries:[]},'zh');
  const a='See $\\alpha x$ \\citep*[cf.][p. 4]{A, B} \\eqref{x}.';
  const b='See \\(\\alpha  x\\) \\cite{B,A} \\eqref{x}. % \\cite{C}\n\\verb|$z$ rare| \\begin{verbatim}very good\\end{verbatim} rarest';
  assert.deepEqual(check(a,b).issues,[]);
  const changed=check(a,'See $\\alphax$ \\cite{B,B} \\cref{x,y} Very~\\emph{good}.');
  assert.deepEqual(changed.issues.map(x=>x.title),['公式与变量','引用键','交叉引用与标签','工程禁用词']);
  assert.match(changed.issues[1].quote,/− A.*\+ B/);
  assert.equal(changed.issues[3].quote,'Very good');
  assert.equal(check(a,'broken $x').meta.incomplete,true);
  assert.equal(check(a,'\\cite{broken').meta.incomplete,true);
  assert.equal(check('\\begin{align*}a&=b\\end{align*}','\\[a&=c\\]').issues.length,1);
  assert.equal(check('a','\\cite{X} \\citet{X}').issues[0].quote,'+ X, X');
});

test('deepest section, explicit environment and unknown sections isolate applicable rules',()=>{
  for(const [section,before,want] of [
    [['Abstract'],'We present','abstract'],[['Introduction'],'This work','introduction'],
    [['Introduction','Theorem 1'],'Let x','theorem'],[['Theorem 1','Proof'],'By (1)','proof'],
    [['Introduction'],'\\begin{proof}By (1)','proof'],[['Other'],'We study','project'],
    [['Abstract'],'Assume the error is bounded','abstract'],[['Other'],'Proof. Let x','proof'],
  ]) assert.equal(checkGenre(section,before),want);
});

test('usage instructions mentioning approved abbreviations are not bans',async t=>{
  const {root,invoke}=await setup(t);
  const src=glossaryText+'\n| 甲 | ~proper term~ | 首次出现后统一简称 ~PPC~ | ok |\n'+
    '| 乙 | ~preferred~ | 将 $x$ 误写为 ~Rank~ | ok |';
  await fs.writeFile(path.join(root,'GLOSSARY.md'),src.replaceAll('~',String.fromCharCode(96)));
  const report=await invoke('local',{draft:'PPC and Rank.'});
  assert.equal(report.meta.glossary,'partial');
  assert.equal(report.issues.length,0);
});

test('unsupported, invalid or oversized glossary never counts as checked',async t=>{
  const {root,invoke}=await setup(t);
  const file=path.join(root,'GLOSSARY.md');
  for(const [src,status] of [
    ['| Preferred | Evidence |\n| --- | --- |\n| booster | do not use |','unsupported'],
    [Buffer.from([0xff,0x80]),'unreadable'],['a'.repeat(512*1024+1),'unreadable'],
    [glossaryText+'\n| 乙 | entry | $x$ | none |','partial'],
  ]) {
    await fs.writeFile(file,src);
    assert.equal((await invoke('local')).meta.glossary,status);
  }
});


test('manual consent, stable actual wire prefix, coalescing and separate local/remote usage',async t=>{
  const {invoke,run,calls}=await setup(t);
  await assert.rejects(invoke('preview',{model:''}));
  const {ticket}=await invoke('preview');
  await assert.rejects(invoke('run',{ticket}));
  assert.equal(calls.length,0);
  const [a,b]=await Promise.all([run(),run()]);
  assert.equal(a.id,b.id);
  assert.equal(calls.length,1);
  assert.equal(a.usage.hit,650);
  assert.equal((await run()).reused,true);
  await run({draft:after+' Test.'});
  await run({draft:after+'  Test.'});
  assert.equal(calls.length,3);
  assert.equal(new Set(calls.map(x=>x.messages[0].content)).size,1);
  assert.equal(new Set(calls.map(x=>x.messages[1].content)).size,3);
  assert.ok(calls.every(x=>x.model==='deepseek-v4-flash' && x.messages.length===2));
  assert.deepEqual(await invoke('stats'),{requests:3,reused:1,joined:1,measured:3,input:3000,hit:1950});
  assert.notEqual((await run({fresh:true})).id,a.id);
});

test('no shared findings until explicit approval, exact selected comment once, no preference learning',async t=>{
  const {root,read,file,invoke,run,calls}=await setup(t);
  const previous=await fs.readFile(file,'utf8');
  const {id}=await run();
  const choice={report:id,selected:[{id:2,text:'Restore condition A.'}]};
  await assert.rejects(invoke('deliver',choice));
  await assert.rejects(invoke('deliver',{...choice,confirmed:true,selected:[{id:99,text:'bad'}]}));
  assert.equal(await fs.readFile(file,'utf8'),previous);
  const deliver=()=>invoke('deliver',{...choice,confirmed:true});
  const attempts=await Promise.allSettled([deliver(),deliver()]);
  assert.ok(attempts.some(r=>r.status==='fulfilled'),JSON.stringify(attempts));
  const result=await read();
  assert.equal(result.status,'open');
  assert.equal(result.note,'Author note\n\n【作者确认转交】\nRestore condition A.');
  assert.equal(result.revisionRound,2);
  assert.equal(result.aiHistory.length,1);
  assert.equal(result.aiHistory[0].proposedLatex,after);
  assert.equal(calls.length,1);
  assert.deepEqual(await authorWritingFeedback(root),[]);
  assert.equal(await fs.readFile(path.join(root,'main.tex'),'utf8'),before);
  for(const f of await fs.readdir(root,{recursive:true})) {
    const name=path.join(root,f);
    if ((await fs.stat(name)).isFile()) assert.doesNotMatch(await fs.readFile(name,'utf8'),/PRIVATE_/);
  }
  assert.equal((await deliver()).duplicate,true);
});

test('ignored rules, mandatory coverage, credential switch and stale snapshots',async t=>{
  const {root,read,run,invoke,fixture,auth,calls}=await setup(t);
  await writingFeedback(root,{action:'save',scope:'proof',text:'HIDDEN_PROOF'});
  await writingFeedback(root,{action:'save',scope:'project',text:'REQUIRED_STYLE',audit:true},true);
  await assert.rejects(run(),/检查未完成/);
  assert.doesNotMatch(JSON.stringify(calls),/HIDDEN_PROOF/);
  assert.match(JSON.stringify(calls),/REQUIRED_STYLE/);
  fixture.next=()=>({...reply(),checked:['T','S','M','R1']});
  const first=await run();
  const choice={confirmed:true,report:first.id,selected:[{id:1,text:'Approved'}]};
  auth.keyInfo.key='different';
  await assert.rejects(invoke('deliver',choice));
  const second=await run();
  assert.notEqual(second.id,first.id);
  await writingFeedback(root,{action:'save',scope:'introduction',text:'another rule'});
  await assert.rejects(invoke('deliver',{...choice,report:second.id}));
  assert.equal((await read()).status,'replied');
});

test('no silent retry or invalid cache on errors, quote mismatch, edited draft and cleared session',async t=>{
  const {run,invoke,calls,fixture,checker,root}=await setup(t);
  fixture.next=()=>new Response('unsupported response_format',{status:400});
  await assert.rejects(run(),/检查未完成/);
  assert.equal(calls.length,1);
  fixture.next=()=>{const r=reply();r.issues[0].quote='fictitious';return r;};
  await assert.rejects(run(),/检查未完成/);
  fixture.next=reply;
  const draft=after+' New.';
  const report=await run({draft});
  await assert.rejects(invoke('deliver',{report:report.id,draft,confirmed:true,selected:[{id:1,text:'A'}]}));
  fixture.next=()=>{checker.clear(root);return reply();};
  await assert.rejects(run(),/过期/);
  fixture.next=()=>({checked:reply().checked,issues:[]});
  assert.deepEqual((await run()).issues,[]);
  assert.equal(calls.length,5);
});

test('a view-only ticket cannot spend after an expired result and an in-flight edit invalidates findings',async t=>{
  const {run,invoke,fixture,file,calls}=await setup(t);
  await run();
  const now=Date.now;
  try {
    Date.now=()=>now()+20*60*1000;
    const {ticket,cached}=await invoke('preview');
    assert.equal(cached,true);
    Date.now=()=>now()+31*60*1000;
    await assert.rejects(invoke('run',{ticket,confirmed:true}),/过期/);
    assert.equal(calls.length,1);
  } finally { Date.now=now; }
  fixture.next=async()=>{
    const data=JSON.parse(await fs.readFile(file,'utf8'));
    data.docs['main.tex'][0].aiResponse.proposedLatex='A different revision.';
    await fs.writeFile(file,JSON.stringify(data));
    return reply();
  };
  await assert.rejects(run(),/变更/);
});

test('built-in reply after external draft receives only approved feedback and requires new approval',async t=>{
  const {root,run,invoke,read,params}=await setup(t);
  const report=await run();
  assert.deepEqual(await pendingWritingAnnotations(root,params.relPath),[]);
  const approved={report:report.id,confirmed:true,selected:[{id:1,text:'Use existing terminology.'}]};
  await invoke('deliver',approved);
  const pending=await pendingWritingAnnotations(root,params.relPath);
  assert.equal(pending.length,1);
  assert.doesNotMatch(JSON.stringify(pending),/PRIVATE_/);
  const hashes=new Map([[params.relPath,createHash('sha256').update(before).digest('hex')]]);
  const submitted=await submitWritingReviews(root,params.relPath,pending,hashes,[
    {id:params.id,decision:'modified',reply:'Revised again.',originalLatex:before,proposedLatex:after+' Again.'}
  ]);
  assert.equal(submitted.submitted.length,1);
  const {proposalVersion}=await read();
  const next=await run({proposalVersion});
  assert.notEqual(next.id,report.id);
  await assert.rejects(invoke('deliver',{proposalVersion,report:next.id,selected:approved.selected}));
  assert.equal((await read()).status,'replied');
});

test('desktop RPC requires the desktop token and an opened project, without implicit model calls',async t=>{
  const {root,params,calls}=await setup(t);
  const handler=createPaperThinkHandler();
  const server=createServer(handler);
  t.after(async()=>{server.closeAllConnections();server.close();await handler.close();});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  let token='';
  const rpc=async(method,args)=> (await fetch('http://127.0.0.1:'+server.address().port+'/paperread/rpc',{
    method:'POST',headers:{'Content-Type':'application/json','x-paperread-token':token},
    body:JSON.stringify({method,params:args}),signal:AbortSignal.timeout(5000)
  })).json();
  const check=opts=>rpc('writingCheck',{...params,projectRoot:root,...opts});
  assert.equal((await check({op:'preview'})).error.code,'TOKEN_MISSING');
  token=(await rpc('ping',{})).data.token;
  assert.equal((await check({op:'preview'})).error.code,'WRITING_PROJECT');
  const projectRoot=(await rpc('openProject',{path:root})).data.root;
  const preview=await check({op:'preview',projectRoot});
  assert.ok(preview.data?.ticket,JSON.stringify(preview.error));
  assert.equal(calls.length,0);
  const result=await check({op:'run',projectRoot,ticket:preview.data.ticket,confirmed:true});
  assert.equal(result.data?.issues.length,2,JSON.stringify(result.error));
  assert.equal(calls.length,1);
});

async function autoFixture(t) {
  const base=await setup(t);
  const {file,invoke,root,params}=base;
  const config={locale:'zh',limit:20};
  const start=async(options={})=>{
    const settings={...config,...options};
    const info=await invoke('autoPreview',settings);
    return invoke('autoEnable',{...settings,ticket:info.ticket,confirmed:true});
  };
  const change=async fn=>{
    const store=JSON.parse(await fs.readFile(file,'utf8'));
    fn(store.docs['main.tex']);
    await fs.writeFile(file,JSON.stringify(store));
    return (await listAnnotations({projectRoot:root,relPath:params.relPath})).annotations;
  };
  const pulse=(nonce,rows)=>invoke('autoPulse',{nonce,scan:!!rows,versions:rows?.map(r=>r.proposalVersion)});
  const settle=async nonce=>{
    for(let i=0;i<150;i++) {
      await new Promise(resolve=>setTimeout(resolve,10));
      const state=await pulse(nonce);
      if(!state.active && (!state.waiting || state.paused))return state;
    }
    assert.fail('automatic queue timed out');
  };
  return {...base,start,change,pulse,settle,config};
}

test('session authorization, baseline, repeated notifications, private view and explicit handoff',async t=>{
  const {start,invoke,pulse,change,config,read,calls,settle,file,root,params}=await autoFixture(t);
  assert.equal((await pulse('none',[await read()])).enabled,false);
  const {ticket}=await invoke('autoPreview',config);
  await assert.rejects(invoke('autoEnable',{...config,ticket}));
  await assert.rejects(invoke('autoEnable',{...config,ticket,model:'other',confirmed:true}));
  const {nonce}=await start();
  assert.equal((await pulse(nonce,[await read()])).active,false);
  const stamp=await change(([r])=>{r.aiResponse.repliedAt='updated';});
  await pulse(nonce,stamp);
  assert.equal(calls.length,0);
  const rows=await change(([r])=>{r.aiResponse.proposedLatex+=' New wording.';});
  const proposalVersion=rows[0].proposalVersion;
  const snapshot=await fs.readFile(file,'utf8');
  await Promise.all([pulse(nonce,rows),pulse(nonce,rows)]);
  const done=await settle(nonce);
  assert.equal(done.items[0].state,'ready');
  assert.equal(done.used,1);
  assert.doesNotMatch(JSON.stringify(done),/PRIVATE_|wording/);
  const {result}=await invoke('autoView',{nonce,proposalVersion,locale:'zh'});
  assert.equal(result.issues[0].suggestion,'PRIVATE_TERM');
  assert.equal(await fs.readFile(file,'utf8'),snapshot);
  assert.deepEqual(await pendingWritingAnnotations(root,params.relPath),[]);
  const approved={proposalVersion,locale:'zh',report:result.id,selected:[{id:2,text:'Restore condition A.'}]};
  await assert.rejects(invoke('deliver',approved));
  await invoke('deliver',{...approved,confirmed:true});
  const pending=await pendingWritingAnnotations(root,params.relPath);
  assert.match(JSON.stringify(pending),/Restore condition A/);
  assert.doesNotMatch(JSON.stringify(pending),/PRIVATE_/);
  const hashes=new Map([[params.relPath,createHash('sha256').update(before).digest('hex')]]);
  await submitWritingReviews(root,params.relPath,pending,hashes,[
    {id:params.id,decision:'modified',reply:'Done',originalLatex:before,proposedLatex:after+' Again.'}
  ]);
  const next=await read();
  await pulse(nonce,[next]);
  assert.equal((await settle(nonce)).items[0].state,'ready');
  await invoke('autoIgnore',{nonce,proposalVersion:next.proposalVersion});
  assert.deepEqual((await pulse(nonce,[next])).items,[]);
  assert.equal(calls.length,2);
  assert.equal((await invoke('stats')).automatic,2);
  assert.equal((await read()).status,'replied');
});

test('auto groups stable rule prefixes, reserves daily quota across sessions and skips manual edits',async t=>{
  const {start,invoke,pulse,change,calls,settle,root,fixture}=await autoFixture(t);
  await writingFeedback(root,{action:'save',scope:'proof',text:'Proof only'});
  fixture.next=()=>({checked:JSON.stringify(calls.at(-1)).includes('Proof only')?['T','S','M','R1']:['T','S','M'],issues:[]});
  const {nonce}=await start({limit:3});
  const rows=await change(list=>{
    for(let i=0;i<5;i++) {
      const copy=structuredClone(list[0]);
      copy.id='other-'+i;
      copy.aiResponse.proposedLatex+=' '+i;
      copy.sectionPath=[i%2?'Proof':'Introduction'];
      if(i===4)copy.aiResponse.manual=true;
      list.push(copy);
    }
  });
  await pulse(nonce,rows);
  const done=await settle(nonce);
  assert.equal(done.items.length,4);
  assert.equal(done.paused,'limit');
  assert.equal(done.used,3);
  assert.equal(calls.length,3);
  assert.equal(calls[0].messages[0].content,calls[1].messages[0].content);
  assert.notEqual(calls[0].messages[0].content,calls[2].messages[0].content);
  assert.equal(done.items.filter(x=>x.state==='ready').length,3);
  await invoke('clear');
  assert.equal((await pulse(nonce,rows)).enabled,false);
  assert.equal((await start({limit:3})).paused,'limit');
});

test('automatic changes of account and rules require new authorization, failures never retry',async t=>{
  const {start,invoke,pulse,change,calls,settle,root,auth,fixture}=await autoFixture(t);
  for(const kind of ['account','rules','error']) {
    const {nonce}=await start();
    const rows=await change(([r])=>{r.aiResponse.proposedLatex+=' '+kind;});
    if(kind==='account') auth.keyInfo.key='changed';
    if(kind==='rules') await writingFeedback(root,{action:'save',scope:'project',text:'No invented terms.'});
    fixture.next=()=>new Response('private provider error',{status:429});
    await pulse(nonce,rows);
    const done=await settle(nonce);
    assert.equal(done.paused,kind==='error'?'service':'permission');
    assert.equal(done.items[0].state,'failed');
    await pulse(nonce,rows);
    assert.equal(calls.length,kind==='error'?1:0);
    await invoke('autoStop');
    assert.equal((await pulse(nonce,rows)).enabled,false);
  }
});

test('turning off aborts in-flight requests and drops pending work, no success cache',async t=>{
  const {root,auth,change,params,config}=await autoFixture(t);
  let calls=0;
  let resolveStarted;
  const started=new Promise(resolve=>{resolveStarted=resolve;});
  const checker=createWritingCheck({connect:async()=>auth,generate:async({signal})=>{
    calls++;
    resolveStarted(signal);
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    return {content:JSON.stringify(reply())};
  }});
  const send=(op,p={})=>checker.run(root,{...params,...config,op,...p});
  const {ticket}=await send('autoPreview');
  const {nonce}=await send('autoEnable',{ticket,confirmed:true});
  const rows=await change(list=>{
    list[0].aiResponse.proposedLatex+=' New';
    list.push({...list[0],id:'other'});
  });
  await send('autoPulse',{nonce,scan:true,versions:rows.map(r=>r.proposalVersion)});
  const signal=await started;
  await send('autoStop');
  assert.equal(signal.aborted,true);
  assert.equal((await send('autoPulse',{nonce})).enabled,false);
  assert.equal((await send('preview',{proposalVersion:rows[0].proposalVersion})).cached,false);
  assert.equal(calls,1);
});

test('restoring an archived proposal, ignored candidates and too large prompts cost zero',async t=>{
  const {change,start,calls,pulse,settle,root}=await autoFixture(t);
  const restored=after+' Archived.';
  await change(([row])=>{row.aiHistory=[{...row.aiResponse,proposedLatex:restored}];});
  for(let i=0;i<8;i++) await writingFeedback(root,{action:'save',scope:'project',text:i+' '+'x'.repeat(1100)},i>=7);
  const {nonce}=await start();
  const rows=await change(([row])=>{row.aiResponse.proposedLatex=restored;});
  assert.deepEqual((await pulse(nonce,rows)).items,[]);
  const fresh=await change(([row])=>{row.aiResponse.proposedLatex+=' New'.repeat(870);});
  await pulse(nonce,fresh);
  const done=await settle(nonce);
  assert.equal(done.items[0].state,'failed');
  assert.equal(done.used,0);
  assert.equal(calls.length,0);
});

test('automatic and manual review of one revision share a single call and quota slot',async t=>{
  const {change,start,fixture,calls,pulse,settle,run,invoke}=await autoFixture(t);
  const {nonce}=await start();
  const rows=await change(([row])=>{row.aiResponse.proposedLatex+=' New.';});
  let unblock;
  fixture.next=()=>new Promise(resolve=>{unblock=()=>resolve(reply());});
  await pulse(nonce,rows);
  for(let i=0;i<100&&!unblock;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(unblock);
  const manual=run({locale:'zh',proposalVersion:rows[0].proposalVersion});
  for(let i=0;i<100&&!(await invoke('stats')).joined;i++)await new Promise(resolve=>setTimeout(resolve,10));
  unblock();
  const result=await manual;
  const state=await settle(nonce);
  assert.equal(state.items[0].state,'ready');
  assert.equal(state.used,1);
  assert.equal(calls.length,1);
  assert.equal((await invoke('stats')).joined,1);
  assert.equal((await invoke('autoView',{locale:'zh',nonce,proposalVersion:rows[0].proposalVersion})).result.id,result.id);
});
async function sourceFixture(t) {
  let library;
  t.after(()=>library?.close());
  const base=await setup(t);
  const {createLibrary}=await import('../lib/host/library.js');
  const {root,auth,params,fixture}=base;
  library=createLibrary({directory:path.join(root,'test-index')});
  const lib=(action,p={})=>library.run({...p,action},root);
  await lib('import',{name:'Usage.pdf',content:Buffer.from('%PDF-1.7 sample').toString('base64')});
  const host=createWritingCheck({connect:async()=>auth,getLibrary:()=>library});
  const invoke=(op,p={})=>host.run(root,{...params,op,...p});
  const local=await invoke('local');
  const {session}=await lib('textScope',{scope:'included',purpose:local.selectionScope});
  const query={session,paper:0,attachment:0,query:'booster'};
  const {key}=await lib('textQuery',query);
  const excerpt='The booster improves the signal.';
  const {hits}=await lib('textSave',{...query,key,pages:['Other private page.',excerpt]});
  const ref={paper:0,attachment:0,key,page:2,start:hits[0].start,excerpt,title:'FAKE TITLE'};
  const termChoice={session,field:'Adaptive control',purpose:'check',aspect:'term',confirmed:true,term:'booster',refs:[ref]};
  const source={id:'E1',relation:'uncertain',reason:'Limited context.',quote:excerpt,field:'unclear',
    meaning:'amplification',object:'signal',collocation:'improves the signal',locator:{page:9},title:'FAKE TITLE'};
  fixture.next=()=>({...reply(),usageChecks:[source]});
  const preview=(p={})=>invoke('preview',{termChoice,...p});
  const run=async(p={})=>{
    const {ticket}=await preview(p);
    return invoke('run',{ticket,confirmed:true,termChoice,...p});
  };
  return {...base,lib,invoke,local,termChoice,source,preview,run};
}

test('review sources stay local until a separate preview is confirmed and rebind to the indexed PDF',async t=>{
  const {lib,invoke,run,preview,termChoice,source,calls,file}=await sourceFixture(t);
  const beforeStore=await fs.readFile(file,'utf8');
  const info=await preview();
  assert.equal(info.evidence.samples[0].locator.page,2);
  assert.notEqual(info.evidence.samples[0].title,'FAKE TITLE');
  assert.equal(info.evidence.samples[0].excerpt,source.quote);
  await assert.rejects(invoke('run',{ticket:info.ticket,termChoice}));
  await assert.rejects(invoke('run',{ticket:info.ticket,confirmed:true,termChoice:{...termChoice,field:'Other'}}));
  await assert.rejects(invoke('run',{ticket:info.ticket,confirmed:true}));
  assert.equal(calls.length,0);
  const result=await run();
  assert.equal((await run()).id,result.id);
  assert.equal(calls.length,1);
  assert.equal((await invoke('stats')).withSources,1);
  const actual=JSON.parse(calls[0].messages.at(-1).content);
  assert.equal(actual.usageEvidence.samples[0].excerpt,source.quote);
  const instructions=calls[0].messages[0].content;
  assert.match(instructions,/仅依据所附样本/);
  assert.match(instructions,/"usageChecks":\[\]/);
  assert.doesNotMatch(instructions,/未查文献，不能宣称检索过/);
  assert.doesNotMatch(JSON.stringify(calls),/Other private page|FAKE TITLE|locator|test-index|PRIVATE_TERM/);
  assert.equal(result.termReport.items[0].details.object,'signal');
  assert.equal(result.termReport.items[0].locator.page,2);
  const pdf=await lib('usageOpen',{locator:result.termReport.items[0].locator,term:'booster'});
  assert.equal(pdf.mark.excerpt,source.quote);
  assert.equal(await fs.readFile(file,'utf8'),beforeStore);
  const consent={report:result.id,confirmed:true,selected:[{id:1,text:'Check terminology.'}]};
  await assert.rejects(invoke('deliver',consent));
  await invoke('deliver',{...consent,termChoice});
  const shared=await fs.readFile(file,'utf8');
  assert.match(shared,/Check terminology/);
  assert.doesNotMatch(shared,/improves the signal|Adaptive control|PRIVATE_|usageChecks|Limited context/);
});

test('evidence selection rejects wrong task, draft, forged passage, too many samples and changed files',async t=>{
  const {invoke,preview,termChoice,calls,root}=await sourceFixture(t);
  const [ref]=termChoice.refs;
  for (const patch of [{aspect:'argument'},{purpose:'think'},{confirmed:false},{savedAnalysis:{id:'1'}},
    {refs:[ref,ref,ref,ref]}, {refs:[{...ref,excerpt:'forged'}]}, {refs:[{...ref,page:1}]}])
    await assert.rejects(preview({termChoice:{...termChoice,...patch}}));
  await assert.rejects(preview({draft:after+' Edited.'}));
  const {ticket}=await preview();
  await fs.writeFile(path.join(root,'.paperthink/references/papers/Usage.pdf'),'%PDF-1.7 replaced');
  await assert.rejects(invoke('run',{ticket,termChoice,confirmed:true}),/变化/);
  assert.equal(calls.length,0);
});

test('unsupported model quotes and incomplete evidence checks cannot pass or enter the cache',async t=>{
  const {run,preview,fixture,source,calls}=await sourceFixture(t);
  for (const patch of [{quote:'An invented booster.'},{id:'E2'},{collocation:''},{quote:'signal'},{relation:'fake'}]) {
    fixture.next=()=>({...reply(),usageChecks:[{...source,...patch}]});
    await assert.rejects(run(),/检查未完成/);
    assert.equal((await preview()).cached,false);
  }
  assert.equal(calls.length,5);
});

test('three sources keep the selected order and original pages when the model changes their order',async t=>{
  const {lib,local,termChoice,run,preview,fixture,source,calls}=await sourceFixture(t);
  for (const name of ['Other','Control'])
    await lib('import',{name:name+'.pdf',content:Buffer.from('%PDF-1.7 '+name).toString('base64')});
  const {session,papers}=await lib('textScope',{scope:'included',purpose:local.selectionScope});
  assert.equal(papers.length,3);
  const refs=[];
  for (let paper=0;paper<3;paper++) {
    const query={session,paper,attachment:0,query:'booster'};
    const {key,hits}=await lib('textQuery',query);
    const hit=hits?.[0] || (await lib('textSave',{...query,key,pages:[
      ...Array(paper+2).fill('Other private page.'),'The booster in study '+paper+' has a different role.']})).hits[0];
    refs.push({paper,attachment:0,key,page:hit.page,start:hit.start,excerpt:hit.excerpt});
  }
  const selection={...termChoice,session,refs};
  const answers=refs.map((ref,i)=>({...source,id:'E'+(i+1),quote:ref.excerpt,object:'item '+i}));
  fixture.next=()=>({...reply(),usageChecks:[answers[0],answers[0],answers[2]]});
  await assert.rejects(run({termChoice:selection}),/检查未完成/);
  fixture.next=()=>({...reply(),usageChecks:answers.slice().reverse()});
  const result=await run({termChoice:selection});
  assert.deepEqual(result.termReport.items.map(x=>[x.locator.page,x.excerpt,x.details.object]),
    refs.map((ref,i)=>[ref.page,ref.excerpt,'item '+i]));
  assert.equal((await preview({termChoice:selection})).cached,true);
  assert.equal((await preview({termChoice:{...selection,refs:refs.slice(1)}})).cached,false);
  assert.equal(calls.length,2);
});

test('index cleared during review invalidates even a well-formed response',async t=>{
  const {run,fixture,source,lib}=await sourceFixture(t);
  fixture.next=async()=>{await lib('textClear');return {...reply(),usageChecks:[source]};};
  await assert.rejects(run(),/过期|失效/);
});

async function batchFixture(t) {
  const base=await autoFixture(t);
  const {root,change,invoke,run,params}=base;
  await fs.writeFile(path.join(root,'GLOSSARY.md'),glossaryText);
  const annotations=await change(list=>{
    for (let i=1;i<=2;i++) {
      const other=structuredClone(list[0]);
      other.id='other-'+i;
      other.blockId='p'+(i+1);
      other.sentenceId=other.blockId+':0';
      other.note='Handwritten '+i;
      other.aiResponse.proposedLatex+=' Case '+i;
      list.push(other);
    }
  });
  const a=annotations.find(x=>x.id===params.id),b=annotations.find(x=>x.id==='other-1');
  const ai=await run();
  const second={id:b.id,proposalVersion:b.proposalVersion};
  const local=await invoke('local',second);
  const rows=[
    {id:a.id,proposalVersion:a.proposalVersion,model:params.model,report:ai.id,
      selected:[{id:2,text:'Restore the omitted condition.'}]},
    {...second,report:local.id,local:true,selected:[{id:local.issues[0].id,text:'Check the term only.'}]},
  ];
  const preview=(extra={})=>invoke('batchPreview',{rows,...extra});
  const send=(ticket,extra={})=>invoke('batchDeliver',{ticket,rows,confirmed:true,...extra});
  return {...base,rows,preview,send};
}

test('batch preview binds exact text, selection, document and order, with no pre-consent writes',async t=>{
  const {preview,send,rows,file,calls}=await batchFixture(t);
  const original=await fs.readFile(file,'utf8');
  const {ticket,feedback}=await preview();
  assert.deepEqual(feedback,rows.map(x=>'【作者确认转交】\n'+x.selected[0].text));
  const edited=structuredClone(rows);
  edited[1].selected[0].text='Not approved';
  await assert.rejects(send(ticket,{confirmed:false}));
  await assert.rejects(send(''));
  for (const bad of [[],edited,[rows[1]],[rows[1],rows[0]],[rows[0],rows[0]]])
    await assert.rejects(send(ticket,{rows:bad}));
  await assert.rejects(send(ticket,{relPath:'other.tex'}));
  await assert.rejects(send(ticket,{locale:'en'}));
  await assert.rejects(preview({rows:[{...rows[0],selected:[{id:91,text:'unreviewed'}]}]}));
  assert.equal(await fs.readFile(file,'utf8'),original);
  assert.equal(calls.length,1);
});

test('one batch commits local and AI feedback once, visible to external writers without private reports',async t=>{
  const {preview,send,root,file,params,rows,calls}=await batchFixture(t);
  const {ticket}=await preview();
  const results=await Promise.all([send(ticket),send(ticket)]);
  assert.deepEqual(results.map(x=>x.duplicate).sort(),[false,true]);
  const reopened=createWritingCheck();
  const retry=await reopened.run(root,{op:'batchDeliver',rows,ticket,confirmed:true,relPath:params.relPath});
  assert.equal(retry.duplicate,true);
  const pending=await pendingWritingAnnotations(root,params.relPath);
  assert.equal(pending.length,2);
  for (const [i,row] of rows.entries()) {
    const item=pending.find(x=>x.id===row.id);
    const old=i?'Handwritten 1':'Author note';
    assert.equal(item.note,old+'\n\n【作者确认转交】\n'+row.selected[0].text);
    assert.equal(item.aiHistory.length,1);
    assert.equal(item.aiHistory[0].userNote,old);
    assert.equal(item.checkDelivery.id,row.report);
    assert.equal(item.revisionRound,2);
    assert.ok(item.needsRevision);
  }
  const json=await fs.readFile(file,'utf8');
  assert.equal(JSON.parse(json).docs[params.relPath].find(x=>x.id==='other-2').status,'replied');
  assert.doesNotMatch(json,/PRIVATE_|usageChecks|preferred term/);
  assert.deepEqual(await authorWritingFeedback(root),[]);
  assert.equal(await fs.readFile(path.join(root,'main.tex'),'utf8'),before);
  assert.equal(calls.length,1);
});

test('a stale item, changed evidence or cleared session blocks the whole batch',async t=>{
  const {preview,send,root,file,params,change,invoke}=await batchFixture(t);
  const {ticket}=await preview();
  const snapshot=await fs.readFile(file,'utf8');
  await change(list=>{list.find(x=>x.id==='other-1').aiResponse.proposedLatex+=' changed';});
  await assert.rejects(send(ticket),/第 2 条/);
  assert.equal((await pendingWritingAnnotations(root,params.relPath)).length,0);
  await fs.writeFile(file,snapshot);
  await fs.writeFile(path.join(root,'GLOSSARY.md'),glossaryText+'\nRevised');
  await assert.rejects(send(ticket));
  await fs.writeFile(path.join(root,'GLOSSARY.md'),glossaryText);
  await invoke('clear');
  await assert.rejects(send(ticket));
  assert.equal(await fs.readFile(file,'utf8'),snapshot);
});

async function fileFixture(t) {
  const base=await setup(t);
  const {root,invoke,params}=base;
  const part=path.join(root,'part.tex');
  const main=path.join(root,params.relPath);
  const lead='A sufficiently smooth reference signal is selected.';
  const paragraph='The bound holds under condition A and $x>0$.';
  const document='\\documentclass{article}\n\\begin{document}\n\\section{Introduction}\n'+lead+
    '\n\n\\input{part}\n\\end{document}\n';
  await fs.writeFile(main,document);
  await fs.writeFile(part,paragraph+'\n');
  await fs.writeFile(path.join(root,'GLOSSARY.md'),glossaryText);
  const initial=await invoke('fileStart');
  const ask=(op,p={})=>invoke(op,{fileSession:initial.fileSession,...p});
  const scan=()=>ask('fileScan',{force:true});
  const revised='The booster guarantees the bound under condition A and $x>1$.';
  return {...base,main,part,paragraph,document,lead,revised,initial,ask,scan};
}

test('TeX baseline watches included paragraphs, filters save noise, and reports only stable changes',async t=>{
  const {initial,root,part,paragraph,revised,ask,scan,calls}=await fileFixture(t);
  assert.equal(initial.files,2);
  assert.deepEqual(initial.rows,[]);
  await fs.writeFile(path.join(root,'main.aux'),'generated');
  await fs.writeFile(path.join(root,'unused.tex'),'Unrelated.');
  await fs.writeFile(part,paragraph.replace('holds under','holds\r\nunder')+'% a comment\r\n');
  assert.deepEqual((await scan()).rows,[]);
  await fs.writeFile(part,revised+'\n\nA second paragraph with a booster and $x>1$.');
  assert.equal((await ask('fileScan')).unchanged,true);
  const changes=await ask('fileScan');
  assert.equal(changes.rows.length,2);
  assert.equal(changes.rows[0].file,'part.tex');
  assert.equal(changes.rows[1].added,true);
  assert.deepEqual(changes.rows.map(row=>row.findings),[2,1]);
  assert.equal((await ask('fileScan')).unchanged,true);
  const {report,item}=await ask('local',changes.rows[0]);
  assert.equal(item.aiResponse.originalLatex,paragraph);
  assert.equal(item.aiResponse.proposedLatex,revised);
  assert.equal(item.sectionPath[0],'Introduction');
  assert.equal(report.issues.length,2);
  const added=await ask('local',changes.rows[1]);
  assert.equal(added.report.issues.length,1);
  assert.equal(added.report.issues[0].title,'工程术语');
  await fs.writeFile(part,paragraph);
  assert.deepEqual((await scan()).rows,[]);
  await assert.rejects(ask('local',changes.rows[0]));
  assert.equal(calls.length,0);
});

test('file findings need explicit new-annotation confirmation and never change the TeX',async t=>{
  const {file,part,revised,root,ask,scan,params,calls}=await fileFixture(t);
  const before=await fs.readFile(file,'utf8');
  await fs.writeFile(part,revised);
  const [row]=(await scan()).rows;
  const {report}=await ask('local',row);
  const share={...row,local:true,report:report.id,selected:[{id:report.issues[0].id,text:'Compare this symbol.'}]};
  await assert.rejects(ask('filePublish',share));
  await assert.rejects(ask('filePublish',{...share,confirmed:true,selected:[{id:99,text:'Fake'}]}));
  assert.equal(await fs.readFile(file,'utf8'),before);
  const send=()=>ask('filePublish',{...share,confirmed:true});
  await Promise.allSettled([send(),send()]);
  const pending=await pendingWritingAnnotations(root,params.relPath);
  assert.equal(pending.length,1);
  assert.equal(pending[0].note,'【作者确认转交】\nCompare this symbol.');
  assert.equal(pending[0].checkDelivery.round,1);
  assert.equal(pending[0].file,'part.tex');
  assert.equal(pending[0].latexSnippet,revised);
  assert.deepEqual(await authorWritingFeedback(root),[]);
  assert.equal(await fs.readFile(part,'utf8'),revised);
  assert.equal((await scan()).rows[0].delivered,true);
  await assert.rejects(send());
  assert.equal(calls.length,0);
});

test('only one changed pair goes to the checker after preview, stale documents cannot publish',async t=>{
  const {part,revised,ask,scan,lead,calls,fixture,file}=await fileFixture(t);
  const original=await fs.readFile(file,'utf8');
  await fs.writeFile(part,revised);
  const [row]=(await scan()).rows;
  const {ticket}=await ask('preview',row);
  assert.equal(calls.length,0);
  fixture.next=()=>({...reply(),issues:reply().issues.slice(0,1)});
  const params={...row,ticket,confirmed:true};
  const result=await ask('run',params);
  assert.equal((await ask('run',params)).reused,true);
  assert.equal(calls.length,1);
  assert.equal(JSON.stringify(calls).includes(lead),false);
  assert.equal(JSON.parse(calls[0].messages.at(-1).content).after,revised);
  const publish={...params,report:result.id,selected:[{id:1,text:'Check terminology.'}]};
  await fs.writeFile(part,revised+' One more edit.');
  await assert.rejects(ask('filePublish',publish));
  await assert.rejects(ask('local',{...row,relPath:'other.tex'}));
  await ask('fileStop');
  await assert.rejects(ask('fileScan'));
  await assert.rejects(ask('filePublish',publish));
  assert.equal(await fs.readFile(file,'utf8'),original);
});

test('changing checker keeps the baseline but invalidates old findings and tickets',async t=>{
  const {part,revised,scan,ask,invoke,calls}=await fileFixture(t);
  await fs.writeFile(part,revised);
  const [row]=(await scan()).rows;
  const {report}=await ask('local',row);
  const {ticket}=await ask('preview',row);
  await invoke('clearReports');
  await assert.rejects(ask('run',{...row,ticket,confirmed:true}));
  assert.notEqual((await ask('local',row)).report.id,report.id);
  assert.equal((await scan()).rows[0].id,row.id);
  await invoke('clear');
  await assert.rejects(scan());
  assert.equal(calls.length,0);
});

test('removed text has no shareable target, missing includes preserve the last baseline',async t=>{
  const {part,main,scan,document,lead,revised,invoke,ask}=await fileFixture(t);
  await fs.writeFile(main,document.replace(lead,''));
  const view=await scan();
  assert.deepEqual(view.rows,[]);
  assert.equal(view.removed[0].summary,lead);
  await fs.rename(part,part+'.tmp');
  await assert.rejects(scan());
  await fs.rename(part+'.tmp',part);
  await fs.writeFile(part,revised);
  const [row]=(await scan()).rows;
  assert.equal(row.added,false);
  const fresh=await invoke('fileStart');
  assert.deepEqual(fresh.rows,[]);
  await assert.rejects(ask('local',row));
});

test('an edit while AI is running invalidates the pending file report',async t=>{
  const {part,revised,scan,ask,fixture,file}=await fileFixture(t);
  const prior=await fs.readFile(file,'utf8');
  await fs.writeFile(part,revised);
  const [row]=(await scan()).rows;
  const {ticket}=await ask('preview',row);
  fixture.next=async()=>{
    await fs.writeFile(part,revised+' New edit.');
    return {...reply(),issues:reply().issues.slice(0,1)};
  };
  await assert.rejects(ask('run',{...row,ticket,confirmed:true}),/过期/);
  assert.equal(await fs.readFile(file,'utf8'),prior);
});

test('first file feedback in an unannotated project anchors the writer reply to the included file',async t=>{
  const {root,params,checker}=await setup(t);
  const clean=path.join(root,'clean');
  await fs.mkdir(clean);
  const relPath=params.relPath,part='section.tex';
  const source='The controller in \\eqref{eq:control} requires $\\state > 0$ for convergence~\\cite{study}.';
  const revision=source.replace('0','2');
  await fs.writeFile(path.join(clean,relPath),'\\newcommand{\\state}{x}\n\\begin{document}\n\\section{Analysis}\n\\input{section}\n\\end{document}');
  await fs.writeFile(path.join(clean,part),source);
  const call=(op,p={})=>checker.run(clean,{op,relPath,...p});
  const {fileSession}=await call('fileStart');
  await fs.writeFile(path.join(clean,part),revision);
  const {rows:[row]}=await call('fileScan',{fileSession,force:true});
  const {report}=await call('local',{fileSession,...row});
  await assert.rejects(fs.access(annotationsStorePath(clean)),{code:'ENOENT'});
  const {id}=await call('filePublish',{fileSession,...row,confirmed:true,local:true,report:report.id,
    selected:[{id:report.issues[0].id,text:'Please verify this condition.'}]});
  const pending=await pendingWritingAnnotations(clean,relPath);
  assert.equal(pending.length,1);
  assert.equal(pending[0].id,id);
  assert.equal(pending[0].quote,revision);
  const hashes=new Map([[part,createHash('sha256').update(revision).digest('hex')]]);
  const result=await submitWritingReviews(clean,relPath,pending,hashes,[{
    id,decision:'modified',reply:'Restored the condition.',originalLatex:revision,proposedLatex:source,
  }]);
  assert.equal(result.submitted.length,1,JSON.stringify(result.skipped));
  const {annotations:[item]}=await listAnnotations({projectRoot:clean,relPath});
  assert.ok(item.proposalVersion && !item.patchIssue);
  assert.equal(item.file,part);
  assert.equal(await fs.readFile(path.join(clean,part),'utf8'),revision);
  assert.deepEqual(await authorWritingFeedback(clean),[]);
});

test('file feedback with identical source at two positions stays private',async t=>{
  const {part,file,ask,scan,revised}=await fileFixture(t);
  const before=await fs.readFile(file,'utf8');
  await fs.writeFile(part,revised+'\n\n'+revised);
  const {rows}=await scan();
  assert.equal(rows.length,2);
  for (const row of rows) {
    const {report}=await ask('local',row);
    await assert.rejects(ask('filePublish',{...row,confirmed:true,local:true,report:report.id,
      selected:[{id:report.issues[0].id,text:'Check the claim.'}]}),/相同的原文/);
  }
  assert.equal(await fs.readFile(file,'utf8'),before);
});
