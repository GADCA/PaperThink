#!/usr/bin/env node
/**
 * Offline test suite for the PaperThink host translation layer.
 *
 * Covers:
 *  - settings defaults / atomic save / corrupt-file tolerance / validation
 *  - API key resolution priority (env → Windows user env probe → settings.json),
 *    60 s caching, masked output, reg.exe UTF-8/UTF-16 decoding
 *  - robust JSON extraction edge cases
 *  - domain prompt + glossary content
 *  - job lifecycle: start → poll → done, paragraph batching, persistent cache hits
 *  - incremental `since` cursor, bounded concurrency, cancellation, job GC
 *  - retries on 429/5xx, non-retryable 401, corrective retry, heuristic fallback
 *  - selection translation + 200-entry LRU + settings RPC shape
 *
 * Run: node paperread-plugin/tools/test-translate.mjs
 * No network, no npm dependencies, no real registry access (probe is injected).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(HERE, '..');
const TMP_ROOT = await fs.mkdtemp(path.join(os.tmpdir(), 'paperread-translate-test-'));
const DSH_HOME = path.join(TMP_ROOT, 'dsh-home');
await fs.mkdir(DSH_HOME, { recursive: true });
process.env.DSH_HOME = DSH_HOME;
delete process.env.DEEPSEEK_API_KEY;
delete process.env.DMXAPI_API_KEY;
delete process.env.DMXAPI_BASE_URL;

const settingsMod = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'lib/host/settings.js')).href);
const tr = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'lib/host/translate.js')).href);

// ---------------------------------------------------------------------------
// Tiny test harness
// ---------------------------------------------------------------------------

let pass = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`PASS  ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`FAIL  ${name}`);
    const text = error && error.stack ? error.stack : String(error);
    console.log(`      ${text.split('\n').slice(0, 5).join('\n      ')}`);
  }
}

function section(title) {
  console.log(`\n== ${title} ==`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, { timeoutMs = 5000, label = 'condition' } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await sleep(5);
  }
  throw new Error(`timeout waiting for ${label}`);
}

// ---------------------------------------------------------------------------
// Isolated global settings + injected Windows-registry probe
// ---------------------------------------------------------------------------

let registryValue = null;
let probeCalls = 0;
settingsMod.__setRegistryProbe(async () => {
  probeCalls += 1;
  return registryValue;
});

async function resetGlobalSettings({ envKey = null, registryKey = null } = {}) {
  await fs.rm(path.join(DSH_HOME, 'paperread'), { recursive: true, force: true });
  if (envKey) process.env.DEEPSEEK_API_KEY = envKey;
  else delete process.env.DEEPSEEK_API_KEY;
  registryValue = registryKey;
  probeCalls = 0;
  settingsMod.__clearApiKeyCache();
}

let projectCounter = 0;
async function freshProject(name) {
  projectCounter += 1;
  const dir = path.join(TMP_ROOT, 'projects', `${name}-${projectCounter}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

// ---------------------------------------------------------------------------
// Mock fetch helpers (no network)
// ---------------------------------------------------------------------------

function parseRequest(opts) {
  const body = JSON.parse(opts.body);
  const messages = body.messages || [];
  const systemMessage = messages.find((message) => message.role === 'system');
  const lastUser = [...messages].reverse().find((message) => message.role === 'user');
  const userContent = lastUser ? String(lastUser.content || '') : '';
  const texts = [...userContent.matchAll(/^\[(\d+)\]\s(.*)$/gm)].map((match) => match[2]);
  return { body, messages, system: systemMessage ? String(systemMessage.content || '') : '', userContent, texts };
}

function recordBatchRequest(state, url, opts) {
  state.requests.push({ url, headers: opts.headers || {}, ...parseRequest(opts) });
}

function makeChatResponse(content) {
  const payload = { choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 10 } };
  return { ok: true, status: 200, async text() { return JSON.stringify(payload); } };
}

function makeHttpResponse(status, payload) {
  return { ok: status >= 200 && status < 300, status, async text() { return JSON.stringify(payload); } };
}

function batchJson(texts) {
  return JSON.stringify({ sentences: texts.map((text, index) => ({ i: index, zh: `译文${index}：${text}` })) });
}

/** Uniform batch handler: one valid JSON translation per request. */
function validBatchHandler({ url, opts, state }) {
  recordBatchRequest(state, url, opts);
  return makeChatResponse(batchJson(parseRequest(opts).texts));
}

function mockFetch(handler) {
  const state = { calls: 0, inFlight: 0, maxInFlight: 0, requests: [] };
  state.fetch = async (url, opts = {}) => {
    state.calls += 1;
    state.inFlight += 1;
    state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
    try {
      return await handler({ url, opts, state, index: state.calls - 1 });
    } finally {
      state.inFlight -= 1;
    }
  };
  return state;
}

function abortError() {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function abortableDelay(signal, ms) {
  return new Promise((resolve, reject) => {
    if (!signal) {
      setTimeout(resolve, ms);
      return;
    }
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function resetTranslateState() {
  tr.__resetForTests();
  tr.__setFetchImpl(async () => {
    throw new Error('unexpected network call in offline test');
  });
}

async function pollAll(jobId, { timeoutMs = 6000 } = {}) {
  const start = Date.now();
  let since = 0;
  const results = [];
  let last = null;
  while (Date.now() - start < timeoutMs) {
    last = await tr.translatePoll({ jobId, since });
    results.push(...last.results);
    since = last.since;
    if (last.state !== 'running') return { results, last };
    await sleep(4);
  }
  throw new Error(`poll timeout; last=${JSON.stringify(last)}`);
}

async function waitNotRunning(jobId) {
  let last = null;
  await waitFor(async () => {
    last = await tr.translatePoll({ jobId, since: 0 });
    return last.state !== 'running';
  }, { label: 'job finish' });
  return last;
}

function makeUnits(spec) {
  return Object.entries(spec).map(([unitId, text]) => ({ unitId, text }));
}

// ---------------------------------------------------------------------------
section('settings.js');

await test('defaults when settings file is missing (DSH_HOME respected)', async () => {
  await resetGlobalSettings();
  const loaded = await settingsMod.loadSettings();
  assert.deepEqual({ ...loaded }, { ...settingsMod.DEFAULT_SETTINGS });
  assert.equal(settingsMod.settingsFilePath(), path.join(DSH_HOME, 'paperread', 'settings.json'));
});

await test('save merges patch, writes atomically, leaves no temp files', async () => {
  await resetGlobalSettings();
  const saved = await settingsMod.saveSettings({ model: 'deepseek-reasoner', concurrency: 5 });
  assert.equal(saved.model, 'deepseek-reasoner');
  assert.equal(saved.concurrency, 5);
  let loaded = await settingsMod.loadSettings();
  assert.equal(loaded.model, 'deepseek-reasoner');
  assert.equal(loaded.apiBase, 'https://api.deepseek.com');
  assert.equal(loaded.glossary, '');
  await settingsMod.saveSettings({ glossary: 'MPC → 模型预测控制' });
  loaded = await settingsMod.loadSettings();
  assert.equal(loaded.model, 'deepseek-reasoner');
  assert.equal(loaded.concurrency, 5);
  assert.equal(loaded.glossary, 'MPC → 模型预测控制');
  const dir = path.join(DSH_HOME, 'paperread');
  const files = await fs.readdir(dir);
  assert.deepEqual(files, ['settings.json']);
  const raw = JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8'));
  assert.equal(raw.v, 1);
  assert.equal(raw.model, 'deepseek-reasoner');
});

await test('invalid patches are rejected with Chinese errors (BAD_SETTINGS)', async () => {
  await resetGlobalSettings();
  const badPatches = [
    { concurrency: 0 },
    { concurrency: 9 },
    { concurrency: 2.5 },
    { model: '' },
    { model: 'bad model name' },
    { chatModel: '' },
    { chatModel: 'bad model name!' },
    { chatModel: 123 },
    { apiBase: 'not-a-url' },
    { apiBase: 'ftp://example.com' },
    { glossary: 123 },
    { apiKey: 'sk has whitespace' },
  ];
  for (const patch of badPatches) {
    await assert.rejects(settingsMod.saveSettings(patch), (error) => {
      assert.equal(error.code, 'BAD_SETTINGS');
      assert.match(error.message, /[\u4e00-\u9fa5]/);
      return true;
    });
  }
});

await test('chatModel defaults to deepseek-v4-pro and roundtrips independently', async () => {
  await resetGlobalSettings();
  assert.equal(settingsMod.DEFAULT_SETTINGS.chatModel, 'deepseek-v4-pro');
  assert.equal((await settingsMod.loadSettings()).chatModel, 'deepseek-v4-pro');
  await settingsMod.saveSettings({ chatModel: 'deepseek-flash' });
  const saved = await settingsMod.loadSettings();
  assert.equal(saved.chatModel, 'deepseek-flash');
  assert.equal(saved.model, 'deepseek-flash', 'translation model must stay untouched');
});

await test('corrupt settings file falls back to defaults and can be overwritten', async () => {
  await resetGlobalSettings();
  const dir = path.join(DSH_HOME, 'paperread');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'settings.json'), '{ this is definitely not json', 'utf8');
  const loaded = await settingsMod.loadSettings();
  assert.deepEqual({ ...loaded }, { ...settingsMod.DEFAULT_SETTINGS });
  await settingsMod.saveSettings({ concurrency: 4 });
  assert.equal((await settingsMod.loadSettings()).concurrency, 4);
});

await test('apiKey can be stored/cleared but is not part of defaults', async () => {
  await resetGlobalSettings();
  const saved = await settingsMod.saveSettings({ apiKey: 'sk-file-store' });
  assert.equal(saved.apiKey, 'sk-file-store');
  assert.deepEqual({ ...(await settingsMod.loadSettings()) }.apiKey, 'sk-file-store');
  await settingsMod.saveSettings({ apiKey: '' });
  assert.equal(Object.prototype.hasOwnProperty.call(await settingsMod.loadSettings(), 'apiKey'), false);
});

// ---------------------------------------------------------------------------
section('settings.js: API key resolution');

await test('env var wins over registry and settings', async () => {
  await resetGlobalSettings({ envKey: 'sk-env-test', registryKey: 'sk-reg-test' });
  await settingsMod.saveSettings({ apiKey: 'sk-file-test' });
  settingsMod.__clearApiKeyCache();
  const info = await settingsMod.resolveApiKeyInfo();
  assert.equal(info.key, 'sk-env-test');
  assert.equal(info.source, 'env');
  assert.equal(probeCalls, 0);
  assert.deepEqual(await settingsMod.maskedKeyInfo(), { hasApiKey: true, keySource: 'env' });
});

await test('Windows user env probe is the second source and is cached 60 s', async () => {
  await resetGlobalSettings({ registryKey: 'sk-reg-test' });
  assert.equal(await settingsMod.resolveApiKey(), 'sk-reg-test');
  assert.equal(probeCalls, 1);
  assert.equal(await settingsMod.resolveApiKey(), 'sk-reg-test');
  assert.equal(probeCalls, 1, 'second resolution must hit the 60 s cache');
  const info = await settingsMod.resolveApiKeyInfo();
  assert.equal(info.source, 'windows-user-env');
});

await test('negative cache expires and re-probes (TTL injection)', async () => {
  await resetGlobalSettings({ registryKey: null });
  settingsMod.__setKeyCacheTtlForTests(10);
  assert.equal(await settingsMod.resolveApiKey(), null);
  assert.equal(probeCalls, 1);
  registryValue = 'sk-late-registry';
  assert.equal(await settingsMod.resolveApiKey(), null, 'negative result is cached');
  assert.equal(probeCalls, 1);
  await sleep(30);
  assert.equal(await settingsMod.resolveApiKey(), 'sk-late-registry');
  assert.equal(probeCalls, 2);
  settingsMod.__setKeyCacheTtlForTests(null);
});

await test('settings.json apiKey is the last source and never echoed raw', async () => {
  await resetGlobalSettings({ registryKey: null });
  await settingsMod.saveSettings({ apiKey: 'sk-settings-only' });
  settingsMod.__clearApiKeyCache();
  const info = await settingsMod.resolveApiKeyInfo();
  assert.equal(info.key, 'sk-settings-only');
  assert.equal(info.source, 'settings');
  const masked = await settingsMod.maskedKeyInfo();
  assert.deepEqual(masked, { hasApiKey: true, keySource: 'settings' });
  assert.equal(JSON.stringify(masked).includes('sk-settings-only'), false);
});

await test('no key anywhere yields {hasApiKey:false, keySource:"none"}', async () => {
  await resetGlobalSettings({ registryKey: null });
  assert.deepEqual(await settingsMod.maskedKeyInfo(), { hasApiKey: false, keySource: 'none' });
  assert.equal(await settingsMod.resolveApiKey(), null);
});

await test('reg.exe output decoding handles UTF-8, UTF-8 BOM and UTF-16LE', async () => {
  const sample = 'HKEY_CURRENT_USER\\Environment\r\n    DEEPSEEK_API_KEY    REG_SZ    sk-abc-123\r\n';
  assert.equal(settingsMod.parseRegQueryOutput(sample), 'sk-abc-123');
  assert.equal(settingsMod.parseRegQueryOutput(sample.replace(/\r\n/g, '\n')), 'sk-abc-123');
  assert.equal(settingsMod.parseRegQueryOutput('    DEEPSEEK_API_KEY    REG_EXPAND_SZ    %KEY%'), '%KEY%');
  assert.equal(settingsMod.parseRegQueryOutput('no such value'), null);
  assert.equal(settingsMod.parseRegQueryOutput(''), null);

  const utf8 = Buffer.from(sample, 'utf8');
  assert.equal(settingsMod.decodeRegOutput(utf8), sample);
  assert.equal(settingsMod.parseRegQueryOutput(settingsMod.decodeRegOutput(utf8)), 'sk-abc-123');

  const utf16 = Buffer.from(sample, 'utf16le');
  assert.equal(settingsMod.decodeRegOutput(utf16), sample);
  assert.equal(settingsMod.parseRegQueryOutput(settingsMod.decodeRegOutput(utf16)), 'sk-abc-123');

  const withBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sample, 'utf16le')]);
  assert.equal(settingsMod.decodeRegOutput(withBom), sample);

  // NUL-interleaved artifact (UTF-16LE bytes decoded as UTF-8) must not leak NULs.
  const artifacts = settingsMod.decodeRegOutput(Buffer.from(`\u0000H\u0000K\u0000E\u0000Y`, 'utf8'));
  assert.equal(artifacts.includes('\u0000'), false);
});

// ---------------------------------------------------------------------------
section('translate.js: JSON extraction / prompt / cache key');

await test('extractJson handles plain, fenced, prose-wrapped, nested and broken JSON', () => {
  assert.deepEqual(tr.extractJson('{"sentences":[{"i":0,"zh":"你好"}]}'), { sentences: [{ i: 0, zh: '你好' }] });
  assert.deepEqual(tr.extractJson('```json\n{"sentences":[]}\n```'), { sentences: [] });
  assert.deepEqual(tr.extractJson('```\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(tr.extractJson('以下是翻译结果：\n{"sentences":[{"i":0,"zh":"闭环"}]}\n希望有帮助'), {
    sentences: [{ i: 0, zh: '闭环' }],
  });
  assert.deepEqual(tr.extractJson('前缀 {"a":{"b":"c}d"},"e":2} 后缀'), { a: { b: 'c}d' }, e: 2 });
  assert.deepEqual(tr.extractJson('{"zh":"他说\\"你好\\""}'), { zh: '他说"你好"' });
  assert.deepEqual(tr.extractJson('[{"i":0,"zh":"x"}]'), [{ i: 0, zh: 'x' }]);
  assert.equal(tr.extractJson('完全不是 JSON 的内容'), null);
  assert.equal(tr.extractJson('{"broken":'), null);
  assert.equal(tr.extractJson(''), null);
  assert.equal(tr.extractJson(null), null);
});

await test('prompt has required control-domain glossary and placeholder/JSON rules', () => {
  assert.equal(typeof tr.PROMPT_VERSION, 'string');
  const requiredTerms = [
    '模型预测控制', '状态空间', 'Lyapunov', '反步法', '滑模', '观测器', '可达集', '鲁棒控制',
    'H∞', '闭环', '开环', '反馈线性化', '采样数据', '收敛性', '稳定性', '渐近',
  ];
  for (const term of requiredTerms) {
    assert.ok(tr.SYSTEM_PROMPT.includes(term), `SYSTEM_PROMPT missing glossary term: ${term}`);
  }
  assert.ok(Object.keys(tr.GLOSSARY).length >= 40, 'glossary should be rich (>=40 entries)');
  for (const phrase of ['⟦M0⟧', '⟦R0⟧', '⟦C0⟧', '⟦I0⟧', '"sentences"', '"i":0', '"zh"', '不得翻译', '恰好', '逐句对应']) {
    assert.ok(tr.SYSTEM_PROMPT.includes(phrase), `SYSTEM_PROMPT missing rule/format marker: ${phrase}`);
  }
  assert.ok(tr.SELECTION_SYSTEM_PROMPT.includes('只返回译文'));
  assert.ok(tr.SELECTION_SYSTEM_PROMPT.includes('模型预测控制'));
  // Round 2 (§F): selection sources may carry ⟦M…⟧ placeholders instead of raw math.
  for (const phrase of ['⟦M0⟧', '⟦R0⟧', '⟦C0⟧', '⟦I0⟧', '原样保留', '不得翻译', '$...$']) {
    assert.ok(tr.SELECTION_SYSTEM_PROMPT.includes(phrase), `SELECTION_SYSTEM_PROMPT missing: ${phrase}`);
  }
});

await test('placeholder preservation helper and cache key formula', () => {
  assert.equal(tr.placeholdersPreserved('where ⟦M0⟧ is the state', '其中 ⟦M0⟧ 为状态'), true);
  assert.equal(tr.placeholdersPreserved('where ⟦M0⟧ and ⟦R1⟧', '其中 ⟦M0⟧'), false);
  assert.equal(tr.placeholdersPreserved('plain sentence', '普通句子'), true);
  // Key layout: sha256(PROMPT_VERSION|model|<saltTag>|text); with no custom glossary the salt slot is empty.
  const expected = createHash('sha256').update('paperread-zh-v1|deepseek-chat||hello world').digest('hex');
  assert.equal(tr.cacheKeyFor('deepseek-chat', 'hello world'), expected);
  // A custom glossary salt changes the cache key, so editing the glossary must re-translate.
  assert.notEqual(tr.cacheKeyFor('deepseek-chat', 'hello world', 'MPC→模型预测控制'), expected);
});

await test('custom glossary salt re-translates instead of serving stale cache', async () => {
  await resetGlobalSettings({ registryKey: 'sk-salt' });
  resetTranslateState();
  const project = await freshProject('glossary-salt');
  const mock = mockFetch(validBatchHandler);
  tr.__setFetchImpl(mock.fetch);
  const units = makeUnits({ 'p1:0': 'The observer estimates the disturbance.' });
  const first = await tr.translateStart({ projectRoot: project, units });
  await pollAll(first.jobId);
  assert.equal(mock.calls, 1);
  await settingsMod.saveSettings({ glossary: 'observer → 观测器（自定义）' });
  settingsMod.__clearApiKeyCache();
  const second = await tr.translateStart({ projectRoot: project, units });
  assert.equal(second.cached, 0, 'editing the glossary must change the cache key');
  await pollAll(second.jobId);
  assert.equal(mock.calls, 2);
  assert.ok(mock.requests[1].system.includes('观测器（自定义）'));
});

await test('discipline-aware jobs share paper context and cache only matching fields', async () => {
  await resetGlobalSettings({ registryKey: 'sk-domain' });
  resetTranslateState();
  const project = await freshProject('domain-profile');
  const mock = mockFetch(validBatchHandler);
  tr.__setFetchImpl(mock.fetch);
  const request = {
    projectRoot: project,
    units: makeUnits({ 'p1:0': 'The plant receives a feedback signal.', 'p2:0': 'The model predicts future states.' }),
    docContext: 'Title: Adaptive Control\nAbstract: A nonlinear plant with state feedback.',
    researchField: '系统辨识',
  };
  await pollAll((await tr.translateStart(request)).jobId);
  assert.equal(mock.calls, 2);
  for (const { body, system } of mock.requests) {
    assert.match(system, /细分领域的权威期刊/);
    assert.match(body.messages[1].content, /系统辨识[\s\S]*Adaptive Control/);
  }
  assert.equal((await tr.translateStart(request)).cached, 2);
  const next = await tr.translateStart({ ...request, researchField: '自动化' });
  assert.equal(next.cached, 0);
  await pollAll(next.jobId);
});

// ---------------------------------------------------------------------------
await test('V1.6.1 cache survives abstract edits and model switches', async () => {
  await resetGlobalSettings({ registryKey: 'sk-test' });
  await settingsMod.saveSettings({ model: 'deepseek-chat' });
  resetTranslateState();
  const projectRoot = await freshProject('abstract-edit');
  const mock = mockFetch(validBatchHandler);
  tr.__setFetchImpl(mock.fetch);
  const units = Array.from({ length: 156 }, (_, i) => ({ unitId: 'p'+i+':0', text: 'Original sentence '+i+'.' }));
  const request = { projectRoot, relPath: 'main.tex', units, docContext: 'Abstract: '+units[0].text };
  const oldKey = createHash('sha256').update('【论文领域线索】\n'+request.docContext).digest('hex');
  const entries = Object.fromEntries(units.map(u => [tr.reusableCacheKey(u.text, '', oldKey), { zh: '旧译文', at: Date.now() }]));
  await fs.mkdir(path.join(projectRoot, '.paperthink'), { recursive: true });
  await fs.writeFile(path.join(projectRoot, '.paperthink', 'translation-cache.json'), JSON.stringify({ v: 1, entries }));
  assert.equal((await tr.translateStart(request)).cached, 156);
  await settingsMod.saveSettings({ model: 'deepseek-reasoner' });
  assert.equal((await tr.translateStart(request)).cached, 156);
  for (const text of ['Revised abstract.', 'Another revision.']) {
    units[0] = { unitId: 'new:0', text };
    request.docContext = 'Abstract: '+text;
    const job = await tr.translateStart(request);
    assert.equal(job.cached, 155);
    await pollAll(job.jobId);
    assert.deepEqual(mock.requests.at(-1).texts, [text]);
    assert.equal(mock.requests.at(-1).body.model, 'deepseek-reasoner');
  }
  assert.equal(mock.calls, 2);
});

section('translate.js: job lifecycle & persistent cache');

await test('start returns immediately, batches by paragraph, poll finishes, cache written', async () => {
  await resetGlobalSettings({ registryKey: 'sk-job-test' });
  resetTranslateState();
  const project = await freshProject('job');
  const mock = mockFetch(validBatchHandler);
  tr.__setFetchImpl(mock.fetch);
  const units = [
    {
      unitId: 'p1:0',
      text: 'Model predictive control is widely used for ⟦M0⟧ systems.',
      paragraphText: 'Model predictive control is widely used for ⟦M0⟧ systems. Stability is guaranteed by the terminal cost.',
    },
    { unitId: 'p1:1', text: 'Stability is guaranteed by the terminal cost.' },
    { unitId: 'p2:0', text: 'The observer estimates the disturbance.' },
  ];
  const startedAt = Date.now();
  const start = await tr.translateStart({
    projectRoot: project,
    relPath: 'main.tex',
    docHash: 'deadbeef',
    units,
    scopeLabel: '全文',
    paragraphTexts: { p2: 'Additional p2 context.' },
  });
  assert.equal(typeof start.jobId, 'string');
  assert.equal(start.total, 3);
  assert.equal(start.cached, 0);
  assert.ok(Date.now() - startedAt < 1000, 'translateStart must answer without waiting for the API');

  const { results, last } = await pollAll(start.jobId);
  assert.equal(last.state, 'done');
  assert.equal(last.done, 3);
  assert.equal(last.total, 3);
  assert.equal(last.errors.length, 0);
  assert.equal(results.length, 3);
  const byId = new Map(results.map((item) => [item.unitId, item.zh]));
  assert.equal(byId.get('p2:0'), '译文0：The observer estimates the disturbance.');
  assert.ok(byId.get('p1:0').includes('⟦M0⟧'));
  assert.equal(byId.get('p1:1'), '译文1：Stability is guaranteed by the terminal cost.');

  assert.equal(mock.calls, 2, 'one request per paragraph');
  assert.equal(mock.requests.length, 2);
  const p1Request = mock.requests.find((request) => request.texts.length === 2);
  assert.ok(p1Request, 'paragraph p1 should be a single 2-sentence request');
  assert.equal(p1Request.body.model, 'deepseek-flash');
  assert.equal(p1Request.body.temperature, 0.2);
  assert.equal(p1Request.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(p1Request.headers.authorization, 'Bearer sk-job-test');
  assert.ok(p1Request.system.includes('模型预测控制'));
  assert.ok(p1Request.userContent.includes('段落上下文'));
  const p2Request = mock.requests.find((request) => request.texts.length === 1);
  assert.ok(p2Request.userContent.includes('Additional p2 context.'));

  const cacheFile = path.join(project, '.paperthink', 'translation-cache.json');
  const cacheRaw = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
  assert.equal(cacheRaw.v, 1);
  const keys = Object.keys(cacheRaw.entries);
  assert.equal(keys.length, 3);
  for (const key of keys) assert.match(key, /^[0-9a-f]{64}$/);
  const expectedKey = tr.reusableCacheKey(units[2].text);
  assert.equal(cacheRaw.entries[expectedKey].zh, '译文0：The observer estimates the disturbance.');

  // Second run is fully served from the project cache: zero API requests.
  const callsBefore = mock.calls;
  const second = await tr.translateStart({ projectRoot: project, relPath: 'main.tex', units });
  assert.equal(second.cached, 3);
  const secondPoll = await tr.translatePoll({ jobId: second.jobId, since: 0 });
  assert.equal(secondPoll.state, 'done');
  assert.equal(secondPoll.results.length, 3);
  assert.equal(mock.calls, callsBefore, 'cache hit run must make zero API calls');
  const again = await tr.translatePoll({ jobId: second.jobId, since: 3 });
  assert.deepEqual(again.results, []);
  assert.equal(again.since, 3);

  const debug = tr.debugJobs();
  const jobInfo = debug.find((job) => job.jobId === start.jobId);
  assert.ok(jobInfo);
  assert.equal(jobInfo.state, 'done');
  assert.equal(jobInfo.results, 3);
  assert.equal(JSON.stringify(debug).includes('sk-job-test'), false);

  // Cancelling an already-finished job must be a no-op (stale UI unmount).
  assert.deepEqual(await tr.translateCancel({ jobId: start.jobId }), { ok: true });
  const afterStaleCancel = await tr.translatePoll({ jobId: start.jobId, since: 3 });
  assert.equal(afterStaleCancel.state, 'done');
});

await test('poll `since` cursor is incremental and never duplicates', async () => {
  await resetGlobalSettings({ registryKey: 'sk-since' });
  resetTranslateState();
  const project = await freshProject('since');
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    await abortableDelay(opts.signal, 12);
    return makeChatResponse(batchJson(parseRequest(opts).texts));
  });
  tr.__setFetchImpl(mock.fetch);
  const units = ['a', 'b', 'c', 'd'].map((letter, index) => ({ unitId: `p${index}:0`, text: `Sentence about ${letter} control.` }));
  const start = await tr.translateStart({ projectRoot: project, units });
  const collected = [];
  const seenUnitIds = new Set();
  let since = 0;
  let polls = 0;
  for (;;) {
    const poll = await tr.translatePoll({ jobId: start.jobId, since });
    polls += 1;
    assert.ok(poll.results.length <= poll.since - since, 'slice must not overlap');
    for (const item of poll.results) {
      assert.equal(seenUnitIds.has(item.unitId), false, 'duplicate unit result');
      seenUnitIds.add(item.unitId);
    }
    collected.push(...poll.results);
    since = poll.since;
    if (poll.state !== 'running') break;
    await sleep(3);
  }
  assert.equal(collected.length, 4);
  assert.equal(seenUnitIds.size, 4);
  assert.equal(since, 4);
  assert.ok(polls >= 2, 'delayed batches should produce more than one poll');
  const tail = await tr.translatePoll({ jobId: start.jobId, since: 4 });
  assert.deepEqual(tail.results, []);
  assert.equal(tail.since, 4);
});

await test('observed concurrency never exceeds settings.concurrency', async () => {
  await resetGlobalSettings({ registryKey: 'sk-conc' });
  await settingsMod.saveSettings({ concurrency: 2 });
  resetTranslateState();
  const project = await freshProject('conc');
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    await abortableDelay(opts.signal, 20);
    return makeChatResponse(batchJson(parseRequest(opts).texts));
  });
  tr.__setFetchImpl(mock.fetch);
  const units = ['a', 'b', 'c', 'd', 'e', 'f'].map((letter, index) => ({ unitId: `p${index}:0`, text: `Sentence ${letter} about stability.` }));
  const start = await tr.translateStart({ projectRoot: project, units });
  const { results, last } = await pollAll(start.jobId);
  assert.equal(last.state, 'done');
  assert.equal(results.length, 6);
  assert.equal(mock.calls, 6);
  assert.ok(mock.maxInFlight <= 2, `max in flight ${mock.maxInFlight} > 2`);
  assert.equal(mock.maxInFlight, 2, 'limit should actually be used');
  await settingsMod.saveSettings({ concurrency: 3 });
});

await test('cancel aborts in-flight requests; job stays cancelled with partial results', async () => {
  await resetGlobalSettings({ registryKey: 'sk-cancel' });
  await settingsMod.saveSettings({ concurrency: 2 });
  resetTranslateState();
  const project = await freshProject('cancel');
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    await abortableDelay(opts.signal, 200);
    return makeChatResponse(batchJson(parseRequest(opts).texts));
  });
  tr.__setFetchImpl(mock.fetch);
  const units = ['a', 'b', 'c', 'd'].map((letter, index) => ({ unitId: `p${index}:0`, text: `Sentence ${letter} about robust control.` }));
  const start = await tr.translateStart({ projectRoot: project, units });
  await sleep(20);
  assert.deepEqual(await tr.translateCancel({ jobId: start.jobId }), { ok: true });
  let poll = await tr.translatePoll({ jobId: start.jobId, since: 0 });
  assert.equal(poll.state, 'cancelled');
  assert.ok(poll.done < 4);
  const callsAfterCancel = mock.calls;
  assert.ok(callsAfterCancel <= 2, `cancel should stop at concurrency 2, saw ${callsAfterCancel}`);
  await sleep(250);
  poll = await tr.translatePoll({ jobId: start.jobId, since: 0 });
  assert.equal(poll.state, 'cancelled');
  assert.equal(poll.done, 0);
  assert.equal(poll.results.length, 0);
  assert.equal(mock.calls, callsAfterCancel, 'no new requests after cancel');
  assert.deepEqual(await tr.translateCancel({ jobId: start.jobId }), { ok: true });
  assert.deepEqual(await tr.translateCancel({ jobId: 'missing' }), { ok: true });
});

await test('no API key → job errors with a clear Chinese message and zero HTTP calls', async () => {
  await resetGlobalSettings({ registryKey: null });
  resetTranslateState();
  const project = await freshProject('nokey');
  const mock = mockFetch(validBatchHandler);
  tr.__setFetchImpl(mock.fetch);
  const start = await tr.translateStart({ projectRoot: project, units: makeUnits({ 'p1:0': 'Closed-loop stability is analyzed.' }) });
  const last = await waitNotRunning(start.jobId);
  assert.equal(last.state, 'error');
  assert.equal(last.errors.length, 1);
  assert.match(last.errors[0].message, /API Key/);
  assert.equal(mock.calls, 0);
});

await test('all-cached job finishes without any API key or HTTP call', async () => {
  // Prime a cache with a key, then drop the key and re-run.
  await resetGlobalSettings({ registryKey: 'sk-prime' });
  resetTranslateState();
  const project = await freshProject('prime');
  const mock = mockFetch(validBatchHandler);
  tr.__setFetchImpl(mock.fetch);
  const units = [{ unitId: 'p9:0', text: 'The reachable set is invariant.' }];
  const first = await tr.translateStart({ projectRoot: project, units });
  await pollAll(first.jobId);
  assert.equal(mock.calls, 1);

  await resetGlobalSettings({ registryKey: null });
  resetTranslateState();
  const second = await tr.translateStart({ projectRoot: project, units });
  assert.equal(second.cached, 1);
  const poll = await tr.translatePoll({ jobId: second.jobId, since: 0 });
  assert.equal(poll.state, 'done');
  assert.deepEqual(poll.results, [{ unitId: 'p9:0', zh: '译文0：The reachable set is invariant.' }]);
});

await test('switching model and endpoint reuses legacy and current translations while new text uses the selected model', async () => {
  await resetGlobalSettings({ registryKey: 'sk-migration' });
  resetTranslateState();
  const project = await freshProject('source-reuse');
  const priorModel = 'custom-previous-model';
  await settingsMod.saveSettings({ model: priorModel });
  const prior = 'The source is unchanged.';
  const newer = 'Only the new source needs to be translated.';
  const cacheFile = path.join(project, '.paperthink', 'translation-cache.json');
  await fs.mkdir(path.dirname(cacheFile), { recursive: true });
  await fs.writeFile(cacheFile, JSON.stringify({ v: 1, entries: {
    [tr.cacheKeyFor(priorModel, prior)]: { zh: '保留原有译文。', at: 123 },
  } }));
  await settingsMod.saveSettings({ model: 'gpt-6.2-sol', apiBase: 'https://www.dmxapi.cn/v1', apiKey: 'sk-fixture' });
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    assert.equal(JSON.parse(opts.body).model, 'gpt-6.2-sol');
    return makeChatResponse(JSON.stringify({ sentences: [{ i: 0, zh: '只翻译新句。' }] }));
  });
  tr.__setFetchImpl(mock.fetch);
  const units = makeUnits({ 'p1:0': prior, 'p2:0': newer });
  const start = await tr.translateStart({ projectRoot: project, units });
  assert.equal(start.cached, 1);
  const { results } = await pollAll(start.jobId);
  assert.deepEqual(results.map(({ zh }) => zh), ['保留原有译文。', '只翻译新句。']);
  assert.equal(mock.calls, 1);
  await settingsMod.saveSettings({ model: 'deepseek-v4-pro', apiBase: 'https://api.deepseek.com' });
  const second = await tr.translateStart({ projectRoot: project, units });
  assert.equal(second.cached, 2);
  assert.equal(mock.calls, 1);
});

await test('corrupt project cache file is tolerated and rewritten', async () => {
  await resetGlobalSettings({ registryKey: 'sk-corrupt-cache' });
  resetTranslateState();
  const project = await freshProject('corrupt-cache');
  await fs.mkdir(path.join(project, '.paperthink'), { recursive: true });
  await fs.writeFile(path.join(project, '.paperthink', 'translation-cache.json'), 'not json at all', 'utf8');
  const mock = mockFetch(validBatchHandler);
  tr.__setFetchImpl(mock.fetch);
  const start = await tr.translateStart({ projectRoot: project, units: makeUnits({ 'p1:0': 'Adaptive control improves robustness.' }) });
  assert.equal(start.cached, 0);
  const { results, last } = await pollAll(start.jobId);
  assert.equal(last.state, 'done');
  assert.equal(results.length, 1);
  const raw = JSON.parse(await fs.readFile(path.join(project, '.paperthink', 'translation-cache.json'), 'utf8'));
  assert.equal(Object.keys(raw.entries).length, 1);
});

await test('idle jobs are garbage collected after the TTL', async () => {
  await resetGlobalSettings({ registryKey: 'sk-gc' });
  resetTranslateState();
  tr.__setTimingForTests({ jobTtlMs: 25 });
  const project = await freshProject('gc');
  const mock = mockFetch(validBatchHandler);
  tr.__setFetchImpl(mock.fetch);
  const units = makeUnits({ 'p1:0': 'Lyapunov stability is proven.' });
  const start = await tr.translateStart({ projectRoot: project, units });
  await pollAll(start.jobId);
  await sleep(60);
  // Any new job start triggers the GC sweep; the stale job must be gone.
  const other = await tr.translateStart({ projectRoot: project, units });
  await assert.rejects(tr.translatePoll({ jobId: start.jobId, since: 0 }), (error) => error.code === 'JOB_NOT_FOUND');
  await tr.translatePoll({ jobId: other.jobId, since: 0 });
});

// ---------------------------------------------------------------------------
section('translate.js: retry / corrective / fallback');

await test('429 is retried with backoff and then succeeds', async () => {
  await resetGlobalSettings({ registryKey: 'sk-retry' });
  resetTranslateState();
  tr.__setTimingForTests({ retryBaseMs: 5 });
  const project = await freshProject('retry');
  let calls = 0;
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    calls += 1;
    if (calls <= 2) return makeHttpResponse(429, { error: { message: 'rate limited' } });
    return makeChatResponse(batchJson(parseRequest(opts).texts));
  });
  tr.__setFetchImpl(mock.fetch);
  const units = makeUnits({ 'p1:0': 'Sliding mode control rejects disturbances.', 'p1:1': 'The observer is asymptotically stable.' });
  const start = await tr.translateStart({ projectRoot: project, units });
  const { results, last } = await pollAll(start.jobId);
  assert.equal(last.state, 'done');
  assert.equal(last.errors.length, 0);
  assert.equal(results.length, 2);
  assert.equal(mock.calls, 3, 'initial try + 2 retries');
  tr.__setTimingForTests({ retryBaseMs: 600 });
});

await test('5xx exhausts exactly 3 retries with a Chinese error', async () => {
  await resetGlobalSettings({ registryKey: 'sk-5xx' });
  resetTranslateState();
  tr.__setTimingForTests({ retryBaseMs: 2 });
  const project = await freshProject('retry5xx');
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeHttpResponse(503, { error: { message: 'unavailable' } });
  });
  tr.__setFetchImpl(mock.fetch);
  const start = await tr.translateStart({ projectRoot: project, units: makeUnits({ 'p1:0': 'The terminal set is invariant.' }) });
  const last = await waitNotRunning(start.jobId);
  assert.equal(last.state, 'error');
  assert.equal(mock.calls, 4, 'initial try + 3 retries');
  assert.match(last.errors[0].message, /HTTP 503/);
  assert.match(last.errors[0].message, /重试 3 次/);
  tr.__setTimingForTests({ retryBaseMs: 600 });
});

await test('401 is not retried and reports an API key problem', async () => {
  await resetGlobalSettings({ registryKey: 'sk-401' });
  resetTranslateState();
  const project = await freshProject('retry401');
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeHttpResponse(401, { error: { message: 'bad key' } });
  });
  tr.__setFetchImpl(mock.fetch);
  const start = await tr.translateStart({ projectRoot: project, units: makeUnits({ 'p1:0': 'The closed-loop system is stable.' }) });
  const last = await waitNotRunning(start.jobId);
  assert.equal(last.state, 'error');
  assert.equal(mock.calls, 1, '401 must not be retried');
  assert.match(last.errors[0].message, /API Key 无效/);
});

await test('count mismatch triggers exactly one corrective retry', async () => {
  await resetGlobalSettings({ registryKey: 'sk-correct' });
  resetTranslateState();
  const project = await freshProject('corrective');
  let calls = 0;
  let originalTexts = [];
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    calls += 1;
    if (calls === 1) {
      originalTexts = parseRequest(opts).texts;
      return makeChatResponse(JSON.stringify({ sentences: [{ i: 0, zh: '只翻译了一句' }] }));
    }
    // The corrective request ends with the correction instruction, so replay the
    // original sentences captured from the first call.
    return makeChatResponse(batchJson(originalTexts));
  });
  tr.__setFetchImpl(mock.fetch);
  const units = makeUnits({
    'p1:0': 'Backstepping handles matched uncertainties.',
    'p1:1': 'The control law is continuous.',
  });
  const start = await tr.translateStart({ projectRoot: project, units });
  const { results, last } = await pollAll(start.jobId);
  assert.equal(last.state, 'done');
  assert.equal(last.errors.length, 0);
  assert.equal(results.length, 2);
  assert.equal(mock.calls, 2, 'one corrective retry');
  const corrective = mock.requests[1];
  assert.ok(corrective, 'corrective request should be recorded');
  assert.ok(corrective.messages.length >= 4, 'corrective request should include assistant reply');
  assert.match(corrective.userContent, /不符合要求/);
  assert.match(corrective.userContent, /恰好 2 条/);
});

await test('heuristic fallback splits an over-merged translation and marks errors', async () => {
  await resetGlobalSettings({ registryKey: 'sk-fallback' });
  resetTranslateState();
  const project = await freshProject('fallback');
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse(JSON.stringify({ sentences: [{ i: 0, zh: '第一句译文。第二句译文。' }] }));
  });
  tr.__setFetchImpl(mock.fetch);
  const units = makeUnits({ 'p1:0': 'First sentence.', 'p1:1': 'Second sentence.' });
  const start = await tr.translateStart({ projectRoot: project, units });
  const { results, last } = await pollAll(start.jobId);
  assert.equal(last.state, 'done');
  assert.equal(mock.calls, 2, 'corrective retry before fallback');
  assert.equal(results.length, 2);
  assert.equal(results[0].zh, '第一句译文。');
  assert.equal(results[1].zh, '第二句译文。');
  assert.equal(last.errors.length, 2);
  for (const error of last.errors) assert.match(error.message, /近似/);
});

await test('unparseable output never crashes and is reported as an error', async () => {
  await resetGlobalSettings({ registryKey: 'sk-garbage' });
  resetTranslateState();
  const project = await freshProject('garbage');
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse('抱歉，我无法完成这次翻译。');
  });
  tr.__setFetchImpl(mock.fetch);
  const units = makeUnits({ 'p1:0': 'Robust control synthesis.', 'p1:1': 'The LMI is feasible.' });
  const start = await tr.translateStart({ projectRoot: project, units });
  const { last } = await pollAll(start.jobId);
  assert.ok(last.state === 'done' || last.state === 'error');
  assert.ok(last.errors.length >= 1);
  assert.equal(mock.calls, 6, 'retry the batch, then isolate the two sentences');
});

// ---------------------------------------------------------------------------
await test('manual retry isolates failed text, checks marker identity and reuses original cache', async () => {
  await resetGlobalSettings({ registryKey: 'sk-isolate' });
  resetTranslateState();
  const projectRoot = await freshProject('isolated-retry');
  const units = makeUnits({ 'p1:0': 'First sentence.', 'p2:0': 'Using ⟦M3⟧ and ⟦R4⟧.' });
  units[1].paragraphText = 'Other paragraph content';
  const params = { projectRoot, units, relPath: 'main.tex', docContext: 'Paper title' };
  const mock = mockFetch(async ({ opts }) => {
    const { messages } = JSON.parse(opts.body);
    const prompt = messages[1].content;
    if (prompt.includes('First sentence')) return makeChatResponse('{"zh":"第一句。"}');
    if (prompt.includes('Paper title')) return makeChatResponse('{"zh":"缺失标记。"}');
    assert.equal(prompt, 'Using PTREF1END and PTREF2END.');
    return makeChatResponse(messages.length === 2 ? '{"zh":"PTREF1END 和 PTREF1END"}' :
      '{"zh":"使用 PTREF1END 和 PTREF2END。"}');
  });
  tr.__setFetchImpl(mock.fetch);
  const first = await pollAll((await tr.translateStart(params)).jobId);
  assert.equal(first.results.length, 1);
  assert.match(first.last.errors[0].message, /标记/);
  const retry = await pollAll((await tr.translateStart({ ...params, units: [units[1]], retryFailed: true })).jobId);
  assert.equal(retry.last.errors.length, 0);
  assert.equal(retry.results[0].zh, '使用 ⟦M3⟧ 和 ⟦R4⟧。');
  assert.equal((await tr.translateStart(params)).cached, 2);
  assert.equal(mock.calls, 5);
});

await test('isolated retries never cache a refusal or a damaged formula', async () => {
  await resetGlobalSettings({ registryKey: 'sk-retry-invalid' });
  resetTranslateState();
  const projectRoot = await freshProject('invalid-retry');
  const units = makeUnits({ 'p1:0': 'Assume ⟦M0⟧.', 'p1:1': 'Then it follows.' });
  const mock = mockFetch(async ({ opts }) => {
    const text = JSON.parse(opts.body).messages[1].content;
    return makeChatResponse(text.includes('Assume') ? '{"zh":"假设 PTREF2END。"}' : '{"zh":"抱歉，我无法翻译。"}');
  });
  tr.__setFetchImpl(mock.fetch);
  for (let pass = 0; pass < 2; pass++) {
    const start = await tr.translateStart({ projectRoot, units, retryFailed: true });
    assert.equal(start.cached, 0);
    const { results, last } = await pollAll(start.jobId);
    assert.equal(results.length, 0);
    assert.equal(last.errors.length, 2);
    assert.match(last.errors.find(e => e.unitId === 'p1:0').message, /标记/);
  }
});

section('translate.js: selection translation (LRU)');

await test('selection translate caches by text+context and tolerates quotes/JSON/fences', async () => {
  await resetGlobalSettings({ registryKey: 'sk-sel' });
  resetTranslateState();
  let calls = 0;
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    calls += 1;
    if (calls === 1) return makeChatResponse('“模型预测控制”');
    if (calls === 2) return makeChatResponse('```json\n{"zh":"滑模控制"}\n```');
    return makeChatResponse('{"translation":"反馈线性化"}');
  });
  tr.__setFetchImpl(mock.fetch);
  const first = await tr.translateSelection({ text: 'Model predictive control', context: 'stability analysis' });
  assert.deepEqual(first, { zh: '模型预测控制', cached: false });
  assert.equal(mock.calls, 1);
  const second = await tr.translateSelection({ text: 'Model predictive control', context: 'stability analysis' });
  assert.deepEqual(second, { zh: '模型预测控制', cached: true });
  assert.equal(mock.calls, 1);
  const otherContext = await tr.translateSelection({ text: 'Model predictive control', context: 'another paragraph' });
  assert.deepEqual(otherContext, { zh: '滑模控制', cached: false });
  assert.equal(mock.calls, 2);
  const jsonAnswer = await tr.translateSelection({ text: 'feedback linearization', context: 'section 3' });
  assert.deepEqual(jsonAnswer, { zh: '反馈线性化', cached: false });
  assert.equal(mock.calls, 3);
  assert.ok(mock.requests[0].system.includes('只返回译文'));
  assert.ok(mock.requests[0].system.includes('⟦M0⟧'));
});

await test('selection translate requires an API key', async () => {
  await resetGlobalSettings({ registryKey: null });
  resetTranslateState();
  await assert.rejects(tr.translateSelection({ text: 'sliding mode control' }), (error) => {
    assert.equal(error.code, 'NO_API_KEY');
    assert.match(error.message, /API Key/);
    return true;
  });
});

await test('selection LRU is bounded at 200 entries (oldest evicted)', async () => {
  await resetGlobalSettings({ registryKey: 'sk-lru' });
  resetTranslateState();
  let calls = 0;
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    calls += 1;
    return makeChatResponse(`译文${calls}`);
  });
  tr.__setFetchImpl(mock.fetch);
  for (let i = 0; i < 205; i += 1) {
    const result = await tr.translateSelection({ text: `selected sentence number ${i}` });
    assert.equal(result.cached, false);
  }
  assert.ok(tr.__selectionCacheSize() <= 200, `LRU size ${tr.__selectionCacheSize()} > 200`);
  const evicted = await tr.translateSelection({ text: 'selected sentence number 0' });
  assert.equal(evicted.cached, false, 'oldest entry should be evicted');
  const stillCached = await tr.translateSelection({ text: 'selected sentence number 204' });
  assert.equal(stillCached.cached, true);
});

// ---------------------------------------------------------------------------
section('translate.js: word dictionary (Round 3)');
// ---------------------------------------------------------------------------

function dictJson(overrides = {}) {
  return JSON.stringify({
    phonetic: '/ˈmɒdl/',
    partOfSpeech: 'n.',
    meanings: [{ pos: 'n.', zh: '模型' }, { pos: 'n.', zh: '模式' }],
    domainNote: '控制领域中指被控对象/系统模型。',
    ...overrides,
  });
}

/** Deterministic letter-only word for LRU tests (digits are not valid in words). */
function wordForIndex(index) {
  let n = index + 1;
  let suffix = '';
  while (n > 0) {
    n -= 1;
    suffix = String.fromCharCode(97 + (n % 26)) + suffix;
    n = Math.floor(n / 26);
  }
  return `w${suffix}`;
}

await test('lookupWord returns IPA/词性/释义/domainNote via deepseek-flash', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse(dictJson());
  });
  tr.__setFetchImpl(mock.fetch);
  const entry = await tr.lookupWord({ word: 'model' });
  assert.deepEqual(entry, {
    word: 'model',
    phonetic: '/ˈmɒdl/',
    partOfSpeech: 'n.',
    meanings: [{ pos: 'n.', zh: '模型' }, { pos: 'n.', zh: '模式' }],
    domainNote: '控制领域中指被控对象/系统模型。',
    cached: false,
  });
  assert.equal(mock.calls, 1);
  const request = mock.requests[0];
  assert.equal(request.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(request.body.model, 'deepseek-flash', 'dictionary prefers the low-latency model');
  assert.equal(request.body.stream, false);
  assert.equal(request.body.temperature, 0.2);
  assert.equal(request.body.max_tokens, 700);
  assert.equal(request.headers.authorization, 'Bearer sk-dict');
  assert.equal(request.system, tr.DICT_SYSTEM_PROMPT);
  assert.ok(request.system.includes('IPA'));
  assert.ok(request.system.includes('domainNote'));
  assert.ok(request.userContent.includes('单词：model'));
});

await test('DMXAPI translation and dictionary use the configured model and isolated credentials', async () => {
  await resetGlobalSettings({ envKey: 'test-deepseek-env' });
  resetTranslateState();
  await settingsMod.saveSettings({ apiKey: 'test-deepseek-manual' });
  await settingsMod.saveSettings({ apiBase: 'https://dmxapi.cn', model: 'deepseek-v4.1-flash-1017' });
  const empty = await tr.getSettings();
  assert.equal(empty.apiBase, 'https://www.dmxapi.cn/v1');
  assert.equal(empty.hasApiKey, false);
  assert.equal(empty.hasStoredApiKey, false);
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    const request = state.requests.at(-1);
    if (request.texts.length) return makeChatResponse(batchJson(request.texts));
    return makeChatResponse(request.system === tr.DICT_SYSTEM_PROMPT ? dictJson() : '系统是稳定的。');
  });
  tr.__setFetchImpl(mock.fetch);
  await assert.rejects(tr.translateSelection({ text: 'The system remains stable.' }), { code: 'NO_API_KEY' });
  assert.equal(mock.calls, 0);

  const saved = await tr.saveSettings({ patch: { apiKey: 'test-dmx-translation' } });
  assert.equal(saved.hasStoredApiKey, true);
  assert.equal(saved.keySource, 'settings');
  assert.equal(Object.hasOwn(saved, 'dmxProfiles'), false);
  assert.equal(Object.hasOwn(saved, 'apiKey'), false);
  assert.equal((await tr.translateSelection({ text: 'The system remains stable.' })).zh, '系统是稳定的。');
  assert.equal((await tr.lookupWord({ word: 'model' })).word, 'model');
  const project = await freshProject('dmx-document');
  const job = await tr.translateStart({ projectRoot: project, units: makeUnits({ 'p1:0': 'The plant is stable.' }) });
  const translated = await pollAll(job.jobId);
  assert.equal(translated.last.state, 'done');
  assert.equal(translated.results[0].zh, '译文0：The plant is stable.');
  for (const request of mock.requests) {
    assert.equal(request.url, 'https://www.dmxapi.cn/v1/chat/completions');
    assert.equal(request.body.model, 'deepseek-v4.1-flash-1017');
    assert.equal(request.headers.authorization, 'Bearer test-dmx-translation');
  }

  await settingsMod.saveSettings({ apiBase: 'https://ssvip.dmxapi.com/v1' });
  assert.equal((await tr.getSettings()).hasApiKey, false);
  process.env.DMXAPI_API_KEY = 'test-dmx-env';
  try {
    assert.equal((await tr.getSettings()).hasApiKey, false, 'the default DMXAPI environment token is for China');
    process.env.DMXAPI_BASE_URL = 'https://ssvip.dmxapi.com/v1';
    assert.equal((await tr.getSettings()).keySource, 'env');
  } finally {
    delete process.env.DMXAPI_API_KEY;
    delete process.env.DMXAPI_BASE_URL;
  }
  await settingsMod.saveSettings({ apiBase: 'https://api.deepseek.com' });
  assert.equal(await settingsMod.resolveApiKey(), 'test-deepseek-env');
  assert.equal((await tr.getSettings()).hasStoredApiKey, true);
  await assert.rejects(settingsMod.saveSettings({ apiBase: 'http://www.dmxapi.cn/v1' }), { code: 'BAD_SETTINGS' });
});

await test('lookupWord accepts fenced JSON output', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse(`\`\`\`json\n${dictJson({ phonetic: '/plɑːnt/' })}\n\`\`\``);
  });
  tr.__setFetchImpl(mock.fetch);
  const entry = await tr.lookupWord({ word: 'plant' });
  assert.equal(entry.phonetic, '/plɑːnt/');
  assert.equal(entry.domainNote, '控制领域中指被控对象/系统模型。');
  assert.equal(entry.cached, false);
});

await test('lookupWord fills defaults when fields are missing', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse('{"word":"observer"}');
  });
  tr.__setFetchImpl(mock.fetch);
  const entry = await tr.lookupWord({ word: 'observer' });
  assert.deepEqual(entry, {
    word: 'observer',
    phonetic: null,
    partOfSpeech: null,
    meanings: [],
    domainNote: '',
    cached: false,
  });
});

await test('lookupWord tolerates alternate JSON keys and string meanings', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse(JSON.stringify({ ipa: '/bækˈstepɪŋ/', pos: 'v.', meanings: ['反步法', '回溯'], domain_note: 'backstepping 是控制理论固定译法。' }));
  });
  tr.__setFetchImpl(mock.fetch);
  const entry = await tr.lookupWord({ word: 'backstepping' });
  assert.equal(entry.phonetic, '/bækˈstepɪŋ/');
  assert.equal(entry.partOfSpeech, 'v.');
  assert.deepEqual(entry.meanings, [{ pos: '', zh: '反步法' }, { pos: '', zh: '回溯' }]);
  assert.equal(entry.domainNote, 'backstepping 是控制理论固定译法。');
});

await test('lookupWord rejects invalid words with DICT_BAD_WORD and no HTTP call', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async () => {
    throw new Error('should not fetch for invalid words');
  });
  tr.__setFetchImpl(mock.fetch);
  const badWords = ['', '   ', 'two words', '123', `${'a'.repeat(65)}`, 'model!', '--'];
  for (const word of badWords) {
    await assert.rejects(tr.lookupWord({ word }), (error) => {
      assert.equal(error.code, 'DICT_BAD_WORD');
      assert.match(error.message, /[\u4e00-\u9fa5]/);
      return true;
    });
  }
  assert.equal(mock.calls, 0);
});

await test('lookupWord without an API key throws CHAT_NO_KEY and makes no request', async () => {
  await resetGlobalSettings({ registryKey: null });
  resetTranslateState();
  const mock = mockFetch(async () => {
    throw new Error('should not fetch without a key');
  });
  tr.__setFetchImpl(mock.fetch);
  await assert.rejects(tr.lookupWord({ word: 'model' }), (error) => {
    assert.equal(error.code, 'CHAT_NO_KEY');
    assert.match(error.message, /API Key/);
    return true;
  });
  assert.equal(mock.calls, 0);
});

await test('lookupWord caches case-insensitively by model|word and serves hits', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse(dictJson());
  });
  tr.__setFetchImpl(mock.fetch);
  const first = await tr.lookupWord({ word: 'model' });
  assert.equal(first.cached, false);
  assert.equal(mock.calls, 1);
  const hit = await tr.lookupWord({ word: 'model' });
  assert.equal(hit.cached, true);
  assert.equal(hit.phonetic, '/ˈmɒdl/');
  assert.equal(mock.calls, 1, 'cache hit must not call the API again');
  const caseHit = await tr.lookupWord({ word: 'Model' });
  assert.equal(caseHit.cached, true);
  assert.equal(caseHit.word, 'Model');
  assert.equal(mock.calls, 1, 'cache key is case-insensitive');
  const context = 'The model predicts future states.';
  const contextMiss = await tr.lookupWord({ word: 'model', context, researchField: '非线性控制' });
  assert.equal(contextMiss.cached, false);
  const contextHit = await tr.lookupWord({ word: 'model', context, researchField: '非线性控制' });
  assert.equal(contextHit.cached, true);
  assert.equal(mock.calls, 2);

  const domainMiss = await tr.lookupWord({ word: 'model', context, researchField: '统计学习' });
  assert.equal(domainMiss.cached, false);
  assert.equal(mock.calls, 3);
});

await test('lookupWord passes context into the prompt and truncates it', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse(dictJson());
  });
  tr.__setFetchImpl(mock.fetch);
  const longContext = `${'The controller computes an optimal input '.repeat(30)}TAIL_MARKER`;
  await tr.lookupWord({ word: 'predictive', context: longContext });
  const request = mock.requests[0];
  assert.ok(request.userContent.includes('选词所在句子'));
  assert.ok(request.userContent.includes('The controller computes an optimal input'));
  assert.ok(!request.userContent.includes('TAIL_MARKER'), 'context is truncated before the tail marker');
});

await test('lookupWord maps timeouts to DICT_TIMEOUT', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  tr.__setTimingForTests({ dictTimeoutMs: 25 });
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    await abortableDelay(opts.signal, 1000);
    return makeChatResponse(dictJson());
  });
  tr.__setFetchImpl(mock.fetch);
  await assert.rejects(tr.lookupWord({ word: 'model' }), (error) => {
    assert.equal(error.code, 'DICT_TIMEOUT');
    assert.match(error.message, /超时/);
    return true;
  });
  tr.__setTimingForTests({ dictTimeoutMs: 15000 });
});

await test('lookupWord surfaces HTTP/network errors in Chinese, never raw fetch errors', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  tr.__setFetchImpl(async () => makeHttpResponse(500, { error: { message: 'unavailable' } }));
  await assert.rejects(tr.lookupWord({ word: 'model' }), (error) => {
    assert.equal(error.code, 'DICT_HTTP_500');
    assert.match(error.message, /服务暂时不可用/);
    return true;
  });

  resetTranslateState();
  tr.__setFetchImpl(async () => makeHttpResponse(401, { error: { message: 'bad key' } }));
  await assert.rejects(tr.lookupWord({ word: 'model' }), (error) => {
    assert.equal(error.code, 'DICT_HTTP_401');
    assert.match(error.message, /API Key 无效/);
    return true;
  });

  resetTranslateState();
  tr.__setFetchImpl(async () => {
    throw new Error('ECONNREFUSED');
  });
  await assert.rejects(tr.lookupWord({ word: 'model' }), (error) => {
    assert.equal(error.code, 'DICT_NETWORK');
    assert.match(error.message, /无法连接 DeepSeek API/);
    return true;
  });
});

await test('lookupWord rejects unparseable model output with DICT_PARSE_FAILED', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse('抱歉，我无法给出这个词的词典信息。');
  });
  tr.__setFetchImpl(mock.fetch);
  await assert.rejects(tr.lookupWord({ word: 'model' }), (error) => {
    assert.equal(error.code, 'DICT_PARSE_FAILED');
    assert.match(error.message, /无法解析/);
    return true;
  });
  assert.equal(mock.calls, 1, 'a parse failure does not retry the fallback model');
});

await test('lookupWord falls back to settings.chatModel on a model error', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    if (state.calls === 1) return makeHttpResponse(400, { error: { message: 'Model Not Exist' } });
    return makeChatResponse(dictJson());
  });
  tr.__setFetchImpl(mock.fetch);
  const entry = await tr.lookupWord({ word: 'finite' });
  assert.equal(entry.cached, false);
  assert.equal(mock.calls, 2);
  assert.equal(mock.requests[0].body.model, 'deepseek-flash');
  assert.equal(mock.requests[1].body.model, 'deepseek-v4-pro', 'fallback uses settings.chatModel');
});

await test('lookupWord can be cancelled via AbortSignal', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const controller = new AbortController();
  tr.__setFetchImpl(async (url, opts) => {
    await abortableDelay(opts.signal, 1000);
    return makeChatResponse(dictJson());
  });
  const pending = tr.lookupWord({ word: 'model', signal: controller.signal });
  const assertion = assert.rejects(pending, (error) => {
    assert.equal(error.code, 'DICT_CANCELLED');
    return true;
  });
  await sleep(10);
  controller.abort();
  await assertion;
});

await test('word dictionary LRU is bounded at 500 entries', async () => {
  await resetGlobalSettings({ registryKey: 'sk-dict' });
  resetTranslateState();
  const mock = mockFetch(async ({ url, opts, state }) => {
    recordBatchRequest(state, url, opts);
    return makeChatResponse(dictJson());
  });
  tr.__setFetchImpl(mock.fetch);
  for (let i = 0; i < 505; i += 1) {
    const entry = await tr.lookupWord({ word: wordForIndex(i) });
    assert.equal(entry.cached, false);
  }
  assert.ok(tr.__dictCacheSize() <= 500, `dictionary LRU size ${tr.__dictCacheSize()} > 500`);
  const evictedWord = wordForIndex(0);
  const evicted = await tr.lookupWord({ word: evictedWord });
  assert.equal(evicted.cached, false, 'oldest dictionary entry should be evicted');
  const stillCached = await tr.lookupWord({ word: wordForIndex(504) });
  assert.equal(stillCached.cached, true);
});

// ---------------------------------------------------------------------------
await test('smartTerm: both languages, field, model, no invented counts or paper text',async()=>{
  await resetGlobalSettings({registryKey:'sk-test'});
  resetTranslateState();
  await settingsMod.saveSettings({model:'deepseek-chat',chatModel:'deepseek-reasoner'});
  const mock=mockFetch(({opts})=>{
    const body=JSON.parse(opts.body);
    const q=JSON.parse(body.messages[1].content);
    assert.equal(q.field,'自动控制');
    assert.equal(body.model,q.target==='English'?'deepseek-chat':'deepseek-reasoner');
    assert.ok(!body.messages[1].content.includes('private example'));
    assert.equal(body.messages[0].content.includes('verdict'),q.target!=='English');
    return makeChatResponse(JSON.stringify({translation:q.target==='English'?'persistent excitation':'持续激励',
      count:9999,verdict:'standard',reason:'用于描述激励条件。',alternative:'wrong',variants:['Persistent excitation','Persistency of excitation','persistency of excitation','无关',false]}));
  });
  tr.__setFetchImpl(mock.fetch);
  const data=await tr.smartTerm({field:'自动控制',term:'持续激励',pages:['private example']});
  assert.equal(data.translation,'persistent excitation');
  assert.deepEqual(data.variants,['persistency of excitation']);
  assert.equal(data.count,undefined);
  assert.equal(data.verdict,undefined);
  assert.equal(data.reason,undefined);
  const english=await tr.smartTerm({field:'自动控制',term:'persistent excitation',useChat:true});
  assert.equal(english.translation,'持续激励');
  assert.equal(english.verdict,'standard');
  assert.equal(english.alternative,'');
  await assert.rejects(tr.smartTerm({term:' '}));
  tr.__setFetchImpl(mockFetch(()=>makeChatResponse('bad')).fetch);
  await assert.rejects(tr.smartTerm({term:'control'}));
});

await test('smartTerm: suggest wording only for a definite issue, never fabricate a verdict',async()=>{
  let verdict='revise';
  const response=()=>makeChatResponse(JSON.stringify({translation:'控制输入',verdict,reason:'需明确是否指系统输入。',alternative:'control input'}));
  tr.__setFetchImpl(mockFetch(response).fetch);
  const lookup=()=>tr.smartTerm({term:'control signal'});
  assert.equal((await lookup()).alternative,'control input');
  verdict='context';
  assert.equal((await lookup()).alternative,'');
  verdict='unknown';
  await assert.rejects(lookup(),/学术用词判断/);
});

await test('verifyTerm: separate writing technique and advice; reject unsupported conclusions',async()=>{
  await resetGlobalSettings({registryKey:'sk-test'});
  resetTranslateState();
  const params={term:'However',field:'Control',confirmed:true,samples:[
    {excerpt:'However, it fails.',title:'Example',venue:'Journal',locator:'local-only'}]};
  let prompt='',item={id:1,relation:'usage',reason:'转折引出局限。',advice:'说明适用条件。'};
  tr.__setFetchImpl(mockFetch(({opts})=>{
    const {messages}=JSON.parse(opts.body);
    prompt=messages[0].content;
    assert.doesNotMatch(messages[1].content,/local-only/);
    return makeChatResponse(JSON.stringify({items:[item]}));
  }).fetch);
  await assert.rejects(tr.verifyTerm({...params,aspect:'unknown'}),/角度/);
  assert.equal(prompt,'');
  for (const [aspect,name] of Object.entries({paragraph:'段落组织',argument:'论证方式',sentence:'句式表达'})) {
    const result=await tr.verifyTerm({...params,aspect});
    assert.ok(prompt.includes(name));
    assert.equal(result.items[0].advice,item.advice);
  }
  item.relation='uncertain';
  assert.equal((await tr.verifyTerm({...params,aspect:'argument'})).items[0].advice,undefined);
  item.relation='different';
  await assert.rejects(tr.verifyTerm({...params,aspect:'sentence'}));
  item.advice='';
  await assert.rejects(tr.verifyTerm({...params,aspect:'sentence',context:'Draft.'}));
});

await test('verifyTerm: preserve definition, bind each assessment to the local excerpt and reject incorrect IDs',async()=>{
  await resetGlobalSettings({registryKey:'sk-test'});
  resetTranslateState();
  const params={term:'gain',field:'自动控制 / 系统辨识',context:'Here gain denotes the estimator gain.',confirmed:true,
    samples:['The estimator gain is fixed.','The gain in wealth is significant.','The feedback gain is small.','[5] Gain.']
      .map(excerpt=>({excerpt,title:'Example',venue:'Journal',path:'private path'}))};
  let items=['same','offField','different','uncertain'].map((relation,i)=>({id:i+1,relation,reason:'测试依据',page:999})).reverse();
  let calls=0;
  tr.__setFetchImpl(mockFetch(({opts})=>{
    calls++;
    const {messages}=JSON.parse(opts.body);
    assert.ok(!messages[1].content.includes('private path'));
    assert.ok(messages[0].content.includes('题名'));
    if (JSON.parse(messages[1].content).context) assert.ok(messages[0].content.includes('作者明确给出的定义'));
    return makeChatResponse(JSON.stringify({items}));
  }).fetch);
  await assert.rejects(tr.verifyTerm({...params,confirmed:false}));
  await assert.rejects(tr.verifyTerm({...params,samples:[]}));
  await assert.rejects(tr.verifyTerm({...params,field:' '}));
  assert.equal(calls,0);
  const result=await tr.verifyTerm(params);
  assert.deepEqual(result.items.map(v=>v.relation),['same','offField','different','uncertain']);
  assert.equal(result.items[0].page,undefined);
  Object.assign(items[3],{quote:'estimator gain',field:'控制',meaning:'增益',object:'估计器',collocation:'名词修饰'});
  const detailed=await tr.verifyTerm({...params,detailed:true});
  assert.equal(detailed.items[0].details.quote,'estimator gain');
  assert.equal(detailed.items[0].details.object,'估计器');
  assert.equal(detailed.items[2].relation,'uncertain');
  const duplicate={...params,samples:[{...params.samples[0],excerpt:'The estimator gain and the feedback gain.',match:'gain',offset:36},...params.samples.slice(1)]};
  assert.equal((await tr.verifyTerm({...duplicate,detailed:true})).items[0].relation,'uncertain');
  items[3].quote='feedback gain';
  assert.equal((await tr.verifyTerm({...duplicate,detailed:true})).items[0].relation,'same');
  items[3].quote='invented gain';
  assert.equal((await tr.verifyTerm({...params,detailed:true})).items[0].relation,'uncertain');
  items[3].quote='is fixed';
  assert.equal((await tr.verifyTerm({...params,detailed:true})).items[0].relation,'uncertain');
  await assert.rejects(tr.verifyTerm({...params,context:''}));
  items[3].id=4;
  await assert.rejects(tr.verifyTerm(params));
  items[3].id=9;
  await assert.rejects(tr.verifyTerm(params));
  items=[{id:1,relation:'usage',reason:'描述估计器增益。'}];
  assert.equal((await tr.verifyTerm({...params,context:'',samples:params.samples.slice(0,1)})).items[0].relation,'usage');
});

section('translate.js: settings RPC & validation');

await test('getSettings/saveSettings expose the contract shape and never the key', async () => {
  await resetGlobalSettings({ registryKey: null });
  resetTranslateState();
  // Required contract fields (publicSettings may carry extra fields such as defaultProject).
  const shape = ['apiBase', 'chatModel', 'concurrency', 'glossary', 'hasApiKey', 'keySource', 'model'];
  let current = await tr.getSettings();
  for (const key of shape) assert.ok(Object.prototype.hasOwnProperty.call(current, key), `getSettings missing ${key}`);
  assert.equal('apiKey' in current, false);
  assert.equal(current.hasApiKey, false);
  assert.equal(current.keySource, 'none');
  assert.equal(current.chatModel, 'deepseek-v4-pro');

  const saved = await tr.saveSettings({ patch: { model: 'deepseek-chat', concurrency: 2, glossary: 'MPC → 模型预测控制' } });
  assert.equal(saved.concurrency, 2);
  assert.equal(saved.glossary, 'MPC → 模型预测控制');
  assert.equal(saved.chatModel, 'deepseek-v4-pro');
  assert.equal('apiKey' in saved, false);
  for (const key of shape) assert.ok(Object.prototype.hasOwnProperty.call(saved, key), `saveSettings missing ${key}`);

  const chatModelSaved = await tr.saveSettings({ patch: { chatModel: 'deepseek-flash' } });
  assert.equal(chatModelSaved.chatModel, 'deepseek-flash');
  assert.equal((await tr.getSettings()).chatModel, 'deepseek-flash');

  const withKey = await tr.saveSettings({ patch: { apiKey: 'sk-ui-secret-value' } });
  assert.equal(withKey.hasApiKey, true);
  assert.equal(withKey.keySource, 'settings');
  assert.equal(JSON.stringify(withKey).includes('sk-ui-secret-value'), false);

  const cleared = await tr.saveSettings({ patch: { apiKey: '' } });
  assert.equal(cleared.hasApiKey, false);
  assert.equal(JSON.stringify(await tr.getSettings()).includes('sk-ui-secret-value'), false);
});

await test('custom glossary is injected into the batch system prompt', async () => {
  await resetGlobalSettings({ registryKey: 'sk-gloss' });
  resetTranslateState();
  await settingsMod.saveSettings({ glossary: 'model predictive control → 模型预测控制（自定义）' });
  settingsMod.__clearApiKeyCache();
  const project = await freshProject('glossary');
  const mock = mockFetch(validBatchHandler);
  tr.__setFetchImpl(mock.fetch);
  const start = await tr.translateStart({ projectRoot: project, units: makeUnits({ 'p1:0': 'The controller stabilizes the plant.' }) });
  await pollAll(start.jobId);
  assert.ok(mock.requests[0].system.includes('用户附加术语表'));
  assert.ok(mock.requests[0].system.includes('模型预测控制（自定义）'));
});

await test('translateStart / translatePoll validate their inputs', async () => {
  await resetGlobalSettings({ registryKey: 'sk-validate' });
  resetTranslateState();
  const project = await freshProject('validate');
  await assert.rejects(tr.translateStart({ projectRoot: '', units: [] }), (error) => error.code === 'BAD_PROJECT');
  await assert.rejects(tr.translateStart({ projectRoot: project, units: [] }), (error) => {
    assert.equal(error.code, 'BAD_UNITS');
    assert.match(error.message, /没有需要翻译的句子/);
    return true;
  });
  await assert.rejects(tr.translatePoll({ jobId: 'does-not-exist', since: 0 }), (error) => error.code === 'JOB_NOT_FOUND');
  await assert.rejects(tr.translateSelection({ text: '   ' }), (error) => error.code === 'BAD_SELECTION');
});

// ---------------------------------------------------------------------------
// Summary + cleanup
// ---------------------------------------------------------------------------

console.log('');
if (failures.length === 0) {
  console.log(`PASS: ${pass} passed, 0 failed`);
  process.exitCode = 0;
} else {
  console.log(`FAIL: ${pass} passed, ${failures.length} failed`);
  for (const failure of failures) console.log(` - ${failure.name}`);
  process.exitCode = 1;
}
await fs.rm(TMP_ROOT, { recursive: true, force: true }).catch(() => {});
