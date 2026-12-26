/**
 * Diff engine of PaperThink.
 *
 * Contract: docs/CONTRACT.md §3 "Diff augmentation" and §4 `buildDiff`.
 *
 * Two layers:
 *   - `diffDocs(currentDoc, originalDoc)` — pure function over two parsed Doc
 *     models (both directions of the contract Doc shape, but tolerated when
 *     partially populated: missing sentences fall back to whole-block text).
 *   - `buildDiff({projectRoot, relPath, source})` — loads/parses the current
 *     document and the original (a project file or a `git show <commit>:<path>`
 *     blob), runs the diff and returns `{doc, summary, original}`.
 *
 * Algorithm:
 *   1. Flatten both documents into a sequence of diff "units" (paragraphs,
 *      captions, list items, equations, code/raw blocks, bibliography) in
 *      document order; sections keep their own context for attribution.
 *   2. Match sections by normalized title (renumbered/moved sections keep
 *      their counts attached to the current section).
 *   3. Align unit sequences with an exact-key LCS plus similarity DP inside the
 *      gaps (handles moved/edited paragraphs), then rescue moved units.
 *   4. Inside textual unit pairs align sentences (exact anchors + similarity
 *      DP), classify modified/added/deleted, and build word-level LCS diffs for
 *      modified sentences.
 *   5. Augment the *current* doc in place: sentence.diff, block.diffStatus,
 *      section.diff, doc.diffSummary.
 *
 * The engine never throws for malformed/partial document models; pathological
 * inputs degrade to whole-block comparisons and warnings.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gitShow, gitShowBlob, resolveRepo } from './git.js';
import { projectDataDirectory } from './data-directory.js';
import { readSourceText } from './latex/source-encoding.js';

const WORD_TOKEN_RE = /⟦[MRCI]\d*⟧|\s+|\p{Script=Han}|[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu;

const MIN_SENTENCE_PAIR = 0.34;
const MIN_UNIT_PAIR = 0.3;
const MOVE_UNIT_SIM = 0.85;
const MAX_SEGMENT_CELLS = 40000;
const MAX_LCS_CELLS = 4000000;
const MAX_TOKEN_LCS_CELLS = 250000;
const MAX_WORD_DIFF_TOKENS = 400;
const MAX_RESCUE_PAIRS = 2500;
/** Pseudo section id the client uses for preamble/abstract blocks (src/client/00-core.js). */
const ROOT_SECTION_ID = '__root';

/* ------------------------------------------------------------------ errors */

function diffError(code, message, detail) {
  const error = new Error(message);
  error.code = code;
  if (detail !== undefined) error.detail = detail;
  return error;
}

/* ----------------------------------------------------------- normalization */

/**
 * Tokenize display text, keeping whitespace so word-diff output can rebuild the
 * new sentence by concatenating `eq` + `ins` tokens.
 */
function tokenizeText(text) {
  const source = String(text == null ? '' : text);
  const tokens = [];
  for (const match of source.matchAll(WORD_TOKEN_RE)) {
    // A Latin acronym and adjacent Han characters can arrive in the same token.
    tokens.push(...match[0].split(/(\p{Script=Han})/gu).filter(Boolean));
  }
  return tokens;
}

function tokenNorm(token) {
  if (token.startsWith('⟦')) return token.replace(/\d+/g, '');
  if (/^\s+$/u.test(token)) return ' ';
  return token.toLowerCase();
}

/** Canonical word sequence used for equality/similarity (punctuation dropped). */
function canonTokensFromText(text) {
  const out = [];
  for (const token of tokenizeText(text)) {
    if (/^\s+$/u.test(token)) continue;
    if (token.startsWith('⟦')) {
      out.push(token.replace(/\d+/g, ''));
      continue;
    }
    const first = Array.from(token)[0] || '';
    if (/[\p{L}\p{N}]/u.test(first)) out.push(token.toLowerCase());
  }
  return out;
}

function canonText(text) {
  return canonTokensFromText(text).join(' ');
}

function compactRaw(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
}

function rawHash(text) {
  return crypto.createHash('sha1').update(compactRaw(text), 'utf8').digest('hex').slice(0, 16);
}

/* ------------------------------------------------------------ LCS helpers */

/** Longest common subsequence of two string arrays -> [[indexA, indexB], ...]. */
function lcsPairs(a, b) {
  const n = a.length;
  const m = b.length;
  if (!n || !m) return [];
  if (n * m > MAX_LCS_CELLS) return greedyAnchors(a, b);
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * width + j] =
        a[i] === b[j]
          ? dp[(i + 1) * width + j + 1] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

/** Order-preserving greedy anchors for very large sequences. */
function greedyAnchors(a, b) {
  const positions = new Map();
  for (let j = 0; j < b.length; j += 1) {
    const key = b[j];
    if (!positions.has(key)) positions.set(key, []);
    positions.get(key).push(j);
  }
  const pairs = [];
  let last = -1;
  for (let i = 0; i < a.length; i += 1) {
    const list = positions.get(a[i]);
    if (!list || !list.length) continue;
    const chosen = list.find((j) => j > last);
    if (chosen !== undefined) {
      pairs.push([i, chosen]);
      last = chosen;
    }
  }
  return pairs;
}

function lcsLength(a, b) {
  const n = a.length;
  const m = b.length;
  if (!n || !m) return 0;
  if (n * m > MAX_TOKEN_LCS_CELLS) {
    const bag = new Map();
    for (const token of a) bag.set(token, (bag.get(token) || 0) + 1);
    let hits = 0;
    for (const token of b) {
      const count = bag.get(token) || 0;
      if (count > 0) {
        hits += 1;
        bag.set(token, count - 1);
      }
    }
    return hits;
  }
  let previous = new Uint32Array(m + 1);
  let current = new Uint32Array(m + 1);
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      current[j] = a[i - 1] === b[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
    }
    const swap = previous;
    previous = current;
    current = swap;
    current.fill(0);
  }
  return previous[m];
}

function diceSimilarity(a, b) {
  const total = a.length + b.length;
  if (!total) return 1;
  return (2 * lcsLength(a, b)) / total;
}

/* ------------------------------------------------------------- word diffing */

function mergeOps(ops) {
  const merged = [];
  for (const op of ops) {
    if (!op.text) continue;
    const last = merged[merged.length - 1];
    if (last && last.op === op.op) last.text += op.text;
    else merged.push({ op: op.op, text: op.text });
  }
  return merged;
}

function charFallbackWordDiff(oldText, newText) {
  const oldValue = String(oldText == null ? '' : oldText);
  const newValue = String(newText == null ? '' : newText);
  let prefix = 0;
  while (prefix < oldValue.length && prefix < newValue.length && oldValue[prefix] === newValue[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < oldValue.length - prefix &&
    suffix < newValue.length - prefix &&
    oldValue[oldValue.length - 1 - suffix] === newValue[newValue.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const ops = [];
  if (prefix > 0) ops.push({ op: 'eq', text: newValue.slice(0, prefix) });
  if (oldValue.slice(prefix, oldValue.length - suffix)) {
    ops.push({ op: 'del', text: oldValue.slice(prefix, oldValue.length - suffix) });
  }
  if (newValue.slice(prefix, newValue.length - suffix)) {
    ops.push({ op: 'ins', text: newValue.slice(prefix, newValue.length - suffix) });
  }
  if (suffix > 0) ops.push({ op: 'eq', text: newValue.slice(newValue.length - suffix) });
  return mergeOps(ops);
}

/**
 * Word-level LCS diff -> [{op:'eq'|'del'|'ins', text}].
 * Concatenating `eq` + `ins` tokens rebuilds the new sentence text.
 */
function wordDiff(oldText, newText) {
  const oldTokens = tokenizeText(oldText).map((raw) => ({ raw, norm: tokenNorm(raw) }));
  const newTokens = tokenizeText(newText).map((raw) => ({ raw, norm: tokenNorm(raw) }));
  if (!oldTokens.length && !newTokens.length) return [];
  if (oldTokens.length > MAX_WORD_DIFF_TOKENS || newTokens.length > MAX_WORD_DIFF_TOKENS) {
    return charFallbackWordDiff(oldText, newText);
  }
  const n = oldTokens.length;
  const m = newTokens.length;
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * width + j] =
        oldTokens[i].norm === newTokens[j].norm
          ? dp[(i + 1) * width + j + 1] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldTokens[i].norm === newTokens[j].norm) {
      ops.push({ op: 'eq', text: newTokens[j].raw });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      ops.push({ op: 'del', text: oldTokens[i].raw });
      i += 1;
    } else {
      ops.push({ op: 'ins', text: newTokens[j].raw });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ op: 'del', text: oldTokens[i].raw });
    i += 1;
  }
  while (j < m) {
    ops.push({ op: 'ins', text: newTokens[j].raw });
    j += 1;
  }
  return mergeOps(ops);
}

/* -------------------------------------------------------- inline fallbacks */

/** Plain-ish text of inline runs, used when sentences are missing. */
function runsText(runs) {
  const parts = [];
  const walk = (nodes) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      switch (node.k) {
        case 'text':
          parts.push(String(node.v == null ? '' : node.v));
          break;
        case 'math':
          parts.push(' ⟦M⟧ ');
          break;
        case 'ref':
          parts.push(' ⟦R⟧ ');
          break;
        case 'cite':
          parts.push(' ⟦C⟧ ');
          break;
        case 'br':
          parts.push(' ');
          break;
        case 'img':
          break;
        default:
          if (Array.isArray(node.children)) walk(node.children);
          else if (typeof node.v === 'string') parts.push(node.v);
      }
    }
  };
  walk(runs);
  return compactRaw(parts.join(' '));
}

function sentenceText(sentence) {
  if (!sentence || typeof sentence !== 'object') return '';
  return typeof sentence.text === 'string' ? sentence.text : '';
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/* ------------------------------------------------------- sentence alignment */

function textTokens(text) {
  return canonTokensFromText(text);
}

function sentenceSimilarity(oldSentence, newSentence) {
  const a = textTokens(sentenceText(oldSentence));
  const b = textTokens(sentenceText(newSentence));
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length) return 0;
  return diceSimilarity(a, b);
}

function pairSentenceSegmentGreedy(oldList, newList, o0, o1, n0, n1) {
  const pairs = [];
  let i = o0;
  let j = n0;
  while (i < o1 && j < n1) {
    const similarity = sentenceSimilarity(oldList[i], newList[j]);
    if (similarity >= MIN_SENTENCE_PAIR) {
      pairs.push([i, j, similarity]);
      i += 1;
      j += 1;
      continue;
    }
    const down = i + 1 < o1 ? sentenceSimilarity(oldList[i + 1], newList[j]) : -1;
    const right = j + 1 < n1 ? sentenceSimilarity(oldList[i], newList[j + 1]) : -1;
    if (right >= down) j += 1;
    else i += 1;
  }
  return pairs;
}

function pairSentenceSegment(oldList, o0, o1, newList, n0, n1) {
  const m = o1 - o0;
  const n = n1 - n0;
  if (m <= 0 || n <= 0) return [];
  if (m * n > MAX_SEGMENT_CELLS) return pairSentenceSegmentGreedy(oldList, newList, o0, o1, n0, n1);
  const similarities = new Float32Array(m * n);
  for (let i = 0; i < m; i += 1) {
    for (let j = 0; j < n; j += 1) {
      similarities[i * n + j] = sentenceSimilarity(oldList[o0 + i], newList[n0 + j]);
    }
  }
  const width = n + 1;
  const dp = new Float64Array((m + 1) * width);
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      const similarity = similarities[i * n + j];
      const pairScore =
        similarity >= MIN_SENTENCE_PAIR ? similarity + dp[(i + 1) * width + j + 1] : Number.NEGATIVE_INFINITY;
      dp[i * width + j] = Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1], pairScore);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    const similarity = similarities[i * n + j];
    const pairScore =
      similarity >= MIN_SENTENCE_PAIR ? similarity + dp[(i + 1) * width + j + 1] : Number.NEGATIVE_INFINITY;
    if (similarity >= MIN_SENTENCE_PAIR && Math.abs(dp[i * width + j] - pairScore) < 1e-9) {
      pairs.push([o0 + i, n0 + j, similarity]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

/**
 * Align old sentences to new sentences.
 * -> { pairs:[{oldIndex,newIndex,equal,similarity,old,new}], deleted:[sent], added:[sent] }
 */
function alignSentences(oldSentences, newSentences) {
  const oldList = Array.isArray(oldSentences) ? oldSentences.filter(isObject) : [];
  const newList = Array.isArray(newSentences) ? newSentences.filter(isObject) : [];
  const oldKeys = oldList.map((sentence) => canonText(sentenceText(sentence)));
  const newKeys = newList.map((sentence) => canonText(sentenceText(sentence)));
  const anchors = lcsPairs(oldKeys, newKeys);
  const pairs = [];
  const deleted = [];
  const added = [];
  const handleGap = (o0, o1, n0, n1) => {
    if (o0 >= o1 && n0 >= n1) return;
    if (o0 < o1 && n0 < n1) {
      const local = pairSentenceSegment(oldList, o0, o1, newList, n0, n1);
      const usedOld = new Set();
      const usedNew = new Set();
      for (const [oldIndex, newIndex, similarity] of local) {
        usedOld.add(oldIndex);
        usedNew.add(newIndex);
        pairs.push({
          oldIndex,
          newIndex,
          equal: oldKeys[oldIndex] === newKeys[newIndex],
          similarity,
          old: oldList[oldIndex],
          new: newList[newIndex],
        });
      }
      for (let i = o0; i < o1; i += 1) if (!usedOld.has(i)) deleted.push(oldList[i]);
      for (let j = n0; j < n1; j += 1) if (!usedNew.has(j)) added.push(newList[j]);
      return;
    }
    for (let i = o0; i < o1; i += 1) deleted.push(oldList[i]);
    for (let j = n0; j < n1; j += 1) added.push(newList[j]);
  };
  let oi = 0;
  let ni = 0;
  for (const [ai, aj] of anchors) {
    handleGap(oi, ai, ni, aj);
    pairs.push({ oldIndex: ai, newIndex: aj, equal: true, similarity: 1, old: oldList[ai], new: newList[aj] });
    oi = ai + 1;
    ni = aj + 1;
  }
  handleGap(oi, oldList.length, ni, newList.length);
  return { pairs, deleted, added };
}

/* ------------------------------------------------------------ Doc sections */

let fallbackSectionCounter = 0;

function collectSections(doc) {
  const entries = [];
  const visit = (sections, parent) => {
    if (!Array.isArray(sections)) return;
    for (const section of sections) {
      if (!isObject(section)) continue;
      if (section.id == null || section.id === '') section.id = `sec-${(fallbackSectionCounter += 1)}`;
      const entry = { section, parentId: parent ? parent.id : null, depth: parent ? parent.depth + 1 : 0 };
      entries.push(entry);
      visit(section.children, entry);
    }
  };
  visit(doc && doc.sections, null);
  return entries;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizedSectionTitle(section) {
  const rawTitle = String(section && section.title != null ? section.title : '');
  const number = String(section && section.number != null ? section.number : '').trim();
  let title = rawTitle;
  if (number) {
    title = title.replace(new RegExp(`^\\s*${escapeRegExp(number)}[\\.:)\\s]+`, 'i'), '');
  }
  title = title.replace(/^\s*(?:\d+(?:\.\d+)*|[A-Z](?=\s))[\.:)\s]+/, '');
  const normalized = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized) return normalized;
  return rawTitle.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Match original sections to current sections by normalized title/level so that
 * renumbered or shifted sections keep their diff attribution.
 * -> Map(oldSectionId -> currentSection)
 */
function matchSections(oldEntries, currentEntries) {
  const map = new Map();
  const usedCurrent = new Set();
  const keyOf = (section) => `${Number(section.level) || 0}|${normalizedSectionTitle(section)}`;

  const oldKeyCount = new Map();
  for (const entry of oldEntries) {
    const key = keyOf(entry.section);
    oldKeyCount.set(key, (oldKeyCount.get(key) || 0) + 1);
  }
  const currentByKey = new Map();
  for (const entry of currentEntries) {
    const key = keyOf(entry.section);
    if (!currentByKey.has(key)) currentByKey.set(key, []);
    currentByKey.get(key).push(entry.section);
  }
  for (const entry of oldEntries) {
    const key = keyOf(entry.section);
    const candidates = currentByKey.get(key) || [];
    if (oldKeyCount.get(key) === 1 && candidates.length === 1 && !usedCurrent.has(candidates[0].id)) {
      map.set(entry.section.id, candidates[0]);
      usedCurrent.add(candidates[0].id);
    }
  }

  // Second pass: same normalized title regardless of level (e.g. moved level).
  const oldTitleCount = new Map();
  for (const entry of oldEntries) {
    if (map.has(entry.section.id)) continue;
    const title = normalizedSectionTitle(entry.section);
    oldTitleCount.set(title, (oldTitleCount.get(title) || 0) + 1);
  }
  const currentByTitle = new Map();
  for (const entry of currentEntries) {
    if (usedCurrent.has(entry.section.id)) continue;
    const title = normalizedSectionTitle(entry.section);
    if (!currentByTitle.has(title)) currentByTitle.set(title, []);
    currentByTitle.get(title).push(entry.section);
  }
  for (const entry of oldEntries) {
    if (map.has(entry.section.id)) continue;
    const title = normalizedSectionTitle(entry.section);
    if (!title || oldTitleCount.get(title) !== 1) continue;
    const candidates = (currentByTitle.get(title) || []).filter((section) => !usedCurrent.has(section.id));
    if (candidates.length === 1) {
      map.set(entry.section.id, candidates[0]);
      usedCurrent.add(candidates[0].id);
    }
  }
  return map;
}

/** Resolve where deleted content of an old section should be reported. */
function makeDeletedSectionResolver(oldEntries, currentEntries, sectionMap) {
  const oldById = new Map(oldEntries.map((entry) => [entry.section.id, entry]));
  const order = oldEntries.map((entry) => entry.section.id);
  const fallback = currentEntries.length ? currentEntries[0].section.id : ROOT_SECTION_ID;
  return (oldUnit) => {
    // Preamble/abstract content is reported on the synthetic root bucket.
    if (!oldUnit || !oldUnit.sectionId || oldUnit.sectionId === ROOT_SECTION_ID || oldUnit.sectionId === 'root') {
      return ROOT_SECTION_ID;
    }
    let section = oldUnit.section ? oldUnit.section : null;
    if (!section && oldUnit.sectionId && oldById.has(oldUnit.sectionId)) {
      section = oldById.get(oldUnit.sectionId).section;
    }
    let guard = 0;
    let current = section;
    while (current && guard < 30) {
      guard += 1;
      const mapped = sectionMap.get(current.id);
      if (mapped) return mapped.id;
      const entry = oldById.get(current.id);
      current = entry && entry.parentId ? (oldById.get(entry.parentId) || {}).section : null;
    }
    const index = section ? order.indexOf(section.id) : -1;
    for (let i = index; i >= 0; i -= 1) {
      const mapped = sectionMap.get(order[i]);
      if (mapped) return mapped.id;
    }
    for (let i = index + 1; i < order.length; i += 1) {
      const mapped = sectionMap.get(order[i]);
      if (mapped) return mapped.id;
    }
    return fallback;
  };
}

/* ---------------------------------------------------------------- unit build */

function unitFamily(kind) {
  if (kind === 'p' || kind === 'heading' || kind === 'caption' || kind === 'item' || kind === 'text') return 'text';
  if (kind === 'eq') return 'eq';
  return kind;
}

function makeUnit({ kind, block, section, sectionId, file, line, sentences, text, captionKind }) {
  const rawText = String(text == null ? '' : text);
  const tokens = unitFamily(kind) === 'text' ? textTokens(rawText) : canonTokensFromText(rawText);
  const unit = {
    kind,
    family: unitFamily(kind),
    block,
    section: section || null,
    sectionId: sectionId || ROOT_SECTION_ID,
    file: file || '',
    line: Number.isFinite(line) ? line : 0,
    sentences: Array.isArray(sentences) ? sentences : [],
    text: rawText,
    tokens,
    compact: compactRaw(rawText),
    captionKind: captionKind || null,
  };
  return unit;
}

function sentencesOrRunsText(sentences, runs) {
  const list = Array.isArray(sentences) ? sentences.filter(isObject) : [];
  if (list.length) return compactRaw(list.map(sentenceText).join(' '));
  return runsText(runs);
}

/**
 * Flatten a Doc into ordered diffable units.
 * -> { units, sectionEntries }
 */
function buildUnits(doc) {
  const sectionEntries = collectSections(doc);
  const units = [];

  const addBlock = (block, section, bucket) => {
    if (!isObject(block)) return;
    const sectionId = bucket === 'root' || !section ? ROOT_SECTION_ID : section.id;
    const base = {
      block,
      section: bucket === 'root' ? null : section,
      sectionId,
      file: typeof block.file === 'string' ? block.file : '',
      line: Number.isFinite(block.line) ? block.line : 0,
    };
    const pushTextual = (kind, sentences, text, extra = {}) => {
      units.push(makeUnit({ kind, ...base, sentences, text, ...extra }));
    };
    switch (block.t) {
      case 'p':
      case 'heading':
        pushTextual(block.t, block.sentences, sentencesOrRunsText(block.sentences, block.runs));
        break;
      case 'list': {
        const items = Array.isArray(block.items) ? block.items.filter(isObject) : [];
        if (!items.length) break;
        for (const item of items) {
          pushTextual('item', item.sentences, sentencesOrRunsText(item.sentences, item.runs));
        }
        break;
      }
      case 'figure':
      case 'table': {
        const sentences = Array.isArray(block.captionSentences) ? block.captionSentences : [];
        const text = sentencesOrRunsText(sentences, block.captionRuns);
        if (!text) break;
        pushTextual('caption', sentences, text, { captionKind: block.t });
        break;
      }
      case 'theorem': {
        const children = Array.isArray(block.blocks) ? block.blocks : [];
        for (const child of children) addBlock(child, section, bucket);
        break;
      }
      case 'eq': {
        const items = Array.isArray(block.items) ? block.items.filter(isObject) : [];
        const text = compactRaw(items.map((item) => String(item.tex == null ? '' : item.tex)).join('\n'));
        if (!text) break;
        units.push(makeUnit({ kind: 'eq', ...base, sentences: [], text }));
        break;
      }
      case 'code':
      case 'raw': {
        const text = compactRaw(block.text);
        if (!text) break;
        units.push(makeUnit({ kind: block.t, ...base, sentences: [], text }));
        break;
      }
      case 'bibliography': {
        const items = Array.isArray(block.items) ? block.items.filter(isObject) : [];
        const text = compactRaw(items.map((item) => runsText(item.runs)).join('\n'));
        if (!text) break;
        units.push(makeUnit({ kind: 'bib', ...base, sentences: [], text }));
        break;
      }
      default: {
        const sentences = Array.isArray(block.sentences) ? block.sentences : [];
        const text = sentencesOrRunsText(sentences, block.runs);
        if (!text) break;
        pushTextual('text', sentences, text);
      }
    }
  };

  const rootBlocks = Array.isArray(doc && doc.rootBlocks) ? doc.rootBlocks : [];
  for (const block of rootBlocks) addBlock(block, null, 'root');
  const abstract = doc && doc.meta && doc.meta.abstract;
  if (isObject(abstract) && Array.isArray(abstract.blocks)) {
    for (const block of abstract.blocks) addBlock(block, null, 'root');
  }
  for (const entry of sectionEntries) {
    const blocks = Array.isArray(entry.section.blocks) ? entry.section.blocks : [];
    for (const block of blocks) addBlock(block, entry.section, 'section');
  }
  return { units, sectionEntries };
}

/* -------------------------------------------------------------- unit align */

function unitKey(unit) {
  if (unit.family === 'text') return `text|${unit.tokens.length ? unit.tokens.join(' ') : `#${rawHash(unit.text)}`}`;
  return `${unit.family}|${unit.tokens.length ? unit.tokens.join(' ') : `#${rawHash(unit.text)}`}`;
}

function unitSimilarity(oldUnit, newUnit) {
  if (oldUnit.family !== newUnit.family) return 0;
  if (!oldUnit.tokens.length && !newUnit.tokens.length) {
    if (oldUnit.compact === newUnit.compact) return 1;
    return oldUnit.compact && newUnit.compact ? 0.6 : 0;
  }
  if (!oldUnit.tokens.length || !newUnit.tokens.length) return 0.2;
  return diceSimilarity(oldUnit.tokens, newUnit.tokens);
}

function pairUnitSegmentGreedy(oldUnits, newUnits, o0, o1, n0, n1) {
  const pairs = [];
  let i = o0;
  let j = n0;
  while (i < o1 && j < n1) {
    const similarity = unitSimilarity(oldUnits[i], newUnits[j]);
    if (similarity >= MIN_UNIT_PAIR) {
      pairs.push([i, j, similarity]);
      i += 1;
      j += 1;
      continue;
    }
    const down = i + 1 < o1 ? unitSimilarity(oldUnits[i + 1], newUnits[j]) : -1;
    const right = j + 1 < n1 ? unitSimilarity(oldUnits[i], newUnits[j + 1]) : -1;
    if (right >= down) j += 1;
    else i += 1;
  }
  return pairs;
}

function pairUnitSegment(oldUnits, o0, o1, newUnits, n0, n1) {
  const m = o1 - o0;
  const n = n1 - n0;
  if (m <= 0 || n <= 0) return [];
  if (m * n > MAX_SEGMENT_CELLS) return pairUnitSegmentGreedy(oldUnits, newUnits, o0, o1, n0, n1);
  const similarities = new Float32Array(m * n);
  for (let i = 0; i < m; i += 1) {
    for (let j = 0; j < n; j += 1) {
      similarities[i * n + j] = unitSimilarity(oldUnits[o0 + i], newUnits[n0 + j]);
    }
  }
  const width = n + 1;
  const dp = new Float64Array((m + 1) * width);
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      const similarity = similarities[i * n + j];
      const pairScore =
        similarity >= MIN_UNIT_PAIR ? similarity + dp[(i + 1) * width + j + 1] : Number.NEGATIVE_INFINITY;
      dp[i * width + j] = Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1], pairScore);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    const similarity = similarities[i * n + j];
    const pairScore =
      similarity >= MIN_UNIT_PAIR ? similarity + dp[(i + 1) * width + j + 1] : Number.NEGATIVE_INFINITY;
    if (similarity >= MIN_UNIT_PAIR && Math.abs(dp[i * width + j] - pairScore) < 1e-9) {
      pairs.push([o0 + i, n0 + j, similarity]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

/** Rescue moved units (paragraph moved to another position/section). */
function rescueMovedUnits(oldUnits, newUnits, pairs) {
  const pairedOld = new Set(pairs.keys());
  const pairedNew = new Set(pairs.values());
  const oldRemaining = [];
  const newRemaining = [];
  for (let i = 0; i < oldUnits.length; i += 1) if (!pairedOld.has(i)) oldRemaining.push(i);
  for (let j = 0; j < newUnits.length; j += 1) if (!pairedNew.has(j)) newRemaining.push(j);
  if (!oldRemaining.length || !newRemaining.length) return;

  const byKey = new Map();
  for (const index of oldRemaining) {
    const key = unitKey(oldUnits[index]);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(index);
  }
  const stillNew = [];
  for (const index of newRemaining) {
    const candidates = byKey.get(unitKey(newUnits[index]));
    if (candidates && candidates.length) {
      const oldIndex = candidates.shift();
      pairs.set(oldIndex, index);
    } else {
      stillNew.push(index);
    }
  }
  const consumed = new Set(pairs.keys());
  const stillOld = oldRemaining.filter((index) => !consumed.has(index));
  if (!stillOld.length || !stillNew.length) return;
  if (stillOld.length * stillNew.length > MAX_RESCUE_PAIRS) return;
  const candidates = [];
  for (const oldIndex of stillOld) {
    for (const newIndex of stillNew) {
      const similarity = unitSimilarity(oldUnits[oldIndex], newUnits[newIndex]);
      if (similarity >= MOVE_UNIT_SIM) candidates.push([similarity, oldIndex, newIndex]);
    }
  }
  candidates.sort((a, b) => b[0] - a[0]);
  const usedOld = new Set();
  const usedNew = new Set();
  for (const [, oldIndex, newIndex] of candidates) {
    if (usedOld.has(oldIndex) || usedNew.has(newIndex)) continue;
    usedOld.add(oldIndex);
    usedNew.add(newIndex);
    pairs.set(oldIndex, newIndex);
  }
}

/** Align unit sequences -> Map(oldUnitIndex -> newUnitIndex). */
// Reuse paragraph alignment without building a display diff or rendering a second document.
export function alignParagraphs(before,after) {
  const unit=text=>makeUnit({kind:'p',text});
  return alignUnits(before.map(unit),after.map(unit));
}

function alignUnits(oldUnits, newUnits) {
  const oldKeys = oldUnits.map(unitKey);
  const newKeys = newUnits.map(unitKey);
  const anchors = lcsPairs(oldKeys, newKeys);
  const pairs = new Map();
  const processGap = (o0, o1, n0, n1) => {
    if (o0 >= o1 || n0 >= n1) return;
    for (const [oldIndex, newIndex] of pairUnitSegment(oldUnits, o0, o1, newUnits, n0, n1)) {
      pairs.set(oldIndex, newIndex);
    }
  };
  let oi = 0;
  let ni = 0;
  for (const [ai, aj] of anchors) {
    processGap(oi, ai, ni, aj);
    pairs.set(ai, aj);
    oi = ai + 1;
    ni = aj + 1;
  }
  processGap(oi, oldUnits.length, ni, newUnits.length);
  rescueMovedUnits(oldUnits, newUnits, pairs);
  return pairs;
}

/* --------------------------------------------------------------- diff core */

function zeroStats() {
  return { mod: 0, add: 0, del: 0, delSentences: [] };
}

function clipForDelete(text, limit = 400) {
  const value = compactRaw(text);
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

/**
 * Mark every block in `doc` as unchanged/changed, recursing into theorem blocks
 * and nested list item blocks. Returns whether the block subtree changed.
 */
function markBlockStatus(block, changedBlocks) {
  if (!isObject(block)) return false;
  let changed = changedBlocks.has(block);
  if (Array.isArray(block.blocks)) {
    for (const child of block.blocks) if (markBlockStatus(child, changedBlocks)) changed = true;
  }
  if (Array.isArray(block.items)) {
    for (const item of block.items) {
      if (!isObject(item) || !Array.isArray(item.blocks)) continue;
      for (const child of item.blocks) if (markBlockStatus(child, changedBlocks)) changed = true;
    }
  }
  block.diffStatus = changed ? 'changed' : 'unchanged';
  return changed;
}

function applyBlockStatuses(doc, changedBlocks) {
  const rootBlocks = Array.isArray(doc && doc.rootBlocks) ? doc.rootBlocks : [];
  for (const block of rootBlocks) markBlockStatus(block, changedBlocks);
  const abstract = doc && doc.meta && doc.meta.abstract;
  if (isObject(abstract) && Array.isArray(abstract.blocks)) {
    for (const block of abstract.blocks) markBlockStatus(block, changedBlocks);
  }
  for (const entry of collectSections(doc)) {
    const blocks = Array.isArray(entry.section.blocks) ? entry.section.blocks : [];
    for (const block of blocks) markBlockStatus(block, changedBlocks);
  }
}

function finalizeDiff(doc, sectionEntries, statsBySection, changedBlocks) {
  applyBlockStatuses(doc, changedBlocks);
  const currentIds = new Set(sectionEntries.map((entry) => entry.section.id));
  const summarySections = {};
  for (const entry of sectionEntries) {
    const stats = statsBySection.get(entry.section.id) || zeroStats();
    entry.section.diff = {
      mod: stats.mod,
      add: stats.add,
      del: stats.del,
      delSentences: stats.delSentences.map((item) => ({ ...item })),
    };
    if (stats.mod + stats.add + stats.del > 0) {
      summarySections[entry.section.id] = { mod: stats.mod, add: stats.add, del: stats.del };
    }
  }
  let mod = 0;
  let add = 0;
  let del = 0;
  for (const [id, stats] of statsBySection) {
    mod += stats.mod;
    add += stats.add;
    del += stats.del;
    if (!currentIds.has(id) && stats.mod + stats.add + stats.del > 0) {
      summarySections[id] = { mod: stats.mod, add: stats.add, del: stats.del };
    }
  }
  const summary = { mod, add, del, sections: summarySections };
  if (isObject(doc)) doc.diffSummary = summary;
  return summary;
}

/**
 * Pure diff of two parsed docs. Augments `currentDoc` in place and returns
 * `{ doc: currentDoc, summary }`. Never throws on malformed document models.
 */
export function diffDocs(currentDoc, originalDoc, options = {}) {
  const current = isObject(currentDoc) ? currentDoc : {};
  const original = isObject(originalDoc) ? originalDoc : {};
  const relPath = String(options.relPath || current.relPath || original.relPath || '');
  if (!Array.isArray(current.warnings)) current.warnings = [];

  const currentBuilt = buildUnits(current);
  const originalBuilt = buildUnits(original);
  const sectionMap = matchSections(originalBuilt.sectionEntries, currentBuilt.sectionEntries);
  const resolveDeletedSection = makeDeletedSectionResolver(
    originalBuilt.sectionEntries,
    currentBuilt.sectionEntries,
    sectionMap,
  );
  const currentSectionIds = new Set(currentBuilt.sectionEntries.map((entry) => entry.section.id));

  const statsBySection = new Map();
  const changedBlocks = new Set();
  const statsFor = (bucket) => {
    if (!statsBySection.has(bucket)) statsBySection.set(bucket, zeroStats());
    return statsBySection.get(bucket);
  };
  const bucketOf = (sectionId) =>
    sectionId && currentSectionIds.has(sectionId) ? sectionId : ROOT_SECTION_ID;

  const countMod = (unit) => {
    statsFor(bucketOf(unit.sectionId)).mod += 1;
  };
  const countAdd = (unit) => {
    statsFor(bucketOf(unit.sectionId)).add += 1;
  };
  const countDel = (bucket, oldUnit, text) => {
    const stats = statsFor(bucket);
    stats.del += 1;
    const file = (oldUnit && oldUnit.file) || (oldUnit && oldUnit.block && oldUnit.block.file) || relPath || '';
    const line = Number.isFinite(oldUnit && oldUnit.line) ? oldUnit.line : 0;
    stats.delSentences.push({ text: String(text == null ? '' : text), file: String(file), line });
  };
  const markChanged = (unit) => {
    if (unit && isObject(unit.block)) changedBlocks.add(unit.block);
  };

  const pairs = alignUnits(originalBuilt.units, currentBuilt.units);
  const pairedNew = new Set(pairs.values());
  const pairedOld = new Set(pairs.keys());
  const pairEntries = [...pairs.entries()].sort((a, b) => a[0] - b[0]);

  let textualBlocksWithoutSentences = 0;

  for (const [oldIndex, newIndex] of pairEntries) {
    const oldUnit = originalBuilt.units[oldIndex];
    const newUnit = currentBuilt.units[newIndex];
    const sameKey = unitKey(oldUnit) === unitKey(newUnit);
    if (sameKey) continue;

    if (newUnit.family !== 'text') {
      countMod(newUnit);
      markChanged(newUnit);
      continue;
    }
    const oldSentences = oldUnit.sentences;
    const newSentences = newUnit.sentences;
    if (!oldSentences.length && !newSentences.length) {
      textualBlocksWithoutSentences += 1;
      countMod(newUnit);
      markChanged(newUnit);
      continue;
    }
    const alignment = alignSentences(oldSentences, newSentences);
    let unitChanged = false;
    for (const pair of alignment.pairs) {
      if (pair.equal) continue;
      const oldValue = sentenceText(pair.old);
      const newValue = sentenceText(pair.new);
      const words = wordDiff(oldValue, newValue);
      if (!words.some((word) => word.op !== 'eq')) continue;
      pair.new.diff = { status: 'mod', oldText: oldValue, words };
      countMod(newUnit);
      unitChanged = true;
    }
    for (const sentence of alignment.added) {
      const text = sentenceText(sentence);
      sentence.diff = {
        status: 'add',
        oldText: '',
        words: text ? [{ op: 'ins', text }] : [],
      };
      countAdd(newUnit);
      unitChanged = true;
    }
    for (const sentence of alignment.deleted) {
      countDel(bucketOf(newUnit.sectionId), oldUnit, sentenceText(sentence));
      unitChanged = true;
    }
    if (unitChanged) markChanged(newUnit);
  }

  for (let index = 0; index < currentBuilt.units.length; index += 1) {
    if (pairedNew.has(index)) continue;
    const unit = currentBuilt.units[index];
    if (!unit.text && !unit.sentences.length) continue;
    if (unit.family === 'text' && unit.sentences.length) {
      for (const sentence of unit.sentences) {
        const text = sentenceText(sentence);
        sentence.diff = { status: 'add', oldText: '', words: text ? [{ op: 'ins', text }] : [] };
        countAdd(unit);
      }
    } else if (unit.family === 'text') {
      textualBlocksWithoutSentences += 1;
      countAdd(unit);
    } else {
      countAdd(unit);
    }
    markChanged(unit);
  }

  for (let index = 0; index < originalBuilt.units.length; index += 1) {
    if (pairedOld.has(index)) continue;
    const unit = originalBuilt.units[index];
    if (!unit.text && !unit.sentences.length) continue;
    const bucket = resolveDeletedSection(unit);
    if (unit.family === 'text' && unit.sentences.length) {
      for (const sentence of unit.sentences) {
        const text = sentenceText(sentence);
        countDel(bucket, unit, text || clipForDelete(unit.text));
      }
    } else {
      countDel(bucket, unit, clipForDelete(unit.text));
    }
  }

  if (textualBlocksWithoutSentences > 0) {
    current.warnings.push('部分内容块缺少句子切分，已退化为整块比较。');
  }

  const summary = finalizeDiff(current, currentBuilt.sectionEntries, statsBySection, changedBlocks);
  return { doc: current, summary, warnings: [] };
}

/* -------------------------------------------------------------- source load */

function normalizeRelPath(relPath, { allowEmpty = false } = {}) {
  let rel = String(relPath == null ? '' : relPath).replace(/\\/g, '/').trim();
  while (rel.startsWith('./')) rel = rel.slice(2);
  rel = rel.replace(/\/{2,}/g, '/');
  if (!rel) {
    if (allowEmpty) return '';
    throw diffError('INVALID_REL_PATH', '缺少文件相对路径');
  }
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) {
    throw diffError('INVALID_REL_PATH', `需要工程内的相对路径: ${relPath}`);
  }
  for (const segment of rel.split('/')) {
    if (segment === '..' || segment === '.' || segment === '') {
      throw diffError('INVALID_REL_PATH', `非法的相对路径: ${relPath}`);
    }
  }
  if (rel.includes('\u0000')) throw diffError('INVALID_REL_PATH', '路径包含非法字符');
  return rel;
}

function normalizeSource(source) {
  if (!isObject(source)) throw diffError('INVALID_SOURCE', '缺少对比来源 source');
  if (source.kind === 'git') {
    const commit = String(source.commit == null || source.commit === '' ? 'HEAD' : source.commit).trim();
    return { kind: 'git', commit };
  }
  if (source.kind === 'file') {
    return { kind: 'file', relPath: normalizeRelPath(source.relPath) };
  }
  throw diffError('INVALID_SOURCE', `不支持的对比来源: ${String(source.kind)}`);
}

async function loadParser() {
  let parser;
  try {
    parser = await import('./latex/index.js');
  } catch (error) {
    throw diffError('PARSER_UNAVAILABLE', `LaTeX 解析模块加载失败: ${String(error && error.message ? error.message : error)}`);
  }
  if (!parser || typeof parser.parseDocument !== 'function') {
    throw diffError('PARSER_UNAVAILABLE', 'LaTeX 解析模块缺少 parseDocument');
  }
  return parser;
}

function ensureDocShape(doc, root, relPath) {
  if (!isObject(doc)) throw diffError('PARSE_FAILED', 'LaTeX 解析器返回了空文档');
  if (!Array.isArray(doc.rootBlocks)) doc.rootBlocks = [];
  if (!Array.isArray(doc.sections)) doc.sections = [];
  if (!Array.isArray(doc.warnings)) doc.warnings = [];
  if (!doc.relPath) doc.relPath = relPath;
  if (!doc.projectRoot) doc.projectRoot = root;
  if (!isObject(doc.meta)) doc.meta = {};
  if (!isObject(doc.labels)) doc.labels = {};
  return doc;
}

async function parseCurrentDocument(parser, root, relPath) {
  try {
    const doc = await parser.parseDocument({ root, relPath });
    return ensureDocShape(doc, root, relPath);
  } catch (error) {
    if (error && error.code === 'PARSE_FAILED') throw error;
    throw diffError('PARSE_FAILED', `当前文档解析失败: ${String(error && error.message ? error.message : error)}`);
  }
}

const TEX_INCLUDE_RE = /\\(?:input|include|subfile)\s*\{([^}]+)\}/g;
const BIB_BIBLIOGRAPHY_RE = /\\bibliography\s*\{([^}]+)\}/g;
const BIB_ADDBIBRESOURCE_RE = /\\addbibresource\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g;
const MAX_OLD_TREE_FILES = 500;

function posixDirname(rel) {
  const index = rel.lastIndexOf('/');
  return index < 0 ? '' : rel.slice(0, index);
}

/** Normalize one resource path to a project-relative POSIX path (or null). */
function normalizeResourceRel(baseDir, name, extension) {
  const raw = String(name == null ? '' : name)
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\\/g, '/');
  if (!raw) return null;
  const withExt = raw.toLowerCase().endsWith(extension) ? raw : `${raw}${extension}`;
  const joined = path.posix.normalize(baseDir ? `${baseDir}/${withExt}` : withExt);
  if (!joined || joined === '.' || joined.startsWith('../') || path.posix.isAbsolute(joined)) return null;
  if (joined.split('/').some((segment) => segment === '..' || segment === '')) return null;
  return joined;
}

/**
 * Resource files a LaTeX source may pull in besides source includes:
 * `\bibliography{a,b}` (BibTeX) and `\addbibresource[opts]{a.bib}` (biblatex).
 * Both are resolved relative to the including file directory first, then the
 * project root — the same roots the LaTeX parser searches for .bib files.
 */
function collectResourceCandidates(text, baseDir) {
  const candidates = [];
  const seen = new Set();
  const push = (name, extension, kind) => {
    for (const base of baseDir ? [baseDir, ''] : ['']) {
      const rel = normalizeResourceRel(base, name, extension);
      if (!rel || seen.has(rel)) continue;
      seen.add(rel);
      candidates.push({ rel, kind });
    }
  };
  const source = String(text == null ? '' : text);
  for (const match of source.matchAll(TEX_INCLUDE_RE)) push(match[1], '.tex', 'tex');
  for (const match of source.matchAll(BIB_BIBLIOGRAPHY_RE)) {
    for (const part of match[1].split(',')) push(part, '.bib', 'bib');
  }
  for (const match of source.matchAll(BIB_ADDBIBRESOURCE_RE)) push(match[1], '.bib', 'bib');
  return candidates;
}

/**
 * Materialize the historical version of every source/resource file reachable
 * from the main file (\input/\include/\subfile, \bibliography, \addbibresource)
 * using `git show <commit>:<path>`. The current parser resolves includes and
 * .bib files through fs.existsSync against the project root, so writing the old
 * files into a mirror temp tree is what makes historical multi-file projects
 * parse correctly (and keeps .bib content at the commit, not from the worktree).
 */
async function fetchOldTree({ root, relPath, content, commit, repoRoot, warnings }) {
  const tree = new Map([[relPath, content]]);
  if (!commit || !repoRoot) return tree;
  const queue = [relPath];
  const queued = new Set(queue);
  let truncated = false;
  while (queue.length && !truncated) {
    const currentRel = queue.shift();
    const text = tree.get(currentRel) || '';
    for (const { rel, kind } of collectResourceCandidates(text, posixDirname(currentRel))) {
      if (tree.has(rel)) continue;
      if (tree.size >= MAX_OLD_TREE_FILES) {
        truncated = true;
        break;
      }
      try {
        const blob = await gitShowBlob({
          projectRoot: root,
          relPath: rel,
          commit,
          repoRoot,
          sha: commit,
        });
        tree.set(rel, blob.content);
        if (kind === 'tex' && !queued.has(rel)) {
          queue.push(rel);
          queued.add(rel);
        }
      } catch {
        // The file did not exist at that commit; the parser will warn about it
        // (or read the current worktree as a last resort through the override).
      }
    }
  }
  if (truncated) warnings.push(`历史版本包含超过 ${MAX_OLD_TREE_FILES} 个源文件，只解析了前一部分。`);
  return tree;
}

async function parseDocumentFromContent({ parser, root, relPath, content, tree, warnings }) {
  const projectAbs = path.resolve(root);
  const tempBase = path.join(projectDataDirectory(projectAbs), 'tmp', `diff-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  const files = tree instanceof Map && tree.size ? tree : new Map([[relPath, content]]);
  try {
    for (const [fileRel, text] of files) {
      const abs = path.join(tempBase, ...String(fileRel).split('/'));
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(abs, String(text == null ? '' : text), 'utf8');
    }
  } catch (error) {
    throw diffError('TEMP_WRITE_FAILED', `无法创建历史版本临时文件: ${String(error && error.message ? error.message : error)}`);
  }

  const readFileOverride = async (requested) => {
    const raw = String(requested == null ? '' : requested);
    const abs = path.isAbsolute(raw) ? raw : path.resolve(tempBase, raw);
    const relFromBase = path.relative(tempBase, abs);
    if (relFromBase && !relFromBase.startsWith('..') && !path.isAbsolute(relFromBase)) {
      const posixRel = relFromBase.split(path.sep).join('/');
      if (files.has(posixRel)) return files.get(posixRel);
      try {
        return await fs.readFile(abs, 'utf8');
      } catch {
        /* fall through */
      }
    }
    const relFromProject = path.relative(projectAbs, abs);
    if (relFromProject && !relFromProject.startsWith('..') && !path.isAbsolute(relFromProject)) {
      const posixRel = relFromProject.split(path.sep).join('/');
      if (files.has(posixRel)) return files.get(posixRel);
      try {
        const text = await readSourceText(path.resolve(projectAbs, ...posixRel.split('/')));
        warnings.push(`历史版本缺少 ${posixRel}，使用了当前工作区内容。`);
        return text;
      } catch {
        return '';
      }
    }
    return '';
  };

  try {
    const doc = await parser.parseDocument({ root: tempBase, relPath, readFile: readFileOverride });
    return ensureDocShape(doc, projectAbs, relPath);
  } catch (error) {
    throw diffError('ORIGINAL_PARSE_FAILED', `历史版本解析失败: ${String(error && error.message ? error.message : error)}`);
  } finally {
    try {
      await fs.rm(tempBase, { recursive: true, force: true });
    } catch {
      /* best effort cleanup */
    }
  }
}

function sha1Hex(text) {
  return crypto.createHash('sha1').update(String(text), 'utf8').digest('hex');
}

function emptyDiff(doc) {
  return finalizeDiff(doc, collectSections(doc), new Map(), new Set());
}

/**
 * buildDiff({projectRoot, relPath, source}) -> { doc, summary, original }
 *   source = {kind:'git', commit} | {kind:'file', relPath}
 *
 * The current document is parsed with lib/host/latex/index.js and augmented in
 * place with diff data; `original` describes the compared version.
 */
export async function buildDiff(params = {}, cloud = null) {
  const projectRootRaw = String((params && params.projectRoot) || '').trim();
  if (!projectRootRaw) throw diffError('NO_PROJECT_ROOT', '未提供工程文件夹路径');
  const root = path.resolve(projectRootRaw);
  const relPath = normalizeRelPath(params.relPath);
  const source = cloud ? {kind:'cloud'} : normalizeSource(params.source);

  const parser = await loadParser();
  const currentDoc = await parseCurrentDocument(parser, root, relPath);
  const warnings = [];

  let originalDoc = null;
  let label = '';
  let contentHash = '';
  let originalExtra = {};

  try {
    if(cloud){
      const content=cloud.tree.get(relPath);
      if(content===undefined)throw diffError('INVALID_SOURCE','此 GitHub 版本没有对应的源文件。');
      contentHash=sha1Hex(content);
      label='GitHub';
      originalExtra={kind:'cloud',commit:cloud.revision};
      originalDoc=await parseDocumentFromContent({parser,root,relPath,content,tree:cloud.tree,warnings});
    } else if (source.kind === 'file') {
      const originalAbs = path.resolve(root, ...source.relPath.split('/'));
      const relativeCheck = path.relative(root, originalAbs);
      if (relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) {
        throw diffError('INVALID_SOURCE', `原始文件不在工程内: ${source.relPath}`);
      }
      let content;
      try {
        content = await readSourceText(originalAbs);
      } catch (error) {
        throw diffError(
          'ORIGINAL_NOT_FOUND',
          `无法读取原始文件 ${source.relPath}: ${String(error && error.message ? error.message : error)}`,
        );
      }
      contentHash = sha1Hex(content);
      label = source.relPath;
      originalExtra = { kind: 'file', relPath: source.relPath };
      if (source.relPath === relPath) {
        // Comparing the document with itself: no parsing round-trip needed.
        const summary = emptyDiff(currentDoc);
        return { doc: currentDoc, summary, original: { label, contentHash, ...originalExtra } };
      }
      try {
        originalDoc = await parser.parseDocument({ root, relPath: source.relPath });
        originalDoc = ensureDocShape(originalDoc, root, source.relPath);
      } catch (error) {
        warnings.push(`原始文件解析失败，已返回无差异结果: ${String(error && error.message ? error.message : error)}`);
        originalDoc = null;
      }
    } else {
      const repo = await resolveRepo(root);
      if (!repo.isRepo) {
        throw diffError('NOT_A_REPO', '当前工程不在 Git 仓库中，无法与历史版本对比');
      }
      let shown;
      try {
        shown = await gitShow({ projectRoot: root, relPath, commit: source.commit });
      } catch (error) {
        throw diffError(
          error && error.code ? error.code : 'GIT_SHOW_FAILED',
          String(error && error.message ? error.message : error),
        );
      }
      contentHash = sha1Hex(shown.content);
      label = [shown.date && new Date(shown.date).toLocaleDateString('sv-SE'),shown.subject].filter(Boolean).join(' · ')||'Git';
      originalExtra = {
        kind: 'git',
        commit: shown.commit,
        short: shown.short,
        date: shown.date,
        subject: shown.subject,
        author: shown.author,
      };
      try {
        let tree;
        try {
          tree = await fetchOldTree({
            root,
            relPath,
            content: shown.content,
            commit: shown.commit,
            repoRoot: repo.root,
            warnings,
          });
        } catch (error) {
          warnings.push(`历史版本 include 文件读取失败，仅解析主文件: ${String(error && error.message ? error.message : error)}`);
          tree = null;
        }
        originalDoc = await parseDocumentFromContent({
          parser,
          root,
          relPath,
          content: shown.content,
          tree,
          warnings,
        });
      } catch (error) {
        warnings.push(`历史版本解析失败，已返回无差异结果: ${String(error && error.message ? error.message : error)}`);
        originalDoc = null;
      }
    }

    let summary;
    if (!originalDoc) {
      summary = emptyDiff(currentDoc);
    } else {
      let result;
      try {
        result = diffDocs(currentDoc, originalDoc, { relPath });
      } catch (error) {
        warnings.push(`对比计算失败，已返回无差异结果: ${String(error && error.message ? error.message : error)}`);
        result = null;
      }
      if (result) summary = result.summary;
      else summary = emptyDiff(currentDoc);
    }
    for (const warning of warnings) currentDoc.warnings.push(warning);
    currentDoc.diffSummary = summary;
    return { doc: currentDoc, summary, original: { label, contentHash, ...originalExtra } };
  } catch (error) {
    if (error && error.code) throw error;
    throw diffError('DIFF_FAILED', String(error && error.message ? error.message : error));
  }
}
