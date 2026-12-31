/**
 * Offline real-React render harness for the PaperThink client bundle.
 *
 * The interactive smoke harness (test-client-reader.mjs) uses a fake React, so it
 * cannot catch hook-order violations. This harness mounts the REAL React 18 app
 * in jsdom, transitions through the states that crash error #310 (landing → doc
 * loaded → diff → selection → chat → focus/font changes) and fails on any
 * "Rendered more hooks" / render-error report.
 *
 *   node tools/react-hook-smoke.mjs
 *
 * Requires the dev-only .tmp-audit/node_modules (react, react-dom, jsdom) — see
 * README maintenance section.
 */
import fs from 'node:fs';
import { renderMath } from '../lib/host/katex.js';
import { localFindings } from '../lib/host/writing-check-local.js';
import { expandMacros } from '../lib/host/latex/macros.js';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(path.resolve(import.meta.dirname, '..', '.tmp-audit', 'package.json'));
const React = require('react');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE = path.join(ROOT, 'client.js');
const source = fs.readFileSync(BUNDLE, 'utf8');

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://127.0.0.1:57265/',
  pretendToBeVisual: true,
});
const { window } = dom;
const { document } = window;
window.Range.prototype.getBoundingClientRect = function () {
  return { left: 100, top: 100, right: 300, bottom: 120, width: 200, height: 20, x: 100, y: 100 };
};
window.Range.prototype.getClientRects = function () {
  return [{ left: 100, top: 100, right: 300, bottom: 120, width: 200, height: 20 }];
};

/* react-dom reads these globals while it loads, so install them before the import. */
globalThis.window = window;
globalThis.document = document;
for (const [key, value] of Object.entries({
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  Text: window.Text,
  Event: window.Event,
})) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
const ReactDOMClient = require('react-dom/client');

const consoleErrors = [];
const reports = [];
function recordError(text) {
  consoleErrors.push(String(text || ''));
}

class FakeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const fakeRoot = 'F:\\fake-paper';
let gitFixture=null;
window.localStorage.setItem('paperread.lastProject', JSON.stringify(fakeRoot));
const settings = {
  model: 'deepseek-flash',
  apiBase: 'https://api.deepseek.com',
  concurrency: 3,
  glossary: '',
  defaultProject: '',
  chatModel: 'deepseek-v4-pro',
  hasApiKey: true,
  hasStoredApiKey: false,
  keySource: 'env',
};

function inline(text) {
  return [{ k: 'text', v: text }];
}
function sentence(i, text) {
  return { i, text, r0: i, r1: i };
}
function paragraph(id, text, sectionId, line) {
  const runs = text.split(/(?<=\.)\s+/).filter(Boolean).map((part) => ({ k: 'text', v: part + (part.endsWith('.') ? '' : '.') }));
  const sentences = runs.map((run, i) => ({ i, text: run.v, r0: i, r1: i }));
  return { t: 'p', id, sectionId, file: 'main.tex', line, runs, sentences };
}
function makeDoc({ diff = false } = {}) {
  const p1 = paragraph('p1', 'Adaptive controllers use task excitation to learn unknown parameters. This paper proposes an active excitation scheme.', 's1', 10);
  // Mirror the break placed between two sentences by the LaTeX parser.
  p1.runs.splice(1, 0, { k: 'br', paragraph: true });
  Object.assign(p1.sentences[1], { r0: 2, r1: 2, breakBefore: true });
  const p2 = paragraph('p2', 'The disturbance observer estimates the lumped uncertainty in the plant.', 's2', 30);
  const eq = {
    t: 'eq', id: 'eq1', sectionId: 's2', file: 'main.tex', line: 35, env: 'equation', single: true,
    items: [{ html: '<span class="katex">x = y</span>', tex: 'x=y', number: 1, numberText: '1', label: 'eq:one' }],
  };
  const fig = {
    t: 'figure', id: 'fig1', sectionId: 's2', file: 'main.tex', line: 40, number: 1, numberText: '1', label: 'fig:one',
    captionRuns: inline('Figure caption with $x$.'), captionSentences: [sentence(0, 'Figure caption with ⟦M0⟧.')],
    images: [{ src: '/paperread/assets/project?root=x&path=figures/a.png', alt: 'a', converted: true }],
  };
  const bibBlock = {
    t: 'bibliography', id: 'bib1', sectionId: 's2', file: 'main.tex', line: 50,
    items: [
      { key: 'soloperto2020', number: '4', runs: inline('Soloperto et al., 2020.') },
      { key: 'parsi2023', number: '5', runs: inline('Parsi et al., 2023.') },
    ],
  };
  const s1 = {
    id: 's1', level: 1, number: '1', title: 'Introduction', titleRuns: inline('Introduction'), file: 'main.tex', line: 9,
    blocks: [p1], children: [
      { id: 's2', level: 2, number: '2.1', title: 'Problem Formulation', titleRuns: inline('Problem Formulation'), file: 'main.tex', line: 25, blocks: [p2, eq, fig, bibBlock], children: [] },
    ],
  };
  const doc = {
    v: 1, projectRoot: fakeRoot, relPath: 'main.tex', absPath: path.join(fakeRoot, 'main.tex'), hash: 'deadbeef',
    class: 'article', usesChapter: false,
    meta: {
      title: inline('Test Paper on Adaptive Control'), author: inline('A. Author'),
      authors: [{ name: inline('A. Author'), affiliationKeys: ['i1'], affiliations: [inline('Some University, Beijing, China')] }],
      affiliations: [inline('Some University, Beijing, China')], journal: inline('Automatica'),
      date: [], maketitle: true, abstract: { titleRuns: [], blocks: [paragraph('abs1', 'This is the abstract.', '__root', 5)] }, keywords: inline('adaptive control, excitation'),
    },
    rootBlocks: [], sections: [s1], labels: { 'eq:one': { kind: 'equation', number: '1', targetId: 'eq1' } }, bib: { items: bibBlock.items, extraNumbers: { lopez2021: '6' }, style: null },
    stats: { blocks: 4, sentences: 4, equations: 1, sections: 2 }, warnings: [],
  };
  if (diff) {
    p1.diffStatus = 'changed';
    p1.sentences[0].diff = { status: 'mod', oldText: 'Adaptive controllers need excitation.', words: [{ op: 'del', text: 'need' }, { op: 'eq', text: ' ' }, { op: 'ins', text: 'use' }] };
    p2.diffStatus = 'changed';
    p2.sentences[0].diff = { status: 'add', oldText: '', words: [{ op: 'ins', text: 'The disturbance observer estimates...' }] };
    s1.diff = { mod: 1, add: 0, del: 0, delSentences: [] };
    s1.children[0].diff = { mod: 0, add: 1, del: 2, delSentences: [{ text: 'Removed sentence.', file: 'main.tex', line: 33 }] };
    doc.diffSummary = { mod: 1, add: 1, del: 2, sections: { s1: { mod: 1, add: 0, del: 0 }, s2: { mod: 0, add: 1, del: 2 } } };
  }
  return doc;
}

const fakeDoc = makeDoc();
fakeDoc.mathMacros={myOp:{nargs:0,body:'\\operatorname{Demo}'}};
const diffDoc = makeDoc({ diff: true });

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => ({ ok: true, data }),
    text: async () => JSON.stringify({ ok: true, data }),
  };
}

const fetchCalls = [];
let directFixture=null;
let accountFixture=null;
let outlineFixture = {text:'# 研究目标\n> **核心主轴**：建立模型\n## 方法\n- [ ] 核对假设\n', revision:'0'};
let revisionFixture = null;
let thinkCount = 49;
let thinkEnabled = false;
let savedSettingsPatch;
const termRequests=[];
let screening=false;
let savedAnalysisFixture;
let thinkGate;
let finalizeFixture = [];
let manualLookupMiss = false;
let documentGate = null;
const documentFixtures = new Map();
const documentGates = new Map();
let desktopFixture = { phase: 'current', version: '1.5.0', canInstall: true };
async function mockFetch(url, init) {
  let body = {};
  try {
    body = init && init.body ? JSON.parse(init.body) : {};
  } catch {
    body = {};
  }
  const method = body.method || '';
  fetchCalls.push({ url, method, params: body.params || {} });
  switch (method) {
    case 'ping':
      return jsonResponse({ ok: true, version: '0.1.0' });
    case 'clientReport':
      reports.push(body.params || {});
      return jsonResponse({ ok: true });
    case 'saveSettings':
      savedSettingsPatch = body.params.patch;
      return jsonResponse({ ...settings, ...savedSettingsPatch });
    case 'getSettings':
      return jsonResponse(settings);
    case 'desktopUpdateStatus':
    case 'checkDesktopUpdate':
      return jsonResponse(desktopFixture);
    case 'downloadDesktopUpdate':
      desktopFixture = { ...desktopFixture, phase: 'downloading', received: 512, bytesPerSecond: 128 };
      return jsonResponse(desktopFixture);
    case 'autonomousWritingHistory':return jsonResponse({runs:[]});
    case 'writingGuide':{
      const {op}=body.params;
      if(op==='scan'&&body.params.summary)return jsonResponse({notice:'long-guide-revision'});
      if(op==='scan')return jsonResponse({docs:[{name:'WRITING_GUIDE.md',lines:22,chars:8000,large:true,duplicateCount:0,sections:[]}]});
      if(op==='preview')return jsonResponse({provider:'review.invalid',ticket:'guide-preview',model:'flash',chars:150,
        names:{M:'WRITING_GUIDE.md'},payload:{M:[[2,true,'GUIDE_BEFORE']]}});
      if(op==='run')return jsonResponse({ticket:'guide-result',edits:[{line:2,canApply:true,original:'GUIDE_BEFORE',
        kind:'shorten',reason:'重复说明',text:'GUIDE_NEW',saved:3},
        {line:3,canApply:false,original:'Only if ready.',kind:'shorten',reason:'尝试压缩',guard:'scope'},
        {line:4,canApply:true,original:'Another rule.',kind:'merge',reason:'合并近义句',text:'GUIDE_PAIR',saved:6,
          related:{line:2,name:'WRITING_GUIDE.md',text:'GUIDE_BEFORE'}}]});
      return jsonResponse({count:1,saved:3});
    }
    case 'writingFeedback':return jsonResponse(body.params.change?[{...body.params.change,id:'rule-test'}]:[]);
    case 'verifyTerm':
      if(screening)return jsonResponse({items:body.params.refs.map(r=>({
        relation:['different','same','offField','uncertain','same','same'][r.paper],reason:'样本 '+r.paper
      }))});
      return jsonResponse({items:[{relation:'usage',reason:'给出控制输入的约束。',
        ...(body.params.detailed?{details:{quote:'Input constraints',field:'自动控制',meaning:'输入约束',object:'控制输入',collocation:'约束对象'}}:{}),
        ...(body.params.aspect==='paragraph'?{advice:'先交代约束，再说明影响。'}:{})}]});
    case 'smartTerm':
      return jsonResponse(body.params.term==='控制受限'?{translation:'input constraints',variants:['input constraints','input limits','bounds on input']}:
        {translation:'控制受限',verdict:'context',reason:'需明确约束对象。'});
    case 'library':
      if(body.params.action==='reviewExamples'){
        if(body.params.op==='preview')return jsonResponse({snapshot:'snapshot',revision:'r1',shared:false,
          targets:[{id:'external-note',line:70,quote:'Input constraints hold.',candidates:[
            {id:'a1',revision:'v1',reason:'input constraints',title:'Test paper',page:1,endPage:1,
            excerpt:'Input constraints apply.',analysis:{aspect:'paragraph',term:'input constraints',field:'Control',relation:'usage',reason:'先说明约束。'}}]}]});
        return jsonResponse({appendix:'external-note · Test paper'});
      }
      if(body.params.action==='expressions'){
        const {op,aspect,term,field,reason,relation,advice,ref}=body.params;
        if(op==='collectAnalysis'){
          savedAnalysisFixture={id:'a1',revision:'v1',title:'Test paper',quote:ref.excerpt,page:ref.page,endPage:ref.page,
            analysis:{aspect,term,field,reason,relation,advice}};
          return jsonResponse({id:'a1',existing:false});
        }
        if(op==='list'&&savedAnalysisFixture&&['allAnalysis',savedAnalysisFixture.analysis.aspect].includes(aspect))
          return jsonResponse({total:1,items:[savedAnalysisFixture]});
      }
      if (body.params.action==='journalInfo') return jsonResponse({profile:{journal:'Automatica',field:'控制理论',revision:'v1'}});
      if (body.params.action==='textScope') {
        termRequests.push(body.params);
        if(screening)return jsonResponse({session:'screen',papers:Array.from({length:6},(_,i)=>({
          title:'Study '+i,venue:'Journal',attachments:1}))});
        return jsonResponse({session:'test',papers:[{title:'Test paper',venue:'Control · 2026',journal:'Control',attachments:1}]});
      }
      if (body.params.action==='textQuery') {
        termRequests.push(body.params);
        if(screening){
          const i=body.params.paper;
          return jsonResponse({key:'k'+i,readable:true,count:1,hits:[{page:i+1,start:0,offset:0,
            excerpt:'Gain in sample '+i,match:'Gain'}]});
        }
        if (body.params.compare) return jsonResponse({key:'test',readable:true,count:2,hits:[
          {excerpt:'Input constraints apply.',match:'Input constraints',offset:0,page:1,start:0}],
          comparisons:[{count:1,hits:[{page:3,start:4,match:'input limits',before:'The ',after:' apply.',offset:4,excerpt:'The input limits apply.'}]},
            {count:0,hits:[]}]});
        if (body.params.query==='limited controlling') return jsonResponse({key:'test',readable:true,count:0,hits:[],
          similar:[{term:'input constraints',count:2,score:4,hit:{page:1,before:'With ',match:'input constraints',after:'.'}}]});
        return jsonResponse({key:'test',readable:true,count:2,hits:[
          {excerpt:'Input constraints apply.',match:'Input constraints',offset:0,page:1,start:0,
            passage:{excerpt:'Input constraints apply. This limits performance.',offset:0}}]});
      }
      return jsonResponse(body.params.action === 'recent' ? [] : { sources: [], items: [], folders: [] });
    case 'account':
      if(accountFixture&&body.params.op==='profile')return jsonResponse({profile:{name:'Tester',avatar:''},email:'tester@example.org',version:''});
      if(accountFixture&&body.params.op==='bind'){
        const req=body.params;
        const selected=accountFixture.local.find(l=>l.root===(req.localRoot||req.projectRoot));
        selected.binding=req.repo;
        if(selected.root===req.projectRoot)accountFixture.binding=req.repo;
        accountFixture.projects.push({repo:req.repo,name:req.name});
      }
      return jsonResponse(accountFixture||{login:''});
    case 'getUsageStats':
    case 'recordUsage': {
      const todayKey = new Date().toISOString().slice(0, 10);
      const previousDay = n => new Date(Date.parse(todayKey)-n*86400000).toISOString().slice(0,10);
      const todayHourly = new Array(24).fill(0);
      todayHourly[9] = 1200;
      todayHourly[21] = 2400;
      const monthHourly = new Array(24).fill(0);
      monthHourly[10] = 3600;
      monthHourly[21] = 7200;
      return jsonResponse({
        todayKey,
        daily: {
          [todayKey]:{readingSeconds:900,writingSeconds:3620},
          [previousDay(1)]:{readingSeconds:0,writingSeconds:300},
          [previousDay(2)]:{readingSeconds:300,writingSeconds:0},
        },
        today: { dateKey: todayKey, seconds: 4520, readingSeconds:900,readingHourly:{9:900}, annotationsCreated: 5, patchesApplied: 3, manualEdits: 1, hourly: todayHourly },
        week: {seconds:10800,hourly:monthHourly,readingHourly:{21:2400},readingSeconds:2400},
        month: {readingHourly:{21:2400},readingSeconds:2400, monthKey: todayKey.slice(0, 7), seconds: 14800, annotationsCreated: 18, patchesApplied: 12, manualEdits: 4, activeDays: 6, hourly: monthHourly },
        all: { readingHourly:{21:2400},readingSeconds:2400,seconds: 54000, annotationsCreated: 42, patchesApplied: 31, manualEdits: 9, activeDays: 15, hourly: monthHourly },
        activity: { activeDays: 15, currentStreak: 4, longestStreak: 7, days: { [todayKey]: { seconds: 4520, annotationsCreated: 5, patchesApplied: 3, manualEdits: 1 } } },
      });
    }
    case 'writingCheck':
      if(body.params.op==='rate')return jsonResponse({ratings:body.params.enabled?[body.params.tag]:[]});
      if(body.params.op==='stats')return jsonResponse({requests:3,completed:2,measured:2,priced:2,input:3000,hit:1950,reused:1,withSources:1,
        rated:1,helpful:1,falseAlarm:0,missed:1,contexts:{paragraph:{requests:1,completed:1,failed:0,input:1000,hit:650,
          forwarded:0,findings:2,measured:1,median:1250,p95:1250,samples:1,cost:null,rated:1,helpful:1,falseAlarm:0,missed:1}},
        forwarded:1,findings:4,cost:null,groups:{mcp:{requests:3,completed:2,failed:1,input:3000,hit:1950,forwarded:1,
          findings:4,measured:2,median:1250,p95:2200,samples:2,cost:null}},
        kinds:{sources:{requests:1,completed:1,failed:0,input:3000,hit:1950,forwarded:1,findings:4,
          measured:1,median:1250,p95:1250,samples:1,cost:{min:0.012,max:0.012}}}});
      if(body.params.op==='fileStart')return jsonResponse({fileSession:'tex-1',files:2,rows:[],deleted:0});
      if(body.params.op==='fileScan')return jsonResponse({unchanged:true});
      if(body.params.op==='autoPreview')return jsonResponse({provider:'auto.invalid',ticket:body.params.requested?'requested':'consent',
        requested:!!body.params.requested,canRequest:true,used:0});
      if(body.params.op==='autoEnable'||body.params.op==='autoPulse')
        return jsonResponse({enabled:true,nonce:'approved',used:0,limit:20,items:[],waiting:0});
      if(body.params.op==='autoStop')return jsonResponse({enabled:false});
      if(body.params.op==='local' && body.params.id==='ann-ai-1')return jsonResponse({id:'local',local:true,rules:{},
        ...localFindings({
          before:'With $\\theta = \\hat{\\theta} = \\theta_{\\rm nom}$ \\eqref{eq:one} \\eqref{eq:control_decomp} \\ref{fig:A} \\ref{fig:A} \\ref{fig:B}',
          after:'Under $\\theta_{\\rm nom}$ \\ref{fig:A}'},[],{entries:[],status:'partial'},'zh')});
      if(body.params.op==='local') return jsonResponse({id:'local',local:true,issues:[],rules:{},meta:{entries:0,coverage:[],glossary:'absent'}});
      if(body.params.op==='preview') return jsonResponse({provider:directFixture?.provider||'test.invalid',model:body.params.model,rules:{},ticket:'ok',
        paragraph:body.params.paragraph?{position:'middle',left:'Private opening.',right:'Private conclusion.',
          adjacent:body.params.bridge?{previous:'Prior paragraph.',next:'Following paragraph.'}:undefined}:undefined,
        paragraphDraft:body.params.paragraph?'Revised target.':undefined,neighbors:body.params.withContext?{previous:'Context preview only.'}:undefined,
        evidence:body.params.termChoice?{term:'input constraints',field:'控制理论',samples:[{id:'E1',title:'Test paper',venue:'Control',excerpt:'Input constraints apply.',locator:{page:1}}]}:undefined});
      if(body.params.op==='run' && directFixture)return jsonResponse(directFixture);
      if(body.params.op==='run') return jsonResponse({id:'private',selectionScope:'check:demo',
        termReport:body.params.termChoice?{term:'input constraints',field:'控制理论',items:[{id:'E1',relation:'same',
          excerpt:'Input constraints apply.',reason:'对象一致',title:'Test paper',venue:'Control',locator:{page:1}}]}:undefined,model:'gemini-4-neon',usage:{input:100,hit:50,output:40},
        elapsed:1250,flow:body.params.paragraph?{position:'middle',goal:'Private purpose.',role:'承接实验',link:'Private connection.',comparison:'平均时延 · 甲 6 ms < 乙 9 ms'}:undefined,withContext:!!body.params.withContext,
        issues:[{id:1,rule:'T',state:'uncertain',source:'after',quote:'task excitation',reason:'待核实术语',suggestion:'私有意见样本'},
          {id:2,rule:'C',source:'after',state:'issue',quote:'the repeated clause',reason:'主语不清，核对 $x_i$ 和 \\theta_{\\rm nom}',suggestion:'请明确主语'},
          ...(body.params.paragraph?[{id:3,rule:'P',source:'after',state:'uncertain',quote:'the repeated clause',reason:'前提不清',suggestion:'请核实前提'},
            {id:4,rule:'P',source:'after',state:'issue',quote:'caused',reason:'本段未给出因果证据',suggestion:'检查因果依据'},
            {id:5,relatedTo:4,rule:'M',source:'after',state:'issue',quote:'caused',reason:'相关性被改成因果性',suggestion:'恢复原来的相关性表述'}]:[])]});
      return jsonResponse({});
    case 'configureThink':
      if (body.params.action) thinkEnabled = body.params.action === 'enable';
      return jsonResponse({ count:thinkCount, projects:2, minimum:50, provider:'test.invalid', enabled:thinkEnabled, grant:thinkEnabled ? 'fixture' : '' });
    case 'thinkProgress':
      return jsonResponse({phase:'waiting'});
    case 'suggestThink':
      if (thinkGate) await thinkGate;
      return jsonResponse({ termReport:body.params.termChoice?{term:'input constraints',field:'控制理论',
        items:[{id:'E1',title:'Test paper',venue:'Control',locator:{page:1},relation:'same',reason:'同一对象。'}]}:undefined,
        id:'draft-1', note:'核对结论的适用范围。', reason:'需要限定条件。', examples:2, rules:1 });
    case 'chatConfig':
      return jsonResponse({ models: [{ id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
        {id:'gemini-4-neon', label:'Gemini 4 Neon', efforts:['low','high']}], defaultModel: 'deepseek-v4-pro', hasApiKey: true, keySource: 'env' });
    case 'writingOutline': {
      const {action, text, revision}=body.params;
      if(action==='history')return jsonResponse({entries:[{id:'old',time:1700000000000}]});
      if(action==='previewHistory')return jsonResponse({text:'# 旧大纲\n- [x] 旧任务'});
      if(action==='rules')return jsonResponse({enabled:true,upgrade:true,rules:'PA index',revision:'r1'});
      if(action==='mcp')return jsonResponse({enabled:false,revision:null});
      if(action==='setMcp')return jsonResponse({enabled:body.params.enable,saved:body.params.saved,revision:'v1',config:'absent'});
      if(action==='codexMcp')return jsonResponse({enabled:true,saved:true,revision:'v1',config:'managed'});
      if(action==='save'){
        if(revision!==outlineFixture.revision)throw Error('stale revision');
        outlineFixture={text,revision:String(Number(revision)+1)};
      }
      return jsonResponse(action==='poll'&&revision===outlineFixture.revision?{unchanged:true}:outlineFixture);
    }
    case 'gitWorkspace':
      return jsonResponse(gitFixture.request(body.params));
    case 'openProject':
      return jsonResponse({ root: fakeRoot, mainRelPath: 'main.tex', mainAbsPath: path.join(fakeRoot, 'main.tex'), texFiles: [{ rel: 'main.tex', abs: path.join(fakeRoot, 'main.tex'), size: 100, mtime: 0 }], git: gitFixture?.git || { isRepo: false, root: null, branch: null, dirty: false }, warnings: [] });
    case 'loadDocument': {
      if (documentGate) await documentGate;
      const file = body.params?.relPath;
      if (documentGates.has(file)) await documentGates.get(file);
      const doc = documentFixtures.get(file) || (body.params?.mode === 'diff' ? diffDoc : fakeDoc);
      return jsonResponse({ doc, annotations: [] });
    }
    case 'translateStart':
      return jsonResponse({ jobId: 'job-1', total: 0, cached: 0 });
    case 'translatePoll':
      return jsonResponse({ state: 'done', done: 0, total: 0, since: 0, results: [], errors: [] });
    case 'translateSelection':
      return jsonResponse({ zh: '【译】' + String((body.params && body.params.text) || ''), cached: false });
    case 'lookupWord':
      return jsonResponse({ word: String((body.params && body.params.word) || ''), phonetic: '/test/', partOfSpeech: 'n.', meanings: [{ pos: 'n.', zh: '测试释义' }], domainNote: '论文语境中的补充说明。', cached: false });
    case 'renderMath':
      if(body.params?.macros?.Ker || body.params?.untrusted) return jsonResponse({items:body.params.items.map(v=>
        renderMath(expandMacros(v.tex,new Map(Object.entries(body.params.macros||{}))),{display:v.display,untrusted:body.params.untrusted}))});
      return jsonResponse({ items: (body.params && body.params.items ? body.params.items : []).map(() => ({ html: '<span class="katex">math</span>', ok: true })) });
    case 'listAnnotations':
      return jsonResponse({ annotations: revisionFixture ? [revisionFixture] : finalizeFixture });
    case 'saveAnnotation': {
      const draft = body.params?.annotation;
      if (!revisionFixture || draft?.id !== revisionFixture.id || draft.note) return jsonResponse({});
      const { aiHistory, needsRevision, revisionRound, revisionBase, ...target } = revisionFixture;
      revisionFixture = { ...target, note: '', status: 'replied', aiResponse: aiHistory.at(-1) };
      return jsonResponse({ annotation: revisionFixture, revisionCancelled: true });
    }
    case 'pollProjectUpdates':
      return jsonResponse({ annotationsMtime: 0, annotationsSize: 0, texMtime: 0 });
    case 'applyAnnotationPatch':
      return jsonResponse({ appliedFile: 'main.tex', originalBackupPath: '.paperthink/originals/main.tex', backupPath: '.paperthink/backups/snap.tex' });
    case 'locateAnnotationLatex':
      // Simulate real async network latency so useEffect cleanup races are caught!
      await new Promise((resolve) => setTimeout(resolve, 25));
      if (manualLookupMiss) return jsonResponse({ originalLatex:'A much larger context.', matchedExact:false });
      return jsonResponse({ originalLatex: String((body.params && body.params.quote) || ''), matchedExact: true, file: 'main.tex', line: 10 });
    case 'applyDirectManualEdit':
      return jsonResponse({ appliedFile: 'main.tex', originalBackupPath: '.paperthink/originals/main.tex', backupPath: '.paperthink/backups/snap.tex' });
    case 'revertAnnotationPatch':
      return jsonResponse({ revertedFile: 'main.tex' });
    case 'rejectAnnotationProposal':
      return jsonResponse({});
    case 'finalizeAnnotations': {
      const ids = [...body.params.ids, ...(body.params.resolvedIds || [])];
      finalizeFixture = finalizeFixture.filter(item => !ids.includes(item.id));
      return jsonResponse({ ok: true, blocked: false, archivedCount: ids.length, archivedIds: ids });
    }
    default:
      return jsonResponse({});
  }
}

class FakeResizeObserver extends FakeObserver {}
class FakeIntersectionObserver extends FakeObserver {}

const sandbox = {
  window,
  document,
  CSS: { escape: value => String(value).replace(/["\\]/g, '\\$&') },
  navigator: window.navigator,
  localStorage: window.localStorage,
  fetch: mockFetch,
  console: {
    log: (...args) => console.log(...args),
    info: () => {},
    warn: () => {},
    error: (...args) => recordError(args.map((a) => (a && a.stack) || String(a)).join(' ')),
  },
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  queueMicrotask,
  requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
  cancelAnimationFrame: (id) => clearTimeout(id),
  getComputedStyle: window.getComputedStyle.bind(window),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
  ResizeObserver: FakeResizeObserver,
  IntersectionObserver: FakeIntersectionObserver,
  MutationObserver: window.MutationObserver,
  Event: window.Event,
  MouseEvent: window.MouseEvent,
  KeyboardEvent: window.KeyboardEvent,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  Text: window.Text,
  Blob: window.Blob,
  URL: window.URL,
  AbortController,
  TextDecoder,
  performance: window.performance,
  location: window.location,
  history: window.history,
  Promise,
};
const context = vm.createContext(sandbox);
window.__PAPERREAD_MANUAL_MOUNT__ = true;
vm.runInContext(source, context, { filename: 'paperread-client.js' });
if (!window.PaperThinkApp || typeof window.PaperThinkApp.create !== 'function') {
  console.error('FAIL: standalone client bundle did not expose window.PaperThinkApp');
  process.exit(1);
}
const PR = window.PaperThinkApp.create(React);
const App = PR.RootApp || PR.LayoutApp;
if (!App) {
  console.error('FAIL: PR.RootApp was not registered');
  process.exit(1);
}
const disposal = PR.mount(null, null);

const container = document.getElementById('root');
const reactRoot = ReactDOMClient.createRoot(container);
const flush = async (ms = 60) => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, ms));
};

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  —  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}
function hookErrorsNow() {
  return consoleErrors.filter((text) => /Rendered more hooks|Minified React error #310|Invalid hook call|React has detected a change in the order of Hooks|Cannot update a component .* while rendering/.test(text));
}
function renderErrorReports() {
  return reports.filter((report) => report.kind === 'render-error' || report.kind === 'window-error' || report.kind === 'unhandled-rejection');
}

async function main() {
  console.log('mounting real React app (landing) ...');
  reactRoot.render(React.createElement(App));
  await flush();
  check('landing render: no hook-order error', hookErrorsNow().length === 0, hookErrorsNow().slice(0, 2));
  check('landing render: main panel mounted', container.innerHTML.length > 50, `html ${container.innerHTML.length} chars`);
  container.querySelector('.pr-landing-library')?.click();
  await flush(100);
  check('PaperRead 使用独立工作区，来源设置归入全局设置',
    !!container.querySelector('.pr-root > .lib-dialog .lib-list') &&
    !container.querySelector('.pr-landing,.pr-modal.lib-dialog,.lib-manage'));
  container.querySelector('.lib-toolbar .pr-btn')?.click();
  await flush(110);
  const statsButton = container.querySelector('.pr-landing-top-actions .pr-tour-settings-target');
  check('首页提供 PaperRead 与 PaperWrite 两个入口并收起路径输入',
    container.querySelector('.pr-landing-library')?.textContent.includes('PaperRead') &&
    container.querySelector('.pr-landing-pick')?.textContent.includes('PaperWrite') &&
    !container.querySelector('.pr-path-input'));
  container.querySelector('.pr-landing-pick')?.click();
  await flush(80);
  check('PaperWrite 保留目录选择与手动路径', !!container.querySelector('.pr-write-folder') &&
    !!container.querySelector('.pr-write-open .pr-path-input'));
  container.querySelector('.pr-write-dialog .pr-modal-head button')?.click();
  await flush(120);
  check('主页保留设置入口并移除独立统计', !container.querySelector('.pr-landing-stats-btn') && !!statsButton && !container.querySelector('.prfx-stats-card'), 'stats closed');
  if (statsButton) statsButton.click();
  await flush(70);
  const statsDialog = container.querySelector('.pr-settings-dialog[role="dialog"]');
  const landingStatsCard = statsDialog?.querySelector('.prfx-stats-card');
  const landingHeatmapCells = container.querySelectorAll('.prfx-hm-cell:not(.prfx-hm-empty)');
  const hourlySvg = container.querySelector('.prfx-hourly-svg');
  const hourlyCurvePath = container.querySelector('.prfx-hourly-stroke');
  check(
    '账户页未登录保留 24 小时平滑曲线图与 365 天使用活动热力图',
    !!statsDialog?.querySelector('#pr-settings-pane-account:not([hidden]) .prfx-stats-card') && !!hourlySvg && !!hourlyCurvePath && !landingStatsCard?.querySelector('.pt-stats-more')?.open && /21:00–22:00/.test(landingStatsCard?.querySelector('.pt-stats-more')?.textContent || '') && landingHeatmapCells.length === 365,
    `card=${!!landingStatsCard} curve=${!!hourlyCurvePath} cells=${landingHeatmapCells.length}`,
  );
  check('统计共用同一张图绘制阅读与写作曲线',container.querySelectorAll('.prfx-hourly-svg .prfx-hourly-stroke').length===2 &&
    landingStatsCard?.textContent.includes('阅读') && landingStatsCard?.textContent.includes('写作'));
  for (const index of [1,2,3,0]) {
    landingStatsCard?.querySelectorAll('.prfx-stats-seg-btn')[index]?.click();
    await flush(40);
    check('切换统计周期仅保留一组总时长和读写曲线 '+index,
      landingStatsCard?.querySelectorAll('.prfx-stats-period-data').length===1 &&
      landingStatsCard?.querySelectorAll('.prfx-hourly-svg').length===1 &&
      landingStatsCard?.querySelectorAll('.prfx-hourly-hit').length===[24,7,30,3][index]);
    if(index){
      const modes=landingStatsCard.querySelectorAll('.pt-time-axis button');
      modes[1]?.click();await flush(45);
      const hours=landingStatsCard.querySelectorAll('.prfx-hourly-hit');
      hours[21]?.dispatchEvent(new window.MouseEvent('mouseover',{bubbles:true}));await flush(40);
      const popup=landingStatsCard.querySelector('.prfx-stats-pop-hourly');
      check('跨天按时段累计总时长并区分读写 '+index,hours.length===24&&
        popup?.querySelector('.prfx-stats-pop-total')?.textContent.includes('2 小时')&&popup.textContent.includes('40 分钟')&&popup.textContent.includes('1 小时 20 分钟'));
      modes[0]?.click();await flush(40);
    }
  }
  const lastCell = landingHeatmapCells[landingHeatmapCells.length - 1];
  const hasNativeCellTitle = !!(lastCell && lastCell.hasAttribute('title'));
  if (lastCell) {
    lastCell.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
  }
  await flush(40);
  const dayPop = container.querySelector('.prfx-stats-pop-day');
  check(
    '方格悬停展示日期、总时长和非零分项',
    !hasNativeCellTitle && !!dayPop && dayPop.querySelector('.prfx-stats-pop-head .prfx-stats-pop-total')?.textContent === '1 小时 15 分钟' &&
    dayPop.querySelectorAll('.prfx-stats-pop-row').length===2 && /阅读.*写作/.test(dayPop.textContent || '') && /年\d+月\d+日/.test(dayPop.textContent || ''),
    dayPop ? dayPop.textContent : 'missing',
  );
  for (const [offset,want,absent] of [[2,'写作','阅读'],[3,'阅读','写作'],[4,'无记录','阅读|写作']]) {
    landingHeatmapCells[landingHeatmapCells.length-offset].dispatchEvent(new window.MouseEvent('mouseover',{bubbles:true}));
    await flush(35);
    const tip = container.querySelector('.prfx-stats-pop-day')?.textContent;
    check('悬停只展示有时长的分项 '+offset, tip?.includes(want) && !new RegExp(absent).test(tip),tip);
  }
  const hit21 = container.querySelector('.prfx-hourly-hit[data-hour="21"]');
  const hasSvgTitle = !!container.querySelector('.prfx-hourly-svg title');
  if (hit21) {
    hit21.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
  }
  await flush(40);
  const hourPop = container.querySelector('.prfx-stats-pop-hourly');
  check(
    '24 小时曲线悬停展示统一风格浮窗卡片（无简陋 SVG title）',
    !hasSvgTitle && !!hourPop && /21:00–22:00/.test(hourPop.textContent || '') && hourPop.querySelector('.prfx-stats-pop-head .prfx-stats-pop-total')?.textContent === '40 分钟' &&
    hourPop.querySelectorAll('.prfx-stats-pop-dot').length===1 &&
    hourPop.querySelector('.prfx-stats-pop-dot').style.background === 'rgb(136, 84, 236)' &&
    hourPop.querySelector('.prfx-stats-pop-left').textContent === '写作',
    hourPop ? hourPop.textContent : 'missing',
  );
  const landingCardEl = container.querySelector('.pr-landing-card');
  const greetingEl = container.querySelector('.pr-landing-greeting');
  if (statsDialog) statsDialog.querySelector('.pr-modal-head button')?.click();
  await flush(210);
  const recentCard = container.querySelector('.pr-recent-card');
  const landingText = landingCardEl ? landingCardEl.textContent || '' : '';
  check(
    '关闭设置后首页继续显示问候语和最近项目',
    !!greetingEl &&
      /Writing is thinking on paper\./.test(greetingEl.textContent || '') &&
      !!statsButton && !container.querySelector('.prfx-stats-card') &&
      !!recentCard &&
      !/打开你的论文工程/.test(landingText) &&
      !container.querySelector('.pr-feature-grid') &&
      !/需要在「设置」中配置/.test(landingText),
    `greeting=${!!greetingEl} recentCard=${!!recentCard}`,
  );
  const guideBtn = container.querySelector('.pr-guide-btn');
  if (guideBtn) guideBtn.click();
  await flush(30);
  const helpOptions = Array.from(container.querySelectorAll('#pr-help-options button'));
  const tourOption = helpOptions.find((button) => /新手导览/.test(button.textContent || ''));
  const manualOption = helpOptions.find((button) => /使用说明/.test(button.textContent || ''));
  if (manualOption) manualOption.click();
  await flush(50);
  const guideModal = container.querySelector('.pr-guide-body');
  const guideTopics = container.querySelectorAll('.pr-guide-nav [role="tab"]');
  check('手册初始仅展开入门分类',guideTopics.length===2 && guideModal.querySelectorAll('[data-guide-group]').length===5);
  guideModal.querySelector('[data-guide-group=settings]').click();
  await flush(30);
  const hasUpdates=!!guideModal.querySelector('#pr-guide-tab-updates');
  guideModal.querySelector('[data-guide-group=message]').click();
  await flush(30);
  const guideWriting = container.querySelector('#pr-guide-tab-writing');
  if (guideWriting) guideWriting.click();
  await flush(30);
  check(
    '主页「帮助」提供新手导览，使用说明包含论文写作和软件更新',
    !!guideBtn && !!tourOption && !!guideModal && hasUpdates && !guideModal.querySelector('#pr-guide-tab-updates') &&
      guideWriting?.getAttribute('aria-selected') === 'true' && /打开蓝色批注并审批/.test(guideModal.textContent || ''),
    `topics=${guideTopics.length}`,
  );
  const guideSearch=container.querySelector('.pr-guide-filter input');
  enterField(guideSearch,'paperthink-backup');
  await flush(40);
  check('使用说明按正文检索，显示对应章节和条目',guideModal.querySelectorAll('[role=tab]').length===1 &&
    guideModal.querySelector('#pr-guide-tab-account') && guideModal.querySelector('.pr-guide-sec')?.textContent.includes('核对备份范围与文件清单'));
  enterField(guideSearch,'帮我查 相邻段');
  await flush(40);
  const flowStep=guideModal.querySelector('.pr-guide-sec[open] .pr-guide-step[open]');
  check('手册直达帮我查的段间衔接步骤并高亮，隐藏无关步骤',
    flowStep?.querySelector('mark')?.textContent==='相邻段' && guideModal.querySelectorAll('.pr-guide-step[open]').length===1 &&
    !guideModal.querySelector('.pr-guide-answer')?.textContent.includes('TeX 文件变更'));
  enterField(guideSearch,'GLOSSARY.md [');
  await flush(25);
  check('搜索标点按字面处理',!!guideModal.querySelector('[role=status]'));
  enterField(guideSearch,'not-a-valid-topic-2045');
  await flush(40);
  check('手册搜索无结果时显示提示',!!guideModal.querySelector('[role=status]'));
  guideModal.querySelector('.pr-guide-filter button')?.click();
  await flush(40);
  check('清空搜索恢复分类和原章节',guideModal.querySelectorAll('[data-guide-group]').length===5 &&
    guideModal.querySelector('#pr-guide-tab-writing')?.getAttribute('aria-selected')==='true');
  const closeGuideBtn = container.querySelector('.pr-guide-dialog .pr-modal-head button');
  if (closeGuideBtn) closeGuideBtn.click();
  await flush(40);

  // Right-click on Recent Project card -> context menu (Open / Rename / Copy path / Remove) + inline rename
  const mixed = PR.recentActivity(['legacy-a','legacy-b'],[{id:'read',time:1}]);
  check('升级前的工程顺序保留，最新阅读记录排在前面',
    mixed[0].paper?.id === 'read' && mixed[1].path === 'legacy-a' && mixed[2].path === 'legacy-b');
  check('首页写作记录沿用入口图标', !!recentCard?.querySelector('.pr-workspace-mark') && recentCard.dataset.kind === 'write' && !recentCard.querySelector('.pr-recent-kind'));
  if (recentCard) {
    recentCard.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 260 }));
  }
  await flush(40);
  const recentCtx = container.querySelector('.pr-ctxmenu');
  const renameMenuItem = recentCtx
    ? Array.from(recentCtx.querySelectorAll('.pr-ctxmenu-item')).find((b) => /重命名/.test(b.textContent || ''))
    : null;
  check(
    '首页「最近打开」卡片右击弹出菜单（打开工程 / 重命名显示名 / 复制路径 / 从列表移除）',
    !!recentCtx && !!renameMenuItem && /从列表移除/.test(recentCtx.textContent || ''),
    recentCtx ? recentCtx.textContent : 'missing',
  );
  if (renameMenuItem) renameMenuItem.click();
  await flush(40);
  const renameInput = container.querySelector('.pr-recent-rename-input');
  if (renameInput) {
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    nativeSetter.call(renameInput, '我的第三篇论文');
    renameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    renameInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }
  await flush(50);
  const renamedNameEl = container.querySelector('.pr-recent-card .pr-recent-name');
  check(
    '重命名项目后首页卡片立即显示自定义名称并持久化保存',
    !!renamedNameEl && renamedNameEl.textContent === '我的第三篇论文',
    renamedNameEl ? renamedNameEl.textContent : 'missing',
  );

  console.log('\nopening project + loading document (the crash path) ...');
  const actions = PR.getActions();
  const frameBridge = new window.EventTarget();
  const frameCommands = [];
  const notifyFrame = data => frameBridge.dispatchEvent(new window.MessageEvent('message',{data}));
  frameBridge.postMessage = data => {
    frameCommands.push(data);
    if (data === 'pt-frame-ready') notifyFrame('pt-frame-normal');
    if (data === 'pt-frame-toggle') notifyFrame('pt-frame-max');
  };
  window.chrome = {webview:frameBridge};
  actions.openPath(fakeRoot);
  await flush(120);
  const store = PR.getStore();
  const snapshot = store.getSnapshot();
  check('document loaded into store', !!snapshot.doc, snapshot.doc ? `${snapshot.doc.stats.blocks} blocks` : 'none');
  check('document render: no hook-order error', hookErrorsNow().length === 0, hookErrorsNow().slice(0, 2));
  check('document render: no ErrorBoundary report', renderErrorReports().length === 0, renderErrorReports().slice(0, 1));
  check('document render: title rendered', container.textContent.includes('Test Paper on Adaptive Control'));
  const frameKeys = container.querySelectorAll('.pr-window-controls button');
  check('桌面标题栏收到宿主确认后显示三个窗口操作', frameKeys.length === 3 && frameCommands.includes('pt-frame-ready'));
  frameKeys[1]?.click();
  await flush(40);
  check('最大化后同步还原按钮', frameCommands.includes('pt-frame-toggle') && frameKeys[1]?.title === '向下还原');
  notifyFrame('pt-frame-normal');
  await flush(30);
  const toolbarProjName = container.querySelector('.pr-project-name');
  check('阅读页顶栏同步显示自定义重命名后的项目名', !!toolbarProjName && toolbarProjName.textContent === '我的第三篇论文', toolbarProjName ? toolbarProjName.textContent : 'missing');

  const tabs=container.querySelectorAll('.wp-tabs button');
  tabs[1]?.click();await flush(130);
  const prior=outlineFixture.text;
  container.querySelector('.wp-history-open')?.click();await flush(160);
  check('预览历史同时展示大纲和待办进度',container.querySelector('.wp-history pre')?.textContent.includes('旧大纲') &&
    container.querySelector('.wp-history small')?.textContent.includes('0/1 → 1/1'));
  container.querySelector('.wp-history .pr-btn')?.click();await flush(90);
  check('载入历史只生成草稿，不覆盖已保存文件',outlineFixture.text===prior &&
    container.querySelector('.wp-source textarea')?.value.includes('旧任务')&&container.querySelector('.wp-history-open')?.disabled);
  container.querySelector('.wp-save button')?.click();await flush(40);
  container.querySelector('.wp-tools[role=alert] button:last-child')?.click();await flush(60);
  check('放弃历史草稿可返回原版本',container.querySelector('.wp-source textarea')?.value===prior);
  container.querySelector('.wp-viewbar .wp-views button')?.click();await flush(40);
  tabs[2]?.click();
  await flush(100);
  const taskEl=s=>container.querySelector('.wp-todos '+s);
  check('目录与大纲旁可打开待办事项',tabs.length===3&&!!taskEl('.wp-task'));
  if(taskEl('.wp-task')){
    check('待办默认隐藏操作和归属选择',!taskEl('.wp-todo-line button[data-action]')&&!taskEl('select')&&!taskEl('.wp-place'));
    const taskInput=taskEl('.wp-new-task');
    enterField(taskInput,'修改引言');
    await flush(50);
    container.querySelector('[data-guide="outline.tasks"]')?.click();
    await flush(80);
    check('待办问号直达任务操作',!!container.querySelector('[data-guide-target="outline.tasks"]'));
    container.querySelector('.pr-guide-dialog .pr-modal-head button')?.click();
    await flush(80);
    check('关闭帮助保留输入',taskInput.value==='修改引言');
    taskEl('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
    await flush(90);
    check('新任务默认写入独立进度区',outlineFixture.text.endsWith('## 写作进度\n- [ ] 修改引言\n'));
    const revisionTask=()=>Array.from(container.querySelectorAll('.wp-todos .wp-todo-row')).find(el=>el.textContent.includes('修改引言'));
    container.querySelector('.wp-ai')?.click();
    await flush(100);
    const attached=PR.chat.state().outline;
    revisionTask().querySelector('input').click();
    await flush(100);
    check('勾选后刷新已附加的对话进度，保留旧快照',attached?.text.includes('[ ] 修改引言')&&
      PR.chat.state().outline?.text.includes('[x] 修改引言')&&
      PR.chat.state().outline?.revision===outlineFixture.revision&&!!taskEl('.wp-task input:checked'));
    PR.chat.close();
    await flush(60);
    taskEl('[data-filter=done]').click();await flush(60);
    check('已完成筛选只显示完成项',!!taskEl('.wp-task input:checked')&&!taskEl('.wp-task input:not(:checked)'));
    taskEl('.wp-task input:checked').click();
    await flush(60);taskEl('[data-filter=all]').click();
    await flush(80);
    check('重新打开已完成事项',!outlineFixture.text.includes('[x]'));
    revisionTask().dispatchEvent(new window.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    await flush(60);
    taskEl('[data-action=pin]').click();
    await flush(90);
    check('下次继续保存在大纲原任务上',outlineFixture.text.includes('修改引言 <!-- paperthink:next -->')&&
      !!taskEl('.wp-pinned'));
    tabs[0].click();
    await flush(80);
    const resumeTask=container.querySelector('.wp-resume-task');
    check('目录可直接继续指定任务',resumeTask?.textContent.includes('修改引言'));
    resumeTask?.click();
    await flush(100);
    check('继续进度区任务时进入待办，不显示内部标记',taskEl('.wp-task')?.textContent.includes('修改引言')&&
      !taskEl('.wp-task').textContent.includes('paperthink:next'));
    container.querySelector('.wp-back button')?.click();
    await flush(60);
    tabs[2].click();
    await flush(60);
    taskEl('.wp-task input').click();
    await flush(80);
    check('勾选即清除继续标记',!outlineFixture.text.includes('paperthink:next')&&!taskEl('.wp-pinned'));
    taskEl('.wp-task input:checked').click();
    await flush(80);
    tabs[1].click();
    await flush(80);
    check('大纲工具栏只保留三个视图',!container.querySelector('.wp-style')&&container.querySelectorAll('.wp-views button').length===3);
    const planText=()=>container.querySelector('.wp-preview').textContent;
    check('大纲隐藏进度章节和分散的任务',planText().includes('建立模型')&&!/写作进度|修改引言|核对假设/.test(planText()));
    container.querySelector('.wp-preview .wp-title').click();
    await flush(60);
    check('折叠题目说明保留章节',!planText().includes('建立模型')&&planText().includes('方法'));
    const parts=PR.taskParts('**7. 修改引言**（补充文献）');
    check('待办的编号、标题和说明分开显示',parts[0]==='7. 修改引言'&&parts[1]==='（补充文献）'&&PR.taskParts('验证：复核仿真')[1]==='复核仿真');
    PR.settingsFeature.open('appearance');
    await flush(100);
    container.querySelector('#pr-setting-outlineStyle').click();
    await flush(50);
    const styles=container.querySelectorAll('.pr-outline-styles button');
    styles[1].click();
    await flush(100);
    check('彩色分支沿用独立折叠状态并排除任务',!!container.querySelector('.wp-map')&&planText().includes('方法')&&!/建立模型|写作进度|修改引言|核对假设/.test(planText()));
    container.querySelector('.wp-map .wp-title').click();
    await flush(60);
    check('彩色分支展开主轴保留章节',planText().includes('建立模型')&&planText().includes('方法'));
    styles[0].click();
    PR.settingsFeature.close();
    await flush(100);
    tabs[2].click();await flush(60);
    enterField(taskEl('.wp-new-task'),'**7. 复核公式**（$\\Ker A$、$\\rank B$ 和 $\\myOp C$）');
    await flush(50);
    taskEl('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
    await flush(480);
    const detail=taskEl('.wp-task-detail');
    check('待办标题保持编号，说明单独一行，项目宏与常用算子均渲染',
      detail?.previousElementSibling.querySelector('.wp-task-title')?.textContent==='7. 复核公式'&&
      detail.querySelectorAll('.katex').length===3&&/Demo/.test(detail.textContent)&&!detail.textContent.includes('\\'));
    taskEl('.wp-fold').click();await flush(60);
    check('只看标题隐藏说明与章节',!!taskEl('.wp-task-title')&&!taskEl('.wp-task-detail')&&!taskEl('.wp-task-meta'));
    const beforeSwipe=outlineFixture.text;let swipeRow=revisionTask();
    const pointer=(type,x,y=0)=>swipeRow.dispatchEvent(new window.MouseEvent('pointer'+type,{bubbles:true,clientX:x,clientY:y}));
    pointer('down',0);pointer('move',5,90);pointer('up',5,90);
    pointer('down',80);pointer('move',40);pointer('up',40);
    await flush(60);
    check('竖向滚动和短滑不删除',beforeSwipe===outlineFixture.text);
    pointer('down',120);pointer('move',0);
    check('长滑达到删除阈值',swipeRow.dataset.armed==='true');
    pointer('up',0);await flush(120);
    check('滑动删除仅移除目标任务',!outlineFixture.text.includes('修改引言')&&!!taskEl('.wp-undo'));
    taskEl('.wp-undo button').click();await flush(100);
    check('撤销还原完整任务',outlineFixture.text===beforeSwipe);
    swipeRow=revisionTask();
    pointer('down',0);pointer('move',120);pointer('move',15);pointer('up',15);
    await flush(40);
    check('右滑后退回取消',outlineFixture.text===beforeSwipe);
    pointer('down',0);pointer('move',120);pointer('up',120);await flush(120);
    check('右滑完成保留任务',outlineFixture.text.includes('[x] 修改引言'));
    taskEl('[data-filter=done]').click();await flush(60);
    swipeRow=revisionTask();
    pointer('down',0);pointer('move',120);pointer('up',120);await flush(120);
    check('已完成项右滑重新打开',outlineFixture.text.includes('[ ] 修改引言'));
    taskEl('[data-filter=all]').click();await flush(60);
    tabs[0].click();
    await flush(80);
  }
  const writingPane = container.querySelector('.pr-readerpane');
  container.querySelector('.pr-library-toggle')?.click();
  await flush(90);
  check('从工程打开 PaperRead 时隔离写作栏',!!container.querySelector('.lib-list') &&
    writingPane?.closest('.pr-app-screen')?.style.opacity==='0');
  container.querySelector('.lib-toolbar .pr-btn')?.click();
  await flush(90);
  check('返回 PaperWrite 保留原阅读位置和文档节点',writingPane===container.querySelector('.pr-readerpane') &&
    !container.querySelector('.lib-dialog') && !writingPane?.closest('.pr-app-screen')?.style.opacity);
  // Failed translation badge click-to-retry check
  const snapJob = PR.translation && PR.translation.snapshot ? PR.translation.snapshot() : null;
  if (snapJob) {
    snapJob.state = 'done';
    snapJob.errorMap = { 'p1:0': 'timeout' };
    PR.fx.emit('translation-job', snapJob);
    await flush(50);
  }
  const retryBadge = container.querySelector('.prfx-badge-retry');
  const txStartsBefore = fetchCalls.filter((c) => c.method === 'translateStart').length;
  if (retryBadge) retryBadge.click();
  await flush(80);
  const txStartCallsAfter = fetchCalls.filter((c) => c.method === 'translateStart');
  const lastRetryCall = txStartCallsAfter[txStartCallsAfter.length - 1];
  check(
    '翻译失败红色标签可点击，点击后仅针对失败句子发起重译',
    !!retryBadge &&
      txStartCallsAfter.length === txStartsBefore + 1 &&
      lastRetryCall &&
      lastRetryCall.params &&
      Array.isArray(lastRetryCall.params.units) &&
      lastRetryCall.params.units.length === 1 &&
      lastRetryCall.params.units[0].unitId === 'p1:0',
    lastRetryCall && lastRetryCall.params && lastRetryCall.params.units ? `units=${lastRetryCall.params.units.length}` : 'missing',
  );

  console.log('\nstate transitions ...');
  async function transition(name, mutate, assertion) {
    try {
      mutate();
    } catch (error) {
      check(`${name}: mutation`, false, String(error && error.message ? error.message : error));
      return;
    }
    await flush(90);
    const errors = hookErrorsNow();
    check(`${name}: no hook-order error`, errors.length === 0, errors.slice(0, 2));
    check(`${name}: no render-error report`, renderErrorReports().length === 0, renderErrorReports().slice(-1));
    if (assertion) check(`${name}: rendered`, assertion(container), `html ${container.innerHTML.length}`);
  }

  await transition('diff mode', () => actions.setMode('diff'), () => /diff|对比|修改|新增|删除/.test(container.textContent));
  await transition('read mode back', () => actions.setMode('read'));
  await transition('selection highlight', () => actions.setSelection({ blockId: 'p1', sentenceKeys: ['p1:0'], text: 'Adaptive controllers use task excitation', quote: 'Adaptive controllers use task excitation', sectionPath: ['1', 'Introduction'], line: 10 }), () => container.querySelector('.pr-selected') !== null);
  {
    const box=document.createElement('div');
    document.body.append(box);
    const root=ReactDOMClient.createRoot(box);
    root.render(React.createElement(PR.WritingRulesButton,{root:'test-only-project'}));
    await flush(80);
    check('规则入口以圆点提示长文件',!!box.querySelector('.pt-writing-rules .pt-guide-dot'));
    root.render(React.createElement(PR.AutonomousWritingPanel,{fctx:PR.getFctx(),prefs:{checkModel:'flash'},config:{}}));
    await flush(100);
    box.querySelector('.pr-auto-lead>button')?.click();await flush(90);
    const rules=()=>box.querySelector('.pr-auto-writing-rules');
    rules()?.querySelector('.pr-auto-guidance-actions button:last-child')?.click();await flush(90);
    check('个人偏好明确展示跨论文与模型发送范围',rules()?.textContent.includes('跨论文'));
    if(rules()?.querySelector('textarea')){
      enterField(rules().querySelector('textarea'),'保留已定义的术语');await flush(50);
      rules().querySelector('form input[type=checkbox]')?.click();await flush(50);
      rules().querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
      await flush(80);
      const saved=fetchCalls.filter(c=>c.method==='writingFeedback').at(-1)?.params;
      check('可保存需独立复核的个人规则',saved?.personal&&saved.change?.audit&&rules().textContent.includes('保留已定义的术语'));
    }
    const guide=()=>rules()?.querySelector('.pt-guide-review');
    const guideButton=label=>[...guide().querySelectorAll('button')].find(b=>b.textContent.includes(label));
    const guideCalls=op=>fetchCalls.filter(c=>c.method==='writingGuide'&&c.params.op===op);
    check('长规范仅在本机提示，未展开、不自动调用模型',!guide()?.open && guide()?.textContent.includes('建议检查') && !guideCalls('run').length);
    guide()?.querySelector('summary')?.click();
    guideButton('预览 AI 整理')?.click();await flush(70);
    check('预览显示服务和原文，不默认附加其他文件或偏好',guide()?.textContent.includes('review.invalid') &&
      guide()?.textContent.includes('GUIDE_BEFORE') && guideCalls('preview').at(-1)?.params.refs.length===0 && !guideCalls('run').length);
    guideButton('确认发送')?.click();await flush(80);
    check('单独确认后才整理，建议默认未勾选',guideCalls('run').at(-1)?.params.ticket==='guide-preview' &&
      guide()?.textContent.includes('GUIDE_NEW') && guideButton('确认写入')?.disabled && !guideCalls('apply').length);
    guide()?.querySelector('.pt-guide-edit input')?.click();await flush(50);
    const options=guide().querySelectorAll('.pt-guide-edit input');
    check('显示预计缩减量，改变适用范围的建议只有提示',options.length===2 &&
      guide().textContent.includes('预计减少 3 个字符') && guide().textContent.includes('适用范围可能有变动'));
    options[1]?.click();await flush(50);
    check('涉及同一行的合并和改写不能一起提交',guideButton('确认写入')?.disabled &&
      guide().textContent.includes('请分开处理') && !guideCalls('apply').length);
    options[1]?.click();await flush(50);
    guideButton('确认写入')?.click();await flush(80);
    const apply=guideCalls('apply').at(-1)?.params;
    check('规范写入只使用所选行和结果票据',apply?.confirmed && apply.ticket==='guide-result' &&
      apply.lines.join(',')==='2' && !JSON.stringify(apply).includes('GUIDE_NEW') && guide()?.textContent.includes('减少 3'));
    root.unmount();box.remove();
  }
  await transition('chat panel open', () => actions.setPref('chatOpen', true), () => /对话|问|发送|chat/i.test(container.textContent));
  {
    const widths=[800,320,500];
    const writes=[];
    const formulas=widths.map((width,i)=>({
      style:{set zoom(value){writes.push(value?'fit'+i:'reset'+i);}},
      querySelector:()=>({get scrollWidth(){writes.push('read'+i);return width;}}),
    }));
    PR.chat.applyDisplayMathZoom({clientWidth:404,querySelectorAll:()=>formulas});
    check('AI 长对话先批量测量公式再统一缩放',writes.join(',')==='reset0,reset1,reset2,read0,read1,read2,fit0,fit2');
  }
  // Send actual DOM pointer events through the shared divider and app store.
  for (const side of ['outline','chat']) {
    const bar=container.querySelector('.pr-main > [data-divider-side='+side+']');
    const sign=side==='outline'?1:-1;
    const panel=container.querySelector(side==='outline'?'.pr-sidebar':'.pr-rightpanel');
    const attr=side==='outline'?'outlineOpen':'chatOpen';
    const visible=()=>container.querySelector('.pr-main').dataset[attr]==='true';
    const drag=async(type,x)=>{
      (type==='pointerdown'?bar:window).dispatchEvent(new window.MouseEvent(type,{
        bubbles:true,buttons:1,clientX:500+x*sign,cancelable:true
      }));
      await flush(5);
    };
    Object.defineProperty(bar.parentElement,'clientWidth',{configurable:true,value:1400});
    Object.defineProperty(panel,'offsetWidth',{configurable:true,value:300});
    await drag('pointerdown',0);
    await drag('pointermove',-32);
    await flush(35);
    const main=bar.parentElement;
    check(side+' resizes real column before release',main.style.gridTemplateColumns.includes('268px') && !bar.style.transform);
    let settled=0;
    main.addEventListener('pr-panels-resized',()=>settled++,{once:true});
    await drag('pointercancel',-32);
    check(side+' cancellation clears preview and resumes deferred work',!main.style.gridTemplateColumns && !main.dataset.sizing && settled===1);
    await drag('pointerdown',0);
    await drag('pointermove',-110);
    check(side+' minimum width buffer',visible());
    await drag('pointermove',-130);
    await drag('pointermove',-105);
    check(side+' reverse jitter stays folded',!visible());
    await drag('pointerup',-105);
    await drag('pointerdown',0);
    await drag('pointermove',60);
    check(side+' outward buffer',!visible());
    await drag('pointermove',80);
    await drag('pointerup',80);
    check(side+' restores existing panel',visible() && panel.isConnected);
    await drag('pointerdown',0);
    await drag('pointermove',-140);
    await drag('pointercancel',-140);
    check(side+' cancelled collapse restores panel',visible());
    delete panel.offsetWidth;
    delete main.clientWidth;
  }
  await transition('focus mode + section', () => { actions.toggleFocusMode(true); actions.setFocusSection('s1'); }, () => /显示全文|聚焦/.test(container.textContent));
  window.dispatchEvent(new window.KeyboardEvent('keydown', {key:'d',ctrlKey:true,cancelable:true}));
  await flush(90);
  const termInput=container.querySelector('.pt-terms form input');
  check('词典统一入口不显示快捷键与标签栏',!!termInput && !container.querySelector('.pt-terms kbd,.pt-term-tabs'));
  if (termInput) {
    for (const term of ['控制受限','input constraints']) {
      enterField(container.querySelector('.pt-terms form input'),term);
      await flush(50);
      container.querySelector('.pt-terms form button')?.click();
      await flush(100);
      check(term+' 查词后等待点击检索',!!container.querySelector('.pt-translation') && !termRequests.length);
      check(term+' 按语言区分用词建议',!!container.querySelector('.pt-term-review')===(term==='input constraints'));
      container.querySelector('.pt-term-search')?.click();
      await flush(100);
      check(term+' 默认检索全库期刊中的英文',termRequests[0]?.scope==='all' && termRequests[0]?.journals &&
        termRequests[1]?.query==='input constraints' && container.querySelector('.pt-result-line b')?.textContent==='2');
      if (term==='控制受限') {
        container.querySelector('.pt-check-usage')?.click();
        await flush(80);
        const field=container.querySelector('.pt-evidence input.pr-input');
        if (field) enterField(field,'控制理论');
        await flush(45);
        const verifyCalls=()=>fetchCalls.filter(c=>c.method==='verifyTerm');
        check('打开核验不发送片段，默认未选中',container.querySelector('.pt-evidence-confirm button')?.disabled && !verifyCalls().length);
        container.querySelector('.pt-evidence-paper input')?.click();
        await flush(60);
        check('选择后仍等用户确认',!verifyCalls().length);
        container.querySelector('.pt-evidence-confirm button')?.click();
        await flush(90);
        check('核验结果可展开查看命中搭配和数学对象',container.querySelector('.pt-usage-details')?.textContent.includes('控制输入'));
        check('只有确认的片段参与核验',verifyCalls().length===1 && verifyCalls()[0].params.refs.length===1 &&
          verifyCalls()[0].params.term==='input constraints' && !!container.querySelector('.pt-evidence [data-verdict=usage]'));
        container.querySelector('.pt-evidence .pt-result-line button:last-child').click();
        await flush(60);
        container.querySelector('.pt-evidence-aspects button:nth-child(3)').click();
        await flush(60);
        const quote=container.querySelector('.pt-evidence-quote');
        check('段落分析展示邻句并重置勾选，等待再次确认',quote.textContent.includes('This limits performance.') &&
          quote.querySelector('mark').textContent==='Input constraints' && container.querySelector('.pt-evidence-confirm button').disabled &&
          verifyCalls().length===1);
        container.querySelector('.pt-evidence-paper input').click();
        await flush(60);
        container.querySelector('.pt-evidence-confirm button').click();
        await flush(100);
        check('仅发送所见段落并分行展示写作建议',verifyCalls().length===2 && verifyCalls()[1].params.aspect==='paragraph' &&
          verifyCalls()[1].params.refs[0].excerpt===quote.textContent &&
          container.querySelector('.pt-evidence-advice')?.textContent.includes('先交代约束'));
        container.querySelector('.pt-save-analysis')?.click();
        await flush(80);
        check('收藏分析保留所选原文和方向',savedAnalysisFixture?.quote===quote.textContent &&
          savedAnalysisFixture.analysis.field==='控制理论' && container.querySelector('.pt-save-analysis')?.textContent.includes('已收藏'));
        container.querySelector('.pt-save-analysis')?.click();
        await flush(240);
        check('已收藏分析可在表达库分开查看原文和建议',container.querySelector('.pe-filter')?.value==='paragraph' &&
          container.querySelector('.pe-analysis')?.textContent.includes('先交代约束') &&
          container.querySelector('.pe-shelf mark')?.textContent===quote.textContent);
        container.querySelector('.pe-shelf .pr-modal-head>button')?.click();
        await flush(250);
        container.querySelector('.pt-evidence button')?.click();
        await flush(60);
        check('返回后保留词频',container.querySelector('.pt-result-line b')?.textContent==='2');
        container.querySelector('.pt-compare-open')?.click();
        await flush(60);
        const inputs=container.querySelectorAll('.pt-compare-edit input');
        check('中文译法对比预填去重候选',inputs[0]?.value==='input limits'&&inputs[1]?.value==='bounds on input');
        if(inputs.length){
          enterField(inputs[0],'INPUT   constraints');
          await flush(60);
          check('重复表达无法启动对比',container.querySelector('.pt-compare-run')?.disabled);
          enterField(inputs[0],'input limits');
          await flush(60);
          const before=termRequests.length;
          container.querySelector('.pt-compare-run')?.click();
          await flush(110);
          const rows=container.querySelectorAll('.pt-compare-results button');
          check('一次检索统计同一批论文，保留零命中候选',rows.length===3&&rows[2].textContent.includes('0 / 1')&&
            termRequests.length===before+2&&termRequests.at(-1)?.compare?.length===2);
          rows[1]?.click();
          await flush(75);
          check('切换表达直接显示相应原句和页码',container.querySelector('.pt-source-row mark')?.textContent==='input limits'&&
            container.querySelector('.pt-source-row')?.textContent.includes('p. 3')&&termRequests.length===before+2);
          container.querySelector('.pt-check-usage')?.click();
          await flush(75);
          check('切换到候选的范文分析不自动发送',container.querySelector('.pt-evidence>strong')?.textContent.includes('input limits')&&
            container.querySelector('.pt-evidence-quote mark')?.textContent==='input limits'&&verifyCalls().length===2);
          container.querySelector('.pt-evidence button')?.click();
          await flush(60);
          container.querySelectorAll('.pt-compare-results button')[2]?.click();
          await flush(60);
          check('切换到零命中表达时清空出处与分析入口',!container.querySelector('.pt-source-row,.pt-check-usage'));
        }
      }
      termRequests.length=0;
    }
    const nearbyInput=container.querySelector('.pt-terms form input');
    enterField(nearbyInput,'limited controlling');
    await flush(60);
    container.querySelector('.pt-term-actions button').click();
    await flush(100);
    const range=container.querySelector('.pt-term-scope select');
    range.value='target';
    range.dispatchEvent(new window.Event('change',{bubbles:true}));
    await flush(60);
    container.querySelector('.pt-term-search').click();
    await flush(110);
    check('目标期刊零命中保留精确词频，另列相近写法和页码',termRequests[0]?.scope==='target'&&
      termRequests[0]?.revision==='v1'&&container.querySelector('.pt-result-line b')?.textContent==='0'&&
      container.querySelector('.pt-nearby-page')?.textContent.includes('p. 1'),JSON.stringify(termRequests));
    container.querySelector('.pt-nearby-term')?.click();
    await flush(100);
    check('点击相近写法在同范围重新检索，不改写原输入',nearbyInput.value==='limited controlling'&&
      termRequests.at(-1)?.query==='input constraints'&&!!container.querySelector('.pt-source-row'));
    const beforeReturn=termRequests.length;
    container.querySelector('.pt-back-nearby')?.click();
    await flush(90);
    check('从候选出处返回时保留原词频与候选，不再检索',termRequests.length===beforeReturn&&
      container.querySelector('.pt-result-line b')?.textContent==='0'&&!!container.querySelector('.pt-nearby-term'));
    screening=true;
    const sent=()=>fetchCalls.filter(c=>c.method==='verifyTerm'&&c.params.session==='screen');
    enterField(nearbyInput,'gain');
    await flush(60);
    container.querySelector('.pt-term-search').click();
    await flush(140);
    container.querySelector('.pt-check-usage').click();
    await flush(70);
    enterField(container.querySelector('.pt-evidence input.pr-input'),'控制理论');
    const sentence=container.querySelector('.pt-evidence textarea');
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set.call(sentence,'Estimator gain');
    sentence.dispatchEvent(new window.Event('input',{bubbles:true}));
    await flush(60);
    const clickScreen=async selector=>{container.querySelector('.pt-evidence '+selector)?.click();await flush(100);};
    await clickScreen('.pt-screen-select');
    check('语义筛选预选最多五篇且不自动发送',container.querySelectorAll('.pt-evidence-paper input:checked').length===5&&!sent().length);
    await clickScreen('.pt-evidence-confirm button');
    const visible=()=>[...container.querySelectorAll('.pt-evidence-paper label b')].map(e=>e.textContent).join(',');
    check('同义组默认显示并保留源文献顺序',visible()==='Study 1,Study 4'&&sent()[0]?.params.context==='Estimator gain');
    await clickScreen('[data-group=offField]');
    check('跨领域样本与原文和页码一致',visible()==='Study 2'&&container.querySelector('.pt-evidence-paper').textContent.includes('p. 3')&&
      container.querySelector('.pt-evidence-paper').textContent.includes('样本 2'));
    await clickScreen('.pt-screen-next');
    check('继续筛选只预览剩余论文',visible()==='Study 5'&&sent().length===1);
    await clickScreen('.pt-evidence-confirm button');
    check('后续只发新片段，原有结果保持',sent()[1]?.params.refs.length===1&&sent()[1]?.params.refs[0].paper===5&&visible()==='Study 1,Study 4,Study 5');
    await clickScreen('[data-group=all]');
    check('完成筛选包含全部原文且没有重复请求',container.querySelectorAll('.pt-evidence-paper').length===6&&sent().length===2&&!container.querySelector('.pt-screen-next'));
    screening=false;
    termRequests.length=0;
    container.querySelector('.pt-terms .pr-modal-head > .pr-ibtn')?.click();
    await flush(320);
  }
  const reviewCalls=()=>fetchCalls.filter(c=>c.params?.action==='reviewExamples');
  const originalCopy=PR.fx.copyText;
  let reviewClipboard='';
  PR.fx.copyText=async text=>{reviewClipboard=text;return true;};
  container.querySelector('.pe-review-open')?.click();
  await flush(60);
  check('外部逐句推荐只预览，不默认分享',container.querySelector('.pe-review-send')?.disabled&&
    container.querySelector('.pe-review .pe-analysis')?.textContent.includes('先说明约束')&&
    reviewCalls().length===1&&reviewCalls()[0].params.op==='preview');
  container.querySelector('.pe-review input[type=checkbox]')?.click();
  await flush(45);
  container.querySelector('.pe-review-send')?.click();
  await flush(190);
  PR.fx.copyText=originalCopy;
  check('复制时只提交批注与所选范例的定位信息，保留原 PA 协议',reviewClipboard.includes('AI_REVIEW_GUIDE.md')&&
    reviewClipboard.includes('external-note · Test paper')&&reviewCalls().at(-1)?.params.op==='copy'&&
    reviewCalls().at(-1).params.picks[0].target==='external-note'&&!container.querySelector('.pe-review'));
  container.querySelector('.pe-review-open')?.click();
  await flush(60);
  container.querySelector('.pe-review-top')?.click();
  await flush(40);
  container.querySelector('.pe-review-guide')?.click();
  await flush(40);
  check('批量选用后写入指南仍要确认',reviewCalls().at(-1)?.params.op==='preview'&&
    container.querySelector('.pe-review .pr-modal-foot')?.textContent.includes('Git'));
  container.querySelector('.pe-review-send')?.click();
  await flush(180);
  check('确认后通过指南共享所选范例',reviewCalls().at(-1)?.params.op==='share'&&
    reviewCalls().at(-1).params.confirmed&&reviewCalls().at(-1).params.picks?.length===1&&!container.querySelector('.pe-review'));
  check('写作顶栏保留帮助与文献库，移除词典和查找入口',
    !!container.querySelector('.pr-toolbar .pr-reader-guide') && !!container.querySelector('.pr-toolbar .pr-library-toggle') &&
    !container.querySelector('.pr-toolbar .pr-find-toggle') && !container.querySelector('.pr-toolbar [aria-label="智能词典"],.pr-toolbar [aria-label="AI dictionary"]'));
  const findShortcut = new window.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true });
  window.dispatchEvent(findShortcut);
  await flush(70);
  const findInput = container.querySelector('.pr-find-input');
  check('Ctrl+F 打开全文查找并将焦点放在输入框', findShortcut.defaultPrevented && !!findInput &&
    document.activeElement === findInput, 'focused search input');
  if (findInput) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(findInput, 'ADAPTIVE CONTROLLERS');
    findInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    await flush(100);
    check('全文查找忽略大小写并显示命中数量', container.querySelector('.pr-find-count')?.textContent === '1 / 1');
    findInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush(65);
    check('Esc 关闭查找并恢复聚焦小节', !container.querySelector('.pr-find') && document.activeElement === container.querySelector('.pr-readerpane') && store.getSnapshot().prefs.focusMode === true);
  }
  await transition('font sizes', () => { actions.setReaderFontSize(20); actions.setUiFontSize(17); }, () => /--pr-font-size|pr-root/.test(container.innerHTML));
  accountFixture={login:'tester',projects:[],remotes:[{owner:'another',repo:'wrong'},{owner:'Tester',repo:'example-paper'}]};
  const otherPaper='F:\\another-paper';
  accountFixture.local=[{root:fakeRoot,remotes:accountFixture.remotes},{root:otherPaper,remotes:[{owner:'tester',repo:'fourth-paper'}]}];
  /* Reading & translation switches now live cleanly inside Settings (keeping main toolbar uncluttered) */
  check('主顶栏不再堆砌 4 个阅读/翻译开关', container.querySelectorAll('.pr-toolbar button[role="switch"]').length === 0, 'clean toolbar');
  if (PR.settingsFeature && typeof PR.settingsFeature.open === 'function') PR.settingsFeature.open(null);
  await flush(80);
  const openSetting = async id => {
    container.querySelector('#pr-setting-' + id)?.click();
    await flush(45);
  };
  check('账户与同步位于设置首位并默认打开',container.querySelector('.pr-nav-tabs button')?.id==='pr-settings-tab-account'&&
    !container.querySelector('#pr-settings-pane-account').hidden);
  const totals=()=>[true,false].map(linked=>container.querySelectorAll('.pt-branch[data-linked='+linked+'] .pt-paper').length).join(',');
  check('账户首屏显示邮箱，默认收起同步并移除页脚关闭',container.querySelector('.pt-identified .pt-me-sub')?.textContent==='tester@example.org'&&
    !container.querySelector('.pt-connections')&&!container.querySelector('.pr-settings-actions button'));
  await openSetting('projectSync');
  check('两篇已托管但未绑定的本机论文一起显示在待绑定分组',totals()==='0,2');
  container.querySelector('.pt-branch[data-linked=false] .pt-connect-alt')?.click();
  await flush(50);
  const [paperName,repoSelect]=container.querySelectorAll('.pt-link-project select');
  const boundRequests=()=>fetchCalls.filter(v=>v.method==='account'&&v.params.op==='bind');
  check('自动选择当前工程别名与本账号 GitHub 仓库，等待确认',
    paperName?.value==='我的第三篇论文'&&repoSelect?.value==='git:example-paper'&&
    !repoSelect.textContent.includes('wrong')&&boundRequests().length===0);
  if(repoSelect){
    repoSelect.value='create';
    repoSelect.dispatchEvent(new window.Event('change',{bubbles:true}));
    await flush(50);
    check('新建私有仓库保留自动识别的工程名，只需填写仓库名',paperName.value==='我的第三篇论文'&&
      container.querySelectorAll('.pt-link-project input').length===1&&container.querySelector('.pt-link-project .pr-btn-primary')?.disabled);
    repoSelect.value='git:example-paper';
    repoSelect.dispatchEvent(new window.Event('change',{bubbles:true}));
    await flush(50);
    container.querySelector('.pt-link-project .pr-btn-primary')?.click();
    await flush(80);
    const link=boundRequests()[0]?.params;
    check('手动确认只绑定正确仓库，未上传文件',boundRequests().length===1&&link?.detected&&link.confirm&&
      link.login==='tester'&&link.repo==='example-paper'&&link.name==='我的第三篇论文'&&link.projectRoot===fakeRoot&&
      !fetchCalls.some(v=>v.method==='account'&&v.params.op==='push'));
  }
  check('确认后只有目标论文移入已绑定组',totals()==='1,1'&&container.querySelector('.pt-joined')?.textContent.includes('example-paper'));
  check('备份与对比位于已绑定论文内，不重复显示仓库',!!container.querySelector('.pt-joined .pt-link-actions')&&!container.querySelector('.pt-joined .pt-endpoints'));
  container.querySelector('.pt-branch[data-linked=false] .pt-connect-now')?.click();
  await flush(90);
  check('不切换正文即可绑定另一篇，保留当前论文关联',totals()==='2,0'&&boundRequests()[1]?.params.localRoot===otherPaper&&accountFixture.binding==='example-paper');
  accountFixture.local=[];
  container.querySelector('.pt-paper-head button:last-child')?.click();
  await flush(75);
  container.querySelector('.pt-branch[data-linked=true] .pt-connect-now')?.click();
  await flush(65);
  check('无本机副本时下载入口先选择来源，确认前不会下载',!!container.querySelector('.pt-transfer select')&&
    !fetchCalls.some(v=>v.method==='account'&&v.params.op==='restore'));
  accountFixture=null;
  container.querySelector('#pr-settings-tab-appearance')?.click();
  await flush(50);
  check('外观与排版六组默认折叠', container.querySelectorAll('#pr-settings-pane-appearance [aria-expanded=false]').length === 6);
  const navSearch = container.querySelector('.pr-nav-search input');
  const searchSettings = async value => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(navSearch, value);
    navSearch.dispatchEvent(new window.Event('input', { bubbles: true }));
    await flush(50);
  };
  await searchSettings('no-such-setting');
  check('设置搜索无结果时保留当前面板', !!container.querySelector('.pr-nav-empty') &&
    !container.querySelector('#pr-settings-pane-appearance').hidden);
  await searchSettings('Zotero');
  check('搜索 Zotero 只显示 PaperRead', container.querySelectorAll('.pr-nav-tabs button').length === 1 &&
    !!container.querySelector('#pr-settings-tab-library'));
  navSearch.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await flush(100);
  check('回车展开对应来源，恢复完整导航', container.querySelector('#pr-setting-zotero')?.getAttribute('aria-expanded') === 'true' &&
    navSearch.value === '' && container.querySelectorAll('.pr-nav-tabs button').length === 8);
  container.querySelector('#pr-settings-tab-appearance')?.click();
  await flush(50);
  await openSetting('theme');
  check('展开模式可选择浅色深色和护眼', container.querySelectorAll('#pr-setting-panel-theme .pr-segments button').length === 3);
  await openSetting('material');
  check('展开材质后自动收起模式', container.querySelector('#pr-setting-panel-theme')?.hidden);
  const windowStyleButtons = container.querySelectorAll('[aria-labelledby="pr-settings-window-title"][role="group"] button');
  check('设置窗口默认使用液态玻璃', windowStyleButtons[1]?.getAttribute('aria-pressed') === 'true');
  windowStyleButtons[0]?.click();
  await flush(40);
  check('纯色设置窗口独立持久化', PR.loadPrefs().settingsGlass === false && !!container.querySelector('.pr-settings-dialog.pr-settings-solid'));
  const annotationStyleButtons = container.querySelectorAll('[aria-labelledby="pr-settings-annotation-dialog-title"][role="group"] button');
  check('批注弹窗默认使用实色背景', annotationStyleButtons[0]?.getAttribute('aria-pressed') === 'true' &&
    PR.loadPrefs().annotationGlass === false, 'solid default');
  annotationStyleButtons[1]?.click();
  await flush(40);
  check('批注弹窗可切换为液态玻璃并保存设置', annotationStyleButtons[1]?.getAttribute('aria-pressed') === 'true' &&
    PR.loadPrefs().annotationGlass === true && PR.loadPrefs().settingsGlass === false, 'glass persisted');
  windowStyleButtons[1]?.click();
  annotationStyleButtons[0]?.click();
  await flush(40);
  container.querySelector('#pr-settings-tab-library')?.click();
  await flush(60);
  check('文献来源与阅读整理默认折叠', container.querySelectorAll('#pr-settings-pane-library [aria-expanded=false]').length === 4);
  await openSetting('folders');
  check('文件夹操作独立展示', !!container.querySelector('#pr-setting-panel-folders button') && container.querySelector('#pr-setting-panel-zotero')?.hidden);
  container.querySelector('#pr-settings-tab-updates')?.click();
  await flush(50);
  desktopFixture = { ...desktopFixture, phase: 'available', availableVersion: '1.5.1', bytes: 1024, reusedFiles: 347 };
  const updateAction = () => container.querySelector('.pr-update-actions button')?.click();
  const updateText = () => container.querySelector('.pr-update-status')?.textContent || '';
  check('更新页保留独立版本入口和自动更新开关', !!container.querySelector('.pr-update-brand button.pr-update-notes') &&
    !!container.querySelector('.pr-update-policy button[role=switch]') && !container.querySelector('.pr-update-page .pr-model-row'));
  check('更新页不重复显示代理',!container.querySelector('.pr-update-page #pr-update-route'));
  container.querySelector('#pr-settings-tab-account')?.click();
  await flush(60);
  const proxySelect = container.querySelector('#pr-update-route');
  check('更新代理默认跟随系统', proxySelect?.value === 'system');
  proxySelect.value = 'manual';
  proxySelect.dispatchEvent(new window.Event('change', { bubbles:true }));
  await flush(40);
  const port = container.querySelector('.pr-update-port input');
  enterField(port, '65536');
  await flush(40);
  check('无效端口不能检查更新', port.getAttribute('aria-invalid') === 'true' && container.querySelector('.pt-sync .pt-gh-login')?.disabled);
  enterField(port, '7897');
  await flush(40);
  container.querySelector('#pr-settings-tab-updates')?.click();
  await flush(40);
  updateAction();
  await flush(70);
  check('手动端口传递给更新检查', fetchCalls.filter(c=>c.method==='checkDesktopUpdate').at(-1)?.params.route === '7897');
  check('更新只提示下载量', updateText().includes('需下载 1.0 KB') && !updateText().includes('复用'));
  updateAction();
  await flush(70);
  check('进度条显示传输量与速度，隐藏百分比', updateText().includes('512 B / 1.0 KB') &&
    updateText().includes('128 B/s') && !updateText().includes('%') &&
    container.querySelector('.pr-update-track')?.getAttribute('aria-valuenow') === '512');
  desktopFixture = { ...desktopFixture, received: 1024 };
  await flush(950);
  check('校验时不再显示下载速度', updateText().includes('正在校验') && !updateText().includes('/s'));
  desktopFixture = { ...desktopFixture, phase: 'ready' };
  await flush(950);
  check('就绪时给出简洁重启提示', updateText() === '版本 V1.5.1 已准备就绪，可重启应用并更新。');
  container.querySelector('#pr-settings-tab-reading')?.click();
  await flush(40);
  check('阅读与翻译三组默认折叠', container.querySelectorAll('#pr-settings-pane-reading [aria-expanded=false]').length === 3);
  await openSetting('reading');
  const settingsSwitches = Array.from(container.querySelectorAll('[role="dialog"] .prfx-settings-switches button[role="switch"]'));
  const sentenceSwitch = () => container.querySelector('.prfx-settings-switches button[aria-label="逐句对照"]');
  const sentenceToggle = sentenceSwitch();
  check('设置弹窗内包含全部 4 个阅读与翻译开关（中英对照/逐句对照/划词翻译/自动翻译）', settingsSwitches.length === 4 && !!sentenceToggle, settingsSwitches.length + ' switches');
  const resumeToggle = container.querySelector('.pr-settings-reader-resume button[role="switch"]');
  check('设置中默认开启继续上次位置', resumeToggle?.getAttribute('aria-checked') === 'true');
  resumeToggle?.click();
  await flush(40);
  check('继续上次位置可以关闭并持久保存', PR.getStore().getSnapshot().prefs.resumeReading === false && PR.loadPrefs().resumeReading === false);
  PR.getActions().setPref('resumeReading', true);
  const openModels = () => container.querySelector('#pr-settings-tab-models')?.click();
  const modelRow = id => container.querySelector('#pr-model-' + id);
  openModels();
  await flush(80);
  check('统一模型设置，十一项默认折叠', container.querySelectorAll('#pr-settings-pane-models .pr-model-trigger[aria-expanded=false]').length === 11 && modelRow('checkModel') && modelRow('insightModel') && modelRow('dictionary') && modelRow('outline-agents')?.getAttribute('aria-expanded') === 'false' &&
    !container.querySelector('#pr-settings-tab-model-usage, #pr-settings-tab-connection, #pr-settings-tab-preview'));
  check('已配置环境密钥可打开用量，体验官设置须先启用', !modelRow('model-usage')?.disabled && modelRow('think')?.disabled);
  modelRow('checkModel')?.click();
  await flush(90);
  const checkSelect=container.querySelector('#pr-model-panel-checkModel select');
  if (checkSelect) {
    checkSelect.value='gemini-4-neon';
    checkSelect.dispatchEvent(new window.Event('change',{bubbles:true}));
    await flush(80);
  }
  check('独立选择帮我查模型', checkSelect?.value==='gemini-4-neon');
  const checkMode=container.querySelector('#pr-model-panel-checkModel select[aria-label="点击帮我查"]');
  check('帮我查默认直接复核，设置中可改为本机优先',checkMode?.value==='direct');
  if(checkMode){
    checkMode.value='local';
    checkMode.dispatchEvent(new window.Event('change',{bubbles:true}));
    await flush(60);
  }
  const autoButton=label=>[...container.querySelectorAll('.pt-check-auto button')].find(b=>b.textContent===label);
  autoButton('开启…')?.click();
  await flush(90);
  check('自动检查单独预览费用与服务，确认前不启用',container.querySelector('.pt-check-auto')?.textContent.includes('auto.invalid') &&
    !fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='autoEnable'));
  autoButton('确认开启')?.click();
  await flush(90);
  check('本工程开启自动检查，显示次数',container.querySelector('.pt-check-auto')?.textContent.includes('0/20') &&
    fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='autoEnable' && c.params.ticket==='consent' && c.params.confirmed));
  autoButton('关闭')?.click();
  await flush(90);
  check('关闭自动检查',!!autoButton('开启…') && fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='autoStop'));
  autoButton('开启…')?.click();
  await flush(75);
  const trigger=container.querySelector('.pt-check-auto select');
  if(trigger){
    trigger.value='requested';
    trigger.dispatchEvent(new window.Event('change',{bubbles:true}));
    await flush(90);
  }
  check('MCP 按需模式单独预览，不自动授权',trigger?.value==='requested' &&
    container.querySelector('.pt-check-auto').textContent.includes('结果不通过 MCP 返回') &&
    !fetchCalls.some(c=>c.params?.op==='autoEnable' && c.params.requested));
  autoButton('确认开启')?.click();
  await flush(75);
  check('确认后才启用仅 MCP 指定的新改稿',fetchCalls.some(c=>c.params?.op==='autoEnable' &&
    c.params.requested && c.params.ticket==='requested' && c.params.confirmed) &&
    container.querySelector('.pt-check-auto').textContent.includes('仅 MCP 指定'));
  autoButton('关闭')?.click();
  await flush(75);
  check('默认不读取文件变更基线',!!autoButton('开始跟踪') && !fetchCalls.some(c=>c.params?.op==='fileStart'));
  autoButton('开始跟踪')?.click();
  await flush(75);
  check('单独启用文件变更，目录显示入口',!!autoButton('停止跟踪') && [...container.querySelectorAll('.pt-batch-link')].some(x=>x.textContent.includes('文件变更')));
  autoButton('停止跟踪')?.click();
  await flush(75);
  check('停止跟踪按文稿清理，目录入口消失',!!autoButton('开始跟踪') && !container.querySelector('.pt-batch-link') &&
    fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='fileStop' && c.params.fileSession==='tex-1'));
  modelRow('model-usage')?.click();
  await flush(100);
  const usageBlock=container.querySelector('.pt-check-session');
  usageBlock?.querySelector('summary')?.click();
  await flush(140);
  check('会话用量按授权来源展开，保留未知价格与转交口径',
    fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='stats' && c.params.details===true) &&
    ['65.0%','MCP 指定','1.25 s / 2.20 s','未知','1 / 4','附文献原句','¥0.01200'].every(s=>usageBlock?.textContent.includes(s)));
  check('按上下文统计复核评价，多个标签只计一份报告',
    ['已评价 / 完成报告','1 / 2','有帮助 / 有误报 / 有漏检','1 / 0 / 1','按上下文范围','段落分析'].every(s=>usageBlock?.textContent.includes(s)));
  modelRow('model-usage')?.click();
  await flush(80);
  modelRow('dictionary')?.click();
  await flush(60);
  const helpLink=modelRow('think').parentElement.querySelector('[data-guide="review.think"]');
  helpLink.click();
  await flush(50);
  check('未开启的功能仍可查看说明，定位到对应条目',!!container.querySelector('.pr-guide-sec[data-guide-target="review.think"]') &&
    container.querySelector('#pr-guide-tab-review')?.getAttribute('aria-selected')==='true');
  const linkedTopic=container.querySelector('.pr-guide-article header + [data-guide-target="review.think"]');
  const related=container.querySelector('.pr-guide-article .pr-guide-sec:not([data-guide-target])');
  check('从问号打开时，目标置顶，其余操作折叠',related&&!related.open&&linkedTopic?.open);
  linkedTopic?.querySelector('summary').click();
  await flush(30);
  check('置顶说明可独立收起',linkedTopic && !linkedTopic.open && !related?.open);
  related?.querySelector('summary').click();
  await flush(30);
  check('可展开查看同章其他操作',related?.open);
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  await flush(230);
  check('关闭说明不影响原设置展开状态', !container.querySelector('.pr-guide-dialog') &&
    modelRow('dictionary')?.getAttribute('aria-expanded')==='true' && document.activeElement===helpLink);
  check('词典模型配置与键位独立',!container.querySelector('#pr-settings-pane-models [data-hotkey]'));
  container.querySelector('#pr-settings-tab-keys')?.click();
  await flush(60);
  const shortcutField=container.querySelector('#pe-dictionary');
  shortcutField?.click();
  await flush(40);
  shortcutField?.dispatchEvent(new window.KeyboardEvent('keydown',{key:'k',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));
  await flush(60);
  check('可录制并保存词典快捷键',PR.loadPrefs().dictionaryShortcut==='Ctrl+Shift+K');
  shortcutField?.closest('.pk-row')?.querySelector('.pk-clear')?.click();
  await flush(50);
  check('删除组合键后词典显示未分配',PR.loadPrefs().dictionaryShortcut===''&&shortcutField?.textContent.includes('未分配'));
  shortcutField?.closest('.pk-row')?.querySelector('.pk-restore')?.click();
  await flush(50);
  check('可恢复默认词典快捷键',PR.loadPrefs().dictionaryShortcut==='Ctrl+D');
  openModels();
  await flush(70);
  modelRow('connection')?.click();
  await flush(40);
  const modelInput = container.querySelector('[role="dialog"] input[placeholder="deepseek-flash"]');
  const keyInput = container.querySelector('[role="dialog"] .prfx-key-input');
  const keyEyeBtn = container.querySelector('[role="dialog"] .prfx-key-eye');
  const keyTypeBefore = keyInput ? keyInput.getAttribute('type') : '';
  if (keyEyeBtn) keyEyeBtn.click();
  await flush(40);
  const keyTypeAfter = keyInput ? keyInput.getAttribute('type') : '';
  check(
    '设置弹窗默认值采用浅色 placeholder（deepseek-flash）且 API Key 支持星号掩码与小眼睛切换',
    !!modelInput && modelInput.value === '' && keyTypeBefore === 'password' && keyTypeAfter === 'text',
    `modelPh=${!!modelInput} key=${keyTypeBefore}->${keyTypeAfter}`,
  );
  function enterField(input, text) {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, text);
    input.dispatchEvent(new window.Event('input', { bubbles:true }));
  }
  if (modelInput) {
    enterField(modelInput, 'other-model');
    await flush(50);
    check('模型配置有未保存修改时用量与测试暂停', modelRow('model-usage')?.disabled && modelRow('test')?.disabled);
    check('外部 PA 协作不依赖内置模型配置', modelRow('outline-agents')?.disabled === false);
    enterField(modelInput, '');
    await flush(50);
    modelRow('outline-agents')?.click();
    await flush(90);
    const paButton=label=>Array.from(container.querySelectorAll('.wp-rules button')).find(el=>el.textContent.includes(label));
    const mcpCalls=()=>fetchCalls.filter(c=>['setMcp','codexMcp'].includes(c.params?.action));
    check('外部协作可升级旧目录且所有可选 MCP 来源默认关闭',!!paButton('升级为精简目录')&&
      container.querySelectorAll('.wp-mcp-scope input:not(:checked)').length===6&&!mcpCalls().length);
    container.querySelector('.wp-mcp-scope input')?.click();
    await flush(40);
    paButton('授权本工程')?.click();
    await flush(60);
    const permission=mcpCalls().at(-1)?.params;
    check('只授予所选来源，不自动改 Codex 配置',permission?.confirmed&&permission.saved&&!permission.library&&!permission.feedback&&!permission.rules&&!permission.preferences&&!permission.requests&&!!paButton('接入 Codex'));
    paButton('接入 Codex')?.click();
    await flush(45);
    check('安装需二次确认且可选通用 JSON 配置',!!paButton('确认新建')&&mcpCalls().length===1);
    paButton('确认新建')?.click();
    await flush(70);
    check('确认后写入本工程配置，提供关闭入口',mcpCalls().at(-1)?.params.install&&!!paButton('关闭并移除')&&!!paButton('复制 MCP JSON'));
    modelRow('connection')?.click();
    await flush(60);
    await flush(50);
    modelRow('chat')?.click();
    await flush(70);
    check('问答模型展开时配置与密钥框已收起', !!container.querySelector('#pr-model-panel-chat select') &&
      !container.querySelector('.prfx-key-input'));
  }
  if (sentenceToggle) {
    container.querySelector('#pr-settings-tab-reading')?.click();
    await flush(40);
    await openSetting('reading');
    sentenceSwitch().click();
    await flush(90);
    const offCount = container.querySelectorAll('[data-sid]').length;
    check('逐句对照 off: continuous layout keeps sentence anchors', offCount > 0 && store.getSnapshot().prefs.showSentences === false, 'spans=' + offCount + ' pref=' + store.getSnapshot().prefs.showSentences);
    sentenceSwitch().click();
    await flush(90);
    const onCount = container.querySelectorAll('[data-sid]').length;
    check('逐句对照 on: sentence spans restored', onCount > 0 && store.getSnapshot().prefs.showSentences === true, 'spans=' + onCount);
  }
  actions.setPref('previewMode', true);
  openModels();
  await flush(80);
  modelRow('think')?.click();
  await flush(90);
  const thinkSwitch = () => container.querySelector('.pr-think-settings [role="switch"]');
  const notice = () => container.querySelector('dialog.pr-think-notice');
  thinkSwitch()?.click();
  await flush(60);
  check('帮我想数据不足时显示解锁进度，不能开启', notice()?.querySelector('progress')?.value === 49 && !thinkEnabled);
  notice()?.querySelector('footer button')?.click();
  await flush(40);
  thinkCount = 50;
  thinkSwitch()?.click();
  await flush(60);
  check('帮我想数据说明默认未勾选', notice()?.querySelector('footer button:last-child')?.disabled && !thinkEnabled);
  check('确认页说明第三方服务且默认不分享其他工程', notice()?.textContent.includes('第三方') &&
    !notice()?.textContent.includes('test.invalid') && notice()?.querySelector('input')?.checked === false);
  notice()?.querySelector('.pr-think-link')?.click();
  await flush(40);
  check('跨工程说明明确包含内容和上限', notice()?.textContent.includes('原句') && notice()?.textContent.includes('最多 4 条'));
  notice()?.querySelector('footer button')?.click();
  await flush(40);
  notice()?.querySelectorAll('input')[1]?.click();
  await flush(35);
  notice()?.querySelectorAll('.pr-think-link')[1]?.click();
  await flush(40);
  check('数据使用说明独立显示', notice()?.textContent.includes('费用与留存') && !thinkEnabled);
  notice()?.querySelector('footer button')?.click();
  await flush(40);
  check('返回保留同意状态且不扩大范围', !notice()?.querySelector('input')?.checked && notice()?.querySelectorAll('input')[1]?.checked);
  await flush(35);
  notice()?.querySelector('footer button:last-child')?.click();
  await flush(50);
  check('第二次确认前仍未开启', !!notice()?.querySelector('.pr-think-important') && !thinkEnabled);
  notice()?.querySelector('footer button:last-child')?.click();
  await flush(60);
  check('确认后可单独选择帮我想模型', thinkEnabled && !!container.querySelector('.pr-think-settings select') && PR.loadPrefs().thinkGrant === 'fixture');
  const chooseThink = async (index, value) => {
    const select = container.querySelectorAll('.pr-think-settings select')[index];
    if (!select) return;
    select.value = value;
    select.dispatchEvent(new window.Event('change', {bubbles:true}));
    await flush(45);
  };
  check('已解锁后不重复显示满进度条', !container.querySelector('.pr-think-settings progress'));
  modelRow('auto')?.click();
  await flush(40);
  check('自动审改与帮我想分开配置', container.querySelector('#pr-model-panel-think')?.hidden && !container.querySelector('#pr-model-panel-auto')?.hidden);
  modelRow('think')?.click();
  await flush(40);
  await chooseThink(0,'gemini-4-neon');
  await chooseThink(1,'high');
  check('帮我想能独立保存 Gemini 高思考设置', PR.loadPrefs().thinkModel === 'gemini-4-neon' && PR.loadPrefs().thinkEffort === 'high');
  container.querySelector('#pr-settings-tab-appearance')?.click();
  await flush(60);
  openModels();
  await flush(60);
  check('返回体验官只保留一个总开关', container.querySelectorAll('.pr-settings-preview-row').length === 1);
  actions.setPref('previewMode', false);
  if (PR.settingsFeature && typeof PR.settingsFeature.close === 'function') PR.settingsFeature.close();
  await flush(60);
  await flush(300);
  settings.hasApiKey = false;
  PR.settingsFeature.open('models');
  await flush(110);
  check('无密钥仅允许展开模型配置', container.querySelectorAll('.pr-model-trigger:disabled').length === 9 && modelRow('checkModel')?.disabled && modelRow('insightModel')?.disabled &&
    !modelRow('connection')?.disabled && container.querySelector('.pr-settings-preview-row [role=switch]')?.disabled);
  modelRow('connection')?.click();
  await flush(55);
  const setupKey = container.querySelector('.prfx-key-input');
  if (setupKey) enterField(setupKey,'fixture');
  await flush(45);
  check('只填密钥尚未解锁', modelRow('model-usage')?.disabled);
  settings.hasApiKey = true;
  container.querySelector('.pr-settings-actions .pr-btn-primary')?.click();
  await flush(110);
  check('保存连接后原地解锁，无需重新打开设置', PR.settingsFeature.isOpen() && !modelRow('chat')?.disabled &&
    !modelRow('model-usage')?.disabled && modelRow('auto')?.disabled && savedSettingsPatch?.apiKey === 'fixture');
  PR.settingsFeature.close();
  await flush(320);
  PR.settingsFeature.open('reading');
  await flush(120);
  await openSetting('terminology');
  const glossaryInput = container.querySelector('#pr-settings-pane-reading #pr-settings-glossary');
  if (glossaryInput) setTextareaValue(glossaryInput, 'gain=增益');
  await flush(50);
  container.querySelector('.pr-settings-actions .pr-btn-primary')?.click();
  await flush(300);
  check('只编辑术语表不会改写模型连接', savedSettingsPatch?.glossary === 'gain=增益' &&
    Object.keys(savedSettingsPatch).length === 1);
  /* hover linkage works when on, and is disabled when off */
  const firstSent = container.querySelector('.pr-p .pr-sent[data-sid]');
  if (firstSent) {
    firstSent.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    await flush(30);
    const sid = firstSent.getAttribute('data-sid');
    check('逐句对照 on: hover highlights sentence pair', !!container.querySelector('[data-sid="' + sid + '"].pr-hl'), 'sid=' + sid);
    actions.setPref('showSentences', false);
    await flush(90);
    const stale = container.querySelector('.pr-hl');
    check('逐句对照 off: hover classes cleared', !stale);
    actions.setPref('showSentences', true);
    await flush(90);
  }

  /* exact phrase selection: translate selected words only (not the whole sentence) */
  if (actions.setPref) actions.setPref('selectionTranslate', true);
  await flush(30);
  function selectWordsInFirstSentence(wordCount) {
    const sent = container.querySelector('.pr-p .pr-sent[data-sid]');
    if (!sent) return '';
    let node = sent.firstChild;
    while (node && node.nodeType !== 3) node = node.firstChild;
    if (!node) return '';
    const text = node.nodeValue || '';
    const words = text.trim().split(/\s+/);
    const phrase = words.slice(0, wordCount).join(' ');
    const start = text.indexOf(phrase);
    if (start < 0) return '';
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + phrase.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.body.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, button: 0 }));
    return phrase;
  }
  const phrase = selectWordsInFirstSentence(2);
  await flush(260);
  const phraseCalls = fetchCalls.filter(function (call) { return call.method === 'translateSelection'; });
  const phraseRequest = phraseCalls.length ? phraseCalls[phraseCalls.length - 1].params.text : '';
  check('划词短语按选中文字翻译（不是整句）', !!phrase && phraseRequest === phrase, 'selected="' + phrase + '" requested="' + phraseRequest + '"');
  check('划词弹窗显示选中短语译文', /【译】/.test(container.textContent) && container.textContent.indexOf('【译】' + (phrase || '')) >= 0, (container.textContent.match(/【译】[^\n]{0,40}/) || [''])[0]);
  const countTerms=()=>fetchCalls.filter(c=>c.method==='smartTerm').length;
  const beforeLookup=countTerms();
  window.dispatchEvent(new window.KeyboardEvent('keydown',{key:'d',ctrlKey:true,cancelable:true}));
  await flush(180);
  check('Ctrl+D 直接查询选中短语，收起旧划词弹窗',countTerms()===beforeLookup+1 &&
    fetchCalls.filter(c=>c.method==='smartTerm').at(-1).params.term===phrase &&
    !!container.querySelector('.pt-term-review') && !container.querySelector('.prfx-selpop'));
  container.querySelector('.pt-terms .pr-modal-head > .pr-ibtn')?.click();
  await flush(330);
  /* single word selection goes to the dictionary */
  const word = selectWordsInFirstSentence(1);
  await flush(260);
  const dictCalls = fetchCalls.filter(function (call) { return call.method === 'lookupWord'; });
  check('单词选中调用词典 lookupWord', dictCalls.length > 0 && String(dictCalls[dictCalls.length - 1].params.word || '').toLowerCase() === String(word || '').toLowerCase(), 'word="' + word + '" calls=' + dictCalls.length);
  check('词典的论文语境说明显示为普通段落', container.querySelector('p.prfx-dict-domain')?.textContent === '论文语境中的补充说明。');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  /* --- full-featured annotation editor: bilingual + selection + AI + auto-save + single-slot stash --- */
  function setTextareaValue(el, value) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
  }

  actions.setPref('showZh', true);
  /* 1. Seed translation for p1 and ensure chat starts closed, then open annotation editor for p1 */
  if (actions.setTranslation) {
    actions.setTranslation({
      state: 'done',
      units: {
        'p1:0': { zh: '自适应控制器利用任务激励学习未知参数。' },
        'p1:1': { zh: '本文提出了一种主动激励方案。' },
      },
    });
  }
  if (PR.chat && typeof PR.chat.close === 'function') PR.chat.close();
  await flush(40);
  const firstPair = container.querySelector('.pr-p .pr-sent[data-sid="p1:0"]')?.parentElement;
  const firstZh = firstPair?.nextElementSibling;
  const secondEn = firstZh?.nextElementSibling;
  check('显式换行按原文一、译文一、原文二、译文二交错，句子 ID 保持不变',
    !!firstZh?.querySelector('.pr-zh-sent[data-sid="p1:0"]') &&
    !!secondEn?.querySelector('.pr-sent[data-sid="p1:1"]') &&
    !!secondEn?.nextElementSibling?.querySelector('.pr-zh-sent[data-sid="p1:1"]'));
  actions.openAnnotationEditor('p1');
  await flush(80);
  const annoBilingual = container.querySelector('.prfx-anno-bilingual');
  const annoZhEl = annoBilingual && annoBilingual.querySelector('.prfx-anno-zh');
  check(
    '标注弹窗显示中英对照预览区',
    !!annoBilingual && !!annoBilingual.querySelector('.prfx-anno-en') && !!annoZhEl && /自适应控制器/.test(annoZhEl.textContent || ''),
    annoZhEl ? annoZhEl.textContent.slice(0, 30) : 'missing',
  );

  /* 2. Selection translate works inside the annotation editor bilingual preview */
  const modalSent = container.querySelector('.prfx-anno-bilingual .pr-sent[data-sid]');
  let modalDictTriggered = false;
  let modalWord = '';
  if (modalSent) {
    let tnode = modalSent.firstChild;
    while (tnode && tnode.nodeType !== 3) tnode = tnode.firstChild;
    if (tnode && tnode.nodeValue) {
      const m = tnode.nodeValue.match(/[A-Za-z]{4,}/);
      if (m) {
        modalWord = m[0];
        const idx = tnode.nodeValue.indexOf(m[0]);
        const beforeDict = fetchCalls.filter((c) => c.method === 'lookupWord').length;
        const r = document.createRange();
        r.setStart(tnode, idx);
        r.setEnd(tnode, idx + m[0].length);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        document.body.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, button: 0 }));
        await flush(220);
        const afterDict = fetchCalls.filter((c) => c.method === 'lookupWord').length;
        modalDictTriggered = afterDict > beforeDict;
      }
    }
  }
  check('标注界面内划词查词正常工作', modalDictTriggered, 'lookupWord triggered in modal');
  check('标注预览只给选中的句子加线，正文不跟着标记',
    !!modalSent?.classList.contains('pr-selected') &&
    container.querySelectorAll('.prfx-anno-bilingual .pr-selected').length === 1 &&
    !container.querySelector('.pr-doc .pr-selected, .pr-selected-block'),
    'selection stays in the source preview');
  /* 3. AI chat opens alongside annotation editor without closing it */
  const aiBtn = Array.from(container.querySelectorAll('.prfx-anno-dialog-head-actions button')).find((b) => /AI 对话|AI Chat/.test(b.textContent || ''));
  if (aiBtn) aiBtn.click();
  await flush(80);
  check('标注界面内可同时使用右侧 AI 对话', !!container.querySelector('.prfx-anno-overlay-with-chat') && !!container.querySelector('.prfx-chat'), 'chat + editor open');
  check('AI 对话引用弹窗中选中的原词',
    !!modalWord && store.getSnapshot().selection?.text === modalWord && !container.querySelector('.pr-doc .pr-selected'),
    'exact selected text without reader shading');
  if (container.querySelector('.prfx-selpop')) {
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(60);
  }

  /* 4. Type a note, click blank backdrop -> stashes to side tab + in-doc marker */
  const noteArea = container.querySelector('.prfx-anno-textarea-lg');
  if (noteArea) setTextareaValue(noteArea, '暂存草稿测试内容');
  await flush(40);
  const overlayEl = container.querySelector('.prfx-anno-overlay');
  if (overlayEl) overlayEl.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  await flush(80);
  check('点击空白处收起到侧边暂存标识', !container.querySelector('.prfx-anno-dialog') && !!container.querySelector('.prfx-anno-stash-tab'), 'docked');
  check('正文段落显示已收起标注标记', !!container.querySelector('[data-block-id="p1"] .prfx-anno-stashed-mark'), 'in-doc badge');

  /* 5. Opening a second block (p2) and trying to stash triggers max-1 conflict warning */
  actions.openAnnotationEditor('p2');
  await flush(80);
  const overlay2 = container.querySelector('.prfx-anno-overlay');
  if (overlay2) overlay2.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  await flush(80);
  check('第二个地方收起时弹出最多1处提醒', !!container.querySelector('.prfx-anno-conflict'), 'conflict banner shown');
  const cancelBtn2 = Array.from(container.querySelectorAll('.prfx-anno-foot-right button')).find((b) => /取消|Cancel/.test(b.textContent || ''));
  if (cancelBtn2) cancelBtn2.click();
  await flush(60);

  /* 6. Clicking the side tab re-expands p1 with typed draft intact, and clicking × auto-saves */
  const stashMainBtn = container.querySelector('.prfx-anno-stash-main');
  if (stashMainBtn) stashMainBtn.click();
  await flush(80);
  const restoredNote = container.querySelector('.prfx-anno-textarea-lg');
  check('点击侧边标识重新展开并保留草稿', !!restoredNote && restoredNote.value === '暂存草稿测试内容', restoredNote ? restoredNote.value : 'missing');
  const savesBeforeClose = fetchCalls.filter((c) => c.method === 'saveAnnotation').length;
  const closeXBtn = container.querySelector('.prfx-anno-dialog-head-actions .prfx-iconbtn');
  if (closeXBtn) closeXBtn.click();
  await flush(120);
  const savesAfterClose = fetchCalls.filter((c) => c.method === 'saveAnnotation').length;
  check('点叉关闭时自动保存修改内容', savesAfterClose === savesBeforeClose + 1 && !container.querySelector('.prfx-anno-dialog'), 'saves=' + savesAfterClose);

  /* 7. Right-click on a sentence pops up context menu -> 单句批注 opens single-sentence editor */
  const secondSent = container.querySelector('.pr-p .pr-sent[data-sid="p1:1"]');
  if (secondSent) {
    secondSent.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 180 }));
  }
  await flush(60);
  const ctxMenu = container.querySelector('.prfx-ctxmenu');
  const sentMenuItem = ctxMenu && Array.from(ctxMenu.querySelectorAll('button')).find((b) => /单句批注|Annotate this sentence/.test(b.textContent || ''));
  check('右击句子弹出包含「单句批注」的上下文菜单', !!ctxMenu && !!sentMenuItem, sentMenuItem ? sentMenuItem.textContent : 'missing');
  if (sentMenuItem) sentMenuItem.click();
  await flush(80);
  const sentDialogTitle = container.querySelector('.prfx-anno-dialog-title');
  const sentEnBox = container.querySelector('.prfx-anno-bilingual .prfx-anno-en');
  const sentZhBox = container.querySelector('.prfx-anno-bilingual .prfx-anno-zh');
  check(
    '单句批注界面仅聚焦该单句并显示其中英对照',
    !!sentDialogTitle && /单句批注/.test(sentDialogTitle.textContent || '') &&
      !!sentEnBox && sentEnBox.textContent.indexOf('active excitation') >= 0 && sentEnBox.textContent.indexOf('Adaptive controllers') < 0 &&
      !!sentZhBox && sentZhBox.textContent.indexOf('主动激励方案') >= 0 &&
      window.getComputedStyle(sentEnBox.closest('.prfx-anno-dual')).gridTemplateColumns === 'minmax(0,1fr)',
    sentEnBox ? sentEnBox.textContent.slice(0, 50) : 'missing',
  );
  actions.setPref('showZh', false);
  await flush(40);
  check('关闭中英对照后单句批注只显示英文原句',
    !!container.querySelector('.prfx-anno-en') &&
    container.querySelectorAll('.prfx-anno-dual .prfx-anno-pane').length === 1 &&
    !container.querySelector('.prfx-anno-zh, .prfx-anno-zh-empty'));
  actions.setPref('showZh', true);
  await flush(40);
  const sentNoteArea = container.querySelector('.prfx-anno-textarea-lg');
  check('关闭体验官时隐藏帮我想', !container.querySelector('.pr-think-btn'));
  actions.setPref('previewMode', true);
  await flush(60);
  container.querySelector('.prfx-anno-note-head .pt-use-choice button')?.click();
  await flush(60);
  container.querySelector('.pt-saved-analyses')?.click();
  await flush(240);
  container.querySelector('.pe-attach-analysis')?.click();
  await flush(260);
  check('已收藏分析附到本次不会提前发送',container.querySelector('.pt-use-choice[data-selected=true]')?.textContent.includes('已收藏') &&
    !fetchCalls.some(c=>c.method==='suggestThink'));
  container.querySelector('.pt-use-choice[data-selected=true] button+button')?.click();
  await flush(50);
  container.querySelector('.prfx-anno-note-head .pt-use-choice button')?.click();
  await flush(90);
  const termBox=container.querySelector('.pt-terms form input');
  check('帮我想可从批注弹窗选择本机文献',!!termBox);
  if(termBox) {
    container.querySelector('.pt-target-scope')?.click();
    await flush(60);
    enterField(termBox,'input constraints');
    await flush(40);
    container.querySelector('.pt-terms form button').click();
    await flush(130);
    const field=container.querySelector('.pt-evidence input.pr-input');
    check('写作直接使用目标期刊和研究方向',field?.value==='控制理论' && termRequests.at(-1)?.session==='test' &&
      termRequests.findLast(r=>r.action==='textScope')?.scope==='target');
    container.querySelector('.pt-evidence-aspects button:nth-child(4)')?.click();
    await flush(40);
    container.querySelector('.pt-evidence-paper input')?.click();
    await flush(40);
    container.querySelector('.pt-evidence-confirm button')?.click();
    await flush(60);
    check('只附到当前批注，确认前不调用模型',!container.querySelector('.pt-terms') &&
      !!container.querySelector('.pt-use-choice[data-selected=true]') && !fetchCalls.some(c=>c.method==='suggestThink'));
  }
  let failThink, finishThink;
  thinkGate = new Promise((_, reject) => { failThink = reject; });
  const askThink = () => container.querySelector('.pr-think-btn')?.click();
  askThink();
  await flush(60);
  askThink();
  await flush(1100);
  check('帮我想加载中显示可悬停的进度与耗时，重复点击不会再发请求',
    !!container.querySelector('.pr-think-spinner') && /等待模型回复.*\d+ 秒/.test(container.querySelector('.pr-think-btn')?.getAttribute('data-pr-hint-detail')) &&
    fetchCalls.filter(c => c.method === 'suggestThink').length === 1 && !sentNoteArea?.value);
  const sentThink = fetchCalls.find(c => c.method === 'suggestThink')?.params;
  check('帮我想请求携带所选模型和思考档位',sentThink?.model === 'gemini-4-neon' && sentThink?.effort === 'high');
  check('单句核验只传当前选中的一处',sentThink?.termChoice?.purpose==='think' && sentThink.termChoice.refs.length===1 &&
    sentThink.termChoice.aspect==='argument' && sentThink.termChoice.refs[0].excerpt.includes('This limits performance.'));
  failThink(new Error('offline'));
  await flush(80);
  check('帮我想失败时显示错误和重试按钮', !container.querySelector('.pr-think-spinner') &&
    container.querySelector('.pr-think-result[role=alert] button')?.textContent.includes('重试'));
  thinkGate = new Promise(resolve => { finishThink = resolve; });
  container.querySelector('.pr-think-result button')?.click();
  await flush(50);
  if (sentNoteArea) setTextareaValue(sentNoteArea, '保留这条意见');
  await flush(40);
  finishThink();
  await flush(80);
  check('帮我想重试成功直接填入，保留等待期间的手写意见', sentNoteArea?.value === '保留这条意见\n核对结论的适用范围。');
  check('重试后显示用词核验报告并解除附件',container.querySelector('.pr-think-result .pt-use-report')?.textContent.includes('同一对象') &&
    !container.querySelector('.pt-use-choice[data-selected=true]'));
  thinkGate = null;
  if (sentNoteArea) setTextareaValue(sentNoteArea, '');
  await flush(40);
  askThink();
  await flush(60);
  askThink();
  await flush(60);
  check('再次帮我想不复用上次附件',!fetchCalls.filter(c=>c.method==='suggestThink').at(-1).params.termChoice);
  check('空白时直接填入，重新生成不重复堆叠', sentNoteArea?.value === '核对结论的适用范围。' && !container.querySelector('.pr-think-spinner'));
  if (sentNoteArea) setTextareaValue(sentNoteArea, '单句批注意见测试');
  await flush(40);
  if (sentNoteArea) setTextareaValue(sentNoteArea, '核对结论的适用范围。');
  await flush(40);
  const savesBeforeSent = fetchCalls.filter((c) => c.method === 'saveAnnotation').length;
  const closeSentX = container.querySelector('.prfx-anno-dialog-head-actions .prfx-iconbtn');
  if (closeSentX) closeSentX.click();
  await flush(120);
  const sentSaveCalls = fetchCalls.filter((c) => c.method === 'saveAnnotation');
  const lastSentSave = sentSaveCalls.length ? sentSaveCalls[sentSaveCalls.length - 1] : null;
  check('意见修改后改回仍记录为改过', lastSentSave?.params.think?.id === 'draft-1' && lastSentSave.params.think.edited === true);
  actions.setPref({ previewMode:false, thinkGrant:'' });
  check(
    '单句批注保存携带 sentenceId',
    sentSaveCalls.length === savesBeforeSent + 1 && lastSentSave && lastSentSave.params && lastSentSave.params.annotation && lastSentSave.params.annotation.sentenceId === 'p1:1',
    lastSentSave && lastSentSave.params && lastSentSave.params.annotation ? lastSentSave.params.annotation.sentenceId : 'none',
  );

  /* 8. Per-sentence blue frame + hover approval pill + clean 3-box modal (Modified EN+ZH / Diff / Original) */
  actions.setAnnotations([
    {
      id: 'ann-ai-1',
      proposalVersion: 'check-proposal',
      blockId: 'p1',
      sentenceId: 'p1:0',
      file: 'main.tex',
      sectionPath: ['1 Introduction'],
      line: 10,
      quote: 'Adaptive controllers use task excitation to learn unknown parameters.',
      note: 'input constraints 建议改得更专业。',
      suggestion: '',
      status: 'replied',
      aiResponse: {
        decision: 'modified',
        reply: '已按建议优化术语表述。**0 命中**，`local regime`。保留 \\cite{soloperto2020,lopez2021} 和式 \\eqref{eq:one}，待核对 \\cite{missing2026}。\n**$x^* + y^*$**\n\\begin{align*}x &= 1\\\\y &= 2\\end{align*}\n将 with \\theta = \\hat{\\theta} = \\theta_{\\rm nom} 简化为 under \\theta_{\\rm nom}。周期 T_r > 0 与 T_{\\rm rd} 不同，见 x_r(t)。`T_p`、T_r.tex、eq:control_decomp 和 some_field 保留。',
        originalLatex: 'Adaptive controllers use task excitation \\cite{soloperto2020,parsi2023} to learn unknown parameters.',
        proposedLatex: 'Adaptive controllers utilize task excitation for $H_\\infty$ control \\cite{soloperto2020,parsi2023,lopez2021} to identify unknown parameters. This ensures bounded convergence.',
        proposedZh: '【译】自适应控制器利用任务激励满足 $H_\\infty$ 控制指标 [16]–[18] 并辨识未知参数。这保证了有界收敛。',
        repliedAt: '2026-11-29T12:00:00.000Z',
      },
    },
  ]);
  await flush(80);
  PR.annotations.openPanel(PR.getFctx());
  await flush(60);
  const panelCite = container.querySelector('.prfx-anno-panel-ai .pr-cite');
  check('批注列表中的 AI 回复使用当前论文的文献编号', panelCite?.textContent === '[4, 6]', panelCite?.textContent);
  const blueSentSpan = container.querySelector('[data-sid="p1:0"].pr-sent-ai-replied');
  const bottomClutter = container.querySelector('[data-block-id="p1"] .prfx-anno-replied-mark');
  check('单句 AI 回复以蓝色框直接标注在对应句子上（无底部堆叠按钮）', !!blueSentSpan && !bottomClutter, blueSentSpan ? 'framed inline' : 'missing');

  // Hovering a multi-line blue-framed sentence pops up the floating 点击审批 pill tightly above the hovered line
  if (blueSentSpan) {
    blueSentSpan.getBoundingClientRect = () => ({ left: 40, top: 140, right: 680, bottom: 224, width: 640, height: 84 });
    blueSentSpan.getClientRects = () => [
      { left: 280, top: 140, right: 680, bottom: 164, width: 400, height: 24 },
      { left: 40, top: 170, right: 680, bottom: 194, width: 640, height: 24 },
      { left: 40, top: 200, right: 320, bottom: 224, width: 280, height: 24 },
    ];
    blueSentSpan.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true, clientX: 460, clientY: 182 }));
  }
  await flush(60);
  const hoverTip = container.querySelector('.prfx-sent-review-tip');
  const hoverTipBtn = container.querySelector('.prfx-sent-review-tip-btn');
  const tipLeft = hoverTip ? parseInt(hoverTip.style.left, 10) : 0;
  const tipTop = hoverTip ? parseInt(hoverTip.style.top, 10) : 0;
  check(
    '鼠标悬停跨行蓝框句子时，浮标紧贴当前悬停行与鼠标位置（不再漂到整段左上角）',
    !!hoverTip && !!hoverTipBtn && /点击审批/.test(hoverTipBtn.textContent || '') && tipTop === 138 && tipLeft >= 340 && tipLeft <= 460,
    hoverTip ? `left=${tipLeft}, top=${tipTop}` : 'missing',
  );
  if (hoverTipBtn) hoverTipBtn.click();
  await flush(140);

  // Verify clean 3-box structure:
  //   Box 1: shows modified EN + translated ZH by default, with 修改对比 & 显示原文 tabs
  //   Box 2: 问题 / 想法 (NO 修改建议 textarea!)
  //   Box 3: AI 审阅回复 below Box 2, with ✓ 认可并合入正文 (NO 退回重改 / 不采纳!)
  const dialogEl = container.querySelector('.prfx-anno-dialog');
  const modEn = container.querySelector('.prfx-anno-bilingual .prfx-anno-en');
  const modZh = container.querySelector('.prfx-anno-bilingual .prfx-anno-zh');
  const textareas = dialogEl ? dialogEl.querySelectorAll('textarea') : [];
  const aiCard = container.querySelector('.prfx-ai-card');
  const approveBtn = container.querySelector('.prfx-ai-card .prfx-btn-approve');
  const checkButton = label => [...aiCard.querySelectorAll('.pt-check button')].find(b=>b.textContent===label || b.getAttribute('aria-label')===label);
  const moreReviewActions=async()=>{
    const toggle=aiCard.querySelector('.pt-check-tools-toggle[aria-expanded=false]');
    if(toggle){toggle.click();await flush(50);}
  };
  const checkStart = checkButton('帮我查');
  check('本机优先模式显示带图标的独立按钮和本机检查提示',checkStart?.matches('button.pt-check-start:not(.pr-btn-ghost)') &&
    checkStart.querySelector('svg') && checkStart.dataset.prHintDetail?.includes('本机') &&
    aiCard.querySelector('.pt-check-head [data-guide="review.check"]'));
  const reviewCounts = () => Array.from(container.querySelectorAll('.prfx-toolbar-review [data-review-kind]'),
    el=>el.textContent).join('|');
  check('改稿附带回复只计一次，其他零项隐藏',reviewCounts()==='待审改稿 1',reviewCounts());
  checkButton('帮我查')?.click();
  await flush(100);
  check('本机检查范围默认收在更多操作里', !aiCard.querySelector('.pt-check-tools') &&
    !aiCard.textContent.includes('本机检查范围') && checkButton('AI 复核'));
  await moreReviewActions();
  check('优先本机核对，无模型预览或请求',aiCard.textContent.includes('本机检查范围') &&
    !aiCard.querySelector('.pt-check-rate') &&
    !fetchCalls.some(c=>c.method==='writingCheck' && ['preview','run'].includes(c.params.op)));
  aiCard.querySelector('.pt-check-tools-toggle')?.click();
  await flush(40);
  const mathRows=aiCard.querySelectorAll('.pt-check-equations');
  const reviewReply=aiCard.querySelector('.prfx-ai-reply');
  check('原文和改稿分行显示公式，相等条件有明确提示',mathRows.length===2 &&
    [...mathRows].every(e=>e.querySelector('.katex') && !e.querySelector('.katex-error')) &&
    mathRows[0].textContent.includes('=') && !mathRows[1].textContent.includes('=') && aiCard.textContent.includes('只保留了等式右端'));
  check('审阅回复识别无定界符的等式、下标和带参数的符号，跳过代码和文件名',
    reviewReply.querySelectorAll('.pr-math .katex').length===7 &&
    !/\\theta|\\hat|\\rm|x_r/.test(reviewReply.textContent) &&
    ['T_p','T_r.tex','eq:control_decomp','some_field'].every(s=>reviewReply.textContent.includes(s)));
  check('本机引用显示原编号、未知标签和次数变化，无默认截断',aiCard.textContent.includes('本机检查 · 2 项待核对') &&
    aiCard.querySelector('.pt-check-diff b')?.textContent==='(1)' && aiCard.textContent.includes('eq:control_decomp') &&
    aiCard.textContent.includes('2 → 1 次') && !aiCard.textContent.includes('fig:B') &&
    !/键名或出现次数|按出现次数比较/.test(aiCard.textContent));
  aiCard.querySelector('.pt-check-more')?.click();
  await flush(40);
  check('展开剩余引用无需 AI 复核',aiCard.textContent.includes('fig:B') &&
    !fetchCalls.some(c=>c.method==='writingCheck' && ['preview','run'].includes(c.params.op)));
  aiCard.querySelector('.pt-check-finding input')?.click();
  await flush(40);
  check('勾选时保留可编辑的原始 LaTeX，展示仍为公式',
    aiCard.querySelector('.pt-check textarea')?.value.includes('$\\theta = \\hat{\\theta}') &&
    aiCard.querySelectorAll('.pt-check-equations .katex').length===2);
  aiCard.querySelector('.pt-check-finding input')?.click();
  await flush(40);
  checkButton('AI 复核')?.click();
  await flush(100);
  check('检查前展示服务商且不调用模型',aiCard.textContent.includes('test.invalid') &&
    !fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='run'));
  await moreReviewActions();
  checkButton('段落分析')?.click();
  await flush(100);
  check('整段预览标出改稿，确认前没有付费请求',aiCard.textContent.includes('Private opening.') &&
    aiCard.querySelector('.pt-paragraph-text mark')?.textContent==='Revised target.' &&
    !fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='run'));
  checkButton('附上相邻段')?.click();await flush(70);
  check('跨段衔接预览前后段，不自动复核',aiCard.textContent.includes('Prior paragraph.') &&
    aiCard.textContent.includes('Following paragraph.') && !fetchCalls.some(c=>c.method==='writingCheck'&&c.params.op==='run'));
  checkButton('移除相邻段')?.click();await flush(70);
  check('移除相邻段后仍保留当前段落',!aiCard.textContent.includes('Prior paragraph.') && aiCard.textContent.includes('Private opening.'));
  checkButton('附上前后句')?.click();
  await flush(100);
  check('邻句逐次预览，未确认时没有发送',aiCard.textContent.includes('Context preview only.') &&
    !fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='run'));
  checkButton('确认检查')?.click();
  await flush(100);
  check('确认发送所预览的邻句',fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='run' && c.params.withContext===true));
  await moreReviewActions();
  checkButton('段落分析')?.click();
  await flush(100);
  checkButton('确认检查')?.click();
  await flush(100);
  check('可从普通报告升级到段落分析，不重复附加邻句',aiCard.textContent.includes('段中 · 承接实验') &&
    fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='run' && c.params.paragraph===true && !c.params.withContext));
  const checkCallsBeforeRead=fetchCalls.filter(c=>c.method==='writingCheck').length;
  aiCard.querySelector('.pt-paragraph-flow summary')?.click();
  await flush(50);
  const reviewed=aiCard.querySelector('.pt-paragraph-flow .pt-paragraph-text');
  check('报告内回看已确认的段落和高亮改稿，无须再请求模型',
    reviewed?.textContent==='Private opening. Revised target. Private conclusion.' &&
    reviewed.querySelector('mark')?.textContent==='Revised target.' &&
    fetchCalls.filter(c=>c.method==='writingCheck').length===checkCallsBeforeRead);
  check('直接展示本机数值对照，同一结论的第二条解释默认收起',aiCard.querySelector('.pt-check-comparison')?.textContent.includes('甲 6 ms < 乙 9 ms') &&
    checkButton('另看含义意见') && !aiCard.textContent.includes('相关性被改成因果性'));
  await moreReviewActions();
  checkButton('选主要意见')?.click();
  await flush(60);
  check('批量只选主要意见，不代选折叠的解释',aiCard.querySelectorAll('.pt-check-outbox textarea').length===4 &&
    !aiCard.textContent.includes('相关性被改成因果性'));
  checkButton('全不选')?.click();
  await flush(60);
  checkButton('另看含义意见')?.click();
  await flush(60);
  aiCard.querySelector('.pt-check-related .pt-check-reason')?.click();
  await flush(60);
  check('点击关联意见只选中该条，不连带选中外层意见',aiCard.querySelector('.pt-check-related input')?.checked &&
    aiCard.querySelectorAll('.pt-check-list input:checked').length===1);
  await moreReviewActions();
  checkButton('选主要意见')?.click();
  await flush(60);
  check('选了含义后补选其它意见，不重复选段落意见或自动交付',
    aiCard.querySelector('textarea[aria-label="交付意见 5"]')?.value==='恢复原来的相关性表述' &&
    !aiCard.querySelector('textarea[aria-label="交付意见 4"]') && aiCard.querySelectorAll('.pt-check-outbox textarea').length===4 &&
    fetchCalls.filter(c=>c.method==='writingCheck').length===checkCallsBeforeRead);
  checkButton('全不选')?.click();
  await flush(60);
  const sameClause=aiCard.querySelector('.pt-finding-group');
  check('AI 复核理由里的行内公式与裸符号均可排版',sameClause?.querySelectorAll('.pt-check-reason .katex').length===2);
  check('同一改稿引文只展示一次，两条意见各自可选',sameClause?.textContent.split('the repeated clause').length===2 &&
    sameClause.querySelectorAll('input').length===2);
  sameClause?.querySelectorAll('input')[1]?.click();
  await flush(50);
  check('同句勾选段落意见不会连带勾选可读性建议',aiCard.querySelector('textarea[aria-label="交付意见 3"]')?.value==='请核实前提' &&
    sameClause.querySelector('input')?.checked===false);
  const beforeBridge=fetchCalls.length;
  checkButton('补看相邻段')?.click();
  await flush(75);
  const pendingBridge=fetchCalls.slice(beforeBridge).filter(c=>c.method==='writingCheck');
  check('报告直接补看相邻段仅发起预览，说明对已选意见的影响',pendingBridge.length===1 &&
    pendingBridge[0].params.bridge && pendingBridge[0].params.op==='preview' &&
    aiCard.textContent.includes('Following paragraph.') && aiCard.textContent.includes('取消预览会保留原勾选'));
  checkButton('取消')?.click();
  await flush(60);
  check('取消补看不清空已选意见，不发送预览',aiCard.querySelector('textarea[aria-label="交付意见 3"]')?.value==='请核实前提' &&
    !aiCard.textContent.includes('Prior paragraph.') && !fetchCalls.slice(beforeBridge).some(c=>c.params?.op==='run'));
  await moreReviewActions();
  const rateBox=aiCard.querySelector('.pt-check-rate');
  check('评价入口默认收起',!!rateBox && !rateBox.open);
  rateBox?.querySelector('summary')?.click();
  const priorRatingCalls=fetchCalls.length;
  checkButton('有误报')?.click();
  await flush(60);
  const rateCalls=fetchCalls.slice(priorRatingCalls).filter(c=>c.method==='writingCheck');
  check('只提交评价标签和报告定位，不携带正文、上下文或勾选项',rateCalls.length===1 &&
    Object.keys(rateCalls[0].params).sort().join(',')==='enabled,model,op,projectRoot,report,tag' &&
    rateCalls[0].params.op==='rate' && rateCalls[0].params.tag==='falseAlarm' && rateCalls[0].params.report==='private' &&
    checkButton('有误报')?.getAttribute('aria-pressed')==='true' && aiCard.querySelector('textarea[aria-label="交付意见 3"]')?.value==='请核实前提');
  checkButton('有误报')?.click();
  await flush(60);
  check('再次点击取消评价，保留已选意见',checkButton('有误报')?.getAttribute('aria-pressed')==='false' &&
    aiCard.querySelector('textarea[aria-label="交付意见 3"]')?.value==='请核实前提');
  sameClause?.querySelectorAll('input')[1]?.click();
  await flush(50);
  check('仅显示私有核查，默认未选且不能直接转交',aiCard.textContent.includes('私有意见样本') && aiCard.textContent.includes('可读性') && !checkButton('同意并交给写作模型'));
  aiCard.querySelector('.pt-check input')?.click();
  await flush(60);
  check('勾选可编辑且不会发送',aiCard.querySelector('.pt-check textarea')?.value==='私有意见样本' &&
    !checkButton('同意并交给写作模型')?.disabled && !fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='deliver'));
  checkButton('加入转交清单')?.click();
  await flush(80);
  check('转交清单保留在本机，不自动写入或发给模型',!!checkButton('移出清单') &&
    container.querySelector('.pt-batch-link')?.textContent.includes('转交清单') &&
    !fetchCalls.some(c=>c.method==='writingCheck'&&['deliver','batchPreview','batchDeliver'].includes(c.params.op)));
  checkButton('移出清单')?.click();
  await flush(60);
  check('移出清单不影响当前勾选',!container.querySelector('.pt-batch-link') && aiCard.querySelector('.pt-check input')?.checked);
  const runCount=()=>fetchCalls.filter(c=>c.method==='writingCheck'&&c.params.op==='run').length;
  const originalRuns=runCount();
  checkButton('查原文')?.click();
  await flush(100);
  const checkQuery=container.querySelector('.pt-terms form input');
  check('查原文带入待核实术语，仅提供本机检索',checkQuery?.value==='task excitation' &&
    !container.querySelector('.pt-terms')?.textContent.includes('AI 查词'));
  if(checkQuery) {
    enterField(checkQuery,'input constraints');
    await flush(40);
    container.querySelector('.pt-terms form button').click();
    await flush(140);
    check('检索范围绑定改稿，不混用其他任务的依据',termRequests.findLast(r=>r.action==='textScope')?.purpose==='check:demo' &&
      !container.querySelector('.pt-evidence-aspects'));
    container.querySelector('.pt-evidence-paper input')?.click();
    await flush(50);
    container.querySelector('.pt-evidence-confirm button')?.click();
    await flush(90);
    checkButton('预览核验内容')?.click();
    await flush(100);
    check('附加原文、预览均不调用模型',runCount()===originalRuns && aiCard.querySelector('.pt-source-preview')?.textContent.includes('Input constraints apply.'));
    checkButton('确认检查')?.click();
    await flush(110);
    check('原句核验逐篇显示，旧勾选不自动转交',runCount()===originalRuns+1 &&
      aiCard.querySelector('.pt-use-report')?.textContent.includes('已核对原句') &&
      aiCard.querySelector('.pt-use-report blockquote')?.textContent==='Input constraints apply.' &&
      !checkButton('同意并交给写作模型') && !fetchCalls.some(c=>c.method==='writingCheck' && c.params.op==='deliver'));
  }
  checkButton('忽略')?.click();
  await flush(70);
  check('忽略不修改作者手写意见', !aiCard.textContent.includes('私有意见样本') &&
    !dialogEl.querySelector('.prfx-anno-textarea-lg').value.includes('私有意见样本'));
  PR.fx.setPref(PR.getFctx(),'checkMode','direct');
  await flush(60);
  const directStart=fetchCalls.length;
  const localDiff=localFindings({before:'From $x$ and \\ref{a}',after:'From $y$'},[],{entries:[],status:'absent'},'zh');
  directFixture={id:'quick',rules:{},...localDiff,model:'gemini-4-neon',usage:{input:100,output:40},elapsed:10,
    assessment:'保留了 $x_i$ 的定义，表述简洁。'};
  check('直接复核按钮预告发送范围和费用',checkButton('帮我查')?.dataset.prHintDetail?.includes('可能收费'));
  checkButton('帮我查')?.click();
  await flush(110);
  const directCalls=fetchCalls.slice(directStart).filter(x=>x.method==='writingCheck').map(x=>x.params);
  check('一次点击仅授权当前改稿，不附带文献或上下文',directCalls.map(x=>x.op).join()==='preview,run' &&
    directCalls[1].ticket==='ok' && directCalls[1].confirmed && !directCalls[1].withContext &&
    !directCalls[1].paragraph && !directCalls[1].bridge && !directCalls[1].termChoice && !checkButton('确认检查'));
  check('正面评价可排版公式，本机差异收起且不计作模型意见',aiCard.querySelector('.pt-check-assessment .katex') &&
    aiCard.querySelector('.pt-check-head [role=status][data-severity=clear]') &&
    aiCard.textContent.includes('AI 暂无修改建议') && !aiCard.querySelector('.pt-check-tools') &&
    !aiCard.querySelector('.pt-check-finding') && !checkButton('同意并交给写作模型'));
  await moreReviewActions();
  aiCard.querySelector('.pt-check-local button')?.click();
  await flush(70);
  check('展开本机比对无需付费或转交',aiCard.querySelectorAll('.pt-check-local .pt-check-finding').length===2 &&
    fetchCalls.slice(directStart).filter(x=>x.method==='writingCheck').length===2);
  checkButton('忽略')?.click();await flush(60);
  directFixture={...directFixture,id:'mixed',assessment:'建议核实条件。',issues:[...localDiff.issues,...[1,2].map(id=>({
    id,rule:'M',state:id===1?'uncertain':'issue',severity:'major',source:'after',quote:'term '+id,reason:'核对条件',suggestion:'检查 '+id}))]};
  checkButton('帮我查')?.click();await flush(90);
  const levels=[...aiCard.querySelectorAll('.pt-check-finding')];
  check('按严重程度排序，仅显示小色块，保留悬停提示和读屏名称',levels.map(x=>x.dataset.severity).join()==='major,minor' &&
    levels.every((x,i)=>{
      const marker=x.querySelector('.pt-check-level'),hint=i?'待核实':'重要';
      return marker?.title===hint && !marker.textContent && !x.querySelector('.pt-check-caption').textContent.includes(hint) &&
        x.querySelector('input').getAttribute('aria-label').includes(hint);
    }) && !aiCard.querySelector('[data-severity=clear]'));
  check('一份报告只显示一个标题，不展示次要操作、重复评价或转交按钮',
    aiCard.querySelectorAll('.pt-check-head').length===1 && !aiCard.querySelector('.pt-check-tools,.pt-check-assessment,.pt-check-submit') &&
    !checkButton('查原文') && !checkButton('段落分析') && !aiCard.querySelector('.pt-check-rate,.pt-check-local'));
  const firstReason=levels[0].querySelector('.pt-check-reason');
  const selection=window.getSelection(),textRange=document.createRange();
  textRange.selectNodeContents(firstReason);
  selection.removeAllRanges();selection.addRange(textRange);
  firstReason.click();await flush(30);
  check('拖选意见文字时不会勾选',!aiCard.querySelector('.pt-check-submit'));
  selection.removeAllRanges();
  const arrow=levels[0].querySelector('.pt-check-evidence summary');
  arrow.click();await flush(30);
  levels[0].querySelector('.pt-check-quote').click();await flush(30);
  check('展开和阅读摘录不改变勾选',arrow.parentElement.open && !aiCard.querySelector('.pt-check-submit'));
  arrow.click();
  firstReason.click();await flush(30);
  check('点击整段说明只勾选当前行',levels[0].querySelector('input').checked && !levels[1].querySelector('input').checked);
  levels[0].querySelector('strong').click();await flush(30);
  check('再点标题可以取消勾选',!aiCard.querySelector('.pt-check-submit'));
  await moreReviewActions();
  checkButton('全选 AI 意见')?.click();await flush(60);
  check('AI 数量和批量勾选均排除本机差异',aiCard.textContent.includes('2 条意见') &&
    aiCard.querySelectorAll('.pt-check-outbox textarea').length===2 && !aiCard.querySelector('.pt-check-local input'));
  await moreReviewActions();
  aiCard.querySelector('.pt-check-local button')?.click();await flush(60);
  check('展开本机差异后仍未选中',aiCard.querySelectorAll('.pt-check-local input:not(:checked)').length===2);
  aiCard.querySelector('.pt-check-tools-toggle').click();
  await flush(50);
  check('两条意见共用一个转交按钮，选中后不在每条意见下插入编辑框',
    aiCard.querySelectorAll('.pt-check-submit>button').length===1 && !aiCard.querySelector('.pt-check-finding textarea') &&
    aiCard.querySelector('.pt-check-outbox:not([open]) summary')?.textContent.includes('已选 2 条'));
  aiCard.querySelector('.pt-check-outbox summary').click();await flush(40);
  const firstEditor=aiCard.querySelector('.pt-check-outbox textarea');
  check('编辑区顺序跟随严重程度',firstEditor?.value==='检查 2');
  enterField(firstEditor,'');await flush(50);
  check('空意见不可交付',checkButton('同意并交给写作模型')?.disabled);
  enterField(firstEditor,'修订建议');await flush(50);
  levels[1].querySelector('input').click();await flush(50);
  check('取消勾选只移除对应意见，其他修改保留',aiCard.querySelectorAll('.pt-check-outbox textarea').length===1 &&
    aiCard.querySelector('.pt-check-outbox textarea')?.value==='修订建议' && !checkButton('同意并交给写作模型')?.disabled);
  levels[0].querySelector('input').click();await flush(50);
  check('取消最后一条后转交栏消失',!aiCard.querySelector('.pt-check-submit'));
  checkButton('忽略')?.click();await flush(60);
  directFixture={...directFixture,id:'single',assessment:'改后排除了边界值。',issues:directFixture.issues.slice(-1)};
  checkButton('帮我查')?.click();await flush(90);
  check('只有一条意见时结论只说一次，具体依据可展开',!aiCard.querySelector('.pt-check-assessment') &&
    aiCard.querySelector('.pt-check-reason')?.textContent==='改后排除了边界值。' &&
    aiCard.querySelector('.pt-check-evidence:not([open])')?.textContent.includes('核对条件'));
  checkButton('忽略')?.click();await flush(60);
  {
    const box=document.createElement('div');
    document.body.append(box);
    const root=ReactDOMClient.createRoot(box);
    directFixture={id:'default',provider:'test.invalid',issues:[],rules:{}};
    const start=fetchCalls.length;
    root.render(React.createElement(PR.WritingCheck,{fctx:PR.getFctx(),annotation:{id:'default',proposalVersion:'v1'}}));
    await flush(60);
    const ops=()=>fetchCalls.slice(start).filter(c=>c.method==='writingCheck').map(c=>c.params);
    check('未选择检查模型时打开批注不会触发复核',!ops().length);
    box.querySelector('.pt-check-start')?.click();await flush(80);
    check('未选择模型时不向其他服务自动发送正文',ops().length===1 && ops()[0].op==='preview' &&
      box.querySelector('[role=alert]') && box.textContent.includes('仅本机检查'));
    directFixture.provider='api.deepseek.com';
    box.querySelector('.pt-check-start')?.click();await flush(90);
    check('直连 DeepSeek 自动选择 Flash，重新点击可恢复',ops().length===3 && ops()[2].op==='run' &&
      ops()[2].model==='deepseek-flash' && !box.querySelector('[role=alert]') && box.textContent.includes('AI 暂无修改建议'));
    const base='https://www.dmxapi.cn/v1';
    const current=PR.getFctx();
    const dmx={...current,state:{...current.state,settings:{apiBase:base},prefs:{checkModel:'deepseek-v4-pro'}}};
    directFixture.provider='www.dmxapi.cn';
    root.render(React.createElement(PR.WritingCheck,{key:'dmx',fctx:dmx,model:'deepseek-v4-pro',annotation:{id:'dmx',proposalVersion:'v1'}}));
    await flush(60);
    box.querySelector('.pt-check-start')?.click();await flush(90);
    check('DMXAPI 国内站使用 Gemini 4 Neon，预览与执行的模型一致',ops().slice(3).map(x=>x.op).join()==='preview,run' &&
      ops().slice(3).every(x=>x.model==='gemini-4-neon') && box.textContent.includes('AI 暂无修改建议'));
    check('检查模型跟随连接，不把旧服务的模型传给新服务',
      PR.reviewChoice(base,{checkModel:'deepseek-flash'}).model==='gemini-4-neon' &&
      PR.reviewChoice(base,{checkModel:'choice',checkModelBase:base}).model==='choice' &&
      PR.reviewChoice('https://api.deepseek.com',{checkModel:'choice',checkModelBase:base}).model==='deepseek-flash' &&
      !PR.reviewChoice('https://other.invalid',{}).model);
    const multi={id:'one-report',rules:{},model:'gemini-4-neon',issues:[1,2,3].map(id=>({
      id,rule:'M',state:'issue',severity:id===2?'minor':'major',source:'after',title:'具体变化 '+id,
      quote:'excerpt '+id,reason:'private reason '+id,suggestion:'feedback '+id}))};
    root.render(React.createElement(PR.WritingCheck,{key:'one-report',fctx:dmx,initialReport:multi,
      annotation:{id:'one-report',proposalVersion:'v1'},onDeliver:send=>send('deliver')}));
    await flush(60);
    const boxes=box.querySelectorAll('.pt-check-list input');
    box.querySelector('.pt-check-level').click();await flush(30);
    box.querySelectorAll('.pt-check-reason')[1].click();await flush(30);
    const submit=box.querySelector('.pt-check-submit>button');
    check('三条意见共用一个确认按钮，选中时不发送',box.querySelectorAll('.pt-check-head').length===1 &&
      box.querySelectorAll('.pt-check-submit>button').length===1 && box.textContent.includes('具体变化 1') &&
      boxes[0].checked && boxes[1].checked && !boxes[2].checked &&
      !ops().some(x=>x.op==='deliver'));
    box.querySelector('.pt-check-outbox summary').click();
    enterField(box.querySelector('.pt-check-outbox textarea'),'edited');
    await flush(40);
    submit.click();await flush(80);
    const shared=ops().filter(x=>x.op==='deliver');
    check('一次确认只转交两条选中的最终文字',shared.length===1 && shared[0].confirmed &&
      JSON.stringify(shared[0].selected)===JSON.stringify([{id:1,text:'edited'},{id:3,text:'feedback 3'}]) &&
      !JSON.stringify(shared).includes('private reason'));
    root.unmount();box.remove();
  }
  directFixture=null;
  check('AI 回复支持 Markdown 加粗和行内代码', aiCard?.querySelector('.prfx-ai-reply strong')?.textContent === '0 命中' &&
    aiCard?.querySelector('.prfx-ai-reply code')?.textContent === 'local regime');
  check('审阅意见中的星号和多行公式不被 Markdown 拆开',
    !!aiCard?.querySelector('.prfx-ai-reply strong .pr-math .katex') &&
    !!aiCard?.querySelector('.prfx-ai-reply .pr-math-display .katex'));
  const replyCites = [...(aiCard?.querySelectorAll('.prfx-ai-reply .pr-cite') || [])];
  check(
    'AI 审阅回复解析已知引用和公式编号，缺失的引用保留原键供核对',
    replyCites.length === 2 && replyCites[0].textContent === '[4, 6]' && replyCites[1].textContent === '[?]' &&
      replyCites[1].dataset.prHint === '[missing2026]' && aiCard?.querySelector('.prfx-ai-reply .pr-ref')?.textContent === '(1)',
    replyCites.map((cite) => cite.textContent).join(' / '),
  );
  const hasRemovedBtns = !!(dialogEl && /退回重改|不采纳|修改建议/.test(dialogEl.textContent || ''));
  check(
    '3 框精简布局：顶部默认显示修改后英文+译文，去掉修改建议/退回重改/不采纳',
    !!modEn && /utilize task excitation/.test(modEn.textContent || '') &&
      !!modZh && /【译】/.test(modZh.textContent || '') &&
      textareas.length === 1 && !hasRemovedBtns &&
      !!aiCard && /已按建议优化术语表述/.test(aiCard.textContent || '') && !!approveBtn,
    'textareas=' + textareas.length + ' removedBtns=' + hasRemovedBtns,
  );
  const dualPanes = dialogEl ? dialogEl.querySelectorAll('.prfx-anno-dual .prfx-anno-pane') : [];
  const modCiteSpan = modEn ? modEn.querySelector('.pr-cite') : null;
  const modZhCiteSpan = modZh ? modZh.querySelector('.pr-cite') : null;
  const modEnMath = modEn ? modEn.querySelector('.pr-math .katex') : null;
  const modZhMath = modZh ? modZh.querySelector('.pr-math .katex') : null;
  check(
    '批注弹窗中英文参考文献标号一致，两个文本区的行内公式均经 KaTeX 渲染',
    dualPanes.length === 2 &&
      window.getComputedStyle(dualPanes[0].parentElement).gridTemplateColumns === 'minmax(0,1fr)' &&
      !!modCiteSpan &&
      modCiteSpan.textContent === '[4, 5, 6]' &&
      !!modZhCiteSpan &&
      modZhCiteSpan.textContent === '[4, 5, 6]' &&
      !/16/.test(modZh ? modZh.textContent || '' : '') &&
      !!modEnMath &&
      !!modZhMath &&
      !/\\cite\{|\$H_/.test(modEn ? modEn.textContent || '' : ''),
    `enCite=${modCiteSpan ? modCiteSpan.textContent : 'missing'} zhCite=${modZhCiteSpan ? modZhCiteSpan.textContent : 'missing'} math=${!!modEnMath}/${!!modZhMath}`,
  );
  const modEnS1 = modEn ? modEn.querySelector('[data-sid="mod:1"]') : null;
  const modZhS1 = modZh ? modZh.querySelector('[data-sid="mod:1"]') : null;
  if (modEnS1) {
    modEnS1.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
  }
  await flush(20);
  check(
    '批注修改弹窗内悬停英文第 2 句会同步高亮中文第 2 句',
    !!modEnS1 && !!modZhS1 && modEnS1.classList.contains('pr-hl') && modZhS1.classList.contains('pr-hl'),
    `enHl=${!!(modEnS1 && modEnS1.classList.contains('pr-hl'))} zhHl=${!!(modZhS1 && modZhS1.classList.contains('pr-hl'))}`,
  );
  const clearNoteBtn = dialogEl ? dialogEl.querySelector('.prfx-anno-clear-note-btn') : null;
  if (clearNoteBtn) clearNoteBtn.dispatchEvent(new window.MouseEvent('pointerover', { bubbles: true }));
  await flush(390);
  const clearNoteTip = container.querySelector('.pr-hint-rich');
  if (clearNoteBtn) clearNoteBtn.click();
  await flush(40);
  check(
    '「问题 / 想法」右上角提供带悬停说明的垃圾桶清空图标，点击一键清空内容',
    !!clearNoteBtn &&
      !!clearNoteTip &&
      !clearNoteBtn.hasAttribute('title') &&
      /清空内容/.test(clearNoteTip.textContent || '') &&
      textareas[0] &&
      textareas[0].value === '',
    `tip=${clearNoteTip ? clearNoteTip.textContent : 'missing'} val=${textareas[0] ? JSON.stringify(textareas[0].value) : 'missing'}`,
  );

  if (modEnS1) {
    const textNode = modEnS1.firstChild;
    const range = document.createRange();
    const from = textNode.nodeValue.indexOf('ensures');
    if (from >= 0) {
      range.setStart(textNode, from);
      range.setEnd(textNode, from + 'ensures'.length);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      modEnS1.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, button: 0 }));
      await flush(140);
    }
  }
  check('AI 改稿中的句子独立高亮，原文与译文不被误标',
    !!modEnS1?.classList.contains('pr-selected') && !modZhS1?.classList.contains('pr-selected') &&
    store.getSnapshot().selection?.text === 'ensures' && !container.querySelector('.pr-doc .pr-selected, .pr-selected-block'));
  if (container.querySelector('.prfx-selpop')) {
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(60);
  }

  // Toggle 修改对比 & 显示原文 tabs in Box 1
  const diffTab = Array.from(container.querySelectorAll('.prfx-view-tab')).find((b) => /修改对比/.test(b.textContent || ''));
  const origTab = Array.from(container.querySelectorAll('.prfx-view-tab')).find((b) => /显示原文/.test(b.textContent || ''));
  if (diffTab) diffTab.click();
  await flush(40);
  const diffDualPanes = dialogEl ? dialogEl.querySelectorAll('.prfx-anno-dual .prfx-anno-pane') : [];
  const diffText = (container.querySelector('.prfx-patch-diff-reading') || {}).textContent || '';
  check(
    '点击「修改对比」展示红删绿增、解析 [4, 5, 6] 且保留中文对照',
    !!container.querySelector('.prfx-patch-del') &&
      !!container.querySelector('.prfx-patch-ins') &&
      diffDualPanes.length === 2 &&
      window.getComputedStyle(diffDualPanes[0].parentElement).gridTemplateColumns === 'minmax(0,1fr)' &&
      /\[4, 5, 6\]/.test(diffText) &&
      !/\\cite\{/.test(diffText),
    `panes=${diffDualPanes.length}`,
  );
  if (origTab) origTab.click();
  await flush(40);
  check('点击「显示原文」切回原始中英对照', /use task excitation/.test((container.querySelector('.prfx-anno-bilingual .prfx-anno-en') || {}).textContent || ''), 'orig ok');
  const hiddenTranslationCalls = fetchCalls.filter(c => c.method === 'translateSelection').length;
  actions.setPref('showZh', false);
  await flush(40);
  const revisedTab = Array.from(container.querySelectorAll('.prfx-view-tab')).find(b => b.textContent.trim() === '修改后');
  const shownPanes = [];
  for (const tab of [revisedTab, diffTab, origTab]) {
    tab?.click();
    await flush(40);
    shownPanes.push(container.querySelectorAll('.prfx-anno-dual .prfx-anno-pane').length);
  }
  check('关闭中英对照时修改后、修改对比和原文均只显示一栏',
    !!revisedTab && shownPanes.every(count => count === 1) &&
    fetchCalls.filter(c => c.method === 'translateSelection').length === hiddenTranslationCalls,
    shownPanes.join('/'));
  actions.setPref('showZh', true);
  await flush(40);

  const applyBefore = fetchCalls.filter((c) => c.method === 'applyAnnotationPatch').length;
  const reviewReader = PR.appContext.readerEl();
  const editedSentence = () => reviewReader.querySelector('.pr-p .pr-sent[data-sid="p1:0"]');
  Object.defineProperty(reviewReader, 'clientHeight', { configurable:true, value:650 });
  const originalScroll = reviewReader.scrollTop;
  let contentY = originalScroll + 220;
  const measuredRect = () => ({ top: contentY - reviewReader.scrollTop });
  editedSentence().getBoundingClientRect = measuredRect;
  if (approveBtn) approveBtn.click();
  await flush(120);
  const applyAfter = fetchCalls.filter((c) => c.method === 'applyAnnotationPatch').length;
  check('点击 ✓ 审批按钮触发 applyAnnotationPatch 合入正文', applyAfter === applyBefore + 1, 'calls=' + applyAfter);
  editedSentence().getBoundingClientRect = measuredRect;
  contentY += 160;
  actions.setTranslation({ state:'running', units:{} });
  await flush(30);
  check('合并后补偿前文译文引起的高度变化', measuredRect().top === 220, String(measuredRect().top));
  reviewReader.dispatchEvent(new window.Event('wheel', { bubbles:true }));
  contentY += 100;
  actions.setTranslation({ state:'done', units:{} });
  await flush(30);
  check('主动滚动后不再拉回合并位置', measuredRect().top === 320);
  delete editedSentence().getBoundingClientRect;
  delete reviewReader.clientHeight;
  reviewReader.scrollTop = originalScroll;

  const revisionQuote = 'Adaptive controllers use task excitation to learn unknown parameters.';
  const revisionProposal = 'Adaptive controllers use directed excitation to identify unknown parameters.';
  revisionFixture = {
    id: 'revision-to-cancel', blockId: 'p1', sentenceId: 'p1:0', file: 'main.tex', line: 10,
    quote: revisionQuote, note: '请再补充激励条件。', status: 'open', needsRevision: true, revisionRound: 2,
    aiHistory: [{ decision: 'modified', reply: '已参照 \\cite{parsi2023} 细化表述。', originalLatex: revisionQuote, proposedLatex: revisionProposal }],
    revisionBase: { latex: revisionProposal, zh: '仿真译文：利用定向激励辨识未知参数。' },
  };
  actions.setAnnotations([revisionFixture]);
  await flush(60);
  PR.annotations.openEditor('p1', revisionQuote, { annotationId: revisionFixture.id, fctx: PR.getFctx() });
  await flush(60);
  const historyCite = container.querySelector('.prfx-ai-card-followup .prfx-ai-reply .pr-cite');
  check('上轮 AI 回复按当前论文显示参考文献编号', historyCite?.textContent === '[5]', historyCite?.textContent);
  const revisionDialog = container.querySelector('.prfx-anno-dialog');
  check('紫色待重改默认显示上一轮改稿，保留审批队列状态',
    revisionDialog.querySelector('.prfx-view-tab-on')?.textContent === '上一轮改稿' &&
    revisionDialog.querySelector('.prfx-anno-en')?.textContent.includes(revisionProposal) &&
    revisionDialog.querySelector('.prfx-anno-zh')?.textContent.includes('定向激励') &&
    !revisionDialog.querySelector('.prfx-btn-approve'), revisionDialog.textContent);
  const viewTab = (label) => [...revisionDialog.querySelectorAll('.prfx-view-tab')].find(button => button.textContent === label);
  viewTab('修改对比')?.click();
  await flush(30);
  check('待重改可比较上一轮改稿和源码原文',
    revisionDialog.querySelector('.prfx-patch-del')?.textContent.includes('task') &&
    revisionDialog.querySelector('.prfx-patch-ins')?.textContent.includes('directed'), revisionDialog.textContent);
  viewTab('显示原文')?.click();
  await flush(30);
  check('待重改仍可单独查看原文', revisionDialog.querySelector('.prfx-anno-en')?.textContent.includes(revisionQuote), revisionDialog.textContent);
  viewTab('上一轮改稿')?.click();
  await flush(30);
  container.querySelector('.prfx-anno-clear-note-btn')?.click();
  await flush(40);
  const restoreButton = [...container.querySelectorAll('.prfx-anno-dialog button')]
    .find((button) => button.textContent.trim() === '恢复上一版 AI 修改');
  check('待重改的批注清空新意见后可恢复上一版', !!restoreButton, 'restore action');
  restoreButton?.click();
  await flush(110);
  check(
    '恢复后编辑器保持打开并显示原提案和合入入口',
    !!container.querySelector('.prfx-anno-dialog .prfx-btn-approve') &&
    container.querySelector('.prfx-anno-dialog .prfx-anno-en')?.textContent.includes(revisionProposal),
    'previous AI text and approval',
  );
  revisionFixture = null;
  PR.annotations.closeEditor();

  /* 9. Single-sentence open note = yellow text ONLY (no whole-paragraph yellow bg); paragraph note = yellow bg; Finalize & Clean */
  actions.setAnnotations([
    {
      id: 'ann-sent-open-1',
      blockId: 'p1',
      sentenceId: 'p1:0',
      line: 10,
      quote: 'Adaptive controllers use task excitation to learn unknown parameters.',
      note: '单句待 AI 修改测试',
      status: 'open',
    },
  ]);
  await flush(60);
  const sentHasYellowText = !!container.querySelector('[data-sid="p1:0"].pr-sent-annotated');
  const paraYellowOnSentOnly = !!container.querySelector('[data-block-id="p1"].pr-annotated');
  check(
    '单句待修改批注仅高亮该句黄色字体，不把整段染黄',
    sentHasYellowText && !paraYellowOnSentOnly,
    `sent=${sentHasYellowText} paraYellow=${paraYellowOnSentOnly}`,
  );

  actions.setAnnotations([
    {
      id: 'ann-pending-1',
      blockId: 'p1',
      sentenceId: 'p1:0',
      line: 10,
      quote: 'Adaptive controllers use task excitation to learn unknown parameters.',
      note: '待处理',
      status: 'replied',
      aiResponse: { decision: 'modified', reply: '建议修改', originalLatex: 'a', proposedLatex: 'b' },
    },
  ]);
  await flush(60);
  const finalizeBtnBlocked = Array.from(container.querySelectorAll('button')).find((b) => /定稿清痕/.test(b.textContent || ''));
  if (finalizeBtnBlocked) finalizeBtnBlocked.click();
  await flush(60);
  check('没有绿色标记时，定稿清痕提示保留未决批注', !!container.querySelector('.prfx-finalize-box-blocked') &&
    !container.querySelector('[role="dialog"] .prfx-btn-approve'), 'blocked modal');
  const closeBlockedBtn = Array.from(container.querySelectorAll('[role="dialog"] button')).find((b) => /关闭/.test(b.textContent || ''));
  if (closeBlockedBtn) closeBlockedBtn.click();
  await flush(40);

  const firstSentence = 'Adaptive controllers use task excitation to learn unknown parameters.';
  const secondSentence = 'This paper proposes an active excitation scheme.';
  const pendingNotes = ['modified','modified','modified','modified','declined','declined',null].map((decision,index)=>{
    const first = index === 3 || index === 6;
    const stamp = new Date(Date.UTC(2026,10,29,12,index)).toISOString();
    return {
      id:'review-'+index, blockId:'p1', sentenceId:first?'p1:0':'p1:1', quote:first?firstSentence:secondSentence,
      status:decision?'replied':'open',updatedAt:stamp,
      aiResponse:decision?{decision,reply:'请核对',repliedAt:stamp}:null,
    };
  });
  actions.setAnnotations(pendingNotes.reverse());
  await flush(60);
  const reviewBar = container.querySelector('.prfx-toolbar-review');
  check('顶栏七条标注分为四条改稿、两条仅回复、一条待回复，已回复合计六条',
    reviewBar?.querySelector('.pr-review-total')?.textContent==='标注 7' &&
    reviewBar.querySelector('.pr-review-total').dataset.prHintDetail?.includes('AI 已回复 6') &&
    reviewCounts()==='待审改稿 4|仅回复 2|待回复 1',reviewBar?.textContent);
  const jumps=[];
  const oldScrollIntoView=window.HTMLElement.prototype.scrollIntoView;
  try {
    window.HTMLElement.prototype.scrollIntoView=function(){jumps.push(this.dataset.sid);};
    for(const kind of ['draft','reply','waiting'])reviewBar?.querySelector('[data-review-kind="'+kind+'"]')?.click();
  } finally {
    if(oldScrollIntoView)window.HTMLElement.prototype.scrollIntoView=oldScrollIntoView;
    else delete window.HTMLElement.prototype.scrollIntoView;
  }
  check('各类数字按该类最新时间定位，待回复也能跳转',jumps.join('|')==='p1:0|p1:1|p1:0',jumps);
  finalizeFixture = [
    { id: 'mixed-para', blockId: 'p1', quote: firstSentence + ' ' + secondSentence, status: 'open', needsRevision: true },
    { id: 'mixed-open', blockId: 'p1', sentenceId: 'p1:0', quote: firstSentence, status: 'open' },
    { id: 'mixed-reply', blockId: 'p1', sentenceId: 'p1:1', quote: secondSentence, status: 'replied', aiResponse: { decision: 'modified' } },
    { id: 'mixed-applied', blockId: 'p1', sentenceId: 'p1:0', status: 'applied', approval: { appliedProposed: firstSentence } },
    { id: 'mixed-applied-2', blockId: 'p1', sentenceId: 'p1:1', status: 'applied', approval: { appliedProposed: secondSentence } },
  ];
  actions.setAnnotations(finalizeFixture);
  await flush(60);
  check('重新提问转入待回复，合入后移出待处理计数',reviewCounts()==='待审改稿 1|待回复 2',reviewCounts());
  const mixedParagraph = container.querySelector('.pr-block[data-block-id="p1"][data-review-stage="followup"]');
  const mixedCounts = Array.from(mixedParagraph?.querySelectorAll('.pr-gutter-mark') || [], (mark) => [mark.dataset.reviewStage, mark.textContent]);
  check('段落颜色跟随段落批注，旁栏对同段的四种状态分别计数',
    JSON.stringify(mixedCounts) === JSON.stringify([['open', '1'], ['followup', '1'], ['replied', '1'], ['applied', '2']]),
    JSON.stringify(mixedCounts));

  container.querySelector('.prfx-btn-finalize-ready')?.click();
  await flush(60);
  const dialogText = container.querySelector('.prfx-finalize-box-ready')?.closest('[role="dialog"]')?.textContent || '';
  check('定稿清痕分别列出清除和保留数量', dialogText.includes('清除 2 条') && dialogText.includes('保留 3 条') &&
    dialogText.includes('待 AI 重改') && dialogText.includes('待你审批') && dialogText.includes('待 AI 处理') &&
    dialogText.includes('取消') && !dialogText.includes('fx.'), dialogText);
  container.querySelector('[role="dialog"] .prfx-btn-approve')?.click();
  await flush(140);
  const sentIds = fetchCalls.filter(c => c.method === 'finalizeAnnotations').at(-1)?.params.ids;
  const remainingMarks = Array.from(container.querySelectorAll('.pr-block[data-block-id="p1"] .pr-gutter-mark'), mark => mark.dataset.reviewStage);
  check('同段混合批注只清绿色，黄、紫、蓝标记全部保留',
    sentIds?.join(',') === 'mixed-applied,mixed-applied-2' && remainingMarks.join(',') === 'open,followup,replied' &&
    !container.querySelector('.prfx-btn-finalize-ready'), JSON.stringify({ sentIds, remainingMarks }));
  finalizeFixture = Array.from({ length:8 }, (_,j) => ({
    id:'resolved-'+j, blockId:'p1', quote:firstSentence, status:'rejected',
    aiResponse:{ decision:'declined', reply:'**0 命中**' },
  }));
  actions.setAnnotations(finalizeFixture);
  PR.annotations.openPanel();
  await flush(90);
  check('保留正文或关闭的旧记录不占用标注数', container.querySelector('.prfx-anno-head .prfx-badge')?.textContent.includes('0') &&
    container.querySelectorAll('.prfx-anno-item').length === 0 && container.querySelector('.prfx-toolbar-review')?.textContent.includes('0'));
  finalizeFixture.push({id:'saved-green', blockId:'p1', sentenceId:'p1:0', quote:firstSentence, status:'applied',
    approval:{appliedProposed:firstSentence}, revisionFeedback:{note:'请再看一下这个用词。'},feedbackVersion:'version-1'});
  actions.setAnnotations(finalizeFixture);
  await flush(70);
  check('八条旧记录和一条合入后追问只计一条',container.querySelector('.prfx-toolbar-review')?.textContent.includes('1') &&
    container.querySelectorAll('.prfx-anno-item').length === 1 && !!container.querySelector('.prfx-btn-finalize-ready'));
  PR.annotations.openFinalize();
  await flush(70);
  const savedBox = container.querySelector('.pr-archive-feedback');
  check('清痕提示具体新意见和合入后的句子，默认保护追问', savedBox?.checked === false &&
    container.querySelector('.prfx-finalize-feedback')?.textContent.includes('请再看一下这个用词。') &&
    container.querySelector('.prfx-finalize-feedback button')?.textContent.includes(firstSentence) &&
    container.querySelector('.prfx-finalize-title')?.textContent.includes('已合入 1 条') &&
    container.querySelector('[role="dialog"] .prfx-btn-approve')?.disabled);
  savedBox?.click();
  await flush(60);
  finalizeFixture[8]={...finalizeFixture[8],feedbackVersion:'version-2',revisionFeedback:{note:'意见已更改。'}};
  actions.setAnnotations(finalizeFixture);
  await flush(60);
  check('意见刷新后旧确认失效', !container.querySelector('.pr-archive-feedback')?.checked &&
    container.querySelector('[role="dialog"] .prfx-btn-approve')?.disabled);
  container.querySelector('.pr-archive-feedback')?.click();
  await flush(70);
  container.querySelector('[role="dialog"] .prfx-btn-approve')?.click();
  await flush(130);
  const archivedFeedback=fetchCalls.filter(c => c.method === 'finalizeAnnotations').at(-1)?.params;
  check('确认后清掉绿色标记，不混入旧记录', archivedFeedback?.feedbackVersions?.join()==='version-2' &&
    archivedFeedback.ids.join()==='saved-green' &&
    container.querySelector('.prfx-anno-head .prfx-badge')?.textContent.includes('0'));
  finalizeFixture = [];

  // An applied paragraph and sentence use the same merged status. The gutter counts both.
  actions.setAnnotations([
    {
      id: 'ann-done-para',
      blockId: 'p1',
      line: 10,
      quote: 'Adaptive controllers...',
      note: '整段批注已解决',
      status: 'applied',
      approval: { state: 'approved', appliedFile: 'main.tex', appliedOriginal: 'Previous paragraph.', appliedProposed: 'Adaptive controllers use task excitation to learn unknown parameters. This paper proposes an active excitation scheme.' },
    },
    {
      id: 'ann-done-1',
      blockId: 'p1',
      sentenceId: 'p1:0',
      line: 10,
      quote: 'Adaptive controllers use task excitation to learn unknown parameters.',
      note: '已解决',
      status: 'applied',
      approval: { state: 'approved', appliedFile: 'main.tex', appliedOriginal: 'Previous first sentence.', appliedProposed: 'Adaptive controllers use task excitation to learn unknown parameters.' },
    },
  ]);
  await flush(60);
  const greenParagraph = container.querySelector('[data-block-id="p1"].pr-annotated[data-review-stage="applied"]');
  const mergedCount = greenParagraph?.querySelector('.pr-gutter-mark[data-review-stage="applied"] .pr-gutter-count')?.textContent;
  const hasGreenBefore = !!container.querySelector('[data-sid="p1:0"].pr-sent-ai-applied');
  const finalizeBtnReady = container.querySelector('.prfx-btn-finalize-ready');
  check('定稿前段落和单句均显示已合并状态，段落计数汇总两条', !!greenParagraph && hasGreenBefore && mergedCount === '2' && !!finalizeBtnReady, `merged=${mergedCount}`);
  if (finalizeBtnReady) finalizeBtnReady.click();
  await flush(60);
  const readyBox = container.querySelector('.prfx-finalize-box-ready');
  const confirmFinalizeBtn = container.querySelector('[role="dialog"] .prfx-btn-approve');
  const finBefore = fetchCalls.filter((c) => c.method === 'finalizeAnnotations').length;
  if (confirmFinalizeBtn) confirmFinalizeBtn.click();
  await flush(140);
  const finAfter = fetchCalls.filter((c) => c.method === 'finalizeAnnotations').length;
  const hasParagraphAfter = !!container.querySelector('[data-block-id="p1"].pr-annotated');
  const hasGreenAfter = !!container.querySelector('[data-sid="p1:0"].pr-sent-ai-applied');
  check(
    '确认定稿清痕后归档并清除段落与单句标记',
    !!readyBox && finAfter === finBefore + 1 && !hasParagraphAfter && !hasGreenAfter,
    `calls=${finAfter} paragraph=${hasParagraphAfter} sentence=${hasGreenAfter}`,
  );

  const deletedQuote = 'This redundant sentence has been removed.';
  const retainedContext = firstSentence + ' ' + secondSentence;
  actions.setAnnotations([
    {
      id: 'ann-done-deletion', blockId: 'p1', sentenceId: 'p1:1', file: 'main.tex',
      quote: deletedQuote, note: '删除这句。', status: 'applied', targetDeleted: true,
      aiResponse: { decision: 'modified', reply: '已删除冗余句。', proposedLatex: retainedContext },
      approval: { state: 'approved', appliedOriginal: firstSentence + ' ' + deletedQuote + ' ' + secondSentence, appliedProposed: retainedContext },
    },
    { id: 'ann-following', blockId: 'p1', sentenceId: 'p1:1', quote: secondSentence, status: 'open' },
  ]);
  PR.annotations.openPanel(PR.getFctx());
  await flush(60);
  const deletionItem = Array.from(container.querySelectorAll('.prfx-anno-item')).find(item => item.textContent.includes(deletedQuote));
  check('已合入的删除保留在列表中，前后句和段落无绿标', !!deletionItem?.textContent.includes('批注原文已删除') &&
    !container.querySelector('[data-block-id="p1"] .pr-sent-ai-applied, [data-block-id="p1"] .pr-gutter-mark[data-review-stage="applied"]') &&
    !!container.querySelector('[data-sid="p1:1"].pr-sent-annotated'));
  Array.from(deletionItem?.querySelectorAll('button') || []).find(button => button.textContent.includes('查看'))?.click();
  await flush(60);
  const deletionDialog = container.querySelector('.prfx-anno-dialog');
  check('已删除批注详情显示原句和撤回入口', !!deletionDialog?.textContent.includes(deletedQuote) &&
    deletionDialog.textContent.includes('撤回此条修改') && !deletionDialog.textContent.includes(secondSentence),
    deletionDialog?.textContent || 'dialog missing');
  Array.from(deletionDialog?.querySelectorAll('button') || []).find(button => button.textContent.trim() === '取消')?.click();
  actions.setAnnotations([]);
  await flush(60);

  /* 10. Direct manual tweak in brand-new 单句批注 (no AI reply yet) */
  const freshSent = container.querySelector('[data-sid="p1:1"]');
  if (freshSent) {
    freshSent.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
  }
  await flush(60);
  const freshMenuBtn = container.querySelector('.prfx-ctxmenu-item-primary');
  if (freshMenuBtn) freshMenuBtn.click();
  await flush(80);
  const tweakBtn = container.querySelector('.prfx-tweak-btn');
  check('未经过 AI 的单句批注弹窗也能直接看到「✎ 微调修改稿」按钮', !!tweakBtn && /微调修改稿/.test(tweakBtn.textContent || ''), tweakBtn ? tweakBtn.textContent : 'missing');
  manualLookupMiss = true;
  tweakBtn?.click();
  await flush(100);
  check('单句微调定位失败不会展示或允许合入整段上下文',
    fetchCalls.filter(c => c.method === 'locateAnnotationLatex').at(-1)?.params.sentenceId === 'p1:1' &&
    !!container.querySelector('.prfx-manual-edit-box [role="alert"]') &&
    !container.querySelector('.prfx-tweak-textarea, .prfx-manual-edit-bar .prfx-btn-approve'));
  manualLookupMiss = false;
  tweakBtn?.click();
  await flush(60);
  if (tweakBtn) tweakBtn.click();
  await flush(100);
  const tweakArea = container.querySelector('.prfx-tweak-textarea');
  check('点击「✎ 微调修改稿」展开原始 LaTeX 编辑框', !!tweakArea && /active excitation/.test(tweakArea.value || ''), tweakArea ? tweakArea.value.slice(0, 40) : 'missing');
  if (tweakArea) setTextareaValue(tweakArea, 'This paper develops a novel active excitation scheme.');
  await flush(60);
  const manualDiffDel = container.querySelector('.prfx-patch-del');
  const manualApplyBtn = container.querySelector('.prfx-manual-edit-bar .prfx-btn-approve');
  const manualBefore = fetchCalls.filter((c) => c.method === 'applyDirectManualEdit').length;
  if (manualApplyBtn) manualApplyBtn.click();
  await flush(140);
  const manualAfter = fetchCalls.filter((c) => c.method === 'applyDirectManualEdit').length;
  check(
    '直接手动微调后展示红删绿增对比并可一键合入正文',
    !!manualDiffDel && manualAfter === manualBefore + 1,
    `diff=${!!manualDiffDel} calls=${manualAfter}`,
  );

  /* 11. Subtle bottom-corner word count pill on active text selection */
  const wcSpan = container.querySelector('[data-sid="p1:0"]');
  if (wcSpan && wcSpan.firstChild) {
    const wcText = 'Adaptive controllers use task excitation';
    const wcRange = {
      commonAncestorContainer: wcSpan,
      startContainer: wcSpan.firstChild,
      endContainer: wcSpan.firstChild,
      getBoundingClientRect: () => ({ left: 100, top: 100, right: 300, bottom: 120, width: 200, height: 20 }),
    };
    window.getSelection = () => ({ isCollapsed: false, rangeCount: 1, getRangeAt: () => wcRange, toString: () => wcText });
    document.dispatchEvent(new window.Event('selectionchange'));
  }
  await flush(60);
  const wcPill = container.querySelector('.prfx-wordcount');
  check('选中文本时底部低调显示实时词数与字符数统计', !!wcPill && /5 词/.test(wcPill.textContent || ''), wcPill ? wcPill.textContent : 'missing');
  window.getSelection = () => ({ isCollapsed: true, rangeCount: 0, toString: () => '' });
  document.dispatchEvent(new window.Event('selectionchange'));
  await flush(40);
  check('取消选中后底部字数统计条自动隐去', !container.querySelector('.prfx-wordcount'), 'hidden');

  /* 12. Toolbar polish and Home navigation */
  const finalizeBtnsAll = Array.from(container.querySelectorAll('button')).filter((b) => /定稿清痕/.test(b.textContent || ''));
  const sidebarFinalize = container.querySelector('.pr-sidebar button.prfx-btn-finalize-ready');
  const copyPrompt = container.querySelector('button[data-pr-hint="复制 AI 审阅指令"]');
  if (copyPrompt) copyPrompt.dispatchEvent(new window.MouseEvent('pointerover', { bubbles: true }));
  await flush(390);
  const copyPromptTooltip = container.querySelector('.pr-hint-rich');
  check('复制 AI 审阅指令使用统一说明浮层，含标题与说明', !!copyPromptTooltip &&
    /复制 AI 审阅指令/.test(copyPromptTooltip.querySelector('.pr-hint-label')?.textContent || '') &&
    /外部 AI/.test(copyPromptTooltip.querySelector('.pr-hint-detail')?.textContent || '') &&
    !copyPrompt.hasAttribute('title'), 'shared rich tooltip');
  check('左侧目录栏不再重复显示「定稿清痕」', !sidebarFinalize && finalizeBtnsAll.length <= 1, `count=${finalizeBtnsAll.length}`);
  check('右上角不再有无图标的空白统计按钮', !container.querySelector('.prfx-stats-pill'), 'removed');

  const homeBtn = container.querySelector('.pr-toolbar-home');
  check('左上角的 PaperThink 图标与名称可返回主页',
    homeBtn?.getAttribute('aria-label') === '主页' && !!homeBtn.querySelector('.pr-app-icon') && homeBtn.textContent.trim() === 'PaperThink',
    homeBtn ? homeBtn.textContent : 'missing');
  if (homeBtn) homeBtn.click();
  await flush(80);
  check('点击左上角「主页」返回封面，统计保持收起', !!container.querySelector('.pr-landing-top-actions .pr-tour-settings-target') && !container.querySelector('.prfx-stats-card'), 'home+stats entry');
  check('封面保留主标题并隐藏引文署名',
    container.querySelector('.pr-landing-greeting')?.textContent === 'Writing is thinking on paper.' &&
    !container.querySelector('.pr-landing-quote-credit'));

  const coverScene = container.querySelector('.pr-cover-scenery');
  const coverScript = container.querySelector('.pr-landing-greeting .pr-landing-greeting-script');
  const type = { left: 260, top: 322, width: 700, height: 122 };
  coverScene.getBoundingClientRect = () => ({ left: 10, top: 12, width: 1200, height: 610 });
  coverScript.getBoundingClientRect = () => type;
  window.dispatchEvent(new window.Event('resize'));
  await flush(40);
  const sceneStyle = container.querySelector('.pr-landing').style;
  const projectionsFollowRays = ['sun', 'moon'].every((light) => {
    const matrix = sceneStyle.getPropertyValue('--pr-cover-' + light + '-projection');
    if (!matrix.startsWith('matrix3d(')) return false;
    const [, , , , shiftX, shiftY, , perspective] = matrix.slice(9, -1).split(',').map(Number);
    const lightX = 10 + parseFloat(sceneStyle.getPropertyValue('--pr-cover-' + light + '-x'));
    const lightY = 12 + parseFloat(sceneStyle.getPropertyValue('--pr-cover-' + light + '-y'));
    const x = type.width * .6;
    const y = -type.height * .5;
    const w = 1 + perspective * y;
    const dx = (x + shiftX * y) / w - x;
    const dy = shiftY * y / w - y;
    const rayX = type.left + x - lightX;
    const rayY = type.top + type.height + y - lightY;
    return Math.abs(rayX * dy - rayY * dx) < 1e-7 && rayX * dx + rayY * dy > 0 && dy > -y;
  });
  check('封面日月投影分别沿各自可见光源的射线落到文字下方', projectionsFollowRays);

  let releaseDocument;
  documentGate = new Promise((resolve) => { releaseDocument = resolve; });
  const opening = actions.openPath(fakeRoot);
  await flush(80);
  check('解析首个文档期间封面继续显示加载状态',
    !!container.querySelector('.pr-app-screen-home .pr-landing-pick:disabled') &&
    !container.querySelector('.pr-app-screen-project'));
  releaseDocument();
  documentGate = null;
  await opening;
  await flush(80);
  check('再次打开工程进入项目页面', !!container.querySelector('.pr-app-screen-project .pr-toolbar-home'));

  /* 13. Content-aware re-anchoring when a newly inserted paragraph shifts downstream blockId/sentenceId */
  actions.setAnnotations([
    {
      id: 'ann-shifted-green',
      blockId: 'p1',
      sentenceId: 'p1:0',
      line: 10,
      quote: 'Old wording before edit.',
      note: '已合入修改',
      status: 'applied',
      approval: {
        state: 'approved',
        appliedFile: 'main.tex',
        appliedOriginal: 'Old wording before edit.',
        appliedProposed: 'The disturbance observer estimates the lumped uncertainty in the plant.',
      },
    },
    {
      id: 'ann-shifted-purple',
      blockId: 'p2',
      sentenceId: 'p2:0',
      line: 30,
      quote: 'This paper proposes an active excitation scheme.',
      note: '二轮重改意见',
      status: 'open',
      needsRevision: true,
      revisionRound: 2,
      aiHistory: [{ decision: 'modified', reply: '上一轮回复', originalLatex: 'This paper proposes an active excitation scheme.' }],
    },
  ]);
  await flush(60);
  const wrongP1Green = !!container.querySelector('[data-sid="p1:0"].pr-sent-ai-applied');
  const rightP2Green = !!container.querySelector('[data-sid="p2:0"].pr-sent-ai-applied');
  const wrongP2Purple = !!container.querySelector('[data-sid="p2:0"].pr-sent-ai-followup');
  const rightP11Purple = !!container.querySelector('[data-sid="p1:1"].pr-sent-ai-followup');
  check(
    '前文新增段落导致后续 blockId/sentenceId 顺延错位时，批注自动按内容重锚定到真实目标句（不再错标到新段落）',
    !wrongP1Green && rightP2Green && !wrongP2Purple && rightP11Purple,
    `wrongP1Green=${wrongP1Green} rightP2Green=${rightP2Green} wrongP2Purple=${wrongP2Purple} rightP11Purple=${rightP11Purple}`,
  );
  actions.setAnnotations([
    {
      id: 'retired-same-slot', blockId: 'p1', sentenceId: 'p1:0', file: 'main.tex', line: 10,
      quote: 'Adaptive feedback law omitted after earlier revision.', note: 'Previously rejected', status: 'rejected',
      aiResponse: { decision: 'declined', reply: 'Removed through an adjacent patch.' },
      aiHistory: [{ decision: 'declined', reply: 'Earlier review.' }],
    },
    {
      id: 'applied-two-sentences', blockId: 'p1', sentenceId: 'p1:0', file: 'main.tex', line: 10,
      quote: 'A single sentence before editing.', note: 'Split the statement', status: 'applied',
      approval: { state: 'approved', appliedFile: 'main.tex', appliedProposed: 'Adaptive controllers use task excitation to learn unknown parameters. This paper proposes an active excitation scheme.' },
    },
  ]);
  await flush(60);
  const splitSids = Array.from(container.querySelectorAll('[data-ai-ann-id="applied-two-sentences"].pr-sent-ai-applied')).map((node) => node.dataset.sid);
  check('已删除句子的旧批注留在历史，替换范围内的两句均带已合入标记',
    !container.querySelector('[data-ai-ann-id="retired-same-slot"]') && splitSids.join(',') === 'p1:0,p1:1', splitSids.join(','));

  const duplicate = makeDoc();
  const duplicated = duplicate.sections[0].blocks[0].sentences[0].text;
  duplicate.sections[0].children[0].blocks[0] = { ...duplicate.sections[0].blocks[0], id: 'p2', file: 'sections/other.tex' };
  const [fileMatched] = PR.reanchorAnnotations(duplicate, [{
    id: 'other-file-note', blockId: 'p1', sentenceId: 'p1:0', file: 'sections/other.tex', quote: duplicated, status: 'open',
  }]);
  const [uncertain] = PR.reanchorAnnotations(duplicate, [{ id: 'no-file-note', blockId: 'p1', sentenceId: 'p1:0', quote: duplicated, status: 'open' }]);
  check('重复句子按源文件匹配，缺少证据时保留未定位状态', fileMatched.sentenceId === 'p2:0' && uncertain.anchorState === 'unresolved');
  actions.setAnnotations([]);
  await flush(40);

  await transition('focus off', () => { actions.toggleFocusMode(false); actions.setSelection(null); });
  await transition('document reload', async () => { await actions.reload(); });

  {
    const paper = makeDoc();
    const proof = (id, blocks) => ({
      t: 'theorem', env: 'proof', id, title: 'Proof', headingName: 'Proof', headingPunctuation: '.',
      sectionId: 's1', file: 'main.tex', line: 11, blocks, qed: true,
    });
    paper.sections[0].blocks.push(
      proof('pf1', [paragraph('inside', 'The pointwise estimate follows.', 's1', 12),
        { ...paper.sections[0].children[0].blocks[1], id: 'eqInside', sectionId: 's1' }]),
      paragraph('outside', 'Discussion after the proof.', 's1', 16),
      proof('pf2', [paragraph('second', 'By induction.', 's1', 19)]));
    documentFixtures.set('main.tex', paper);
    actions.setPref({ autoTranslate: false, showZh: true });
    await actions.reload();
    actions.setTranslation({ state: 'done', units: { 'inside:0': { zh: '由此得到逐点估计。' } } });
    await flush(75);
    const [first, second] = container.querySelectorAll('.pr-doc details.pr-thm-proof');
    const toggle = first?.querySelector('summary');
    const lead = first?.querySelector('.pr-thm-body .pr-p > .pr-proof-leading');
    check('普通证明保留行内 Proof. 标题，并紧跟首句', lead?.textContent === 'Proof.' &&
      lead.nextElementSibling?.dataset.sid === 'inside:0' && first.classList.contains('pr-proof-inline'));
    check('证明初始展开，原文、译文、公式与证毕标记同属一组', first?.open && second?.open &&
      first.querySelector('.pr-zh-sent')?.textContent.includes('逐点估计') && first.querySelector('.pr-thm-qed') &&
      first.querySelector('[data-block-id="eqInside"]') && !first.contains(container.querySelector('[data-block-id="outside"]')));
    lead?.click();
    await flush(40);
    actions.setPref('showZh', false);
    await flush(40);
    actions.setPref('showZh', true);
    await flush(40);
    check('切换中英对照不重置已折叠的证明，其他证明保持展开', first && !first.open && second?.open &&
      first.querySelectorAll('[data-sid="inside:0"]').length === 2);
    const savedSelection = window.getSelection;
    try {
      window.getSelection = () => ({
        isCollapsed: false, rangeCount: 1, toString: () => 'This paper proposes an active excitation scheme. Discussion after the proof.',
        anchorNode: container.querySelector('.pr-doc .pr-p [data-sid="p1:1"]'),
        focusNode: container.querySelector('.pr-doc .pr-p [data-sid="outside:0"]'),
        getRangeAt: () => ({ getBoundingClientRect: () => ({ width: 200, height: 150 }) }),
      });
      const selected = PR.fx.readContextSelection(PR.getFctx());
      check('跨过已收起证明的选区不包含隐藏句子', selected?.sentenceKeys.includes('outside:0') &&
        !selected.sentenceKeys.includes('inside:0'));
    } finally {
      window.getSelection = savedSelection;
    }
    toggle?.click();
    await flush(30);
    check('展开后保留原句和译文', first?.open && first.querySelector('.pr-zh-sent')?.textContent.includes('逐点估计'));
    toggle?.click();
    second?.querySelector('summary')?.click();
    await flush(35);
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }));
    await flush(75);
    const input = container.querySelector('.pr-find-input');
    if (input) {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, '逐点估计');
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
      await flush(100);
      check('查找折叠的译文只展开命中的证明', first?.open && !second?.open &&
        container.querySelector('.pr-find-count')?.textContent === '1 / 1');
      input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flush(55);
    } else check('证明内全文查找可用', false);
    const scroll = window.HTMLElement.prototype.scrollIntoView;
    let opened = false;
    try {
      window.HTMLElement.prototype.scrollIntoView = function () { opened = !!second?.open && this.dataset.blockId === 'second'; };
      actions.scrollToBlock('second');
      check('正文定位在滚动前展开目标证明', opened);
    } finally {
      if (scroll) window.HTMLElement.prototype.scrollIntoView = scroll;
      else delete window.HTMLElement.prototype.scrollIntoView;
    }
  }

  const chineseMain = { ...makeDoc(), language: 'zh', hash: 'chinese-thesis' };
  const englishAbstract = { ...makeDoc(), language: 'en', hash: 'english-abstract', relPath: 'abstract.tex' };
  const englishMethod = { ...makeDoc(), language: 'en', hash: 'english-method', relPath: 'method.tex' };
  documentFixtures.set('main.tex', chineseMain);
  documentFixtures.set('abstract.tex', englishAbstract);
  documentFixtures.set('method.tex', englishMethod);
  actions.setPref({ autoTranslate: true, showZh: true });
  await actions.reload();
  await actions.loadTexFile('abstract.tex');
  const openedAbstract = PR.getStore().getSnapshot().doc;
  check('打开中文论文内独立的英文摘要文件仍关闭翻译', openedAbstract.relPath === 'abstract.tex' && PR.translation.buildUnits(openedAbstract).count === 0);

  let releaseAbstract;
  documentGates.set('abstract.tex', new Promise(resolve => { releaseAbstract = resolve; }));
  const delayedAbstract = actions.loadTexFile('abstract.tex');
  await actions.loadTexFile('method.tex');
  releaseAbstract();
  documentGates.delete('abstract.tex');
  await delayedAbstract;
  check('同一工程连续切换文件时晚回的请求不会覆盖最后选择的文件', PR.getStore().getSnapshot().doc.relPath === 'method.tex');

  documentFixtures.set('main.tex', { ...makeDoc(), language: 'en', hash: 'english-project' });
  const gitState={branch:'main',head:'commit-1',target:'github.com/example/demo',remote:'origin',remoteHead:'commit-1',
    version:'before',dest:'refs/heads/main',files:[{name:'main.tex',code:' M'},{name:'new.tex',code:'??'}]};
  const gitCommits=[{sha:gitState.head,subject:'V1 初稿',author:'Demo',date:'2026-01-01T00:00:00Z'}];
  gitFixture={
    git:{isRepo:true,root:fakeRoot,branch:'main',dirty:true},
    request({op,message,files}){
      if(op==='status')return gitState;
      if(op==='history')return {entries:gitCommits.slice(),more:false};
      if(op==='commitDetails')return {message:'V1 初稿\n\n增加引言',files:[{name:'intro.tex',code:'A'}]};
      if(op==='commit'){
        gitCommits.unshift({...gitCommits[0],sha:'commit-2',subject:message});
        return {...gitState,version:'after',head:'commit-2',files:gitState.files.filter(f=>!files.includes(f.name))};
      }
      throw Error('unexpected operation '+op);
    }
  };
  await actions.openPath(fakeRoot);
  const english = PR.getStore().getSnapshot().doc;
  check('重新打开英文论文恢复英文翻译，保留原来的翻译偏好', PR.translation.buildUnits(english).count > 0 && PR.getStore().getSnapshot().prefs.showZh);

  await flush(100);
  container.querySelector('.pr-git.pt-branch')?.click();await flush(200);
  const gitPanel=container.querySelector('.pt-git-dialog');
  check('版本管理默认折叠更改，展示提交说明和日期，隐藏标识号',
    gitPanel?.querySelector('details.pt-git-changes:not([open])') && gitPanel.querySelector('.pt-git-subject')?.textContent==='V1 初稿' &&
    gitPanel.querySelector('time')?.textContent==='2026-01-01' && !gitPanel.textContent.includes('commit-1'));
  gitPanel?.querySelector('.pt-git-entry')?.click();await flush(100);
  check('点开版本可读完整说明和改动文件',gitPanel?.textContent.includes('增加引言') && gitPanel.querySelector('.pt-git-detail')?.textContent.includes('intro.tex'));
  if(gitPanel){
    enterField(gitPanel.querySelector('textarea'),'V2 校对');await flush(40);
    Array.from(gitPanel.querySelectorAll('.pr-modal-foot button')).find(btn=>btn.textContent==='提交')?.click();
    await flush(180);
  }
  check('只提交选定文件，更新历史且只保留一条成功提示',
    gitPanel?.querySelector('.pt-git-subject')?.textContent==='V2 校对' &&
    gitPanel.querySelector('.pt-git-count')?.textContent==='0 / 1' && gitPanel.querySelectorAll('[role=status]').length===1);
  check('no render-error reports at end', renderErrorReports().length === 0, renderErrorReports().slice(0, 2));
  check('no hook-order errors at end', hookErrorsNow().length === 0, hookErrorsNow().slice(0, 2));

  try {
    reactRoot.unmount();
  } catch (error) {
    /* ignore */
  }
  if (typeof disposal === 'function') disposal();

  const failed = results.filter((item) => !item.ok);
  console.log(`\n===== REAL-REACT HOOK SMOKE: ${results.length - failed.length}/${results.length} passed =====`);
  if (failed.length) {
    for (const item of failed) console.log(`  FAILED: ${item.name} — ${JSON.stringify(item.detail)}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('HARNESS ABORTED:', error && error.stack ? error.stack : error);
  console.error('captured console errors:', consoleErrors.slice(0, 5));
  process.exit(2);
});
