import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyAnnotationPatch, applyDirectManualEdit, locateAnnotationLatex, locateWritingAnchor, pendingWritingAnnotations, revertAnnotationPatch, saveAnnotation, submitWritingReviews } from '../lib/host/annotations.js';
import { diffDocs } from '../lib/host/diff.js';
import { parseDocument } from '../lib/host/latex/index.js';
import { attachSentences, runsToPlainText } from '../lib/host/latex/sentences.js';
import { decodeSource, encodeSourceEdit } from '../lib/host/latex/source-encoding.js';
import { loadWritingStyle } from '../lib/host/writing-style.js';

async function project(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'paperthink-chinese-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

const relPath = 'main.tex';
const prose = '本文建立离散模型。控制器按采样周期更新！误差能否收敛？';

test('Chinese clauses split without Western spaces and keep punctuation, quoted text and math', () => {
  const { sentences } = attachSentences([
    { k:'text', v:'“可以收敛吗？”作者问。令变量为 ' },
    { k:'math', tex:'x' },
    { k:'text', v:'。控制器使用 PID。实际如何？！见图。' },
  ]);
  assert.deepEqual(sentences.map(({ text }) => text), ['“可以收敛吗？”','作者问。','令变量为 ⟦M0⟧。','控制器使用 PID。','实际如何？！','见图。']);
});

test('a UTF-8 Chinese thesis with a local class keeps both abstracts, chapters, equations and granular diffs', async t => {
  const root = await project(t);
  await fs.writeFile(path.join(root,'samplethesis.cls'), String.raw`\LoadClass{ctexbook}
\newtheorem{mythm}{定理}`);
  const folder = path.join(root,'章节');
  await fs.mkdir(folder);
  const child = path.join(folder,'方法.tex');
  await fs.writeFile(child, '\\chapter{方法}\\label{chap:method}\n' + prose + '\n' + String.raw`\begin{equation}\label{eq:first} x_{k+1}=Ax_k\end{equation}
\begin{mythm}闭环系统稳定。\end{mythm}`);
  const script = String.raw`\documentclass{samplethesis}
\title{中文论文的系统辨识研究}
\begin{document}
\frontmatter
\chapter{前言}
\begin{cnabstract}本文给出控制器设计条件。\end{cnabstract}
\begin{enabstract}This English abstract describes the method, experiments and assumptions.\end{enabstract}
\cnkeywords{系统辨识；反馈控制}
\mainmatter
\input{章节/方法}
\chapter{结果}
\begin{equation}\label{eq:second} z=x\end{equation}
参见公式\eqref{eq:first}及\eqref{eq:second}。
\end{document}`;
  await fs.writeFile(path.join(root,relPath), script);
  const before = await parseDocument({ root, relPath });
  assert.equal(before.language,'zh');
  assert.deepEqual(before.sections.map(s=>s.number),[null,'1','2']);
  assert.equal(before.meta.abstract.blocks.length,2);
  assert.equal(runsToPlainText(before.meta.keywords),'系统辨识；反馈控制');
  assert.equal(before.labels['eq:first'].number,'1.1');
  assert.equal(before.labels['eq:second'].number,'2.1');
  assert.ok(before.sections[1].blocks.some(b=>b.t==='theorem' && b.headingName==='定理'));
  const original = await fs.readFile(child,'utf8');
  await fs.writeFile(child,original.replace('采样','固定'));
  const updated=await parseDocument({ root, relPath });
  const result=diffDocs(updated,before);
  const sentence=result.doc.sections[1].blocks.flatMap(b=>b.sentences||[]).find(s=>s.text.includes('固定'));
  assert.equal(sentence.diff.words.filter(p=>p.op==='del').map(p=>p.text).join(''),'采样');
  assert.equal(sentence.diff.words.filter(p=>p.op==='ins').map(p=>p.text).join(''),'固定');
});

test('standalone subfiles join a thesis without stopping the root document', async t => {
  const root = await project(t);
  const folder = path.join(root,'章节');
  await fs.mkdir(folder);
  const preamble = '\\documentclass[../main.tex]{subfiles}\n\\begin{document}\n';
  const end = '\n\\end{document}\n';
  await fs.writeFile(path.join(folder,'方法.tex'),preamble + '\\chapter{方法}\\label{chap:methods}\n' + prose + end);
  await fs.writeFile(path.join(folder,'结论.tex'),preamble + '\\chapter{结论}\n结果见第\\ref{chap:methods}章。' + end);
  await fs.writeFile(path.join(root,relPath),String.raw`\documentclass{ctexbook}
\usepackage{subfiles}
\begin{document}
\subfile{章节/方法}
\subfileinclude{章节/结论}
\chapter{补充材料}
保留主文件中的章节。
\end{document}`);
  const doc = await parseDocument({ root, relPath });
  assert.equal(doc.language,'zh');
  assert.deepEqual(doc.sections.map(section => section.title),['方法','结论','补充材料']);
  assert.equal(doc.sections[0].blocks[0].file,'章节/方法.tex');
  assert.equal(doc.sections[0].blocks[0].line,4);
  assert.equal(doc.sections[1].blocks[0].runs.find(run => run.k === 'ref').text,'1');
});

test('an explicitly GBK source is decoded as GBK even if its bytes are valid UTF-8', () => {
  const bytes = Buffer.concat([Buffer.from('% Thesis template\n% !TeX encoding = GBK\n'),Buffer.from([0xc2,0xa9])]);
  const source = decodeSource(bytes);
  assert.equal(source.encoding,'gbk');
  assert.match(source.text,/漏$/);
});

test('legacy declarations in comments and code listings leave UTF-8 manuscript text intact', () => {
  const manuscript = String.raw`% \documentclass[GBK]{ctexart}
\documentclass{article}
\begin{document}
The résumé was sent to the café.
\begin{verbatim}
% !TeX encoding = GBK
\begin{CJK*}{GBK}{song}
\end{verbatim}
\end{document}`;
  assert.equal(decodeSource(Buffer.from(manuscript)).text,manuscript);
});

test('a Chinese sentence with a citation and inline math locates only its exact LaTeX', async t => {
  const root = await project(t);
  const original = String.raw`参照文献\parencite{model}的模型，状态为\(x\)。`;
  const text = '这里有前一句。' + original + '接着给出条件。';
  await fs.writeFile(path.join(root,relPath),text);
  const quote = '参照文献[3]的模型，状态为$x$。';
  const params = { projectRoot:root,relPath,file:relPath,line:1,quote };
  const manual = await locateAnnotationLatex(params);
  assert.equal(manual.matchedExact,true);
  assert.equal(manual.originalLatex,original);
  assert.equal(locateWritingAnchor(text,quote,1).matched,original);
  assert.throws(() => locateWritingAnchor(text+'\n'+original,quote,1),{code:'AMBIGUOUS_PATCH'});
});

test('manual edits after a theorem display preserve ties, labels, adjacent items and CRLF', async t => {
  const root = await project(t);
  const target = String.raw`where $a=\gamma\lambda_{\min}(G)$ and $B$ is defined in Assumption~\ref{ass:bound}.`;
  const source = ['\\begin{theorem}', 'Consider the system.',
    '\\begin{equation}x=1\\end{equation}', target,
    '\\par\\noindent(ii) A second claim.', '\\end{theorem}', ''].join('\r\n');
  const file = path.join(root, relPath);
  await fs.writeFile(file,source);
  const annotation = {blockId:'p5',sentenceId:'p5:0',file:relPath,line:4,quote:target.replace('~',' ')};
  const params = {projectRoot:root,relPath};
  const loc = await locateAnnotationLatex({...params,...annotation});
  assert.equal(loc.originalLatex,target);
  assert.equal(loc.matchedExact,true);
  assert.equal(locateWritingAnchor(source,annotation.quote,4).matched,target);
  const proposedLatex = target.replace('where','with');
  const patch = {...params,annotation,originalLatex:target,proposedLatex};
  await assert.rejects(applyDirectManualEdit({...patch,originalLatex:source}),{code:'SENTENCE_SCOPE_CHANGED'});
  assert.equal(await fs.readFile(file,'utf8'),source);
  const applied = await applyDirectManualEdit(patch);
  assert.equal(await fs.readFile(file,'utf8'),source.replace(target,proposedLatex));
  await revertAnnotationPatch({...params,id:applied.annotation.id});
  assert.equal(await fs.readFile(file,'utf8'),source);
});

test('sentence offsets map reader typography and expanded math back to original commands', async t => {
  const root = await project(t);
  const original = 'Use Gr\\"onwall and $\\rank G$ in (1)--(3)~\\citep{paper}.';
  const quote = 'Use Grönwall and $\\operatorname{rank} G$ in (1)–(3) [4].';
  const source = ['\\DeclareMathOperator{\\rank}{rank}', '\\begin{document}',
    'Earlier $\\rank M$ in (4)--(5). ' + original + ' Next sentence.', '\\end{document}'].join('\n');
  const file = path.join(root,relPath);
  const params = {projectRoot:root,relPath,sentenceId:'p2:1',line:3,quote};
  await fs.writeFile(file,source);
  assert.equal((await locateAnnotationLatex(params)).originalLatex,original);
  await fs.writeFile(file,source.replace('Next sentence.',quote));
  await assert.rejects(locateAnnotationLatex(params),{code:'AMBIGUOUS_PATCH'});
});

test('sentence lookup refuses ambiguous, stale or loosely matching context', async t => {
  const root = await project(t);
  const file = path.join(root,relPath);
  const quote = 'See Theorem \\ref{thm:a} for this result.';
  const originalLatex = quote.replace(' \\ref','~\\ref');
  const params = {projectRoot:root,relPath,sentenceId:'p1:0',line:1,quote};
  await fs.writeFile(file,originalLatex);
  assert.equal((await locateAnnotationLatex(params)).originalLatex,originalLatex);
  await fs.writeFile(file,originalLatex + '\n' + quote);
  await assert.rejects(locateAnnotationLatex(params),{code:'AMBIGUOUS_PATCH'});
  const changed = 'See Theorem A. A different claim. See the appendix for this result.';
  await fs.writeFile(file,changed);
  await assert.rejects(locateAnnotationLatex(params),{code:'SENTENCE_NOT_FOUND'});
  await assert.rejects(applyDirectManualEdit({...params,annotation:{...params,blockId:'p1'},
    originalLatex,proposedLatex:'Different.'}),{code:'SENTENCE_NOT_FOUND'});
  assert.equal(await fs.readFile(file,'utf8'),changed);
});

test('Chinese text inside a legacy CJK wrapper is read, reviewed and reverted without changing GBK encoding', async t => {
  const root = await project(t);
  const stats = process.env.PAPERREAD_STATS_FILE;
  process.env.PAPERREAD_STATS_FILE = path.join(root, 'test-stats.json');
  t.after(() => { if (stats === undefined) delete process.env.PAPERREAD_STATS_FILE; else process.env.PAPERREAD_STATS_FILE = stats; });
  const source = path.join(root,relPath);
  const code = Buffer.from('% !TeX encoding = GBK\r\n\\documentclass{article}\r\n\\usepackage{CJK}\r\n\\begin{document}\r\n\\begin{CJK*}{GBK}{song}\r\n\\section{Introduction}\r\n\r\n\\end{CJK*}\r\n\\end{document}\r\n');
  const decoded = decodeSource(code);
  const sourceBytes = encodeSourceEdit(code,decoded,decoded.text.replace('\r\n\r\n','\r\n'+prose+'\r\n'));
  const updated = '控制器每隔固定周期更新！';
  const target = '控制器按采样周期更新！';
  assert.equal(decodeSource(sourceBytes).encoding,'gbk');
  await fs.writeFile(source,sourceBytes);
  const doc = await parseDocument({ root, relPath });
  assert.equal(doc.language,'zh');
  const block = doc.sections[0].blocks.find(b=>b.t==='p');
  assert.equal(block.line,7);
  assert.equal(block.sentences[1].text,target);
  const { annotation } = await saveAnnotation({ projectRoot:root,relPath,
    annotation:{blockId:block.id,sentenceId:block.id+':1',file:relPath,line:block.line,quote:target,note:'说明周期固定。'} });
  const snapshot = await pendingWritingAnnotations(root,relPath,[annotation.id]);
  const hashes = new Map([[relPath,createHash('sha256').update(sourceBytes).digest('hex')]]);
  const reviews=await submitWritingReviews(root,relPath,snapshot,hashes,[{
    id:annotation.id,decision:'modified',reply:'明确更新条件。',originalLatex:target,proposedLatex:updated,
  }]);
  assert.equal(reviews.submitted.length,1);
  await applyAnnotationPatch({projectRoot:root,relPath,id:annotation.id});
  const modified = decodeSource(await fs.readFile(source));
  assert.equal(modified.encoding,'gbk');
  assert.equal(modified.text,decodeSource(sourceBytes).text.replace(target,updated));
  await revertAnnotationPatch({projectRoot:root,relPath,id:annotation.id});
  assert.deepEqual(await fs.readFile(source),sourceBytes);
});

test('the first Chinese edit to an ASCII chapter uses the main document encoding', async t => {
  const root = await project(t);
  const stats = process.env.PAPERREAD_STATS_FILE;
  process.env.PAPERREAD_STATS_FILE = path.join(root,'test-stats.json');
  t.after(() => { if (stats === undefined) delete process.env.PAPERREAD_STATS_FILE; else process.env.PAPERREAD_STATS_FILE = stats; });
  const file = 'chapter.tex';
  const originalLatex = 'This is a draft.';
  const proposedLatex = '这是论文草稿。';
  const chapter = path.join(root,file);
  await fs.writeFile(path.join(root,relPath),'\\documentclass[GBK]{ctexbook}\n\\begin{document}\n\\input{chapter}\n\\end{document}');
  await fs.writeFile(chapter,originalLatex);
  const { annotation } = await applyDirectManualEdit({ projectRoot:root,relPath,originalLatex,proposedLatex,
    annotation:{blockId:'p1',sentenceId:'p1:0',file,line:1,quote:originalLatex} });
  const result = decodeSource(await fs.readFile(chapter));
  assert.equal(result.encoding,'gbk');
  assert.equal(result.text,proposedLatex);
  await revertAnnotationPatch({projectRoot:root,relPath,id:annotation.id});
  assert.deepEqual(await fs.readFile(chapter),Buffer.from(originalLatex));
});

test('AI writing rules follow the language of each passage in a bilingual thesis', async t => {
  const root = await project(t);
  const targets = [
    {id:'zh',before:'控制器按固定采样周期更新。',note:'按中文学术体例润色。',section:['引言']},
    {id:'en',before:'This paper studies tracking for nonlinear systems.',note:'Tighten the abstract.',section:['Abstract']},
  ];
  const style = await loadWritingStyle(root,targets,'润色中文毕业论文',{language:'zh'});
  assert.deepEqual(style.targetLanguages,{zh:'zh',en:'en'});
  assert.ok(style.examples.zh.every(x=>x.id.startsWith('ZH')));
  assert.ok(style.examples.en.every(x=>x.doi));
  const chinese = await loadWritingStyle(root,targets.slice(0,1),'修改控制器表述。');
  assert.ok(chinese.rules.some(([id])=>id==='ZH01'));
  assert.ok(!chinese.rules.some(([id])=>id==='T01'));
});
