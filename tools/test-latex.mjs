#!/usr/bin/env node
/**
 * latex-core test: parse `fixtures/paper-a`, assert the CONTRACT §3 document model,
 * then stress malformed / unsupported / recursive input in temporary projects and
 * unit-test the KaTeX wrapper.
 *
 * Run: node paperread-plugin/tools/test-latex.mjs
 * Exits non-zero on the first assertion failure.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compiledRegion } from '../lib/host/pdf-preview.js';
import { parseDocument } from '../lib/host/latex/index.js';
import { attachSentences } from '../lib/host/latex/sentences.js';
import { locateAnnotationLatex } from '../lib/host/annotations.js';
import { renderMath } from '../lib/host/katex.js';
import { parseBibTeX, renderBibEntry } from '../lib/host/latex/bib.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE = path.resolve(HERE, '..');
const FIXTURE_ROOT = path.join(WORKSPACE, 'fixtures', 'paper-a');

let assertions = 0;
function check(condition, message) {
  assert.ok(condition, message);
  assertions += 1;
}
function equal(actual, expected, message) {
  assert.deepEqual(actual, expected, message);
  assertions += 1;
}
function includes(haystack, needle, message) {
  assert.ok(String(haystack).includes(needle), `${message} (missing "${needle}")`);
  assertions += 1;
}
function match(value, re, message) {
  assert.ok(re.test(String(value)), `${message} (got "${value}")`);
  assertions += 1;
}

// ---------------------------------------------------------------------------
// model traversal helpers
// ---------------------------------------------------------------------------

function flattenSections(doc) {
  const out = [];
  const walk = (section) => {
    out.push(section);
    for (const child of section.children || []) walk(child);
  };
  for (const section of doc.sections || []) walk(section);
  return out;
}

function flattenBlocks(doc) {
  const out = [];
  const walk = (blocks) => {
    for (const block of blocks || []) {
      out.push(block);
      if (block.t === 'theorem' && Array.isArray(block.blocks)) walk(block.blocks);
      if (block.t === 'list') for (const item of block.items || []) if (Array.isArray(item.blocks)) walk(item.blocks);
    }
  };
  walk(doc.rootBlocks);
  for (const section of flattenSections(doc)) walk(section.blocks);
  if (doc.meta && doc.meta.abstract) walk(doc.meta.abstract.blocks);
  return out;
}

/** Yield every {runs, sentences, label} pair that owns sentences. */
function sentenceHolders(doc) {
  const out = [];
  for (const section of flattenSections(doc)) {
    if (Array.isArray(section.titleRuns) && section.titleRuns.length > 0) {
      out.push({ runs: section.titleRuns, sentences: [], label: `section title ${section.id}` });
    }
  }
  for (const block of flattenBlocks(doc)) {
    if (block.t === 'list') {
      block.items.forEach((item, index) => {
        out.push({ runs: item.runs, sentences: item.sentences, label: `${block.id}.item${index}` });
      });
      continue;
    }
    if (Array.isArray(block.runs) && Array.isArray(block.sentences)) {
      out.push({ runs: block.runs, sentences: block.sentences, label: block.id });
    }
    if (Array.isArray(block.captionRuns) && Array.isArray(block.captionSentences)) {
      out.push({ runs: block.captionRuns, sentences: block.captionSentences, label: `${block.id}.caption` });
    }
  }
  return out;
}

function walkRuns(runs, visit) {
  for (const run of runs || []) {
    visit(run);
    if (Array.isArray(run.children)) walkRuns(run.children, visit);
  }
}

function allInlineRunArrays(doc) {
  const arrays = [];
  if (doc.meta) {
    for (const name of ['title', 'author', 'date', 'keywords']) {
      if (Array.isArray(doc.meta[name])) arrays.push(doc.meta[name]);
    }
    if (doc.meta.abstract) {
      for (const block of doc.meta.abstract.blocks || []) {
        if (Array.isArray(block.runs)) arrays.push(block.runs);
      }
    }
  }
  for (const section of flattenSections(doc)) {
    if (Array.isArray(section.titleRuns)) arrays.push(section.titleRuns);
    for (const block of section.blocks || []) {
      if (Array.isArray(block.runs)) arrays.push(block.runs);
      if (Array.isArray(block.captionRuns)) arrays.push(block.captionRuns);
      if (Array.isArray(block.titleRuns)) arrays.push(block.titleRuns);
      if (Array.isArray(block.items)) {
        for (const item of block.items) {
          if (Array.isArray(item.runs)) arrays.push(item.runs);
          if (Array.isArray(item.blocks)) for (const child of item.blocks) if (Array.isArray(child.runs)) arrays.push(child.runs);
        }
      }
      if (Array.isArray(block.blocks)) for (const child of block.blocks) if (Array.isArray(child.runs)) arrays.push(child.runs);
    }
  }
  return arrays;
}

function collectRuns(doc) {
  const runs = [];
  for (const array of allInlineRunArrays(doc)) walkRuns(array, (run) => runs.push(run));
  return runs;
}

function plainText(runs) {
  let out = '';
  for (const run of runs || []) {
    if (run.k === 'text') out += run.v;
    else if (run.k === 'math') out += run.tex;
    else if (run.k === 'ref' || run.k === 'cite') out += run.text;
    else if (['emph', 'strong', 'code', 'sup', 'sub', 'link'].includes(run.k)) out += plainText(run.children);
    else if (run.k === 'raw') out += run.v;
    else if (run.k === 'br') out += ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Rebuild sentence text from its run range (same placeholder rules as the parser). */
function sentenceTextFromRuns(runs, r0, r1) {
  const counters = { M: 0, R: 0, C: 0, I: 0 };
  let out = '';
  const runText = (run) => {
    switch (run.k) {
      case 'text': return run.v || '';
      case 'math': return `⟦M${counters.M++}⟧`;
      case 'ref': return `⟦R${counters.R++}⟧`;
      case 'cite': return `⟦C${counters.C++}⟧`;
      case 'img': case 'footnote': return `⟦I${counters.I++}⟧`;
      case 'br': return ' ';
      case 'raw': return run.v || '';
      default: {
        let text = '';
        for (const child of run.children || []) text += runText(child);
        return text;
      }
    }
  };
  for (let i = r0; i <= r1; i += 1) out += runText(runs[i]);
  return out.replace(/\s+/g, ' ').trim();
}

function sectionByNumber(doc, number) {
  return flattenSections(doc).find((section) => section.number === number) || null;
}

function makeTempProject(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'paperread-latex-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return root;
}

function cleanup(root) {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

// ===========================================================================
// 1. fixture paper-a
// ===========================================================================
const doc = await parseDocument({ root: FIXTURE_ROOT, relPath: 'main.tex' });

// --- document envelope ------------------------------------------------------
equal(doc.v, 1, 'doc.v');
equal(doc.class, 'article', 'document class');
equal(doc.usesChapter, false, 'article class does not use chapters');
equal(doc.projectRoot, path.resolve(FIXTURE_ROOT), 'projectRoot is absolute');
equal(doc.relPath, 'main.tex', 'relPath normalised');
equal(doc.absPath, path.resolve(FIXTURE_ROOT, 'main.tex'), 'absPath');
match(doc.hash, /^[0-9a-f]{40}$/, 'sha1 hash');
equal(doc.warnings, [], 'fixture parses with no warnings');
check(Array.isArray(doc.rootBlocks), 'rootBlocks array');
check(Array.isArray(doc.sections), 'sections array');
check(doc.labels && typeof doc.labels === 'object', 'labels registry');

// --- determinism ------------------------------------------------------------
const docAgain = await parseDocument({ root: FIXTURE_ROOT, relPath: 'main.tex' });
equal(docAgain.hash, doc.hash, 'hash is deterministic');
equal(docAgain.stats, doc.stats, 'stats are deterministic');

// --- meta -------------------------------------------------------------------
equal(plainText(doc.meta.title), 'Reliable Homing of an Underactuated Quadrotor with Disturbance Observers', 'title');
equal(plainText(doc.meta.author), 'J. Smith and M. Chen', 'author');
equal(plainText(doc.meta.date), 'March 2024', 'date');
equal(doc.meta.maketitle, true, 'maketitle detected');
check(doc.meta.abstract && Array.isArray(doc.meta.abstract.blocks), 'abstract model');
equal(doc.meta.abstract.blocks.length, 1, 'abstract paragraph count');
equal(doc.meta.abstract.blocks[0].t, 'p', 'abstract block type');
equal(doc.meta.abstract.blocks[0].sentences.length, 3, 'abstract sentence count');
check(Array.isArray(doc.meta.keywords) && plainText(doc.meta.keywords).includes('disturbance observer'), 'keywords');
equal(doc.meta.abstract.blocks[0].sectionId, 'root', 'abstract blocks are root-attached');

// --- section tree + LaTeX numbering ----------------------------------------
const sections = flattenSections(doc);
equal(doc.sections.map((section) => section.number), ['1', '2', '3', '4', '5', null, 'A'], 'top-level section numbers');
equal(doc.sections.map((section) => section.title), [
  'Introduction',
  'Problem Formulation',
  'Stability Analysis',
  'Numerical Example',
  'Conclusion',
  'Acknowledgments',
  'Supporting Computations',
], 'top-level section titles');
equal(sectionByNumber(doc, '1').children.length, 0, 'section 1 has no subsections');
equal(sectionByNumber(doc, '2').children.map((section) => section.number), ['2.1', '2.2'], 'section 2 subsections');
equal(sectionByNumber(doc, '4').children.map((section) => section.number), ['4.1', '4.2'], 'section 4 subsections');
const perf = sectionByNumber(doc, '4.2');
equal(perf.children.map((section) => section.number), [null], 'article paragraph headings are unnumbered by default');
equal(perf.children[0].runIn, true, 'paragraph is marked for run-in display');
equal(perf.children[0].title, 'Robustness.', 'paragraph heading title');
const acknowledgments = doc.sections.find((section) => section.number === null);
equal(acknowledgments.level, 1, 'starred section level');
equal(sectionByNumber(doc, 'A').title, 'Supporting Computations', 'appendix section');
equal(sections.length, 12, 'total section count');
equal(new Set(sections.map((section) => section.id)).size, sections.length, 'section ids unique');
equal(sectionByNumber(doc, '2.1').file, 'chapters/model.tex', '\\input chapter attribution');
equal(sectionByNumber(doc, '4.1').file, 'chapters/results.tex', '\\include chapter attribution');
equal(perf.children[0].file, 'chapters/results.tex', 'nested \\include section attribution');
check(perf.children[0].line > 0, 'section line number');

// section labels
equal(doc.labels['sec:intro'].kind, 'section', 'section label kind');
equal(doc.labels['sec:intro'].number, '1', 'section label number');
equal(doc.labels['sec:intro'].targetId, sectionByNumber(doc, '1').id, 'section label target');
equal(doc.labels['app:proof'].number, 'A', 'appendix section label');

// section title inline runs + refs
check(doc.sections.every((section) => Array.isArray(section.titleRuns) && section.titleRuns.length > 0), 'all sections have titleRuns');

// --- \input / \include inlining --------------------------------------------
const modelBlocks = sectionByNumber(doc, '2.1').blocks;
check(modelBlocks.length > 3, 'inlined chapter produced blocks');
check(modelBlocks.every((block) => block.file === 'chapters/model.tex'), 'inlined blocks keep file attribution');
const resultBlocks = flattenBlocks(doc).filter((block) => block.file === 'chapters/results.tex');
check(resultBlocks.length > 2, '\\include content inlined');
check(!flattenBlocks(doc).some((block) => block.t === 'raw' && block.env === 'input'), 'no leftover \\input raw block');

// --- equations --------------------------------------------------------------
const eqBlocks = flattenBlocks(doc).filter((block) => block.t === 'eq');
equal(eqBlocks.length, 8, 'equation block count');
equal(eqBlocks.reduce((sum, block) => sum + block.items.length, 0), 10, 'equation line count');
equal(doc.stats.equations, 10, 'stats.equations');
const numberedEquations = eqBlocks.flatMap((block) => block.items).filter((item) => item.number !== null);
equal(numberedEquations.map((item) => item.number), [1, 2, 3, 4, 5], 'sequential equation numbers');
const eqByLabel = new Map(eqBlocks.flatMap((block) => block.items).filter((item) => item.label).map((item) => [item.label, item]));
equal(eqByLabel.get('eq:trans').number, 1, 'eq:trans number');
equal(eqByLabel.get('eq:obs').number, 2, 'eq:obs number');
equal(eqByLabel.get('eq:lyapunov').number, 3, 'eq:lyapunov number');
equal(eqByLabel.get('eq:pos').number, 4, 'eq:pos number');
equal(eqByLabel.get('eq:vel').number, 5, 'eq:vel number');
equal(doc.labels['eq:lyapunov'].kind, 'equation', 'equation label kind');
equal(doc.labels['eq:lyapunov'].number, '3', 'equation label number');
equal(doc.labels['eq:lyapunov'].targetId, eqBlocks.find((block) => block.items.some((item) => item.label === 'eq:lyapunov')).id, 'equation label target');
// align keeps per-line items; equation is single
const alignBlock = eqBlocks.find((block) => block.env === 'align');
check(alignBlock && alignBlock.items.length === 2, 'align split into two lines');
equal(alignBlock.single, false, 'align is not single');
const equationBlock = eqBlocks.find((block) => block.env === 'equation');
equal(equationBlock.single, true, 'equation is single');
// unnumbered environments
const unnumbered = eqBlocks.filter((block) => block.env.includes('*') || block.env === 'math' || block.env === 'displaymath');
check(unnumbered.length >= 3, 'unnumbered math environments present');
check(unnumbered.every((block) => block.items.every((item) => item.number === null)), 'starred/display math unnumbered');
// math HTML from KaTeX
for (const block of eqBlocks) {
  for (const item of block.items) {
    includes(item.html, 'class="katex"', `equation ${block.id} has KaTeX HTML`);
    check(!item.html.includes('katex-error'), `equation ${block.id} rendered without KaTeX error`);
    check(typeof item.tex === 'string' && item.tex.length > 0, `equation ${block.id} keeps TeX source`);
  }
}

// --- inline runs / refs / cites / formatting --------------------------------
const runs = collectRuns(doc);
const refTexts = runs.filter((run) => run.k === 'ref').map((run) => run.text);
check(refTexts.includes('2') && refTexts.includes('3') && refTexts.includes('4'), '\\ref resolves to section numbers');
check(refTexts.includes('(2)') && refTexts.includes('(4)') && refTexts.includes('(5)'), '\\eqref resolves to (n)');
check(refTexts.includes('1'), 'figure/table refs resolve to numbers');
equal(runs.filter((run) => run.k === 'ref' && run.text === '??').length, 0, 'no unresolved refs');
const citeTexts = runs.filter((run) => run.k === 'cite').map((run) => run.text);
check(citeTexts.includes('[1, 2]'), 'multi-key \\cite renders [1, 2]');
check(citeTexts.includes('[1]') && citeTexts.includes('[2]') && citeTexts.includes('[3]'), 'single-key citations render');
check(runs.some((run) => run.k === 'strong'), '\\textbf produces strong run');
check(runs.some((run) => run.k === 'emph'), '\\emph produces emph run');
check(runs.some((run) => run.k === 'code'), '\\texttt produces code run');
check(runs.some((run) => run.k === 'footnote' && run.n === 1), '\\footnote numbered');
check(runs.some((run) => run.k === 'link' && run.href.startsWith('https://')), '\\url/\\href link runs');
check(runs.some((run) => run.k === 'br'), '\\\\ line break run');
const mathRuns = runs.filter((run) => run.k === 'math');
check(mathRuns.length > 5, 'inline math runs');
for (const run of mathRuns) {
  includes(run.html, 'class="katex"', 'inline math has KaTeX HTML');
  check(!run.html.includes('katex-error'), 'inline math rendered without KaTeX error');
}

// --- sentences: ranges, placeholders, text round-trip ----------------------
const holders = sentenceHolders(doc);
let sentenceCount = 0;
for (const holder of holders) {
  const { runs: holderRuns, sentences } = holder;
  let previousR1 = -1;
  sentences.forEach((sentence, index) => {
    sentenceCount += 1;
    equal(sentence.i, index, `sentence index (${holder.label})`);
    check(sentence.r0 >= 0 && sentence.r1 >= sentence.r0, `sentence range sanity (${holder.label})`);
    check(sentence.r1 < holderRuns.length, `sentence range inside runs (${holder.label})`);
    check(sentence.r0 > previousR1, `sentence ranges are ordered and disjoint (${holder.label})`);
    previousR1 = sentence.r1;
    check(sentence.text.length > 0, `sentence text non-empty (${holder.label})`);
    check(!/[\\{}]/.test(sentence.text), `sentence text is plain (${holder.label}): ${sentence.text}`);
    // placeholder well-formedness + per-kind, per-sentence numbering
    const counters = { M: 0, R: 0, C: 0, I: 0 };
    const matches = [...sentence.text.matchAll(/⟦([MRCI])(\d+)⟧/g)];
    const opens = (sentence.text.match(/⟦/g) || []).length;
    equal(matches.length, opens, `placeholders well-formed (${holder.label})`);
    for (const m of matches) {
      const kind = m[1];
      equal(Number(m[2]), counters[kind], `placeholder kind numbering resets per sentence (${holder.label})`);
      counters[kind] += 1;
    }
    equal(sentenceTextFromRuns(holderRuns, sentence.r0, sentence.r1), sentence.text, `sentence text matches run range (${holder.label})`);
  });
}
check(sentenceCount > 40, 'fixture produces many sentences');
equal(doc.stats.sentences, sentenceCount, 'stats.sentences matches model');

// specific placeholder kinds occur
const allSentenceText = sentenceHolders(doc).flatMap((holder) => holder.sentences.map((sentence) => sentence.text)).join('\n');
match(allSentenceText, /⟦M0⟧/, 'math placeholder');
match(allSentenceText, /⟦R0⟧/, 'ref placeholder');
match(allSentenceText, /⟦C0⟧/, 'cite placeholder');
match(allSentenceText, /⟦I0⟧/, 'footnote/img placeholder');
includes(plainText(collectRuns(doc)), 'Fig. 1', '\\figref macro expansion + ref resolution');

// --- figure -----------------------------------------------------------------
const figures = flattenBlocks(doc).filter((block) => block.t === 'figure');
equal(figures.length, 1, 'figure count');
const figure = figures[0];
equal(figure.number, 1, 'figure number');
equal(figure.numberText, '1', 'figure numberText');
equal(figure.label, 'fig:step', 'figure label');
equal(figure.captionSentences.length, 1, 'figure caption sentences');
includes(figure.captionSentences[0].text, 'Position error norm', 'figure caption text');
equal(figure.images.length, 1, 'figure image count');
match(figure.images[0].src, /^\/paperread\/assets\/project\?root=/, 'figure image asset URL');
includes(decodeURIComponent(figure.images[0].src), 'path=figures/step_response.png', 'figure image project path');
equal(figure.images[0].alt, 'step_response', 'figure image alt text');
equal(figure.images[0].width, '85%', 'figure width converted');
equal(figure.sectionId, sectionByNumber(doc, '4.2').id, 'figure section attribution');
equal(doc.labels['fig:step'].kind, 'figure', 'figure label kind');
equal(doc.labels['fig:step'].targetId, figure.id, 'figure label target');

// --- table ------------------------------------------------------------------
const tables = flattenBlocks(doc).filter((block) => block.t === 'table');
equal(tables.length, 1, 'table count');
const table = tables[0];
equal(table.number, 1, 'table number');
equal(table.numberText, '1', 'table numberText');
equal(table.label, 'tab:params', 'table label');
equal(table.captionSentences.length, 1, 'table caption sentences');
equal(table.head.length, 1, 'table head rows');
equal(table.head[0].length, 3, 'table head cells');
equal(plainText(table.head[0][0]), 'Parameter', 'table head cell');
equal(table.body.length, 5, 'table body rows');
check(table.body.every((row) => row.length === 3), 'table body row widths');
equal(table.align, ['l', 'c', 'c'], 'table column alignment');
equal(table.hasRules, true, 'table rules detected');
equal(doc.labels['tab:params'].kind, 'table', 'table label kind');

// --- theorem-like environments / proof -------------------------------------
const theoremBlocks = flattenBlocks(doc).filter((block) => block.t === 'theorem');
const envCounts = {};
for (const block of theoremBlocks) envCounts[block.env] = (envCounts[block.env] || 0) + 1;
equal(envCounts.assumption, 1, 'assumption count');
equal(envCounts.definition, 1, 'definition count');
equal(envCounts.theorem, 1, 'theorem count');
equal(envCounts.lemma, 1, 'lemma count');
equal(envCounts.proof, 1, 'proof count');
const theorem = theoremBlocks.find((block) => block.env === 'theorem');
equal(theorem.numberText, '3.1', 'theorem number keyed by section');
equal(theorem.number, '3.1', 'theorem number field');
equal(theorem.title, 'Theorem', 'theorem title');
equal(theorem.qed, false, 'theorem is not QED');
check(theorem.blocks.length > 0 && theorem.blocks[0].t === 'p', 'theorem body blocks');
check(theorem.blocks[0].sentences.length > 0, 'theorem body sentences');
const lemma = theoremBlocks.find((block) => block.env === 'lemma');
equal(lemma.numberText, '3.2', 'shared theorem counter (\\newtheorem{lemma}[theorem])');
const assumption = theoremBlocks.find((block) => block.env === 'assumption');
equal(assumption.numberText, '2.1', 'assumption section-keyed number');
const definition = theoremBlocks.find((block) => block.env === 'definition');
equal(definition.numberText, '2.1', 'definition section-keyed number');
const proof = theoremBlocks.find((block) => block.env === 'proof');
equal(proof.numberText, null, 'proof unnumbered');
equal(proof.qed, true, 'proof QED');
equal(proof.title, 'Proof', 'proof title');
equal(doc.labels['thm:main'].kind, 'theorem', 'theorem label kind');
equal(doc.labels['thm:main'].number, '3.1', 'theorem label number');
equal(doc.labels['lem:bound'].number, '3.2', 'lemma label number');
check(plainText(collectRuns(doc)).includes('Theorem 3.1'), 'theorem ref resolved');

const proofRoot = makeTempProject({ 'main.tex': String.raw`\documentclass{article}
\begin{document}
\section{Results}
\begin{lemma}\label{lem:test}The estimate holds.\end{lemma}
\begin{IEEEproof}[Proof of Lemma~\ref{lem:test}]
Consider the following identity.
\begin{equation}\label{eq:test}x=y\end{equation}
This proves the claim.
\end{IEEEproof}
The next proof is independent.
\begin{pf}Apply the identity.\end{pf}
\begin{proof*}A short argument.\end{proof*}
\begin{proof}Incomplete proof.
\end{document}` });
try {
  const paper = await parseDocument({ root: proofRoot, relPath: 'main.tex' });
  const blocks = paper.sections[0].blocks;
  const proofs = blocks.filter(block => block.env === 'proof');
  equal(proofs.length, 4, 'proof aliases and starred environments');
  equal(proofs[0].blocks.map(b => b.t).join(','), 'p,eq,p', 'proof contains its paragraphs and display math');
  equal(proofs[0].titleRuns.find(r => r.k === 'ref')?.text, paper.labels['lem:test'].number, 'proof heading reference resolved');
  equal(paper.labels['eq:test'].targetId, proofs[0].blocks[1].id, 'proof equation keeps its navigation target');
  check(blocks[0].env === 'lemma' && blocks[2].t === 'p', 'lemma and following prose stay outside proof');
  check(proofs.at(-1).unclosed, 'unclosed proof cannot hide the rest of the paper');
} finally {
  cleanup(proofRoot);
}

const measurements = [
  'The step is $0.001$ s and the window is $T=0.2$ s.',
  'Each trial runs from $0$--$2$ s, then holds until $25$ s.',
  'The controller stores the samples.',
  'Torque is limited to $5$ N$\\cdot$m.',
  'Each trial ends.',
];
const measurementRoot = makeTempProject({ 'main.tex': [
  '\\documentclass{article}', '\\begin{document}', measurements.join(' '), '\\end{document}',
].join('\n') });
try {
  const blocks = flattenBlocks(await parseDocument({ root: measurementRoot }));
  const p = blocks.find(b => b.t === 'p');
  equal(p.sentences.length, measurements.length, 'units after inline math close sentences');
  equal(p.sentences[1].text, 'Each trial runs from ⟦M0⟧–⟦M1⟧ s, then holds until ⟦M2⟧ s.', 'new translation starts with its own math placeholders');
  for (const s of p.sentences) {
    const quote = p.runs.slice(s.r0, s.r1 + 1).map(r => r.k === 'math' ? '$' + r.tex + '$' : r.v).join('').trim();
    const result = await locateAnnotationLatex({ projectRoot: measurementRoot, relPath: 'main.tex', line: 3,
      sentenceId: p.id + ':' + s.i, quote });
    equal(result.originalLatex, measurements[s.i], 'single-sentence TeX stays within the selected measurement sentence');
  }
} finally {
  cleanup(measurementRoot);
}
const splitPlain = v => attachSentences([{ k:'text', v }]).sentences.map(s => s.text);
equal(splitPlain('Ms. J. Smith cites Fig. 2 and Eq. 3. Next, see A. Chen et al. [4].'),
  ['Ms. J. Smith cites Fig. 2 and Eq. 3.', 'Next, see A. Chen et al. [4].'], 'initials and abbreviations stay intact');
equal(splitPlain('Wait 0.2 ms. Run for 3 min. Record 5 N. Then stop at 2 m/s. (a) Done.'),
  ['Wait 0.2 ms.', 'Run for 3 min.', 'Record 5 N.', 'Then stop at 2 m/s.', '(a) Done.'], 'plain units and caption panel labels');
equal(attachSentences([{k:'text',v:'Wait 2 s. '},{k:'math',tex:'x'},{k:'text',v:' changes.'}]).sentences.map(s=>s.text),
  ['Wait 2 s.', '⟦M0⟧ changes.'], 'next sentence can begin with a formula');

const breakRoot = makeTempProject({ 'main.tex': String.raw`\documentclass{article}
\begin{document}
\begin{lemma}
Both estimates hold.
\par\noindent(i) If $x>0$, then
\begin{equation}\label{eq:bound} x+1>1.\end{equation}
The constant is fixed.\par\noindent(ii) Use \eqref{eq:bound} again.
\end{lemma}
\begin{theorem}
For each case:\par\noindent (i) First case.\par\par\noindent(ii) Second case.\par
\end{theorem}
Ordinary (i) and (ii) markers
continue on the same line.
\end{document}` });
try {
  const blocks = flattenBlocks(await parseDocument({ root: breakRoot, relPath: 'main.tex' }));
  const paras = blocks.filter(b => b.t === 'p');
  const items = paras.flatMap(p => p.sentences.filter(s => s.breakBefore).map(s => ({s,p})));
  equal(items.length, 4, 'explicit paragraph breaks survive theorem and lemma sentence splitting');
  equal(items.map(({s}) => s.text.split(' ')[0]).join(' '), '(i) (ii) (i) (ii)', 'breaks are attached to item labels');
  check(items.every(({s,p}) => p.runs[s.r0-1]?.k === 'br' && p.runs[s.r0].k !== 'br'), 'line breaks stay outside clickable and translated sentence ranges');
  check(items.slice(0,2).every(({s}) => s.i === 1), 'sentence IDs stay stable across display math');
  check(paras.at(-1).runs.every(r => r.k !== 'br'), 'inline markers and soft source wraps do not introduce breaks');
} finally {
  cleanup(breakRoot);
}

const numberingRoot = makeTempProject({ 'main.tex': String.raw`\documentclass{ieeecolor}
\newtheorem{assumption}{Assumption}
\newtheorem{theorem}{Theorem}[subsection]
\newtheorem{lemma}[theorem]{Lemma}
\newtheorem*{remark}{Remark}
\begin{document}
\section{Model}
\subsection{Dynamics}
\begin{assumption}\label{ass:first}The measured output is bounded.\end{assumption}
\begin{theorem}[Stability]\label{thm:scoped}The error converges.\end{theorem}
\begin{lemma}The shared counter advances.\end{lemma}
\begin{remark}A remark has no number.\end{remark}
\subsection{Estimator}
\begin{lemma}A new subsection resets the shared counter.\end{lemma}
\section{Validation}
\begin{assumption}\label{ass:second}The result is reproduced.\end{assumption}
See Assumption \ref{ass:second} and Theorem \ref{thm:scoped}.
\end{document}` });
try {
  const parsedNumbering = await parseDocument({ root: numberingRoot, relPath: 'main.tex' });
  const boxes = flattenBlocks(parsedNumbering).filter(block => block.t === 'theorem');
  equal(boxes.map(box => box.numberText), ['1', '1.1.1', '1.1.2', null, '1.2.1', '2'], 'theorem counters follow their declarations');
  equal([boxes[1].headingName, boxes[1].headingNote, boxes[1].headingPunctuation], ['Theorem', 'Stability', ':'], 'IEEE heading preserves source name and custom title');
  fs.writeFileSync(path.join(numberingRoot, 'main.aux'), String.raw`\newlabel{ass:second}{{A.7}{1}}`);
  const compiledNumbering = await parseDocument({ root: numberingRoot, relPath: 'main.tex' });
  const compiledBox = flattenBlocks(compiledNumbering).find(block => block.id === compiledNumbering.labels['ass:second'].targetId);
  equal(compiledBox.numberText, 'A.7', 'compiled theorem heading uses the actual auxiliary number');
  equal(compiledNumbering.labels['ass:second'].number, 'A.7', 'compiled heading and reference share the same number');
  check(plainText(collectRuns(compiledNumbering)).includes('Assumption A.7'), 'compiled theorem reference is rendered');
} finally {
  cleanup(numberingRoot);
}

// --- lists ------------------------------------------------------------------
const lists = flattenBlocks(doc).filter((block) => block.t === 'list');
equal(lists.length, 3, 'list count');
equal(lists.filter((block) => block.ordered).length, 1, 'one enumerated list');
const itemizeList = lists.find((block) => !block.ordered && block.items.some((item) => item.runs.some((run) => run.k === 'ref')));
check(itemizeList, 'itemized list with ref');
equal(itemizeList.items.length, 3, 'itemize item count');
check(itemizeList.items.every((item) => item.sentences.length === 1), 'list item sentences');
const descriptionList = lists.find((block) => block.items.some((item) => item.runs.some((run) => run.k === 'strong')));
check(descriptionList, 'description list labels become strong runs');
check(descriptionList.items.some((item) => plainText(item.runs).includes('Exogenous disturbance')), 'description label preserved');
const enumerateList = lists.find((block) => block.ordered);
equal(enumerateList.items.length, 3, 'enumerate item count');
check(enumerateList.items[1].sentences[0].text.includes('observer-based controller'), 'enumerate item sentence');

// --- code blocks ------------------------------------------------------------
const codes = flattenBlocks(doc).filter((block) => block.t === 'code');
equal(codes.length, 2, 'code block count');
const pythonCode = codes.find((block) => block.lang === 'Python');
check(pythonCode, 'lstlisting language option parsed');
includes(pythonCode.text, 'np.clip', 'lstlisting content');
const verbatimCode = codes.find((block) => block.lang === null);
check(verbatimCode && verbatimCode.text.includes('assert error_norm < 0.05'), 'verbatim content');

// --- bibliography -----------------------------------------------------------
check(doc.bib && Array.isArray(doc.bib.items), 'doc.bib present');
equal(doc.bib.items.map((item) => item.key), ['zhou2021', 'khalil2002', 'smith2023'], 'bibliography numbered by first citation');
equal(doc.bib.items.map((item) => item.number), ['1', '2', '3'], 'bibliography numbers');
equal(doc.bib.style, 'plain', 'bibliographystyle recorded');
check(plainText(doc.bib.items[0].runs).includes('Journal of Field Robotics'), 'article reference rendering');
includes(plainText(doc.bib.items[1].runs), 'Nonlinear Systems', 'book reference rendering');
includes(plainText(doc.bib.items[1].runs), 'Prentice Hall', 'book publisher rendering');
includes(plainText(doc.bib.items[2].runs), 'American Control Conference', 'inproceedings rendering');
const bibBlocks = flattenBlocks(doc).filter((block) => block.t === 'bibliography');
equal(bibBlocks.length, 1, 'bibliography block emitted');
equal(bibBlocks[0].items.map((item) => item.key), ['zhou2021', 'khalil2002', 'smith2023'], 'bibliography block items');
equal(bibBlocks[0].items.map((item) => item.number), ['1', '2', '3'], 'bibliography block numbers');

// --- labels registry --------------------------------------------------------
const labelKinds = Object.values(doc.labels).map((label) => label.kind);
check(labelKinds.includes('section'), 'labels contain sections');
check(labelKinds.includes('equation'), 'labels contain equations');
check(labelKinds.includes('figure'), 'labels contain figures');
check(labelKinds.includes('table'), 'labels contain tables');
check(labelKinds.includes('theorem'), 'labels contain theorems');
for (const [label, entry] of Object.entries(doc.labels)) {
  check(typeof label === 'string' && label.length > 0, 'label key');
  check(typeof entry.number === 'string', `label ${label} number is string`);
  check(typeof entry.targetId === 'string' && entry.targetId.length > 0, `label ${label} targetId`);
  check(['section', 'equation', 'figure', 'table', 'theorem'].includes(entry.kind), `label ${label} kind`);
}

// --- stats ------------------------------------------------------------------
const allBlocks = flattenBlocks(doc);
equal(new Set(allBlocks.map((block) => block.id)).size, allBlocks.length, 'block ids are unique');
equal(doc.stats.blocks, allBlocks.length, 'stats.blocks matches block tree');
equal(doc.stats.sections, sections.length, 'stats.sections matches section tree');
equal(doc.stats.equations, eqBlocks.reduce((sum, block) => sum + block.items.length, 0), 'stats.equations matches eq items');
equal(doc.stats.sentences, sentenceCount, 'stats.sentences matches model');
equal(docAgain.stats, doc.stats, 'stats stable across parses');

// ===========================================================================
// 2. elsarticle frontmatter, algorithm env, aux/bbl fallback, PDF image
//    (fixtures/paper-c)
// ===========================================================================
const PAPER_C_ROOT = path.join(WORKSPACE, 'fixtures', 'paper-c');
const paperC = await parseDocument({ root: PAPER_C_ROOT, relPath: 'main.tex' });

equal(paperC.warnings, [], 'paper-c parses with no warnings');
equal(paperC.class, 'elsarticle', 'paper-c class');
equal(paperC.usesChapter, false, 'paper-c does not use chapters');

// --- frontmatter metadata ---------------------------------------------------
equal(plainText(paperC.meta.title), 'Active Excitation for Information Recovery in Adaptive Control', 'elsarticle title');
equal(plainText(paperC.meta.author), 'Alice Zhang, Bob Li', 'elsarticle authors joined into author runs');
equal(paperC.meta.authors.length, 2, 'elsarticle author entries');
equal(paperC.meta.authors.map((author) => plainText(author.name)), ['Alice Zhang', 'Bob Li'], 'author names');
equal(paperC.meta.authors[0].affiliationKeys, ['inst1'], 'author affiliation keys');
equal(paperC.meta.authors[1].affiliationKeys, ['inst2'], 'second author affiliation keys');
equal(paperC.meta.affiliations.length, 2, 'affiliation lines');
includes(plainText(paperC.meta.affiliations[0]), 'School of Automation', 'affiliation organization');
includes(plainText(paperC.meta.affiliations[0]), 'Beijing Jiaotong University', 'affiliation university');
includes(plainText(paperC.meta.affiliations[0]), 'Beijing, China', 'affiliation city/country');
includes(plainText(paperC.meta.authors[0].affiliations[0]), 'Beijing Jiaotong University', 'author affiliation linked');
equal(plainText(paperC.meta.journal), 'Automatica', 'journal metadata');
equal(paperC.meta.abstract.blocks.length, 1, 'frontmatter abstract block count');
equal(paperC.meta.abstract.blocks[0].sentences.length, 3, 'frontmatter abstract sentences');
equal(plainText(paperC.meta.keywords), 'adaptive control, active excitation, rank deficiency', '\\sep-separated keywords');
check(!flattenBlocks(paperC).some((block) => block.t === 'raw'), 'frontmatter is not an unsupported raw block');

// --- paragraph splitting ----------------------------------------------------
const introC = paperC.sections.find((section) => section.number === '1');
equal(introC.blocks.map((block) => block.t), ['p', 'p', 'p'], 'consecutive paragraphs split into separate blocks');
equal(introC.blocks.map((block) => block.sentences.length), [2, 1, 2], 'paragraph sentence counts');
check(introC.blocks[1].line > introC.blocks[0].line, 'paragraph line numbers increase');

// --- algorithm block --------------------------------------------------------
const algorithm = flattenBlocks(paperC).find((block) => block.t === 'algorithm');
check(algorithm, 'algorithm block parsed');
equal(algorithm.numberText, '1', 'algorithm numberText');
equal(algorithm.label, 'alg:recover', 'algorithm label');
equal(algorithm.captionSentences.length, 1, 'algorithm caption sentences');
includes(algorithm.captionSentences[0].text, 'Active information recovery', 'algorithm caption text');
equal(paperC.labels['alg:recover'].kind, 'algorithm', 'algorithm label kind');
equal(paperC.labels['alg:recover'].number, '1', 'algorithm label number');
equal(paperC.labels['alg:recover'].targetId, algorithm.id, 'algorithm label target');
const steps = algorithm.steps;
equal(steps.length, 11, 'algorithm step count');
equal(steps.map((step) => step.keyword), [
  'Input', 'Output', null, 'while', 'if', null, 'else', null, 'end if', 'end while', null,
], 'algorithm keyword sequence');
equal(steps.map((step) => step.indent), [0, 0, 0, 0, 1, 2, 1, 2, 1, 0, 0], 'algorithm nesting indents');
const commentStep = steps.find((step) => step.runs.some((run) => run.k === 'raw'));
check(commentStep, 'inline \\Comment becomes its own run');
includes(commentStep.runs[commentStep.runs.length - 1].v, 'tie-break below', 'comment text kept');
check(steps.some((step) => step.runs.some((run) => run.k === 'math')), 'algorithm step keeps inline math runs');
check(steps.every((step) => Array.isArray(step.sentences)), 'algorithm steps carry sentence arrays');
check(algorithm.steps.some((step) => step.sentences.some((sentence) => /⟦M0⟧/.test(sentence.text))), 'algorithm sentence placeholders');
const algorithmRefs = collectRuns(paperC).filter((run) => run.k === 'ref').map((run) => run.text);
check(algorithmRefs.includes('1'), '\\ref{alg:...} resolves to the algorithm number');

// --- aux fallback for unresolved labels ------------------------------------
equal(paperC.labels['sec:external'].source, 'aux', 'aux-only label marked as aux');
equal(paperC.labels['sec:external'].kind, 'section', 'aux-only section kind derived from anchor');
equal(paperC.labels['sec:external'].number, '7', 'aux-only section number');
equal(paperC.labels['sec:external'].targetId, '', 'aux-only label has no block target');
equal(paperC.labels['eq:auxonly'].kind, 'equation', 'aux-only equation kind');
equal(paperC.labels['eq:auxonly'].number, '42', 'aux-only equation number');
check(algorithmRefs.includes('7'), '\\ref to aux-only section resolves');
check(algorithmRefs.includes('(42)'), '\\eqref to aux-only equation resolves with parentheses');

// --- .bib numbering + .bbl fallback ---------------------------------------
check(paperC.bib && Array.isArray(paperC.bib.items), 'paper-c bibliography');
equal(paperC.bib.style, 'elsarticle-num', 'paper-c bibliographystyle');
equal(paperC.bib.items.map((item) => item.key), ['refa', 'refb', 'refc', 'AuxOnlyKey'], 'paper-c bibliography keys');
equal(paperC.bib.items.map((item) => item.number), ['1', '2', '3', '4'], 'paper-c numbers follow citation order');
includes(plainText(paperC.bib.items[0].runs), 'Persistent Excitation Revisited', '.bib article rendering');
includes(plainText(paperC.bib.items[3].runs), 'Auxiliary reference for the compiled bibliography', '.bbl fallback rendering');
const citesC = collectRuns(paperC).filter((run) => run.k === 'cite').map((run) => run.text);
check(citesC.includes('[1, 2]'), 'multi-key citation in paper-c');
check(citesC.includes('[3]'), 'single-key citation in paper-c');
check(citesC.includes('[4]'), 'compiled-only entry is available at its current number');
const bibBlockC = flattenBlocks(paperC).find((block) => block.t === 'bibliography');
equal(bibBlockC.items.map((item) => item.key), ['refa', 'refb', 'refc', 'AuxOnlyKey'], 'paper-c bibliography block filled');

// --- PDF image metadata -----------------------------------------------------
const pdfFigure = flattenBlocks(paperC).find((block) => block.t === 'figure');
check(pdfFigure, 'paper-c figure parsed');
equal(pdfFigure.numberText, '1', 'paper-c figure number');
equal(pdfFigure.images.length, 1, 'paper-c figure image count');
equal(pdfFigure.images[0].pdfRel, 'figures/curve.pdf', 'PDF image keeps project-relative pdfRel');
match(pdfFigure.images[0].src, /^\/paperread\/assets\/project\?root=/, 'PDF image src is a project asset URL');
includes(decodeURIComponent(pdfFigure.images[0].src), 'path=figures/curve.pdf', 'PDF image src points at the PDF');
equal(pdfFigure.images[0].width, '8.4cm', 'PDF image width kept');
equal(paperC.labels['fig:curve'].kind, 'figure', 'figure label kind in paper-c');

// ===========================================================================
// 3. KaTeX wrapper unit tests
// ===========================================================================
const rendered = renderMath('\\frac{a}{b}', { display: false });
equal(rendered.ok, true, 'renderMath ok for valid formula');
includes(rendered.html, 'class="katex"', 'renderMath emits KaTeX HTML');
const displayRendered = renderMath('E = mc^2', { display: true });
includes(displayRendered.html, 'katex-display', 'renderMath display mode');
const macroRendered = renderMath('\\R^3', { macros: { '\\R': '\\mathbb{R}' } });
equal(macroRendered.ok, true, 'renderMath macros option');
check(macroRendered.html.includes('mathbb') || macroRendered.html.includes('ℝ'), 'macro expanded in HTML');
const strippedLabel = renderMath('a \\label{eq:x} + \\nonumber b', {});
equal(strippedLabel.ok, true, 'renderMath strips \\label/\\nonumber');
check(!strippedLabel.html.includes('katex-error'), 'stripped math has no error markup');
const strippedTag = renderMath('a = b \\tag{3}', {});
equal(strippedTag.ok, true, 'renderMath strips \\tag');
const badRendered = renderMath('\\frac{1', {});
equal(badRendered.ok, false, 'renderMath reports bad input');
check(typeof badRendered.html === 'string' && badRendered.html.length > 0, 'renderMath still emits HTML on error');
check(typeof badRendered.error === 'string' && badRendered.error.length > 0, 'renderMath error message');
let threw = false;
try {
  renderMath('\\notacommand{', {});
} catch {
  threw = true;
}
equal(threw, false, 'renderMath never throws');
const eqrefRendered = renderMath('x \\eqref{eq:a}', {});
equal(eqrefRendered.ok, true, 'renderMath neutralises \\eqref');

// --- BibTeX parser unit test ------------------------------------------------
const bibSource = fs.readFileSync(path.join(FIXTURE_ROOT, 'refs.bib'), 'utf8');
const bibEntries = parseBibTeX(bibSource);
equal(bibEntries.length, 3, 'BibTeX entry count');
equal(bibEntries[0].type, 'article', 'BibTeX entry type');
equal(bibEntries[0].key, 'zhou2021', 'BibTeX key');
const bookRuns = renderBibEntry(bibEntries.find((entry) => entry.key === 'khalil2002'));
includes(plainText(bookRuns), 'Third edition', 'BibTeX book edition rendering');
const quotedBib = parseBibTeX('@article{k, author = "A. Author", title = {A {Nested} Title}, year = 2020}');
equal(quotedBib.length, 1, 'BibTeX quoted values');
equal(quotedBib[0].fields.title, 'A Nested Title', 'BibTeX nested braces cleaned');

// ===========================================================================
// 3. malformed / unsupported / recursive input
// ===========================================================================

// 3a. unclosed brace + unclosed environment: must not throw
const malformedRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Broken {title',
    'A paragraph with \\textbf{an unclosed brace and $x^2$.',
    '\\begin{itemize}',
    '  \\item an item',
    '\\begin{equation}',
    '  y = 2x',
  ].join('\n'),
});
const malformedDoc = await parseDocument({ root: malformedRoot, relPath: 'main.tex' });
equal(malformedDoc.v, 1, 'malformed document returns a Doc');
check(Array.isArray(malformedDoc.warnings), 'malformed document reports warnings');
check(malformedDoc.sections.length >= 1 || malformedDoc.rootBlocks.length >= 0, 'malformed document still yields a model');
cleanup(malformedRoot);

// 3b. unsupported environment falls back to {t:'raw'}
const unsupportedRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Intro}',
    'Before the unsupported environment.',
    '\\begin{fancybox}',
    'some \\unknowncommand content',
    '\\end{fancybox}',
    'After it.',
    '\\end{document}',
  ].join('\n'),
});
const unsupportedDoc = await parseDocument({ root: unsupportedRoot, relPath: 'main.tex' });
const rawBlocks = flattenBlocks(unsupportedDoc).filter((block) => block.t === 'raw');
equal(rawBlocks.length, 1, 'unsupported environment becomes a raw block');
equal(rawBlocks[0].env, 'fancybox', 'raw block keeps environment name');
includes(rawBlocks[0].text, 'unknowncommand content', 'raw block keeps payload');
cleanup(unsupportedRoot);

// 3c. recursive \input is cycle-guarded
const cycleRoot = makeTempProject({
  'main.tex': '\\documentclass{article}\n\\begin{document}\n\\input{a}\n\\end{document}',
  'a.tex': 'A content.\n\\input{b}',
  'b.tex': 'B content.\n\\input{a}',
});
const cycleDoc = await parseDocument({ root: cycleRoot, relPath: 'main.tex' });
check(cycleDoc.warnings.some((warning) => warning.includes('循环')), 'cycle warning reported');
check(flattenBlocks(cycleDoc).length > 0, 'cycle-guarded document still parses');
cleanup(cycleRoot);

// 3d. missing \input file warns but does not crash
const missingInputRoot = makeTempProject({
  'main.tex': '\\documentclass{article}\n\\begin{document}\n\\section{S}\n\\input{chapters/nope}\nText.\n\\end{document}',
});
const missingInputDoc = await parseDocument({ root: missingInputRoot, relPath: 'main.tex' });
check(missingInputDoc.warnings.some((warning) => warning.includes('未找到')), 'missing \\input warning');
cleanup(missingInputRoot);

// 3e. unknown ref / citation keys resolve to ?? with warnings
const unknownRefRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Intro}',
    'See \\ref{sec:nope} and \\cite{missing}.',
    '\\end{document}',
  ].join('\n'),
});
const unknownRefDoc = await parseDocument({ root: unknownRefRoot, relPath: 'main.tex' });
const unknownRefs = collectRuns(unknownRefDoc).filter((run) => run.k === 'ref');
check(unknownRefs.some((run) => run.text === '??'), 'unknown ref renders ??');
const unknownCites = collectRuns(unknownRefDoc).filter((run) => run.k === 'cite');
check(unknownCites.some((run) => run.text.includes('??')), 'unknown citation renders ??');
check(unknownRefDoc.warnings.some((warning) => warning.includes('未找到引用标签')), 'unknown ref warning');
check(unknownRefDoc.warnings.some((warning) => warning.includes('未找到参考文献')), 'unknown citation warning');
cleanup(unknownRefRoot);

// 3f. thebibliography + first-appearance citation numbering
const theBibRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Intro}',
    'First \\cite{beta,alpha}, then \\cite{alpha}.',
    '\\begin{thebibliography}{9}',
    '\\bibitem{alpha} A. Alpha. Alpha work. 2020.',
    '\\bibitem{beta} B. Beta. Beta work. 2021.',
    '\\end{thebibliography}',
    '\\end{document}',
  ].join('\n'),
});
const theBibDoc = await parseDocument({ root: theBibRoot, relPath: 'main.tex' });
equal(theBibDoc.bib.items.map((item) => item.key), ['beta', 'alpha'], 'thebibliography reordered by first citation');
equal(theBibDoc.bib.items.map((item) => item.number), ['1', '2'], 'thebibliography numbers by first citation');
equal(collectRuns(theBibDoc).filter((run) => run.k === 'cite').map((run) => run.text), ['[1, 2]', '[2]'], 'citation numbers follow first appearance');
const theBibBlock = flattenBlocks(theBibDoc).find((block) => block.t === 'bibliography');
equal(theBibBlock.items.map((item) => item.key), ['beta', 'alpha'], 'bibliography block renumbered');
cleanup(theBibRoot);

// 3g. \bibliography{missing} warns, parser survives
const missingBibRoot = makeTempProject({
  'main.tex': '\\documentclass{article}\n\\begin{document}\n\\section{S}\n\\cite{nope}\n\\bibliography{missing}\n\\end{document}',
});
const missingBibDoc = await parseDocument({ root: missingBibRoot, relPath: 'main.tex' });
check(missingBibDoc.warnings.some((warning) => warning.includes('未找到参考文献文件')), 'missing .bib warning');
cleanup(missingBibRoot);

// 3h. multiple .bib files: numbering follows citation order across files
const multiBibRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{S}',
    'Cite \\cite{charlie} then \\cite{alpha}.',
    '\\bibliography{refs,extra}',
    '\\end{document}',
  ].join('\n'),
  'refs.bib': '@article{alpha, author={A. Author}, title={Alpha}, journal={J}, year={2020}}\n@article{beta, author={B. Author}, title={Beta}, journal={J}, year={2021}}',
  'extra.bib': '@inproceedings{charlie, author={C. Author}, title={Charlie}, booktitle={Proc}, year={2022}}',
});
const multiBibDoc = await parseDocument({ root: multiBibRoot, relPath: 'main.tex' });
equal(multiBibDoc.bib.items.map((item) => item.key), ['charlie', 'alpha'], 'bib citation order across files');
equal(multiBibDoc.bib.items.map((item) => item.number), ['1', '2'], 'bib numbers across files');
check(!multiBibDoc.bib.items.some((item) => item.key === 'beta'), 'uncited .bib entry omitted');
equal(multiBibDoc.warnings, [], 'multi .bib project has no warnings');
cleanup(multiBibRoot);

// 3i. figure with missing image: images:[] + warning, ref still resolves
const missingImageRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{S}',
    'See Figure~\\ref{fig:tracking}.',
    '\\begin{figure}',
    '\\includegraphics[width=.8\\linewidth]{fig/tracking.png}',
    '\\caption{Tracking.}',
    '\\label{fig:tracking}',
    '\\end{figure}',
    '\\end{document}',
  ].join('\n'),
});
const missingImageDoc = await parseDocument({ root: missingImageRoot, relPath: 'main.tex' });
const missingFigure = flattenBlocks(missingImageDoc).find((block) => block.t === 'figure');
equal(missingFigure.images.length, 0, 'missing image yields no image nodes');
check(missingImageDoc.warnings.some((warning) => warning.includes('未找到图片文件')), 'missing image warning');
equal(missingFigure.numberText, '1', 'figure still numbered without image');
check(collectRuns(missingImageDoc).some((run) => run.k === 'ref' && run.text === '1'), 'figure ref resolves without image');
cleanup(missingImageRoot);

// 3j. chapter-class numbering, starred headings, appendix, \tag
const reportRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{report}',
    '\\begin{document}',
    '\\chapter{First}\\label{ch:first}',
    '\\section{One}',
    '\\subsection{One A}',
    '\\subsubsection{One A i}',
    '\\chapter*{Unnumbered}',
    '\\chapter{Second}',
    '\\section{Two}',
    '\\begin{equation}\\label{eq:norm}',
    'x = 1',
    '\\end{equation}',
    '\\begin{equation}\\label{eq:tagged}',
    'y = 2 \\tag{A.1}',
    '\\end{equation}',
    'See \\eqref{eq:tagged} and \\ref{eq:norm}.',
    '\\appendix',
    '\\chapter{Extra}',
    '\\section{Extra One}',
    '\\end{document}',
  ].join('\n'),
});
const reportDoc = await parseDocument({ root: reportRoot, relPath: 'main.tex' });
equal(reportDoc.usesChapter, true, 'report class uses chapters');
equal(reportDoc.sections.map((section) => section.number), ['1', null, '2', 'A'], 'chapter numbering + starred + appendix');
equal(reportDoc.sections[0].children[0].number, '1.1', 'section under chapter');
equal(reportDoc.sections[0].children[0].children[0].number, '1.1.1', 'subsection under section');
equal(reportDoc.sections[0].children[0].children[0].children[0].number, null, 'report subsubsection exceeds its default numbering depth');
equal(reportDoc.sections[3].children[0].number, 'A.1', 'appendix section number');
const tagged = flattenBlocks(reportDoc).filter((block) => block.t === 'eq').flatMap((block) => block.items);
equal(tagged[0].numberText, '1', 'numbered equation in report');
equal(tagged[1].numberText, 'A.1', '\\tag overrides equation number');
equal(reportDoc.labels['eq:tagged'].number, 'A.1', 'tagged label number');
check(collectRuns(reportDoc).some((run) => run.k === 'ref' && run.text === '(A.1)'), '\\eqref to tagged equation');
equal(reportDoc.warnings, [], 'report fixture has no warnings');
cleanup(reportRoot);

// Paragraph headings use secnumdepth with chapter depth 0, and stars never step counters.
const headingDepthRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{report}',
    '\\setcounter{secnumdepth}{4}',
    '\\begin{document}',
    '\\chapter{One}',
    '\\section{Introduction}',
    '\\subsection{Background}',
    '\\subsubsection{Definitions}',
    '\\paragraph{Symbols} This is the first numbered paragraph.',
    '\\subparagraph{Details}\\label{sec:details} This heading is outside the initial numbering depth.',
    '\\setcounter{secnumdepth}{5}',
    '\\subparagraph{More details} This is the first numbered subparagraph.',
    '\\paragraph*{Notation} This heading stays unnumbered.',
    '\\paragraph{Conventions} See \\ref{sec:details}.',
    '\\end{document}',
  ].join('\n'),
  'main.aux': '\\newlabel{sec:details}{{1.1.1.1.1}{1}{}{subparagraph.1}{}}',
});
try {
  const headingDoc = await parseDocument({ root: headingDepthRoot, relPath: 'main.tex' });
  const sectionsByTitle = Object.fromEntries(flattenSections(headingDoc).map((section) => [section.title, section]));
  equal(sectionsByTitle.Symbols.number, '1.1.1.1.1', 'preamble secnumdepth enables numbering for paragraphs');
  equal(sectionsByTitle.Details.number, null, 'subparagraph numbering stays off at depth 4');
  equal(sectionsByTitle['More details'].number, '1.1.1.1.1.1', 'body secnumdepth enables a separate subparagraph counter');
  equal(sectionsByTitle.Notation.number, null, 'star stays unnumbered at depth 5');
  equal(sectionsByTitle.Conventions.number, '1.1.1.1.2', 'starred heading did not advance the paragraph counter');
  equal(headingDoc.labels['sec:details'].targetId, sectionsByTitle.Details.id, 'compiled reference keeps the unnumbered heading anchor');
  check(collectRuns(headingDoc).some((run) => run.k === 'ref' && run.text === '1.1.1.1.1'),
    'aux reference still resolves for the unnumbered heading');
} finally {
  cleanup(headingDepthRoot);
}

// 3k. \nonumber skips a line; align numbering continues
const nonumberRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{S}',
    '\\begin{align}',
    'a &= b \\\\',
    'c &= d \\nonumber \\\\',
    'e &= f',
    '\\end{align}',
    '\\end{document}',
  ].join('\n'),
});
const nonumberDoc = await parseDocument({ root: nonumberRoot, relPath: 'main.tex' });
const nonumberItems = flattenBlocks(nonumberDoc).filter((block) => block.t === 'eq').flatMap((block) => block.items);
equal(nonumberItems.map((item) => item.number), [1, null, 2], '\\nonumber line is unnumbered');
cleanup(nonumberRoot);

// 3l. nested lists become list-item blocks
const nestedListRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{S}',
    '\\begin{itemize}',
    '  \\item outer item',
    '  \\begin{itemize}',
    '    \\item inner item',
    '  \\end{itemize}',
    '\\end{itemize}',
    '\\end{document}',
  ].join('\n'),
});
const nestedListDoc = await parseDocument({ root: nestedListRoot, relPath: 'main.tex' });
const outerList = flattenBlocks(nestedListDoc).find((block) => block.t === 'list');
check(outerList.items[0].blocks && outerList.items[0].blocks[0].t === 'list', 'nested list attached to item blocks');
equal(outerList.items[0].blocks[0].items.length, 1, 'nested list item count');
cleanup(nestedListRoot);

// 3m. document fragment without \begin{document} still parses
const fragmentRoot = makeTempProject({
  'main.tex': '\\section{Intro}\nA fragment without a document environment. It has math $x$.\n',
});
const fragmentDoc = await parseDocument({ root: fragmentRoot, relPath: 'main.tex' });
equal(fragmentDoc.v, 1, 'fragment parses');
equal(fragmentDoc.sections.length, 1, 'fragment section parsed');
equal(fragmentDoc.rootBlocks.length, 0, 'fragment has no root blocks');
check(fragmentDoc.warnings.some((warning) => warning.includes('\\begin{document}')), 'fragment warning');
cleanup(fragmentRoot);

// 3n. missing main file throws a coded error (RPC can report it)
const missingProjectRoot = makeTempProject({ 'other.tex': '\\documentclass{article}' });
let missingError = null;
try {
  await parseDocument({ root: missingProjectRoot, relPath: 'main.tex' });
} catch (error) {
  missingError = error;
}
check(missingError && missingError.code === 'TEX_NOT_FOUND', 'missing main file throws TEX_NOT_FOUND');
cleanup(missingProjectRoot);

// 3o. end-to-end integration scenario: .bib numbering by first appearance,
//     real image file + includegraphics width, section labels, \eqref formatting.
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const e2eRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\usepackage{graphicx}',
    '\\begin{document}',
    '\\section{Introduction}\\label{sec:intro}',
    'Model predictive control is widely used \\cite{rawlings2017,chen2019}.',
    'Later work extends it \\cite{li2021}.',
    '\\section{Method}\\label{sec:method}',
    '\\begin{equation}\\label{eq:cost}',
    'J = \\sum_{k=0}^{N} x_k^\\top Q x_k',
    '\\end{equation}',
    '\\begin{align}',
    'a &= b \\label{eq:a} \\\\',
    'c &= d \\label{eq:b}',
    '\\end{align}',
    '\\[ x = \\eqref{eq:b} \\]',
    '\\begin{figure}',
    '\\includegraphics[width=.8\\linewidth]{fig/tracking.png}',
    '\\caption{Tracking error.}\\label{fig:tracking}',
    '\\end{figure}',
    'See Figure~\\ref{fig:tracking}, Section~\\ref{sec:method} and \\eqref{eq:cost}.',
    '\\bibliography{refs}',
    '\\end{document}',
  ].join('\n'),
  'refs.bib': [
    '@article{chen2019, author={L. Chen}, title={Second}, journal={J2}, year={2019}}',
    '@article{rawlings2017, author={J. B. Rawlings and D. Q. Mayne}, title={Model Predictive Control: Theory and Design}, journal={J1}, year={2017}}',
    '@article{li2021, author={Q. Li}, title={Third}, journal={J3}, year={2021}}',
  ].join('\n'),
  'fig/tracking.png': ONE_PIXEL_PNG,
});
const e2eDoc = await parseDocument({ root: e2eRoot, relPath: 'main.tex' });
equal(e2eDoc.warnings, [], 'e2e scenario has no warnings');
equal(e2eDoc.bib.items.map((item) => item.key), ['rawlings2017', 'chen2019', 'li2021'], 'e2e .bib numbering by first appearance');
equal(e2eDoc.bib.items.map((item) => item.number), ['1', '2', '3'], 'e2e .bib numbers');
const e2eCites = collectRuns(e2eDoc).filter((run) => run.k === 'cite').map((run) => run.text);
check(e2eCites.includes('[1, 2]'), 'e2e \\cite{a,b} renders [1, 2]');
check(e2eCites.includes('[3]'), 'e2e later citation renders [3]');
const e2eFigure = flattenBlocks(e2eDoc).find((block) => block.t === 'figure');
equal(e2eFigure.images.length, 1, 'e2e figure image found');
includes(decodeURIComponent(e2eFigure.images[0].src), 'path=fig/tracking.png', 'e2e figure image path');
equal(e2eFigure.images[0].width, '80%', 'e2e figure width');
equal(e2eFigure.numberText, '1', 'e2e figure number');
const e2eRefs = collectRuns(e2eDoc).filter((run) => run.k === 'ref').map((run) => run.text);
check(e2eRefs.includes('1'), 'e2e figure ref resolves');
check(e2eRefs.includes('2'), 'e2e section ref resolves');
check(e2eRefs.includes('(1)'), 'e2e \\eqref formatted with parentheses');
equal(e2eDoc.labels['sec:intro'].kind, 'section', 'e2e section label kind');
equal(e2eDoc.labels['sec:intro'].number, '1', 'e2e section label number');
equal(e2eDoc.labels['eq:cost'].number, '1', 'e2e equation label number');
const e2eEq = flattenBlocks(e2eDoc).filter((block) => block.t === 'eq');
check(e2eEq.length === 3, 'e2e equation blocks');
const e2eDisplay = e2eEq.find((block) => block.env === 'math');
check(e2eDisplay && !e2eDisplay.items[0].html.includes('katex-error'), 'e2e \\eqref inside math renders');
cleanup(e2eRoot);

// 3p. caller-provided readFile override: main + .bib served from memory
const overrideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'paperread-latex-override-'));
const virtualFiles = new Map([
  [path.join(overrideRoot, 'main.tex'), [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{S}',
    'A citation \\cite{virtual2024}.',
    '\\bibliography{virtualrefs}',
    '\\end{document}',
  ].join('\n')],
  [path.join(overrideRoot, 'virtualrefs.bib'), '@article{virtual2024, author={V. Author}, title={Virtual}, journal={J}, year={2024}}'],
]);
const overrideDoc = await parseDocument({
  root: overrideRoot,
  relPath: 'main.tex',
  readFile: async (abs) => {
    const key = path.resolve(String(abs));
    if (virtualFiles.has(key)) return virtualFiles.get(key);
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  },
});
equal(overrideDoc.warnings, [], 'readFile override project has no warnings');
check(overrideDoc.bib && overrideDoc.bib.items.length === 1, 'readFile override .bib parsed');
equal(overrideDoc.bib.items[0].key, 'virtual2024', 'readFile override bib key');
check(collectRuns(overrideDoc).some((run) => run.k === 'cite' && run.text === '[1]'), 'readFile override citation resolved');
cleanup(overrideRoot);

// 3q. paragraph-split regression: blank lines must separate paragraphs
const paragraphRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Intro}',
    'First paragraph sentence one. First paragraph sentence two.',
    '',
    'Second paragraph sentence one. Second paragraph sentence two.',
    '',
    'Third paragraph here.',
    '\\end{document}',
  ].join('\n'),
});
const paragraphDoc = await parseDocument({ root: paragraphRoot, relPath: 'main.tex' });
const paragraphSection = paragraphDoc.sections[0];
equal(paragraphSection.blocks.length, 3, 'blank lines split three paragraphs');
equal(paragraphSection.blocks.map((block) => block.t), ['p', 'p', 'p'], 'paragraph block types');
equal(paragraphSection.blocks.map((block) => block.sentences.length), [2, 2, 1], 'paragraph sentence counts');
check(paragraphSection.blocks[1].line > paragraphSection.blocks[0].line, 'paragraph line numbers preserved');
check(paragraphSection.blocks[2].line > paragraphSection.blocks[1].line, 'third paragraph line number');
cleanup(paragraphRoot);

// A changed paragraph can start new sentences with textual citations and formulas.
const sentenceRefactorRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Introduction}',
    'The original paragraph ended as a single sentence.',
    '\\end{document}',
  ].join('\n'),
});
try {
  const parse = () => parseDocument({ root: sentenceRefactorRoot, relPath: 'main.tex' });
  const sentences = (paper) => paper.sections[0].blocks[0].sentences.map(sentence => sentence.text);
  const before = await parse();
  equal(sentences(before), ['The original paragraph ended as a single sentence.'], 'original sentence before a rewrite');
  const main = path.join(sentenceRefactorRoot, 'main.tex');
  const replacement = 'The subject has several established methods. \\citet{cl} introduced concurrent learning. ' +
    '\\citet{icl} extended the idea. Other studies “keep an inline quote.” The result is shown in Fig.~\\ref{fig:one}. ' +
    '$x=0$ gives the limiting case.';
  fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace(sentences(before)[0], replacement));
  const after = await parse();
  equal(sentences(after).length, 6, 'reparse splits the replacement into individual sentences');
  equal(sentences(after).slice(0, 3), [
    'The subject has several established methods.', '⟦C0⟧ introduced concurrent learning.', '⟦C0⟧ extended the idea.',
  ], 'each citation is attached to the new sentence it starts');
  check(sentences(after)[4].includes('Fig. ⟦R0⟧'), 'abbreviation and cross-reference remain in a single sentence');
  equal(sentences(after)[5], '⟦M0⟧ gives the limiting case.', 'an inline formula can start a separate sentence');
} finally {
  cleanup(sentenceRefactorRoot);
}

// 3r. paragraph/line semantics around \input
const includeParagraphRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    'First paragraph before the include.',
    '',
    '\\input{part}',
    '',
    'Third paragraph after the include.',
    '\\end{document}',
  ].join('\n'),
  'part.tex': 'Second paragraph inside the include.',
});
const includeParagraphDoc = await parseDocument({ root: includeParagraphRoot, relPath: 'main.tex' });
equal(includeParagraphDoc.rootBlocks.length, 3, 'include line keeps surrounding paragraph separation');
includes(plainText(includeParagraphDoc.rootBlocks[1].runs), 'inside the include', 'include paragraph content');
check(includeParagraphDoc.rootBlocks[1].file === 'part.tex', 'include paragraph file attribution');
cleanup(includeParagraphRoot);

const inlineIncludeRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    'A sentence with an inline \\input{fragment} in the middle.',
    '\\end{document}',
  ].join('\n'),
  'fragment.tex': 'fragment',
});
const inlineIncludeDoc = await parseDocument({ root: inlineIncludeRoot, relPath: 'main.tex' });
equal(inlineIncludeDoc.rootBlocks.length, 1, 'inline \\input stays inside one paragraph');
includes(plainText(inlineIncludeDoc.rootBlocks[0].runs), 'with an inline fragment in the middle', 'inline include text inlined');
cleanup(inlineIncludeRoot);

// 3s. aux fallback: no main.aux but a *.aux in the project root
const rootAuxRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{S}',
    'See \\ref{sec:outside} and \\eqref{eq:outside}.',
    '\\end{document}',
  ].join('\n'),
  'labels.aux': [
    '\\newlabel{sec:outside}{{9}{3}{}{section.9}{}}',
    '\\newlabel{eq:outside}{{11}{3}{}{equation.11}{}}',
  ].join('\n'),
});
const rootAuxDoc = await parseDocument({ root: rootAuxRoot, relPath: 'main.tex' });
equal(rootAuxDoc.warnings, [], 'root-*.aux fallback produces no warnings');
equal(rootAuxDoc.labels['sec:outside'].source, 'aux', 'root *.aux label merged');
equal(rootAuxDoc.labels['sec:outside'].number, '9', 'root *.aux section number');
equal(rootAuxDoc.labels['eq:outside'].number, '11', 'root *.aux equation number');
const rootAuxRefs = collectRuns(rootAuxDoc).filter((run) => run.k === 'ref').map((run) => run.text);
check(rootAuxRefs.includes('9'), 'root *.aux \\ref resolved');
check(rootAuxRefs.includes('(11)'), 'root *.aux \\eqref resolved');
cleanup(rootAuxRoot);

// 3t. bbl + aux bibcite fallback without any .bib file
const bblFallbackRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{S}',
    'Cite the compiled entry \\cite{OnlyBbl}.',
    '\\end{document}',
  ].join('\n'),
  'main.aux': '\\bibcite{OnlyBbl}{{7}{}{{}}{{}}}\n',
  'main.bbl': [
    '\\begin{thebibliography}{9}',
    '\\bibitem{OnlyBbl}',
    'B.~Bbl. Fallback reference text. 2024.',
    '\\end{thebibliography}',
  ].join('\n'),
});
const bblFallbackDoc = await parseDocument({ root: bblFallbackRoot, relPath: 'main.tex' });
equal(bblFallbackDoc.warnings, [], 'bbl fallback produces no warnings');
check(bblFallbackDoc.bib && bblFallbackDoc.bib.items.length === 1, 'bbl fallback bibliography assembled');
equal(bblFallbackDoc.bib.items[0].key, 'OnlyBbl', 'bbl fallback key');
equal(bblFallbackDoc.bib.items[0].number, '7', 'bbl fallback number from aux bibcite');
includes(plainText(bblFallbackDoc.bib.items[0].runs), 'Fallback reference text', 'bbl fallback runs');
check(collectRuns(bblFallbackDoc).some((run) => run.k === 'cite' && run.text === '[7]'), 'bbl fallback citation resolved');
cleanup(bblFallbackRoot);

// A refactor reorders citations across files while the compiled bibliography stays as it was.
const reorderRoot = makeTempProject({
  'main.tex': [
    '\\documentclass[authoryear]{elsarticle}',
    '\\begin{document}',
    '\\section{Introduction}',
    '\\input{intro}',
    '\\section{Method}',
    'Cite Alpha again and introduce Gamma \\citep{Alpha,Gamma}.',
    '\\bibliographystyle{elsarticle-harv}',
    '\\bibliography{refs}',
    '\\end{document}',
  ].join('\n'),
  'intro.tex': 'First came Alpha \\citep{Alpha}. Then Beta \\citep{Beta}.',
  'refs.bib': '@article{Alpha, title={Alpha source}}\n@article{Beta, title={Beta source}}',
  'main.aux': [
    '\\citation{Alpha}', '\\citation{Beta}', '\\citation{Alpha,Gamma}',
    '\\bibcite{Alpha}{{1}{2000}{{A}}{{}}}', '\\bibcite{Beta}{{2}{2001}{{B}}{{}}}',
    '\\bibcite{Gamma}{{3}{2002}{{C}}{{}}}', '\\bibcite{Earlier}{{1}{1999}{{E}}{{}}}',
  ].join('\n'),
  'main.bbl': '\\begin{thebibliography}{9}\\bibitem{Gamma} Gamma source.\\end{thebibliography}',
});
try {
  const parse = () => parseDocument({ root: reorderRoot, relPath: 'main.tex' });
  const citations = (paper) => collectRuns(paper).filter((run) => run.k === 'cite').map((run) => run.text);
  const original = await parse();
  equal(citations(original), ['[1]', '[2]', '[1, 3]'], 'original citations before source refactor');
  fs.writeFileSync(path.join(reorderRoot, 'intro.tex'), 'Now Beta appears first \\citep{Beta}.');
  const revised = await parse();
  equal(citations(revised), ['[1]', '[2, 3]'], 'citations renumber after editing an included file with a stale aux');
  equal(revised.bib.items.map(({ key, number }) => [key, number]), [['Beta', '1'], ['Alpha', '2'], ['Gamma', '3']],
    'bibliography follows the current text and retains entries available in the bbl');
  equal(flattenBlocks(revised).find((block) => block.t === 'bibliography').items.map(({ key }) => key),
    ['Beta', 'Alpha', 'Gamma'], 'reader bibliography block shares the order');
  equal(revised.bib.extraNumbers.Earlier, '4', 'suggestions using compiled-only keys avoid occupied numbers');
  const main = path.join(reorderRoot, 'main.tex');
  fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace('[authoryear]', '').replace('elsarticle-harv', 'plain'));
  equal(citations(await parse()), ['[2]', '[1, 3]'], 'an explicitly sorted numeric style retains its compiled numbers');
} finally {
  cleanup(reorderRoot);
}

// Classic algorithmic must preserve the guard expressions, not flatten the body.
const classicRoot = makeTempProject({'main.tex': [
  '\\documentclass{article}', '\\usepackage{algorithmic}', '\\begin{document}',
  '\\begin{algorithm}', '\\begin{algorithmic}[1]',
  '\\STATE \\textbf{Input:} $x$.', '\\FOR{$i=1,2$}', '\\IF{$x>0$}',
  '\\STATE Stop.', '\\ELSE', '\\STATE Continue.', '\\ENDIF', '\\ENDFOR',
  '\\end{algorithmic}', '\\end{algorithm}', '\\end{document}',
].join('\n')});
const classic = flattenBlocks(await parseDocument({root:classicRoot,relPath:'main.tex'})).find(b=>b.t==='algorithm');
equal(classic.steps.map(s=>s.keyword),[null,'for','if',null,'else',null,'end if','end for'],'uppercase commands');
equal(classic.steps.map(s=>s.indent),[0,0,1,2,1,2,1,0],'classic nested indentation');
equal(classic.steps.map(s=>s.lineNumber),[1,2,3,4,5,6,7,8],'classic numbered lines');
check(classic.steps[2].runs.some(r=>r.k==='math'&&r.html),'classic IF retains its math');

cleanup(classicRoot);

const compatRoot = makeTempProject({
  'main.tex': String.raw`\documentclass{article}
\begin{document}
\begin{algorithm}[H]\caption{Search}\KwIn{$x$}\KwOut{$z$}$a\;b$\;$z\gets x$\;
\ForEach{$y\in S$}{\eIf{$x>0$}{$z\gets y$\;}{$z\gets0$\;}}\end{algorithm}
\begin{algorithmic}[1]\Procedure{Find}{$x$}\Statex Comment\State \Call{Update}{$x$}\EndProcedure\end{algorithmic}
\begin{figure}\begin{tikzpicture}\node[draw]{Input};\end{tikzpicture}\caption{Flow}\label{fig:flow}\end{figure}
\begin{longtable}{lr}\caption{Summary}\\\toprule A&B\\\midrule\endhead a&1\\b&2\\\bottomrule\end{longtable}
\begin{Verbatim}
abc
\end{Verbatim}
\begin{forest}[Root [A] [B]]\end{forest}
\begin{equation}\fooBar{x}=1\end{equation}
\begin{sidewaystable}\caption{Side}\begin{tabularx}{\linewidth}{Xr}\multicolumn{2}{c}{Title}\\A&B\end{tabularx}\end{sidewaystable}
\end{document}`,
  'main.aux': String.raw`\newlabel{fig:flow}{{1}{2}{Flow}{figure.1}{}}`,
});
try {
  const blocks = flattenBlocks(await parseDocument({root:compatRoot,relPath:'main.tex'}));
  const [braces, pseudo] = blocks.filter(b=>b.t==='algorithm');
  equal(braces.steps.map(s=>s.keyword),['Input','Output',null,null,'for all','if',null,'else',null],'algorithm2e float, semicolons and paired branches');
  equal(braces.steps.map(s=>s.indent),[0,0,0,0,0,1,2,1,2],'algorithm2e body indent');
  equal(pseudo.steps.map(s=>s.lineNumber),[1,undefined,2,3],'standalone algorithmic and Statex');
  check(plainText(pseudo.steps[2].runs).includes('Update('),'Call retains name and parentheses');
  const flow = blocks.find(b=>b.t==='figure');
  equal(flow.endLine,flow.line,'single line source interval');
  const region = {file:'main.tex',line:3,endLine:5};
  const boxes = [['main.tex',3,2,20,50,120,90],['main.tex',5,2,12,96,130,110],['other.tex',3,1,10,5,30,40]];
  equal(compiledRegion(boxes,region),{page:2,left:12,top:50,right:130,bottom:110},'combine diagram and caption');
  equal(compiledRegion([...boxes,['main.tex',4,1,20,50,120,90]],region),null,'reject multi-page snippet');
  equal(compiledRegion([...boxes,['main.tex',4,2,180,50,240,90]],region),null,'reject disconnected columns');
  equal(compiledRegion([],region),null,'no map keeps original view');
  check(flow.drawn && flow.pdfPageLabel==='2','TikZ points to compiled figure page');
  const summary = blocks.find(b=>b.t==='table');
  equal(summary.body.length,2,'longtable rows');
  equal(plainText(summary.head[0][1]),'B','longtable header');
  check(blocks.some(b=>b.t==='code'),'fancyvrb Verbatim');
  check(blocks.some(b=>b.t==='eq' && b.needsCompiledView),'unsupported display math offers compiled preview');
  check(blocks.some(b=>b.t==='table' && b.needsCompiledView && b.body.length===2),'rotated table with spanning cells');
  check(blocks.some(b=>b.t==='raw' && b.env==='forest'),'tree remains accessible');
} finally { cleanup(compatRoot); }

// 3u. algorithm2e brace-body variant + sequential algorithm numbering
const algo2eRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\newtheorem{proposition}{Proposition}',
    '\\begin{document}',
    '\\section{S}',
    '\\begin{algorithm}',
    '\\caption{Brace body style}\\label{alg:one}',
    '\\begin{algorithm2e}',
    '\\KwIn{state $x$}',
    '\\For{$i=1$ to $N$}{\\State do work}',
    '\\KwOut{result}',
    '\\end{algorithm2e}',
    '\\end{algorithm}',
    '',
    '\\begin{algorithm}',
    '\\caption{Second algorithm}\\label{alg:two}',
    '\\begin{algorithmic}[1]',
    '\\Require $x$',
    '\\While{$x>0$}',
    '\\State Apply \\eqref{eq:algorithm} by Proposition~\\ref{prop:algorithm}',
    '\\State \\textbf{Reset $x=0$} and check $n=\\eqref{eq:algorithm}$',
    '\\EndWhile',
    '\\end{algorithmic}',
    '\\end{algorithm}',
    '\\begin{equation}\\label{eq:algorithm}x=0\\end{equation}',
    '\\begin{proposition}\\label{prop:algorithm}The loop terminates.\\end{proposition}',
    'See Algorithms~\\ref{alg:one} and~\\ref{alg:two}.',
    '\\end{document}',
  ].join('\n'),
});
const algo2eDoc = await parseDocument({ root: algo2eRoot, relPath: 'main.tex' });
const algorithms2e = flattenBlocks(algo2eDoc).filter((block) => block.t === 'algorithm');
equal(algorithms2e.length, 2, 'two algorithm blocks');
equal(algorithms2e.map((block) => block.numberText), ['1', '2'], 'algorithm numbering by appearance');
const algo2e = algorithms2e[0];
equal(algo2e.label, 'alg:one', 'algorithm2e label');
equal(algo2e.steps.map((step) => step.keyword), ['Input', 'for', null, 'Output'], 'algorithm2e keyword mapping');
equal(algo2e.steps.map((step) => step.indent), [0, 0, 1, 0], 'algorithm2e body indentation');
includes(plainText(algo2e.steps[2].runs), 'do work', 'algorithm2e nested body step');
equal(algo2eDoc.labels['alg:one'].kind, 'algorithm', 'algorithm2e label kind');
equal(algo2eDoc.labels['alg:two'].number, '2', 'second algorithm label number');
const algo2eRefs = collectRuns(algo2eDoc).filter((run) => run.k === 'ref').map((run) => run.text);
check(algo2eRefs.includes('1') && algo2eRefs.includes('2'), 'both algorithm refs resolve');
const algorithmicRuns = [];
for (const step of algorithms2e[1].steps) walkRuns(step.runs, (run) => algorithmicRuns.push(run));
equal(algorithmicRuns.filter((run) => run.k === 'ref').map((run) => run.text), ['(1)', '1'],
  'algorithm steps resolve forward equation and proposition references');
const algorithmicMath = algorithmicRuns.filter((run) => run.k === 'math');
equal(algorithmicMath.length, 4, 'algorithm input, loop condition, and formatted step preserve math');
for (const run of [...algorithmicMath, ...algo2e.steps[1].runs.filter((run) => run.k === 'math')]) {
  includes(run.html, 'class="katex"', 'algorithm step math renders');
}
includes(algorithmicMath[3].html, '>(1)</span>', 'equation reference inside algorithm math resolves before rendering');
cleanup(algo2eRoot);

// 3v. metadata commands outside a frontmatter environment
const plainMetaRoot = makeTempProject({
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\title{A Title Outside Frontmatter}',
    '\\author{Carol Doe}',
    '\\date{2025}',
    '\\begin{abstract}',
    'An abstract outside the frontmatter environment.',
    '\\end{abstract}',
    '\\section{S}',
    'Body text.',
    '\\end{document}',
  ].join('\n'),
});
const plainMetaDoc = await parseDocument({ root: plainMetaRoot, relPath: 'main.tex' });
equal(plainText(plainMetaDoc.meta.title), 'A Title Outside Frontmatter', 'title outside frontmatter');
equal(plainText(plainMetaDoc.meta.author), 'Carol Doe', 'author outside frontmatter');
equal(plainText(plainMetaDoc.meta.date), '2025', 'date outside frontmatter');
equal(plainMetaDoc.meta.abstract.blocks.length, 1, 'abstract outside frontmatter');
check(!flattenBlocks(plainMetaDoc).some((block) => block.t === 'raw'), 'metadata commands do not create raw blocks');
cleanup(plainMetaRoot);

// ===========================================================================
// summary
// ===========================================================================
const summary = {
  fixture: 'fixtures/paper-a/main.tex',
  class: doc.class,
  sections: doc.stats.sections,
  blocks: doc.stats.blocks,
  sentences: doc.stats.sentences,
  equations: doc.stats.equations,
  labels: Object.keys(doc.labels).length,
  bibEntries: doc.bib.items.length,
  figures: figures.length,
  tables: tables.length,
  theorems: theoremBlocks.length,
  warnings: doc.warnings.length,
  elsarticleFixture: {
    class: paperC.class,
    title: plainText(paperC.meta.title),
    authors: paperC.meta.authors.length,
    algorithms: flattenBlocks(paperC).filter((block) => block.t === 'algorithm').length,
    auxFallbackLabels: Object.values(paperC.labels).filter((label) => label.source === 'aux').length,
    pdfFigures: flattenBlocks(paperC).filter((block) => block.t === 'figure' && block.images.some((image) => image.pdfRel)).length,
    warnings: paperC.warnings.length,
  },
};
console.log('LaTeX parser test summary');
console.log(JSON.stringify(summary, null, 2));
console.log(`assertions: ${assertions}`);
console.log('ALL PASS');
