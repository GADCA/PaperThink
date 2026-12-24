/**
 * Block-level environment parsers: math, lists, figures, tables, theorem-like
 * environments, proof, code listings, bibliography and generic text environments.
 *
 * Every parser is defensive: an unsupported or malformed environment becomes a
 * `{t:'raw'}` block (plus a warning) instead of an exception. The module never reads
 * files and never renders KaTeX directly (math HTML is filled by math.js).
 */
import {
  readCommandName,
  readArg,
  readOptionalArg,
  readStar,
  readBalanced,
  findEnvironmentEnd,
  findCommentStart,
  findLiteralEnd,
  splitTopLevel,
  splitOnCommand,
} from './util.js';
import { parseInline } from './inline.js';
import { attachSentences } from './sentences.js';

const LITERAL_ENVS = new Set(['verbatim', 'verbatim*', 'Verbatim', 'BVerbatim', 'LVerbatim', 'lstlisting', 'minted']);

export const BUILTIN_THEOREMS = {
  theorem: 'Theorem',
  lemma: 'Lemma',
  corollary: 'Corollary',
  proposition: 'Proposition',
  definition: 'Definition',
  remark: 'Remark',
  example: 'Example',
  claim: 'Claim',
  assumption: 'Assumption',
  conjecture: 'Conjecture',
  observation: 'Observation',
  property: 'Property',
  notation: 'Notation',
  exercise: 'Exercise',
  solution: 'Solution',
};

const MATH_ENV_BASES = new Set([
  'equation', 'align', 'gather', 'multline', 'eqnarray', 'displaymath', 'math',
  'fleqn', 'alignat', 'flalign', 'split',
]);

const NUMBERED_MATH_BASES = new Set([
  'equation', 'align', 'gather', 'multline', 'eqnarray', 'alignat', 'flalign',
]);

/** Preserve source offsets while ignoring delimiters inside TeX comments. */
export function maskMathSourceComments(source) {
  return source.split('\n').map((line) => {
    const comment = findCommentStart(line);
    return comment < 0 ? line : line.slice(0, comment) + ' '.repeat(line.length - comment);
  }).join('\n');
}

/** Find the end of a standalone equation beginning at the supplied offset. */
export function displayEquationEnd(text, start = 0) {
  const cmd = readCommandName(text, start);
  if (cmd.name === 'begin') {
    const arg = readArg(text, cmd.end);
    const env = arg.value.trim();
    if (!arg.found || !MATH_ENV_BASES.has(env.replace(/\*$/, ''))) return -1;
    const end = findEnvironmentEnd(text, arg.end, env);
    return end.unclosed ? -1 : end.endAfter;
  }
  const close = cmd.name === '[' ? '\\]' : text.startsWith('$$', start) ? '$$' : '';
  if (!close) return -1;
  const end = text.indexOf(close, start + 2);
  return end < 0 ? -1 : end + 2;
}

const TEXT_ENVS = new Set([
  'quote', 'quotation', 'center', 'flushleft', 'flushright', 'minipage',
  'samepage', 'changepage', 'adjustwidth',
]);

const BLOCK_ENVS = new Set([
  ...MATH_ENV_BASES,
  'itemize', 'enumerate', 'description', 'figure', 'figure*', 'table', 'table*',
  'tabular', 'tabularx', 'tabulary', 'tabular*', 'thebibliography', 'abstract',
  'keywords', 'IEEEkeywords', 'keyword', 'algorithm', 'algorithm*', 'algorithmic', 'algorithm2e', 'algorithmicx', 'algpseudocode',
  'longtable', 'wrapfigure', 'sidewaysfigure', 'sidewaystable', 'tikzpicture', 'forest', 'picture',
  ...Object.keys(BUILTIN_THEOREMS),
  'proof', ...TEXT_ENVS, ...LITERAL_ENVS,
]);

export function isLiteralEnv(name) {
  return LITERAL_ENVS.has(name);
}

export function isBlockLevelEnv(name, theoremDefs) {
  const base = String(name || '').replace(/\*$/, '');
  return BLOCK_ENVS.has(name) || BLOCK_ENVS.has(base) || !!(theoremDefs && theoremDefs[base]);
}

export function theoremDefFor(envName, theoremDefs) {
  const base = String(envName || '').replace(/\*$/, '');
  if (base === 'proof') return { proof: true, title: 'Proof' };
  if (theoremDefs && theoremDefs[base]) {
    return { ...theoremDefs[base], proof: false, title: theoremDefs[base].title || capitalise(base) };
  }
  if (Object.prototype.hasOwnProperty.call(BUILTIN_THEOREMS, base)) {
    return { proof: false, title: BUILTIN_THEOREMS[base], shared: null };
  }
  return null;
}

function capitalise(value) {
  const text = String(value || '');
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/**
 * Read environment arguments (`[htbp]`, `{c|c|}`, `{0.5\textwidth}`, `[Title]`, ...)
 * and return where the environment body starts.
 */
export function consumeEnvPreamble(envName, text, pos, theoremDefs) {
  const base = String(envName || '').replace(/\*$/, '');
  const args = {};
  let i = pos;
  const readOpt = () => {
    const opt = readOptionalArg(text, i);
    if (opt.found) i = opt.end;
    return opt;
  };
  const readReq = () => {
    const arg = readArg(text, i);
    if (arg.found) i = arg.end;
    return arg;
  };

  if (ALGORITHMIC_ENV_NAMES.has(base)) {
    args.numbering = Number(readOpt().value || 0);
  } else if (base === 'tabular' || base === 'tabularx' || base === 'tabulary' || base === 'tabular*' || base === 'array') {
    if (base === 'tabularx' || base === 'tabulary' || envName === 'tabular*') {
      // \begin{tabularx}{\textwidth}[pos]{spec}
      const width = readReq();
      if (width.found) args.width = width.value;
      readOpt();
    } else {
      readOpt(); // vertical position
    }
    const spec = readReq();
    if (spec.found) args.spec = spec.value;
  } else if (base === 'minipage') {
    readOpt();
    readOpt();
    readOpt();
    const width = readReq();
    if (width.found) args.width = width.value;
  } else if (base === 'minted') {
    const opt = readOpt();
    if (opt.found) args.opts = opt.value;
    const lang = readReq();
    if (lang.found) args.lang = lang.value.trim();
  } else if (base === 'lstlisting') {
    const opt = readOpt();
    if (opt.found) args.opts = opt.value;
  } else if (base === 'alignat') {
    const n = readReq();
    if (n.found) args.cols = n.value.trim();
  } else if (base === 'thebibliography') {
    const widest = readReq();
    if (widest.found) args.widest = widest.value;
  } else if (base === 'figure' || base === 'figure*' || base === 'table' || base === 'table*' || base === 'algorithm' || base === 'algorithm*' || base === 'wrapfigure' || base === 'longtable') {
    if (base === 'wrapfigure') {
      readOpt();
      readReq();
      readOpt();
      const width = readReq();
      if (width.found) args.width = width.value;
    } else {
      readOpt();
      if (base === 'longtable') {
        const spec = readReq();
        if (spec.found) args.spec = spec.value;
      }
    }
  } else if (base === 'proof') {
    const opt = readOptionalArg(text, i);
    if (opt.found) {
      args.title = opt.value.trim();
      i = opt.end;
    }
  } else {
    const theorem = theoremDefFor(base, theoremDefs);
    if (theorem && !theorem.proof) {
      const opt = readOptionalArg(text, i);
      if (opt.found) {
        args.title = opt.value.trim();
        i = opt.end;
      }
    } else if (theorem && theorem.proof) {
      const opt = readOptionalArg(text, i);
      if (opt.found) {
        args.title = opt.value.trim();
        i = opt.end;
      }
    }
  }
  return { contentStart: i, args };
}

// ---------------------------------------------------------------------------
// Top-level scanning helpers
// ---------------------------------------------------------------------------

/**
 * Collect every control sequence that appears at brace depth 0 and outside nested
 * environments. Returns [{name, start, end, env?}].
 */
export function topLevelCommands(content) {
  const commands = [];
  let i = 0;
  let depth = 0;
  const stack = [];
  const n = content.length;
  while (i < n) {
    if (depth === 0 && stack.length === 0 && content[i] === '\\') {
      const cmd = readCommandName(content, i);
      if (cmd.name === 'begin' || cmd.name === 'end') {
        const arg = readArg(content, cmd.end);
        if (arg.found) {
          const env = arg.value.trim();
          if (cmd.name === 'begin') stack.push(env);
          else {
            const idx = stack.lastIndexOf(env);
            if (idx >= 0) stack.length = idx;
          }
          commands.push({ name: cmd.name, start: i, end: arg.end, env });
          i = arg.end;
          continue;
        }
      }
      commands.push({ name: cmd.name, start: i, end: cmd.end });
      i = cmd.end;
      continue;
    }
    const ch = content[i];
    if (ch === '\\') {
      const cmd = readCommandName(content, i);
      if (cmd.name === 'begin' || cmd.name === 'end') {
        const arg = readArg(content, cmd.end);
        if (arg.found) {
          const env = arg.value.trim();
          if (cmd.name === 'begin') stack.push(env);
          else {
            const idx = stack.lastIndexOf(env);
            if (idx >= 0) stack.length = idx;
          }
          i = arg.end;
          continue;
        }
      }
      i = cmd.end;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    i += 1;
  }
  return commands;
}

function findTopLevelCommand(content, name) {
  return topLevelCommands(content).find((cmd) => cmd.name === name) || null;
}

/** Remove character ranges from a string (ranges are [start, end) pairs). */
function removeRanges(text, ranges) {
  if (ranges.length === 0) return text;
  const sorted = ranges.slice().sort((a, b) => a.start - b.start);
  let out = '';
  let last = 0;
  for (const range of sorted) {
    if (range.start < last) continue;
    out += text.slice(last, range.start);
    last = Math.max(last, range.end);
  }
  out += text.slice(last);
  return out;
}

/** Extract \caption[short]{text}; returns {text, ranges}. */
function extractCaption(content) {
  const cmd = findTopLevelCommand(content, 'caption');
  if (!cmd) return { text: null, ranges: [] };
  let pos = cmd.end;
  const opt = readOptionalArg(content, pos);
  if (opt.found) pos = opt.end;
  const arg = readArg(content, pos);
  if (!arg.found) return { text: null, ranges: [{ start: cmd.start, end: pos }] };
  return { text: arg.value, ranges: [{ start: cmd.start, end: arg.end }] };
}

/** Extract all top-level \label{...} commands. */
function extractLabels(content) {
  const labels = [];
  const ranges = [];
  for (const cmd of topLevelCommands(content)) {
    if (cmd.name !== 'label') continue;
    const arg = readArg(content, cmd.end);
    if (arg.found) {
      labels.push(arg.value.trim());
      ranges.push({ start: cmd.start, end: arg.end });
    }
  }
  return { labels, ranges };
}

/** Replace every \includegraphics command with a descriptor. */
function extractGraphics(content) {
  const images = [];
  const ranges = [];
  let search = 0;
  while (search < content.length) {
    const idx = content.indexOf('\\includegraphics', search);
    if (idx < 0) break;
    let pos = idx + '\\includegraphics'.length;
    const star = readStar(content, pos);
    pos = star.end;
    const opt = readOptionalArg(content, pos);
    if (opt.found) pos = opt.end;
    const arg = readArg(content, pos);
    if (!arg.found) {
      search = pos;
      continue;
    }
    images.push({ path: arg.value.trim(), opts: opt.found ? opt.value : '' });
    ranges.push({ start: idx, end: arg.end });
    search = arg.end;
  }
  return { images, ranges };
}

/** Neutralise alignment tabs in an align/gather line, keeping nested arrays intact. */
function stripTopLevelAmpersands(tex) {
  let out = '';
  let i = 0;
  let depth = 0;
  const stack = [];
  while (i < tex.length) {
    const ch = tex[i];
    if (ch === '\\') {
      const cmd = readCommandName(tex, i);
      if (cmd.name === 'begin' || cmd.name === 'end') {
        const arg = readArg(tex, cmd.end);
        if (arg.found) {
          const env = arg.value.trim();
          if (cmd.name === 'begin') stack.push(env);
          else {
            const idx2 = stack.lastIndexOf(env);
            if (idx2 >= 0) stack.length = idx2;
          }
          out += tex.slice(i, arg.end);
          i = arg.end;
          continue;
        }
      }
      out += tex.slice(i, cmd.end);
      i = cmd.end;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    if (ch === '&' && depth === 0 && stack.length === 0) {
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function cleanTagText(raw) {
  const text = String(raw || '').trim();
  const m = /^\\text\s*\{([^{}]*)\}$/.exec(text);
  return m ? m[1].trim() : text;
}

/**
 * Pull \label/\tag/\nonumber/\notag/\intertext out of a math line.
 * @returns {{tex:string, label:string|null, tag:string|null, numbered:boolean}}
 */
function extractMathDirectives(raw) {
  let tex = '';
  let last = 0;
  let label = null;
  let tag = null;
  let numbered = true;
  let search = 0;
  const source = String(raw ?? '');
  while (search < source.length) {
    const idx = source.indexOf('\\', search);
    if (idx < 0) break;
    const cmd = readCommandName(source, idx);
    let handledEnd = -1;
    if (cmd.name === 'label') {
      const arg = readArg(source, cmd.end);
      if (arg.found) {
        if (label === null) label = arg.value.trim();
        handledEnd = arg.end;
      }
    } else if (cmd.name === 'tag') {
      const star = readStar(source, cmd.end);
      const arg = readArg(source, star.end);
      if (arg.found) {
        if (tag === null) tag = cleanTagText(arg.value);
        handledEnd = arg.end;
      }
    } else if (cmd.name === 'intertext' || cmd.name === 'shortintertext') {
      const arg = readArg(source, cmd.end);
      if (arg.found) handledEnd = arg.end;
    } else if (cmd.name === 'nonumber' || cmd.name === 'notag') {
      numbered = false;
      handledEnd = cmd.end;
    } else if (cmd.name === 'allowdisplaybreaks') {
      const arg = readOptionalArg(source, cmd.end);
      handledEnd = arg.found ? arg.end : cmd.end;
    } else if (cmd.name === 'displaybreak') {
      const arg = readOptionalArg(source, cmd.end);
      handledEnd = arg.found ? arg.end : cmd.end;
    }
    if (handledEnd >= 0) {
      tex += source.slice(last, idx);
      last = handledEnd;
      search = handledEnd;
    } else {
      search = cmd.end;
    }
  }
  tex += source.slice(last);
  return { tex, label, tag, numbered };
}

/** Split a math environment body into per-line TeX items. */
function splitMathLines(content) {
  const separator = (text, i) => (text[i] === '\\' && text[i + 1] === '\\' ? 2 : 0);
  return splitTopLevel(content, separator);
}

const SPACING_AFTER_LINEBREAK = /^\s*\[[0-9.]+\s*(?:pt|em|ex|cm|mm|in|sp|pc|bp)\]/;

/** Build one `{t:'eq'}` block from a math environment body. */
function buildEqBlock({ env, content, loc, single, numberedEnv, ctx }) {
  const id = ctx.nextId('eq');
  const lines = splitMathLines(content);
  const items = [];
  let equationCount = 0;
  for (let rawLine of lines) {
    rawLine = rawLine.replace(SPACING_AFTER_LINEBREAK, '');
    const directives = extractMathDirectives(rawLine);
    let tex = directives.tex;
    if (env.replace(/\*$/, '') === 'align' || env.replace(/\*$/, '') === 'alignat' || env.replace(/\*$/, '') === 'flalign' || env.startsWith('eqnarray')) {
      tex = stripTopLevelAmpersands(tex);
    }
    tex = tex.trim();
    if (!tex) continue;
    let number = null;
    let numberText = null;
    if (directives.tag !== null) {
      numberText = directives.tag;
      if (numberedEnv) number = ctx.numbering.nextEquation();
    } else if (numberedEnv && directives.numbered) {
      number = ctx.numbering.nextEquation();
      numberText = ctx.numbering.displayNumber(number);
    }
    if (numberText !== null) equationCount += 1;
    const label = directives.label;
    if (label) {
      ctx.registerLabel(label, 'equation', numberText ?? '', id);
    }
    items.push({
      html: '',
      tex,
      number,
      numberText,
      label,
      tag: directives.tag,
    });
  }
  if (items.length === 0) {
    return {
      t: 'eq',
      id,
      sectionId: ctx.sectionId(),
      file: loc.file,
      line: loc.line,
      env,
      items: [{ html: '', tex: '\\text{}', number: null, numberText: null, label: null, tag: null }],
      single: true,
    };
  }
  ctx.addEquations(equationCount);
  return {
    t: 'eq',
    id,
    sectionId: ctx.sectionId(),
    file: loc.file,
    line: loc.line,
    env,
    items,
    single,
  };
}

/** Public helper used by the main scanner for `\[...\]` and `$$...$$`. */
export function parseDisplayMathBlock({ content, env, loc, ctx, numbered = false }) {
  return buildEqBlock({
    env,
    content,
    loc,
    single: true,
    numberedEnv: numbered,
    ctx,
  });
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

function parseList(spec, ctx) {
  const { env, content, baseOffset, loc } = spec;
  const base = env.replace(/\*$/, '');
  const ordered = base === 'enumerate';
  const pieces = splitOnCommand(content, 'item');
  const items = [];
  let index = 0;
  for (const piece of pieces) {
    // The first piece is the text before the first \item (usually whitespace).
    if (index === 0) {
      index += 1;
      continue;
    }
    index += 1;
    let text = piece.text;
    let relativeOffset = piece.start;
    let label = null;
    const opt = readOptionalArg(text, 0);
    if (opt.found) {
      label = opt.value.trim();
      relativeOffset += opt.end;
      text = text.slice(opt.end);
    }
    const commands = topLevelCommands(text);
    const blockBegin = commands.find((cmd) => cmd.name === 'begin' && isBlockLevelEnv(cmd.env, ctx.theoremDefs));
    let runs;
    let sentences;
    let blocks;
    if (blockBegin) {
      const prefix = text.slice(0, blockBegin.start);
      runs = parseInline(prefix, ctx.inlineCtx);
      const parsed = attachSentences(runs);
      runs = parsed.runs;
      sentences = parsed.sentences;
      blocks = ctx.parseRegion(baseOffset + piece.start + blockBegin.start, baseOffset + piece.start + text.length, {});
    } else {
      runs = parseInline(text, ctx.inlineCtx);
      const parsed = attachSentences(runs);
      runs = parsed.runs;
      sentences = parsed.sentences;
    }
    if (label) {
      const labelRuns = parseInline(label, ctx.inlineCtx);
      const combined = [{ k: 'strong', children: labelRuns }, { k: 'text', v: ': ' }, ...runs];
      const parsed = attachSentences(combined);
      runs = parsed.runs;
      sentences = parsed.sentences;
    }
    const item = { runs, sentences };
    if (blocks && blocks.length > 0) item.blocks = blocks;
    items.push(item);
  }
  return {
    t: 'list',
    id: ctx.nextId('list'),
    sectionId: ctx.sectionId(),
    file: loc.file,
    line: loc.line,
    ordered,
    items,
  };
}

// ---------------------------------------------------------------------------
// Figure / table
// ---------------------------------------------------------------------------

function applyImagePath(ctx, pathValue, opts) {
  if (typeof ctx.resolveImage === 'function') return ctx.resolveImage(pathValue, opts);
  return { src: pathValue, alt: pathValue, width: null };
}

function imagesToNodes(list) {
  return list.map((img) => {
    const node = {
      src: img.src,
      alt: img.alt,
      width: img.width === undefined ? null : img.width,
    };
    // PDF images keep their project-relative source so the host figure pipeline
    // can substitute a rendered PNG sibling/cache image later.
    if (img.pdfRel) node.pdfRel = img.pdfRel;
    return node;
  });
}

function parseFigure(spec, ctx) {
  const { env, content, loc } = spec;
  const caption = extractCaption(content);
  const labels = extractLabels(content);
  const graphics = extractGraphics(content);
  const cleanContent = removeRanges(content, [...caption.ranges, ...labels.ranges, ...graphics.ranges]);
  const drawn = /\\(?:begin\s*\{(?:tikzpicture|forest|picture|pspicture|circuitikz|axis)\}|tikz\b|input\b)/.test(cleanContent);
  const captionRuns = caption.text !== null ? parseInline(caption.text, ctx.inlineCtx) : [];
  const captionParsed = attachSentences(captionRuns);
  let number = null;
  let numberText = null;
  const label = labels.labels.length > 0 ? labels.labels[0] : null;
  const id = ctx.nextId('fig');
  if (caption.text !== null) {
    number = ctx.numbering.nextFigure();
    numberText = ctx.numbering.displayNumber(number);
  }
  if (label) ctx.registerLabel(label, 'figure', numberText ?? '', id);
  const resolvedImages = graphics.images
    .map((img) => applyImagePath(ctx, img.path, img.opts))
    .filter((img) => img && img.found !== false);
  const images = imagesToNodes(resolvedImages);
  return {
    t: 'figure',
    ...(drawn ? {drawn:true} : {}),
    id,
    sectionId: ctx.sectionId(),
    file: loc.file,
    line: loc.line,
    number,
    numberText,
    captionRuns: captionParsed.runs,
    captionSentences: captionParsed.sentences,
    label,
    images,
  };
}

// ---------------------------------------------------------------------------
// Algorithms (algorithm + algpseudocode / algorithm2e)
// ---------------------------------------------------------------------------

const ALGORITHMIC_ENV_NAMES = new Set([
  'algorithmic', 'algorithmicx', 'algpseudocode', 'algorithmic2e', 'algorithm2e',
]);

const BRACE_BODY_ALGORITHM_ENVS = new Set(['algorithm2e', 'algorithmic2e']);

/**
 * Pseudocode command table. `keyword` is displayed bold by the client, `args` is the
 * number of leading braced arguments consumed, and the flags describe line nesting:
 *   open   -> step at the current indent, then depth+1 for the following lines
 *   close  -> depth-1, then the step
 *   else   -> dedented step without changing depth
 *   unbraced -> start a step whose text continues to the next pseudocode command
 */
const PSEUDOCODE_SPECS = {
  State: { keyword: null, unbraced: true },
  Statex: { keyword: null, unbraced: true, unnumbered: true },
  Require: { keyword: 'Input', unbraced: true },
  Ensure: { keyword: 'Output', unbraced: true },
  Return: { keyword: 'return', unbraced: true },
  KwIn: { keyword: 'Input', unbraced: true },
  KwOut: { keyword: 'Output', unbraced: true },
  KwData: { keyword: 'Input', unbraced: true },
  KwResult: { keyword: 'Output', unbraced: true },
  KwRet: { keyword: 'return', unbraced: true },
  Comment: { keyword: null, inlineComment: true },
  tcp: { keyword: null, inlineComment: true },
  tcc: { keyword: null, inlineComment: true },
  If: { keyword: 'if', args: 1, open: true },
  uIf: { keyword: 'if', args: 1, open: true },
  lIf: { keyword: 'if', args: 1, open: true },
  eIf: { keyword: 'if', args: 1, open: true },
  ElsIf: { keyword: 'else if', args: 1, else: true },
  Else: { keyword: 'else', else: true },
  EndIf: { keyword: 'end if', close: true },
  For: { keyword: 'for', args: 1, open: true },
  ForAll: { keyword: 'for all', args: 1, open: true },
  EndFor: { keyword: 'end for', close: true },
  While: { keyword: 'while', args: 1, open: true },
  EndWhile: { keyword: 'end while', close: true },
  Repeat: { keyword: 'repeat', open: true },
  Until: { keyword: 'until', args: 1, close: true },
  EndRepeat: { keyword: 'end repeat', close: true },
  Loop: { keyword: 'loop', open: true },
  EndLoop: { keyword: 'end loop', close: true },
  Function: { keyword: 'function', args: 2, open: true },
  EndFunction: { keyword: 'end function', close: true },
  Procedure: { keyword: 'procedure', args: 2, open: true },
  EndProcedure: { keyword: 'end procedure', close: true },
};

// algorithmic uses uppercase commands. Only alias known structural commands:
// TeX macros in maths and prose must retain their case.
const CLASSIC_COMMANDS = new Map([
  'State','Require','Ensure','Return','Comment','If','ElsIf','Else','EndIf',
  'For','ForAll','EndFor','While','EndWhile','Repeat','Until','Loop','EndLoop',
].map(name => [name.toUpperCase(), PSEUDOCODE_SPECS[name]]));

function algorithmStep(indent, keyword, argText, ctx) {
  const runs = parseInline(String(argText || '').trim(), ctx.inlineCtx);
  const parsed = attachSentences(runs);
  return {
    indent: Math.max(0, indent),
    keyword: keyword || null,
    runs: parsed.runs,
    sentences: parsed.sentences,
  };
}

/** Locate the first nested algorithmic-style environment inside an algorithm body. */
function extractAlgorithmicRange(content) {
  let i = 0;
  while (i < content.length) {
    const idx = content.indexOf('\\begin', i);
    if (idx < 0) return null;
    const cmd = readCommandName(content, idx);
    if (cmd.name !== 'begin') {
      i = cmd.end;
      continue;
    }
    const arg = readArg(content, cmd.end);
    if (!arg.found) {
      i = cmd.end;
      continue;
    }
    const name = arg.value.trim();
    if (!ALGORITHMIC_ENV_NAMES.has(name)) {
      i = arg.end;
      continue;
    }
    let pos = arg.end;
    const opt = readOptionalArg(content, pos);
    if (opt.found) pos = opt.end;
    const end = findEnvironmentEnd(content, pos, name);
    const numbering = /^\d+$/.test(opt.value.trim()) ? Number(opt.value) : 0;
    return { name, numbering, content: content.slice(pos, end.contentEnd) };
  }
  return null;
}

/**
 * Split a pseudocode body into flat steps with indentation and keyword metadata.
 * Supports the algpseudocode command set (`\State`, `\If...\EndIf`, ...) and the
 * brace-bodied algorithm2e style as a best-effort mode.
 */
function parseAlgorithmSteps(content, envName, ctx, baseDepth = 0) {
  const braceBody = BRACE_BODY_ALGORITHM_ENVS.has(envName);
  if (baseDepth > 48) return [algorithmStep(baseDepth, null, content, ctx)];
  // An algorithm2e line terminator is also a math spacing command.
  let math = '';
  const variants = {ForEach:'ForAll', ForPar:'For', ElseIf:'ElsIf', uElseIf:'ElsIf',
    lElseIf:'ElsIf', uElse:'Else', lElse:'Else', lFor:'For', lForEach:'ForAll', lWhile:'While',
    KwInput:'KwIn', KwOutput:'KwOut', Return:'Return'};
  const steps = [];
  let depth = baseDepth;
  const tokens = [];
  let pendingKeyword = null;
  let pendingIndent = depth;
  let skipNumber = false;

  function appendText(value) {
    if (!value) return;
    const last = tokens[tokens.length - 1];
    if (last && last.type === 'text') last.text += value;
    else tokens.push({ type: 'text', text: value });
  }

  function appendComment(value) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (text) tokens.push({ type: 'comment', text });
  }

  function flush() {
    const hasContent = tokens.some((token) => (
      token.type === 'comment' || (token.type === 'text' && token.text.trim())
    ));
    if (hasContent || pendingKeyword !== null) {
      const runs = [];
      for (const token of tokens) {
        if (token.type === 'text') {
          if (!token.text.trim()) continue;
          for (const run of parseInline(token.text.trim(), ctx.inlineCtx)) runs.push(run);
        } else if (token.text) {
          // End-of-line comment as its own (muted) run.
          runs.push({ k: 'raw', v: ` // ${token.text}` });
        }
      }
      const attached = attachSentences(runs);
      const step = {
        indent: Math.max(0, pendingIndent),
        keyword: pendingKeyword || null,
        ...(skipNumber ? {unnumbered:true} : {}),
        runs: attached.runs,
        sentences: attached.sentences,
      };
      if (step.runs.length > 0 || step.keyword !== null) steps.push(step);
    }
    tokens.length = 0;
    pendingKeyword = null;
    pendingIndent = depth;
    skipNumber = false;
  }

  function nextNonSpace(pos) {
    let p = pos;
    while (p < content.length && /\s/.test(content[p])) p += 1;
    return p;
  }

  function consumeBodyBrace(pos, bodyDepth) {
    const p = nextNonSpace(pos);
    if (content[p] !== '{') return { end: pos, steps: [] };
    const body = readBalanced(content, p);
    return {
      end: body.end,
      steps: parseAlgorithmSteps(body.value, envName, ctx, bodyDepth),
    };
  }

  let i = 0;
  while (i < content.length) {
    const idx = content.indexOf('\\', i);
    if (idx < 0) {
      appendText(content.slice(i));
      break;
    }
    const chunk = content.slice(i, idx);
    appendText(chunk);
    const cmd = readCommandName(content, idx);
    if (braceBody) {
      for (const c of chunk) if (c === '$') math = math ? '' : '$';
      if (cmd.name === '(' || cmd.name === '[') math = cmd.name;
      if (cmd.name === ')' || cmd.name === ']') math = '';
      if (cmd.name === ';' && !math) { flush(); i=cmd.end; continue; }
    }
    if (cmd.name === 'Call' && !braceBody) {
      const fn=readArg(content,cmd.end), params=readArg(content,fn.end);
      if(fn.found && params.found){
        appendText(fn.value+'('+params.value+')'); i=params.end; continue;
      }
    }
    const alias = braceBody && Object.hasOwn(variants,cmd.name) ? variants[cmd.name] : cmd.name;
    const spec = PSEUDOCODE_SPECS[alias] ??
      (envName === 'algorithmic' ? CLASSIC_COMMANDS.get(cmd.name) : undefined);
    if (!spec) {
      // Not a pseudocode command: keep it for the inline parser (formatting, math, ...).
      appendText(content.slice(idx, cmd.end));
      i = cmd.end;
      continue;
    }
    let pos = cmd.end;
    if (braceBody && spec.inlineComment && content[pos] === '*') {
      const placement=readOptionalArg(content,++pos);
      if(placement.found) pos=placement.end;
    }
    if (spec.inlineComment) {
      const arg = readArg(content, pos);
      if (arg.found) {
        appendComment(arg.value);
        i = arg.end;
        continue;
      }
      flush();
      steps.push({ indent: depth, keyword: 'comment', runs: [], sentences: [] });
      i = pos;
      continue;
    }

    flush();
    const args = [];
    for (let k = 0; k < (spec.args || 0); k += 1) {
      const req = readArg(content, pos);
      if (!req.found) break;
      args.push(req.value);
      pos = req.end;
    }
    const argText = args.length === 2 ? args[0]+'('+args[1]+')' : args.join(' ').trim();

    if (braceBody && alias.startsWith('Kw') && spec.unbraced) {
      const value = readArg(content, pos);
      if (value.found) {
        steps.push(algorithmStep(depth, spec.keyword, value.value, ctx));
        i = value.end;
        continue;
      }
    }
    if (braceBody && alias === 'Repeat') {
      const condition = readArg(content, pos);
      if (condition.found) {
        const body = consumeBodyBrace(condition.end, depth + 1);
        steps.push(algorithmStep(depth, 'repeat', '', ctx), ...body.steps,
          algorithmStep(depth, 'until', condition.value, ctx));
        i = body.end;
        continue;
      }
    }
    if (spec.open) {
      steps.push(algorithmStep(depth, spec.keyword, argText, ctx));
      if (braceBody) {
        const body = consumeBodyBrace(pos, depth + 1);
        if (body.steps.length > 0) steps.push(...body.steps);
        pos = body.end;
        if (cmd.name === 'eIf') {
          const otherwise = consumeBodyBrace(pos, depth + 1);
          if (otherwise.end !== pos) {
            steps.push(algorithmStep(depth,'else','',ctx), ...otherwise.steps);
            pos = otherwise.end;
          }
        }
      } else {
        depth += 1;
      }
    } else if (spec.close) {
      depth = Math.max(baseDepth, depth - 1);
      steps.push(algorithmStep(depth, spec.keyword, argText, ctx));
    } else if (spec.else) {
      steps.push(algorithmStep(braceBody ? depth : Math.max(baseDepth, depth - 1), spec.keyword, argText, ctx));
      if (braceBody) {
        const body = consumeBodyBrace(pos, depth + 1);
        if (body.steps.length > 0) steps.push(...body.steps);
        pos = body.end;
      }
    } else if (spec.empty) {
      steps.push({ indent: depth, keyword: null, runs: [], sentences: [] });
    } else if (spec.unbraced) {
      pendingKeyword = spec.keyword;
      skipNumber = !!spec.unnumbered;
      pendingIndent = depth;
    } else {
      steps.push(algorithmStep(depth, spec.keyword, argText, ctx));
    }
    i = pos;
  }
  flush();
  return steps;
}

function parseAlgorithm(spec, ctx) {
  const { env, content, loc } = spec;
  const base = env.replace(/\*$/, '');
  const starred = env.endsWith('*');
  const caption = extractCaption(content);
  const labels = extractLabels(content);
  const nested = extractAlgorithmicRange(content);
  const bodyContent = nested
    ? nested.content
    : removeRanges(content, [...caption.ranges, ...labels.ranges]);
  const standalone = ['algorithmic','algorithmicx','algpseudocode'].includes(base);
  const style = nested?.name || (base === 'algorithm' && /\\(?:;|(?:Kw\w+|eIf|uIf|ForEach|tcp|tcc|If|While|For|Repeat)\b)/.test(bodyContent) ? 'algorithm2e' : base);
  const steps = parseAlgorithmSteps(bodyContent, style, ctx, 0);
  const numbering = nested?.numbering ?? spec.args?.numbering;
  if (['algorithmic','algpseudocode','algorithmicx'].includes(style) && numbering > 0) {
    let line = 0;
    for (const step of steps) {
      if (step.unnumbered || step.keyword === 'Input' || step.keyword === 'Output' || (!step.keyword && !step.runs.length)) continue;
      if (++line % numbering === 0) step.lineNumber = line;
    }
  }
  const captionRuns = caption.text !== null ? parseInline(caption.text, ctx.inlineCtx) : [];
  const captionParsed = attachSentences(captionRuns);
  const id = ctx.nextId('alg');
  let numberText = null;
  if (!starred && !standalone) numberText = String(ctx.numbering.nextAlgorithm());
  const label = labels.labels.length > 0 ? labels.labels[0] : null;
  if (label) ctx.registerLabel(label, 'algorithm', numberText ?? '', id);
  return {
    t: 'algorithm',
    ...(/\\(?:SetKw\w*|SetAlgo\w*|SetNl\w*|DontPrintSemicolon|algdef|algnewcommand|Switch|Case|uCase)\b/.test(bodyContent)
      ? { unsupportedAlgorithm: true } : {}),
    id,
    sectionId: ctx.sectionId(),
    file: loc.file,
    line: loc.line,
    numberText,
    captionRuns: captionParsed.runs,
    captionSentences: captionParsed.sentences,
    label,
    standalone,
    classicAlgorithmic: style === 'algorithmic' && /\\(?:STATE|IF|FOR|WHILE|REQUIRE|ENSURE)\b/.test(bodyContent),
    steps,
  };
}

function parseAlignSpec(specValue) {
  const align = [];
  let hasRules = /\|/.test(specValue || '');
  const cleaned = String(specValue || '').replace(/\*?\{[^{}]*\}/g, '');
  for (const ch of cleaned) {
    if (ch === 'l' || ch === 'L') align.push('l');
    else if (ch === 'c' || ch === 'C') align.push('c');
    else if (ch === 'r' || ch === 'R') align.push('r');
    else if (ch === '|') hasRules = true;
    else if (/[pmbXST]/.test(ch)) align.push('l');
  }
  return { align, hasRules };
}

function stripTableRules(text) {
  let value = String(text || '');
  let rules = 0;
  let guard = 0;
  for (;;) {
    guard += 1;
    if (guard > 1000) break;
    const m = /^\s*\\(?:hline|toprule|midrule|bottomrule|addlinespace|specialrule|morecmidrules)/.exec(value);
    if (!m) break;
    value = value.slice(m[0].length);
    rules += 1;
    // Argument(s) of the rule command.
    for (let k = 0; k < 2; k += 1) {
      const opt = readOptionalArg(value, 0);
      if (opt.found) {
        value = value.slice(opt.end);
        continue;
      }
      const arg = readArg(value, 0);
      if (arg.found) {
        value = value.slice(arg.end);
        continue;
      }
      break;
    }
  }
  const trailing = /\\(?:hline|toprule|midrule|bottomrule|addlinespace|specialrule|morecmidrules)(?:\s*\[[^\]]*\])?(?:\s*\{[^{}]*\})?\s*$/;
  while (trailing.test(value)) {
    value = value.replace(trailing, '');
    rules += 1;
  }
  return { text: value, rules };
}

function cleanupCellTex(text) {
  let value = String(text || '');
  value = value.replace(/\\multicolumn\s*\{[^{}]*\}\s*\{[^{}]*\}/g, '');
  value = value.replace(/\\multirow\s*\{[^{}]*\}\s*\{[^{}]*\}/g, '');
  value = value.replace(/\\(?:cline|cmidrule)\s*(?:\([^)]*\))?\s*\{[^{}]*\}/g, '');
  return value;
}

function parseTabular(content, specValue, ctx) {
  const separator = (text, i) => (text[i] === '\\' && text[i + 1] === '\\' ? 2 : 0);
  const rawRows = splitTopLevel(content, separator);
  const rows = [];
  const boundaryRules = [];
  for (const rawRow of rawRows) {
    const stripped = stripTableRules(rawRow);
    const cleaned = cleanupCellTex(stripped.text);
    const cells = splitTopLevel(cleaned, (text, i) => (text[i] === '&' ? 1 : 0));
    const trimmedCells = cells.map((cell) => cell.trim());
    const nonEmpty = trimmedCells.some((cell) => cell.length > 0);
    if (!nonEmpty) {
      continue;
    }
    boundaryRules.push(stripped.rules);
    rows.push(trimmedCells);
  }
  const { align, hasRules: specRules } = parseAlignSpec(specValue);
  let hasRules = specRules;
  let rules = 0;
  for (const count of boundaryRules) rules += count;
  hasRules = hasRules || rules > 0;
  const maxCells = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const finalAlign = [];
  for (let i = 0; i < Math.max(maxCells, align.length); i += 1) finalAlign.push(align[i] || 'l');
  let head = null;
  let bodyRows = rows;
  if (rows.length > 1 && boundaryRules.length > 1 && boundaryRules[1] > 0) {
    head = [rows[0].map((cell) => parseInline(cell, ctx.inlineCtx))];
    bodyRows = rows.slice(1);
  }
  const body = bodyRows.map((row) => row.map((cell) => parseInline(cell, ctx.inlineCtx)));
  return { head, body, align: finalAlign, hasRules };
}

function findTabularEnv(content) {
  let i = 0;
  while (i < content.length) {
    const idx = content.indexOf('\\begin', i);
    if (idx < 0) return null;
    const cmd = readCommandName(content, idx);
    if (cmd.name !== 'begin') {
      i = cmd.end;
      continue;
    }
    const arg = readArg(content, cmd.end);
    if (!arg.found) {
      i = cmd.end;
      continue;
    }
    const envName = arg.value.trim();
    if (!/^(tabular\*?|tabularx|tabulary|array)$/.test(envName)) {
      i = arg.end;
      continue;
    }
    const pre = consumeEnvPreamble(envName, content, arg.end, {});
    const end = findEnvironmentEnd(content, pre.contentStart, envName);
    return {
      envName,
      spec: pre.args.spec || '',
      content: content.slice(pre.contentStart, end.contentEnd),
      range: { start: idx, end: end.endAfter },
    };
  }
  return null;
}

function parseTable(spec, ctx) {
  const { env, content, loc } = spec;
  const caption = extractCaption(content);
  const labels = extractLabels(content);
  const tabular = env === 'longtable'
    ? {spec:spec.args.spec, content:removeRanges(content,[...caption.ranges,...labels.ranges])
        .replace(/\\endfirsthead[\s\S]*?\\endhead/g,'')
        .replace(/\\end(?:firsthead|head|foot|lastfoot)\b/g,'')}
    : findTabularEnv(content);
  let parsed = { head: null, body: [], align: [], hasRules: false };
  if (tabular) {
    try {
      parsed = parseTabular(tabular.content, tabular.spec, ctx);
    } catch {
      parsed = { head: null, body: [], align: [], hasRules: false };
    }
  }
  const captionRuns = caption.text !== null ? parseInline(caption.text, ctx.inlineCtx) : [];
  const captionParsed = attachSentences(captionRuns);
  const id = ctx.nextId('tab');
  let number = null;
  let numberText = null;
  if (caption.text !== null) {
    number = ctx.numbering.nextTable();
    numberText = ctx.numbering.displayNumber(number);
  }
  const label = labels.labels.length > 0 ? labels.labels[0] : null;
  if (label) ctx.registerLabel(label, 'table', numberText ?? '', id);
  return {
    t: 'table',
    id,
    sectionId: ctx.sectionId(),
    file: loc.file,
    line: loc.line,
    number,
    numberText,
    captionRuns: captionParsed.runs,
    captionSentences: captionParsed.sentences,
    label,
    ...(/\\(?:multicolumn|multirow|diagbox|makecell|endfoot|endlastfoot)\b/.test(content)
      ? { needsCompiledView: true } : {}),
    head: parsed.head,
    body: parsed.body,
    align: parsed.align,
    hasRules: parsed.hasRules,
  };
}

// ---------------------------------------------------------------------------
// Theorem-like environments / proof
// ---------------------------------------------------------------------------

function parseTheorem(spec, ctx) {
  const { env, content, args, loc } = spec;
  const base = env.replace(/\*$/, '');
  const def = theoremDefFor(base, ctx.theoremDefs);
  if (!def) return null;
  const labels = extractLabels(content);
  const absStart = spec.baseOffset;
  const numbered = !def.proof && !def.starred && !env.endsWith('*');
  const numberText = numbered ? ctx.numbering.nextTheorem(base) : null;
  const blocks = ctx.parseRegion(absStart, absStart + content.length, {});
  const id = ctx.nextId(def.proof ? 'pf' : 'thm');
  if (def.proof) {
    const title = args.title ? args.title : def.title;
    return {
      t: 'theorem',
      id,
      sectionId: ctx.sectionId(),
      file: loc.file,
      line: loc.line,
      env: 'proof',
      number: null,
      numberText: null,
      title: title || null,
      headingName: title || null,
      headingPunctuation: '.',
      blocks,
      qed: true,
    };
  }
  if (numbered) for (const label of labels.labels) ctx.registerLabel(label, 'theorem', numberText, id);
  let title = def.title || capitalise(base);
  if (args.title) title = `${title} (${args.title})`;
  return {
    t: 'theorem',
    id,
    sectionId: ctx.sectionId(),
    file: loc.file,
    line: loc.line,
    env: base,
    number: numberText,
    numberText,
    title,
    headingName: def.title,
    headingNote: args.title || '',
    headingPunctuation: ctx.theoremHeadingPunctuation,
    blocks,
    qed: false,
  };
}

// ---------------------------------------------------------------------------
// Code / bibliography / abstract / generic text environments
// ---------------------------------------------------------------------------

function parseCodeBlock(spec, ctx) {
  const { env, content, args, loc } = spec;
  const base = env.replace(/\*$/, '');
  let lang = null;
  if (base === 'minted') lang = args.lang || null;
  else if (base === 'lstlisting') {
    const m = /language\s*=\s*([A-Za-z0-9_+-]+)/.exec(args && args.opts ? args.opts : '');
    lang = m ? m[1] : 'latex';
  }
  const text = String(content || '').replace(/^\r?\n/, '').replace(/\r?\n$/, '');
  return {
    t: 'code',
    id: ctx.nextId('code'),
    sectionId: ctx.sectionId(),
    file: loc.file,
    line: loc.line,
    lang,
    text,
  };
}

function parseBibliography(spec, ctx) {
  const { content, loc } = spec;
  const pieces = splitOnCommand(content, 'bibitem');
  const items = [];
  let index = 0;
  for (const piece of pieces) {
    if (index === 0) {
      index += 1;
      continue;
    }
    index += 1;
    let text = piece.text;
    const opt = readOptionalArg(text, 0);
    let label = null;
    if (opt.found) {
      label = opt.value.trim();
      text = text.slice(opt.end);
    }
    const keyArg = readArg(text, 0);
    if (!keyArg.found) continue;
    const key = keyArg.value.trim();
    const rest = text.slice(keyArg.end).replace(/\\newblock\b/g, ' ');
    const runs = parseInline(rest, ctx.inlineCtx);
    const number = label || String(items.length + 1);
    items.push({ key, number, runs });
  }
  ctx.setBib(items);
  return {
    t: 'bibliography',
    id: ctx.nextId('bib'),
    sectionId: ctx.sectionId(),
    line: loc.line,
    items,
  };
}

function parseTextEnv(spec, ctx) {
  const { env, content, baseOffset } = spec;
  const base = env.replace(/\*$/, '');
  const options = {};
  if (base === 'center') {
    options.alignCenter = true;
    options.noIndent = true;
  } else if (base === 'quote') {
    options.noIndent = true;
  } else if (base === 'flushleft' || base === 'flushright') {
    options.noIndent = true;
  }
  return ctx.parseRegion(baseOffset, baseOffset + content.length, options);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Parse one environment into blocks.
 * @param {{env:string, content:string, args:object, baseOffset:number,
 *          loc:{file:string,line:number}, unclosed:boolean}} spec
 * @param {object} ctx
 * @returns {{blocks:object[], abstract?:object, bib?:object}}
 */
export const abstractEnvironments = new Set(['abstract', 'cnabstract', 'cabstract', 'zhabstract', 'enabstract', 'eabstract', 'chineseabstract', 'englishabstract']);
export const keywordEnvironments = new Set(['keyword', 'keywords', 'ieeekeywords', 'cnkeywords', 'ckeywords', 'zhkeywords', 'enkeywords', 'ekeywords']);

export function parseEnvironment(spec, ctx) {
  const env = String(spec.env || '');
  const base = env.replace(/\*$/, '');
  const result = { blocks: [] };

  if (MATH_ENV_BASES.has(base)) {
    const starred = env.endsWith('*');
    const numberedEnv = NUMBERED_MATH_BASES.has(base) && !starred;
    const single = base === 'equation' || base === 'displaymath' || base === 'math';
    result.blocks.push(buildEqBlock({
      env,
      content: spec.content,
      loc: spec.loc,
      single,
      numberedEnv,
      ctx,
    }));
    return result;
  }

  if (base === 'itemize' || base === 'enumerate' || base === 'description') {
    result.blocks.push(parseList(spec, ctx));
    return result;
  }

  if (['figure','wrapfigure','sidewaysfigure'].includes(base)) {
    result.blocks.push(parseFigure(spec, ctx));
    return result;
  }

  if (['table','sidewaystable','longtable'].includes(base)) {
    result.blocks.push(parseTable(spec, ctx));
    return result;
  }

  if (base === 'algorithm' || ALGORITHMIC_ENV_NAMES.has(base)) {
    result.blocks.push(parseAlgorithm(spec, ctx));
    return result;
  }

  if (base === 'tabular' || base === 'tabularx' || base === 'tabulary' || base === 'tabular*' || base === 'array') {
    const parsed = parseTabular(spec.content, spec.args.spec || '', ctx);
    result.blocks.push({
      t: 'table',
      id: ctx.nextId('tab'),
      sectionId: ctx.sectionId(),
      file: spec.loc.file,
      line: spec.loc.line,
      number: null,
      numberText: null,
      captionRuns: [],
      captionSentences: [],
      label: null,
      ...(/\\(?:multicolumn|multirow|diagbox|makecell)\b/.test(spec.content)
        ? { needsCompiledView: true } : {}),
      head: parsed.head,
      body: parsed.body,
      align: parsed.align,
      hasRules: parsed.hasRules,
    });
    return result;
  }

  const theorem = theoremDefFor(base, ctx.theoremDefs);
  if (theorem) {
    const block = parseTheorem(spec, ctx);
    if (block) {
      result.blocks.push(block);
      return result;
    }
  }

  if (LITERAL_ENVS.has(base)) {
    result.blocks.push(parseCodeBlock(spec, ctx));
    return result;
  }

  if (base === 'thebibliography') {
    result.blocks.push(parseBibliography(spec, ctx));
    return result;
  }

  if (abstractEnvironments.has(base.toLowerCase())) {
    const absStart = spec.baseOffset;
    const blocks = ctx.parseRegion(absStart, absStart + spec.content.length, {});
    result.abstract = { blocks };
    return result;
  }

  if (keywordEnvironments.has(base.toLowerCase())) {
    if (typeof ctx.setKeywords === 'function') {
      // elsarticle separates keywords with \sep.
      const raw = spec.content.trim().replace(/\s*\\sep\s*/g, ', ');
      ctx.setKeywords(parseInline(raw, ctx.inlineCtx));
    }
    return result;
  }

  if (TEXT_ENVS.has(base)) {
    result.blocks.push(...parseTextEnv(spec, ctx));
    return result;
  }

  // Unsupported environment: graceful raw fallback.
  result.blocks.push({
    t: 'raw',
    id: ctx.nextId('raw'),
    sectionId: ctx.sectionId(),
    file: spec.loc.file,
    line: spec.loc.line,
    env: env || 'unknown',
    label: extractLabels(spec.content).labels[0] || null,
    text: String(spec.content || '').replace(/^\r?\n/, '').replace(/\r?\n$/, ''),
  });
  return result;
}

export { splitTopLevel, stripTopLevelAmpersands };
