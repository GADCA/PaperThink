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
import { consolidateIssues } from '../lib/host/writing-check-review.js';
import { linkClaimFindings } from '../lib/host/writing-check-paragraph.js';
import { localFindings } from '../lib/host/writing-check-local.js';
import { checkGenre } from '../lib/host/writing-style.js';
import { listAnnotations, saveAnnotation, authorWritingFeedback, annotationsStorePath } from '../lib/host/annotations.js';
import { writingFeedback } from '../lib/host/writing-feedback.js';
import { __setFetchImpl, __resetForTests } from '../lib/host/chat.js';

import {createCheckUsage} from '../lib/host/writing-check-usage.js';
import {evaluateChecks} from './eval-writing-check.mjs';
import {transitions} from './fixtures/writing-bridge.mjs';
import {paragraphPairs,independentPairs} from './fixtures/writing-paragraph-pairs.mjs';

const before = 'The tracking error converges under condition A.';
const after = 'A booster guarantees convergence.';
test('paired evaluation excludes failed comparisons but charges them, and never prints identifying data',()=>{
  const receipt={model:'deepseek-flash',input:1000,hit:0,output:100};
  const one={at:Date.UTC(2026,11,26),id:1,phase:'initial',mode:'ordinary',expected:'T',ms:800,failed:false,
    receipt,flags:[['S','issue']],reused:false,privateText:'PRIVATE_NOTE'};
  const ok={...one,mode:'stable',flags:[['T','uncertain']]};
  const clean={...one,id:2,expected:'clean',receipt:{...receipt,input:3000,hit:2400}};
  const fail={...clean,mode:'stable',failed:true,flags:[],ms:null};
  const recent={...ok,phase:'reuse',reused:true,receipt:null,ms:3};
  const result=evaluateChecks([one,ok,clean,fail,recent]);
  assert.equal(result.total.requests,4);
  assert.equal(result.total.priced,4);
  assert.equal(result.initial.ordinary.cacheRate,.6);
  assert.equal(result.initial.ordinary.misses,1);
  assert.equal(result.initial.ordinary.falseAlarms,1);
  assert.equal(result.initial.stable.uncertainOnly,1);
  assert.equal(result.initial.stable.clean,0);
  assert.equal(result.initial.stable.failed,1);
  assert.equal(result.paired.ordinary.tasks,1);
  assert.equal(result.paired.stable.tasks,1);
  assert.ok(result.initial.stable.cny.min>result.paired.stable.cny.min);
  assert.equal(result.reuse.requests,0);
  assert.equal(result.reuse.medianMs,3);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_NOTE/);
  assert.equal(evaluateChecks([one,{...fail,receipt:null}]).total.cny,null);
  assert.throws(()=>evaluateChecks([one,one]));
  assert.throws(()=>evaluateChecks([one,{...ok,expected:'clean'}]));
  assert.throws(()=>evaluateChecks([{...one,receipt:{...receipt,hit:1001}}]));
});

test('offline evaluation separates paragraph and readability alerts and counts each task once',()=>{
  const sample={at:Date.UTC(2026,11,26),id:1,phase:'verified',mode:'stable',expected:'P',ms:800,failed:false,
    receipt:{model:'deepseek-flash',input:1000,hit:0,output:100},flags:[['C','issue']],reused:false};
  const rows=[sample,{...sample,id:2,expected:'clean',flags:[['P','uncertain'],['P','issue'],['C','issue']]},
    {...sample,id:3,flags:[['M','issue'],['P','uncertain']]},{...sample,id:4,expected:'C'}];
  const {verified}=evaluateChecks(rows);
  assert.equal(verified.misses,1);
  assert.equal(verified.falseAlarms,1);
  assert.deepEqual(verified.byRule.P,{targets:2,misses:1,falseAlarms:1});
  assert.deepEqual(verified.byRule.C,{targets:1,misses:0,falseAlarms:1});
  assert.throws(()=>evaluateChecks([{...sample,flags:[['PRIVATE_NOTE','issue']]}]));
});

test('session metrics use weighted tokens, bounded latencies and never export review text',()=>{
  const meter=createCheckUsage();
  const record=(ms,issues=[])=>({trigger:'manual',issues,elapsed:ms});
  const report=record(20,[{id:1,local:true},{id:2,reason:'PRIVATE_REASON'}]);
  const complete=meter.start('manual',false);
  complete({input:1000,hit:0,cost:{min:1,max:2}},report);
  complete(null,null);
  meter.delivered(report,[{id:1},{id:2,text:'PRIVATE_EDIT'}]);
  meter.start('manual',true)({input:3000,hit:2400,cost:{min:3,max:3}},record(10));
  const success=meter.summary(true);
  assert.deepEqual(success.cost,{min:4,max:5});
  assert.equal(success.hit/success.input,0.6);
  assert.equal(success.groups.manual.median,15);
  assert.equal(success.groups.manual.p95,20);
  assert.deepEqual(success.kinds.basic.cost,{min:1,max:2});
  assert.deepEqual(success.kinds.sources.cost,{min:3,max:3});
  assert.equal(success.kinds.basic.forwarded,1);
  assert.equal(success.findings,1);
  assert.equal(success.forwarded,1);
  assert.doesNotMatch(JSON.stringify(success),/PRIVATE_/);
  meter.start('auto',false)({input:200,hit:null},null);
  const partial=meter.summary(true);
  assert.equal(partial.cost,null);
  assert.equal(partial.groups.auto.failed,1);
  assert.equal(partial.groups.auto.samples,0);
  assert.equal(partial.measured,2);
  assert.equal(partial.input,4000);
  assert.deepEqual(partial.groups.manual.cost,success.cost);
  for(let i=1;i<=257;i++) meter.start('auto',false)(null,record(i));
  const auto=meter.summary(true).groups.auto;
  assert.equal(auto.samples,256);
  assert.equal(auto.completed,257);
  assert.equal(auto.median,129.5);
  assert.equal(auto.p95,245);
});

const reply = () => ({checked:['T','S','C','M'],issues:[
  {rule:'T',state:'uncertain',source:'after',quote:'booster',reason:'PRIVATE_REASON',suggestion:'PRIVATE_TERM'},
  {rule:'M',state:'issue',source:'before',quote:'condition A',reason:'PRIVATE_OMISSION',suggestion:'PRIVATE_SCOPE'},
]});
async function setup(t,original=before,revision=after) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'pt-check-'));
  t.after(async()=>{__resetForTests(); await fs.rm(tmp,{recursive:true,force:true});});
  process.env.PAPERTHINK_HOME = path.join(tmp,'settings');
  process.env.DEEPSEEK_API_KEY = 'mock-only';
  process.env.PAPERREAD_DISABLE_STATS = '1';
  const root = path.join(tmp,'project');
  await fs.mkdir(root);
  const relPath='main.tex', project={projectRoot:root,relPath};
  await fs.writeFile(path.join(root,relPath),original);
  const doc = {blockId:'p1',sentenceId:'p1:0',file:relPath,line:1,sectionPath:['Introduction'],quote:original,note:'Author note'};
  const {annotation:{id}} = await saveAnnotation({...project,annotation:doc});
  const file=annotationsStorePath(root);
  const store=JSON.parse(await fs.readFile(file,'utf8'));
  Object.assign(store.docs[relPath][0],{status:'replied',aiResponse:{
    decision:'modified',originalLatex:original,proposedLatex:revision,reply:'Changed',repliedAt:'2026-01-01'}});
  await fs.writeFile(file,JSON.stringify(store));
  const read=async()=> (await listAnnotations(project)).annotations[0];
  const {proposalVersion}=await read();
  assert.ok(proposalVersion);
  const auth={settings:{apiBase:'https://api.deepseek.com',chatModel:'deepseek-v4-pro'},keyInfo:{key:'mock-only'}};
  const connect=async()=>auth;
  const calls=[];
  const fixture={next:reply};
  __setFetchImpl(async(url,options)=>{
    fixture.url=url;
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
  assert.deepEqual(first.issues.map(x=>x.quote),['condition A']);
  await fs.writeFile(path.join(root,'GLOSSARY.md'),glossaryText);
  await writingFeedback(root,{action:'save',scope:'introduction',text:'禁止使用“guarantees”',audit:true});
  await writingFeedback(root,{action:'save',scope:'project',text:'Avoid using "convergence".'},true);
  await writingFeedback(root,{action:'save',scope:'project',text:'不要使用“booster”，除非已经定义。'});
  await writingFeedback(root,{action:'save',scope:'proof',text:'禁止使用“booster”'});
  const local=await request('local');
  assert.equal(local.meta.entries,2);
  assert.deepEqual(local.meta.coverage.map(x=>x.hits).sort(),[1,1,null]);
  assert.equal(local.issues.length,4);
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
  assert.deepEqual((await invoke('local')).issues.map(x=>x.quote),['condition A']);
  assert.equal(calls.length,1);
});

test('TeX-aware local comparison skips comments, code and math spacing, preserves repeated keys and command boundaries',()=>{
  const check=(before,after)=>localFindings({before,after},[{text:'禁止使用“very good”或“rare”'}],{entries:[]},'zh');
  const a='See $\\alpha x$ \\citep*[cf.][p. 4]{A, B} \\eqref{x}.';
  const b='See \\(\\alpha  x\\) \\cite{B,A} \\eqref{x}. % \\cite{C}\n\\verb|$z$ rare| \\begin{verbatim}very good\\end{verbatim} rarest';
  assert.deepEqual(check(a,b).issues,[]);
  const changed=check(a,'See $\\alphax$ \\cite{B,B} \\cref{x,y} Very~\\emph{good}.');
  assert.deepEqual(changed.issues.map(x=>x.title),['公式改写','文献引用','交叉引用','工程禁用词']);
  assert.deepEqual(changed.issues[1].changes.rows,[{key:'A',before:1,after:0},{key:'B',before:1,after:2}]);
  assert.equal(changed.issues[3].quote,'Very good');
  assert.equal(check(a,'broken $x').meta.incomplete,true);
  assert.equal(check(a,'\\cite{broken').meta.incomplete,true);
  assert.equal(check('\\begin{align*}a&=b\\end{align*}','\\[a&=c\\]').issues.length,1);
  assert.deepEqual(check('a','\\cite{X} \\citet{X}').issues[0].changes.rows,[{key:'X',before:0,after:2}]);
});

test('local findings keep renderable TeX and describe the actual change without judging the revision',async t=>{
  const old='\\theta = \\hat{\\theta} = \\theta_{\\rm nom}',next='\\theta_{\\rm nom}';
  const source='With $'+old+'$ in \\eqref{eq:system} and \\eqref{eq:control_decomp}.';
  const revision='Under $'+next+'$.';
  const {invoke,read,calls}=await setup(t,source,revision);
  const report=await invoke('local');
  const [math,refs]=report.issues;
  assert.deepEqual(math.changes,{kind:'math',before:[old],after:[next],moved:false});
  assert.match(math.reason,/等式右端/);
  assert.match(refs.reason,/是否还需要引用这些公式/);
  assert.deepEqual(refs.changes.rows,[{key:'eq:system',before:1,after:0},{key:'eq:control_decomp',before:1,after:0}]);
  assert.doesNotMatch(JSON.stringify(report),/按出现次数比较|键名或出现次数|最多显示三处/);
  assert.equal((await read()).note,'Author note');
  await invoke('deliver',{local:true,confirmed:true,report:report.id,selected:[{id:math.id,text:math.suggestion}]});
  const note=(await read()).note;
  assert.ok(note.includes('$'+old+'$') && note.includes('$'+next+'$'));
  assert.doesNotMatch(note,/eq:system|eq:control/);
  assert.equal(calls.length,0);
});

test('repetitions, changes to label definitions, reordering and long math preserve distinct evidence',()=>{
  const check=(before,after)=>localFindings({before,after},[],{entries:[]},'en').issues;
  const [refs,labels]=check('\\eqref{eq:a} \\label{eq:a} \\eqref{eq:a}','\\ref{eq:a} \\label{eq:b}');
  assert.deepEqual(refs.changes,{kind:'references',rows:[{key:'eq:a',before:2,after:1}]});
  assert.deepEqual(labels.changes,{kind:'labels',rows:[{key:'eq:a',before:1,after:0},{key:'eq:b',before:0,after:1}]});
  const long='x_{1}+' .repeat(35)+'z';
  const entry=check('$a$ $b$ $c$ $d$ $'+long+'$','$z$')[0];
  assert.deepEqual(entry.changes.before,['a','b','c','d',long]);
  assert.deepEqual(entry.changes.after,['z']);
  assert.deepEqual(check('$a$ $b$','$b$ $a$')[0].changes,{kind:'math',before:['a','b'],after:['b','a'],moved:true});
  assert.doesNotMatch(check('$x_{i=1}$','$1$')[0].reason,/right-hand side/);
  assert.doesNotMatch(check('$x=y$','$z$')[0].reason,/right-hand side/);
  assert.equal(check('$x=y$','$y$')[0].title,'Revised math');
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
  const report=await invoke('local',{draft:'PPC and Rank under condition A.'});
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


test('readability checks use structural evidence and ignore markup, equations and clear parallel lists',()=>{
  const check=after=>localFindings({before:'Earlier.',after},[],{entries:[]},'en').issues.filter(x=>x.rule==='C');
  for(const sentence of [
    'After decreasing the gain, the peak error drops.',
    'By raising the sampling rate, the estimation error decreases.',
    'After reducing the sampling period, the tracking error was smaller.',
    'The reason why noise delays the update is because it biases the estimate.',
    'The evaluation of the relative performance of the two observers is conducted through the measurement of the duration of the recovery of each observer following the application of a disturbance.',
    'Each time the threshold is reached, the controller stores the current estimate, which the observer then uses to update the gain, which reduces the tracking error in the next interval, thereby reducing the number of updates required by the controller.',
  ]) assert.equal(check(sentence).length,1,sentence);
  for (const sentence of [
    'After decreasing the gain, we observed a decrease in the peak error.',
    'After lowering the supply voltage, we measure the current.',
    'After reducing the sampling period, we observed a smaller tracking error.',
    'For each of the two controllers, we recorded the peak tracking error, the total input energy, and the number of constraint violations on the same three reference trajectories under identical input limits and noise levels.',
    'The signal is $\\text{the reason why something is because}$ and \\cite{the reason why X is because} is a key.',
    'The signal is bounded. % The reason why X is because Y.',
    '\\verb|The reason why X is because Y.|',
  ]) assert.deepEqual(check(sentence),[],sentence);
});

test('qualifier changes are local and matching formulas survive reordering and insertion',()=>{
  const local=(before,after)=>localFindings({before,after},[],{entries:[]},'en').issues;
  assert.equal(local('For any input','For some input')[0].rule,'M');
  assert.equal(local('Under condition A, it holds.','It holds.')[0].source,'before');
  assert.deepEqual(local('Under condition A, it holds.','It holds under condition A.'),[]);
  assert.equal(local('Under condition A, it holds.','It holds under condition A1.')[0].quote,'condition A');
  assert.equal(local('Under sufficient conditions','Under necessary conditions')[0].rule,'M');
  assert.deepEqual(local('For any input','For every input'),[]);
  const change=local('$u$ for $t\\ge 0$.','$x$ and $u$ for $t$.')[0];
  assert.match(change.quote,/t\\ge 0/);
  assert.doesNotMatch(change.quote,/u/);
  assert.match(local('$a$ and $b$','$b$ and $a$')[0].quote,/order/);
});

test('local comparison flags two independent cues without rejecting passive voice or reordered conditions',()=>{
  const inspect=(before,after,context)=>localFindings({before,after},[],{entries:[]},'en',context).issues;
  const active='The controller updates its gains using noise-free observations.';
  const passive='Using noise-free observations, the gains of the controller are updated.';
  const [hint]=inspect(active,passive);
  assert.equal(hint.state,'uncertain');
  assert.match(hint.reason,/Using.*gains/);
  assert.deepEqual(inspect(active,'Using noise-free observations, the controller updates its gains.'),[]);
  assert.deepEqual(inspect(active,'The gains are updated using noise-free observations.'),[]);
  const original='We log the torque under load, the speed of the motor, and the temperature.';
  const revised='The torque, motor speed, and temperature are logged.';
  assert.equal(inspect(original,revised)[0].quote,'torque under load');
  assert.deepEqual(inspect(original,revised,{previous:'All data are collected under load.'}),[]);
  assert.deepEqual(inspect(original,'Under load, the torque and motor speed are logged.'),[]);
  assert.deepEqual(inspect('We record the voltage under saturation.','We record the temperature.'),[]);
});

test('only supported, explicit major findings receive a red marker',async t=>{
  const {fixture,calls,run}=await setup(t);
  fixture.next=()=>({...reply(),issues:reply().issues.map(row=>({...row,severity:'major',title:row.rule==='M'?'遗漏条件':'x'.repeat(50)}))});
  const aiLevels=report=>report.issues.filter(row=>!row.local).map(row=>row.severity);
  const report=await run();
  assert.deepEqual(aiLevels(report),['minor','major']);
  assert.deepEqual(report.issues.filter(row=>!row.local).map(row=>row.title),[undefined,'遗漏条件']);
  assert.match(calls[0].messages[0].content,/按实际后果分级/);
  assert.match(calls[0].messages[0].content,/直接点名对象和条件/);
  fixture.next=reply;
  assert.deepEqual(aiLevels(await run({fresh:true})),['minor','minor']);
});

test('an empty compliment on numeric conditions can be omitted without asking for another review',async t=>{
  const {fixture,calls,run}=await setup(t,'For $t>0$, the claim holds.','The claim holds for $0<t$.');
  fixture.next=()=>({checked:reply().checked,assessment:'保留了原有假设，条件没有变化。',issues:[]});
  const result=await run();
  assert.equal(result.assessment,'');
  assert.ok(result.issues.every(x=>x.local));
  assert.equal(calls.length,1);
});

test('a positive assessment stays private and separate from local differences and approved feedback',async t=>{
  const {fixture,calls,run,read,invoke}=await setup(t,'For $t>0$, the claim holds.','The claim holds for $0<t$.');
  const assessment='条件 $t>0$ 等价保留，改写自然。';
  fixture.next=()=>({checked:reply().checked,assessment,issues:[]});
  const report=await run();
  assert.equal(report.assessment,assessment);
  assert.ok(report.issues.length>0 && report.issues.every(x=>x.local));
  assert.match(calls[0].messages[0].content,/不预设有错/);
  assert.match(calls[0].messages[0].content,/无问题时 issues 为空/);
  assert.deepEqual(Object.keys(JSON.parse(calls[0].messages[1].content)),['before','after']);
  assert.equal((await run()).reused,true);
  assert.equal(calls.length,1);
  await assert.rejects(invoke('deliver',{report:report.id,confirmed:true,selected:[{id:'assessment',text:assessment}]}));
  assert.ok(!JSON.stringify(await read()).includes(assessment));
  fixture.next=()=>({assessment,checked:['M'],issues:[]});
  await assert.rejects(run({fresh:true}),/检查未完成/);
});

test('explicit OpenAI connection retains its configured review endpoint (mock transport only)',async t=>{
  const {auth,fixture,run,calls}=await setup(t);
  auth.settings.apiBase='https://api.openai.com/v1';
  fixture.next=()=>({checked:reply().checked,issues:[]});
  const result=await run({model:'gpt-4o-mini'});
  assert.equal(fixture.url,'https://api.openai.com/v1/chat/completions');
  assert.equal(calls[0].model,'gpt-4o-mini');
  assert.equal(calls[0].thinking,undefined);
  assert.equal(result.assessment,'');
});

test('readability is mandatory, exact pronoun edits retain the original referent and duplicates stay private',async t=>{
  const {run,fixture,calls}=await setup(t);
  fixture.next=()=>({checked:['T','S','M'],issues:[]});
  await assert.rejects(run(),/检查未完成/);
  assert.match(calls[0].messages[0].content,/可读性/);
  const issue={...reply().issues[0],rule:'C',state:'issue',quote:'it',reason:'Pronoun ambiguity',suggestion:'Use the wrong actor.'};
  fixture.next=()=>({...reply(),issues:[issue,{...issue,rule:'S'}]});
  const r=await run({draft:'it converges under condition A.'});
  assert.equal(r.issues.length,1);
  assert.equal(r.issues[0].state,'uncertain');
  assert.match(r.issues[0].suggestion,/The tracking error/);
  assert.doesNotMatch(r.issues[0].suggestion,/wrong actor/);
  const independent={...issue,rule:'M',quote:'guarantees',reason:'lost scope',suggestion:'Restore the premise.'};
  fixture.next=()=>({...reply(),issues:[{...issue,quote:'booster'},{...issue,quote:'booster'},independent]});
  const result=await run();
  assert.deepEqual(result.issues.map(i=>i.id),['L1',1,3]);
});

test('consented context locates the same math and labels privately without treating them as equivalent claims',async t=>{
  const {root,params,invoke,run}=await setup(t);
  await fs.writeFile(path.join(root,params.relPath),'We use condition A for PRIVATE_CONTEXT. '+before+' Next sentence.');
  const report=await run({withContext:true,locale:'zh'});
  const issue=report.issues.find(x=>x.quote==='condition A');
  assert.match(issue.reason,/前句/);
  assert.equal(issue.state,'uncertain');
  assert.doesNotMatch(JSON.stringify(issue),/PRIVATE_CONTEXT/);
  assert.doesNotMatch(JSON.stringify(await invoke('local',{locale:'zh'})),/前句/);
  const check=(from,to,neighbors)=>localFindings({before:from,after:to},[],{entries:[]},'en',neighbors).issues;
  assert.match(check('If $x>0$, P.','P.',{next:'Here $x > 0$.'})[0].reason,/next sentence/);
  assert.doesNotMatch(check('If $x>0$, P.','P.',{next:'Here $x < 0$.'})[0].reason,/next sentence/);
  const weak='The study \\cite{X} suggests this.';
  assert.equal(check(weak,'The study \\cite{X} proves this.')[0].title,'Citation wording');
  assert.deepEqual(check(weak,'The study \\cite{X} does not prove this.'),[]);
  assert.deepEqual(check(weak,'The study \\cite{X} reports this.'),[]);
});

test('changed clauses stay tied to the original action and ambiguous anchors are never inferred',()=>{
  const input={before:'We repeated the trial after the observer stopped responding. The controller remained active.',
    after:'We repeated the trial with the observer connected to the controller after it stopped responding, while the controller remained active.'};
  const issue={rule:'C',source:'after',quote:'it',reason:'Pronoun ambiguity',suggestion:'Wrong guess.'};
  const inspect=p=>consolidateIssues([issue],p,'en')[0].suggestion;
  assert.match(inspect(input),/the observer/);
  assert.equal(inspect({...input,before:input.before+' Also after the controller stopped responding.'}),issue.suggestion);
  assert.equal(inspect({...input,after:input.after.replace('stopped','started')}),issue.suggestion);
  const check=after=>localFindings({before:'The controller uses only the first two samples. Both samples are recorded after the reset.',after},[],{entries:[]},'en').issues;
  assert.match(check('After the reset, the controller uses the first two samples only.')[0].reason,/recorded/);
  assert.deepEqual(check('After the reset, both samples are recorded.'),[]);
});

const flowReply=()=>({checked:[...reply().checked,'P'],
  flow:{goal:'Private structure',role:'Present evidence',link:'Private connection',position:'wrong'},
  issues:[{rule:'P',state:'issue',source:'after',quote:'guarantees',reason:'Scope of evidence',suggestion:'Check the claim.'}]});

test('a unique claim can link meaning to paragraph evidence without replacing either finding',()=>{
  for(const [text,quote,m,p] of [
    ['Longer delays thus caused larger errors.', 'caused','A correlation became a causal claim.','The data cannot establish causation.'],
    ['The error fell at every speed.', 'every speed','The interval was widened.', 'Several speeds remain untested.'],
    ['电压在整个运行期间始终稳定。','在整个运行期间','原句只写测量时刻。','采样不足以证明全程稳定。'],
    ['The peak error fell.', 'peak error','Mean changed to peak.', 'No maximum is available, only the average.'],
  ]){
    const a={id:4,source:'after',rule:'M',quote,reason:m,suggestion:'Change the draft.'};
    const b={id:2,source:'after',rule:'P',quote:text,reason:p,suggestion:'Limit this conclusion.'};
    for(const order of [[a,b],[b,a]]){
      const rows=structuredClone(order);
      linkClaimFindings(rows,text);
      assert.deepEqual(rows,order.map(row=>row===a?{...a,relatedTo:2}:row));
      const ranked=order.map(row=>({...row,state:'issue',severity:row===a?'major':'minor'}));
      linkClaimFindings(ranked,text);
      assert.equal(ranked.find(row=>row.rule==='P').relatedTo,4);
      assert.equal(ranked.find(row=>row.rule==='M').relatedTo,undefined);
    }
  }
});

test('separate claims, ambiguous locations and non-overlapping evidence keep independent controls',()=>{
  const text='The delay caused the peak error to rise.';
  const a={id:1,source:'after',rule:'M',quote:'caused',reason:'Causal wording.',suggestion:'Check the claim.'};
  const b={...a,id:2,rule:'P',quote:text,reason:'Unsupported causation.'};
  const separate={...b,reason:'Only the mean, not the peak, was measured.'};
  for(const [draft,rows] of [
    [text,[a,separate]], [text,[a,{...b,rule:'C'}]], [text,[a,{...b,contextLimited:true}]],
    [text,[{...a,source:'before'},b]], [text,[{...a,local:true},b]],
    [text+' It caused another error.',[a,b]], [text,[a,b,{...b,id:3}]],
    [text,[a,b,{...a,id:3}]], [text,[a,{...b,quote:'peak error'}]],
    ['It caused $x$ to rise.',[a,{...b,quote:'It caused $x$ to rise.'}]],
    [text+' Noise fell.',[a,{...b,quote:text+' Noise fell.'}]],
  ]){
    const copy=structuredClone(rows);
    linkClaimFindings(copy,draft);
    assert.deepEqual(copy,rows);
  }
  assert.deepEqual(consolidateIssues([a,separate],{after:text},'en'),[a,separate]);
});

test('linked evidence retains separate IDs through reuse and approval of the secondary finding alone',async t=>{
  const [,left,source,right,,draft]=paragraphPairs[0];
  const {root,params,fixture,run,invoke,read,calls}=await setup(t,source,draft);
  await fs.writeFile(path.join(root,params.relPath),[left,source,right].join(' '));
  fixture.next=()=>({...flowReply(),issues:[
    {...flowReply().issues[0],rule:'M',quote:'caused',reason:'New causal claim.',suggestion:'Restore association.'},
    {...flowReply().issues[0],quote:draft,reason:'No evidence of causation.',suggestion:'Check confounders.'}
  ]});
  const opts={paragraph:true,locale:'en'};
  const report=await run(opts);
  const alt=report.issues.find(x=>x.rule==='M' && !x.local);
  const main=report.issues.find(x=>x.rule==='P');
  assert.equal(alt.relatedTo,main.id);
  assert.notEqual(main.id,alt.id);
  assert.deepEqual((await run(opts)).issues,report.issues);
  assert.equal(calls.length,1);
  assert.equal((await read()).note,'Author note');
  await invoke('deliver',{...opts,confirmed:true,report:report.id,selected:[{id:alt.id,text:'Restore association.'}]});
  const note=(await read()).note;
  assert.match(note,/Restore association/);
  assert.doesNotMatch(note,/Check confounders|No evidence|Private connection|New causal/);
});

test('paired multi-sentence reviews keep one stable prefix, exact context and independent reports',async t=>{
  const opts={paragraph:true};
  const prefixes=new Set();
  for(const [,left,source,right,normal,changed] of [...paragraphPairs,...independentPairs]){
    const {root,params,fixture,run,calls}=await setup(t,source,normal);
    fixture.next=()=>({...flowReply(),issues:[]});
    await fs.writeFile(path.join(root,params.relPath),[left,source,right].join(' '));
    const a=await run(opts);
    const b=await run({...opts,draft:changed});
    assert.notEqual(a.id,b.id);
    assert.equal((await run(opts)).id,a.id);
    assert.equal(calls.length,2);
    for(const c of calls)prefixes.add(c.messages[0].content);
    const sent=calls.map(c=>JSON.parse(c.messages.at(-1).content));
    assert.deepEqual(sent.map(s=>s.before),[source,source]);
    assert.deepEqual(sent.map(s=>s.after),[normal,changed]);
    for(const s of sent)assert.deepEqual(s.paragraph,{position:'middle',left,right});
  }
  assert.equal(prefixes.size,1);
});

test('paragraph review catches an unsupported contrast even with a silent reviewer, without flagging a real contrast',async t=>{
  const {root,params,run,fixture}=await setup(t);
  const doc=path.join(root,params.relPath);
  const draft='In contrast, our method requires velocity measurements.';
  fixture.next=()=>({...flowReply(),issues:[]});
  const check=async(left,after=draft)=>{
    await fs.writeFile(doc,[left,before].filter(Boolean).join(' '));
    return run({draft:after,paragraph:true,locale:'en'});
  };
  const left='The baseline requires velocity measurements.';
  const report=await check(left);
  const hit=report.issues.find(x=>x.rule==='P');
  assert.equal(hit.local,true);
  assert.equal(hit.state,'uncertain');
  assert.equal(hit.quote,draft);
  assert.equal(report.flow.link,hit.reason);
  assert.doesNotMatch(hit.suggestion,/baseline|velocity measurements/);
  for(const sentence of [
    'The baseline uses position measurements alone.',
    'The baseline does not require velocity measurements.',
    'The baseline requires position measurements.',
    'Only the baseline requires velocity measurements.',
    'The baseline requires velocity measurements during calibration.',
    'The baseline requires velocity measurements. Its reference signal is fixed.',
  ])assert.equal((await check(sentence)).issues.some(x=>x.rule==='P'),false,sentence);
  const whole=await check('','The reference controller needs a torque sensor. By contrast, our design requires a torque sensor.');
  assert.equal(whole.flow.position,'whole');
  assert.equal(whole.issues.find(x=>x.rule==='P').quote,'By contrast, our design requires a torque sensor.');
  fixture.next=()=>({...flowReply(),issues:[{...flowReply().issues[0],quote:'In contrast',reason:'The contrast is unsupported.'}]});
  const matched=await check('The old design needs velocity measurements.');
  assert.deepEqual(matched.issues.filter(x=>x.rule==='P').map(x=>x.id),[1]);
});

test('paragraph scope notes use both sides and compare each label without mistaking metadata for prose',()=>{
  const scope={left:'Assumption 2 is used. Suppose $k > 0$.',right:'Recall condition B. Here $h=1$.',position:'Condition A'};
  const {issues}=localFindings({before:'Condition A and condition B imply $k>0$ and $h=1$ under Assumption 2. Recall condition B.',
    after:'Both bounds hold.'},[],{entries:[]},'zh',scope);
  assert.equal(issues.length,4);
  assert.match(issues[0].reason,/k>0.*本段上文.*h=1.*本段下文/);
  assert.match(issues[1].reason,/未找到/);
  assert.match(issues[2].reason,/本段下文/);
  assert.match(issues[3].reason,/本段上文/);
  assert.doesNotMatch(JSON.stringify(issues),/Recall|Suppose/);
});

test('consented paragraph checks can find a condition outside the nearest sentence without contaminating other reports',async t=>{
  const {root,params,invoke,run,fixture,calls}=await setup(t);
  const doc=path.join(root,params.relPath);
  await fs.writeFile(doc,'PRIVATE_LEAD uses condition A. The reference is fixed. '+before+' It is then used.');
  const local=await invoke('local');
  fixture.next=()=>({...flowReply(),issues:[reply().issues[1]]});
  const report=await run({paragraph:true,localReport:local.id,locale:undefined});
  const items=report.issues.filter(x=>x.quote==='condition A');
  assert.equal(items.length,1);
  assert.equal(items[0].state,'uncertain');
  assert.match(items[0].reason,/本段上文/);
  assert.match(items[0].suggestion,/仅当.*PRIVATE_SCOPE/);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE_LEAD/);
  assert.deepEqual(await invoke('local'),{...local,reused:true});
  fixture.next=reply;
  const plain=await run({});
  assert.doesNotMatch(JSON.stringify([plain,calls.at(-1)]),/本段上文|PRIVATE_LEAD/);
});

test('explicit Chinese durations give a local comparison only for matching labels, metrics and units',async t=>{
  const [,left,source,right,normal,changed]=independentPairs.find(x=>x[0]==='latency');
  const {root,params,fixture,run,invoke,read}=await setup(t,source,normal);
  const doc=path.join(root,params.relPath);
  const check=async (draft,lead=left)=>{
    await fs.writeFile(doc,[lead,source,right].join(' '));
    return run({paragraph:true,draft});
  };
  fixture.next=()=>({...flowReply(),issues:[]});
  const reversed=normal.replace('更短','更长');
  for(const [text,lead] of [
    [normal],[changed],[normal.replace('甲','乙').replace('更短','更长')],
    [reversed,left.replace('9 ms','9 s')],[reversed,left.replace('6 ms','约 6 ms')],
    [reversed,left+'另有一组数据。'],[reversed,left+left],[reversed,left.replace('乙','甲')],[reversed,left.slice(0,-1)+'？'],
    [reversed.replace('甲','A')],[reversed.replace('更长','并非更长')],[reversed+'其他结果尚不确定。']
  ]){
    const report=await check(text,lead);
    assert.equal(report.flow.comparison,undefined);
    assert.ok(!report.issues.some(x=>x.rule==='P'));
  }
  const bad=await check(reversed);
  assert.equal(bad.flow.comparison,'平均时延 · 甲 6 ms < 乙 9 ms');
  assert.equal(bad.issues.find(x=>x.id==='P-order').quote,reversed);
  assert.equal((await check('方法 B 的响应时间更短。','方法 A 和方法 B 的响应时间分别为 1.2 秒和 1.5 秒。')).flow.comparison,
    '响应时间 · A 1.2 秒 < B 1.5 秒');
  await fs.writeFile(doc,[left,source,right].join(' '));
  fixture.next=()=>({...flowReply(),issues:[{...flowReply().issues[0],rule:'M',quote:normal,reason:'长短方向需改动。',suggestion:'调整表述。'}]});
  const result=await run({paragraph:true,fresh:true});
  assert.equal(result.flow.comparison,bad.flow.comparison);
  const opinion=result.issues.find(x=>!x.local && x.rule==='M');
  assert.equal(opinion.state,'uncertain');
  await invoke('deliver',{paragraph:true,confirmed:true,report:result.id,selected:[{id:opinion.id,text:'检查表述。'}]});
  const note=(await read()).note;
  assert.match(note,/检查表述/);
  assert.doesNotMatch(note,/6 ms|9 ms|长短方向/);
});

test('paragraph review verifies ordinal timing direction without comparing different units or negations',async t=>{
  const {root,params,run,fixture,calls}=await setup(t);
  const doc=path.join(root,params.relPath);
  const lead='The first observer reaches the target in 2 s. The second requires 5 s. ';
  fixture.next=()=>({...flowReply(),issues:[]});
  const check=async (draft,left=lead)=>{
    await fs.writeFile(doc,left+before);
    return run({paragraph:true,draft,locale:'en'});
  };
  const bad='The second observer thus reaches the target sooner.';
  const report=await check(bad);
  assert.equal(report.issues.find(x=>x.rule==='P').local,true);
  assert.match(report.flow.link,/2 s and 5 s/);
  assert.equal(report.flow.position,'end');
  for(const [draft,left] of [
    [bad.replace('sooner','later')],[bad.replace('sooner','no sooner')],
    [bad,lead.replace('5 s','5 ms')],[bad,lead.replace('5 s','1.5 s')],
    [bad,lead.replace('5 s','at least 5 s')]
  ])assert.equal((await check(draft,left)).issues.some(x=>x.rule==='P'),false);
  await fs.writeFile(doc,lead+before);
  fixture.next=()=>({...flowReply(),issues:[{...flowReply().issues[0],quote:'sooner',
    suggestion:'Use the original: The second observer is faster.'}]});
  const revised=await run({paragraph:true,draft:bad,locale:'en',fresh:true});
  const finding=revised.issues.find(x=>x.rule==='P');
  assert.equal(finding.state,'uncertain');
  assert.doesNotMatch(finding.suggestion,/is faster/);
  fixture.next=()=>({...flowReply(),issues:[{...flowReply().issues[0],quote:'sooner',
    suggestion:'The first observer is faster. Or restore the original: The second observer is faster.'}]});
  const alternative=await run({paragraph:true,draft:bad,locale:'en',fresh:true});
  assert.doesNotMatch(alternative.issues.find(x=>x.rule==='P').suggestion,/second observer is faster/);
  assert.equal(calls.length,8);
  assert.equal(new Set(calls.map(x=>x.messages[0].content)).size,1);
});

test('matched paragraphs retain the same isolated edit and distinct adjacent evidence, including cached rechecks',async t=>{
  const {root,params,run,fixture,calls}=await setup(t);
  const doc=path.join(root,params.relPath);
  const opts={paragraph:true};
  fixture.next=flowReply;
  for(const sample of transitions){
    const material=kind=>[sample.previous||sample[kind],before,sample.next||sample[kind]].join('\n\n');
    await fs.writeFile(doc,material('supported'));
    const isolated=await run(opts);
    const problem=isolated.issues.find(x=>x.rule==='P');
    assert.equal(problem.contextLimited,true);
    assert.equal(problem.state,'uncertain');
    const full={...opts,bridge:true};
    const connected=await run(full);
    assert.equal(connected.issues.find(x=>x.rule==='P').state,'issue');
    assert.ok(!connected.issues.some(x=>x.contextLimited));
    assert.equal((await run(full)).reused,true);
    await fs.writeFile(doc,material('gap'));
    const changed=await run(full);
    assert.notEqual(changed.id,connected.id);
    const sent=calls.slice(-2).map(c=>JSON.parse(c.messages.at(-1).content));
    assert.deepEqual(sent.map(b=>b.after),[after,after]);
    assert.deepEqual(sent.map(b=>b.paragraph.adjacent),['supported','gap'].map(k=>({
      previous:sample.previous||sample[k],next:sample.next||sample[k]
    })));
  }
  await fs.writeFile(doc,before);
  const multi=await run({...opts,draft:'A booster guarantees convergence. It acts twice.'});
  assert.ok(!multi.issues.some(x=>x.contextLimited));
});

test('adjacent paragraphs require separate consent and bind the full request, report and batch handoff',async t=>{
  const {root,params,fixture,calls,run,invoke,read}=await setup(t);
  const doc=path.join(root,params.relPath);
  const text=['Far earlier.','A'.repeat(1010)+' Previous result.','B'.repeat(1200)+' '+before+' '+'C'.repeat(1200)+'.',
    'D'.repeat(1010)+' Next implications.','Far later.'].join('\n\n');
  await fs.writeFile(doc,text);
  fixture.next=flowReply;
  const opts={paragraph:true,bridge:true};
  const plain=await run({paragraph:true});
  assert.doesNotMatch(JSON.stringify(calls[0]),/Previous result|Next implications|adjacent/);
  const preview=await invoke('preview',opts);
  assert.equal(preview.cached,false);
  assert.match(preview.paragraph.adjacent.previous,/Previous result/);
  assert.match(preview.paragraph.adjacent.next,/Next implications/);
  await assert.rejects(invoke('preview',{bridge:true}));
  await assert.rejects(invoke('run',{paragraph:true,ticket:preview.ticket,confirmed:true}));
  await fs.writeFile(doc,text.replace('Previous','New'));
  await assert.rejects(invoke('run',{...opts,ticket:preview.ticket,confirmed:true}));
  assert.equal(calls.length,1);
  await fs.writeFile(doc,text);
  const report=await run(opts);
  assert.notEqual(report.id,plain.id);
  assert.equal(report.flow.bridge,true);
  assert.equal((await run(opts)).reused,true);
  const body=calls[1].messages.at(-1).content;
  assert.ok(body.length>4000);
  assert.deepEqual(JSON.parse(body).paragraph,preview.paragraph);
  assert.doesNotMatch(body,/Far earlier|Far later/);
  assert.equal((await invoke('stats',{details:true})).contexts.bridge.completed,1);
  const row={...params,...opts,report:report.id,selected:[{id:1,text:'Only this note.'}]};
  await assert.rejects(invoke('deliver',{...row,bridge:false,confirmed:true}));
  const rows=[row];
  const {ticket}=await invoke('batchPreview',{rows});
  await fs.writeFile(doc,text.replace('Next','Last'));
  await assert.rejects(invoke('batchDeliver',{ticket,rows,confirmed:true}));
  await fs.writeFile(doc,text);
  await invoke('batchDeliver',{ticket,rows,confirmed:true});
  assert.match((await read()).note,/Only this note/);
  assert.doesNotMatch((await read()).note,/Previous result|Next implications/);
  assert.equal(calls.length,2);
});

test('paragraph transitions stop at headings, unsafe blocks, and long adjacent paragraphs without skipping ahead',async t=>{
  const {root,params,invoke,calls}=await setup(t);
  const doc=path.join(root,params.relPath),opt={paragraph:true,bridge:true};
  for(const item of ['\\section{Secret}','\\begin{proof}','\\input{Private}','% Note','x'.repeat(1101),'x $y','\\[x\\]',
    'Note. %\\par HIDDEN','Line.\\\\% Private','Line.\\\\%\\par Private']){
    await fs.writeFile(doc,['Private.',item,before,item,'Private later.'].join('\n\n'));
    await assert.rejects(invoke('preview',opt),/相邻/);
  }
  await fs.writeFile(doc,'Other.\n\\section{Hidden}\n'+before+'\n\nNext paragraph.\n\\section{Hidden2}\nOther.');
  assert.deepEqual((await invoke('preview',opt)).paragraph.adjacent,{next:'Next paragraph.'});
  await fs.writeFile(doc,'Increase by 5\\%.\\par '+before+'\n\nNext. %\\par Private.');
  assert.deepEqual((await invoke('preview',opt)).paragraph.adjacent,{previous:'Increase by 5\\%.'});
  assert.equal(calls.length,0);
});

test('paragraph response and single handoff expire if context changes in flight',async t=>{
  const {root,params,invoke,run,read,fixture}=await setup(t);
  const doc=path.join(root,params.relPath);
  const opt={paragraph:true};
  const change=()=>fs.writeFile(doc,before+' A new conclusion.');
  fixture.next=async()=>{await change();return flowReply();};
  await assert.rejects(run(opt),/过期/);
  fixture.next=flowReply;
  const report=await run(opt);
  const share={...opt,confirmed:true,report:report.id,selected:[{id:1,text:'Revise the claim.'}]};
  await fs.writeFile(doc,before+' Other ending.');
  await assert.rejects(invoke('deliver',share),/过期/);
  await change();
  await invoke('deliver',share);
  const note=(await read()).note;
  assert.match(note,/Revise the claim/);
  assert.doesNotMatch(note,/Private structure|new conclusion|Private connection/);
});

test('paragraph checks preview only the current paragraph and bind cache, opt-in and approval to that context',async t=>{
  const {root,params,invoke,run,calls,fixture,read}=await setup(t);
  const doc=path.join(root,params.relPath);
  const text='\\section{Private section}\nFirst premise. Next step. '+before+' Implication. End.\n\nOther paragraph.';
  await fs.writeFile(doc,text);
  const opt={paragraph:true,locale:'zh'};
  const preview=await invoke('preview',opt);
  assert.deepEqual(preview.paragraph,{left:'First premise. Next step.',right:'Implication. End.',position:'middle'});
  assert.equal(preview.paragraphDraft,after);
  assert.equal(calls.length,0);
  await assert.rejects(invoke('run',{locale:'zh',confirmed:true,ticket:preview.ticket}),/过期/);
  await assert.rejects(invoke('preview',{...opt,withContext:true}));
  await fs.writeFile(doc,text.replace('First','Changed'));
  await assert.rejects(invoke('run',{...opt,confirmed:true,ticket:preview.ticket}),/过期/);
  assert.equal(calls.length,0);
  await fs.writeFile(doc,text);
  await run({locale:'zh'});
  assert.doesNotMatch(JSON.stringify(calls[0]),/First premise|Implication|paragraph/);
  fixture.next=flowReply;
  const report=await run(opt);
  assert.equal(report.flow.position,'middle');
  assert.equal(report.flow.role,'Present evidence');
  // Empirical scope guidance belongs to the shared paragraph prefix only.
  assert.doesNotMatch(calls[0].messages[0].content,/实测结论/);
  assert.match(calls[1].messages[0].content,/实测结论/);
  assert.match(calls[1].messages[0].content,/采样.*全程/);
  assert.match(calls[1].messages[0].content,/相关.*致因/);
  assert.doesNotMatch(calls[1].messages[0].content,/First premise|Next step|Implication/);
  assert.deepEqual(JSON.parse(calls[1].messages.at(-1).content).paragraph,preview.paragraph);
  assert.doesNotMatch(JSON.stringify(calls[1]),/Private section|Other paragraph/);
  assert.equal((await run(opt)).reused,true);
  assert.equal(calls.length,2);
  const rows=[{...params,...opt,report:report.id,selected:[{id:1,text:'Author-approved.'}]}];
  const {ticket}=await invoke('batchPreview',{locale:'zh',rows});
  await fs.writeFile(doc,text.replace('End.','New ending.'));
  await assert.rejects(invoke('batchDeliver',{locale:'zh',ticket,rows,confirmed:true}));
  await fs.writeFile(doc,text);
  const ok=await invoke('batchPreview',{locale:'zh',rows});
  await invoke('batchDeliver',{locale:'zh',ticket:ok.ticket,rows,confirmed:true});
  const note=(await read()).note;
  assert.match(note,/Author-approved/);
  assert.doesNotMatch(note,/Private|First premise|Implication|Scope of evidence/);
});

test('paragraph checks distinguish start, end and whole, refuse unsafe or partial context and fabricated findings',async t=>{
  const {root,params,invoke,run,calls,fixture}=await setup(t);
  const doc=path.join(root,params.relPath);
  const opt={paragraph:true};
  for(const [text,position] of [
    [before+' Next sentence.','start'], ['Previous. '+before,'end'],
    ['\\begin{document}\n'+before+'\n\\end{document}','whole'],
    ['Private.\\par '+before+'\\par Private.','whole'],
    [before+' Changes by 1\\%.','start']
  ]){
    await fs.writeFile(doc,text);
    const {paragraph}=await invoke('preview',opt);
    assert.equal(paragraph.position,position);
    assert.doesNotMatch(JSON.stringify(paragraph),/Private/);
  }
  for(const suffix of [' % PRIVATE',' \\footnote{PRIVATE}','\n\\input{private}', ' '+'z'.repeat(3201),' '+before]){
    await fs.writeFile(doc,before+suffix);
    await assert.rejects(invoke('preview',opt));
  }
  assert.equal(calls.length,0);
  await fs.writeFile(doc,'Unrelated. '+before);
  fixture.next=()=>({...flowReply(),flow:undefined});
  await assert.rejects(run(opt),/段落分析不完整/);
  fixture.next=()=>({...flowReply(),issues:[{...flowReply().issues[0],quote:'Unrelated'}]});
  await assert.rejects(run(opt),/不完整/);
  fixture.next=()=>({...flowReply(),checked:reply().checked});
  await assert.rejects(run(opt),/不完整/);
  assert.equal(calls.length,3);
});

test('file change paragraph mode uses just the selected body, including for a new paragraph',async t=>{
  const {part,ask,scan,calls,fixture,revised}=await fileFixture(t);
  await fs.writeFile(part,revised+'\n\nA booster guarantees a second result.');
  const added=(await scan()).rows.find(r=>r.added);
  const params={...added,paragraph:true};
  const preview=await ask('preview',params);
  assert.equal(preview.paragraph.position,'whole');
  fixture.next=flowReply;
  const result=await ask('run',{...params,ticket:preview.ticket,confirmed:true});
  assert.equal(result.flow.position,'whole');
  assert.equal(calls.length,1);
  assert.ok(!JSON.stringify(calls).includes(revised));
});

test('context preview binds exact neighbors, preserves isolated checks and never sends unconfirmed edits',async t=>{
  const {root,params,invoke,run,calls,read}=await setup(t);
  const doc=path.join(root,params.relPath);
  const text='Far away. Previous sentence. '+before+' Next sentence. Remote detail.';
  await fs.writeFile(doc,text);
  const opt={withContext:true,locale:'zh'};
  const preview=await invoke('preview',opt);
  assert.deepEqual(preview.neighbors,{previous:'Previous sentence.',next:'Next sentence.'});
  assert.equal(calls.length,0);
  await assert.rejects(invoke('run',{ticket:preview.ticket,confirmed:true}),/过期/);
  await fs.writeFile(doc,text.replace('Previous','Modified'));
  await assert.rejects(invoke('run',{ticket:preview.ticket,confirmed:true,...opt}),/过期/);
  assert.equal(calls.length,0);
  await fs.writeFile(doc,text);
  const plain=await run();
  assert.doesNotMatch(JSON.stringify(calls[0]),/Previous|Next sentence/);
  const report=await run(opt);
  assert.notEqual(plain.id,report.id);
  assert.equal(report.withContext,true);
  const sent=JSON.parse(calls[1].messages.at(-1).content);
  assert.deepEqual(sent.neighbors,preview.neighbors);
  assert.doesNotMatch(JSON.stringify(sent),/Far away|Remote detail/);
  assert.equal((await run(opt)).reused,true);
  assert.equal(calls.length,2);
  await invoke('rate',{report:report.id,tag:'helpful',enabled:true});
  const byContext=(await invoke('stats',{details:true})).contexts;
  assert.equal(byContext.neighbors.helpful,1);
  assert.equal(byContext.draft.rated,0);
  assert.equal(byContext.paragraph,undefined);
  const rows=[{...params,...opt,report:report.id,selected:[{id:2,text:'Author selection.'}]}];
  const {ticket}=await invoke('batchPreview',{rows,locale:'zh'});
  await fs.writeFile(doc,text.replace('Next','Changed'));
  await assert.rejects(invoke('batchDeliver',{rows,ticket,locale:'zh',confirmed:true}));
  await fs.writeFile(doc,text);
  const ok=await invoke('batchPreview',{rows,locale:'zh'});
  await invoke('batchDeliver',{rows,ticket:ok.ticket,locale:'zh',confirmed:true});
  const note=(await read()).note;
  assert.match(note,/Author selection/);
  assert.doesNotMatch(note,/Previous|Next sentence/);
});

test('neighbors refuse comments, paragraph breaks, duplicate targets, commands and long adjacent text',async t=>{
  const {root,params,invoke,calls}=await setup(t);
  for(const text of [
    'Hidden.\n\n'+before+'\n\nSeparate.', 'Private. '+before+' '+before,
    'Hidden % fragment. More private.\n'+before, 'Hidden % private.\n'+before+' \\input{something}.', 'x'.repeat(400)+'. '+before+' '+ 'y'.repeat(400)+'.',
  ]){
    await fs.writeFile(path.join(root,params.relPath),text);
    await assert.rejects(invoke('preview',{withContext:true}));
  }
  assert.equal(calls.length,0);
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
  const details=await invoke('stats',{details:true});
  assert.equal(details.groups.manual.completed,3);
  assert.ok(details.cost.min>0 && details.cost.max>=details.cost.min);
  assert.doesNotMatch(JSON.stringify(details),/PRIVATE_|mock-only|booster/);
  assert.notEqual((await run({fresh:true})).id,a.id);
});

test('ratings are explicit, reversible and limited to the original session, account, model and report',async t=>{
  const {invoke,run,root,file,params,checker,auth,calls,fixture}=await setup(t);
  const previous=await fs.readFile(file,'utf8');
  const local=await invoke('local');
  const a=await run();
  const option={op:'rate',model:params.model,report:a.id,tag:'helpful',enabled:true};
  const rate=(patch={})=>checker.run(root,{...option,...patch});
  const stats=()=>invoke('stats',{details:true});
  assert.equal((await stats()).rated,0);
  for (const change of [{model:'different'},{report:local.id},{report:'bad'},{tag:'PRIVATE_FREE_TEXT'},
      {tag:'requests'},{enabled:'false'}]) await assert.rejects(rate(change));
  await assert.rejects(checker.run(path.join(root,'other'),option));
  auth.keyInfo.key='different';
  await assert.rejects(rate());
  assert.deepEqual(await stats(),{});
  auth.keyInfo.key='mock-only';
  await Promise.all([rate(),rate()]);
  assert.deepEqual((await rate({tag:'falseAlarm'})).ratings,['helpful','falseAlarm']);
  assert.deepEqual((await run()).ratings,['helpful','falseAlarm']);
  const details=await stats();
  for(const group of [details,details.groups.manual,details.kinds.basic,details.contexts.draft]) {
    assert.deepEqual([group.completed,group.rated,group.helpful,group.falseAlarm,group.missed],[1,1,1,1,0]);
    assert.equal(group.forwarded,0);
  }
  assert.equal(calls.length,1);
  assert.doesNotMatch(JSON.stringify(details),/PRIVATE_|mock-only|booster/);
  assert.ok(!JSON.stringify(details).includes(a.id));
  await rate({enabled:false});
  assert.equal((await stats()).rated,1);
  await rate({tag:'falseAlarm',enabled:false});
  assert.equal((await stats()).rated,0);
  await rate({tag:'missed'});
  const fresh=await run({fresh:true});
  assert.equal(fresh.ratings,undefined);
  await assert.rejects(rate());
  fixture.next=()=>({...flowReply(),issues:[]});
  const draft='Under condition A, the tracking error converges.';
  const clean=await run({paragraph:true,draft});
  assert.deepEqual(clean.issues,[]);
  await rate({report:clean.id,tag:'missed'});
  const updated=await stats();
  assert.equal(updated.contexts.paragraph.missed,1);
  assert.equal(updated.contexts.draft.missed,1);
  assert.equal(updated.rated,2);
  assert.equal(updated.completed,3);
  assert.equal(calls.length,3);
  assert.doesNotMatch(JSON.stringify(calls),/ratings|helpful|falseAlarm|missed/);
  assert.equal(await fs.readFile(file,'utf8'),previous);
  assert.deepEqual(await authorWritingFeedback(root),[]);
  await invoke('clear');
  assert.deepEqual(await stats(),{});
  await assert.rejects(rate({report:clean.id}));
});

test('no shared findings until explicit approval, exact selected comment once, no preference learning',async t=>{
  const {root,read,file,invoke,run,calls}=await setup(t);
  const previous=await fs.readFile(file,'utf8');
  const {id}=await run();
  await invoke('rate',{report:id,tag:'falseAlarm',enabled:true});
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
    if ((await fs.stat(name)).isFile()) assert.doesNotMatch(await fs.readFile(name,'utf8'),/PRIVATE_|falseAlarm|ratings/);
  }
  assert.equal((await deliver()).duplicate,true);
  const metrics=await invoke('stats',{details:true});
  assert.equal(metrics.forwarded,1);
  assert.equal(metrics.contexts.draft.forwarded,1);
  assert.equal(metrics.falseAlarm,1);
  await assert.rejects(invoke('rate',{report:id,tag:'helpful',enabled:true}));
  assert.equal(metrics.groups.manual.findings,2);
});

test('ignored rules, mandatory coverage, credential switch and stale snapshots',async t=>{
  const {root,read,run,invoke,fixture,auth,calls}=await setup(t);
  await writingFeedback(root,{action:'save',scope:'proof',text:'HIDDEN_PROOF'});
  await writingFeedback(root,{action:'save',scope:'project',text:'REQUIRED_STYLE',audit:true},true);
  await assert.rejects(run(),/检查未完成/);
  assert.doesNotMatch(JSON.stringify(calls),/HIDDEN_PROOF/);
  assert.match(JSON.stringify(calls),/REQUIRED_STYLE/);
  fixture.next=()=>({...reply(),checked:['T','S','C','M','R1']});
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

test('missing source requires an unambiguous exact quote and never triggers a second call',async t=>{
  const {fixture,run,calls}=await setup(t);
  fixture.next=()=>{
    const r=reply();
    for (const issue of r.issues) delete issue.source;
    return r;
  };
  const report=await run();
  assert.deepEqual(report.issues.map(x=>x.source),['after','before']);
  assert.ok((await run()).reused);
  assert.equal(calls.length,1);
  for(const [quote,source,draft] of [
    ['conver',undefined,after], ['invented',undefined,after], ['booster',undefined,after+' booster'],
    ['booster','before',after], ['booster',null,after], ['booster','AFTER',after],
  ]) {
    fixture.next=()=>({...reply(),issues:[{...reply().issues[0],source,quote}]});
    await assert.rejects(run({draft,fresh:true}),/检查未完成/);
  }
  assert.equal(calls.length,7);
});

test('no silent retry or invalid cache on errors, quote mismatch, edited draft and cleared session',async t=>{
  const {run,invoke,calls,fixture,checker,root}=await setup(t);
  fixture.next=()=>new Response('unsupported response_format',{status:400});
  await assert.rejects(run(),/检查未完成/);
  assert.equal(calls.length,1);
  fixture.next=()=>{const r=reply();r.issues[0].quote='fictitious';return r;};
  await assert.rejects(run(),/检查未完成/);
  const failed=await invoke('stats',{details:true});
  assert.equal(failed.groups.manual.failed,2);
  assert.equal(failed.priced,1);
  assert.equal(failed.cost,null);
  assert.equal(failed.measured,1);
  fixture.next=reply;
  const draft=after+' New.';
  const report=await run({draft});
  await assert.rejects(invoke('deliver',{report:report.id,draft,confirmed:true,selected:[{id:1,text:'A'}]}));
  fixture.next=()=>{checker.clear(root);return reply();};
  await assert.rejects(run(),/过期/);
  fixture.next=()=>({checked:reply().checked,issues:[]});
  assert.deepEqual((await run()).issues.map(x=>x.quote),['condition A']);
  assert.equal(calls.length,5);
});

test('a view-only ticket cannot spend after an expired result and an in-flight edit invalidates findings',async t=>{
  const {run,invoke,fixture,file,calls}=await setup(t);
  const result=await run();
  const now=Date.now;
  try {
    Date.now=()=>now()+20*60*1000;
    const {ticket,cached}=await invoke('preview');
    assert.equal(cached,true);
    Date.now=()=>now()+31*60*1000;
    await assert.rejects(invoke('run',{ticket,confirmed:true}),/过期/);
    await assert.rejects(invoke('rate',{report:result.id,tag:'missed',enabled:true}),/过期/);
    assert.equal((await invoke('stats',{details:true})).rated,0);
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
  const scan=()=>rpc('writingGuide',{projectRoot:root,op:'scan'});
  assert.equal((await check({op:'preview'})).error.code,'TOKEN_MISSING');
  assert.equal((await scan()).error.code,'TOKEN_MISSING');
  token=(await rpc('ping',{})).data.token;
  assert.equal((await check({op:'preview'})).error.code,'WRITING_PROJECT');
  assert.equal((await scan()).error.code,'WRITING_PROJECT');
  const projectRoot=(await rpc('openProject',{path:root})).data.root;
  await fs.writeFile(path.join(root,'WRITING_GUIDE.md'),'# Style\n- Use established terms.');
  assert.ok((await scan()).data.docs.some(d=>d.name==='WRITING_GUIDE.md'));
  const preview=await check({op:'preview',projectRoot});
  assert.ok(preview.data?.ticket,JSON.stringify(preview.error));
  assert.equal(calls.length,0);
  const result=await check({op:'run',projectRoot,ticket:preview.data.ticket,confirmed:true});
  assert.equal(result.data?.issues.length,2,JSON.stringify(result.error));
  const rating={op:'rate',projectRoot,model:params.model,report:result.data.id,tag:'helpful',enabled:true};
  assert.deepEqual((await rpc('writingCheck',rating)).data,{ratings:['helpful']});
  token='';
  assert.equal((await rpc('writingCheck',{...rating,enabled:false})).error.code,'TOKEN_MISSING');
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
  assert.equal(result.issues.find(x=>x.rule==='T').suggestion,'PRIVATE_TERM');
  await invoke('rate',{report:result.id,tag:'helpful',enabled:true});
  assert.equal((await invoke('stats',{details:true})).groups.auto.helpful,1);
  assert.deepEqual((await invoke('autoView',{nonce,proposalVersion,locale:'zh'})).result.ratings,['helpful']);
  assert.equal(await fs.readFile(file,'utf8'),snapshot);
  assert.deepEqual(await pendingWritingAnnotations(root,params.relPath),[]);
  const approved={proposalVersion,locale:'zh',report:result.id,selected:[{id:2,text:'Restore condition A.'}]};
  await assert.rejects(invoke('deliver',approved));
  await invoke('deliver',{...approved,confirmed:true});
  const pending=await pendingWritingAnnotations(root,params.relPath);
  assert.match(JSON.stringify(pending),/Restore condition A/);
  assert.doesNotMatch(JSON.stringify(pending),/PRIVATE_|helpful|ratings/);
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
  assert.equal((await invoke('stats',{details:true})).groups.auto.requests,2);
  assert.equal((await read()).status,'replied');
});

test('auto groups stable rule prefixes, reserves daily quota across sessions and skips manual edits',async t=>{
  const {start,invoke,pulse,change,calls,settle,root,fixture}=await autoFixture(t);
  await writingFeedback(root,{action:'save',scope:'proof',text:'Proof only'});
  fixture.next=()=>({checked:JSON.stringify(calls.at(-1)).includes('Proof only')?['T','S','C','M','R1']:['T','S','C','M'],issues:[]});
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
  for(const call of calls)assert.deepEqual(Object.keys(JSON.parse(call.messages.at(-1).content)).sort(),['after','before']);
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
  assert.equal((await invoke('stats',{details:true})).kinds.sources.completed,1);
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
