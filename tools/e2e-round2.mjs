/**
 * Round-2 acceptance against the LIVE plugin and the user's real paper project.
 *
 *   node tools/e2e-round2.mjs                      # auto-detect DSH host base
 *   node tools/e2e-round2.mjs --base http://127.0.0.1:60663
 *   node tools/e2e-round2.mjs --no-ai              # skip the paid chat smoke test
 *   node tools/e2e-round2.mjs --root "/path/to/your-paper"
 *
 * Read-only towards the user's paper (except the plugin's own normal
 * .paperthink translation cache, which is left as-is). Exits non-zero on failure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { detectPaperThinkBase } from './lib/base.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const ROOT = opt('--root', process.env.PAPERREAD_TEST_PAPER || path.resolve('fixtures/paper-c'));
const REL = opt('--rel', 'main.tex');
const USE_AI = !args.includes('--no-ai');
let BASE = opt('--base', null);

const results = [];
let failures = 0;
let skips = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  —  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}
function skip(name, reason) {
  results.push({ name, ok: true, skipped: true });
  skips++;
  console.log(`SKIP  ${name}  —  ${reason}`);
}

async function rpc(method, params = {}) {
  const res = await fetch(`${BASE}/paperread/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, params }),
    signal: AbortSignal.timeout(240_000),
  });
  const payload = await res.json();
  if (!payload || payload.ok !== true) {
    const err = new Error(`${method}: ${payload && payload.error ? payload.error.message : 'failed'}`);
    err.code = payload && payload.error ? payload.error.code : 'RPC_FAILED';
    throw err;
  }
  return payload.data;
}

function flatten(doc) {
  const blocks = [];
  const sections = [];
  const push = (list) => {
    for (const b of list || []) {
      blocks.push(b);
      if (b.t === 'theorem') push(b.blocks);
      if (b.t === 'list') for (const item of b.items || []) if (item.blocks) push(item.blocks);
    }
  };
  push(doc.rootBlocks);
  const walk = (list) => {
    for (const s of list || []) {
      sections.push(s);
      push(s.blocks);
      walk(s.children);
    }
  };
  walk(doc.sections);
  return { blocks, sections };
}

function runsText(runs, n = 400) {
  if (!Array.isArray(runs)) {
    if (runs && Array.isArray(runs.name)) return runsText(runs.name, n);
    return String((runs && runs.v) || '');
  }
  return runs.map((r) => (r.v !== undefined ? r.v : r.tex !== undefined ? `$${r.tex}$` : r.text !== undefined ? r.text : '')).join('').replace(/\s+/g, ' ').slice(0, n);
}
function authorNames(meta) {
  const entries = Array.isArray(meta.authors) ? meta.authors : [];
  if (entries.length) return entries.map((e) => runsText((e && e.name) || e, 80));
  return [runsText(meta.author || [], 120)];
}

async function streamChat(payload) {
  const res = await fetch(`${BASE}/paperread/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`chat HTTP ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let frames = 0;
  let done = null;
  let error = null;
  for (;;) {
    const { value, done: eof } = await reader.read();
    if (eof) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let frame;
      try {
        frame = JSON.parse(line);
      } catch {
        continue;
      }
      frames++;
      if (frame.type === 'delta' && frame.text) content += frame.text;
      else if (frame.type === 'done') done = frame;
      else if (frame.type === 'error') error = frame.message;
    }
  }
  return { content, frames, done, error };
}

async function pollJob(jobId, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  let since = 0;
  const out = [];
  let last = null;
  while (Date.now() < deadline) {
    last = await rpc('translatePoll', { jobId, since });
    if (Array.isArray(last.results) && last.results.length) out.push(...last.results);
    since = typeof last.since === 'number' ? last.since : out.length;
    if (last.state !== 'running') return { state: last.state, results: out, errors: last.errors || [] };
    await new Promise((r) => setTimeout(r, 600));
  }
  return { state: 'timeout', results: out, errors: [{ message: 'timeout' }] };
}

async function main() {
  BASE = (BASE || (await detectPaperThinkBase())).replace(/\/$/, '');
  console.log(`Round-2 acceptance — base ${BASE}`);
  console.log(`paper: ${path.join(ROOT, REL)}`);

  console.log('\n=== 1. host/version ===');
  const ping = await rpc('ping');
  check('ping', ping && ping.ok === true, ping && ping.version);
  const debug = await rpc('debugState');
  check('host round-2 deployed (hostRev r3)', debug.hostRev === 'r3', debug.hostRev);
  const mounted = (debug.reports || []).filter((r) => r.kind === 'apply-ok');
  check('client half mounted in live page', mounted.length > 0, `${mounted.length} mounts`);
  const clientErrors = (debug.reports || []).filter((r) => /error|crash|rejection/i.test(r.kind));
  check('no client error reports', clientErrors.length === 0, clientErrors.slice(-2));

  console.log('\n=== 2. real paper document ===');
  const loaded = await rpc('loadDocument', { projectRoot: ROOT, relPath: REL });
  const doc = loaded.doc;
  const { blocks, sections } = flatten(doc);
  const titleText = runsText(doc.meta.title, 200);
  const intro = sections.find((s) => s.number === '1' || /introduction/i.test(s.title || ''));
  const introParagraphs = intro ? intro.blocks.filter((b) => b.t === 'p') : [];
  const algorithmBlocks = blocks.filter((b) => b.t === 'algorithm');
  const figureBlocks = blocks.filter((b) => b.t === 'figure');
  const eqBlocks = blocks.filter((b) => b.t === 'eq');
  const refs = blocks.flatMap((b) => (b.runs || []).concat(b.captionRuns || []).filter((r) => r.k === 'ref'));
  const unresolved = refs.filter((r) => !r.text || r.text === '??');

  check('title parsed from frontmatter', /Active Excitation/i.test(titleText), titleText.slice(0, 90));
  check('abstract parsed', !!(doc.meta.abstract && doc.meta.abstract.blocks.length), doc.meta.abstract ? doc.meta.abstract.blocks.length : 0);
  check('keywords parsed', /adaptive control/i.test(runsText(doc.meta.keywords, 200)), runsText(doc.meta.keywords, 80));
  check('authors parsed', authorNames(doc.meta).some((n) => /Dechao|Gao/i.test(n)), authorNames(doc.meta));
  check('paragraphs split (Introduction >= 8)', introParagraphs.length >= 8, introParagraphs.length);
  check('no frontmatter raw block', !blocks.some((b) => b.t === 'raw' && /frontmatter/i.test(String(b.env || ''))));
  check('algorithm block parsed/numbered', algorithmBlocks.length >= 1 && !!algorithmBlocks[0].numberText, algorithmBlocks.map((b) => b.numberText));
  check('algorithm steps parsed', !!(algorithmBlocks[0] && (algorithmBlocks[0].steps || []).length >= 5), algorithmBlocks[0] ? algorithmBlocks[0].steps.length : 0);
  check('algorithm label registered', !!doc.labels['alg:directional_excitation'], doc.labels['alg:directional_excitation'] || null);
  check('no unresolved refs (no "??")', unresolved.length === 0, unresolved.length);
  check('no missing-label warnings', !(doc.warnings || []).some((w) => /未找到引用标签/.test(w)), doc.warnings);
  check('equations present + numbered', eqBlocks.length >= 60 && eqBlocks.filter((b) => (b.items || []).some((i) => i.numberText)).length >= 25, eqBlocks.filter((b) => (b.items || []).some((i) => i.numberText)).length);
  check('bibliography parsed', !!(doc.bib && doc.bib.items.length >= 30), doc.bib ? doc.bib.items.length : 0);

  console.log('\n=== 3. PDF figures materialized ===');
  const images = figureBlocks.flatMap((b) => (b.images || []).map((i) => ({ ...i, block: b.id })));
  const pdfImages = images.filter((i) => i.pdfRel);
  check('figure blocks parsed', figureBlocks.length >= 3, figureBlocks.length);
  check('pdf figure nodes carry pdfRel', pdfImages.length >= 2, pdfImages.map((i) => i.pdfRel));
  const converted = pdfImages.filter((i) => i.converted && /\.png|\.jpg|\.jpeg|\.webp|\.svg/i.test(String(i.src || '')));
  check('pdf figures materialized to raster', converted.length >= 2, converted.map((i) => String(i.src).slice(0, 60)));
  if (converted.length) {
    const res = await fetch(`${BASE}${converted[0].src}`);
    check('materialized figure served as image', res.ok && String(res.headers.get('content-type') || '').startsWith('image/'), `${res.status} ${res.headers.get('content-type')}`);
  }
  const pdfHref = images.find((i) => i.pdfHref && !i.converted) || converted.find((i) => i.pdfHref);
  if (pdfHref) {
    const res = await fetch(`${BASE}${pdfHref.pdfHref}`);
    check('raw pdf asset route works', res.ok && res.headers.get('content-type') === 'application/pdf', `${res.status} ${res.headers.get('content-type')}`);
  } else {
    skip('raw pdf asset route works', 'no pdfHref present');
  }

  console.log('\n=== 4. math rendering RPC (for chat answers) ===');
  const math = await rpc('renderMath', { items: [{ tex: '\\varepsilon_R', display: false }, { tex: 'x^2+y^2=\\gamma', display: true }] });
  check('renderMath returns katex html', Array.isArray(math.items) && math.items.length === 2 && math.items.every((i) => i.ok && /katex/i.test(i.html)), math.items && math.items.map((i) => (i.html || '').length));

  console.log('\n=== 5. chat config + streaming ===');
  const settings = await rpc('getSettings');
  check('settings expose chatModel', typeof settings.chatModel === 'string' && settings.chatModel.length > 0, settings.chatModel);
  const chatConfig = await rpc('chatConfig');
  check('chatConfig lists models', Array.isArray(chatConfig.models) && chatConfig.models.length >= 1, chatConfig.models && chatConfig.models.map((m) => m.id));
  check('chatConfig reports api key', chatConfig.hasApiKey === true, chatConfig.keySource);
  if (USE_AI && chatConfig.hasApiKey && chatConfig.models.length) {
    const firstPara = blocks.find((b) => b.t === 'p' && b.sentences && b.sentences.length);
    const selection = firstPara ? firstPara.sentences.slice(0, 1).map((s) => s.text).join(' ') : '';
    const sectionPath = intro ? [intro.number, intro.title] : [];
    const t0 = Date.now();
    const streamed = await streamChat({
      model: chatConfig.defaultModel,
      messages: [{ role: 'user', content: '用一句话解释我选中的这句话在论文里的作用，并指出它属于哪一节。' }],
      context: {
        projectRoot: ROOT,
        relPath: REL,
        title: titleText,
        outline: sections.map((s) => `${s.number || ''} ${s.title}`).join(' | '),
        sectionPath,
        sectionText: intro ? introParagraphs.slice(0, 2).map((b) => runsText(b.runs, 500)).join('\n') : '',
        selection,
        selectionMeta: { sectionPath, line: firstPara ? firstPara.line : 1, blockIds: firstPara ? [firstPara.id] : [] },
      },
    });
    const elapsed = Date.now() - t0;
    check('chat stream produced deltas', streamed.frames > 0 && streamed.content.length > 0, `${streamed.frames} frames, ${streamed.content.length} chars, ${elapsed} ms`);
    check('chat stream finished cleanly', !!streamed.done && !streamed.error, streamed.error || (streamed.done && streamed.done.model));
    check('chat answer is Chinese', /[\u4e00-\u9fff]/.test(streamed.content), streamed.content.slice(0, 80));
    check('chat answer uses selection context', /(节|section|1|Introduction|介绍|引言)/i.test(streamed.content), streamed.content.slice(0, 120));
  } else {
    skip('chat streaming smoke test', USE_AI ? 'no api key/models' : '--no-ai');
  }

  console.log('\n=== 5b. word dictionary (lookupWord) ===');
  if (USE_AI && chatConfig.hasApiKey) {
    const dict = await rpc('lookupWord', { word: 'observer', context: 'The disturbance observer estimates the lumped uncertainty.' });
    check('lookupWord returns dictionary shape', !!(dict && dict.word && Array.isArray(dict.meanings) && dict.meanings.length >= 1), dict && { word: dict.word, phonetic: dict.phonetic, meanings: dict.meanings });
    check('dictionary meanings are Chinese', (dict.meanings || []).some((m) => /[\u4e00-\u9fff]/.test(m.zh || '')), (dict.meanings || []).map((m) => m.zh).slice(0, 3));
    const again = await rpc('lookupWord', { word: 'observer' });
    check('dictionary cache hit', again.cached === true, `cached=${again.cached}`);
  } else {
    skip('lookupWord dictionary', USE_AI ? 'no api key' : '--no-ai');
  }

  console.log('\n=== 6. translation of real paper (cache-friendly) ===');
  const units = [];
  for (const b of blocks) {
    if (units.length >= 2) break;
    if (!Array.isArray(b.sentences)) continue;
    if (b.t !== 'p' && b.t !== 'heading') continue;
    for (const s of b.sentences) {
      if (units.length >= 2) break;
      if (/[A-Za-z]{4,}/.test(s.text)) units.push({ unitId: `${b.id}:${s.i}`, text: s.text, paragraphText: b.sentences.map((x) => x.text).join(' ') });
    }
  }
  if (units.length && doc.hash) {
    const job = await rpc('translateStart', { projectRoot: ROOT, relPath: REL, docHash: doc.hash, units, scopeLabel: 'accept-r2' });
    const done = await pollJob(job.jobId);
    check('real-paper translation job completes', done.state === 'done', `state=${done.state} cached=${job.cached}/${job.total} errors=${done.errors.length}`);
    check('translations are Chinese', done.results.some((r) => /[\u4e00-\u9fff]/.test(r.zh || '')), done.results[0] ? done.results[0].zh.slice(0, 70) : '');
  } else {
    skip('real-paper translation job completes', 'no units/hash');
  }

  console.log('\n=== 7. diff against git HEAD ===');  const gitLog = await rpc('gitLog', { projectRoot: ROOT, relPath: REL });
  check('git log available with history', gitLog.isRepo === true && gitLog.commits.length >= 2, `${gitLog.commits.length} commits, branch ${gitLog.branch}, dirty=${gitLog.dirty}`);
  const diff = await rpc('buildDiff', { projectRoot: ROOT, relPath: REL, source: { kind: 'git', commit: 'HEAD' } });
  const summary = diff.summary || {};
  check('diff builds against HEAD', (summary.mod || 0) + (summary.add || 0) + (summary.del || 0) >= 1, JSON.stringify(summary).slice(0, 160));
  const diffBlocks = flatten(diff.doc).blocks;
  const changed = diffBlocks.filter((b) => b.diffStatus === 'changed');
  const words = changed.flatMap((b) => (b.sentences || []).filter((s) => s.diff && s.diff.words));
  check('diff produces word-level changes', words.length > 0, `${words.length} changed sentences`);
  const insWords = words.flatMap((s) => (s.diff.words || []).filter((w) => w.op === 'ins'));
  const delWords = words.flatMap((s) => (s.diff.words || []).filter((w) => w.op === 'del'));
  check('diff has insertions and deletions', insWords.length > 0 && delWords.length > 0, `ins=${insWords.length} del=${delWords.length}`);

  console.log(`\n===== ROUND-2 ACCEPTANCE: ${results.length - failures - skips}/${results.length - skips} passed, ${failures} failed, ${skips} skipped =====`);
  if (failures) {
    for (const r of results.filter((x) => !x.ok)) console.log(`  FAILED: ${r.name} — ${JSON.stringify(r.detail)}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('\nROUND-2 ACCEPTANCE ABORTED:', error && error.stack ? error.stack : error);
  process.exit(2);
});
