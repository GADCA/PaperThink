import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { paperThinkHome, writeJsonAtomic } from './settings.js';
import { isDemoProject } from './demo.js';

export const REMINDER = 15;
export const digest = value => createHash('sha256').update(String(value).replace(/\s+/g, ' ').trim()).digest('hex');
const file = () => path.join(paperThinkHome(), 'think.json');
let queue = Promise.resolve();

export async function readThinkState() {
  try {
    const state = JSON.parse(await fs.readFile(file(), 'utf8'));
    if (state.version !== 1 || !Array.isArray(state.issued)) throw new Error('请检查帮我想的本地配置。');
    return state;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { version: 1, streak: 0, issued: [] };
  }
}

export function updateThinkState(change) {
  const next = queue.then(async () => {
    const state = await readThinkState();
    if (change(state) !== false) await writeJsonAtomic(file(), state, { allowInPlace: false });
    return state;
  });
  queue = next.catch(() => {});
  return next;
}

// The reminder runs independently of the project ledger and external reviewers.
const roundKey = (root, rel, id, round) => digest(JSON.stringify([root, rel, id, round]));
export const feedbackKey = (id, round) => digest(JSON.stringify([id, round]));
const exact = text => digest(JSON.stringify(text || ''));

export function observeThink(root, rel, records, draft) {
  if (!records.length || isDemoProject(root)) return;
  return updateThinkState(state => {
    if (!state.grant || !state.issued.length) return false;
    let changed = false;
    const active = new Map(state.issued.filter(item => item.key).map(item => [item.key, item]));
    if (!draft?.id && !active.size) return false;
    const time = record => Date.parse(record.aiResponse?.repliedAt || record.updatedAt) || 0;
    for (const record of [...records].sort((a,b) => time(a) - time(b))) {
      if (!record.sentenceId) continue;
      const feedback = record.status === 'applied' && record.revisionFeedback;
      const round = (record.revisionRound || (record.aiHistory?.length || 0) + 1) + (feedback ? 1 : 0);
      const key = roundKey(root, rel, record.id, round);
      let item = active.get(key);
      const prompt = feedback || record;
      if (draft?.id && (record.status === 'open' || feedback)) {
        const issued = state.issued.find(row => row.id === draft.id && !row.bound && row.root === digest(root) &&
          row.target === digest(JSON.stringify([rel, record.sentenceId])));
        if (issued) {
          if (item) delete item.key;
          item = issued;
          item.key = key;
          item.bound = feedbackKey(record.id, round);
          item.extra = exact(prompt.suggestion);
          changed = true;
        }
      }
      if (!item) continue;
      if (!item.edited && (draft?.edited || exact(prompt.note) !== item.note || exact(prompt.suggestion) !== item.extra ||
          item.target !== digest(JSON.stringify([rel, record.sentenceId])))) {
        item.edited = true;
        changed = true;
      }
      if (feedback || !record.aiResponse || record.status === 'open') continue;
      // Consume once, even on repeated polls, a restart or a rewritten reply.
      delete item.key;
      active.delete(key);
      changed = true;
      if (record.aiResponse.manual) continue;
      state.streak = item.edited ? 0 : state.streak + 1;
      if (state.streak >= REMINDER) state.remind = true;
    }
    return changed;
  }).catch(() => {}); // A local counter cannot block the regular review workflow.
}

export function markThinkEdit(root, params) {
  return updateThinkState(state => {
    const key = roundKey(root, params.relPath, params.id, params.round);
    const row = state.issued.find(item => item.key === key);
    if (!row || row.edited) return false;
    row.edited = true;
  }).then(() => ({ ok: true }));
}

export const noteHash = exact;

// An edit (even if undone) breaks the streak. It cannot turn a generated
// comment into an example of independent authorship.
export function generatedRounds(state) {
  return new Set(state.issued.filter(row => row.bound).map(row => row.bound));
}

export function independentRound(round) {
  return !round?.thinkNoteHash && (!round?.feedbackOrigin || round.feedbackOrigin === 'author');
}

export async function bindThinkSource(root, rel, record, draft, manual = false) {
  if (!draft?.id || !record.sentenceId) return;
  const next = !manual && record.status === 'applied' && record.revisionFeedback;
  if (!manual && record.status !== 'open' && !next) return;
  const state = await readThinkState().catch(() => null);
  const issued = state?.issued.find(row => row.id === draft.id && row.root === digest(root) &&
    row.target === digest(JSON.stringify([rel, record.sentenceId])));
  // Still quarantine the round if the local issuance cache expired before save.
  record.thinkSource = { round: (record.revisionRound || 1) + (next ? 1 : 0), hash: issued?.note || '' };
}
