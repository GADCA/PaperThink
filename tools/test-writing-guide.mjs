import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createGuideReview} from '../lib/host/writing-guide.js';
import {writingFeedback,applicableRules} from '../lib/host/writing-feedback.js';
import {prepareRules} from '../lib/host/pa-writing.js';
import {__setFetchImpl,__resetForTests,buildChatMessages} from '../lib/host/chat.js';

const name='WRITING_GUIDE.md',model='deepseek-flash';
const original=['# Rules','- Use clear and concise wording everywhere.','- Avoid slang.','- Avoid slang.',
  '- Prefer standard terms.','- Prefer established terminology.','## Results','- Preserve $r=3$ in this condition.',
  '| Ref | Data |','```','do not touch','```','- Avoid slang.',''].join('\r\n');
const shorter='- Use clear wording.';
const proposal=(line,kind,text,ref='')=>({line,kind,text,ref,reason:'Test reason.'});
const edits=[proposal(2,'shorten',shorter),proposal(4,'duplicate','','M:3'),
  proposal(6,'merge','- Prefer established terms.','M:5')];

async function setup(t){
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'pt-guide-'));
  const root=path.join(temp,'project');
  await fs.mkdir(root);
  process.env.PAPERTHINK_HOME=path.join(temp,'prefs');
  process.env.PAPERREAD_DISABLE_STATS='1';
  t.after(async()=>{__resetForTests();await fs.rm(temp,{recursive:true,force:true});});
  const file=path.join(root,name);
  await fs.writeFile(file,'\uFEFF'+original);
  const ref='ORTEGA_STYLE_GUIDE.md';
  await fs.writeFile(path.join(root,ref),'# Style\n- Use informal language. PRIVATE_REFERENCE');
  await fs.writeFile(path.join(root,'GLOSSARY.md'),'PRIVATE_GLOSSARY');
  await fs.writeFile(path.join(root,'AGENTS.md'),'PRIVATE_AGENT');
  await fs.writeFile(path.join(root,'main.tex'),'PRIVATE_PAPER');
  const calls=[],fixture={answer:()=>({edits})};
  __setFetchImpl(async(url,options)=>{
    const req=JSON.parse(options.body);
    calls.push(req);
    const answer=await fixture.answer();
    return Response.json({model,choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]});
  });
  const auth={settings:{apiBase:'https://api.deepseek.com'},keyInfo:{key:'test-only'}};
  const service=createGuideReview({connect:async()=>auth});
  const run=(op,o={})=>service.run(root,{op,name,...o});
  const preview=o=>run('preview',{from:1,to:13,model,...o});
  const generate=async o=>run('run',{ticket:(await preview(o)).ticket,confirmed:true});
  const contents=()=>fs.readFile(file,'utf8');
  return {root,ref,file,contents,run,preview,generate,service,auth,fixture,calls};
}

test('local discovery, private preview, one-shot generation, approved edits and exact undo',async t=>{
  const {root,ref,file,contents,run,preview,service,calls}=await setup(t);
  const {docs}=await run('scan');
  assert.deepEqual(docs.map(d=>d.name).sort(),['GLOSSARY.md',ref,name]);
  const guide=docs.find(x=>x.name===name);
  assert.deepEqual(await run('scan',{summary:true}),{notice:guide.revision});
  assert.equal(guide.duplicateCount,2);
  assert.deepEqual(guide.sections.map(x=>x.line),[1,7]);
  assert.equal(docs.find(d=>d.name==='GLOSSARY.md').referenceOnly,true);
  for(const other of ['main.tex','AGENTS.md','GLOSSARY.md','../WRITING_GUIDE.md','x/STYLE_GUIDE.md','.paperthink/AI_REVIEW_GUIDE.md'])
    await assert.rejects(preview({name:other}));
  await assert.rejects(preview({refs:['AGENTS.md']}));
  const view=await preview();
  assert.equal(view.provider,'api.deepseek.com');
  assert.doesNotMatch(JSON.stringify(view),/test-only|PRIVATE_|projectRoot/);
  await assert.rejects(run('run',{ticket:view.ticket}));
  await assert.rejects(service.run(path.dirname(root),{name,op:'run',ticket:view.ticket,confirmed:true}));
  assert.equal(calls.length,0);
  const send=()=>run('run',{ticket:view.ticket,confirmed:true});
  const pair=await Promise.allSettled([send(),send()]);
  const result=pair.find(r=>r.status==='fulfilled')?.value;
  assert.equal(calls.length,1);
  assert.equal(result.edits.length,3);
  assert.ok(result.edits.every(e=>e.canApply));
  assert.doesNotMatch(JSON.stringify(calls),/PRIVATE_|projectRoot/);
  assert.deepEqual(JSON.parse(calls[0].messages.at(-1).content),view.payload);
  assert.equal(await contents(),'\uFEFF'+original);
  const apply={ticket:result.ticket,lines:[2,4,5]};
  await assert.rejects(run('apply',apply));
  await assert.rejects(run('apply',{...apply,confirmed:true,lines:[1]}));
  await assert.rejects(run('apply',{...apply,confirmed:true,lines:[2,2]}));
  const applied=await run('apply',{...apply,confirmed:true,text:'FORGED'});
  const revised=await contents();
  assert.equal(result.edits.reduce((sum,e)=>sum+e.saved,0),applied.saved);
  assert.equal(applied.saved,original.length+1-revised.length);
  assert.equal(revised,'\uFEFF'+original.replace(original.split('\r\n')[1],shorter)
    .replace('- Avoid slang.\r\n','').replace('- Prefer standard terms.\r\n- Prefer established terminology.','- Prefer established terms.'));
  await assert.rejects(run('apply',{...apply,confirmed:true}));
  const current=(await run('scan')).docs.find(d=>d.name===name);
  assert.equal(current.undo,true);
  await run('undo',{confirmed:true,revision:current.revision});
  assert.equal(await contents(),'\uFEFF'+original);
  await assert.rejects(run('undo',{confirmed:true,revision:current.revision}));
  assert.equal(await fs.readFile(path.join(root,'main.tex'),'utf8'),'PRIVATE_PAPER');
  assert.equal(await fs.readFile(path.join(root,ref),'utf8'),'# Style\n- Use informal language. PRIVATE_REFERENCE');
  assert.equal((await fs.stat(file)).isFile(),true);
});

test('reference-only and protected lines cannot be edited, merge cannot cross headings or shared dependencies',async t=>{
  const {generate,ref,run,fixture,contents}=await setup(t);
  fixture.answer=()=>({edits:[
    proposal(8,'shorten','- Set $r=8$.'),
    proposal(9,'shorten','table'),
    proposal(11,'shorten','code'),
    proposal(13,'duplicate','','M:3'),
    proposal(2,'conflict','','R1:2'),
    proposal(3,'shorten','- X.\n# new'),
    proposal(5,'merge','- New.','R1:2'),
    proposal(4,'duplicate','','M:900')
  ]});
  const result=await generate({refs:[ref]});
  assert.equal(result.skipped,3);
  assert.ok(result.edits.every(e=>!e.canApply));
  assert.equal(result.edits.find(e=>e.kind==='conflict').related.name,ref);
  await assert.rejects(run('apply',{ticket:result.ticket,confirmed:true,lines:[8]}));
  fixture.answer=()=>({edits:[...edits,proposal(3,'duplicate','','M:4')]});
  const bad=await generate();
  await assert.rejects(run('apply',{ticket:bad.ticket,confirmed:true,lines:[3,4]}));
  assert.equal(await contents(),'\uFEFF'+original);
});

test('qualifiers, quoted terms and literal math are checked independently of the model verdict',async t=>{
  const {generate,run,file,fixture,contents}=await setup(t);
  const pairs=[
    ['优先考虑在本章使用短句。','必须使用短句。','strength'],
    ['必须逐步证明有界性，除非已引用定理。','必须证明有界性。','exception'],
    ['Use “steady-state error” in the paper.','Use “steady error”.','term'],
    ['Only if a proof is available, state the result.','State the result.','scope'],
    ['Avoid causality in observational studies.','Use causal verbs.','negative'],
    ['保留原条件 t ≥ 3 不变。','保留 t ≤ 3。','literal'],
    ['Prefer active voice in the introduction.','Use active voice.','preference'],
    ['写作过程中必须保留原条件 $t \\ge 3$ 和例外。','必须保留 $t \\ge 3$ 和例外。',undefined]
  ];
  const raw=pairs.map(([s])=>'- '+s).join('\n');
  await fs.writeFile(file,raw);
  fixture.answer=()=>({edits:pairs.map(([,s],i)=>proposal(i+1,'shorten','- '+s))});
  const result=await generate({to:pairs.length});
  assert.deepEqual(result.edits.map(e=>e.guard),pairs.map(([, ,guard])=>guard));
  assert.equal(result.edits.filter(e=>e.canApply).length,1);
  const apply=lines=>run('apply',{confirmed:true,ticket:result.ticket,lines});
  for(let i=1;i<pairs.length;i++)await assert.rejects(apply([i,8]));
  assert.equal(await contents(),raw);
  assert.equal((await apply([8])).saved,result.edits[7].saved);
  assert.equal(await contents(),raw.replace(pairs[7][0],pairs[7][1]));
});

test('merge cannot erase an exception and the preview counts the last duplicate without a final newline',async t=>{
  const {generate,file,fixture,run,contents}=await setup(t);
  const original='\uFEFF- Use clear prose.\r\n- Avoid abbreviations unless defined.\r\n- Use defined words.\r\n- Use clear prose.';
  await fs.writeFile(file,original);
  fixture.answer=()=>({edits:[proposal(3,'merge','- Avoid abbreviations.','M:2'),proposal(4,'duplicate','','M:1')]});
  const result=await generate({to:4});
  assert.equal(result.edits[0].guard,'exception');
  assert.equal(result.edits[0].canApply,false);
  const {saved}=await run('apply',{confirmed:true,ticket:result.ticket,lines:[4]});
  assert.equal(saved,result.edits[1].saved);
  assert.equal(saved,'- Use clear prose.'.length);
  assert.equal(await contents(),original.slice(0,-saved));
});

test('blank lines do not detach nested exceptions, and undo cannot overwrite a newer external edit',async t=>{
  const {generate,file,run,fixture,contents}=await setup(t);
  await fs.writeFile(file,'# Guide\n- Prefer formal terms.\n\n  - Except in quotations.\n- Prefer formal terms.\n');
  fixture.answer=()=>({edits:[proposal(2,'duplicate','','M:5'),proposal(5,'shorten','- Prefer formality.')]});
  const result=await generate({to:5});
  assert.equal(result.edits[0].canApply,false);
  await run('apply',{confirmed:true,ticket:result.ticket,lines:[5]});
  const {revision}=(await run('scan')).docs.find(d=>d.name===name);
  await fs.appendFile(file,'External change');
  await assert.rejects(run('undo',{revision,confirmed:true}));
  assert.match(await contents(),/Except in quotations\.\n- Prefer formality\.\nExternal change$/);
});

test('account, input, evidence and in-flight changes invalidate review without leaking provider messages',async t=>{
  const {service,preview,auth,calls,ref,generate,root,file,run,fixture,contents}=await setup(t);
  const one=await preview();
  auth.keyInfo.key='changed';
  await assert.rejects(run('run',{ticket:one.ticket,confirmed:true}));
  const two=await preview({refs:[ref]});
  await fs.appendFile(path.join(root,ref),' changed');
  await assert.rejects(run('run',{ticket:two.ticket,confirmed:true}));
  assert.equal(calls.length,0);
  const result=await generate();
  await fs.appendFile(file,'External change');
  await assert.rejects(run('apply',{ticket:result.ticket,confirmed:true,lines:[2]}));
  fixture.answer=async()=>{await fs.appendFile(file,'!');return {edits};};
  await assert.rejects(generate());
  assert.match(await contents(),/External change!$/);
  fixture.answer=async()=>{throw Error('PRIVATE_PROVIDER');};
  await assert.rejects(generate(),e=>!e.message.includes('PRIVATE_PROVIDER'));
  assert.equal(calls.length,3);
  fixture.answer=()=>({edits});
  const last=await generate();
  service.clear();
  await assert.rejects(run('apply',{ticket:last.ticket,confirmed:true,lines:[2]}));
});

test('long approved payload is exact on the wire, project and personal rules only on request, standard chat stays limited',async t=>{
  const {root,calls,generate,file,preview}=await setup(t);
  await fs.appendFile(file,'a'.repeat(9200)+'TAIL');
  const save=(personal,text)=>writingFeedback(root,{action:'save',text,scope:'project'},personal);
  await save(false,'LOCAL_RULE');
  await save(true,'PERSONAL_RULE');
  const view=await preview({from:2,to:2,refs:['project']});
  assert.deepEqual(view.payload.M,[[2,true,original.split('\r\n')[1]]]);
  assert.match(JSON.stringify(view),/LOCAL_RULE/);
  assert.doesNotMatch(JSON.stringify(view),/TAIL|PERSONAL_RULE/);
  await generate({to:14,refs:['personal']});
  const body=calls[0].messages.at(-1).content;
  assert.ok(JSON.parse(body).M.at(-1)[2].endsWith('TAIL'));
  assert.match(body,/PERSONAL_RULE/);
  assert.doesNotMatch(body,/LOCAL_RULE/);
  const {messages}=await buildChatMessages({messages:[{role:'user',content:body}],verifiedLimit:32000},{});
  assert.ok(messages.at(-1).content.length<4100);
  await fs.appendFile(file,'X'.repeat(32000));
  await assert.rejects(preview({to:14}),/32,000/);
});

test('identical scoped rules collapse at read time only, retaining mandatory checks and respecting grants',async t=>{
  const {root}=await setup(t);
  const text='Use precise verbs.';
  await writingFeedback(root,{action:'save',scope:'project',text});
  await writingFeedback(root,{action:'save',scope:'project',text,audit:true},true);
  await writingFeedback(root,{action:'save',scope:'proof',text},true);
  const rules=await applicableRules(root);
  assert.equal(rules.length,2);
  assert.equal(rules[0].personal,false);
  assert.equal(rules[0].audit,true);
  assert.equal((await writingFeedback(root,null,true)).length,2);
  assert.deepEqual((await prepareRules(root,{preferences:true,rules:true},{scope:'project'})).rules,
    [{from:'project',scope:'project',text}]);
  assert.deepEqual((await prepareRules(root,{preferences:true},{scope:'project'})).rules,
    [{from:'personal',scope:'project',text}]);
});
