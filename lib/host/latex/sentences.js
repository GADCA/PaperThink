/**
 * Sentence splitting and placeholder generation.
 *
 * A Sentence owns a contiguous run range [r0, r1] inside its block's `runs` array.
 * `text` is the plain text of the sentence where non-text inline nodes become
 * placeholders, numbered by occurrence order inside the sentence:
 *   math -> "⟦M0⟧", ref -> "⟦R0⟧", cite -> "⟦C0⟧", img/footnote/other -> "⟦I0⟧".
 *
 * Sentence boundaries are only detected in top-level text runs. Formatted nodes
 * (emph/strong/...) contribute their flattened text but are treated as atomic, which
 * keeps `r0..r1` contiguous; this is a deliberate simplification documented in
 * docs/LATEX_NOTES.md.
 */
import { collapseWhitespace } from './util.js';

const ABBREVIATIONS = new Set([
  'e.g', 'i.e', 'eg', 'ie', 'et al', 'al', 'vs', 'etc', 'fig', 'figs', 'figure',
  'eq', 'eqs', 'equation', 'equations', 'sec', 'secs', 'section', 'sections',
  'ref', 'refs', 'reference', 'tab', 'tabs', 'table', 'tables',
  'no', 'nos', 'vol', 'vols', 'pp', 'p', 'ch', 'chap', 'app', 'appendix',
  'dr', 'prof', 'mr', 'mrs', 'ms', 'approx', 'resp', 'cf', 'min', 'max',
  'wrt', 'st', 'dept', 'univ', 'inc', 'ltd', 'co', 'jr', 'sr', 'thm', 'lem',
  'cor', 'prop', 'def', 'rmk', 'obs', 'assum', 'assum', 'sect', 'para',
  'e.g.', 'i.e.', 'et al.', 'vs.', 'etc.', 'fig.', 'eq.', 'sec.', 'ref.',
  'tab.', 'no.', 'pp.', 'p.', 'ch.', 'al.',
]);

const CLOSERS = new Set(['"', "'", '”', '’', ')', ']', '}', '»', '）', '】', '」', '』', '》', '〉', '〕']);
const STARTERS = /[A-Z0-9"“'‘(\[\\$⟦]/;
const CHINESE_END = /[。！？…]/;

function isPunct(ch) {
  return ch === '.' || ch === '!' || ch === '?' || ch === '。' || ch === '！' || ch === '？' || ch === '…';
}

// These unit symbols can otherwise look like initials or titles (e.g. "ms." vs "Ms.").
const SHORT_UNITS = new Set(['s', 'm', 'h', 'g', 't', 'd', 'l', 'L', 'A', 'V', 'W', 'J', 'N', 'K', 'C', 'F', 'H', 'T', 'S', 'B', 'ms', 'min', 'sec']);

/** True when the period at `i` terminates an abbreviation (e.g. "Fig."). */
function isAbbreviationAt(text, i, preceding) {
  let start = i - 1;
  while (start >= 0 && /[A-Za-z.]/.test(text[start])) start -= 1;
  const token = text.slice(start + 1, i);
  if (!token) return false;
  if (SHORT_UNITS.has(token)) {
    // A quantity can end in the previous inline run ($T=0.2$ s, $5$ N$\cdot$m).
    const before = preceding + text.slice(Math.max(0, start - 63), start + 1);
    if (/(?:\d|⟦M\d+⟧)\s*(?:[a-zA-Z]+\s*[·/]\s*)?$/.test(before)) return false;
  }
  if (token.length === 1) return true; // initials: "J. Smith"
  return ABBREVIATIONS.has(token.toLowerCase());
}

/** Find the end position (index after the punctuation) of a sentence at `i`. */
function sentenceEndAt(text, i, preceding) {
  const ch = text[i];
  if (!isPunct(ch)) return -1;
  if (ch === '.' && text[i + 1] === '.') return -1; // ellipsis: handle at last dot
  const chinese = CHINESE_END.test(ch);
  if (chinese && CHINESE_END.test(text[i + 1] || '')) return -1;
  let j = i + 1;
  // Allow closing quotes/brackets directly after the punctuation.
  while (j < text.length && CLOSERS.has(text[j])) j += 1;
  if (chinese && j < text.length && !/[，、；：,:;]/.test(text[j])) return j;
  if (j < text.length && !/\s/.test(text[j])) return -1;
  let k = j;
  while (k < text.length && /\s/.test(text[k])) k += 1;
  // The final sentence is closed explicitly when the run list ends.
  if (k >= text.length) return -1;
  if (ch === '.' && isAbbreviationAt(text, i, preceding)) return -1;
  const next = text[k];
  if (ch === '.' && !STARTERS.test(next) && !/[A-Z]/.test(next)) return -1;
  if ((ch === '!' || ch === '?') && !STARTERS.test(next) && !/[A-Z0-9]/.test(next)) return -1;
  return j;
}

/**
 * Split a plain text run into sentence pieces, marking which piece terminates a
 * sentence. Trailing whitespace stays attached to the piece; sentence text is
 * trimmed later.
 * @returns {{text:string, terminated:boolean}[]}
 */
export function splitTextRun(text, following = '', preceding = '') {
  const pieces = [];
  const context = text + following;
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const end = sentenceEndAt(context, i, preceding);
    if (end > 0 && end <= text.length) {
      pieces.push({ text: text.slice(start, end), terminated: true });
      start = end;
      i = end;
      continue;
    }
    i += 1;
  }
  if (start < text.length) pieces.push({ text: text.slice(start), terminated: false });
  return pieces;
}

function nextRunStart(run) {
  if (!run) return '';
  if (run.k === 'text' || run.k === 'raw') return run.v || '';
  if (run.k === 'br') return ' ';
  if (Array.isArray(run.children)) return nextRunStart(run.children[0]);
  return run.k === 'footnote' ? '' : '⟦';
}

function placeholder(run, counters) {
  switch (run.k) {
    case 'math':
      return `⟦M${counters.M++}⟧`;
    case 'ref':
      return `⟦R${counters.R++}⟧`;
    case 'cite':
      return `⟦C${counters.C++}⟧`;
    case 'img':
    case 'footnote':
    case 'br':
    default:
      if (run.k === 'br') return ' ';
      return `⟦I${counters.I++}⟧`;
  }
}

/** Flatten a run into sentence-text form (placeholders included). */
export function runToSentenceText(run, counters) {
  if (!run || typeof run !== 'object') return '';
  switch (run.k) {
    case 'text':
      return run.v || '';
    case 'math':
    case 'ref':
    case 'cite':
    case 'img':
    case 'footnote':
    case 'br':
      return placeholder(run, counters);
    case 'emph':
    case 'strong':
    case 'code':
    case 'sup':
    case 'sub':
    case 'link': {
      const children = Array.isArray(run.children) ? run.children : [];
      let out = '';
      for (const child of children) out += runToSentenceText(child, counters);
      return out;
    }
    case 'raw':
      return run.v || '';
    default:
      return '';
  }
}

/**
 * Rebuild `runs` so sentence boundaries fall on run boundaries, and compute the
 * sentence array. Returns a new runs array; callers must store it on the block.
 * @returns {{runs: object[], sentences: {i:number,text:string,r0:number,r1:number}[]}}
 */
export function attachSentences(inputRuns) {
  const runs = Array.isArray(inputRuns) ? inputRuns : [];
  const outRuns = [];
  const sentences = [];
  let counters = { M: 0, R: 0, C: 0, I: 0 };
  let current = { text: '', start: 0 };

  function closeSentence() {
    const pieces = current.text.split(/\s+/).filter(Boolean);
    const text = collapseWhitespace(current.text);
    if (pieces.length > 0 && outRuns.length > current.start) {
      sentences.push({
        i: sentences.length,
        text,
        r0: current.start,
        r1: outRuns.length - 1,
        ...(current.breakBefore ? { breakBefore: true } : {}),
      });
    }
    counters = { M: 0, R: 0, C: 0, I: 0 };
    current = { text: '', start: outRuns.length };
  }

  for (const [index, run] of runs.entries()) {
    if (!run || typeof run !== 'object') continue;
    if (run.k === 'br' && (run.paragraph || (!current.text.trim() && sentences.length))) {
      closeSentence();
      // The raw runs also serve reference previews. Keep the break there,
      // outside the clickable sentence and its translation placeholders.
      outRuns.push(run);
      current.start = outRuns.length;
      current.breakBefore = sentences.length > 0;
      continue;
    }
    if (run.k === 'text') {
      // Look across an inline boundary so a citation or formula can start a new sentence.
      let following = '';
      for (let cursor = index + 1; cursor < runs.length && !/\S/.test(following); cursor += 1) {
        const next = runs[cursor];
        if (next?.k === 'footnote') break;
        following += nextRunStart(next);
      }
      const pieces = splitTextRun(run.v || '', following, current.text.slice(-64));
      if (pieces.length === 0) {
        outRuns.push({ k: 'text', v: '' });
        continue;
      }
      for (const piece of pieces) {
        if (piece.text.length > 0) {
          outRuns.push({ k: 'text', v: piece.text });
          current.text += piece.text;
        }
        if (piece.terminated) closeSentence();
      }
      continue;
    }
    outRuns.push(run);
    current.text += runToSentenceText(run, counters);
  }
  closeSentence();
  return { runs: outRuns, sentences };
}

/** Plain text of runs (math represented by its TeX source). Used for titles. */
export function runsToPlainText(runs) {
  let out = '';
  for (const run of Array.isArray(runs) ? runs : []) {
    if (!run || typeof run !== 'object') continue;
    switch (run.k) {
      case 'text':
        out += run.v || '';
        break;
      case 'math':
        out += run.tex || '';
        break;
      case 'ref':
      case 'cite':
        out += run.text || '';
        break;
      case 'emph':
      case 'strong':
      case 'code':
      case 'sup':
      case 'sub':
      case 'link':
        out += runsToPlainText(run.children);
        break;
      case 'img':
        out += run.alt || '';
        break;
      case 'footnote':
        out += '';
        break;
      case 'br':
        out += ' ';
        break;
      case 'raw':
        out += run.v || '';
        break;
      default:
        break;
    }
  }
  return collapseWhitespace(out);
}

/** Recursively visit every Inline[] array in a block (for post-processing). */
export function walkBlockRuns(block, visit) {
  if (!block || typeof block !== 'object') return;
  if (Array.isArray(block.runs)) visit(block.runs);
  if (Array.isArray(block.captionRuns)) visit(block.captionRuns);
  if (Array.isArray(block.titleRuns)) visit(block.titleRuns);
  if (Array.isArray(block.steps)) {
    for (const step of block.steps) if (Array.isArray(step.runs)) visit(step.runs);
  }
  if (Array.isArray(block.items)) {
    for (const item of block.items) {
      if (Array.isArray(item.runs)) visit(item.runs);
      if (Array.isArray(item.blocks)) for (const child of item.blocks) walkBlockRuns(child, visit);
      if (Array.isArray(item.children)) visit(item.children);
    }
  }
  if (Array.isArray(block.blocks)) for (const child of block.blocks) walkBlockRuns(child, visit);
  if (Array.isArray(block.head)) for (const row of block.head) if (Array.isArray(row)) visit(row);
  if (Array.isArray(block.body)) for (const row of block.body) if (Array.isArray(row)) visit(row);
}

export function walkRunsDeep(runs, visit) {
  if (!Array.isArray(runs)) return;
  for (const run of runs) {
    visit(run);
    if (run && Array.isArray(run.children)) walkRunsDeep(run.children, visit);
  }
}
