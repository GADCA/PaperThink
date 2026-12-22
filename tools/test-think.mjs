import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { configureThink, suggestThink, MIN_CASES } from '../lib/host/think.js';
import { readThinkState, REMINDER, markThinkEdit } from '../lib/host/think-usage.js';
import { authorWritingFeedback, saveAnnotation, listAnnotations, submitWritingReviews, pendingWritingAnnotations, annotationsStorePath } from '../lib/host/annotations.js';
import { __setFetchImpl } from '../lib/host/chat.js';
import { applyDirectManualEdit } from '../lib/host/annotations.js';
import { createPaperThinkHandler } from '../lib/host/rpc.js';
import { createServer } from 'node:http';

test('Think: real store, shared reply detection, independent decisions and consent', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'paperthink-test-'));
  t.after(async () => { __setFetchImpl(null); await fs.rm(tmp, { recursive:true, force:true }); });
  process.env.PAPERTHINK_HOME = path.join(tmp, 'profile');
  process.env.PAPERREAD_STATS_FILE = path.join(tmp, 'stats.json');
  process.env.PAPERREAD_DISABLE_STATS = '1';
  process.env.DEEPSEEK_API_KEY = 'fixture-only';
  const root = path.join(tmp, 'paper');
  const other = path.join(tmp, 'other');
  const relPath = 'main.tex';
  const project = { projectRoot: root, relPath };
  const params = { recent: [other, root], relPath, sentenceId: 'p1:0', sentence: 'The error decays.', model: 'deepseek-chat' };
  const seed = async (dir, count, start) => {
    const folder = path.join(dir, '.paperthink', 'history');
    await fs.mkdir(folder, {recursive:true});
    await fs.writeFile(path.join(dir, relPath), params.sentence);
    const cases = Array.from({length:count}, (_,i) => ({ annotationId: String(start+i), targetSentence:
      dir === root ? 'The error reduces.' : 'foreign-secret', rounds: [
      {userFeedback:'统一术语', aiReply:'修改过', aiProposedLatex:'Proposed', userAction:'sent_back_for_revision'},
      {userFeedback:'保留条件', aiReply:'已调整', aiProposedLatex:'Adjusted', finalMergedLatex:'Final', userAction:'tweaked_and_merged'},
    ] }));
    cases.push({ annotationId:'undecided',targetSentence:'U',rounds:[{userFeedback:'待定', aiReply:'待审',userAction:'pending_user_decision'}] });
    await fs.writeFile(path.join(folder, 'review-cases.json'), JSON.stringify({ cases }));
  };
  await seed(root, 1, 0);
  await seed(other, MIN_CASES-1, 0);
  const info = await configureThink(root, params);
  assert.equal(info.count,MIN_CASES-1);
  const grantArgs = {...params, action:'enable', provider:info.provider, consent:true, independent:true};
  await assert.rejects(configureThink(root, grantArgs), /不足/);
  await seed(other, MIN_CASES, 0);
  await assert.rejects(configureThink(root,{...grantArgs,independent:false}), /确认/);
  await assert.rejects(suggestThink(root,params), /重新开启/);
  await fs.writeFile(path.join(root,'.paperthink','writing-feedback.json'), JSON.stringify({version:1,
    rules:[{id:'rule',text:'作者要求',scope:'project'}, {id:'off',text:'停用规则',scope:'project',enabled:false}]}));
  params.grant = (await configureThink(root,grantArgs)).grant;
  const phases = [];
  const snapshot = await readThinkState();
  await assert.rejects(suggestThink(root, params, async () => ({content:'{"note":"   "}'})), /有效/);
  await assert.rejects(suggestThink(root, params, async () => { throw new Error('timeout'); }), /timeout/);
  assert.deepEqual(await readThinkState(), snapshot);
  await suggestThink(root, {...params, effort:'high'}, async (request, _, opts) => {
    assert.equal(request.effort,'high');
    assert.equal(opts.outputLimit,8192);
    opts.onResponse();
    return { content: '{"note":"请核实用词。"}' };
  }, stage => phases.push(stage));
  assert.deepEqual(phases,['checking','history','context','waiting','reading','validating']);
  const termEvidence={term:'gain',field:'Control',prior:{relation:'usage',reason:'旧稿用法'},samples:[{id:'E1',title:'Feedback',venue:'Test',
    excerpt:'Use a fixed gain.',locator:{itemId:'local-secret'}}]};
  await assert.rejects(suggestThink(root,{...params,termEvidence},async()=>({content:'{"note":"建议"}'})),/核验/);
  const checked=await suggestThink(root,{...params,termEvidence},async(request,prompt,opts)=>{
    const {buildChatMessages}=await import('../lib/host/chat.js');
    const {messages}=await buildChatMessages(request,{},prompt);
    assert.equal(JSON.parse(messages.at(-1).content).usageEvidence.samples[0].excerpt,'Use a fixed gain.');
    assert.equal(JSON.parse(messages.at(-1).content).usageEvidence.prior.reason,'旧稿用法');
    assert.doesNotMatch(JSON.stringify(messages),/local-secret/);
    assert.ok(opts.responseSchema.required.includes('usageChecks'));
    return {content:JSON.stringify({note:'先核对定义。',usageChecks:[{id:'E1',relation:'uncertain',reason:'对象未定义。'}]})};
  });
  assert.equal(checked.termReport.items[0].relation,'uncertain');
  let calls = 0;
  const note = '请核对成立条件。';
  __setFetchImpl(async (_, options) => {
    calls++;
    const body = JSON.parse(options.body);
    assert.equal(body.model,params.model);
    const [system, user] = body.messages;
    assert.match(system.content,/作者要求/);
    assert.match(system.content,/tweaked_and_merged/);
    assert.doesNotMatch(system.content,/foreign-secret|停用规则/);
    assert.equal(JSON.parse(user.content).currentSentence,params.sentence);
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({note,reason:'核对范围'})}}]}));
  });
  const issue = async sid => {
    const result = await suggestThink(root,{...params,sentenceId:sid});
    assert.equal(result.note,note);
    return result.id;
  };
  const create = async (sid, edited=false) => {
    const id = await issue(sid);
    return (await saveAnnotation({...project,annotation:{sentenceId:sid,blockId:'p1',quote:params.sentence,note},think:{id,edited}})).annotation;
  };
  const external = async (item, change) => {
    const file = annotationsStorePath(root);
    const store = JSON.parse(await fs.readFile(file));
    Object.assign(store.docs[relPath].find(x=>x.id===item.id), change);
    await fs.writeFile(file, JSON.stringify(store));
    await listAnnotations(project);
  };
  const response = {aiResponse:{decision:'modified', reply:'已核对',originalLatex:params.sentence,proposedLatex:'The error decreases.'}};
  const first = await create('p1:0');
  assert.equal((await readThinkState()).streak,0);
  const same = (await saveAnnotation({...project,annotation:{...first,id:undefined,sentenceId:'p1:1'}})).annotation;
  await external(same,response);
  assert.equal((await readThinkState()).streak,0);
  await external(first,response);
  await listAnnotations(project);
  assert.equal((await readThinkState()).streak,1);
  const follow = await saveAnnotation({...project,annotation:{ ...first,note:'换个说法' }});
  assert.equal(follow.annotation.revisionRound,2);
  await external(first,response);
  assert.equal((await readThinkState()).streak,1,'a new round cannot reuse an old suggestion');
  const issued = await issue(first.sentenceId);
  const retry = await saveAnnotation({...project,annotation:{...first,note},think:{id:issued}});
  assert.equal(retry.annotation.revisionRound,3);
  const feedback = await authorWritingFeedback(root);
  assert.deepEqual(feedback.map(r => r.feedback), ['换个说法'], 'exclude the generated pending follow-up in both stores');
  const copy = path.join(tmp,'copy');
  await fs.cp(root,copy,{recursive:true});
  const oldHome = process.env.PAPERTHINK_HOME;
  process.env.PAPERTHINK_HOME = path.join(tmp,'empty-home');
  assert.deepEqual((await authorWritingFeedback(copy)).map(r=>r.feedback),['换个说法']);
  await fs.rename(path.join(copy,'.paperthink','history'), path.join(copy,'old-history'));
  assert.deepEqual(await authorWritingFeedback(copy),[], 'live fallback also filters AI without any ledger');
  process.env.PAPERTHINK_HOME = oldHome;
  assert.equal((await readThinkState()).streak,1,'old replies cannot count for a new round');
  await external(first,response);
  assert.equal((await readThinkState()).streak,2);
  const edited = await create('p1:2');
  await external(edited,{note:'changed'});
  await external(edited,{note,...response});
  assert.equal((await readThinkState()).streak,0);
  const internal = async item => {
    const pending = await pendingWritingAnnotations(root,relPath,[item.id]);
    const saved = await submitWritingReviews(root,relPath,pending,new Map(),[{id:item.id,decision:'declined',reply:'请保留原句'}]);
    assert.equal(saved.submitted.length,1);
    await listAnnotations(project);
  };
  await internal(await create('p1:3'));
  assert.equal((await readThinkState()).streak,1);
  const reopened = await create('p1:4');
  await markThinkEdit(root,{relPath,id:reopened.id,round:1});
  await external(reopened,response);
  assert.equal((await readThinkState()).streak,0);
  await internal(await create('p1:5',true));
  assert.equal((await readThinkState()).streak,0);
  const mixedId = await issue('p1:6');
  const mixed = (await saveAnnotation({...project,annotation:{sentenceId:'p1:6',blockId:'p1',quote:params.sentence,note:note+' 再看符号。'},
    think:{id:mixedId,edited:true}})).annotation;
  await external(mixed,response);
  assert.equal((await readThinkState()).streak,0);
  for (let i=0;i<REMINDER-1;i++) await external(await create('p2:'+i),response);
  const last = await create('p2:final');
  const file = annotationsStorePath(root);
  const store = JSON.parse(await fs.readFile(file));
  Object.assign(store.docs[relPath].find(x=>x.id===last.id), response);
  await fs.writeFile(file, JSON.stringify(store));
  assert.equal((await readThinkState()).streak,REMINDER-1);
  const before = calls;
  assert.equal((await suggestThink(root,params)).remind,true);
  assert.equal((await readThinkState()).streak,REMINDER);
  assert.equal(calls,before);
  await suggestThink(root,{...params,acknowledged:true});
  assert.equal((await readThinkState()).streak,0);
  const share = await configureThink(root,{...grantArgs,share:true});
  await suggestThink(root,{...params,grant:share.grant}, async (_,prefix) => {
    assert.match(prefix,/foreign-secret/);
    return {content: JSON.stringify({note, reason:'检查'})};
  });
  params.grant = (await configureThink(root,grantArgs)).grant;
  const manual = await create('p3:manual');
  await applyDirectManualEdit({...project,annotation:manual,originalLatex:params.sentence,proposedLatex:'The error is bounded.'});
  await listAnnotations(project);
  assert.equal((await readThinkState()).streak,0,'direct manual editing is not a writing model reply');
  await configureThink(root,{action:'disable'});
  await assert.rejects(suggestThink(root,params), /重新开启/);
  assert.doesNotMatch(JSON.stringify(await readThinkState()), /请核对|foreign-secret|error decays|fixture-only/);
  const archive = path.join(root,'.paperthink','history','review-cases.json');
  const ledger = JSON.parse(await fs.readFile(archive,'utf8'));
  const turns = ledger.cases.find(row=>row.annotationId===first.id).rounds;
  assert.equal(ledger.cases.find(row=>row.annotationId===mixed.id).rounds[0].feedbackOrigin,'assisted');
  assert.deepEqual(turns.map(row=>row.feedbackOrigin),['ai','author','ai']);
  assert.equal(ledger.cases.find(row=>row.annotationId===same.id).rounds[0].feedbackOrigin,'author',
    'same words independently typed on another sentence');
  assert.equal(ledger.cases.find(row=>row.annotationId===edited.id).rounds[0].feedbackOrigin,'ai',
    'editing and reverting prevents streak credit without making AI text an author example');
  // Simulate carrying the project onto another machine with no local suggestion cache.
  process.env.PAPERTHINK_HOME = path.join(tmp,'fresh-profile');
  assert.equal((await readThinkState()).issued.length,0);
  assert.deepEqual((await authorWritingFeedback(root)).map(r=>r.feedback),['换个说法']);
  const aiOnly = ledger.cases.find(row=>row.annotationId===reopened.id);
  aiOnly.rounds[0].userAction = 'approved_and_merged';
  aiOnly.rounds[0].aiReply = 'OK';
  const isolated = path.join(tmp,'isolated');
  const dir = path.join(isolated,'.paperthink','history');
  await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,'review-cases.json'),JSON.stringify({cases:[aiOnly]}));
  assert.equal((await configureThink(isolated,{})).count,0);
  assert.equal((await configureThink(isolated,{recent:[other]})).count,MIN_CASES);
});

test('Think distinguishes accepted whole-sentence deletions from proposals, reversals and shorter rewrites', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'pt-think-history-'));
  t.after(() => fs.rm(root,{ recursive:true,force:true }));
  process.env.PAPERTHINK_HOME = path.join(root,'home');
  process.env.PAPERREAD_STATS_FILE = path.join(root,'stats.json');
  const history = path.join(root,'.paperthink','history');
  await fs.mkdir(history,{recursive:true});
  const target = 'This simply repeats the previous result.';
  const adjacent = 'Undo anchor.  A different sentence.';
  const originalLatex = 'Undo anchor. ' + target + ' A different sentence.';
  const turn = {round:1, userFeedback:'这是废话，直接删掉。', aiReply:'建议删除。', originalLatex,
    aiProposedLatex:adjacent, finalMergedLatex:adjacent, userAction:'approved_and_merged'};
  const cases = [
    {}, // old project without a marker, with the real undo anchors
    {userAction:'reverted_by_user',targetDeleted:true},
    {userAction:'rejected_by_user',finalMergedLatex:undefined},
    {userAction:'tweaked_and_merged',finalMergedLatex:'This repeats the result.'},
    {originalLatex:target,aiProposedLatex:'',finalMergedLatex:''},
    {originalLatex:target,aiProposedLatex:undefined,finalMergedLatex:undefined},
    {originalLatex:target,aiProposedLatex:'This repeats the result.',finalMergedLatex:'This repeats the result.'},
    {feedbackOrigin:'ai',targetDeleted:true},
    {userAction:'sent_back_for_revision',finalMergedLatex:undefined},
  ].map((overrides,i)=>({annotationId:'test-'+i, targetSentence:target, rounds:[{...turn,...overrides}]}));
  for(let i=0;i<MIN_CASES;i++) cases.push({annotationId:'other-'+i,targetSentence:'Some data.',
    rounds:[{round:1,userFeedback:'措辞',aiReply:'保留。',userAction:'kept_original_agreed'}]});
  const file=path.join(history,'review-cases.json');
  const raw=JSON.stringify({cases});
  await fs.writeFile(file,raw);
  const params={sentenceId:'p1:0',relPath:'main.tex',sentence:target,paragraph:target,
    previous:'The preceding result.',next:'The next step.'};
  const {provider}=await configureThink(root,params);
  const {grant}=await configureThink(root,{action:'enable',consent:true,independent:true,provider});
  const result=await suggestThink(root,{...params,grant},async (request,prompt)=>{
    assert.match(prompt,/禁止自造名词/);
    assert.match(prompt,/句式杂糅/);
    assert.match(prompt,/直接删除本句/);
    assert.doesNotMatch(prompt,/Undo anchor/);
    const data=JSON.parse(prompt.split('\n').at(-1));
    assert.equal(data.decisionsInGenre.全部.acceptedDeletions,2);
    const [accepted,reverted,rejected,tweaked]=data.examples.map(e=>e.turns[0]);
    assert.equal(accepted.acceptedDeletion,true);
    assert.equal(accepted.proposal,'');
    assert.equal(accepted.merged,'');
    for(const row of [reverted,rejected,tweaked]){
      assert.equal(row.proposedDeletion,true);
      assert.ok(!row.acceptedDeletion);
    }
    assert.equal(tweaked.merged,'This repeats the result.');
    const current=JSON.parse(request.messages[0].content);
    assert.equal(current.before,params.previous);
    assert.equal(current.after,params.next);
    assert.equal(current.currentSentence,target);
    return {content:JSON.stringify({note:'建议直接删除本句。',reason:'前一句已给出结论。'})};
  });
  assert.equal(result.note,'建议直接删除本句。');
  assert.equal(await fs.readFile(file,'utf8'),raw);
});

test('Think RPC: Gemini high, live progress, failure cleanup and retry', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'pt-think-rpc-'));
  const handler = createPaperThinkHandler();
  const server = createServer(handler);
  t.after(async () => {
    __setFetchImpl(null);
    server.closeAllConnections();
    server.close();
    handler.close();
    await fs.rm(tmp,{recursive:true,force:true});
  });
  process.env.PAPERTHINK_HOME = path.join(tmp,'profile');
  process.env.PAPERREAD_STATS_FILE = path.join(tmp,'stats.json');
  await fs.mkdir(process.env.PAPERTHINK_HOME);
  await fs.writeFile(path.join(process.env.PAPERTHINK_HOME,'settings.json'),JSON.stringify({apiBase:'https://www.dmxapi.cn/v1'}));
  process.env.DMXAPI_BASE_URL = 'https://www.dmxapi.cn/v1';
  process.env.DMXAPI_API_KEY = 'fixture-only';
  const root = path.join(tmp,'project');
  const history = path.join(root,'.paperthink','history');
  await fs.mkdir(history,{recursive:true});
  await fs.writeFile(path.join(root,'main.tex'),'\\documentclass{article}\n\\begin{document}\nTest.\n\\end{document}');
  await fs.writeFile(path.join(history,'review-cases.json'),JSON.stringify({cases:Array.from({length:MIN_CASES},(_,i)=>({
    annotationId:String(i),targetSentence:'Short sentence.',rounds:[{round:1,userFeedback:'Check.',aiReply:'Done.',userAction:'approved_and_merged'}]
  }))}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let token="";
  const rpc = async (method,params) => (await fetch('http://127.0.0.1:'+server.address().port+'/paperread/rpc',{
    method:'POST',headers:{'Content-Type':'application/json','x-paperread-token':token},body:JSON.stringify({method,params}),signal:AbortSignal.timeout(5000)
  })).json();
  token=(await rpc('ping',{})).data.token;
  const projectRoot = (await rpc('openProject',{path:root})).data.root;
  const access = await rpc('configureThink',{projectRoot,action:'enable',provider:'www.dmxapi.cn',consent:true,independent:true});
  assert.ok(access.data?.grant,JSON.stringify(access.error));
  const query = {projectRoot,requestId:'request-1'};
  const args = {...query,grant:access.data.grant,relPath:'main.tex',sentenceId:'p1:0',sentence:'Test.',model:'gemini-4-neon',effort:'high'};
  let calls=0;
  let release, signal;
  const gate=new Promise(resolve=>{release=resolve;});
  const started=new Promise(resolve=>{signal=resolve;});
  __setFetchImpl(async(url,options)=>{
    calls++;
    assert.equal(url,'https://www.dmxapi.cn/v1beta/models/gemini-4-neon:generateContent');
    assert.equal(JSON.parse(options.body).generationConfig.thinkingConfig.thinkingLevel,'HIGH');
    signal();
    await gate;
    if(calls===1) return new Response('busy',{status:429});
    return Response.json({candidates:[{content:{parts:[{text:'{"note":"核对用词。","reason":"明确含义。"}'}]}}]});
  });
  const first = rpc('suggestThink',args);
  await Promise.race([started,first.then(res=>assert.fail(JSON.stringify(res.error)))]);
  try {
    assert.equal((await rpc('thinkProgress',query)).data.phase,'waiting');
    assert.equal((await rpc('suggestThink',args)).ok,false);
    assert.equal((await rpc('thinkProgress',{...query,requestId:'unknown'})).data.phase,'');
  } finally { release(); }
  assert.equal((await first).ok,false);
  assert.equal((await rpc('thinkProgress',query)).data.phase,'');
  const retry=await rpc('suggestThink',args);
  assert.equal(retry.data?.note,'核对用词。',JSON.stringify(retry.error));
  assert.equal(calls,2);
  assert.equal((await rpc('thinkProgress',query)).data.phase,'');

  // Exercise the real RPC and Gemini request encoder, with an isolated local PDF and a stub transport.
  const folder=path.join(projectRoot,'.paperthink/references/papers');
  await fs.mkdir(folder,{recursive:true});
  await fs.writeFile(path.join(folder,'Test.pdf'),'%PDF-1.7 test');
  const library=async(action,params)=>{
    const result=await rpc('library',{projectRoot,action,...params});
    assert.ok(result.ok,JSON.stringify(result.error));
    return result.data;
  };
  const {session}=await library('textScope',{purpose:'think',scope:'all',journals:false});
  const base={session,paper:0,attachment:0,query:'gain'};
  const {key}=await library('textQuery',base);
  const {hits}=await library('textSave',{...base,key,pages:['Never share this line.','The gain is positive. This bounds the error.']});
  const termChoice={purpose:'think',term:'gain',field:'feedback control',session,confirmed:true,
    refs:[{paper:0,attachment:0,key,page:2,start:hits[0].start,excerpt:hits[0].excerpt}]};
  assert.equal((await rpc('suggestThink',{...args,termChoice:{...termChoice,confirmed:false}})).ok,false);
  let sent;
  __setFetchImpl(async(_,options)=>{
    sent=JSON.parse(options.body);
    const text=JSON.stringify({note:'核对增益含义。',reason:'对象不明确。',usageChecks:[
      {id:'E1',relation:'uncertain',reason:'未定义增益。'}]});
    return Response.json({candidates:[{content:{parts:[{text}]}}]});
  });
  const attached=await rpc('suggestThink',{...args,termChoice});
  assert.ok(attached.ok,JSON.stringify(attached.error));
  assert.ok(sent.generationConfig.responseJsonSchema.required.includes('usageChecks'));
  const focus=JSON.parse(sent.contents.at(-1).parts[0].text);
  assert.equal(focus.usageEvidence.samples[0].excerpt,'The gain is positive.');
  assert.doesNotMatch(JSON.stringify(sent),/This bounds the error/);
  assert.doesNotMatch(JSON.stringify(sent),/Never share|itemId|locator|pt-think-rpc-/);
  const {locator}=attached.data.termReport.items[0];
  const reopened=await library('usageOpen',{term:'gain',locator});
  assert.equal(reopened.mark.page,2);
  assert.equal(reopened.mark.match,'gain');
  const passageChoice={...termChoice,aspect:'argument',refs:[{...termChoice.refs[0],excerpt:hits[0].passage.excerpt}]};
  const argument=await rpc('suggestThink',{...args,termChoice:passageChoice});
  assert.ok(argument.ok,JSON.stringify(argument.error));
  assert.match(JSON.stringify(sent),/论证方式/);
  assert.match(JSON.stringify(sent),/This bounds the error/);
  assert.doesNotMatch(JSON.stringify(sent),/Never share|itemId|locator|pt-think-rpc-/);
  assert.equal(argument.data.termReport.aspect,'argument');
});
