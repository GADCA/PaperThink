import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createDesktopUpdater, createPublicReleaseChecker, readVersionNotes } from '../lib/host/desktop-updates.js';
import { updateTransport, windowsProxy } from '../lib/host/update-network.js';
import { createServer } from 'node:http';
import { sha256 } from '../lib/host/update-format.js';

test('settings and upgrade notices share grouped local notes without download links', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const { changes } = await readVersionNotes(root, '1.4.0');
  assert.deepEqual(changes.map(row => row.group), ['features', 'features', 'features', 'fixes', 'fixes', 'fixes']);
  assert.equal(changes[0].title, '帮我想');
  assert.ok(changes.every(row => row.detail && !row.detail.includes('https://')));
  assert.equal((await readVersionNotes(root, '1.3.2')).changes.length, 4);
  assert.deepEqual((await readVersionNotes(root, '1.0.999')).changes, []);
});

const baseline = {
  'PaperThink.exe': 'desktop shell',
  'runtime/node.exe': 'bundled executable',
  'runtime/WebView2Loader.dll': 'bundled loader',
  'app/desktop/backend.mjs': 'backend',
  'app/client.js': 'old client',
  'app/assets/remaining.txt': 'static asset',
  'app/retired.txt': 'old asset',
};

function publish(files, version, key) {
  const entries = Object.entries(files).map(([name, value]) => ({ path: name, sha256: sha256(value), size: Buffer.byteLength(value) }));
  const bytes = Buffer.from(JSON.stringify({ schema: 1, product: 'PaperThink', platform: 'win-x64', version, files: entries }));
  return {
    id: sha256(bytes).slice(0, 32),
    body: { payload: bytes.toString('base64'), signature: sign(null, bytes, key).toString('base64') },
    artifacts: new Map(Object.values(files).map((bytes) => [sha256(bytes), bytes])),
  };
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'paperthink-desktop-update-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const keys = generateKeyPairSync('ed25519');
  const running = '1'.repeat(32);
  const snapshot = path.join(root, 'desktop-releases', running);
  const active = path.join(root, 'current-desktop-release.txt');
  for (const [file, value] of Object.entries(baseline)) {
    const target = path.join(snapshot, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, value);
  }
  await fs.writeFile(path.join(snapshot, 'desktop-version.json'), JSON.stringify({ version: '1.0.0', id: running }));
  await fs.writeFile(active, running + '\n');
  await fs.writeFile(path.join(root, 'update-channel.json'), JSON.stringify({
    feedUrl: 'https://publisher.example/releases/update-win-x64.json', publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }),
  }));
  return { keys, active, running, root, snapshot };
}

function buildNext() {
  const { 'app/retired.txt': retired, 'app/assets/remaining.txt': moved, ...files } = baseline;
  return { ...files, 'app/client.js': 'modified client', 'app/assets/renamed.txt': moved, 'app/assets/duplicate.txt': 'modified client' };
}

async function settled(updater) {
  for (let i = 0; i < 150; i += 1) {
    const state = updater.status();
    if (state.phase !== 'downloading') return state;
    await delay(20);
  }
  assert.fail('Update did not finish');
}

test('transfer speed tracks network bytes, decays on a stall and resets on retry', async (t) => {
  const { snapshot, keys } = await fixture(t);
  const next = publish(buildNext(), '1.0.1', keys.privateKey);
  let clock = 0;
  let controller;
  const updater = await createDesktopUpdater(snapshot, {
    now: () => clock,
    fetcher: async (url) => url.pathname.endsWith('.json') ? Response.json(next.body)
      : new Response(new ReadableStream({ start(c) { controller = c; } })),
  });
  async function send(chunk, expected) {
    controller.enqueue(Buffer.from(chunk));
    for (let i = 0; i < 200 && updater.status().received !== expected; i++) await delay(5);
    assert.equal(updater.status().received, expected);
  }
  assert.equal((await updater.check()).bytes, 15);
  assert.equal(updater.download().bytesPerSecond, 0);
  for (let i = 0; i < 200 && !controller; i++) await delay(5);
  clock = 1000;
  await send('modified', 8);
  assert.equal(updater.status().bytesPerSecond, 8);
  clock = 3100;
  assert.equal(updater.status().bytesPerSecond, 0);
  await send(' cli', 12);
  assert.equal(updater.status().bytesPerSecond, 2);
  controller.error(new Error('Disconnected'));
  assert.equal((await settled(updater)).failure, 'download');
  controller = null;
  assert.equal(updater.download().bytesPerSecond, 0);
  assert.equal(updater.status().received, 0);
  for (let i = 0; i < 200 && !controller; i++) await delay(5);
  clock += 1000;
  await send('modified client', 15);
  assert.equal(updater.status().bytesPerSecond, 15);
  controller.close();
  assert.equal((await settled(updater)).phase, 'ready');
  assert.equal(updater.status().bytesPerSecond, undefined);
});

test('the installed upgrade explains its packaged changes only on the first launch after an upgrade', async (t) => {
  const { snapshot, keys, active, root, running } = await fixture(t);
  const notes = [
    '# V1.3 更新说明', '## 本版亮点',
    '- **支持中文 LaTeX**。可阅读 `ctex` 工程。',
    '- **增量更新**。只下载变化的内容。', '## 下载', '- **版本文件**。Windows ZIP。',
  ].join('\r\n');
  const next = publish({ ...buildNext(), 'app/docs/RELEASE_NOTES_1.3.0.md': notes }, '1.3.0', keys.privateKey);
  const first = await createDesktopUpdater(snapshot, { fetcher: async (url) => {
    if (url.pathname.endsWith('.json')) return Response.json(next.body);
    return new Response(next.artifacts.get(path.basename(url.pathname).slice(5)));
  } });
  assert.equal(first.notice(), null, 'fresh install has no upgrade notice');
  await first.check();
  first.download();
  assert.equal((await settled(first)).phase, 'ready');
  assert.equal(first.notice(), null, 'staging does not show an applied update');
  assert.equal((await fs.readFile(active, 'utf8')).trim(), next.id);

  const installed = path.join(root, 'desktop-releases', next.id);
  const restarted = await createDesktopUpdater(installed);
  assert.deepEqual(restarted.notice(), { id: next.id, version: '1.3.0', changes: [
    { title: '支持中文 LaTeX', detail: '可阅读 ctex 工程。' },
    { title: '增量更新', detail: '只下载变化的内容。' },
  ] });
  assert.deepEqual(await restarted.acknowledgeNotice(running), { acknowledged: false });
  assert.deepEqual(await restarted.acknowledgeNotice(next.id), { acknowledged: true });
  assert.equal(restarted.notice(), null);
  assert.equal((await createDesktopUpdater(installed)).notice(), null);

  await fs.writeFile(active, running + '\n');
  await fs.writeFile(path.join(root, 'previous-desktop-release.txt'), next.id + '\n');
  assert.equal((await createDesktopUpdater(snapshot)).notice(), null, 'rollback does not report a successful upgrade');
});

test('a signed update downloads only changed contents, reuses moved files and preserves the previous version', async (t) => {
  const { snapshot, keys, active, root, running } = await fixture(t);
  const next = publish(buildNext(), '1.0.1', keys.privateKey);
  const transfers = [];
  const updater = await createDesktopUpdater(snapshot, { fetcher: async (url) => {
    if (url.pathname.endsWith('.json')) return Response.json(next.body);
    const hash = path.basename(url.pathname).slice(5);
    transfers.push(hash);
    return new Response(next.artifacts.get(hash));
  } });
  const available = await updater.check();
  assert.equal(available.phase, 'available');
  assert.equal(available.bytes, Buffer.byteLength('modified client'));
  assert.deepEqual(transfers, []);
  assert.equal(updater.download().phase, 'downloading');
  assert.equal((await settled(updater)).phase, 'ready');
  assert.deepEqual(transfers, [sha256('modified client')]);
  assert.equal((await fs.readFile(active, 'utf8')).trim(), next.id);
  assert.equal((await fs.readFile(path.join(root, 'previous-desktop-release.txt'), 'utf8')).trim(), running);
  assert.equal(await fs.readFile(path.join(snapshot, 'app/client.js'), 'utf8'), 'old client');
  const activated = path.join(root, 'desktop-releases', next.id);
  assert.equal(await fs.readFile(path.join(activated, 'app/assets/renamed.txt'), 'utf8'), 'static asset');
  assert.equal(await fs.readFile(path.join(activated, 'app/client.js'), 'utf8'), 'modified client');
  await assert.rejects(fs.access(path.join(activated, 'app/retired.txt')), { code: 'ENOENT' });
  const restarted = await createDesktopUpdater(activated, { fetcher: async () => Response.json(next.body) });
  assert.equal((await restarted.check()).phase, 'current');
});

test('invalid signatures, unsafe manifest paths, downgrades and bad downloads cannot switch releases', async (t) => {
  const { snapshot, keys, active, running } = await fixture(t);
  const next = publish(buildNext(), '1.0.1', keys.privateKey);
  let response = { ...next.body, signature: Buffer.alloc(64).toString('base64') };
  let corrupt = true;
  const updater = await createDesktopUpdater(snapshot, { fetcher: async (url) =>
    url.pathname.endsWith('.json') ? Response.json(response) : new Response(corrupt ? 'corrupt bytes' : 'modified client'),
  });
  assert.equal((await updater.check()).phase, 'error');
  response = publish({ ...buildNext(), 'app/../escape.js': 'unknown' }, '1.0.1', keys.privateKey).body;
  assert.equal((await updater.check()).phase, 'error');
  response = publish(buildNext(), '0.9.9', keys.privateKey).body;
  assert.equal((await updater.check()).phase, 'current');
  response = next.body;
  assert.equal((await updater.check()).phase, 'available');
  updater.download();
  assert.equal((await settled(updater)).failure, 'download');
  assert.equal((await fs.readFile(active, 'utf8')).trim(), running);
  corrupt = false;
  updater.download();
  assert.equal((await settled(updater)).phase, 'ready');
  assert.equal((await fs.readFile(active, 'utf8')).trim(), next.id);
});

test('GitHub checks Latest Release and fetches only changed content from the signed version tag', async (t) => {
  const { snapshot, keys, active, root } = await fixture(t);
  const repository = 'GADCA/PaperThink';
  await fs.writeFile(path.join(root, 'update-channel.json'), JSON.stringify({
    githubRepository: repository, publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }),
  }));
  const next = publish(buildNext(), '1.2.3', keys.privateKey);
  const origin = 'https://github.com/' + repository + '/releases/';
  const latest = 'https://api.github.com/repos/' + repository + '/releases/latest';
  const manifestUrl = origin + 'download/v1.2.3/update-win-x64.json';
  const changedFile = origin + 'download/v1.2.3/file-' + sha256('modified client');
  const cdn = 'https://release-assets.githubusercontent.com/asset?download=1';
  let isPublished = false;
  const requests = [];
  const updater = await createDesktopUpdater(snapshot, { fetcher: async (url) => {
    requests.push(url.href);
    if (url.href === latest) return isPublished ? Response.json({ tag_name: 'v1.2.3' }) : new Response('', { status: 404 });
    if (url.href === manifestUrl) return Response.json(next.body);
    if (url.href === changedFile) return Response.redirect(cdn, 302);
    if (url.href === cdn) return new Response('modified client');
    assert.fail('Unexpected update request ' + url.href);
  } });
  assert.equal((await updater.check()).phase, 'unpublished');
  isPublished = true;
  assert.equal((await updater.check()).phase, 'available');
  // The rolling Latest link can change during download.
  isPublished = false;
  updater.download();
  assert.equal((await settled(updater)).phase, 'ready');
  assert.deepEqual(requests, [latest, latest, manifestUrl, changedFile, cdn]);
  assert.equal((await fs.readFile(active, 'utf8')).trim(), next.id);
});

test('source builds check only public stable releases and link to their exact tags', async () => {
  let response = () => new Response(null, { status: 404 });
  let calls = 0;
  const checker = createPublicReleaseChecker('1.2.1', { fetcher: async (url) => {
    calls += 1;
    assert.equal(url.href, 'https://api.github.com/repos/GADCA/PaperThink/releases/latest');
    return response();
  } });
  assert.deepEqual(checker.status(), { phase: 'idle', version: '1.2.1', canInstall: false });
  const pending = checker.check();
  assert.equal(checker.check(), pending);
  assert.equal((await pending).phase, 'unpublished');
  assert.equal(calls, 1);
  response = () => Response.json({ tag_name: 'v1.2.2', draft: true });
  assert.equal((await checker.check()).phase, 'unpublished');
  response = () => Response.json({ tag_name: 'v1.2.2', prerelease: true });
  assert.equal((await checker.check()).phase, 'unpublished');
  response = () => Response.json({ tag_name: 'v1.2.1' });
  assert.equal((await checker.check()).phase, 'current');
  response = () => Response.json({ tag_name: 'v1.2.2' });
  assert.deepEqual(await checker.check(), {
    phase: 'available', version: '1.2.1', canInstall: false, availableVersion: '1.2.2',
    releaseUrl: 'https://github.com/GADCA/PaperThink/releases/tag/v1.2.2',
  });
  response = () => new Response(null, { status: 403 });
  assert.equal((await checker.check()).phase, 'error');
  assert.equal(checker.download, undefined);
});

test('Windows proxy discovery uses only the HTTPS destination and respects the off switch', () => {
  const settings = '  ProxyEnable    REG_DWORD    0x1\r\n  ProxyServer    REG_SZ    ';
  assert.equal(windowsProxy(settings + '127.0.0.1:7897'), 'http://127.0.0.1:7897');
  assert.equal(windowsProxy(settings + 'http=localhost:8888;https=localhost:9999'), 'http://localhost:9999');
  assert.equal(windowsProxy(settings.replace('0x1','0x0') + 'localhost:9999'), '');
  assert.equal(windowsProxy(settings + 'http=localhost:8888'), '');
  assert.throws(() => windowsProxy(settings + 'socks5://localhost:9999'), {code:'UPDATE_PROXY'});
});

test('manual update route uses local CONNECT without changing the global fetcher', async t => {
  const original = globalThis.fetch;
  const requests = [];
  const server = createServer();
  server.on('connect', (req, socket) => {
    requests.push(req.url);
    socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
  });
  await new Promise(resolve=>server.listen(0, '127.0.0.1', resolve));
  t.after(()=>server.close());
  const port = String(server.address().port);
  for (const route of ['0','65536','example.org:8080',null,{},'123a']) {
    await assert.rejects(updateTransport(route), { code:'UPDATE_PROXY' });
  }
  const system = async ()=>'http://127.0.0.1:'+port;
  for(const mode of [port,'system']) {
    const request = await updateTransport(mode,system);
    await request(new URL('https://example.invalid/test'),{ signal:AbortSignal.timeout(2500) }).catch(()=>{});
  }
  assert.deepEqual(requests, ['example.invalid:443','example.invalid:443']);
  assert.equal(globalThis.fetch,original);
});

test('a temporary network interruption retries only the failed file, not earlier downloads', async t => {
  const { snapshot, keys } = await fixture(t);
  const next = publish({...buildNext(), 'app/new.js':'extra'}, '1.0.1', keys.privateKey);
  const transfers = [];
  const updater = await createDesktopUpdater(snapshot, {fetcher:async url=>{
    if(url.pathname.endsWith('.json')) return Response.json(next.body);
    const hash=path.basename(url.pathname).slice(5);
    transfers.push(hash);
    if(transfers.length===2) throw Object.assign(new Error('connection lost'),{code:'ECONNRESET'});
    return new Response(next.artifacts.get(hash));
  }});
  const result = await updater.check();
  updater.download();
  assert.equal((await settled(updater)).phase,'ready');
  assert.equal(result.downloadFiles,2);
  assert.deepEqual(transfers, [sha256('modified client'),sha256('extra'),sha256('extra')]);
});

test('check errors expose a safe reason without a proxy URL or raw exception', async t=>{
  const { snapshot } = await fixture(t);
  const updater = await createDesktopUpdater(snapshot,{ fetcher:async()=>{
    throw Object.assign(new Error('sensitive address'),{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});
  }});
  const result = await updater.check();
  assert.equal(result.failure,'check');
  assert.equal(result.reason,'timeout');
  assert.ok(!JSON.stringify(result).includes('sensitive'));
});
