import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { listAnnotations, pollProjectUpdates, revertAnnotationPatch } from '../lib/host/annotations.js';
import { DATA_DIRECTORY, LEGACY_DATA_DIRECTORY, globalDataDirectory } from '../lib/host/data-directory.js';
import { openProject } from '../lib/host/project.js';
import { writingHistory } from '../lib/host/writing.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'paperthink-folder-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('opening a legacy paper moves its data, keeps its pending reply, and remaps old backup paths', async (t) => {
  const root = await fixture(t);
  const legacy = path.join(root, LEGACY_DATA_DIRECTORY);
  const canonical = path.join(root, DATA_DIRECTORY);
  await fs.mkdir(path.join(legacy, 'backups'), { recursive: true });
  await fs.mkdir(path.join(legacy, 'history'));
  const original = 'A sentence before approval.';
  const applied = 'A sentence after approval.';
  const pending = 'The next sentence stays as written.';
  const texFile = path.join(root, 'main.tex');
  const manuscript = '\\documentclass{article}\n\\begin{document}\n' + applied + '\n\n' + pending + '\n\\end{document}\n';
  await fs.writeFile(texFile, manuscript);
  await fs.writeFile(path.join(legacy, 'translation-cache.json'), '{"v":1,"entries":{}}\n');
  await fs.writeFile(path.join(legacy, 'writing.json'), JSON.stringify({
    v: 1, active: 'one', sessions: [{ id: 'one', title: 'Existing session', at: 1, messages: [] }],
  }));
  await fs.writeFile(path.join(legacy, 'backups', 'main.tex'), original);
  await fs.writeFile(path.join(legacy, 'history', 'untouched.txt'), 'historic record');
  await fs.writeFile(path.join(legacy, 'AI_REVIEW_GUIDE.md'), 'Write only to ' + LEGACY_DATA_DIRECTORY + '/annotations.json.\n');
  const ledger = JSON.stringify({ v: 1, docs: { 'main.tex': [
    { id: 'approved', blockId: 'p1', status: 'applied', quote: original, file: 'main.tex',
      approval: { state: 'approved', appliedFile: 'main.tex', appliedOriginal: original, appliedProposed: applied,
        backupPath: LEGACY_DATA_DIRECTORY + '/backups/main.tex' } },
    { id: 'waiting', blockId: 'p2', status: 'replied', quote: pending, note: 'Review this sentence.',
      aiResponse: { decision: 'modified', reply: 'Suggested edit', originalLatex: pending, proposedLatex: 'A revised second sentence.' } },
  ] } });
  await fs.writeFile(path.join(legacy, 'annotations.json'), ledger);

  const project = await openProject({ path: root });
  assert.equal(project.mainRelPath, 'main.tex');
  assert.equal(project.dataDirectoryWarning, undefined);
  await assert.rejects(fs.access(legacy), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(canonical, 'annotations.json'), 'utf8'), ledger);
  assert.equal(await fs.readFile(path.join(canonical, 'history', 'untouched.txt'), 'utf8'), 'historic record');
  assert.equal(await fs.readFile(path.join(canonical, 'AI_REVIEW_GUIDE.md'), 'utf8'), 'Write only to .paperthink/annotations.json.\n');
  assert.equal(await fs.readFile(path.join(canonical, 'translation-cache.json'), 'utf8'), '{"v":1,"entries":{}}\n');
  assert.equal((await writingHistory(root)).sessionId, 'one');

  const params = { projectRoot: root, relPath: 'main.tex' };
  assert.ok((await pollProjectUpdates(params)).annotationsMtime > 0);
  const { annotations } = await listAnnotations(params);
  assert.ok(annotations.some((item) => item.id === 'waiting' && item.status === 'replied' && !item.patchIssue));
  const backup = annotations.find((item) => item.id === 'approved').approval.backupPath;
  assert.equal(backup, '.paperthink/backups/main.tex');
  assert.equal(await fs.readFile(path.join(root, backup), 'utf8'), original);
  assert.equal(await fs.readFile(texFile, 'utf8'), manuscript);
  await revertAnnotationPatch({ ...params, id: 'approved' });
  assert.equal(await fs.readFile(texFile, 'utf8'), manuscript.replace(applied, original));
});

test('two populated project data directories stay intact and surface a warning', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'main.tex'), '\\documentclass{article}\n\\begin{document}X\\end{document}');
  for (const name of [DATA_DIRECTORY, LEGACY_DATA_DIRECTORY]) {
    await fs.mkdir(path.join(root, name));
    await fs.writeFile(path.join(root, name, 'custom.txt'), name);
  }
  const result = await openProject({ path: root });
  assert.match(result.dataDirectoryWarning, /保留两份/);
  for (const name of [DATA_DIRECTORY, LEGACY_DATA_DIRECTORY]) {
    assert.equal(await fs.readFile(path.join(root, name, 'custom.txt'), 'utf8'), name);
  }
});

test('global settings and statistics move together without changing bytes', async (t) => {
  const root = await fixture(t);
  const legacy = path.join(root, LEGACY_DATA_DIRECTORY);
  await fs.mkdir(legacy);
  const state = { 'settings.json': '{"concurrency":8}\n', 'usage-stats.json': '{"days":[]}\n' };
  for (const [name, bytes] of Object.entries(state)) await fs.writeFile(path.join(legacy, name), bytes);
  const canonical = globalDataDirectory(root);
  assert.equal(canonical, path.join(root, DATA_DIRECTORY));
  await assert.rejects(fs.access(legacy), { code: 'ENOENT' });
  for (const [name, bytes] of Object.entries(state)) assert.equal(await fs.readFile(path.join(canonical, name), 'utf8'), bytes);
});
