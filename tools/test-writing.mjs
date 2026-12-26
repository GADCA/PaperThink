import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { autonomousWritingHistory, startAutonomousWriting, stopAutonomousWriting } from '../lib/host/autonomous-writing.js';
import { applyAnnotationPatch, listAnnotations, revertAnnotationPatch, saveAnnotation } from '../lib/host/annotations.js';
import { writingHistory, writingSession, writingTurn } from '../lib/host/writing.js';
import { judgeWriting } from '../lib/host/writing-judge.js';
import { loadWritingStyle } from '../lib/host/writing-style.js';
import { writingFeedback } from '../lib/host/writing-feedback.js';
import { parseDocument } from '../lib/host/latex/index.js';

const testHome = await fs.mkdtemp(path.join(os.tmpdir(), 'paperthink-writing-test-'));
after(() => fs.rm(testHome, { recursive: true, force: true }));
process.env.PAPERTHINK_HOME = process.env.PAPERREAD_HOME = testHome;
process.env.PAPERREAD_STATS_FILE = path.join(testHome, 'stats.json');

async function project(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'paperthink-writing-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = { 'main.tex': 'Intro line. An old sentence. Next sentence.\n', 'methods.tex': 'Method before.\n' };
  for (const [file, text] of Object.entries(files)) await fs.writeFile(path.join(root, file), text);
  await fs.writeFile(path.join(root, '.env.txt'), 'private fixture');
  const params = { projectRoot: root, relPath: 'main.tex' };
  return {
    root, params, files,
    async add(id, quote, note, file = 'main.tex') {
      await saveAnnotation({ ...params, annotation: { id, file, quote, note, line: 1, blockId: id, sentenceId: id + ':0' } });
    },
  };
}

const reply = (value) => ({ content: JSON.stringify(value), model: 'stub' });
const review = (id, originalLatex, proposedLatex) => ({ id, originalLatex, proposedLatex, decision: 'modified', reply: 'Clarify the annotated passage.' });


test('bundled prose rules and author corrections guide every role without workspace guidance files', async (t) => {
  const fixture = await project(t);
  await fixture.add('intro', 'An old sentence.', 'Rewrite this line.');
  await writingTurn(fixture.root, { relPath: 'main.tex', prompt: 'Revise first sentence' }, () =>
    reply({ response: 'First edit.', reviews: [review('intro', 'An old sentence.', 'A revised sentence.')] }));
  await fixture.add('intro', 'An old sentence.', '以后统一术语，避免行内括号插入解释，不要再用“high-end feedback”。');
  await fixture.add('next', 'Next sentence.', 'State what the nominal tracking controller does.');
  await fs.writeFile(path.join(fixture.root, 'WRITING_GUIDE.md'), 'EXTERNAL_GUIDANCE_SENTINEL');
  const source = fixture.files['main.tex'];
  const calls = [];
  const id = await runAutonomous(fixture, async ({ model }, system) => {
    assert.ok(!system.includes('EXTERNAL_GUIDANCE_SENTINEL'));
    const data = JSON.parse(system.split('\n数据：').at(-1));
    assert.ok(data.style.feedback.some(({ text }) => text.includes('避免行内括号')));
    assert.ok(data.style.rules.some(([code]) => code === 'S02'));
    assert.ok(data.style.terminology.some(({ preferred }) => preferred.includes('nominal tracking controller')));
    assert.ok(data.style.examples.next[0].doi.startsWith('10.'));
    calls.push(model);
    switch (calls.length) {
      case 1:
        return reply({ proposals: [proposal('next', 'The controller uses high-end feedback to track the reference.')] });
      case 2:
        assert.equal(data.issues[0].area, 'style');
        assert.match(data.issues[0].problem, /作者返修/);
        return reply({ proposals: [proposal('next', 'The controller (which uses feedback) tracks the reference.')] });
      case 3:
        return reply({ checks: [], findings: [], styleChecks: [{
          target: 'next', state: 'revise', evidence: 'The inline parenthesis repeats the feedback description.',
          refs: [data.style.examples.next[0].id],
        }] });
      case 4:
        assert.ok(data.issues.some(({ problem, area }) => area === 'style' && problem.includes('inline parenthesis')));
        return reply({ proposals: [proposal('next', 'The controller tracks the reference using state feedback.')] });
      case 5:
        return reply({ summary: 'Style and wording verified.', findings: [], checks: [
          { id: 'I2', status: 'fixed', evidence: 'The short sentence states the feedback relation directly.' },
        ] });
      default:
        assert.equal(data.styleChecks[0].state, 'pass');
        return reply({ summary: 'The task and language requirements are met.', decision: 'approve', findings: [] });
    }
  }, { annotationIds: ['next'] });
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'ready', result.detail);
  assert.equal(result.style.profile, 'control');
  assert.equal(result.rounds[2].judge.decision, 'approve');
  assert.equal(result.rounds[2].judge.model, 'typesafe/jev-fixture');
  assert.deepEqual(result.issues.map(({ state, area }) => [state, area]), [['fixed', 'style'], ['fixed', 'style']]);
  assert.equal(await fs.readFile(path.join(fixture.root, 'main.tex'), 'utf8'), source);
});

test('a stylistic pass without a matched example cannot publish the proposal', async (t) => {
  const fixture = await project(t);
  await fixture.add('intro', 'An old sentence.', 'Improve the academic prose.');
  const id = await runAutonomous(fixture, async ({ model }) => model.endsWith('writer') ?
    reply({ proposals: [proposal('intro', 'The resulting estimate is used for feedback.')] }) :
    reply({ findings: [], checks: [], styleChecks: [{ target: 'intro', state: 'pass', evidence: 'Looks good.', refs: [] }] }));
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'author', result.detail);
  assert.equal(result.rounds[0].styleChecks[0].state, 'insufficient');
  assert.equal((await listAnnotations(fixture.params)).annotations[0].status, 'open');
});

const autonomousOptions = { maxRounds: 3, models: {
  writer: { model: 'fixture-writer' }, reviewer: { model: 'fixture-reviewer' }, judge: { model: 'fixture-judge' },
} };
const proposal = (id, latex) => ({ id, decision: 'modify', latex, reply: 'A concrete revision.' });
const finding = (target, problem = 'The change still references an undefined quantity.') =>
  ({ target, severity: 'major', problem, verification: 'Identify the quantity without adding an unsupported claim.' });

async function runAutonomous(fixture, generate, patch, decide) {
  const start = await startAutonomousWriting(fixture.root, {
    ...fixture.params, task: 'Clarify the selected passage.', annotationIds: ['intro'], options: autonomousOptions, ...patch,
  }, async (params, system, request) => {
    const result = await generate(params, system, request);
    const value = JSON.parse(result.content);
    const context = JSON.parse(system.split('\n数据：').at(-1));
    const refs = (id) => [context.style.examples[id][0].id];
    const quote = (id) => (context.candidate?.find((item) => item.id === id)?.latex ||
      context.targets.find((item) => item.id === id)?.before || '').slice(0, 800);
    if (Array.isArray(value.proposals)) value.proposals = value.proposals.map((item) => ({ styleRefs: refs(item.id), ...item }));
    if (Array.isArray(value.findings) && Array.isArray(value.checks) && !value.styleChecks) {
      value.styleChecks = context.targets.map(({ id }) => ({ target: id, state: 'pass', evidence: 'Direct, supported phrasing.', refs: refs(id) }));
    }
    if (Array.isArray(value.checks)) {
      value.audit ??= [];
      value.findings = value.findings?.map((item) => ({ quote: quote(item.target), ...item }));
      value.checks = value.checks.map((item) => ({ quote: quote(context.issues.find(({ id }) => id === item.id)?.target), ...item }));
      value.styleChecks = value.styleChecks?.map((item) => ({ quote: quote(item.target), ...item }));
    }
    return { ...result, content: JSON.stringify(value) };
  }, decide || (async (context, { signal }) => {
    const result = await generate({ model: 'fixture-judge', signal }, '\n数据：' + JSON.stringify(context),
      { responseSchema: { type: 'object' } });
    return { ...JSON.parse(result.content), model: 'typesafe/jev-fixture', assessments: [] };
  }));
  return start.id;
}

async function awaitAutonomous(fixture, id) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const { run, activeId } = await autonomousWritingHistory(fixture.root, fixture.params.relPath, id);
    if (run && run.status !== 'running' && !activeId) return run;
    await delay(15);
  }
  assert.fail('Autonomous revision did not reach a terminal state');
}

test('autonomous writing performs a real repair loop across three roles before queuing an author approval', async (t) => {
  const fixture = await project(t);
  await fixture.add('intro', 'An old sentence.', 'Explain what the term represents.');
  const first = 'The design uses an additional term.';
  const second = 'The design uses the predicted error as the correction term.';
  const calls = [];
  const id = await runAutonomous(fixture, async (params, system, request) => {
    const data = JSON.parse(system.split('\n数据：').at(-1));
    if (params.model !== 'fixture-judge') assert.match(system, /只返回一个 JSON 对象/);
    assert.ok(!system.includes('private fixture'));
    assert.equal(request.responseSchema.type, 'object');
    calls.push(params.model);
    if (calls.length === 1) return reply({ summary: 'First draft.', proposals: [proposal('intro', first)] });
    if (calls.length === 2) {
      assert.equal(data.candidate[0].latex, first);
      assert.equal(data.candidate[0].reply, undefined);
      return reply({ summary: 'An unresolved definition.', checks: [], findings: [finding('intro')] });
    }
    if (calls.length === 3) {
      assert.equal(data.prior[0].latex, first);
      assert.equal(data.issues[0].id, 'I1');
      assert.equal((await listAnnotations(fixture.params)).annotations[0].status, 'open');
      return reply({ summary: 'Fixed the definition.', proposals: [proposal('intro', second)] });
    }
    if (calls.length === 4) {
      assert.equal(data.candidate[0].latex, second);
      return reply({ summary: 'Definition now explicit.', checks: [{ id: 'I1', status: 'fixed', evidence: 'The new sentence identifies the predicted error.' }], findings: [] });
    }
    assert.equal(data.fixes[0].id, 'I1');
    return reply({ summary: 'Meets the requirement.', decision: 'approve', findings: [] });
  });
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'ready', result.detail);
  assert.deepEqual(calls, ['fixture-writer', 'fixture-reviewer', 'fixture-writer', 'fixture-reviewer', 'fixture-judge']);
  assert.equal(result.rounds[0].edits[0].latex, first);
  assert.equal(result.rounds[1].approved, true);
  assert.equal(result.issues[0].state, 'fixed');
  assert.equal(result.issues[0].closedRound, 2);
  const filename = path.join(fixture.root, 'main.tex');
  assert.equal(await fs.readFile(filename, 'utf8'), fixture.files['main.tex']);
  assert.equal((await listAnnotations(fixture.params)).annotations[0].aiResponse.proposedLatex, second);
  await applyAnnotationPatch({ ...fixture.params, id: 'intro' });
  assert.equal(await fs.readFile(filename, 'utf8'), fixture.files['main.tex'].replace('An old sentence.', second));
});

test('Chinese writing and Jev review use Chinese examples and keep adjacent text and math unchanged', async (t) => {
  const fixture = await project(t);
  const file = path.join(fixture.root, fixture.params.relPath);
  const before = '在所给条件下，控制器可以保持稳定。';
  const after = '在所给条件下，闭环系统保持稳定。';
  const source = `\\section{系统分析}\n${before}其状态记为 $x_k$。\n`;
  await fs.writeFile(file, source);
  await fixture.add('intro', before, '按中文学术写法明确结论的对象。');
  const calls = [];
  const id = await runAutonomous(fixture, async ({ model }, system) => {
    const data = JSON.parse(system.split('\n数据：').at(-1));
    calls.push(model);
    assert.equal(data.style.targetLanguages.intro, 'zh');
    assert.ok(data.style.examples.intro.every(({ id }) => id.startsWith('ZH')));
    if (model === 'fixture-writer') return reply({ summary:'明确稳定性的对象。', proposals:[proposal('intro', after)] });
    if (model === 'fixture-reviewer') return reply({ summary:'符合原文条件。', findings:[], checks:[] });
    return reply({ summary:'通过终审。', decision:'approve', findings:[] });
  });
  assert.equal((await awaitAutonomous(fixture,id)).status, 'ready');
  assert.deepEqual(calls,['fixture-writer','fixture-reviewer','fixture-judge']);
  assert.equal(await fs.readFile(file,'utf8'), source);
  await applyAnnotationPatch({...fixture.params,id:'intro'});
  assert.equal(await fs.readFile(file,'utf8'), source.replace(before,after));
});

test('automatic LaTeX and reference checks trigger repair before review, and the judge can require another round', async (t) => {
  const fixture = await project(t);
  const filename = path.join(fixture.root, 'main.tex');
  const original = 'The bound is $x^2$ in \\eqref{eq:limit}.';
  const protectedEdit = 'The expression $x^2$ gives the bound in \\eqref{eq:limit}.';
  const finalEdit = 'In \\eqref{eq:limit}, $x^2$ is the stated upper bound.';
  await fs.writeFile(filename, original);
  await fixture.add('intro', original, 'Clarify that it is an upper bound.');
  const calls = [];
  const id = await runAutonomous(fixture, async (params, system) => {
    const data = JSON.parse(system.split('\n数据：').at(-1));
    calls.push(params.model);
    switch (calls.length) {
      case 1:
        return reply({ proposals: [proposal('intro', 'The bound is x.')] });
      case 2:
        assert.equal(data.issues[0].origin, 'check');
        return reply({ proposals: [proposal('intro', protectedEdit)] });
      case 3:
        return reply({ summary: 'No new issue.', checks: [], findings: [] });
      case 4:
        return reply({ summary: 'Specify it is an upper bound.', decision: 'revise',
          findings: [finding('intro', 'Does not specify upper bound.')] });
      case 5:
        assert.equal(data.issues[0].origin, 'judge');
        return reply({ proposals: [proposal('intro', finalEdit)] });
      case 6:
        return reply({ summary: 'Upper bound now stated.', findings: [],
          checks: [{ id: 'I2', status: 'fixed', evidence: 'The sentence explicitly states upper bound.' }] });
      default:
        return reply({ summary: 'Fully addressed.', findings: [], decision: 'approve' });
    }
  });
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'ready', result.detail);
  assert.equal(result.rounds.length, 3);
  assert.deepEqual(result.issues.map(({ state, origin }) => [state, origin]), [['fixed', 'check'], ['fixed', 'judge']]);
  assert.equal(await fs.readFile(filename, 'utf8'), original);
});

test('repeat drafts and invalid independent review are never forwarded to author approval', async (t) => {
  const a = await project(t);
  await a.add('intro', 'An old sentence.', 'Improve it.');
  const repeated = await runAutonomous(a, async ({ model }) => model.endsWith('writer') ?
    reply({ proposals: [proposal('intro', 'A new sentence.')] }) :
    reply({ summary: 'Still vague.', findings: [finding('intro')], checks: [] }));
  const stalled = await awaitAutonomous(a, repeated);
  assert.equal(stalled.status, 'stalled');
  assert.equal(stalled.issues[0].state, 'open');
  assert.equal((await listAnnotations(a.params)).annotations[0].status, 'open');

  const b = await project(t);
  await b.add('intro', 'An old sentence.', 'Improve it.');
  const invalid = await runAutonomous(b, async ({ model }) => model.endsWith('writer') ?
    reply({ proposals: [proposal('intro', 'A new sentence.')] }) : reply({ summary: 'An incomplete approval' }));
  const failed = await awaitAutonomous(b, invalid);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.calls, 3);
  assert.equal((await listAnnotations(b.params)).annotations[0].status, 'open');
});

test('two unresolved repairs stop on the affected annotation and leave the passed passage alone', async (t) => {
  const fixture = await project(t);
  await fixture.add('intro', 'An old sentence.', 'Explain the correction term.');
  await fixture.add('next', 'Next sentence.', 'Clarify the transition.');
  const revisedIntro = ['A correction term is used.', 'The method uses a correction term.', 'We use a correction term.'];
  let drafts = 0;
  const id = await runAutonomous(fixture, async ({ model }, prompt) => {
    assert.match(prompt, /禁止自造名词/);
    assert.match(prompt, /句式杂糅/);
    if (model.endsWith('writer')) {
      const accepted = drafts === 0 ? 'The next step uses this bound.' : 'An unnecessary rewrite.';
      return reply({ proposals: [proposal('intro', revisedIntro[drafts++]), proposal('next', accepted)] });
    }
    if (model.endsWith('reviewer')) {
      const data = JSON.parse(prompt.split('\n数据：').at(-1));
      assert.equal(data.candidate.find((item) => item.id === 'next').latex, 'The next step uses this bound.');
      return reply(drafts === 1 ? { checks: [], findings: [finding('intro')] } :
        { checks: [{ id: 'I1', status: 'open', evidence: 'The term is still undefined.' }], findings: [] });
    }
    assert.fail('A draft with an open issue must never be eligible for final approval');
  }, { annotationIds: ['intro', 'next'], options: { ...autonomousOptions, maxRounds: 5 } });
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'author', result.detail);
  assert.equal(drafts, 3);
  assert.deepEqual(result.guidance.map(({ id, before, reason, attempts }) => [id, before, reason, attempts]),
    [['intro', 'An old sentence.', 'repairLimit', 2]]);
  assert.equal(await fs.readFile(path.join(fixture.root, 'main.tex'), 'utf8'), fixture.files['main.tex']);
  assert.ok((await listAnnotations(fixture.params)).annotations.every(({ status }) => status === 'open'));
});

test('the TypeSafe gate requires an actual Jev response and independently passing scores', async () => {
  const context = { targets: [{ id: 'intro' }], locale: 'zh', styleChecks: [{ target: 'intro', quote: 'Original sample.' }] };
  const answer = (type, value) => ({ type, ...(type === 'choice' ? value : { noul: value }) });
  const response = { model: 'typesafe/jev-1.14', answers: {
    t1_decision: answer('choice', { choice: 'approve', confidence: 0.98 }),
    t1_technical: answer('noul', 0.96), t1_instructions: answer('noul', 0.97), t1_style: answer('noul', 0.98),
  } };
  const config = { key: 'fixture-key', timeoutMs: 1000, async fetchImpl(url, options) {
    assert.equal(url, 'https://www.dmxapi.cn/typesafe/v1/systemone');
    assert.equal(options.redirect, 'error');
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, 'jev-latest');
    assert.deepEqual(Object.keys(payload.questions).sort(), Object.keys(response.answers).sort());
    return Response.json(response);
  } };
  assert.equal((await judgeWriting(context, config)).decision, 'approve');
  response.answers.t1_style.noul = 0.73;
  const hold = await judgeWriting(context, config);
  assert.equal(hold.decision, 'author');
  assert.equal(hold.findings[0].area, 'style');
  response.answers.t1_decision.choice = 'revise';
  assert.equal((await judgeWriting(context, config)).decision, 'revise');
  response.model = 'gemini-test';
  await assert.rejects(judgeWriting(context, config), { code: 'AUTO_JUDGE_FORMAT' });
});

test('a passing review without a passing Jev decision stays out of the manuscript approval queue', async (t) => {
  const fixture = await project(t);
  await fixture.add('intro', 'An old sentence.', 'Improve it.');
  const generate = ({ model }) => {
    assert.ok(model === 'fixture-writer' || model === 'fixture-reviewer');
    return model === 'fixture-writer' ? reply({ proposals: [proposal('intro', 'A clearer sentence stands here.')] }) :
      reply({ summary: 'Reviewed with no findings.', checks: [], findings: [] });
  };
  const id = await runAutonomous(fixture, generate, undefined, (context, options) => judgeWriting(context, {
    ...options, key: 'fixture-key', fetchImpl: async () => Response.json({ model: 'typesafe/jev-1.14', answers: {
      t1_decision: { type: 'choice', choice: 'approve', confidence: 0.5 },
      t1_technical: { type: 'noul', noul: 0.9 },
      t1_instructions: { type: 'noul', noul: 0.85 },
      t1_style: { type: 'noul', noul: 0.73 },
    } }),
  }));
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'author', result.detail);
  assert.equal(result.calls, 3);
  assert.equal(result.models.judge.model, 'jev-latest');
  assert.equal(result.rounds[0].approved, false);
  assert.equal(result.guidance[0].id, 'intro');
  assert.equal(result.guidance[0].reason, 'judgeHold');
  assert.equal((await listAnnotations(fixture.params)).annotations[0].status, 'open');
  assert.equal(await fs.readFile(path.join(fixture.root, 'main.tex'), 'utf8'), fixture.files['main.tex']);
});

test('formal review retrieves theorem examples and the adjacent proof and stops if the boundary has no evidence', async (t) => {
  const fixture = await project(t);
  const before = 'Assume that the denominator is positive. At the boundary the same bound holds.';
  const after = 'Assume that the denominator is positive. The same bound holds at the boundary.';
  const filename = path.join(fixture.root, 'main.tex');
  const source = ['\\begin{theorem}', before, '\\end{theorem}', ...Array(22).fill(''),
    '\\begin{proof}', 'The first division requires a strictly positive denominator.', '\\end{proof}'].join('\n');
  await fs.writeFile(filename, source);
  await fixture.add('intro', before, 'Clarify the boundary.');
  const id = await runAutonomous(fixture, async ({ model }, prompt) => {
    const context = JSON.parse(prompt.split('\n数据：').at(-1));
    if (model.endsWith('writer')) {
      assert.equal(context.targets[0].genre, 'theorem');
      assert.equal(context.style.examples.intro[0].genre, 'theorem');
      return reply({ proposals: [proposal('intro', after)] });
    }
    assert.ok(model.endsWith('reviewer'));
    assert.ok(context.excerpts.some(({ text }) => text.includes('first division')));
    const quote = 'The same bound holds at the boundary.';
    const audit = Object.keys(context.theoremChecks).map((criterion) => ({ target: 'intro', criterion, quote,
      state: criterion === 'boundary' ? 'insufficient' : criterion === 'quantifiers' ? 'pass' : 'not_applicable',
      evidence: criterion === 'boundary' ? 'The division needs a positive denominator. The limit needs a separate argument.' : 'Only the scope of the assumption is relevant here.',
      source: 'main.tex', sourceQuote: 'The first division requires a strictly positive denominator.',
    }));
    return reply({ summary: 'Check the permissible value of the denominator.', checks: [], findings: [], audit });
  });
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'author', result.detail);
  assert.equal(result.calls, 2);
  assert.deepEqual(result.guidance[0].locations.map(({ quote, source }) => [quote, source]),
    [['The same bound holds at the boundary.', false]]);
  assert.equal(await fs.readFile(filename, 'utf8'), source);
});

test('rewriting an unrelated sentence cannot close a finding whose original fragment remains', async (t) => {
  const fixture = await project(t);
  const before = 'An old sentence. Next sentence.';
  const problemQuote = 'No input achieves the bound.';
  await fixture.add('intro', before, 'Keep the stated input scope.');
  let turn = 0;
  const id = await runAutonomous(fixture, async ({ model }) => {
    assert.ok(!model.endsWith('judge'));
    if (model.endsWith('writer')) {
      const trailing = ['We use a bound.', 'The bound is useful.', 'The bound gives the estimate.'];
      return reply({ proposals: [proposal('intro', problemQuote + ' ' + trailing[turn++])] });
    }
    if (turn === 1) return reply({ checks: [], findings: [{ ...finding('intro', 'Check the input quantifier.'), quote: problemQuote }] });
    return reply({ checks: [{ id: 'I1', status: 'fixed', evidence: 'Other sentence revised.' }], findings: [] });
  });
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'author', result.detail);
  assert.equal(turn, 3);
  assert.equal(result.issues[0].state, 'open');
  assert.equal(result.guidance[0].locations[0].quote, problemQuote);
  assert.equal(result.guidance[0].attempts, 2);
});

test('protected math allows a long display and repeated symbols but rejects reordered or altered expressions', async (t) => {
  const examples = [
    [String.raw`For $T_{\rm max}>0$, the bound is $\frac{a^2}{1-b}$ .`,
      String.raw`For $T_{\rm max}>0$, the bound by time $T_{\rm max}$ is \begin{equation*}\frac{a^2}{1-b}.\end{equation*}`, true],
    [String.raw`If $A$ holds, then $B$ holds.`, String.raw`If $B$ holds, then $A$ holds.`, false],
    [String.raw`If $A>0$, then $B$ holds.`, String.raw`If $A\ge 0$, then $B$ holds.`, false],
  ];
  for (const [before, after, needsReview] of examples) {
    const fixture = await project(t);
    await fs.writeFile(path.join(fixture.root, 'main.tex'), before);
    await fixture.add('intro', before, 'Improve the mathematical text.');
    let reviewed = false;
    const id = await runAutonomous(fixture, async ({ model }) => {
      if (model.endsWith('writer')) return reply({ proposals: [proposal('intro', after)] });
      if (model.endsWith('reviewer')) { reviewed = true; return reply({ checks: [], findings: [] }); }
      return reply({ decision: 'approve', summary: 'Passed.', findings: [] });
    }, { options: { ...autonomousOptions, maxRounds: 1 } });
    const result = await awaitAutonomous(fixture, id);
    assert.equal(reviewed, needsReview, result.detail ?? result.issues[0]?.problem);
    assert.equal(result.status, needsReview ? 'ready' : 'limit', result.detail);
  }
});

test('explicit author feedback persists per project and only applies to the chosen genre', async (t) => {
  const first = await project(t);
  const second = await project(t);
  const targets = [{ id: 'statement', section: ['Theorem 1'], before: 'Consider the system. Assume a fixed input.' },
    { id: 'assumption', section: ['Assumption 1'], before: 'Assume a fixed input.' }];
  const text = '保留正的信息阈值，用矩阵不等式区分满秩与达到阈值。';
  const [rule] = await writingFeedback(first.root, { action: 'save', scope: 'theorem', text });
  const firstStyle = await loadWritingStyle(first.root, targets, 'Review these passages.');
  assert.deepEqual(firstStyle.feedback.map(({ text: value, targets: ids }) => [value, ids]), [[text, ['statement']]]);
  assert.equal(firstStyle.examples.statement[0].genre, 'theorem');
  assert.equal((await loadWritingStyle(second.root, targets, 'Review.')).feedback.length, 0);
  assert.equal((await writingFeedback(first.root, { action: 'exclude', id: rule.id }))[0].enabled, false);
  assert.equal((await loadWritingStyle(first.root, targets, 'Review.')).feedback.length, 0);
  await writingFeedback(first.root, { action: 'exclude', id: rule.id });
  await writingFeedback(first.root, { action: 'save', scope: 'project', text, id: rule.id });
  assert.deepEqual((await loadWritingStyle(first.root, targets, 'Review.')).feedback[0].targets, ['statement', 'assumption']);
});

test('Jev independently checks the anchored theorem audit even when its overall verdict is positive', async () => {
  const context = { targets: [{ id: 'statement' }], locale: 'zh', audit: [{ target: 'statement', criterion: 'thresholds',
    state: 'pass', quote: 'No input achieves full-rank information.', source: 'main.tex', sourceQuote: 'The threshold is strictly positive.' }] };
  const result = await judgeWriting(context, { key: 'offline', timeoutMs: 1000, fetchImpl: async (_url, { body }) => {
    const payload = JSON.parse(body);
    assert.equal(payload.questions.t1_thresholds.type, 'noul');
    assert.equal(JSON.parse(payload.state).audit[0].sourceQuote, context.audit[0].sourceQuote);
    const answers = Object.fromEntries(Object.keys(payload.questions).map((key) => [key, key.endsWith('decision') ?
      { type: 'choice', choice: 'approve', confidence: 0.95 } : { type: 'noul', noul: key.endsWith('thresholds') ? 0.4 : 0.96 }]));
    return Response.json({ model: 'typesafe/jev-fixture', answers });
  } });
  assert.equal(result.decision, 'author');
  assert.equal(result.findings[0].quote, context.audit[0].quote);
});

test('if one author annotation changes, no part of the reviewed batch is published', async (t) => {
  const fixture = await project(t);
  await fixture.add('intro', 'An old sentence.', 'Clarify it.');
  await fixture.add('next', 'Next sentence.', 'Make it stronger.');
  const id = await runAutonomous(fixture, async ({ model }) => {
    if (model.endsWith('writer')) return reply({ proposals: [proposal('intro', 'A clear result.'), proposal('next', 'A clear transition.')] });
    if (model.endsWith('reviewer')) return reply({ summary: 'Clean.', checks: [], findings: [] });
    await fixture.add('next', 'Next sentence.', 'New author instructions.');
    return reply({ summary: 'Approved internally.', findings: [], decision: 'approve' });
  }, { annotationIds: ['intro', 'next'] });
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'conflict', result.detail);
  assert.deepEqual(result.review.submitted, []);
  assert.ok((await listAnnotations(fixture.params)).annotations.every(({ status }) => status === 'open'));
  assert.equal(await fs.readFile(path.join(fixture.root, 'main.tex'), 'utf8'), fixture.files['main.tex']);
});

test('stop cancels an active model request and rejects another run while the project is busy', async (t) => {
  const fixture = await project(t);
  await fixture.add('intro', 'An old sentence.', 'Clarify it.');
  let requestStarted;
  const started = new Promise((resolve) => { requestStarted = resolve; });
  const id = await runAutonomous(fixture, ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    requestStarted();
  }));
  await started;
  await assert.rejects(runAutonomous(fixture, () => assert.fail('Duplicate run')), { code: 'AUTO_BUSY' });
  assert.equal(stopAutonomousWriting(fixture.root, id), true);
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'cancelled');
  assert.equal((await listAnnotations(fixture.params)).annotations[0].status, 'open');
});

test('writing retries malformed output once and preserves LaTeX in a wrapped structured reply', async (t) => {
  const { root, params, add } = await project(t);
  const original = String.raw`Let $\theta$ satisfy \eqref{eq:bound}.`;
  const revised = String.raw`The parameter $\theta$ satisfies \eqref{eq:bound}.`;
  const source = path.join(root, 'main.tex');
  await fs.writeFile(source, original);
  await add('math', original, 'Make the subject explicit.');
  let calls = 0;
  const phases = [];
  const history = await writingTurn(root, { relPath: 'main.tex', prompt: 'Review the annotation' }, async (_input, context, { onResponse }) => {
    onResponse();
    if (++calls === 1) return { content: '{"reviews": [', model: 'stub' };
    assert.match(context, /上一次响应格式无效/);
    const json = reply({ response: 'Clarified the subject.', reviews: [review('math', original, revised)] }).content;
    return { content: 'Review result below.\n' + String.fromCharCode(96).repeat(3) + 'json\n' + json + '\n' +
      String.fromCharCode(96).repeat(3), model: 'stub' };
  }, (event) => {
    if (event.type === 'writingProgress') phases.push(event.phase);
  });
  assert.equal(calls, 2);
  assert.deepEqual(phases, ['reading', 'generating', 'receiving', 'format', 'receiving', 'preparing']);
  assert.ok(history.messages.at(-1).elapsedMs > 0);
  assert.equal(history.messages.at(-1).review.submitted.length, 1);
  assert.equal((await listAnnotations(params)).annotations[0].aiResponse.proposedLatex, revised);
  assert.equal(await fs.readFile(source, 'utf8'), original);
});

test('re-review binds exact source locally and excludes failed user turns from the model request', async (t) => {
  const { root, params, add } = await project(t);
  const original = String.raw`For $\theta\in\Theta$, the error in \eqref{eq:state} decays uniformly.`;
  const replacement = String.raw`The error in \eqref{eq:state} decays uniformly over $\theta\in\Theta$.`;
  const source = 'The nominal controller is fixed. ' + original + '\n';
  await fs.writeFile(path.join(root, 'main.tex'), source);
  await add('assumption', original, 'Keep the preceding sentence and revise only the annotated line.');
  const prompt = 'Show how to rephrase this sentence.';
  const messages = ['failed-first', 'failed-second'].map((id) => ({ id, role: 'user', content: prompt, at: 1 }));
  await fs.writeFile(path.join(root, '.paperthink', 'writing.json'), JSON.stringify({
    v: 1, active: 'prior-session', sessions: [{ id: 'prior-session', title: 'Prior session', at: 1, messages }],
  }));

  let calls = 0;
  const result = await writingTurn(root, { relPath: 'main.tex', sessionId: 'prior-session', prompt,
    context: { sectionText: 'Unneeded stale rendered copy' } }, async (payload, context) => {
    assert.deepEqual(payload.messages, [{ role: 'user', content: prompt }]);
    assert.equal(payload.context.sectionText, undefined);
    assert.equal(payload.finalReview, true);
    assert.ok(context.includes('"sourceLatex":' + JSON.stringify(original)));
    if (++calls === 1) return reply({ response: 'A summary without any edits.' });
    return reply({ reviews: [{ id: 'assumption', decision: 'modified', reply: 'Reordered the sentence.', proposedLatex: replacement }] });
  });
  assert.equal(calls, 2);
  assert.equal(result.messages.at(-1).content, 'Reordered the sentence.');
  assert.equal(result.messages.at(-1).review.submitted.length, 1);
  const reviewNote = (await listAnnotations(params)).annotations[0];
  assert.equal(reviewNote.aiResponse.originalLatex, original);
  assert.equal(reviewNote.aiResponse.proposedLatex, replacement);
  assert.equal(await fs.readFile(path.join(root, 'main.tex'), 'utf8'), source);
});

test('manual and automatic follow-ups build on the latest archived draft while approval replaces the original TeX', async (t) => {
  const fixture = await project(t);
  const { root, params, files, add } = fixture;
  const source = 'An old sentence.';
  const first = 'The parameter estimate uses measurements collected during the experiment.';
  const second = 'The parameter estimate uses measurements collected during the calibration experiment.';
  const third = 'The parameter estimate uses measurements collected during the calibration experiment. The remaining data are reserved for validation.';
  await add('intro', source, 'Explain the provenance of the data.');
  let session = await writingTurn(root, { relPath: 'main.tex', prompt: 'First pass' }, async () =>
    reply({ reviews: [review('intro', source, first)] }));
  await add('intro', source, 'Specify that this was the calibration experiment.');
  const pending = (await listAnnotations(params)).annotations[0];
  assert.equal(pending.revisionBase.latex, first);
  assert.equal(pending.aiResponse, undefined);
  await assert.rejects(applyAnnotationPatch({ ...params, id: 'intro' }), { code: 'NO_PATCH' });
  session = await writingTurn(root, { relPath: 'main.tex', sessionId: session.sessionId, prompt: 'Address the follow-up' }, async (_input, system) => {
    assert.ok(system.includes('"revisionBase":{"latex":' + JSON.stringify(first)));
    assert.ok(system.includes('"sourceLatex":' + JSON.stringify(source)));
    return reply({ reviews: [review('intro', first, second)] });
  });
  assert.equal(session.messages.at(-1).review.submitted.length, 1);
  const revised = (await listAnnotations(params)).annotations[0];
  assert.equal(revised.aiResponse.originalLatex, source);
  assert.equal(revised.aiResponse.proposedLatex, second);
  await add('intro', source, 'Also state what the remaining data are for.');
  const id = await runAutonomous(fixture, async ({ model }, system) => {
    const data = JSON.parse(system.split('\n数据：').at(-1));
    assert.equal(data.targets[0].before, source);
    assert.equal(data.targets[0].revisionBase.latex, second);
    if (model === 'fixture-judge') return reply({ decision: 'approve', findings: [] });
    return model.endsWith('writer') ? reply({ proposals: [proposal('intro', third)] }) : reply({ checks: [], findings: [] });
  });
  const result = await awaitAutonomous(fixture, id);
  assert.equal(result.status, 'ready', result.detail);
  assert.equal(await fs.readFile(path.join(root, 'main.tex'), 'utf8'), files['main.tex']);
  await applyAnnotationPatch({ ...params, id: 'intro' });
  assert.equal(await fs.readFile(path.join(root, 'main.tex'), 'utf8'), files['main.tex'].replace(source, third));
});

test('writing reads the original notes, submits replies to their IDs, and waits for annotation approval', async (t) => {
  const { root, params, files, add } = await project(t);
  await add('intro', 'An old sentence.', 'Give more detail.');
  await add('method', 'Method before.', 'Describe the bound.', 'methods.tex');
  assert.deepEqual(await writingHistory(root), { sessionId: '', messages: [], sessions: [] });
  const request = { relPath: 'main.tex', prompt: 'Preserve the formal claims.', turnId: 'turn-1' };
  const history = await writingTurn(root, request, async (payload, context) => {
    assert.match(context, /Give more detail/);
    assert.match(context, /Describe the bound/);
    assert.match(context, /Method before/);
    assert.match(payload.messages.at(-1).content, /Preserve/);
    assert.ok(!context.includes('private fixture'));
    return reply({ response: 'Two suggestions', reviews: [
      review('intro', 'An old sentence.', 'A revised sentence.'),
      review('method', 'Method before.', 'Method preserves the stated bound.'),
    ] });
  });
  const { submitted } = history.messages.at(-1).review;
  assert.deepEqual(submitted.map(({ id }) => id), ['intro', 'method']);
  assert.deepEqual((await listAnnotations(params)).annotations.map(({ status }) => status), ['replied', 'replied']);
  for (const [file, text] of Object.entries(files)) assert.equal(await fs.readFile(path.join(root, file), 'utf8'), text);
  const accepted = await applyAnnotationPatch({ ...params, id: 'method' });
  assert.match(await fs.readFile(path.join(root, 'methods.tex'), 'utf8'), /stated bound/);
  assert.equal(await fs.readFile(path.join(root, accepted.backupPath), 'utf8'), files['methods.tex']);
  assert.deepEqual(await writingTurn(root, { ...request, sessionId: history.sessionId }, () => assert.fail('Duplicate request')), history);
  assert.equal((await writingSession(root, '')).messages.length, 0);
  assert.deepEqual(await writingSession(root, history.sessionId), history);
});

test('equation notes bind the original math environment and leave adjacent text out of the patch', async (t) => {
  const { root, params } = await project(t);
  const before = [
    '\\begin{align}', '  \\vect{x} &= a \\\\ % preserve this comment',
    '  y &= b \\label{eq:bound}', '\\end{align}',
  ].join('\n');
  const after = before.replace('y &= b', 'y &= b+c');
  const methods = path.join(root, 'methods.tex');
  const source = 'Before the formula.\n' + before + '\nAfter the formula.\n';
  await fs.writeFile(methods, source.replace(/\n/g, '\r\n'));
  await fs.writeFile(path.join(root, 'main.tex'), [
    '\\documentclass{article}', '\\usepackage{amsmath}', '\\newcommand{\\vect}[1]{\\mathbf{#1}}',
    '\\begin{document}', '\\input{methods}', '\\end{document}',
  ].join('\n'));
  const doc = await parseDocument({ root, relPath: 'main.tex' });
  const equation = doc.rootBlocks.find((block) => block.t === 'eq');
  assert.equal(equation.sourceLatex, before);
  assert.equal(equation.file, 'methods.tex');
  assert.equal(equation.line, 2);
  await saveAnnotation({ ...params, annotation: {
    id: 'bound', blockId: equation.id, kind: 'equation', quote: equation.sourceLatex, file: equation.file,
    line: equation.line, note: 'Include c in the second line.',
  } });
  const session = await writingTurn(root, { relPath: 'main.tex', prompt: 'Review the equation.' }, (_payload, context) => {
    assert.match(context, /"kind":"equation"/);
    return reply({ response: 'Updated the second line.', reviews: [review('bound', undefined, after)] });
  });
  assert.equal(session.messages.at(-1).review.submitted[0].id, 'bound');
  assert.equal(await fs.readFile(methods, 'utf8'), source.replace(/\n/g, '\r\n'));
  await assert.rejects(applyAnnotationPatch({ ...params, id: 'bound', proposedLatex: after + '\nUnrelated prose.' }), { code: 'WRITING_ANCHOR' });
  assert.equal(await fs.readFile(methods, 'utf8'), source.replace(/\n/g, '\r\n'));
  await applyAnnotationPatch({ ...params, id: 'bound' });
  assert.equal(await fs.readFile(methods, 'utf8'), source.replace(before, after).replace(/\n/g, '\r\n'));
  await revertAnnotationPatch({ ...params, id: 'bound' });
  assert.equal(await fs.readFile(methods, 'utf8'), source.replace(/\n/g, '\r\n'));
});

test('changed notes and changed source are left open while valid independent replies are submitted', async (t) => {
  const { root, params, add } = await project(t);
  await add('intro', 'An old sentence.', 'First instruction.');
  await add('next', 'Next sentence.', 'Change the phrasing.');
  await add('method', 'Method before.', 'Describe the bound.', 'methods.tex');
  const history = await writingTurn(root, { relPath: 'main.tex', prompt: 'Work from the notes' }, async () => {
    await add('intro', 'An old sentence.', 'New author instruction.');
    await fs.writeFile(path.join(root, 'methods.tex'), 'Method before.\nAn external edit.\n');
    return reply({ response: 'Review results', reviews: [
      review('intro', 'An old sentence.', 'Should not apply.'),
      review('next', 'Next sentence.', 'A clear transition.'),
      review('method', 'Method before.', 'Should not apply either.'),
    ] });
  });
  const result = history.messages.at(-1).review;
  assert.deepEqual(result.submitted.map(({ id }) => id), ['next']);
  assert.deepEqual(result.skipped.map(({ id }) => id), ['intro', 'method']);
  const state = await listAnnotations(params);
  assert.equal(state.annotations.find(({ id }) => id === 'intro').note, 'New author instruction.');
  assert.equal(state.annotations.find(({ id }) => id === 'method').status, 'open');
});

test('a proposal for another sentence or an unselected annotation cannot be published', async (t) => {
  const { root, params, add } = await project(t);
  await add('intro', 'An old sentence.', 'Clarify this line.');
  await add('next', 'Next sentence.', 'A separate instruction.');
  const history = await writingTurn(root, { relPath: 'main.tex', prompt: 'Review one', annotationIds: ['intro'] },
    async () => reply({ response: 'Improper scope', reviews: [
      review('intro', 'Next sentence.', 'Wrong source anchor.'),
      review('next', 'Next sentence.', 'Unselected target.'),
    ] }));
  assert.equal(history.messages.at(-1).review.submitted.length, 0);
  assert.match(history.messages.at(-1).review.skipped[0].reason, /原文范围/);
  assert.ok((await listAnnotations(params)).annotations.every(({ status }) => status === 'open'));
});

test('citations may render as numbers, but repeated source sentences remain unapproved', async (t) => {
  const { root, params, add } = await project(t);
  await fs.writeFile(path.join(root, 'main.tex'), 'The error is $e$~\\cite{smith}. Repeat here. Repeat here.\n');
  await add('citation', 'The error is $e$ [1].', 'Clarify the notation.');
  await add('duplicate', 'Repeat here.', 'Clarify this occurrence.');
  const history = await writingTurn(root, { relPath: 'main.tex', prompt: 'Follow the notes' }, async () =>
    reply({ response: 'Review', reviews: [
      review('citation', 'The error is $e$~\\cite{smith}.', 'The tracking error is denoted by $e$~\\cite{smith}.'),
      review('duplicate', 'Repeat here.', 'Wrong location possible.'),
    ] }));
  assert.deepEqual(history.messages.at(-1).review.submitted.map(({ id }) => id), ['citation']);
  assert.equal((await listAnnotations(params)).annotations.find(({ id }) => id === 'duplicate').status, 'open');
});

test('an author can approve and undo a deletion as a normal annotation review', async (t) => {
  const { root, params, add } = await project(t);
  const texFile = path.join(root, 'main.tex');
  const deleted = String.raw`The redundant bound in \eqref{eq:bound} is $e^2$~\cite{smith}.`;
  const quote = 'The redundant bound in (2) is $e^2$ [1].';
  const preceding = 'The observation window sets the horizon.';
  const following = 'To evaluate excitation effectiveness, predict the response for each candidate input.';
  const source = `${preceding} ${deleted}\r\n\r\n${following}\r\n`;
  await fs.writeFile(texFile, source);
  await add('intro', quote, 'Delete this sentence.');
  await add('next', following, 'Check this separate sentence.');
  await writingTurn(root, { relPath: 'main.tex', prompt: 'Follow the note' }, async (_, prompt) => {
    assert.match(prompt, /直接建议删除本句/);
    assert.match(prompt, /禁止自造名词/);
    assert.match(prompt, /句式杂糅/);
    return reply({ response: 'Suggest deletion', reviews: [review('intro', deleted, '')] });
  });
  const deletedMarker = async () => JSON.parse(await fs.readFile(path.join(root,'.paperthink','history','review-cases.json'),'utf8'))
    .cases.find(row=>row.annotationId==='intro').rounds[0].targetDeleted;
  assert.equal((await listAnnotations(params)).annotations.find(row=>row.id==='intro').proposedDeletion,true);
  assert.equal(await fs.readFile(texFile, 'utf8'), source);
  const { annotation } = await applyAnnotationPatch({ ...params, id: 'intro' });
  assert.equal(annotation.status, 'applied');
  assert.equal(annotation.targetDeleted, true);
  assert.equal(await deletedMarker(),true);
  assert.equal(await fs.readFile(texFile, 'utf8'), source.replace(deleted, ''));
  const { annotations } = await listAnnotations(params);
  const applied = annotations.find(({ id }) => id === 'intro');
  assert.equal(applied.targetDeleted, true);
  assert.ok(applied.approval.appliedProposed.includes(following));
  assert.equal(annotations.find(({ id }) => id === 'next').status, 'open');
  await revertAnnotationPatch({ ...params, id: 'intro' });
  assert.equal(await fs.readFile(texFile, 'utf8'), source);
  const reverted = (await listAnnotations(params)).annotations.find(({ id }) => id === 'intro');
  assert.equal(reverted.status, 'replied');
  assert.equal(reverted.targetDeleted, undefined);
  await add('intro', quote, 'Reconsider the deletion.');
  const pending = (await listAnnotations(params)).annotations.find(({ id }) => id === 'intro');
  assert.equal(pending.revisionBase.latex, '', 'the preserved neighboring text is not the previous draft');
  await add('intro', quote, '');

  const shortened = deleted.replace('redundant ', '');
  const replacement = reverted.aiResponse.originalLatex.replace(deleted, shortened);
  const edited = await applyAnnotationPatch({ ...params, id: 'intro', proposedLatex: replacement });
  assert.equal(edited.annotation.targetDeleted, undefined);
  assert.equal(await deletedMarker(),false);
  assert.equal(await fs.readFile(texFile, 'utf8'), source.replace(deleted, shortened));
});

test('a writing request without annotations leaves project files untouched', async (t) => {
  const { root } = await project(t);
  await assert.rejects(writingTurn(root, { relPath: 'main.tex', prompt: 'Rewrite everything' }, () => assert.fail('Model called')),
    { code: 'WRITING_NO_NOTES' });
  assert.equal((await writingHistory(root)).messages.length, 0);
});

const termEvidence={term:'gain',field:'control',samples:[{id:'E1',title:'Feedback',venue:'Test',
  excerpt:'A fixed gain is used.',locator:{itemId:'local-only-id',page:1}}]};
const usageChecks=[{id:'E1',relation:'same',reason:'Same role.'}];

async function assertEvidence(input,system) {
  const {buildChatMessages}=await import('../lib/host/chat.js');
  const {messages}=await buildChatMessages(input,{},system);
  assert.match(system,/usageChecks/);
  assert.match(messages.at(-1).content,/A fixed gain is used/);
  assert.doesNotMatch(JSON.stringify(messages),/local-only-id/);
  return messages.at(-1).content;
}

test('manual writing receives the selected rhetorical focus and records the source, not the passage',async t=>{
  const {root,add}=await project(t);
  await add('intro','An old sentence.','Explain gain.');
  const prior={relation:'different',reason:'Old context',advice:'Start with conditions.'};
  const result=await writingTurn(root,{relPath:'main.tex',prompt:'Revise.',termEvidence:{...termEvidence,aspect:'argument',prior}},async(input,system)=>{
    assert.match(await assertEvidence(input,system),/Start with conditions/);
    assert.match(system,/usageEvidence\.prior/);
    assert.match(system,/论证方式/);
    assert.doesNotMatch(system,/仅作术语用法样本/);
    return reply({response:'Done.',reviews:[review('intro','An old sentence.','Set the gain.')],usageChecks});
  });
  assert.equal(result.messages.at(-1).termReport.aspect,'argument');
  assert.doesNotMatch(JSON.stringify(await writingHistory(root)),/A fixed gain is used|Start with conditions|Old context/);
});

test('manual writing checks evidence after a long prompt and stores only the report',async t=>{
  const {root,add}=await project(t);
  await add('intro','An old sentence.','Explain gain.');
  let calls=0;
  const result=await writingTurn(root,{relPath:'main.tex',prompt:'a'.repeat(4000),termEvidence},async(input,system,{responseSchema})=>{
    assert.ok(responseSchema.properties.usageChecks);
    if(input.finalReview) assert.ok(responseSchema.required.includes('usageChecks'));
    await assertEvidence(input,system);
    return reply({response:'Done.',reviews:[review('intro','An old sentence.','Set the gain.')],
      usageChecks:++calls===1?[]:usageChecks});
  });
  assert.equal(calls,2);
  assert.equal(result.messages.at(-1).termReport.items[0].locator.page,1);
  assert.doesNotMatch(JSON.stringify(await writingHistory(root)),/A fixed gain is used/);
});

test('writer and independent reviewer check the same source separately and judge receives no excerpts',async t=>{
  const fixture=await project(t);
  await fixture.add('intro','An old sentence.','Explain gain.');
  const id=await runAutonomous(fixture,async(input,system,request)=>{
    if(input.model==='fixture-judge'){
      assert.doesNotMatch(system,/usageEvidence|local-only-id|A fixed gain is used|Earlier analysis/);
      assert.doesNotMatch(JSON.stringify(input),/Earlier analysis/);
      return reply({summary:'OK.',decision:'approve',findings:[]});
    }
    assert.match(await assertEvidence(input,system),/Earlier analysis/);
    assert.match(system,/段落组织/);
    assert.ok(request.responseSchema.required.includes('usageChecks'));
    if(input.model==='fixture-writer')
      return reply({summary:'Changed.',proposals:[proposal('intro','Set the gain.')],usageChecks});
    assert.doesNotMatch(system,/Same role/);
    return reply({summary:'OK.',checks:[],findings:[],usageChecks:[{id:'E1',relation:'uncertain',reason:'Missing context.'}]});
  },{termEvidence:{...termEvidence,aspect:'paragraph',prior:{relation:'usage',reason:'Earlier analysis'}}});
  const run=await awaitAutonomous(fixture,id);
  assert.equal(run.status,'ready',run.detail);
  assert.equal(run.rounds[0].writer.termReport.aspect,'paragraph');
  assert.equal(run.rounds[0].reviewer.termReport.aspect,'paragraph');
  assert.equal(run.rounds[0].writer.termReport.items[0].relation,'same');
  assert.equal(run.rounds[0].reviewer.termReport.items[0].relation,'uncertain');
  assert.doesNotMatch(JSON.stringify(run),/A fixed gain is used|Earlier analysis/);
});

test('a reviewer who does not check the chosen paper cannot advance to final review',async t=>{
  const fixture=await project(t);
  await fixture.add('intro','An old sentence.','Explain gain.');
  const roles=[];
  const id=await runAutonomous(fixture,async input=>{
    roles.push(input.model);
    return input.model==='fixture-writer' ?
      reply({summary:'Changed.',proposals:[proposal('intro','Set the gain.')],usageChecks}) :
      reply({summary:'No problems.',checks:[],findings:[]});
  },{termEvidence});
  const run=await awaitAutonomous(fixture,id);
  assert.equal(run.status,'failed');
  assert.deepEqual(roles,['fixture-writer','fixture-reviewer','fixture-reviewer']);
  assert.equal((await listAnnotations(fixture.params)).annotations[0].status,'open');
  assert.equal(await fs.readFile(path.join(fixture.root,'main.tex'),'utf8'),fixture.files['main.tex']);
});

test('selected expressions stay in one writing turn and their locators survive in history',async t=>{
  const {buildChatMessages}=await import('../lib/host/chat.js');
  const {root,add}=await project(t);
  await add('intro','An old sentence.','Improve wording');
  const example={id:'local-hidden',title:'Example Paper',page:4,endPage:4,quote:'example quote',note:'not sent'};
  const result=await writingTurn(root,{relPath:'main.tex',prompt:'Improve wording',expressions:[example]},async (payload,system)=>{
    assert.match(system,/不照搬原句/);
    const {messages}=await buildChatMessages(payload,{},system);
    assert.match(messages.at(-1).content,/example quote/);
    assert.doesNotMatch(JSON.stringify(messages),/not sent|local-hidden/);
    assert.doesNotMatch(JSON.stringify((await buildChatMessages(payload,{})).messages),/example quote/);
    return reply({reviews:[review('intro','An old sentence.','A better sentence.')]});
  });
  assert.deepEqual(result.messages.at(-1).expressionSources,[{id:'local-hidden',title:'Example Paper',page:4,endPage:4}]);
  assert.doesNotMatch(JSON.stringify(await writingHistory(root)),/example quote|not sent/);
});

test('opt-in personal rules span papers and independent review checks candidate quotes',async t=>{
  const first=await project(t),other=await project(t);
  const text='保留作者明确定义的技术术语。';
  const [rule]=await writingFeedback(first.root,{action:'save',text,scope:'project',audit:true},true);
  t.after(()=>writingFeedback(first.root,{action:'remove',id:rule.id},true));
  const targets=[{id:'intro',before:'An old sentence.'}];
  assert.equal((await writingFeedback(other.root)).length,0);
  const style=await loadWritingStyle(other.root,targets,'Review.');
  assert.equal(style.feedback[0].source,'personal');
  assert.equal(style.feedback[0].audit,true);
  await other.add('intro','An old sentence.','Improve the prose.');
  let reviews=0;
  const id=await runAutonomous(other,async({model},system,request)=>{
    if(model.endsWith('writer'))return reply({proposals:[proposal('intro','The controller tracks the reference.')]});
    assert.ok(model.endsWith('reviewer'));
    assert.ok(request.responseSchema.required.includes('ruleChecks'));
    assert.ok(system.includes(text));
    reviews++;
    return reply({checks:[],findings:[],ruleChecks:[{rule:'R1',target:'intro',state:'insufficient',
      evidence:'The definition is missing.',quote:reviews===1?'fabricated phrase':'The controller'}]});
  });
  const result=await awaitAutonomous(other,id);
  assert.equal(reviews,2);
  assert.equal(result.status,'author',result.detail);
  assert.equal(result.rounds[0].ruleChecks[0].quote,'The controller');
  assert.equal(result.rounds[0].ruleChecks[0].rule,text);
  await writingFeedback(first.root,{action:'exclude',id:rule.id},true);
  assert.equal((await loadWritingStyle(other.root,targets,'Review.')).feedback.length,0);
});
