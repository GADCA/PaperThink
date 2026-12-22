/**
 * Standalone test of lib/host/annotations.js.
 *   node paperread-plugin/tools/test-annotations.mjs
 *
 * Works in a throw-away directory under the OS temp folder; covers the store
 * lifecycle, dedupe-by-blockId semantics, corrupt-JSON recovery, atomic-write
 * leftovers and the md/txt AI review export.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

process.env.PAPERREAD_DISABLE_STATS = '1';
import {
  annotationsStorePath,
  applyAnnotationPatch,
  deleteAnnotation,
  exportAnnotations,
  finalizeAnnotations,
  listAnnotations,
  rejectAnnotationProposal,
  revertAnnotationPatch,
  saveAnnotation,
} from '../lib/host/annotations.js';

const ROOT = path.join(os.tmpdir(), `paperread-annot-${process.pid}-${Date.now()}`);
const REL = 'main.tex';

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

async function rejectsCode(name, promise, code) {
  try {
    await promise;
    check(name, false, 'expected a rejection, but it resolved');
  } catch (error) {
    check(name, error && error.code === code, `expected code ${code}, got ${error && error.code}: ${error && error.message}`);
  }
}

function annotation(overrides = {}) {
  return {
    blockId: 'p1',
    sectionPath: ['1 Introduction', '1.1 Background'],
    line: 10,
    quote: 'The model is stable under bounded disturbances.',
    note: '这句话太长，建议拆分。',
    suggestion: 'The model is stable under bounded disturbances. See Lemma 1.',
    ...overrides,
  };
}

async function readStoreFile() {
  const text = await fs.readFile(annotationsStorePath(ROOT), 'utf8');
  return JSON.parse(text);
}

async function testStaleReviewRecovery() {
  const relPath = 'stale-review.tex';
  const params = { projectRoot: ROOT, relPath };
  const sourcePath = path.join(ROOT, relPath);
  const before = 'The error decays exponentially, with a uniform rate.';
  const current = before.replace(', with', ' with');
  const proposed = 'The error decays at a uniform exponential rate.';
  const source = 'The nominal controller is fixed. ' + current + '\n';
  await fs.writeFile(sourcePath, source);
  const draft = annotation({ file: relPath, line: 1, sentenceId: 'p1:1', quote: before });
  const { annotation: { id } } = await saveAnnotation({ ...params, annotation: draft });
  const proposal = { decision: 'modified', reply: 'Clarified the rate.', originalLatex: before, proposedLatex: proposed };
  async function recordReply(aiResponse) {
    const store = await readStoreFile();
    Object.assign(store.docs[relPath][0], { status: 'replied', aiResponse });
    await fs.writeFile(annotationsStorePath(ROOT), JSON.stringify(store), 'utf8');
    return (await listAnnotations(params)).annotations[0];
  }

  const stale = await recordReply(proposal);
  equal('review detects an outdated source before approval', stale.patchIssue, 'PATCH_NOT_FOUND');
  await rejectsCode('stale approval is blocked', applyAnnotationPatch({ ...params, id, proposalVersion: stale.proposalVersion }), 'PATCH_NOT_FOUND');
  const { annotation: recovered } = await saveAnnotation({
    ...params, retryProposal: stale.proposalVersion, annotation: { ...draft, id, quote: current },
  });
  equal('retry keeps the same note ID', recovered.id, id);
  equal('retry takes the current source quote', recovered.quote, current);
  equal('retry queues the unchanged author feedback for AI', recovered.status, 'open');
  equal('retry preserves the previous reply', recovered.aiHistory.at(-1).originalLatex, before);
  equal('a changed source excludes the obsolete proposal as the revision base', (await listAnnotations(params)).annotations[0].revisionBase, undefined);
  equal('retry and failed approval preserve TeX byte for byte', await fs.readFile(sourcePath, 'utf8'), source);

  const fresh = await recordReply({ ...proposal, originalLatex: current });
  equal('refreshed review is available for approval', fresh.patchIssue, undefined);
  await rejectsCode('a stale version cannot approve its replacement', applyAnnotationPatch({
    ...params, id, proposalVersion: stale.proposalVersion,
  }), 'REVIEW_CHANGED');
  const staleAgain = await recordReply(proposal);
  const { annotation: closed } = await rejectAnnotationProposal({ ...params, id, keepCurrentVersion: staleAgain.proposalVersion });
  equal('keeping current text closes the review', closed.status, 'rejected');
  equal('keeping current text preserves the review reply', closed.aiResponse.proposedLatex, proposed);
  check('closed reviews leave the active store', !(await readStoreFile()).docs[relPath].some(row=>row.id===id));
  const archives = await fs.readdir(path.join(ROOT,'.paperthink/archive'));
  check('closed review kept in local history', archives.some(name=>name.startsWith('closed-')));
  equal('keeping current text preserves TeX byte for byte', await fs.readFile(sourcePath, 'utf8'), source);
}

async function testCancelledRevision() {
  const relPath = 'cancel-revision.tex';
  const original = 'The model is stable under bounded disturbances.';
  const proposal = {
    decision: 'modified',
    reply: 'Clarified the disturbance assumption.',
    originalLatex: original,
    proposedLatex: 'The model remains stable for all bounded disturbances.',
    proposedZh: '对于有界扰动，该模型保持稳定。',
    repliedAt: '2026-01-02T01:00:00Z',
  };
  const older = { ...proposal, proposedLatex: 'The system is stable for bounded disturbances.' };
  const draft = annotation({
    sentenceId: 'p1-s1',
    line: 1,
    quote: original,
    sourceAnchor: { after: 'The next sentence stays as written.' },
    suggestion: '',
  });
  const sourcePath = path.join(ROOT, relPath);
  const source = original + ' The next sentence stays as written.\n';
  await fs.writeFile(sourcePath, source);
  const params = { projectRoot: ROOT, relPath };
  const created = await saveAnnotation({ ...params, annotation: draft });
  const id = created.annotation.id;
  const saveNote = (note) => saveAnnotation({ ...params, annotation: { ...draft, id, note } });
  const read = async () => (await listAnnotations(params)).annotations.find((item) => item.id === id);
  const inbox = await readStoreFile();
  Object.assign(inbox.docs[relPath][0], {
    status: 'replied',
    aiResponse: proposal,
    revisionRound: 2,
    aiHistory: [{ ...older, round: 1, userNote: '请澄清扰动条件。' }],
  });
  await fs.writeFile(annotationsStorePath(ROOT), JSON.stringify(inbox));

  equal('clearing a replied note keeps its current proposal', (await saveNote('')).annotation.aiResponse?.proposedLatex, proposal.proposedLatex);
  const pending = (await saveNote('请再说明这里的稳定性。')).annotation;
  equal('new feedback requests another revision', pending.status, 'open');
  equal('pending revision archives the current AI proposal', pending.aiHistory.at(-1).proposedLatex, proposal.proposedLatex);
  equal('pending revision cannot be merged before cancellation', pending.aiResponse, undefined);
  equal('pending revision exposes the latest archived draft', (await read()).revisionBase?.latex, proposal.proposedLatex);
  equal('pending revision keeps the translation of that draft', (await read()).revisionBase?.zh, proposal.proposedZh);

  const restored = await saveNote(' \t ');
  equal('clearing pending feedback explicitly cancels the revision', restored.revisionCancelled, true);
  const reopened = await read();
  equal('restored status persists as awaiting user review', reopened.status, 'replied');
  equal('restored round number persists', reopened.revisionRound, 2);
  equal('only the pending request is cleared', reopened.needsRevision, undefined);
  check('restored reply preserves the latest complete proposal', isDeepStrictEqual(reopened.aiResponse, proposal));
  equal('earlier rounds are retained', reopened.aiHistory[0].proposedLatex, older.proposedLatex);
  equal('active round is not duplicated in history', reopened.aiHistory.length, 1);
  equal('canceling a revision does not edit the paper', await fs.readFile(sourcePath, 'utf8'), source);

  const again = await saveNote('请重新考虑用语。');
  equal('another revision can be started after restoring the proposal', again.annotation.revisionRound, 3);
  const legacy = await readStoreFile();
  legacy.docs[relPath][0].note = '';
  await fs.writeFile(annotationsStorePath(ROOT), JSON.stringify(legacy));
  equal('already-empty pending revisions can also be recovered', (await saveNote('')).revisionCancelled, true);

  await applyAnnotationPatch({ ...params, id });
  equal('restored proposal can be explicitly merged to the original sentence', await fs.readFile(sourcePath, 'utf8'), source.replace(original, proposal.proposedLatex));
}

async function testCoveredReviewAndRevert() {
  const relPath = 'related-deletion.tex';
  const params = { projectRoot: ROOT, relPath };
  const sourcePath = path.join(ROOT, relPath);
  const opening = 'The nominal controller is defined here.';
  const deleted = String.raw`Substituting \eqref{eq:system} yields the dynamics $\dot{x} = f(x)$.`;
  const quote = deleted.replace(String.raw`\eqref{eq:system}`, '(2)');
  const revised = 'The nominal controller is specified in the next section.';
  const source = `${opening} ${deleted}\n`;
  await fs.writeFile(sourcePath, source);
  const add = async (sentenceId, text, note, extra) => (await saveAnnotation({ ...params,
    annotation: annotation({ sentenceId, quote: text, note, line: 1, suggestion: '', ...extra }),
  })).annotation.id;
  const primary = await add('p1:0', opening, '请重新组织这段。');
  const covered = await add('p1:1', quote, '请删除这句。');
  const unrelated = await add('p1:1', quote, '另一个文件的同一句。', { file: 'other.tex' });
  const inbox = await readStoreFile();
  const items = inbox.docs[relPath];
  items[0].aiResponse = { decision: 'modified', originalLatex: source.trim(), proposedLatex: revised, reply: '已改写。' };
  items[1].aiResponse = { decision: 'declined', reply: '请与相邻修改一并查看。' };
  items[2].aiResponse = { decision: 'declined', reply: '仍需人工确认。' };
  await fs.writeFile(annotationsStorePath(ROOT), JSON.stringify(inbox));
  const lookup = async (id) => (await listAnnotations(params)).annotations.find(item => item.id === id);
  equal('related review remains pending until its parent is approved', (await lookup(covered)).status, 'replied');
  await applyAnnotationPatch({ ...params, id: primary });
  equal('verified deletion clears the related pending review', (await lookup(covered)).coveredBy, primary);
  equal('verified related deletion is reported as handled', (await lookup(covered)).status, 'applied');
  equal('an identical annotation in another file stays pending', (await lookup(unrelated)).status, 'replied');
  equal('a covered deletion stays with a parent excluded from cleanup',
    (await finalizeAnnotations({ ...params, ids: [covered, unrelated] })).archivedCount, 0);

  const saveFeedback = (note) => saveAnnotation({ ...params, annotation: annotation({
    id: primary, sentenceId: 'p1:0', line: 1, quote: opening, note, suggestion: '',
  }) });
  equal('saving feedback alone keeps the patch merged', (await saveFeedback('请换一种写法。')).annotation.status, 'applied');
  equal('new feedback protects both the merge and covered review', (await finalizeAnnotations(params)).archivedCount, 0);
  const originalVersion = (await lookup(primary)).feedbackVersion;
  await rejectsCode('id alone cannot clear feedback', finalizeAnnotations({...params,ids:[primary,covered]}),'REVIEW_CHANGED');
  const result = await revertAnnotationPatch({ ...params, id: primary });
  equal('revert resumes a new AI round when saved feedback exists', result.revisionRequested, true);
  equal('revert restores the exact source', await fs.readFile(sourcePath, 'utf8'), source);
  const reopened = await lookup(primary);
  equal('reverted annotation is waiting for AI', reopened.status, 'open');
  equal('reverted annotation has the new opinion', reopened.note, '请换一种写法。');
  equal('previous AI reply remains in history', reopened.aiHistory.at(-1).reply, '已改写。');
  equal('previous opinion remains next to the previous reply', reopened.aiHistory.at(-1).userNote, '请重新组织这段。');
  equal('the related review returns after its deletion is reverted', (await lookup(covered)).status, 'replied');

  await saveFeedback('');
  await applyAnnotationPatch({ ...params, id: primary });
  const fromForm = await revertAnnotationPatch({ ...params, id: primary, revisionNote: '还没点保存的新意见。' });
  equal('reverting can submit unsaved feedback atomically', fromForm.annotation.note, '还没点保存的新意见。');
  equal('unsaved feedback also starts another AI round', fromForm.annotation.needsRevision, true);

  await saveFeedback('');
  await applyAnnotationPatch({ ...params, id: primary });
  const plain = await revertAnnotationPatch({ ...params, id: primary });
  equal('revert without new feedback keeps the old AI proposal for review', plain.annotation.status, 'replied');
  await applyAnnotationPatch({ ...params, id: primary });
  await saveFeedback('这是合入后另一条意见。');
  const currentVersion = (await lookup(primary)).feedbackVersion;
  check('changed feedback has its own version', currentVersion && currentVersion!==originalVersion);
  await rejectsCode('changed feedback invalidates the previous confirmation',
    finalizeAnnotations({...params,ids:[primary,covered],feedbackVersions:[originalVersion]}),'REVIEW_CHANGED');
  equal('confirmed feedback cannot separate a linked review pair',
    (await finalizeAnnotations({...params,ids:[primary],feedbackVersions:[currentVersion]})).archivedCount,0);
  const fresh = await add('p1:2', revised, '新批注，稍后处理。');
  const followup = await add('p1:3', 'Rewrite this sentence.', '请再改一下。');
  const rejected = await add('p1:4', 'Another sentence.', '保留记录。');
  const mixed = await readStoreFile();
  Object.assign(mixed.docs[relPath].find(item => item.id === followup), {
    needsRevision: true, revisionRound: 2,
    aiHistory: [{ decision: 'modified', originalLatex: 'Rewrite this sentence.', proposedLatex: 'Revise this sentence.', reply: '已修改。', round: 1 }],
  });
  mixed.docs[relPath].find(item => item.id === rejected).status = 'rejected';
  await fs.writeFile(annotationsStorePath(ROOT), JSON.stringify(mixed));
  const retained = [fresh, followup, unrelated];
  equal('legacy settled records are hidden', await lookup(rejected),undefined);
  equal('active export skips legacy settled records', (await exportAnnotations(params)).count,5);
  const before = (await listAnnotations(params)).annotations.filter(item => retained.includes(item.id));
  equal('empty selection cannot archive other merges', (await finalizeAnnotations({ ...params, ids: [] })).archivedCount, 0);
  const finalized = await finalizeAnnotations({...params,ids:[primary,covered],feedbackVersions:[currentVersion]});
  equal('a verified related deletion can be archived with the primary review', finalized.archivedCount, 2);
  const archive = JSON.parse(await fs.readFile(path.join(ROOT, finalized.archivePath), 'utf8'));
  equal('explicitly archived feedback stays with the merge', archive.annotations.find(row=>row.id===primary).revisionFeedback.note,'这是合入后另一条意见。');
  equal('archive retains the original related reply and its merge link', archive.annotations.find(item => item.id === covered)?.coveredBy, primary);
  check('only merged records enter the archive', isDeepStrictEqual(archive.annotations.map(item => item.id).sort(), [primary, covered].sort()));
  check('reopening restores all remaining reviews, history and feedback unchanged', isDeepStrictEqual((await listAnnotations(params)).annotations, before));
  equal('pending revision still uses the previous proposal', (await lookup(followup)).aiHistory.at(-1).proposedLatex, 'Revise this sentence.');
  equal('cleanup leaves merged manuscript intact', await fs.readFile(sourcePath, 'utf8'), revised + '\n');
  check('other documents keep their merged reviews', isDeepStrictEqual((await readStoreFile()).docs['cancel-revision.tex'], mixed.docs['cancel-revision.tex']));
  const repeat = await finalizeAnnotations({ ...params, ids: retained });
  equal('stale selection with only pending records creates no archive', repeat.archivePath, null);
  check('repeated cleanup leaves pending annotations unchanged', isDeepStrictEqual((await listAnnotations(params)).annotations, before));
  check('legacy closed records migrate out on cleanup', !(await readStoreFile()).docs[relPath].some(row=>row.id===rejected));
  equal('resolving reviews never changes source', await fs.readFile(sourcePath,'utf8'), revised+'\n');
}

async function main() {
  await fs.mkdir(ROOT, { recursive: true });
  await fs.writeFile(path.join(ROOT, 'main.tex'), '\\documentclass{article}\n', 'utf8');
  await fs.writeFile(path.join(ROOT, 'old.tex'), '\\documentclass{article}\n% old\n', 'utf8');

  /* ------------------------------------------------------------- empty store */
  const empty = await listAnnotations({ projectRoot: ROOT, relPath: REL });
  check('listAnnotations on empty project returns empty list', Array.isArray(empty.annotations) && empty.annotations.length === 0);
  const storeExists = await fs.access(annotationsStorePath(ROOT)).then(() => true, () => false);
  equal('listAnnotations creates no store file', storeExists, false);

  /* ------------------------------------------------------------------- create */
  const first = await saveAnnotation({ projectRoot: ROOT, relPath: REL, annotation: annotation() });
  const firstId = first.annotation.id;
  check('saveAnnotation returns generated id', typeof firstId === 'string' && firstId.length >= 8, firstId);
  equal('saveAnnotation marks created', first.created, true);
  equal('saveAnnotation preserves blockId', first.annotation.blockId, 'p1');
  equal('saveAnnotation preserves sectionPath', JSON.stringify(first.annotation.sectionPath), JSON.stringify(['1 Introduction', '1.1 Background']));
  equal('saveAnnotation preserves line', first.annotation.line, 10);
  check('saveAnnotation stamps createdAt', /^\d{4}-\d{2}-\d{2}T/.test(first.annotation.createdAt), first.annotation.createdAt);
  check('saveAnnotation stamps updatedAt', /^\d{4}-\d{2}-\d{2}T/.test(first.annotation.updatedAt), first.annotation.updatedAt);

  const listed1 = await listAnnotations({ projectRoot: ROOT, relPath: REL });
  equal('listAnnotations returns one annotation', listed1.annotations.length, 1);
  equal('listAnnotations keeps id', listed1.annotations[0].id, firstId);

  /* -------------------------------------------------------------------- merge */
  const merged = await saveAnnotation({
    projectRoot: ROOT,
    relPath: REL,
    annotation: annotation({ note: '新的想法：拆分句子。', suggestion: 'Split the sentence.' }),
  });
  equal('merge by blockId reuses existing id', merged.annotation.id, firstId);
  equal('merge by blockId updates note', merged.annotation.note, '新的想法：拆分句子。');
  equal('merge by blockId keeps createdAt', merged.annotation.createdAt, first.annotation.createdAt);
  check(
    'merge by blockId refreshes updatedAt',
    Date.parse(merged.annotation.updatedAt) >= Date.parse(first.annotation.updatedAt),
    `${first.annotation.updatedAt} -> ${merged.annotation.updatedAt}`,
  );
  equal('merge by blockId does not duplicate', (await listAnnotations({ projectRoot: ROOT, relPath: REL })).annotations.length, 1);

  // A second paragraph gets its own annotation.
  const second = await saveAnnotation({
    projectRoot: ROOT,
    relPath: REL,
    annotation: annotation({ blockId: 'p2', line: 42, quote: 'Second paragraph.', note: '', suggestion: 'Tighten it.' }),
  });
  check('second blockId creates a second annotation', second.annotation.id !== firstId);
  equal('listAnnotations returns two annotations', (await listAnnotations({ projectRoot: ROOT, relPath: REL })).annotations.length, 2);

  // Explicit id wins over blockId dedupe: creates another annotation with that id.
  const explicit = await saveAnnotation({
    projectRoot: ROOT,
    relPath: REL,
    annotation: annotation({ id: 'explicit-annotation-id', blockId: 'p1', note: '另一个视角。' }),
  });
  equal('explicit id is honoured', explicit.annotation.id, 'explicit-annotation-id');
  equal('explicit id creates (does not merge by blockId)', (await listAnnotations({ projectRoot: ROOT, relPath: REL })).annotations.length, 3);

  const updatedExplicit = await saveAnnotation({
    projectRoot: ROOT,
    relPath: REL,
    annotation: annotation({ id: 'explicit-annotation-id', blockId: 'p1', note: '更新后的视角。' }),
  });
  equal('explicit id updates existing annotation', updatedExplicit.annotation.id, 'explicit-annotation-id');
  equal('explicit id update stores note', updatedExplicit.annotation.note, '更新后的视角。');

  /* ------------------------------------------------------------ ordering/lines */
  await saveAnnotation({
    projectRoot: ROOT,
    relPath: REL,
    annotation: annotation({ blockId: 'p3', line: 5, quote: 'An earlier line.', note: '', suggestion: '' }),
  });
  const sorted = await listAnnotations({ projectRoot: ROOT, relPath: REL });
  const lines = sorted.annotations.map((entry) => entry.line);
  check('listAnnotations sorts by line', lines.every((line, index) => index === 0 || lines[index - 1] <= line), JSON.stringify(lines));

  /* ------------------------------------------------------------ store layout */
  const store = await readStoreFile();
  equal('store version', store.v, 1);
  check('store has docs map', store.docs && typeof store.docs === 'object', JSON.stringify(Object.keys(store.docs || {})));
  check('store keeps every annotation for the doc', Array.isArray(store.docs[REL]) && store.docs[REL].length === 4, String((store.docs[REL] || []).length));
  check(
    'store annotation has contract fields',
    store.docs[REL].every(
      (entry) =>
        typeof entry.id === 'string' &&
        typeof entry.blockId === 'string' &&
        Array.isArray(entry.sectionPath) &&
        typeof entry.line === 'number' &&
        typeof entry.quote === 'string' &&
        typeof entry.note === 'string' &&
        typeof entry.suggestion === 'string' &&
        typeof entry.createdAt === 'string' &&
        typeof entry.updatedAt === 'string',
    ),
  );
  const leftovers = (await fs.readdir(path.join(ROOT, '.paperthink'))).filter((name) => name.includes('.tmp-'));
  equal('atomic write leaves no temp files', leftovers.length, 0);

  // Documents are isolated per relPath.
  const otherDoc = await listAnnotations({ projectRoot: ROOT, relPath: 'old.tex' });
  equal('other document starts empty', otherDoc.annotations.length, 0);
  await saveAnnotation({ projectRoot: ROOT, relPath: 'old.tex', annotation: annotation({ blockId: 'x1' }) });
  const sourceAnchor = { before: 'previous sentence', after: 'next sentence' };
  const anchorNote = await saveAnnotation({ projectRoot: ROOT, relPath: 'anchor-case.tex', annotation: annotation({
    blockId: 'p1', sentenceId: 'p1:0', quote: 'A sentence formerly in this position.', sourceAnchor,
  }) });
  const reusedPosition = await saveAnnotation({ projectRoot: ROOT, relPath: 'anchor-case.tex', annotation: annotation({
    blockId: 'p1', sentenceId: 'p1:0', quote: 'A different sentence at the same position.',
  }) });
  check('reused positional ids retain independent annotations', reusedPosition.annotation.id !== anchorNote.annotation.id);
  const identical = await saveAnnotation({ projectRoot: ROOT, relPath: 'anchor-case.tex', annotation: annotation({
    blockId: 'p1', sentenceId: 'p1:0', quote: 'A sentence formerly in this position.',
    sourceAnchor: { before: 'a different previous sentence', after: 'a different next sentence' },
  }) });
  check('identical quotes at a reused slot with different neighbors stay independent', identical.annotation.id !== anchorNote.annotation.id);
  const anchorRecords = (await listAnnotations({ projectRoot: ROOT, relPath: 'anchor-case.tex' })).annotations;
  equal('neighbor context survives persistence', JSON.stringify(anchorRecords.find((item) => item.id === anchorNote.annotation.id).sourceAnchor), JSON.stringify(sourceAnchor));
  equal('annotation saved under its own doc', (await listAnnotations({ projectRoot: ROOT, relPath: 'old.tex' })).annotations.length, 1);
  equal('main.tex list unaffected', (await listAnnotations({ projectRoot: ROOT, relPath: REL })).annotations.length, 4);

  /* ------------------------------------------------------------------- delete */
  const deleted = await deleteAnnotation({ projectRoot: ROOT, relPath: REL, id: 'explicit-annotation-id' });
  equal('deleteAnnotation ok', deleted.ok, true);
  equal('deleteAnnotation removed', deleted.removed, true);
  const afterDelete = await listAnnotations({ projectRoot: ROOT, relPath: REL });
  check('deleteAnnotation removes the entry', !afterDelete.annotations.some((entry) => entry.id === 'explicit-annotation-id'));
  const deleteAgain = await deleteAnnotation({ projectRoot: ROOT, relPath: REL, id: 'explicit-annotation-id' });
  equal('deleteAnnotation is idempotent', deleteAgain.ok, true);
  equal('deleteAnnotation missing removed=false', deleteAgain.removed, false);

  /* -------------------------------------------------------------- validations */
  await rejectsCode(
    'saveAnnotation without blockId rejects',
    saveAnnotation({ projectRoot: ROOT, relPath: REL, annotation: { note: 'x' } }),
    'INVALID_ANNOTATION',
  );
  await rejectsCode(
    'saveAnnotation without annotation object rejects',
    saveAnnotation({ projectRoot: ROOT, relPath: REL }),
    'INVALID_ANNOTATION',
  );
  await rejectsCode(
    'listAnnotations traversal relPath rejects',
    listAnnotations({ projectRoot: ROOT, relPath: '../escape.tex' }),
    'INVALID_REL_PATH',
  );
  await rejectsCode(
    'listAnnotations missing relPath rejects',
    listAnnotations({ projectRoot: ROOT }),
    'INVALID_REL_PATH',
  );
  await rejectsCode(
    'listAnnotations missing projectRoot rejects',
    listAnnotations({ relPath: REL }),
    'NO_PROJECT_ROOT',
  );

  /* ------------------------------------------------------- corrupt store repair */
  const storeFile = annotationsStorePath(ROOT);
  await fs.writeFile(storeFile, 'not-json {{{', 'utf8');
  await rejectsCode('incomplete external write can be retried', listAnnotations({ projectRoot: ROOT, relPath: REL }), 'STORE_READ_FAILED');
  equal('polling leaves incomplete file intact', await fs.readFile(storeFile, 'utf8'), 'not-json {{{');
  await rejectsCode('cleanup waits for external writes', finalizeAnnotations({ projectRoot: ROOT, relPath: REL }), 'STORE_READ_FAILED');
  equal('cleanup leaves incomplete file intact', await fs.readFile(storeFile, 'utf8'), 'not-json {{{');
  const afterRepair = await saveAnnotation({ projectRoot: ROOT, relPath: REL, annotation: annotation({ blockId: 'recovered' }) });
  const backups = (await fs.readdir(path.join(ROOT, '.paperthink'))).filter((name) => name.startsWith('annotations.corrupt-'));
  check('corrupt store: backup written', backups.length === 1, JSON.stringify(backups));
  check(
    'corrupt store: backup keeps original bytes',
    (await fs.readFile(path.join(ROOT, '.paperthink', backups[0]), 'utf8')) === 'not-json {{{',
  );
  check('store usable after corrupt recovery', typeof afterRepair.annotation.id === 'string');
  equal('reset store holds only the new annotation', (await listAnnotations({ projectRoot: ROOT, relPath: REL })).annotations.length, 1);

  /* ------------------------------------------------------------------- exports */
  // Build a fresh, deterministic set of annotations for the export assertions.
  await fs.rm(path.join(ROOT, '.paperthink', 'annotations.json'), { force: true });
  await saveAnnotation({
    projectRoot: ROOT,
    relPath: REL,
    annotation: annotation({ blockId: 'p1', line: 10, quote: 'The model is stable.', note: '建议补充假设。', suggestion: 'The model is stable under Assumption 1.' }),
  });
  await saveAnnotation({
    projectRoot: ROOT,
    relPath: REL,
    annotation: annotation({ blockId: 'p2', line: 20, quote: 'Line two quote.', note: '', suggestion: '' }),
  });
  const exported = await exportAnnotations({ projectRoot: ROOT, relPath: REL, format: 'md' });
  equal('export md count', exported.count, 2);
  check('export md path is absolute', path.isAbsolute(exported.path), exported.path);
  check(
    'export md file name',
    /review-\d{8}-\d{6}(-\d+)?\.md$/.test(path.basename(exported.path)),
    path.basename(exported.path),
  );
  check('export md path inside .paperthink', exported.path.includes(`${path.sep}.paperthink${path.sep}`), exported.path);
  const mdOnDisk = await fs.readFile(exported.path, 'utf8');
  equal('export md content matches returned content', mdOnDisk, exported.content);
  const instruction = '请只修改下列标注涉及的段落，保持 LaTeX 结构/公式编号/引用不变，逐条说明改动';
  check('export md has AI instruction', exported.content.includes(instruction));
  check('export md has section path', exported.content.includes('1 Introduction > 1.1 Background'));
  check('export md has line number', exported.content.includes('行号：10'));
  check('export md has quote', exported.content.includes('The model is stable.'));
  check('export md has note', exported.content.includes('建议补充假设。'));
  check('export md has suggestion', exported.content.includes('The model is stable under Assumption 1.'));
  check('export md mentions doc path', exported.content.includes(REL));

  const exportedTxt = await exportAnnotations({ projectRoot: ROOT, relPath: REL, format: 'txt' });
  check('export txt file name', /review-\d{8}-\d{6}(-\d+)?\.txt$/.test(path.basename(exportedTxt.path)), path.basename(exportedTxt.path));
  equal('export txt count', exportedTxt.count, 2);
  check('export txt has AI instruction', exportedTxt.content.includes(instruction));
  check('export txt has quote', exportedTxt.content.includes('The model is stable.'));
  check('export txt differs from markdown', !exportedTxt.content.includes('# PaperThink'));
  check('export txt is plain text', exportedTxt.content.includes('PaperThink 审阅修改单'));

  const emptyExport = await exportAnnotations({ projectRoot: ROOT, relPath: 'old.tex', format: 'txt' });
  equal('export with no annotations count', emptyExport.count, 0);
  check('export with no annotations still has header', emptyExport.content.includes(instruction));

  await rejectsCode(
    'export invalid format rejects',
    exportAnnotations({ projectRoot: ROOT, relPath: REL, format: 'pdf' }),
    'INVALID_FORMAT',
  );

  // Two exports in the same second must not overwrite each other.
  const firstExport = await exportAnnotations({ projectRoot: ROOT, relPath: REL, format: 'md' });
  const secondExport = await exportAnnotations({ projectRoot: ROOT, relPath: REL, format: 'md' });
  check('consecutive exports get distinct paths', firstExport.path !== secondExport.path, `${firstExport.path} vs ${secondExport.path}`);
  check('both exported files exist', Boolean((await fs.stat(firstExport.path)) && (await fs.stat(secondExport.path))));
  await testCancelledRevision();
  await testStaleReviewRecovery();
  await testCoveredReviewAndRevert();
}

try {
  await main();
} catch (error) {
  failed += 1;
  failures.push('unexpected exception');
  console.error(`FAIL unexpected exception -- ${error && error.stack ? error.stack : error}`);
} finally {
  await fs.rm(ROOT, { recursive: true, force: true }).catch(() => {});
}

console.log('');
console.log(`test-annotations: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
