/**
 * End-to-end RPC check for the installed PaperThink plugin.
 *
 * Drives the live Host over its own HTTP RPC surface (the same surface the Web
 * UI client half uses) against a throw-away LaTeX project, so it verifies the
 * full pipeline without browser control:
 *
 *   node tools/e2e-rpc.mjs                 # self-contained temp project + AI smoke test
 *   node tools/e2e-rpc.mjs --no-ai         # skip paid DeepSeek calls
 *   node tools/e2e-rpc.mjs --project DIR   # test an existing paper project instead
 *
 * Exits non-zero when any check fails.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { detectPaperThinkBase } from './lib/base.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback = undefined) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
let BASE = opt('--base', null);
const USE_AI = !args.includes('--no-ai');
const KEEP = args.includes('--keep');
const FIXED_PROJECT = opt('--project', null);
const ROOT = path.resolve(import.meta.dirname, '..');

const results = [];
let failures = 0;
let skips = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`${mark}  ${name}${detail ? `  —  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}
function skip(name, reason) {
  results.push({ name, ok: true, skipped: true, detail: reason });
  skips++;
  console.log(`SKIP  ${name}  —  ${reason}`);
}
function section(title) {
  console.log(`\n=== ${title} ===`);
}

async function rpc(method, params = {}) {
  const res = await fetch(`${BASE}/paperread/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, params }),
    signal: AbortSignal.timeout(180_000),
  });
  let payload;
  try {
    payload = await res.json();
  } catch {
    throw new Error(`${method}: HTTP ${res.status} non-JSON response`);
  }
  if (!payload || payload.ok !== true) {
    const err = new Error(`${method}: ${payload && payload.error ? payload.error.message : 'failed'}`);
    err.code = payload && payload.error ? payload.error.code : 'RPC_FAILED';
    err.detail = payload && payload.error ? payload.error.detail : null;
    throw err;
  }
  return payload.data;
}

function writeTexFixture(dir) {
  fs.mkdirSync(path.join(dir, 'chapters'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'fig'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'main.tex'),
    String.raw`\documentclass[11pt]{article}
\usepackage{amsmath,amssymb,graphicx,booktabs}
\newcommand{\R}{\mathbb{R}}
\newcommand{\norm}[1]{\left\lVert #1 \right\rVert}
\title{Adaptive Model Predictive Control for Constrained Nonlinear Systems}
\author{Wei Zhang \and Li Chen}
\date{November 2026}
\begin{document}
\maketitle
\begin{abstract}
This paper proposes an adaptive model predictive control (MPC) scheme for a class of constrained nonlinear systems with matched disturbances. A disturbance observer is designed to estimate the lumped uncertainty, and a terminal penalty is added to guarantee recursive feasibility and asymptotic stability of the closed-loop system. Simulation results on a two-link manipulator verify the effectiveness of the proposed scheme.
\end{abstract}

\section{Introduction}\label{sec:intro}
Model predictive control has become a dominant paradigm for constrained multivariable control because it explicitly handles input and state constraints while optimizing performance \cite{rawlings2017}. However, the closed-loop stability of MPC for nonlinear systems with mismatched disturbances remains challenging. Recent works design disturbance observers and integrate them into the optimal control problem \cite{chen2019,li2021}. In this paper, we extend the tube-based MPC framework to adaptive settings.

\section{Problem Formulation}
Consider the nonlinear system
\begin{equation}
\dot{x}(t) = f(x(t)) + g(x(t)) u(t) + d(t), \qquad x(0)=x_0,
\label{eq:system}
\end{equation}
where $x \in \R^{n}$ is the state, $u \in \R^{m}$ is the control input, and $d(t)$ is the matched disturbance. The state and input constraints are
\begin{align}
x(t) &\in \mathcal{X}, \label{eq:state-constraint}\\
u(t) &\in \mathcal{U}, \label{eq:input-constraint}
\end{align}
with $\mathcal{X}$ and $\mathcal{U}$ compact sets containing the origin.

\begin{theorem}
\label{thm:stability}
Suppose that the disturbance observer error is uniformly bounded and that Assumption 1 holds. Then the closed-loop system under the proposed MPC law is asymptotically stable.
\end{theorem}
\begin{proof}
The terminal cost satisfies a decrease condition; combining it with the observer bound yields a Lyapunov function for the closed-loop system.
\end{proof}

\section{Proposed Controller}
\input{chapters/method}

\section{Simulation}
The two-link manipulator is simulated with sampling period $T_s = 0.01\,\mathrm{s}$. Table~\ref{tab:params} lists the tuned parameters.
\begin{table}[t]
\centering
\caption{Tuned controller parameters.}
\label{tab:params}
\begin{tabular}{lcc}
\toprule
Parameter & Symbol & Value \\
\midrule
Prediction horizon & $N_p$ & 20 \\
Control horizon & $N_c$ & 5 \\
Observer gain & $L$ & $[2.0,\ 3.5]^\top$ \\
\bottomrule
\end{tabular}
\end{table}
The tracking error converges to zero within $2\,\mathrm{s}$, see Figure~\ref{fig:tracking}.
\begin{figure}[t]
\centering
\includegraphics[width=0.6\linewidth]{fig/tracking.png}
\caption{Tracking performance of the proposed controller.}
\label{fig:tracking}
\end{figure}

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`,
  );
  fs.writeFileSync(
    path.join(dir, 'chapters', 'method.tex'),
    String.raw`The proposed controller solves the following optimization problem at each sampling instant:
\begin{equation}
\min_{u} \; \int_{t}^{t+N_p T_s} \bigl( \norm{x(\tau)}_{\mathcal{Q}}^2 + \norm{u(\tau)}_{\mathcal{R}}^2 \bigr) \,\mathrm{d}\tau
\label{eq:cost}
\end{equation}
subject to the nominal dynamics and the tightened constraints
\begin{equation}
x(t) \in \bar{\mathcal{X}} \ominus \mathcal{Z}, \qquad u(t) \in \bar{\mathcal{U}} \ominus \mathcal{K}\mathcal{Z},
\label{eq:tightened}
\end{equation}
where $\mathcal{Z}$ is the disturbance invariant set. Combining \eqref{eq:cost} and \eqref{eq:tightened} with the disturbance observer estimate guarantees recursive feasibility, as shown in Theorem~\ref{thm:stability}.
`,
  );
  fs.writeFileSync(
    path.join(dir, 'refs.bib'),
    String.raw`@article{rawlings2017,
  author = {Rawlings, James B. and Mayne, David Q.},
  title = {Model Predictive Control: Theory and Design},
  journal = {Nob Hill Publishing},
  year = {2017}
}
@article{chen2019,
  author = {Chen, Wei-Hua and Yang, Jun and Guo, Lei},
  title = {Disturbance-observer-based control and related methods},
  journal = {IEEE Transactions on Industrial Electronics},
  year = {2019}
}
@inproceedings{li2021,
  author = {Li, Shuang and Wang, Hao and Zhou, Meng},
  title = {Tube-based model predictive control for constrained nonlinear systems},
  booktitle = {Proceedings of the IEEE Conference on Decision and Control},
  year = {2021}
}
`,
  );
  // tiny valid PNG placeholder for figure asset route
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  fs.writeFileSync(path.join(dir, 'fig', 'tracking.png'), png);
  fs.writeFileSync(
    path.join(dir, 'chapters', 'method.tex'),
    fs.readFileSync(path.join(dir, 'chapters', 'method.tex'), 'utf8'),
  );
  return dir;
}

function git(dir, ...cmdArgs) {
  return execFileSync('git', cmdArgs, { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

function prepareProject() {
  if (FIXED_PROJECT) return { dir: path.resolve(FIXED_PROJECT), temporary: false };
  const dir = fs.mkdtempSync(path.join(ROOT, '.tmp-e2e-'));
  writeTexFixture(dir);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'e2e@example.com');
  git(dir, 'config', 'user.name', 'E2E');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'initial paper version');
  // Worktree change = "new version" the diff mode should highlight.
  const main = fs.readFileSync(path.join(dir, 'main.tex'), 'utf8');
  fs.writeFileSync(
    path.join(dir, 'main.tex'),
    main
      .replace(
        'Model predictive control has become a dominant paradigm for constrained multivariable control because it explicitly handles input and state constraints while optimizing performance',
        'Model predictive control is widely adopted for constrained multivariable control because it explicitly handles input and state constraints while optimizing performance',
      )
      .replace(
        'The tracking error converges to zero within $2\\,\\mathrm{s}$, see Figure~\\ref{fig:tracking}.',
        'The tracking error converges to zero within $1.5\\,\\mathrm{s}$ under the proposed controller, see Figure~\\ref{fig:tracking}. In addition, the control effort remains within the actuator limits throughout the simulation.',
      ),
  );
  return { dir, temporary: true };
}

async function pollJob(jobId, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  const results = [];
  let since = 0;
  let last = null;
  while (Date.now() < deadline) {
    last = await rpc('translatePoll', { jobId, since });
    if (Array.isArray(last.results) && last.results.length) results.push(...last.results);
    since = typeof last.since === 'number' ? last.since : results.length;
    if (last.state !== 'running') return { state: last.state, results, errors: last.errors || [], total: last.total, done: last.done };
    await new Promise((r) => setTimeout(r, 700));
  }
  return { state: 'timeout', results, errors: [{ message: 'poll timeout' }], total: 0, done: results.length };
}

async function main() {
  BASE = (BASE || (await detectPaperThinkBase())).replace(/\/$/, '');
  console.log(`PaperThink E2E — base ${BASE}`);
  const project = prepareProject();
  const dir = project.dir;
  console.log(`project: ${dir}${project.temporary ? ' (temporary)' : ' (fixed)'}`);
  const mainRel = 'main.tex';

  section('1. host availability');
  const ping = await rpc('ping');
  check('ping', ping && ping.ok === true, `version ${ping && ping.version}`);

  const health = await fetch(`${BASE}/paperread/assets/health`);
  check('health route', health.status === 200);
  const css = await fetch(`${BASE}/paperread/assets/katex/katex.min.css`);
  const cssText = await css.text();
  check('katex css route', css.status === 200 && cssText.includes('.katex'), `${cssText.length} bytes`);
  const font = await fetch(`${BASE}/paperread/assets/katex/fonts/KaTeX_Main-Regular.woff2`);
  check('katex font route', font.status === 200, `${font.headers.get('content-type')}`);

  section('2. project + document');
  const info = await rpc('openProject', { path: dir });
  check('openProject finds main.tex', info.mainRelPath === mainRel, info.mainRelPath);
  check('openProject lists tex files', Array.isArray(info.texFiles) && info.texFiles.length >= 2, `${info.texFiles && info.texFiles.length} files`);
  check('openProject sees git repo', info.git && info.git.isRepo === true, info.git && info.git.branch);
  check('openProject sees dirty worktree', info.git && info.git.dirty === true);

  const loaded = await rpc('loadDocument', { projectRoot: dir, relPath: mainRel });
  const doc = loaded.doc;
  check('loadDocument returns doc', !!doc && Array.isArray(doc.sections));
  check('doc has document class', typeof doc.class === 'string' && doc.class.length > 0, doc.class);
  check('doc sections parsed', doc.sections.length >= 4, `${doc.sections.length} sections`);
  const flat = flattenBlocks(doc);
  check('doc has paragraphs', flat.some((b) => b.t === 'p'), `${flat.filter((b) => b.t === 'p').length} paragraphs`);
  check('doc has equations', flat.filter((b) => b.t === 'eq').length >= 3, `${flat.filter((b) => b.t === 'eq').length} eq blocks`);
  const eqNumbers = flat.filter((b) => b.t === 'eq').flatMap((b) => b.items.map((i) => i.numberText)).filter(Boolean);
  check('equations numbered', eqNumbers.length >= 3, eqNumbers.join(', '));
  const mathHtml = JSON.stringify(doc).includes('katex');
  check('math rendered via katex on host', mathHtml);
  const eq = flat.find((b) => b.t === 'eq');
  check('equation label resolved', !!eq && eq.items.some((i) => i.label === 'eq:cost' || i.label === 'eq:system'), eq && eq.items.map((i) => i.label));
  const sent = flat.find((b) => b.t === 'p' && b.sentences && b.sentences.length > 1);
  check('paragraphs split into sentences', !!sent, sent ? `${sent.sentences.length} sentences` : 'none');
  const placeholders = flat.some((b) => (b.sentences || []).some((s) => /⟦[MRCI]\d+⟧/.test(s.text)));
  check('sentence placeholders present', placeholders);
  check('meta title parsed', Array.isArray(doc.meta.title) && doc.meta.title.length > 0);
  check('abstract parsed', !!doc.meta.abstract && doc.meta.abstract.blocks.length > 0);
  check('table block parsed', flat.some((b) => b.t === 'table' && b.head && b.body.length >= 2));
  check('theorem block parsed', flat.some((b) => b.t === 'theorem'));
  const figBlock = flat.find((b) => b.t === 'figure');
  check('figure block parsed with image', !!figBlock && Array.isArray(figBlock.images) && figBlock.images.length === 1, figBlock ? figBlock.images[0].src : 'none');
  check('figure numbered', !!figBlock && !!figBlock.numberText, figBlock && figBlock.numberText);
  check('figure label registered', !!doc.labels['fig:tracking'] && doc.labels['fig:tracking'].kind === 'figure', doc.labels['fig:tracking'] && doc.labels['fig:tracking'].number || 'missing');
  check('section label registered', !!doc.labels['sec:intro'] && doc.labels['sec:intro'].kind === 'section', doc.labels['sec:intro'] && doc.labels['sec:intro'].number || 'missing');
  check('bibliography entries', !!doc.bib && doc.bib.items.length >= 3, doc.bib ? doc.bib.items.length : 0);
  const citeText = JSON.stringify(doc).match(/\[\d+(?:,\s*\d+)*\]/g) || [];
  check('citations resolved to numbers', citeText.length > 0 && !citeText.every((t) => t === '[]'), citeText.slice(0, 3).join(' '));
  if (figBlock && figBlock.images && figBlock.images.length) {
    const imgRes = await fetch(`${BASE}${figBlock.images[0].src}`);
    check('project image asset route', imgRes.status === 200 && (imgRes.headers.get('content-type') || '').startsWith('image/'), `${imgRes.status} ${imgRes.headers.get('content-type')}`);
  }
  check('annotations list empty', Array.isArray(loaded.annotations) && loaded.annotations.length === 0);

  const assetImage = flat.find((b) => b.t === 'figure' && b.images && b.images.length) || flat.find((b) => b.images && b.images.length);
  check('figure image url built', !!assetImage, assetImage ? assetImage.images[0].src : 'none');

  section('3. git history');
  const gitLog = await rpc('gitLog', { projectRoot: dir, relPath: mainRel });
  check('gitLog returns commits', gitLog.isRepo === true && gitLog.commits.length >= 1, `${gitLog.commits.length} commits, branch ${gitLog.branch}, dirty=${gitLog.dirty}`);
  const head = gitLog.commits[0];
  const shown = await rpc('gitShow', { projectRoot: dir, relPath: mainRel, commit: head.sha });
  check('gitShow returns historical content', typeof shown.content === 'string' && shown.content.includes('\\documentclass'));
  check('gitShow content differs from worktree', shown.content !== fs.readFileSync(path.join(dir, mainRel), 'utf8'));

  section('4. diff mode');
  const diff = await rpc('buildDiff', { projectRoot: dir, relPath: mainRel, source: { kind: 'git', commit: 'HEAD' } });
  check('buildDiff returns summary', !!diff.summary, diff.summary && JSON.stringify(diff.summary).slice(0, 160));
  check('diff counts modified sentences', diff.summary.mod + diff.summary.add > 0, `mod=${diff.summary.mod} add=${diff.summary.add} del=${diff.summary.del}`);
  const diffDoc = diff.doc;
  const flatDiff = flattenBlocks(diffDoc);
  const changedBlocks = flatDiff.filter((b) => b.diffStatus === 'changed');
  check('changed blocks marked', changedBlocks.length > 0, `${changedBlocks.length} blocks`);
  const changedSentences = flatDiff.flatMap((b) => b.sentences || []).filter((s) => s.diff);
  check('changed sentences carry diff data', changedSentences.length > 0, `${changedSentences.length} sentences`);
  const wordDiff = changedSentences.find((s) => s.diff && s.diff.words && s.diff.words.length);
  check('word-level diff present', !!wordDiff, wordDiff ? wordDiff.diff.words.slice(0, 6).map((w) => `${w.op}:${w.text}`).join(' | ') : 'none');
  const sectionDiff = flattenSections(diffDoc).filter((s) => s.diff && (s.diff.mod || s.diff.add || s.diff.del));
  check('per-section diff counters', sectionDiff.length > 0, sectionDiff.map((s) => `${s.number || s.id}:${s.diff.mod}/${s.diff.add}/${s.diff.del}`).slice(0, 4).join(' '));

  section('5. annotations');
  const target = flat.find((b) => b.t === 'p');
  const saved = await rpc('saveAnnotation', {
    projectRoot: dir,
    relPath: mainRel,
    annotation: {
      blockId: target.id,
      sectionPath: ['1', 'Introduction'],
      line: target.line || 1,
      quote: sentenceText(target).slice(0, 80),
      note: '这一段的贡献描述不够具体，没有说明与已有工作的区别。',
      suggestion: '补充与 tube-based MPC 的对比，并明确指出本文的增量贡献。',
    },
  });
  check('saveAnnotation returns annotation', !!saved.annotation && !!saved.annotation.id);
  const listed = await rpc('listAnnotations', { projectRoot: dir, relPath: mainRel });
  check('listAnnotations returns saved note', listed.annotations.length === 1 && listed.annotations[0].note.includes('贡献'));
  const exported = await rpc('exportAnnotations', { projectRoot: dir, relPath: mainRel, format: 'md' });
  const exportedExists = fs.existsSync(exported.path);
  check('exportAnnotations writes md file', exportedExists && exported.content.includes('修改建议'), path.basename(exported.path));
  check('exported file under project .paperthink', exported.path.includes('.paperthink'));
  const deleted = await rpc('deleteAnnotation', { projectRoot: dir, relPath: mainRel, id: saved.annotation.id });
  const afterDelete = await rpc('listAnnotations', { projectRoot: dir, relPath: mainRel });
  check('deleteAnnotation removes note', deleted.ok === true && afterDelete.annotations.length === 0);

  section('6. settings + translation');
  const settings = await rpc('getSettings');
  check('getSettings reports key availability without exposing credentials', typeof settings.hasApiKey === 'boolean' &&
    !Object.hasOwn(settings, 'apiKey'), `source=${settings.keySource}`);
  check('settings has model', typeof settings.model === 'string' && settings.model.length > 0, settings.model);

  if (USE_AI && settings.hasApiKey) {
    const units = buildUnits(doc, 2);
    check('translation units built', units.length >= 2, `${units.length} units`);
    const started = await rpc('translateStart', { projectRoot: dir, relPath: mainRel, docHash: doc.hash, units, scopeLabel: 'e2e' });
    check('translateStart returns job', !!started.jobId, `total=${started.total} cached=${started.cached}`);
    const done = await pollJob(started.jobId);
    check('translation job completes', done.state === 'done', `state=${done.state} done=${done.done}/${done.total} errors=${done.errors.length}`);
    const zh = done.results.map((r) => r.zh).join('');
    check('translation is Chinese', /[\u4e00-\u9fff]/.test(zh), zh.slice(0, 80));
    check('translation preserves placeholders', done.results.every((r) => !/[⟦⟧]/.test(r.zh) || /⟦[MRCI]\d+⟧/.test(r.zh)));
    const again = await rpc('translateStart', { projectRoot: dir, relPath: mainRel, docHash: doc.hash, units, scopeLabel: 'e2e-again' });
    check('second run hits cache', again.cached >= units.length, `cached=${again.cached}/${again.total}`);
    const polled = await pollJob(again.jobId);
    check('cached job completes without error', polled.state === 'done');

    const sel = await rpc('translateSelection', { text: 'The disturbance observer guarantees bounded estimation error.', context: 'Disturbance observer based control.' });
    check('translateSelection returns Chinese', /[\u4e00-\u9fff]/.test(sel.zh || ''), (sel.zh || '').slice(0, 60));
  } else {
    skip('translation smoke test', args.includes('--no-ai') ? '--no-ai requested' : 'no DeepSeek API key configured');
  }

  section('7. client bridge diagnostics');
  const state = await rpc('debugState');
  const mounts = (state.reports || []).filter((r) => r.kind === 'apply-ok');
  if (mounts.length) check('client mounted in live page', true, `${mounts.length} mounts`);
  else skip('client mounted in live page', 'run the browser smoke test to verify mounting');
  const clientErrors = (state.reports || []).filter((r) => r.kind === 'apply-error');
  check('no client apply errors', clientErrors.length === 0, clientErrors.length ? JSON.stringify(clientErrors[0]).slice(0, 300) : 'none');
  check('no host module load errors', (state.moduleErrors || []).length === 0, JSON.stringify(state.moduleErrors || []).slice(0, 300));
  if (state.standalone) {
    const home = await fetch(`${BASE}/`);
    const bundle = await fetch(`${BASE}/paperread/client.js`);
    check('standalone page installs the served client bundle', home.ok && (await home.text()).includes('/paperread/client.js') &&
      bundle.ok && (await bundle.text()).includes('PaperThinkApp'));
  } else {
    check('client bundle registered in graph', !!(state.clientModules && state.clientModules.entries || []).find((e) => e.id === '@local/paperread'));
  }

  if (project.temporary && !KEEP) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  } else {
    console.log(`\nproject kept at ${dir}`);
  }

  console.log(`\n===== E2E SUMMARY: ${results.length - failures - skips}/${results.length - skips} checks passed, ${failures} failed, ${skips} skipped =====`);
  if (failures) {
    for (const r of results.filter((x) => !x.ok)) console.log(`  FAILED: ${r.name} — ${JSON.stringify(r.detail)}`);
    process.exit(1);
  }
}

function flattenBlocks(doc) {
  const out = [];
  const pushBlocks = (blocks) => {
    for (const block of blocks || []) {
      out.push(block);
      if (block.t === 'theorem' && Array.isArray(block.blocks)) pushBlocks(block.blocks);
      if (block.t === 'list') {
        for (const item of block.items || []) if (Array.isArray(item.blocks)) pushBlocks(item.blocks);
      }
    }
  };
  pushBlocks(doc.rootBlocks);
  for (const section of flattenSections(doc)) pushBlocks(section.blocks);
  return out;
}

function flattenSections(doc) {
  const out = [];
  const walk = (list) => {
    for (const s of list || []) {
      out.push(s);
      walk(s.children);
    }
  };
  walk(doc.sections);
  return out;
}

function sentenceText(block) {
  return (block.runs || []).map((r) => (r.v !== undefined ? r.v : r.text !== undefined ? r.text : '')).join(' ');
}

function buildUnits(doc, limit) {
  const units = [];
  for (const block of flattenBlocks(doc)) {
    if (units.length >= limit) break;
    if (!Array.isArray(block.sentences) || block.sentences.length === 0) continue;
    if (block.t !== 'p' && block.t !== 'heading' && block.t !== 'caption') continue;
    for (const sentence of block.sentences) {
      if (units.length >= limit) break;
      if (!/[A-Za-z]{3,}/.test(sentence.text)) continue;
      units.push({ unitId: `${block.id}:${sentence.i}`, text: sentence.text, paragraphText: block.sentences.map((s) => s.text).join(' ') });
    }
  }
  return units;
}

main().catch((error) => {
  console.error('\nE2E ABORTED:', error && error.stack ? error.stack : error);
  process.exit(2);
});
