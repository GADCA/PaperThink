import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startServer } from '../server.js';

test('first use requires explicit acceptance of the displayed document revision', async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'paperthink-legal-'));
  const previous = process.env.PAPERTHINK_HOME;
  process.env.PAPERTHINK_HOME = profile;
  let app;
  try {
    app = await startServer({ port: 0, explicitPort: true });
    const request = (route, options) => fetch(app.origin + route, options);
    const first = await request('/');
    const html = await first.text();
    assert.match(html, /使用 PaperThink 前/);
    assert.doesNotMatch(html, /assets\/react/);
    assert.doesNotMatch(html, /第三方数据处理与费用/);
    assert.match(html, /type="checkbox" name="accepted" value="yes" required/);
    const revision = html.match(/name="revision" value="([a-f0-9]{64})"/)?.[1];
    const token = html.match(/name="token" value="([a-f0-9-]{36})"/)?.[1];
    assert.ok(revision && token);

    for (const [route, method] of [['/paperread/rpc', 'POST'], ['/paperread/chat', 'POST'],
      ['/paperread/assets/project', 'GET'], ['/paperread/pdf-preview/fake.pdf', 'GET']]) {
      const blocked = await request(route, { method });
      assert.equal(blocked.status, 403, route);
      assert.equal((await blocked.json()).error.code, 'TERMS_REQUIRED');
    }

    const terms = await (await request('/paperread/legal/terms')).text();
    assert.match(terms, /服务保障与责任/);
    assert.match(terms, /class="legal-important"><strong>第三方数据处理与费用。<\/strong>/);
    assert.match(await (await request('/paperread/legal/privacy')).text(), /第三方、留存与控制/);
    const submit = (fields, headers = {}) => request('/paperread/legal/accept?project=fixture', {
      method: 'POST', body: new URLSearchParams({ revision, token, ...fields }), headers, redirect: 'manual',
    });
    assert.equal((await submit({})).status, 403);
    assert.equal((await submit({ accepted: 'yes', revision: 'old' })).status, 403);
    assert.equal((await submit({ accepted: 'yes', token: 'another' })).status, 403);
    assert.equal((await submit({ accepted: 'yes' }, { origin: 'https://example.org' })).status, 403);
    const receipt = path.join(profile, '.paperthink-terms.json');
    await assert.rejects(fs.readFile(receipt), { code: 'ENOENT' });

    const consent = await submit({ accepted: 'yes' });
    assert.equal(consent.status, 303);
    assert.equal(consent.headers.get('location'), '/?project=fixture');
    const saved = JSON.parse(await fs.readFile(receipt, 'utf8'));
    assert.equal(saved.revision, revision);
    assert.ok(Number.isFinite(Date.parse(saved.acceptedAt)));
    assert.equal((await (await request('/paperread/rpc', {
      method: 'POST', body: JSON.stringify({ method: 'ping' }),
    })).json()).ok, true);

    await app.close();
    app = await startServer({ port: 0, explicitPort: true });
    assert.match(await (await request('/')).text(), /assets\/react/);
    await fs.writeFile(receipt, JSON.stringify({ ...saved, revision: 'retired' }));
    assert.match(await (await request('/')).text(), /使用 PaperThink 前/);
  } finally {
    await app?.close();
    if (previous === undefined) delete process.env.PAPERTHINK_HOME;
    else process.env.PAPERTHINK_HOME = previous;
    await fs.rm(profile, { recursive: true, force: true });
  }
});
