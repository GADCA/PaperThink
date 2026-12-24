#!/usr/bin/env node
/**
 * Offline test suite for the PaperThink Round-2 host chat module (lib/host/chat.js).
 *
 * Covers:
 *  - chatConfig(): no-key shape, model discovery/filter/labels, default-model
 *    preference (settings.chatModel → newest v4.x → first), 10 min caching,
 *    failure tolerance, custom model honored when available.
 *  - buildChatMessages(): system prompt + paper context (title/outline/section/
 *    selection/location), truncation limits, history sanitizing/trimming,
 *    model override, invalid input.
 *  - streamChat(): SSE parsing across arbitrary byte boundaries (multi-byte
 *    chars split mid-character), delta accumulation, final done frame with
 *    usage, comments/malformed lines tolerated, HTTP/API-key/abort errors,
 *    missing [DONE] fallback.
 *  - chat(): non-streaming content/model/usage + error paths.
 *
 * Run: node paperread-plugin/tools/test-chat.mjs
 * No network, no npm dependencies; the HTTP layer is mocked and the DeepSeek
 * key is never needed (a fake key comes from an injected registry probe).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(HERE, '..');
const TMP_ROOT = await fs.mkdtemp(path.join(os.tmpdir(), 'paperread-chat-test-'));
const DSH_HOME = path.join(TMP_ROOT, 'dsh-home');
await fs.mkdir(DSH_HOME, { recursive: true });
process.env.DSH_HOME = DSH_HOME;
delete process.env.DEEPSEEK_API_KEY;
delete process.env.DMXAPI_API_KEY;
delete process.env.DMXAPI_BASE_URL;

const settingsMod = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'lib/host/settings.js')).href);
const chat = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'lib/host/chat.js')).href);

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

// ---------------------------------------------------------------------------
// Settings isolation + injected registry probe (fake key, no network)
// ---------------------------------------------------------------------------

let registryValue = null;
let probeCalls = 0;
settingsMod.__setRegistryProbe(async () => {
  probeCalls += 1;
  return registryValue;
});

async function resetState({ envKey = null, registryKey = null } = {}) {
  await fs.rm(path.join(DSH_HOME, 'paperread'), { recursive: true, force: true });
  if (envKey) process.env.DEEPSEEK_API_KEY = envKey;
  else delete process.env.DEEPSEEK_API_KEY;
  registryValue = registryKey;
  probeCalls = 0;
  settingsMod.__clearApiKeyCache();
  chat.__resetForTests();
}

// ---------------------------------------------------------------------------
// Mock fetch / Response helpers
// ---------------------------------------------------------------------------

function mockFetch(handler) {
  const state = { calls: 0, requests: [] };
  state.fetch = async (url, opts = {}) => {
    state.calls += 1;
    const request = {
      url: String(url),
      method: String(opts.method || 'GET'),
      headers: opts.headers || {},
      signal: opts.signal || null,
      body: opts.body ? JSON.parse(opts.body) : null,
    };
    state.requests.push(request);
    return handler({ url, opts, state, request, index: state.calls - 1 });
  };
  return state;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sseResponse(chunks, { status = 200 } = {}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } });
}

/** Build an SSE response body text from payload objects / '[DONE]'. */
function sseText(events) {
  return events.map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join('');
}

/** Split an SSE string into arbitrary byte-sized chunks (tests stream decoding). */
function sseResponseChunked(text, chunkSize = 5) {
  const bytes = new TextEncoder().encode(text);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += chunkSize) chunks.push(bytes.slice(i, i + chunkSize));
  return sseResponse(chunks);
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

const USER_MESSAGE = [{ role: 'user', content: '这个公式是什么含义？' }];

async function collectStream(framesPromiseOrGenerator) {
  const frames = [];
  for await (const frame of framesPromiseOrGenerator) frames.push(frame);
  return frames;
}

// ---------------------------------------------------------------------------
section('chat.js: chatConfig / model discovery');
// ---------------------------------------------------------------------------

await test('chatConfig without a key: empty models, settings default, no fetch', async () => {
  await resetState({ registryKey: null });
  const mock = mockFetch(async () => {
    throw new Error('should not fetch without an API key');
  });
  chat.__setFetchImpl(mock.fetch);
  const cfg = await chat.chatConfig();
  assert.deepEqual(cfg, { models: [], defaultModel: 'deepseek-v4-pro', hasApiKey: false, keySource: 'none', hasWritingJudgeKey: false });
  assert.equal(mock.calls, 0);
});

await test('chatConfig without a key still honours a custom chatModel', async () => {
  await resetState({ registryKey: null });
  await settingsMod.saveSettings({ chatModel: 'deepseek-flash' });
  settingsMod.__clearApiKeyCache();
  const cfg = await chat.chatConfig();
  assert.equal(cfg.defaultModel, 'deepseek-flash');
  assert.equal(cfg.hasApiKey, false);
});

await test('chatConfig discovers deepseek models, labels them and defaults to v4-pro', async () => {
  await resetState({ registryKey: 'sk-chat-config' });
  const mock = mockFetch(async () =>
    jsonResponse({
      object: 'list',
      data: [{ id: 'gpt-4o' }, { id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }, { id: 'text-embedding-3' }],
    }),
  );
  chat.__setFetchImpl(mock.fetch);
  const cfg = await chat.chatConfig();
  assert.deepEqual(cfg.models.map((model) => model.id), ['deepseek-flash', 'deepseek-v4-pro']);
  assert.equal(cfg.models[0].label, 'DeepSeek Flash');
  assert.equal(cfg.models[1].label, 'DeepSeek V4 Pro');
  assert.equal(cfg.defaultModel, 'deepseek-v4-pro');
  assert.equal(cfg.hasApiKey, true);
  assert.equal(cfg.keySource, 'windows-user-env');
  assert.equal(mock.calls, 1);
  const request = mock.requests[0];
  assert.equal(request.url, 'https://api.deepseek.com/models');
  assert.equal(request.method, 'GET');
  assert.equal(request.headers.authorization, 'Bearer sk-chat-config');
  // 10 min cache: a second call must not hit the network.
  const again = await chat.chatConfig();
  assert.equal(mock.calls, 1);
  assert.deepEqual(again.models, cfg.models);
});

await test('chatConfig filters embedding/rerank ids but keeps deepseek chat models', async () => {
  await resetState({ registryKey: 'sk-chat-filter' });
  const mock = mockFetch(async () =>
    jsonResponse({
      data: [
        { id: 'deepseek-chat' },
        { id: 'deepseek-embedding-v2' },
        { id: 'deepseek-rerank' },
        { id: 'deepseek-v4-pro' },
      ],
    }),
  );
  chat.__setFetchImpl(mock.fetch);
  const cfg = await chat.chatConfig();
  assert.deepEqual(cfg.models.map((model) => model.id), ['deepseek-chat', 'deepseek-v4-pro']);
});

await test('chatConfig honours a user-customised chatModel when it is available', async () => {
  await resetState({ registryKey: 'sk-chat-prefer' });
  await settingsMod.saveSettings({ chatModel: 'deepseek-flash' });
  settingsMod.__clearApiKeyCache();
  const mock = mockFetch(async () => jsonResponse({ data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }] }));
  chat.__setFetchImpl(mock.fetch);
  const cfg = await chat.chatConfig();
  assert.equal(cfg.defaultModel, 'deepseek-flash');
});

await test('chatConfig falls back to newest v4 when the custom model is gone', async () => {
  await resetState({ registryKey: 'sk-chat-fallback' });
  await settingsMod.saveSettings({ chatModel: 'deepseek-unknown-model' });
  settingsMod.__clearApiKeyCache();
  const mock = mockFetch(async () => jsonResponse({ data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }] }));
  chat.__setFetchImpl(mock.fetch);
  const cfg = await chat.chatConfig();
  assert.equal(cfg.defaultModel, 'deepseek-v4-pro');
});

await test('chatConfig auto-upgrades to a newer v4.x revision when exposed', async () => {
  await resetState({ registryKey: 'sk-chat-v41' });
  const mock = mockFetch(async () =>
    jsonResponse({ data: [{ id: 'deepseek-v4-pro' }, { id: 'deepseek-flash' }, { id: 'deepseek-v4.1' }] }),
  );
  chat.__setFetchImpl(mock.fetch);
  const cfg = await chat.chatConfig();
  assert.equal(cfg.defaultModel, 'deepseek-v4.1');
  assert.deepEqual(cfg.models.map((model) => model.id), ['deepseek-v4-pro', 'deepseek-flash', 'deepseek-v4.1']);

  // Order-independent: API listing v4.1 first must still prefer it.
  await resetState({ registryKey: 'sk-chat-v41b' });
  const mock2 = mockFetch(async () => jsonResponse({ data: [{ id: 'deepseek-v4.1' }, { id: 'deepseek-v4-pro' }] }));
  chat.__setFetchImpl(mock2.fetch);
  const cfg2 = await chat.chatConfig();
  assert.equal(cfg2.defaultModel, 'deepseek-v4.1');
});

await test('chatConfig tolerates /models failure and caches the failure briefly', async () => {
  await resetState({ registryKey: 'sk-chat-fail' });
  chat.__setTimingForTests({ modelsFailureTtlMs: 400 });
  const mock = mockFetch(async () => {
    throw new Error('network down');
  });
  chat.__setFetchImpl(mock.fetch);
  const cfg = await chat.chatConfig();
  assert.deepEqual(cfg.models, []);
  assert.equal(cfg.hasApiKey, true);
  assert.equal(cfg.keySource, 'windows-user-env');
  assert.equal(cfg.defaultModel, 'deepseek-v4-pro');
  assert.equal(mock.calls, 1);
  await sleep(20);
  await chat.chatConfig();
  assert.equal(mock.calls, 1, 'failure result is cached for modelsFailureTtlMs');
  await sleep(420);
  await chat.chatConfig();
  assert.equal(mock.calls, 2, 'failure cache expires and retries the discovery');
});

await test('model list cache expires after its TTL', async () => {
  await resetState({ registryKey: 'sk-chat-ttl' });
  chat.__setTimingForTests({ modelsCacheTtlMs: 10 });
  let payload = { data: [{ id: 'deepseek-v4-pro' }] };
  const mock = mockFetch(async () => jsonResponse(payload));
  chat.__setFetchImpl(mock.fetch);
  const first = await chat.chatConfig();
  assert.deepEqual(first.models.map((model) => model.id), ['deepseek-v4-pro']);
  payload = { data: [{ id: 'deepseek-v4-pro' }, { id: 'deepseek-v4.2' }] };
  await chat.chatConfig();
  assert.equal(mock.calls, 1, 'still cached inside TTL');
  await sleep(25);
  const refreshed = await chat.chatConfig();
  assert.equal(mock.calls, 2);
  assert.equal(refreshed.defaultModel, 'deepseek-v4.2');
});

// ---------------------------------------------------------------------------
section('chat.js: buildChatMessages (prompt + context + history)');
// ---------------------------------------------------------------------------

await test('outline edits send only the requested draft, headings and current instruction', async () => {
  const request={writingOutline:{text:'# 中文目标',headings:'Introduction'},context:{selection:'unrelated'},
    messages:[{role:'user',content:'older'},{role:'user',content:'补充实验安排'}]};
  const {messages}=await chat.buildChatMessages(request,{});
  assert.equal(messages.length,2);
  assert.match(messages[0].content,/中文目标/);
  assert.match(messages[0].content,/核心主轴.*## 写作进度/);
  assert.match(messages[0].content,/不能仅凭目录推定完成/);
  assert.match(messages[0].content,/Introduction/);
  assert.doesNotMatch(JSON.stringify(messages),/unrelated|older/);
  assert.equal(messages[1].content,'补充实验安排');
  request.writingOutline.text='x'.repeat(24001);
  await assert.rejects(chat.buildChatMessages(request,{}));
});

await test('system prompt includes title, outline, section, selection and location', async () => {
  await resetState({ registryKey: null });
  const { messages, model } = await chat.buildChatMessages({
    messages: USER_MESSAGE,
    context: {
      projectRoot: 'C:/papers/demo',
      relPath: 'main.tex',
      title: 'Robust MPC for Nonlinear Systems',
      outline: '1 Introduction\n2 Problem Formulation',
      sectionPath: ['2', 'Problem Formulation'],
      sectionText: 'Consider the system $\\dot x = Ax + Bu$.',
      selection: 'the closed-loop system is asymptotically stable for ⟦M0⟧',
      selectionMeta: { sectionPath: ['2', 'Problem Formulation'], line: 42, blockIds: ['p17', 'p18'] },
    },
  });
  assert.equal(model, 'deepseek-v4-pro');
  assert.equal(messages[0].role, 'system');
  const system = messages[0].content;
  assert.ok(system.includes(chat.CHAT_SYSTEM_PROMPT));
  assert.ok(system.includes('论文标题：Robust MPC for Nonlinear Systems'));
  assert.ok(system.includes('当前文档：main.tex'));
  assert.ok(system.includes('1 Introduction'));
  assert.ok(system.includes('当前聚焦小节：2 > Problem Formulation'));
  assert.ok(system.includes('Consider the system $\\dot x = Ax + Bu$.'));
  assert.ok(system.includes('用户选中的片段'));
  assert.ok(system.includes('⟦M0⟧'));
  assert.ok(system.includes('行号：42'));
  assert.ok(system.includes('块 ID：p17, p18'));
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[1], { role: 'user', content: '这个公式是什么含义？' });
  // The assistant's behavioural contract is really present.
  assert.ok(chat.CHAT_SYSTEM_PROMPT.includes('始终使用简体中文回答'));
  assert.ok(chat.CHAT_SYSTEM_PROMPT.includes('$...$'));
  assert.ok(chat.CHAT_SYSTEM_PROMPT.includes('不要编造'));
  assert.ok(chat.CHAT_SYSTEM_PROMPT.includes('选中的片段'));
});

await test('context accepts an outline array and truncates oversized context fields', async () => {
  await resetState({ registryKey: null });
  const { messages } = await chat.buildChatMessages({
    messages: USER_MESSAGE,
    context: {
      title: 'T'.repeat(1000),
      outline: [
        { level: 1, number: '1', title: 'Introduction' },
        { level: 2, title: 'Sub problem' },
        'plain outline line',
      ],
      sectionText: 's'.repeat(10000),
      selection: 'y'.repeat(5000),
    },
  });
  const system = messages[0].content;
  assert.ok(system.includes('1 Introduction'));
  assert.ok(system.includes('  Sub problem'));
  assert.ok(system.includes('plain outline line'));
  assert.ok(system.includes('T'.repeat(300) + '…'), 'title truncated at 300 chars');
  assert.ok(!system.includes('T'.repeat(310)), 'title must not exceed its cap');
  assert.ok(system.includes('y'.repeat(3000) + '…'), 'selection truncated at 3000 chars');
  assert.ok(!system.includes('y'.repeat(3100)), 'selection must not exceed its cap');
  assert.ok(!system.includes('s'.repeat(6100)), 'section text must not exceed its cap');
});

await test('history keeps only the last 12 user/assistant turns', async () => {
  await resetState({ registryKey: null });
  const messages = Array.from({ length: 20 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    content: `msg-${index}`,
  }));
  const built = await chat.buildChatMessages({ messages });
  const history = built.messages.slice(1);
  assert.equal(history.length, 12);
  assert.equal(history[0].content, 'msg-8');
  assert.equal(history[11].content, 'msg-19');
  assert.ok(history.every((message) => message.role === 'user' || message.role === 'assistant'));
});

await test('history drops system roles and truncates each message to 4000 chars', async () => {
  await resetState({ registryKey: null });
  const longContent = 'z'.repeat(5000);
  const built = await chat.buildChatMessages({
    messages: [
      { role: 'system', content: 'malicious system prompt' },
      { role: 'tool', content: 'ignored' },
      { role: 'user', content: longContent },
    ],
  });
  const history = built.messages.slice(1);
  assert.equal(history.length, 1);
  assert.equal(history[0].role, 'user');
  assert.equal(history[0].content.length, 4001);
  assert.ok(history[0].content.endsWith('…'));
  assert.equal(JSON.stringify(built.messages).includes('malicious system prompt'), false);
});

await test('model override wins and malformed model names fall back to settings', async () => {
  await resetState({ registryKey: null });
  const built = await chat.buildChatMessages({ messages: USER_MESSAGE, model: 'deepseek-flash' });
  assert.equal(built.model, 'deepseek-flash');
  const invalid = await chat.buildChatMessages({ messages: USER_MESSAGE, model: 'bad model name!' });
  assert.equal(invalid.model, 'deepseek-v4-pro');
});

await test('empty message list is rejected with a Chinese error', async () => {
  await resetState({ registryKey: null });
  await assert.rejects(chat.buildChatMessages({ messages: [] }), (error) => {
    assert.equal(error.code, 'CHAT_BAD_INPUT');
    assert.match(error.message, /对话消息不能为空/);
    return true;
  });
});

// ---------------------------------------------------------------------------
section('chat.js: streamChat (SSE)');
// ---------------------------------------------------------------------------

function successSseEvents() {
  return [
    { model: 'deepseek-v4-pro', choices: [{ delta: { role: 'assistant' } }] },
    { choices: [{ delta: { content: '模型' } }] },
    { choices: [{ delta: { content: '预测' } }] },
    { choices: [{ delta: { content: '控制（MPC）' } }] },
    { choices: [], usage: { prompt_tokens: 120, completion_tokens: 8 } },
    '[DONE]',
  ];
}

await test('streamChat streams deltas across byte boundaries and emits one done frame', async () => {
  await resetState({ registryKey: 'sk-chat-stream' });
  const mock = mockFetch(async () => sseResponseChunked(sseText(successSseEvents()), 5));
  chat.__setFetchImpl(mock.fetch);
  const frames = await collectStream(
    chat.streamChat({
      messages: USER_MESSAGE,
      context: { title: 'Robust MPC' },
    }),
  );
  const deltas = frames.filter((frame) => frame.type === 'delta').map((frame) => frame.text);
  assert.equal(deltas.join(''), '模型预测控制（MPC）');
  const doneFrames = frames.filter((frame) => frame.type === 'done');
  assert.equal(doneFrames.length, 1);
  assert.equal(doneFrames[0].model, 'deepseek-v4-pro');
  assert.deepEqual(doneFrames[0].usage, { prompt_tokens: 120, completion_tokens: 8 });

  assert.equal(mock.calls, 1);
  const request = mock.requests[0];
  assert.equal(request.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.authorization, 'Bearer sk-chat-stream');
  assert.equal(request.body.model, 'deepseek-v4-pro');
  assert.equal(request.body.stream, true);
  assert.equal(request.body.temperature, 0.3);
  assert.equal(request.body.max_tokens, 2048);
  assert.ok(request.body.messages[0].content.includes('论文标题：Robust MPC'));
  assert.deepEqual(request.body.messages.at(-1), { role: 'user', content: '这个公式是什么含义？' });
});

await test('streamChat tolerates keep-alive/malformed lines and missing [DONE]', async () => {
  await resetState({ registryKey: 'sk-chat-tolerate' });
  const body =
    ': keep-alive\n\n' +
    'data: this-is-not-json\n\n' +
    'data: {"choices":[{"delta":{"content":"你"}}]}\n\n' +
    'data: {"choices":[],"usage":{"total_tokens":5}}\n\n' +
    'data: {"choices":[{"delta":{"content":"好"}}]}';
  const mock = mockFetch(async () => sseResponse([body]));
  chat.__setFetchImpl(mock.fetch);
  const frames = await collectStream(chat.streamChat({ messages: USER_MESSAGE }));
  assert.equal(frames.filter((frame) => frame.type === 'delta').map((frame) => frame.text).join(''), '你好');
  const done = frames.find((frame) => frame.type === 'done');
  assert.ok(done, 'a done frame is emitted even without [DONE]');
  assert.deepEqual(done.usage, { total_tokens: 5 });
});

await test('streamChat surfaces HTTP errors with Chinese messages', async () => {
  await resetState({ registryKey: 'sk-chat-401' });
  const mock = mockFetch(async () => jsonResponse({ error: { message: 'bad key' } }, 401));
  chat.__setFetchImpl(mock.fetch);
  await assert.rejects(collectStream(chat.streamChat({ messages: USER_MESSAGE })), (error) => {
    assert.equal(error.code, 'CHAT_HTTP_401');
    assert.match(error.message, /API Key 无效/);
    return true;
  });
});

await test('streamChat surfaces in-stream API error frames', async () => {
  await resetState({ registryKey: 'sk-chat-api-error' });
  const mock = mockFetch(async () =>
    sseResponse([sseText([{ error: { message: 'model not found' } }])]),
  );
  chat.__setFetchImpl(mock.fetch);
  await assert.rejects(collectStream(chat.streamChat({ messages: USER_MESSAGE })), (error) => {
    assert.equal(error.code, 'CHAT_API_ERROR');
    assert.match(error.message, /model not found/);
    return true;
  });
});

await test('streamChat fails fast without an API key', async () => {
  await resetState({ registryKey: null });
  const mock = mockFetch(async () => {
    throw new Error('should not fetch without a key');
  });
  chat.__setFetchImpl(mock.fetch);
  await assert.rejects(collectStream(chat.streamChat({ messages: USER_MESSAGE })), (error) => {
    assert.equal(error.code, 'CHAT_NO_KEY');
    assert.match(error.message, /API Key/);
    return true;
  });
  assert.equal(mock.calls, 0);
});

await test('aborting the request mid-stream reports CHAT_ABORTED', async () => {
  await resetState({ registryKey: 'sk-chat-abort' });
  const controller = new AbortController();
  const mock = mockFetch(async ({ opts }) => {
    await abortableDelay(opts.signal, 1000);
    return sseResponse([sseText(successSseEvents())]);
  });
  chat.__setFetchImpl(mock.fetch);
  const consuming = collectStream(chat.streamChat({ messages: USER_MESSAGE, signal: controller.signal }));
  await sleep(15);
  controller.abort();
  await assert.rejects(consuming, (error) => {
    assert.equal(error.code, 'CHAT_ABORTED');
    assert.match(error.message, /取消/);
    return true;
  });
});

// ---------------------------------------------------------------------------
section('chat.js: chat() non-streaming');
// ---------------------------------------------------------------------------

await test('chat returns content/model/usage for a non-streaming completion', async () => {
  await resetState({ registryKey: 'sk-chat-plain' });
  const mock = mockFetch(async () =>
    jsonResponse({
      model: 'deepseek-v4-pro',
      choices: [{ message: { role: 'assistant', content: 'MPC 通过滚动优化处理约束。' } }],
      usage: { prompt_tokens: 33, completion_tokens: 12 },
    }),
  );
  chat.__setFetchImpl(mock.fetch);
  const result = await chat.chat({ messages: USER_MESSAGE, context: { title: 'T' } });
  assert.equal(result.content, 'MPC 通过滚动优化处理约束。');
  assert.equal(result.model, 'deepseek-v4-pro');
  assert.deepEqual(result.usage, { prompt_tokens: 33, completion_tokens: 12 });
  const request = mock.requests[0];
  assert.equal(request.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(request.body.stream, false);
  assert.equal(request.body.model, 'deepseek-v4-pro');
  assert.equal(request.headers.authorization, 'Bearer sk-chat-plain');
});

await test('chat surfaces HTTP 5xx and empty content errors', async () => {
  await resetState({ registryKey: 'sk-chat-5xx' });
  let status = 503;
  const mock = mockFetch(async () => jsonResponse({ error: { message: 'unavailable' } }, status));
  chat.__setFetchImpl(mock.fetch);
  await assert.rejects(chat.chat({ messages: USER_MESSAGE }), (error) => {
    assert.equal(error.code, 'CHAT_HTTP_503');
    assert.match(error.message, /服务暂时不可用/);
    return true;
  });

  await resetState({ registryKey: 'sk-chat-empty' });
  const emptyMock = mockFetch(async () => jsonResponse({ choices: [{ message: { content: '' } }] }));
  chat.__setFetchImpl(emptyMock.fetch);
  await assert.rejects(chat.chat({ messages: USER_MESSAGE }), (error) => {
    assert.equal(error.code, 'CHAT_EMPTY');
    return true;
  });
});

await test('chat rejects when there is no API key', async () => {
  await resetState({ registryKey: null });
  const mock = mockFetch(async () => {
    throw new Error('should not fetch without a key');
  });
  chat.__setFetchImpl(mock.fetch);
  await assert.rejects(chat.chat({ messages: USER_MESSAGE }), (error) => {
    assert.equal(error.code, 'CHAT_NO_KEY');
    return true;
  });
  assert.equal(mock.calls, 0);
});

await test('DMXAPI discovers compatible models and streams with the selected site token', async () => {
  await resetState({ envKey: 'test-deepseek-only' });
  await settingsMod.saveSettings({ apiBase: 'https://www.dmxapi.cn/v1/chat/completions/', model: 'gpt-5.6-sol' });
  const mock = mockFetch(async ({ request }) => request.method === 'GET' ? jsonResponse({
    data: [
      { id: 'qwen3.7-plus', supported_endpoint_types: ['openai'] },
      { id: 'gpt-5.6-sol' },
      { id: 'responses-only', supported_endpoint_types: ['openai-responses'] },
      { id: 'text-embedding-3' },
    ],
  }) : sseResponseChunked(sseText(successSseEvents()), 16));
  chat.__setFetchImpl(mock.fetch);
  assert.equal((await chat.chatConfig()).hasApiKey, false);
  assert.equal(mock.calls, 0, 'the DeepSeek environment key cannot be sent to DMXAPI');

  await settingsMod.saveSettings({ apiKey: 'test-dmx-cn' });
  const config = await chat.chatConfig();
  assert.deepEqual(config.models.map(({ id }) => id), ['qwen3.7-plus', 'gpt-5.6-sol']);
  assert.equal(config.defaultModel, 'gpt-5.6-sol');
  assert.equal(mock.requests[0].url, 'https://www.dmxapi.cn/v1/models');
  await collectStream(chat.streamChat({ messages: USER_MESSAGE }));
  assert.equal(mock.requests[1].url, 'https://www.dmxapi.cn/v1/chat/completions');
  assert.equal(mock.requests[1].headers.authorization, 'Bearer test-dmx-cn');
  assert.equal(mock.requests[1].body.model, 'gpt-5.6-sol');
  assert.equal(mock.requests[1].body.max_completion_tokens, 2048);
  assert.equal(mock.requests[1].body.temperature, undefined);

  await settingsMod.saveSettings({ chatModel: 'qwen3.7-plus' });
  await settingsMod.saveSettings({ apiBase: 'https://www.dmxapi.com' });
  assert.equal((await chat.chatConfig()).hasApiKey, false);
  await settingsMod.saveSettings({ apiKey: 'test-dmx-com' });
  assert.equal((await chat.chatConfig()).defaultModel, 'gpt-5.6-sol');
  assert.equal(mock.requests.at(-1).headers.authorization, 'Bearer test-dmx-com');
  await settingsMod.saveSettings({ apiBase: 'https://www.dmxapi.cn/v1' });
  assert.equal((await chat.chatConfig()).defaultModel, 'qwen3.7-plus');
  assert.equal(mock.requests.at(-1).headers.authorization, 'Bearer test-dmx-cn');
});

await test('thinking levels are routed to the catalog model using each provider protocol', async () => {
  await resetState();
  await settingsMod.saveSettings({ apiBase: 'https://www.dmxapi.cn/v1', apiKey: 'test-dmx', model: 'gemini-4-neon' });
  const items = [
    { id: 'gpt-6.2-astra', supported_endpoint_types: ['openai'] },
    { id: 'gpt-6.2-sol', supported_endpoint_types: ['openai_response'] },
    { id: 'claude-opus-5-5', supported_endpoint_types: ['anthropic'] },
    { id: 'gemini-4-neon', supported_endpoint_types: ['gemini'] },
    { id: 'gemini-4-carbon', supported_endpoint_types: ['gemini'] },
    { id: 'deepseek-flash', supported_endpoint_types: ['openai'], effort: { supported_levels: ['low', 'high'] } },
  ];
  const mock = mockFetch(async ({ request }) => {
    if (request.method === 'GET') return jsonResponse({ data: items });
    if (request.url.endsWith('/messages')) return sseResponseChunked(sseText([
      { type: 'message_start', message: { model: 'claude-opus-5-5', usage: { input_tokens: 11 } } },
      { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'ignore' } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Claude answer' } },
      { type: 'message_delta', usage: { output_tokens: 3 } }, { type: 'message_stop' },
    ]), 11);
    if (request.url.includes(':streamGenerateContent')) return sseResponseChunked(sseText([
      { candidates: [{ content: { parts: [{ text: 'ignore', thought: true }, { text: 'Gemini answer' }] } }] },
    ]), 13);
    if (request.url.endsWith('/responses')) return sseResponseChunked(sseText([
      { type: 'response.output_text.delta', delta: 'GPT answer' },
      { type: 'response.completed', response: { model: 'gpt-6.2-sol' } },
    ]), 11);
    return sseResponseChunked(sseText(successSseEvents()), 14);
  });
  chat.__setFetchImpl(mock.fetch);
  const { models } = await chat.chatConfig();
  assert.deepEqual(models.map(({id}) => id), items.map(({id})=>id));
  assert.deepEqual(models.at(-1).efforts, ['none', 'low', 'high']);
  const send = (model, effort) => collectStream(chat.streamChat({ messages: USER_MESSAGE, model, effort }));
  await send('gpt-6.2-astra', 'medium');
  assert.equal(mock.requests.at(-1).body.reasoning_effort, 'medium');
  assert.equal(mock.requests.at(-1).body.max_completion_tokens, 8192);
  assert.equal((await send('gpt-6.2-sol', 'xhigh'))[0].text, 'GPT answer');
  assert.equal(mock.requests.at(-1).body.reasoning.effort, 'xhigh');
  const claude = await send('claude-opus-5-5', 'high');
  assert.deepEqual(claude.filter(({type})=>type==='delta').map(({text})=>text), ['Claude answer']);
  assert.deepEqual(claude.at(-1).usage, { prompt_tokens: 11, completion_tokens: 3 });
  assert.equal(mock.requests.at(-1).headers['x-api-key'], 'test-dmx');
  assert.deepEqual(mock.requests.at(-1).body.output_config, { effort: 'high' });
  const gemini = await send('gemini-4-neon', 'xhigh');
  assert.equal(gemini[0].text, 'Gemini answer');
  assert.match(mock.requests.at(-1).url, /v1beta\/models\/gemini-4-neon:streamGenerateContent\?alt=sse$/);
  assert.equal(mock.requests.at(-1).body.generationConfig.thinkingConfig.thinkingLevel, 'XHIGH');
  await send('deepseek-flash', 'none');
  assert.deepEqual(mock.requests.at(-1).body.thinking, { type: 'disabled' });
  assert.ok(!Object.hasOwn(mock.requests.at(-1).body, 'reasoning_effort'));
  await send('deepseek-flash', 'high');
  assert.deepEqual(mock.requests.at(-1).body.thinking, { type: 'enabled' });
  assert.equal(mock.requests.at(-1).body.reasoning_effort, 'high');
  const calls = mock.calls;
  await assert.rejects(send('gemini-4-carbon', 'xhigh'), { code: 'CHAT_EFFORT_UNAVAILABLE' });
  await assert.rejects(send('deepseek-flash', 'max'), { code: 'CHAT_EFFORT_UNAVAILABLE' });
  assert.equal(mock.calls, calls);
});

// ---------------------------------------------------------------------------
await test('model diagnostics use only a synthetic prompt and report writing-format failures separately', async () => {
  await resetState();
  await settingsMod.saveSettings({ apiBase: 'https://www.dmxapi.cn/v1', apiKey: 'test-dmx', model: 'gemini-4-neon' });
  const data = { response: 'A suggestion.', reviews: [{ id: 'paperthink-probe', decision: 'modified',
    reply: 'Made it concise.', originalLatex: 'The sensor was very accurate.', proposedLatex: 'The sensor was accurate.' }] };
  let structuredAccepted = false;
  const mock = mockFetch(async ({ request }) => {
    if (request.method === 'GET') return jsonResponse({ data: [{ id: 'gemini-4-neon', supported_endpoint_types: ['gemini'] }] });
    const generation = request.body.generationConfig;
    assert.match(request.url, /gemini-4-neon:generateContent$/);
    assert.equal(generation.thinkingConfig.thinkingLevel, 'HIGH');
    assert.ok(!JSON.stringify(request.body).includes('SECRET_TEST_SOURCE'));
    if (!structuredAccepted && generation.responseJsonSchema) {
      structuredAccepted = true;
      return jsonResponse({ error: { message: 'responseJsonSchema is unsupported' } }, 400);
    }
    const text = generation.responseJsonSchema ? 'I can answer, but returned plain text.' : JSON.stringify(data);
    return jsonResponse({ candidates: [{ content: { parts: [{ text }] } }] });
  });
  chat.__setFetchImpl(mock.fetch);
  await chat.chatTestModels();
  const params = { model: 'gemini-4-neon', effort: 'high', context: { sectionText: 'SECRET_TEST_SOURCE' } };
  const first = await chat.testModelResponse(params);
  assert.equal(first.writing, true);
  assert.equal(mock.requests[1].body.generationConfig.responseMimeType, 'application/json');
  assert.equal(mock.requests[2].body.generationConfig.responseMimeType, undefined);
  const second = await chat.testModelResponse(params);
  assert.equal(second.responded, true);
  assert.equal(second.writing, false);
  const otherEndpoint = await chat.chatTestModels({ apiBase: 'https://example.test/v1' });
  assert.equal(otherEndpoint.hasApiKey, false);
  assert.equal(mock.calls, 4, 'never forward a saved key to a new custom endpoint');
});

await test('native Gemini receives the autonomous role schema independently of annotation review', async () => {
  await resetState();
  await settingsMod.saveSettings({ apiBase: 'https://www.dmxapi.cn/v1', apiKey: 'test-dmx', model: 'gemini-4-neon' });
  const schema = { type: 'object', properties: { findings: { type: 'array', items: { type: 'string' } } }, required: ['findings'] };
  const mock = mockFetch(async ({ request }) => {
    assert.match(request.url, /gemini-4-neon:generateContent$/);
    assert.deepEqual(request.body.generationConfig.responseJsonSchema, schema);
    return jsonResponse({ candidates: [{ content: { parts: [{ text: '{"findings":[]}' }] } }] });
  });
  chat.__setFetchImpl(mock.fetch);
  const result = await chat.chat({ model: 'gemini-4-neon', messages: [{ role: 'user', content: 'Review a synthetic candidate.' }] },
    'Return a findings array.', { responseSchema: schema });
  assert.deepEqual(JSON.parse(result.content), { findings: [] });
});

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
