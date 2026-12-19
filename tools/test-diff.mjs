/**
 * Standalone test of lib/host/diff.js.
 *   node paperread-plugin/tools/test-diff.mjs
 *
 * Part 1 exercises the pure `diffDocs(current, original)` engine with synthetic
 * Doc models per docs/CONTRACT.md section 3 (sentence/block/section/doc augmentation),
 * including moved paragraphs, renumbered/added/deleted sections, equations,
 * captions, lists, theorems, missing-sentence fallbacks and malformed docs.
 *
 * Part 2 exercises `buildDiff` against fixtures/paper-b/{old,new}.tex (file
 * source) and a throw-away git repository under fixtures/.tmp-git-diff-<pid>
 * (git source), then cleans the repository up.
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDiff, diffDocs } from '../lib/host/diff.js';

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE = path.resolve(TOOLS_DIR, '..');
const FIXTURES_DIR = path.join(WORKSPACE, 'fixtures');
// Non-repository fixtures must not inherit the enclosing PaperThink checkout.
process.env.GIT_CEILING_DIRECTORIES = [process.env.GIT_CEILING_DIRECTORIES, FIXTURES_DIR]
  .filter(Boolean).join(path.delimiter);
const PAPER_B_DIR = path.join(FIXTURES_DIR, 'paper-b');
const GIT_TMP_DIR = path.join(FIXTURES_DIR, `.tmp-git-diff-${process.pid}`);

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failed += 1;
    failures.push(name);
    console.log(`FAIL ${name}${detail === undefined ? '' : ` -- ${detail}`}`);
  }
}

function equal(name, actual, expected) {
  check(name, Object.is(actual, expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function sameJson(name, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  check(name, a === b, `expected ${b}, got ${a}`);
}

async function rejectsCode(name, promise, code) {
  try {
    await promise;
    check(name, false, 'expected a rejection, but it resolved');
  } catch (error) {
    check(name, error && error.code === code, `expected code ${code}, got ${error && error.code}: ${error && error.message}`);
  }
}

/* ---------------------------------------------------------- synthetic docs */

function sentence(text, index = 0) {
  return { i: index, text, r0: 0, r1: 0 };
}

function paragraph(id, texts, { line = 1, file = 'main.tex' } = {}) {
  const sentences = (Array.isArray(texts) ? texts : [texts]).map((text, index) => sentence(text, index));
  return {
    t: 'p',
    id,
    sectionId: '',
    file,
    line,
    runs: [{ k: 'text', v: sentences.map((item) => item.text).join(' ') }],
    sentences,
  };
}

function equation(id, tex, { line = 1 } = {}) {
  return {
    t: 'eq',
    id,
    sectionId: '',
    file: 'main.tex',
    line,
    env: 'equation',
    items: [{ html: '', tex, number: 1, numberText: '1', label: null }],
    single: true,
  };
}

function figure(id, captionTexts, { line = 1 } = {}) {
  const sentences = (Array.isArray(captionTexts) ? captionTexts : [captionTexts]).map((text, index) =>
    sentence(text, index),
  );
  return {
    t: 'figure',
    id,
    sectionId: '',
    file: 'main.tex',
    line,
    number: 1,
    numberText: '1',
    captionRuns: [{ k: 'text', v: sentences.map((item) => item.text).join(' ') }],
    captionSentences: sentences,
    label: null,
    images: [],
  };
}

function listBlock(id, itemTexts, { line = 1 } = {}) {
  return {
    t: 'list',
    id,
    sectionId: '',
    file: 'main.tex',
    line,
    ordered: false,
    items: itemTexts.map((text, index) => ({
      runs: [{ k: 'text', v: text }],
      sentences: [sentence(text, index)],
    })),
  };
}

function theoremBlock(id, childBlocks, { line = 1 } = {}) {
  return {
    t: 'theorem',
    id,
    sectionId: '',
    file: 'main.tex',
    line,
    env: 'theorem',
    number: '1',
    numberText: null,
    title: null,
    blocks: childBlocks,
    qed: false,
  };
}

function section(id, title, blocks, { number = '', level = 1, children = [] } = {}) {
  return {
    id,
    level,
    number,
    title,
    titleRuns: [{ k: 'text', v: title }],
    file: 'main.tex',
    line: 1,
    blocks,
    children,
  };
}

function doc({ sections = [], rootBlocks = [], relPath = 'main.tex' } = {}) {
  return {
    v: 1,
    projectRoot: 'F:/proj',
    relPath,
    absPath: `F:/proj/${relPath}`,
    hash: 'synthetic',
    class: 'article',
    usesChapter: false,
    meta: { title: [], author: [], date: [], maketitle: false, abstract: null, keywords: null },
    rootBlocks,
    sections,
    labels: {},
    bib: null,
    stats: { blocks: 0, sentences: 0, equations: 0, sections: 0 },
    warnings: [],
  };
}

function clone(value) {
  return structuredClone(value);
}

function allBlocks(docValue) {
  const blocks = [];
  const visit = (block) => {
    if (!block || typeof block !== 'object') return;
    blocks.push(block);
    if (Array.isArray(block.blocks)) block.blocks.forEach(visit);
    if (Array.isArray(block.items)) {
      for (const item of block.items) {
        if (item && Array.isArray(item.blocks)) item.blocks.forEach(visit);
      }
    }
  };
  for (const block of docValue.rootBlocks || []) visit(block);
  if (docValue.meta && docValue.meta.abstract && Array.isArray(docValue.meta.abstract.blocks)) {
    for (const block of docValue.meta.abstract.blocks) visit(block);
  }
  const visitSections = (sections) => {
    for (const entry of sections || []) {
      for (const block of entry.blocks || []) visit(block);
      visitSections(entry.children);
    }
  };
  visitSections(docValue.sections);
  return blocks;
}

function findBlock(docValue, id) {
  return allBlocks(docValue).find((block) => block && block.id === id) || null;
}

function flatSections(docValue) {
  const out = [];
  const visit = (sections) => {
    for (const entry of sections || []) {
      out.push(entry);
      visit(entry.children);
    }
  };
  visit(docValue.sections);
  return out;
}

function findSection(docValue, id) {
  return flatSections(docValue).find((entry) => entry.id === id) || null;
}

function summaryTotals(summary) {
  const totals = { mod: 0, add: 0, del: 0 };
  for (const counts of Object.values(summary.sections || {})) {
    totals.mod += counts.mod;
    totals.add += counts.add;
    totals.del += counts.del;
  }
  return totals;
}

function checkDiffInvariants(label, result) {
  const { doc: current, summary } = result;
  const totals = summaryTotals(summary);
  equal(`${label}: summary.mod equals section sum`, summary.mod, totals.mod);
  equal(`${label}: summary.add equals section sum`, summary.add, totals.add);
  equal(`${label}: summary.del equals section sum`, summary.del, totals.del);
  check(`${label}: doc.diffSummary is set`, current.diffSummary === summary || JSON.stringify(current.diffSummary) === JSON.stringify(summary));
  check(
    `${label}: every block has diffStatus`,
    allBlocks(current).every((block) => block.diffStatus === 'unchanged' || block.diffStatus === 'changed'),
  );
  for (const entry of flatSections(current)) {
    const diff = entry.diff;
    check(
      `${label}: section ${entry.id} has diff counts`,
      diff && Number.isInteger(diff.mod) && Number.isInteger(diff.add) && Number.isInteger(diff.del) && Array.isArray(diff.delSentences),
    );
    const changed = (entry.blocks || []).some((block) => block && block.diffStatus === 'changed');
    if (changed) check(`${label}: changed block implies counted change in ${entry.id}`, diff.mod + diff.add + diff.del > 0, JSON.stringify(diff));
  }
}

function sentenceDiffs(docValue) {
  const diffs = [];
  for (const block of allBlocks(docValue)) {
    for (const key of ['sentences', 'captionSentences']) {
      if (!Array.isArray(block[key])) continue;
      for (const item of block[key]) if (item && item.diff) diffs.push(item.diff);
    }
    if (Array.isArray(block.items)) {
      for (const item of block.items) {
        if (!item || !Array.isArray(item.sentences)) continue;
        for (const entry of item.sentences) if (entry && entry.diff) diffs.push(entry.diff);
      }
    }
  }
  return diffs;
}

function wordDiffRebuildsNewText(diff) {
  const rebuilt = (diff.words || [])
    .filter((word) => word.op === 'eq' || word.op === 'ins')
    .map((word) => word.text)
    .join('');
  return rebuilt === diff.newText;
}

function attachNewText(diff, newText) {
  diff.newText = newText;
  return diff;
}

/* ------------------------------------------------------------- synthetic tests */

function syntheticTests() {
  console.log('--- synthetic diffDocs ---');

  /* unchanged */
  {
    const current = doc({
      sections: [
        section('s1', 'Introduction', [
          paragraph('p1', ['The model is stable.', 'Simulations verify the design.']),
          equation('e1', 'x_{k+1} = f(x_k)'),
          figure('f1', 'Closed-loop trajectories.'),
        ]),
      ],
    });
    const result = diffDocs(current, clone(current), { relPath: 'main.tex' });
    equal('unchanged: summary.mod', result.summary.mod, 0);
    equal('unchanged: summary.add', result.summary.add, 0);
    equal('unchanged: summary.del', result.summary.del, 0);
    check('unchanged: no sentence diffs', sentenceDiffs(result.doc).length === 0);
    check('unchanged: all blocks unchanged', allBlocks(result.doc).every((block) => block.diffStatus === 'unchanged'));
    checkDiffInvariants('unchanged', result);
  }

  /* modified sentence: word-level LCS */
  {
    const oldDoc = doc({ sections: [section('s1', 'Introduction', [paragraph('p1', ['The model is stable.', 'Simulations verify the design.'])], { number: '1' })] });
    const current = doc({ sections: [section('s1', 'Introduction', [paragraph('p1', ['The proposed model is stable under bounded disturbances.', 'Simulations verify the design.'])], { number: '1' })] });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('modified: summary.mod', result.summary.mod, 1);
    equal('modified: summary.add', result.summary.add, 0);
    equal('modified: summary.del', result.summary.del, 0);
    const block = findBlock(result.doc, 'p1');
    equal('modified: block diffStatus', block.diffStatus, 'changed');
    const changedSentence = block.sentences[0];
    check('modified: sentence has diff', Boolean(changedSentence.diff), JSON.stringify(changedSentence));
    equal('modified: sentence status', changedSentence.diff.status, 'mod');
    equal('modified: sentence oldText', changedSentence.diff.oldText, 'The model is stable.');
    check(
      'modified: words include insert',
      changedSentence.diff.words.some((word) => word.op === 'ins'),
      JSON.stringify(changedSentence.diff.words),
    );
    check(
      'modified: words include equal part',
      changedSentence.diff.words.some((word) => word.op === 'eq'),
      JSON.stringify(changedSentence.diff.words),
    );
    check(
      'modified: eq+ins rebuilds new text',
      wordDiffRebuildsNewText(attachNewText(changedSentence.diff, changedSentence.text)),
      JSON.stringify(changedSentence.diff.words),
    );
    check('modified: unchanged sentence keeps no diff', !block.sentences[1].diff);
    const sectionDiff = findSection(result.doc, 's1').diff;
    equal('modified: section mod count', sectionDiff.mod, 1);
    equal('modified: summary section mod count', result.summary.sections.s1.mod, 1);
    checkDiffInvariants('modified', result);
  }

  /* pure word deletion */
  {
    const oldDoc = doc({ sections: [section('s1', 'Introduction', [paragraph('p1', ['The model is stable under bounded disturbances.'])])] });
    const current = doc({ sections: [section('s1', 'Introduction', [paragraph('p1', ['The model is stable.'])])] });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('word deletion: summary.mod', result.summary.mod, 1);
    const diff = findBlock(result.doc, 'p1').sentences[0].diff;
    check('word deletion: has del op', diff.words.some((word) => word.op === 'del'), JSON.stringify(diff.words));
    check(
      'word deletion: del op keeps removed words',
      diff.words.filter((word) => word.op === 'del').map((word) => word.text).join('').includes('bounded'),
      JSON.stringify(diff.words),
    );
    check('word deletion: eq+ins rebuilds new text', wordDiffRebuildsNewText(attachNewText(diff, 'The model is stable.')));
  }

  /* added sentence */
  {
    const oldDoc = doc({ sections: [section('s1', 'Introduction', [paragraph('p1', ['The model is stable.'])])] });
    const current = doc({
      sections: [section('s1', 'Introduction', [paragraph('p1', ['The model is stable.', 'The proof is omitted.'])])],
    });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('added sentence: summary.add', result.summary.add, 1);
    equal('added sentence: summary.mod', result.summary.mod, 0);
    const added = findBlock(result.doc, 'p1').sentences[1].diff;
    equal('added sentence: status', added.status, 'add');
    equal('added sentence: oldText', added.oldText, '');
    sameJson('added sentence: words', added.words, [{ op: 'ins', text: 'The proof is omitted.' }]);
    equal('added sentence: block changed', findBlock(result.doc, 'p1').diffStatus, 'changed');
  }

  /* deleted sentence */
  {
    const oldDoc = doc({
      sections: [section('s1', 'Introduction', [paragraph('p1', ['The model is stable.', 'The proof is omitted.'], { line: 33 })])],
    });
    const current = doc({ sections: [section('s1', 'Introduction', [paragraph('p1', ['The model is stable.'], { line: 33 })])] });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('deleted sentence: summary.del', result.summary.del, 1);
    equal('deleted sentence: summary.mod', result.summary.mod, 0);
    const sectionDiff = findSection(result.doc, 's1').diff;
    equal('deleted sentence: section del', sectionDiff.del, 1);
    equal('deleted sentence: delSentences text', sectionDiff.delSentences[0].text, 'The proof is omitted.');
    equal('deleted sentence: delSentences file', sectionDiff.delSentences[0].file, 'main.tex');
    equal('deleted sentence: delSentences line', sectionDiff.delSentences[0].line, 33);
    equal('deleted sentence: block marked changed', findBlock(result.doc, 'p1').diffStatus, 'changed');
  }

  /* added / deleted paragraph */
  {
    const oldDoc = doc({
      sections: [section('s1', 'Introduction', [paragraph('p1', ['First paragraph.'])])],
    });
    const current = doc({
      sections: [
        section('s1', 'Introduction', [
          paragraph('p1', ['First paragraph.']),
          paragraph('p2', ['An entirely new paragraph appears here.']),
        ]),
      ],
    });
    const added = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('added paragraph: summary.add', added.summary.add, 1);
    equal('added paragraph: block changed', findBlock(added.doc, 'p2').diffStatus, 'changed');

    const deleted = diffDocs(oldDoc, clone(oldDoc), { relPath: 'main.tex' });
    equal('added paragraph: comparing identical docs has no diff', deleted.summary.add, 0);
    const removedCurrent = doc({ sections: [section('s1', 'Introduction', [paragraph('p1', ['First paragraph.'])])] });
    const removal = diffDocs(removedCurrent, current, { relPath: 'main.tex' });
    equal('deleted paragraph: summary.del', removal.summary.del, 1);
    equal('deleted paragraph: delSentences text', findSection(removal.doc, 's1').diff.delSentences[0].text, 'An entirely new paragraph appears here.');
    checkDiffInvariants('paragraph add/del', removal);
  }

  /* moved paragraph (same text moved to another section/position) */
  {
    const oldDoc = doc({
      sections: [
        section('s1', 'Introduction', [paragraph('pA', ['Moved paragraph about tubes.']), paragraph('pB', ['Second paragraph.'])]),
        section('s2', 'Method', [paragraph('pC', ['Third paragraph.'])]),
      ],
    });
    const current = doc({
      sections: [
        section('s1', 'Introduction', [paragraph('pB', ['Second paragraph.'])]),
        section('s2', 'Method', [paragraph('pC', ['Third paragraph.']), paragraph('pA', ['Moved paragraph about tubes.'])]),
      ],
    });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('moved paragraph: summary.mod', result.summary.mod, 0);
    equal('moved paragraph: summary.add', result.summary.add, 0);
    equal('moved paragraph: summary.del', result.summary.del, 0);
    equal('moved paragraph: block unchanged', findBlock(result.doc, 'pA').diffStatus, 'unchanged');
    checkDiffInvariants('moved paragraph', result);
  }

  /* moved and edited paragraph */
  {
    const oldDoc = doc({
      sections: [section('s1', 'Introduction', [paragraph('pA', ['Moved paragraph about tubes.'])]), section('s2', 'Method', [])],
    });
    const current = doc({
      sections: [section('s1', 'Introduction', []), section('s2', 'Method', [paragraph('pA', ['Moved paragraph about robust tubes.'])])],
    });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('moved+edited: summary.mod', result.summary.mod, 1);
    equal('moved+edited: attributed to new section', result.summary.sections.s2.mod, 1);
    equal('moved+edited: old section has no counts', (result.summary.sections.s1 || {}).mod || 0, 0);
  }

  /* added section */
  {
    const oldDoc = doc({ sections: [section('s1', 'Introduction', [paragraph('p1', ['Intro.'])])] });
    const current = doc({
      sections: [
        section('s1', 'Introduction', [paragraph('p1', ['Intro.'])]),
        section('s2', 'New Section', [paragraph('p2', ['Brand new section content.'])], { number: '2' }),
      ],
    });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('added section: summary.add', result.summary.add, 1);
    equal('added section: counts on new section', result.summary.sections.s2.add, 1);
    equal('added section: existing section untouched', (result.summary.sections.s1 || {}).add || 0, 0);
    equal('added section: paragraph changed', findBlock(result.doc, 'p2').diffStatus, 'changed');
  }

  /* renumbered sections + deleted subsection attributed to mapped parent */
  {
    const oldDoc = doc({
      sections: [
        section('old-s1', 'Introduction', [paragraph('p1', ['Same intro.'])], { number: '1' }),
        section('old-s2', 'Method', [paragraph('p2', ['Same method.'])], {
          number: '2',
          children: [section('old-s2-1', 'Discussion', [paragraph('p3', ['Obsolete discussion text.'])], { number: '2.1' })],
        }),
      ],
    });
    const current = doc({
      sections: [
        section('s1', 'Introduction', [paragraph('p1', ['Same intro.'])], { number: '1' }),
        section('s2', 'Method', [paragraph('p2', ['Same method.'])], { number: '3' }),
      ],
    });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('deleted subsection: summary.del', result.summary.del, 1);
    equal('deleted subsection: attributed to renumbered parent', result.summary.sections.s2.del, 1);
    equal('deleted subsection: delSentences text', findSection(result.doc, 's2').diff.delSentences[0].text, 'Obsolete discussion text.');
    equal('renumbered sections: no mods', result.summary.mod, 0);
  }

  /* changed equation + added equation */
  {
    const oldDoc = doc({
      sections: [section('s1', 'Method', [equation('e1', 'x_{k+1} = f(x_k) + w_k')])],
    });
    const current = doc({
      sections: [section('s1', 'Method', [equation('e1', 'x_{k+1} = f(x_k) + g(x_k) u_k + w_k'), equation('e2', 'y_k = h(x_k)')])],
    });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('changed equation: summary.mod', result.summary.mod, 1);
    equal('changed equation: summary.add', result.summary.add, 1);
    equal('changed equation: block changed', findBlock(result.doc, 'e1').diffStatus, 'changed');
    equal('added equation: block changed', findBlock(result.doc, 'e2').diffStatus, 'changed');
    checkDiffInvariants('equation changes', result);
  }

  /* changed caption */
  {
    const oldDoc = doc({ sections: [section('s1', 'Results', [figure('f1', ['Closed-loop trajectories of the manipulator.'])])] });
    const current = doc({
      sections: [section('s1', 'Results', [figure('f1', ['Closed-loop trajectories of the two-link manipulator under disturbances.'])])],
    });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('changed caption: summary.mod', result.summary.mod, 1);
    equal('changed caption: figure block changed', findBlock(result.doc, 'f1').diffStatus, 'changed');
    const captionSentence = findBlock(result.doc, 'f1').captionSentences[0];
    equal('changed caption: sentence diff status', captionSentence.diff.status, 'mod');
  }

  /* list items */
  {
    const oldDoc = doc({ sections: [section('s1', 'Solver', [listBlock('l1', ['Fast solver.', 'Accurate solver.'])])] });
    const current = doc({ sections: [section('s1', 'Solver', [listBlock('l1', ['Fast solver.', 'Accurate solver.', 'Scalable solver.'])])] });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('list item added: summary.add', result.summary.add, 1);
    equal('list block changed', findBlock(result.doc, 'l1').diffStatus, 'changed');
  }

  /* theorem child paragraph */
  {
    const oldDoc = doc({ sections: [section('s1', 'Stability', [theoremBlock('t1', [paragraph('tp1', ['The closed-loop system is stable.'])])])] });
    const current = doc({ sections: [section('s1', 'Stability', [theoremBlock('t1', [paragraph('tp1', ['The closed-loop system is input-to-state stable.'])])])] });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('theorem child: summary.mod', result.summary.mod, 1);
    equal('theorem container changed', findBlock(result.doc, 't1').diffStatus, 'changed');
    equal('theorem child changed', findBlock(result.doc, 'tp1').diffStatus, 'changed');
  }

  /* doc with no sections (placeholder parser style: everything in rootBlocks) */
  {
    const oldDoc = doc({ rootBlocks: [paragraph('p1', ['Preamble paragraph one.'])] });
    const current = doc({ rootBlocks: [paragraph('p1', ['Preamble paragraph one, edited.'])] });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('root-only doc: summary.mod', result.summary.mod, 1);
    check('root-only doc: root bucket exists', Boolean(result.summary.sections.__root), JSON.stringify(result.summary.sections));
    equal('root-only doc: root bucket count', result.summary.sections.__root.mod, 1);
    equal('root-only doc: doc.diffSummary set', JSON.stringify(result.doc.diffSummary), JSON.stringify(result.summary));
  }

  /* fallback when sentences are missing (block-level comparison) */
  {
    const oldBlock = { t: 'p', id: 'p1', file: 'main.tex', line: 1, runs: [{ k: 'text', v: 'Old whole block text.' }] };
    const oldDoc = doc({ sections: [section('s1', 'Introduction', [oldBlock])] });
    const newBlock = { t: 'p', id: 'p1', file: 'main.tex', line: 1, runs: [{ k: 'text', v: 'New whole block text.' }] };
    const current = doc({ sections: [section('s1', 'Introduction', [newBlock])] });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('no sentences: block-level mod', result.summary.mod, 1);
    equal('no sentences: block changed', findBlock(result.doc, 'p1').diffStatus, 'changed');
    check('no sentences: warning pushed', result.doc.warnings.some((warning) => String(warning).includes('\u6574\u5757')), JSON.stringify(result.doc.warnings));
  }

  /* root/preamble content deletion is reported on the root bucket */
  {
    const oldDoc = doc({
      rootBlocks: [paragraph('pre', ['A preamble paragraph that disappears.'])],
      sections: [section('s1', 'Introduction', [paragraph('p1', ['Stable intro.'])])],
    });
    const current = doc({ sections: [section('s1', 'Introduction', [paragraph('p1', ['Stable intro.'])])] });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('root deletion: summary.del', result.summary.del, 1);
    equal('root deletion: attributed to root bucket', result.summary.sections.__root.del, 1);
    equal('root deletion: section has no deletion', (result.summary.sections.s1 || {}).del || 0, 0);
  }

  /* malformed input tolerance */
  {
    const malformed = {
      v: 1,
      sections: [{ title: 'No id section', blocks: [null, 'junk', { t: 'p' }, { t: 'p', runs: 'bad' }] }],
      rootBlocks: [undefined, null, 42, { t: 'unknown', sentences: [sentence('strange block')] }],
    };
    let failure = null;
    let result = null;
    try {
      result = diffDocs(malformed, {}, { relPath: 'main.tex' });
    } catch (error) {
      failure = error;
    }
    check('malformed doc: does not throw', failure === null, failure && failure.message);
    if (result) {
      check('malformed doc: diffSummary exists', Boolean(result.doc.diffSummary));
      checkDiffInvariants('malformed', result);
    }
    const empty = diffDocs({}, {});
    equal('empty docs: zero summary', empty.summary.mod + empty.summary.add + empty.summary.del, 0);
  }

  /* duplicate repeated sentences must not crash and stay sensible */
  {
    const oldDoc = doc({
      sections: [section('s1', 'Introduction', [paragraph('p1', ['Repeated sentence.', 'Repeated sentence.', 'Unique one.'])])],
    });
    const current = doc({
      sections: [section('s1', 'Introduction', [paragraph('p1', ['Repeated sentence.', 'Repeated sentence.', 'Unique two.'])])],
    });
    const result = diffDocs(current, oldDoc, { relPath: 'main.tex' });
    equal('duplicate sentences: one modification', result.summary.mod, 1);
    checkDiffInvariants('duplicate sentences', result);
  }
}

/* --------------------------------------------------------------- buildDiff */

function sha1(text) {
  return crypto.createHash('sha1').update(text, 'utf8').digest('hex');
}

function run(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`git ${args.join(' ')} failed: ${String(stderr || error.message).trim()}`));
      else resolve(String(stdout || ''));
    });
  });
}

async function integrationTests() {
  console.log('--- buildDiff integration ---');
  const oldContent = await fs.readFile(path.join(PAPER_B_DIR, 'old.tex'), 'utf8');
  const newContent = await fs.readFile(path.join(PAPER_B_DIR, 'new.tex'), 'utf8');

  /* file source */
  const fileResult = await buildDiff({
    projectRoot: PAPER_B_DIR,
    relPath: 'new.tex',
    source: { kind: 'file', relPath: 'old.tex' },
  });
  check('file source: returns doc', Boolean(fileResult.doc && Array.isArray(fileResult.doc.sections)));
  check('file source: returns summary', Boolean(fileResult.summary) && fileResult.summary === fileResult.doc.diffSummary);
  equal('file source: original kind', fileResult.original.kind, 'file');
  equal('file source: original label', fileResult.original.label, 'old.tex');
  equal('file source: content hash', fileResult.original.contentHash, sha1(oldContent));
  equal('file source: doc relPath', fileResult.doc.relPath, 'new.tex');
  const fileTotals = summaryTotals(fileResult.summary);
  equal('file source: summary.mod equals section sum', fileResult.summary.mod, fileTotals.mod);
  equal('file source: summary.add equals section sum', fileResult.summary.add, fileTotals.add);
  equal('file source: summary.del equals section sum', fileResult.summary.del, fileTotals.del);
  check(
    'file source: every block has diffStatus',
    allBlocks(fileResult.doc).every((block) => block.diffStatus === 'unchanged' || block.diffStatus === 'changed'),
  );
  const fileChangedBlocks = allBlocks(fileResult.doc).filter((block) => block.diffStatus === 'changed');
  check('file source: at least one changed block', fileChangedBlocks.length > 0);
  check(
    'file source: sentence diffs have oldText+words',
    sentenceDiffs(fileResult.doc).every(
      (diff) =>
        (diff.status === 'mod' || diff.status === 'add') &&
        typeof diff.oldText === 'string' &&
        Array.isArray(diff.words) &&
        diff.words.every((word) => word.op === 'eq' || word.op === 'del' || word.op === 'ins'),
    ),
  );

  // The LaTeX parser is owned by another teammate and is being replaced in
  // parallel; when it returns its fallback document (one raw block + a warning)
  // the diff engine can still run, but the rich expectations below cannot be
  // evaluated meaningfully. Report them as explicit SKIPs instead of failing.
  const parsedRich =
    allBlocks(fileResult.doc).length >= 5 &&
    !fileResult.doc.warnings.some((warning) => String(warning).includes('\u6b63\u6587\u89e3\u6790\u5931\u8d25'));
  if (parsedRich) {
    check('file source: detects modifications', fileResult.summary.mod > 0, JSON.stringify(fileResult.summary));
    check('file source: detects additions', fileResult.summary.add > 0, JSON.stringify(fileResult.summary));
    check('file source: detects deletions', fileResult.summary.del > 0, JSON.stringify(fileResult.summary));
    check('file source: sentence diffs present', sentenceDiffs(fileResult.doc).length > 0);
    if (fileResult.doc.sections.length > 0) {
      const sectionDiffs = flatSections(fileResult.doc).map((entry) => entry.diff);
      check(
        'file source: sections carry delSentences',
        sectionDiffs.some((diff) => diff.delSentences.length > 0),
        JSON.stringify(sectionDiffs.map((diff) => diff.delSentences.length)),
      );
    }
  } else {
    console.log(
      `SKIP file source: rich diff assertions (parser returned ${allBlocks(fileResult.doc).length} fallback block(s): ` +
        `${String(fileResult.doc.warnings[0] || 'no parser warning')})`,
    );
  }

  /* file source: comparing a file with itself is a no-op diff */
  const identical = await buildDiff({
    projectRoot: PAPER_B_DIR,
    relPath: 'new.tex',
    source: { kind: 'file', relPath: 'new.tex' },
  });
  equal('identical file source: zero summary', identical.summary.mod + identical.summary.add + identical.summary.del, 0);
  check('identical file source: all blocks unchanged', allBlocks(identical.doc).every((block) => block.diffStatus === 'unchanged'));
  equal('identical file source: content hash', identical.original.contentHash, sha1(newContent));

  /* committed paper-a-derived fixture (fixtures/paper-b/paper-a-variant) */
  const variantDir = path.join(PAPER_B_DIR, 'paper-a-variant');
  const hasVariant = await fs
    .stat(path.join(variantDir, 'main.tex'))
    .then(() => true, () => false);
  if (!hasVariant) {
    console.log('SKIP paper-a variant fixture: not available');
  } else {
    const variantResult = await buildDiff({
      projectRoot: variantDir,
      relPath: 'main.tex',
      source: { kind: 'file', relPath: 'main-old.tex' },
    });
    const variantTotals = summaryTotals(variantResult.summary);
    equal('paper-a variant: summary.mod equals section sum', variantResult.summary.mod, variantTotals.mod);
    equal('paper-a variant: summary.add equals section sum', variantResult.summary.add, variantTotals.add);
    equal('paper-a variant: summary.del equals section sum', variantResult.summary.del, variantTotals.del);
    equal('paper-a variant: original hash matches file', variantResult.original.contentHash, sha1(await fs.readFile(path.join(variantDir, 'main-old.tex'), 'utf8')));
    const variantBlocks = allBlocks(variantResult.doc);
    const variantRich =
      variantBlocks.length >= 20 &&
      !variantResult.doc.warnings.some((warning) => String(warning).includes('\u6b63\u6587\u89e3\u6790\u5931\u8d25'));
    if (variantRich) {
      check('paper-a variant: detects modifications', variantResult.summary.mod >= 1, JSON.stringify(variantResult.summary));
      check('paper-a variant: detects additions', variantResult.summary.add >= 1, JSON.stringify(variantResult.summary));
      check('paper-a variant: detects deletions', variantResult.summary.del >= 1, JSON.stringify(variantResult.summary));
      const variantDiffs = sentenceDiffs(variantResult.doc);
      check(
        'paper-a variant: modified abstract sentence present',
        variantDiffs.some((diff) => diff.status === 'mod' && diff.oldText.includes('Simulations with wind gusts illustrate')),
        JSON.stringify(variantDiffs.map((diff) => diff.oldText).slice(0, 5)),
      );
      check(
        'paper-a variant: deleted introduction sentence recorded',
        flatSections(variantResult.doc).some((entry) =>
          entry.diff.delSentences.some((item) => item.text.includes('The key idea is to estimate the lumped disturbance')),
        ),
      );
      check(
        'paper-a variant: included chapters parsed',
        variantBlocks.some((block) => block.file && String(block.file).includes('chapters/model.tex')),
        JSON.stringify([...new Set(variantBlocks.map((block) => block.file))]),
      );
    } else {
      console.log(`SKIP paper-a variant: rich assertions (parser produced ${variantBlocks.length} blocks)`);
    }
  }

  /* invalid inputs */
  await rejectsCode(
    'buildDiff missing projectRoot rejects',
    buildDiff({ relPath: 'new.tex', source: { kind: 'file', relPath: 'old.tex' } }),
    'NO_PROJECT_ROOT',
  );
  await rejectsCode(
    'buildDiff invalid relPath rejects',
    buildDiff({ projectRoot: PAPER_B_DIR, relPath: '../new.tex', source: { kind: 'file', relPath: 'old.tex' } }),
    'INVALID_REL_PATH',
  );
  await rejectsCode(
    'buildDiff invalid source kind rejects',
    buildDiff({ projectRoot: PAPER_B_DIR, relPath: 'new.tex', source: { kind: 'crystal-ball' } }),
    'INVALID_SOURCE',
  );
  await rejectsCode(
    'buildDiff missing source file rejects',
    buildDiff({ projectRoot: PAPER_B_DIR, relPath: 'new.tex', source: { kind: 'file', relPath: 'nope.tex' } }),
    'ORIGINAL_NOT_FOUND',
  );
  let missingCurrentOk = false;
  try {
    const result = await buildDiff({ projectRoot: PAPER_B_DIR, relPath: 'nope.tex', source: { kind: 'file', relPath: 'old.tex' } });
    missingCurrentOk = Boolean(result && result.doc && result.doc.diffSummary);
  } catch (error) {
    missingCurrentOk = error && error.code === 'PARSE_FAILED';
  }
  check('buildDiff missing current document fails cleanly', missingCurrentOk);

  /* git source against a throw-away repo */
  let gitAvailable = true;
  try {
    await run(FIXTURES_DIR, ['--version']);
  } catch {
    gitAvailable = false;
  }
  if (!gitAvailable) {
    console.log('SKIP git source (git executable not available)');
    return;
  }
  const repo = path.join(GIT_TMP_DIR, 'paper');
  await fs.mkdir(repo, { recursive: true });
  await run(repo, ['init', '-b', 'main']);
  await run(repo, ['config', 'user.email', 'paperread@example.com']);
  await run(repo, ['config', 'user.name', 'PaperThink Tester']);
  await run(repo, ['config', 'commit.gpgsign', 'false']);
  await fs.writeFile(path.join(repo, 'main.tex'), oldContent, 'utf8');
  await run(repo, ['add', '-A']);
  await run(repo, ['commit', '-m', 'old paper version']);
  const commitSha = (await run(repo, ['rev-parse', 'HEAD'])).trim();
  // Current working tree = revised version; the committed blob stays the old one.
  await fs.writeFile(path.join(repo, 'main.tex'), newContent, 'utf8');

  let gitResult = null;
  try {
    gitResult = await buildDiff({ projectRoot: repo, relPath: 'main.tex', source: { kind: 'git', commit: 'HEAD' } });
  } catch (error) {
    check('git source: buildDiff succeeds', false, `${error && error.code}: ${error && error.message}`);
  }
  if (gitResult) {
    equal('git source: original kind', gitResult.original.kind, 'git');
    equal('git source: resolved commit', gitResult.original.commit, commitSha);
    equal('git source: content hash', gitResult.original.contentHash, sha1(oldContent));
    check('git source: label is date and commit subject without sha', /^\d{4}-\d{2}-\d{2} · old paper version$/.test(gitResult.original.label), gitResult.original.label);
    check('git source: detects differences', gitResult.summary.mod + gitResult.summary.add + gitResult.summary.del > 0, JSON.stringify(gitResult.summary));
    equal('git source: summary equals doc.diffSummary', JSON.stringify(gitResult.summary), JSON.stringify(gitResult.doc.diffSummary));
    const gitTotals = summaryTotals(gitResult.summary);
    equal('git source: summary.mod equals section sum', gitResult.summary.mod, gitTotals.mod);
    check(
      'git source: temp directory cleaned up',
      await fs
        .readdir(path.join(repo, '.paperthink', 'tmp'))
        .then((entries) => entries.filter((entry) => entry.startsWith('diff-')).length === 0)
        .catch(() => true),
    );
  }

  /* non-repo git source rejects with a clear code */
  const plainDir = path.join(GIT_TMP_DIR, 'plain');
  await fs.mkdir(plainDir, { recursive: true });
  await fs.writeFile(path.join(plainDir, 'main.tex'), oldContent, 'utf8');
  await rejectsCode(
    'git source outside repo rejects',
    buildDiff({ projectRoot: plainDir, relPath: 'main.tex', source: { kind: 'git', commit: 'HEAD' } }),
    'NOT_A_REPO',
  );
  await rejectsCode(
    'git source unknown commit rejects',
    buildDiff({ projectRoot: repo, relPath: 'main.tex', source: { kind: 'git', commit: 'deadbeefdeadbeef' } }),
    'GIT_SHOW_FAILED',
  );

  /* -------------------------------------------------- git source with \input
   * The historical version must be parsed from the *old* include files, not
   * from the current working tree. This covers fetchOldTree + temp tree parse. */
  const includeRepo = path.join(GIT_TMP_DIR, 'include-paper');
  const chapterDir = path.join(includeRepo, 'chapters');
  await fs.mkdir(chapterDir, { recursive: true });
  await run(includeRepo, ['init', '-b', 'main']);
  await run(includeRepo, ['config', 'user.email', 'paperread@example.com']);
  await run(includeRepo, ['config', 'user.name', 'PaperThink Tester']);
  await run(includeRepo, ['config', 'commit.gpgsign', 'false']);
  const mainWithInclude = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Introduction}',
    'Main file paragraph that does not change.',
    '\\input{chapters/intro}',
    '\\section{Conclusion}',
    'Final paragraph that does not change.',
    '\\end{document}',
    '',
  ].join('\n');
  const oldChapter = '\\section{Chapter}\\label{sec:chapter}\nHistoric chapter sentence about nominal MPC.\n';
  const newChapter = '\\section{Chapter}\\label{sec:chapter}\nCurrent chapter sentence about robust MPC.\n';
  await fs.writeFile(path.join(includeRepo, 'main.tex'), mainWithInclude, 'utf8');
  await fs.writeFile(path.join(chapterDir, 'intro.tex'), oldChapter, 'utf8');
  await run(includeRepo, ['add', '-A']);
  await run(includeRepo, ['commit', '-m', 'paper with include']);
  await fs.writeFile(path.join(chapterDir, 'intro.tex'), newChapter, 'utf8');
  const includeResult = await buildDiff({
    projectRoot: includeRepo,
    relPath: 'main.tex',
    source: { kind: 'git', commit: 'HEAD' },
  });
  equal('git include: summary equals doc.diffSummary', JSON.stringify(includeResult.summary), JSON.stringify(includeResult.doc.diffSummary));
  const includeBlocks = allBlocks(includeResult.doc);
  const includeRich = includeBlocks.length >= 3 && !includeResult.doc.warnings.some((warning) => String(warning).includes('\u6b63\u6587\u89e3\u6790\u5931\u8d25'));
  if (includeRich) {
    equal('git include: exactly one modification in the chapter', includeResult.summary.mod, 1);
    equal('git include: no additions/deletions', includeResult.summary.add + includeResult.summary.del, 0);
    const includeDiffs = sentenceDiffs(includeResult.doc);
    check('git include: chapter sentence marked modified', includeDiffs.length === 1 && includeDiffs[0].status === 'mod');
    check(
      'git include: oldText comes from the historical include',
      includeDiffs.length === 1 && includeDiffs[0].oldText.includes('Historic chapter sentence'),
      JSON.stringify(includeDiffs.map((diff) => diff.oldText)),
    );
    check(
      'git include: historical tree materialized without fallback warnings',
      !includeResult.doc.warnings.some((warning) => String(warning).includes('\u4f7f\u7528\u4e86\u5f53\u524d\u5de5\u4f5c\u533a')),
      JSON.stringify(includeResult.doc.warnings),
    );
  } else {
    console.log(`SKIP git include: rich assertions (parser produced ${includeBlocks.length} blocks)`);
  }
  check(
    'git include: temp directories cleaned up',
    await fs
      .readdir(path.join(includeRepo, '.paperthink', 'tmp'))
      .then((entries) => entries.filter((entry) => entry.startsWith('diff-')).length === 0)
      .catch(() => true),
  );

  /* ------------------------------------------------- git source with a .bib
   * The historical \bibliography{refs} target must be materialized from the
   * commit, not read from the current worktree. If it fell back to the worktree
   * the old and new .bib would be identical (0 changes) plus a warning. */
  const bibRepo = path.join(GIT_TMP_DIR, 'bib-paper');
  await fs.mkdir(bibRepo, { recursive: true });
  await run(bibRepo, ['init', '-b', 'main']);
  await run(bibRepo, ['config', 'user.email', 'paperread@example.com']);
  await run(bibRepo, ['config', 'user.name', 'PaperThink Tester']);
  await run(bibRepo, ['config', 'commit.gpgsign', 'false']);
  const bibMain = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Introduction}',
    'A citation to \\cite{ref1} appears here.',
    '\\bibliographystyle{plain}',
    '\\bibliography{refs}',
    '\\end{document}',
    '',
  ].join('\n');
  const makeBib = (title, year) =>
    `@article{ref1,\n  title = {${title}},\n  year = {${year}}\n}\n\n@book{ref2,\n  title = {Uncited book},\n  year = {2019}\n}\n`;
  await fs.writeFile(path.join(bibRepo, 'main.tex'), bibMain, 'utf8');
  await fs.writeFile(path.join(bibRepo, 'refs.bib'), makeBib('Historical reference title', '2020'), 'utf8');
  await run(bibRepo, ['add', '-A']);
  await run(bibRepo, ['commit', '-m', 'paper with bib']);
  await fs.writeFile(path.join(bibRepo, 'refs.bib'), makeBib('Revised reference title', '2024'), 'utf8');
  const bibResult = await buildDiff({
    projectRoot: bibRepo,
    relPath: 'main.tex',
    source: { kind: 'git', commit: 'HEAD' },
  });
  equal('git bib: summary equals doc.diffSummary', JSON.stringify(bibResult.summary), JSON.stringify(bibResult.doc.diffSummary));
  const bibBlocks = allBlocks(bibResult.doc);
  const bibRich =
    bibBlocks.length >= 2 && !bibResult.doc.warnings.some((warning) => String(warning).includes('\u6b63\u6587\u89e3\u6790\u5931\u8d25'));
  if (bibRich) {
    equal('git bib: exactly one modification', bibResult.summary.mod, 1);
    equal('git bib: no additions', bibResult.summary.add, 0);
    equal('git bib: no deletions', bibResult.summary.del, 0);
    check(
      'git bib: bibliography block marked changed',
      bibBlocks.some((block) => block.t === 'bibliography' && block.diffStatus === 'changed'),
      JSON.stringify(bibBlocks.map((block) => `${block.t}:${block.diffStatus}`)),
    );
    check(
      'git bib: no current-worktree fallback warning',
      !bibResult.doc.warnings.some((warning) => String(warning).includes('\u4f7f\u7528\u4e86\u5f53\u524d\u5de5\u4f5c\u533a')),
      JSON.stringify(bibResult.doc.warnings),
    );
  } else {
    console.log(`SKIP git bib: rich assertions (parser produced ${bibBlocks.length} blocks)`);
  }
  check(
    'git bib: temp directories cleaned up',
    await fs
      .readdir(path.join(bibRepo, '.paperthink', 'tmp'))
      .then((entries) => entries.filter((entry) => entry.startsWith('diff-')).length === 0)
      .catch(() => true),
  );

  /* --------------------------------- paper-a derived multi-file project diff
   * fixtures/paper-a is produced by the latex-core owner (main.tex + \input /
   * \include chapters). Snapshot it into a temp git repo, then change one
   * sentence inside an included chapter and add a paragraph in main.tex. The
   * diff must parse the *committed* include tree, proving historical multi-file
   * projects diff correctly. */
  const paperARoot = path.join(FIXTURES_DIR, 'paper-a');
  const hasPaperA = await fs
    .stat(path.join(paperARoot, 'main.tex'))
    .then(() => true, () => false);
  if (!hasPaperA) {
    console.log('SKIP paper-a derived: fixtures/paper-a not available yet');
  } else {
    const projectCopy = path.join(GIT_TMP_DIR, 'paper-a-copy');
    await fs.cp(paperARoot, projectCopy, { recursive: true });
    await run(projectCopy, ['init', '-b', 'main']);
    await run(projectCopy, ['config', 'user.email', 'paperread@example.com']);
    await run(projectCopy, ['config', 'user.name', 'PaperThink Tester']);
    await run(projectCopy, ['config', 'commit.gpgsign', 'false']);
    await run(projectCopy, ['add', '-A']);
    await run(projectCopy, ['commit', '-m', 'baseline paper-a snapshot']);

    const modelPath = path.join(projectCopy, 'chapters', 'model.tex');
    const modelText = await fs.readFile(modelPath, 'utf8');
    const targetSentence = 'The verification script checks the settling property.';
    check('paper-a derived: fixture sentence present', modelText.includes(targetSentence));
    await fs.writeFile(
      modelPath,
      modelText.replace(targetSentence, 'The verification script checks the settling property in all tested scenarios.'),
      'utf8',
    );
    const paperAMainPath = path.join(projectCopy, 'main.tex');
    const paperAMainText = await fs.readFile(paperAMainPath, 'utf8');
    await fs.writeFile(
      paperAMainPath,
      paperAMainText.replace(
        '\\section*{Acknowledgments}',
        '\\section*{Diff Smoke Test}\nThis paragraph was added by the diff integration test.\n\n\\section*{Acknowledgments}',
      ),
      'utf8',
    );

    const paperAResult = await buildDiff({
      projectRoot: projectCopy,
      relPath: 'main.tex',
      source: { kind: 'git', commit: 'HEAD' },
    });
    equal(
      'paper-a derived: summary equals doc.diffSummary',
      JSON.stringify(paperAResult.summary),
      JSON.stringify(paperAResult.doc.diffSummary),
    );
    const paperABlocks = allBlocks(paperAResult.doc);
    const paperARich =
      paperABlocks.length >= 20 &&
      !paperAResult.doc.warnings.some((warning) => String(warning).includes('\u6b63\u6587\u89e3\u6790\u5931\u8d25'));
    if (paperARich) {
      check('paper-a derived: detects modifications', paperAResult.summary.mod >= 1, JSON.stringify(paperAResult.summary));
      check('paper-a derived: detects additions', paperAResult.summary.add >= 1, JSON.stringify(paperAResult.summary));
      equal('paper-a derived: no deletions', paperAResult.summary.del, 0);
      check(
        'paper-a derived: no historical include fallback warnings',
        !paperAResult.doc.warnings.some((warning) => String(warning).includes('\u4f7f\u7528\u4e86\u5f53\u524d\u5de5\u4f5c\u533a')),
        JSON.stringify(paperAResult.doc.warnings),
      );
      const paperADiffs = sentenceDiffs(paperAResult.doc);
      check(
        'paper-a derived: oldText comes from historical include',
        paperADiffs.some(
          (diff) => diff.status === 'mod' && diff.oldText.includes('The verification script checks the settling property.'),
        ),
        JSON.stringify(paperADiffs.map((diff) => diff.oldText).slice(0, 6)),
      );
      check(
        'paper-a derived: included chapter blocks parsed',
        paperABlocks.some((block) => block.file && String(block.file).includes('chapters/model.tex')),
        JSON.stringify([...new Set(paperABlocks.map((block) => block.file))]),
      );
    } else {
      console.log(`SKIP paper-a derived: rich assertions (parser produced ${paperABlocks.length} blocks)`);
    }
    check(
      'paper-a derived: temp directories cleaned up',
      await fs
        .readdir(path.join(projectCopy, '.paperthink', 'tmp'))
        .then((entries) => entries.filter((entry) => entry.startsWith('diff-')).length === 0)
        .catch(() => true),
    );
  }
}

try {
  syntheticTests();
  await integrationTests();
} catch (error) {
  failed += 1;
  failures.push('unexpected exception');
  console.error(`FAIL unexpected exception -- ${error && error.stack ? error.stack : error}`);
} finally {
  await fs.rm(GIT_TMP_DIR, { recursive: true, force: true }).catch(() => {});
}

console.log('');
console.log(`test-diff: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
