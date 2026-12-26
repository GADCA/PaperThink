/**
 * PaperThink LaTeX parser — orchestrator.
 *
 * Public API (docs/CONTRACT.md §3):
 *   parseDocument({ root, relPath, readFile? }) -> Promise<Doc>
 *
 * Pipeline:
 *   1. read + comment-strip the main .tex, recursively inline \input/\include/\subfile
 *   2. scan the preamble (class, metadata, macros, theorem declarations, graphicspath)
 *   3. macro-expand the body line by line (comments already removed, verbatim skipped)
 *   4. scan the body into sections and blocks (environments handled by envs.js)
 *   5. resolve \ref/\cite, render all math with KaTeX, compute stats/hash
 *
 * The parser never lets an exception escape for malformed input: parsing failures are
 * reported in `doc.warnings` and unsupported constructs degrade to `{t:'raw'}` blocks.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

import { projectAssetUrl } from '../assets.js';
import { DATA_DIRECTORY, LEGACY_DATA_DIRECTORY } from '../data-directory.js';
import {
  readCommandName,
  readArg,
  readOptionalArg,
  readStar,
  skipSpaces,
  findEnvironmentEnd,
  findCommentStart,
  readBalanced,
  LineMap,
} from './util.js';
import {
  scanPreamble,
  expandMacros,
  stripBodyDefinitions,
} from './macros.js';
import { createNumbering, classUsesChapter } from './numbering.js';
import { parseInline } from './inline.js';
import { attachSentences, runsToPlainText, walkBlockRuns, walkRunsDeep } from './sentences.js';
import { manuscriptLanguage } from './language.js';
import { decodeSource, readSourceText } from './source-encoding.js';
import {
  parseEnvironment,
  consumeEnvPreamble,
  isLiteralEnv,
  maskMathSourceComments,
  displayEquationEnd,
  parseDisplayMathBlock,
  theoremDefFor,
  abstractEnvironments,
  keywordEnvironments,
} from './envs.js';
import { renderAllMath } from './math.js';
import { parseBibTeX, renderBibEntry } from './bib.js';
import { parseAux, parseBblItems } from './auxfile.js';

const SUBFILE_COMMANDS = new Set(['subfile', 'subfileinclude']);
const INCLUDE_COMMANDS = new Set(['input', 'include', ...SUBFILE_COMMANDS]);
const LITERAL_BEGIN_RE = /\\begin\{(verbatim\*?|lstlisting|minted)\}/;

function normaliseRel(relPath) {
  let rel = String(relPath || '').replace(/\\/g, '/').trim();
  rel = rel.replace(/^\.\//, '').replace(/^\/+/, '');
  return rel;
}

/**
 * Split a raw .tex file into logical lines: `%` comments are removed and the
 * commented newline is swallowed (TeX behaviour), verbatim payloads are kept raw.
 * @returns {{text:string, file:string, line:number}[]}
 */
function readTexLogicalLines(rawText, fileRel) {
  const physical = String(rawText ?? '').split(/\r\n|\r|\n/);
  const entries = [];
  let inVerbatim = null;
  let buffer = null;
  let bufferLine = 1;
  for (let p = 0; p < physical.length; p += 1) {
    const line = physical[p];
    if (inVerbatim) {
      entries.push({ text: line, file: fileRel, line: p + 1 });
      if (line.includes(`\\end{${inVerbatim}}`)) inVerbatim = null;
      continue;
    }
    const beginMatch = LITERAL_BEGIN_RE.exec(line);
    if (beginMatch) {
      entries.push({ text: line, file: fileRel, line: p + 1 });
      inVerbatim = beginMatch[1];
      continue;
    }
    const cut = findCommentStart(line);
    const content = cut < 0 ? line : line.slice(0, cut);
    if (buffer === null) {
      buffer = '';
      bufferLine = p + 1;
    }
    buffer += content;
    if (cut < 0) {
      entries.push({ text: buffer, file: fileRel, line: bufferLine, endLine: p + 1 });
      buffer = null;
    }
  }
  if (buffer !== null) entries.push({ text: buffer, file: fileRel, line: bufferLine, endLine: physical.length });
  return entries;
}

const BEGIN_DOCUMENT_RE = /\\begin\s*\{\s*document\s*\}/;
const END_DOCUMENT_RE = /\\end\s*\{\s*document\s*\}/;

/** Split expanded lines into preamble lines and body lines. */
function splitPreamble(entries) {
  const preambleEntries = [];
  const bodyEntries = [];
  const hasDocumentEnv = entries.some((entry) => BEGIN_DOCUMENT_RE.test(entry.text));
  if (!hasDocumentEnv) {
    // Fragment: no \begin{document} anywhere, parse everything as body.
    for (const entry of entries) bodyEntries.push(entry);
    return { preambleEntries, bodyEntries, hadDocumentEnv: false };
  }
  let state = 'preamble';
  for (const entry of entries) {
    let bodyEntry = entry;
    if (state === 'preamble') {
      const match = BEGIN_DOCUMENT_RE.exec(entry.text);
      if (!match) {
        preambleEntries.push(entry);
        continue;
      }
      preambleEntries.push({ ...entry, text: entry.text.slice(0, match.index) });
      bodyEntry = { ...entry, text: entry.text.slice(match.index + match[0].length) };
      state = 'body';
    }
    if (state === 'body') {
      const match = END_DOCUMENT_RE.exec(bodyEntry.text);
      if (!match) {
        bodyEntries.push(bodyEntry);
        continue;
      }
      bodyEntries.push({ ...bodyEntry, text: bodyEntry.text.slice(0, match.index) });
      state = 'done';
    }
  }
  return { preambleEntries, bodyEntries, hadDocumentEnv: true };
}

/** Find a \input/\include/\subfile command in a line of text. */
function findIncludeCommand(text, from) {
  let i = from;
  while (i < text.length) {
    const idx = text.indexOf('\\', i);
    if (idx < 0) return null;
    const cmd = readCommandName(text, idx);
    if (INCLUDE_COMMANDS.has(cmd.name)) {
      const arg = readArg(text, cmd.end);
      if (arg.found) return { start: idx, end: arg.end, name: arg.value.trim(), command: cmd.name };
      // TeX also accepts \input file.tex without braces.
      let pos = skipSpaces(text, cmd.end);
      let raw = '';
      while (pos < text.length && !/\s/.test(text[pos])) {
        raw += text[pos];
        pos += 1;
      }
      if (raw) return { start: idx, end: pos, name: raw, command: cmd.name };
      i = cmd.end;
      continue;
    }
    i = cmd.end;
  }
  return null;
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function emptyDoc({ root, relPath, absPath, warnings }) {
  const block = {
    t: 'raw',
    id: 'raw1',
    sectionId: 'root',
    file: relPath,
    line: 1,
    env: 'document',
    text: '',
  };
  return {
    v: 1,
    projectRoot: root,
    relPath,
    absPath,
    hash: crypto.createHash('sha1').update('').digest('hex'),
    class: 'article',
    language: '',
    usesChapter: false,
    meta: {
      title: [],
      author: [],
      date: [],
      maketitle: false,
      abstract: null,
      keywords: null,
      journal: [],
      authors: [],
      affiliations: [],
    },
    rootBlocks: warnings && warnings.length > 0 ? [block] : [],
    sections: [],
    labels: {},
    bib: null,
    stats: { blocks: 0, sentences: 0, equations: 0, sections: 0 },
    warnings: warnings || [],
  };
}

function normaliseWidth(optsRaw) {
  const opts = String(optsRaw || '');
  const match = /(?:^|,)\s*width\s*=\s*([^,\]]+)/.exec(opts);
  if (!match) return null;
  const raw = match[1].trim();
  const relative = /^([0-9.]+)\s*\\(?:textwidth|linewidth|columnwidth|hsize|paperwidth)$/.exec(raw);
  if (relative) {
    const factor = Number.parseFloat(relative[1]);
    if (Number.isFinite(factor)) return `${Math.round(factor * 1000) / 10}%`;
  }
  if (/^[0-9.]+\s*(?:cm|mm|in|pt|em|ex|pc|bp)$/.test(raw)) return raw.replace(/\s+/g, '');
  if (/^[0-9.]+$/.test(raw)) return raw;
  return raw;
}

/**
 * @param {{root:string, relPath:string, readFile?:Function}} params
 * @returns {Promise<object>} contract Doc
 */
export async function parseDocument(params = {}) {
  const root = path.resolve(String(params.root || '.'));
  const relPath = normaliseRel(params.relPath || 'main.tex');
  const absPath = path.resolve(root, relPath);
  const warnings = [];

  const reader = (() => {
    if (typeof params.readFile === 'function') {
      return async (abs) => {
        const value = await params.readFile(abs);
        return Buffer.isBuffer(value) ? decodeSource(value).text : String(value ?? '');
      };
    }
    return readSourceText;
  })();

  let rawMain;
  try {
    rawMain = await reader(absPath);
  } catch (error) {
    const wrapped = new Error(`无法读取 LaTeX 主文件: ${relPath}`);
    wrapped.code = 'TEX_NOT_FOUND';
    wrapped.detail = String(error && error.message ? error.message : error);
    throw wrapped;
  }

  // ---- 1. expand \input recursively --------------------------------------
  const sources = [{ rel: relPath, abs: absPath, text: rawMain }];
  const sourceByAbs = new Map([[absPath, sources[0]]]);

  function warnOnce(message) {
    if (!warnings.includes(message)) warnings.push(message);
  }

  function resolveInclude(name, fromAbs) {
    const cleaned = String(name || '').trim().replace(/^["']|["']$/g, '');
    if (!cleaned) return null;
    const withExt = /\.tex$/i.test(cleaned) ? cleaned : `${cleaned}.tex`;
    const fromDir = path.dirname(fromAbs);
    const candidates = [
      path.resolve(fromDir, withExt),
      path.resolve(root, withExt),
      path.resolve(root, cleaned),
      path.resolve(fromDir, cleaned),
    ];
    for (const candidate of candidates) {
      try {
        if (!isInside(root, candidate)) continue;
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { abs: candidate, rel: normaliseRel(path.relative(root, candidate)) };
        }
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  async function expandEntries(entries, fromAbs, stack, out, depth) {
    if (depth > 32) {
      warnOnce('\\input 嵌套层数过多，已停止展开。');
      return;
    }
    for (const entry of entries) {
      const text = entry.text;
      // Fast path: no include on this logical line. Push the entry verbatim even when
      // it is empty: blank lines must reach the LineMap so blank-line paragraph
      // separation keeps working.
      if (!findIncludeCommand(text, 0)) {
        out.push({ ...entry });
        continue;
      }
      let cursor = 0;
      let guard = 0;
      while (cursor < text.length && guard < 500) {
        guard += 1;
        const hit = findIncludeCommand(text, cursor);
        if (!hit) {
          out.push({ ...entry, text: text.slice(cursor) });
          cursor = text.length;
          break;
        }
        if (hit.start > cursor) out.push({ ...entry, text: text.slice(cursor, hit.start) });
        const target = resolveInclude(hit.name, fromAbs);
        if (!target) {
          warnOnce(`未找到 \\${hit.command} 文件: ${hit.name}`);
          cursor = hit.end;
          continue;
        }
        if (stack.includes(target.abs)) {
          warnOnce(`检测到循环引用，已跳过: ${target.rel}`);
          cursor = hit.end;
          continue;
        }
        let raw;
        try {
          raw = await reader(target.abs);
        } catch {
          warnOnce(`无法读取被引用文件: ${target.rel}`);
          cursor = hit.end;
          continue;
        }
        if (!sourceByAbs.has(target.abs)) {
          const record = { rel: target.rel, abs: target.abs, text: raw };
          sourceByAbs.set(target.abs, record);
          sources.push(record);
        }
        const childEntries = readTexLogicalLines(raw, target.rel);
        const included = SUBFILE_COMMANDS.has(hit.command) ? splitPreamble(childEntries).bodyEntries : childEntries;
        await expandEntries(included, target.abs, [...stack, target.abs], out, depth + 1);
        cursor = hit.end;
      }
    }
  }

  const mainEntries = readTexLogicalLines(rawMain, relPath);
  const expanded = [];
  try {
    await expandEntries(mainEntries, absPath, [absPath], expanded, 0);
  } catch (error) {
    warnOnce(`\\input 展开失败: ${error && error.message ? error.message : error}`);
    expanded.length = 0;
    expanded.push(...mainEntries);
  }

  // ---- 2. preamble -------------------------------------------------------
  let preamble = null;
  let bodyEntries = [];
  let parsed = null;
  try {
    const split = splitPreamble(expanded);
    bodyEntries = split.bodyEntries;
    if (!split.hadDocumentEnv) warnOnce('未找到 \\begin{document}，按 LaTeX 片段解析。');
    const preambleText = split.preambleEntries.map((entry) => entry.text).join('\n');
    preamble = scanPreamble(preambleText);
  } catch (error) {
    warnOnce(`导言区解析失败: ${error && error.message ? error.message : error}`);
    preamble = scanPreamble('');
    bodyEntries = expanded;
  }

  const theoremDefs = preamble.theoremDefs || {};
  const macros = preamble.macros || new Map();
  const className = preamble.className || 'article';
  let baseClass = className;
  const seenClasses = new Set();
  const classSources = [];
  while (baseClass && !seenClasses.has(baseClass) && seenClasses.size < 8 && !/[\\/{}:]/.test(baseClass)) {
    seenClasses.add(baseClass);
    const local = path.resolve(path.dirname(absPath), baseClass + '.cls');
    const classFile = await fsp.realpath(local).catch(() => null);
    if (!classFile || !isInside(root, classFile)) break;
    const definitions = await reader(classFile).catch(() => '');
    if (definitions) classSources.push(definitions);
    const cleaned = definitions.replace(/(?<!\\)%[^\r\n]*/g, '');
    const classPreamble = scanPreamble(cleaned);
    for (const [key, value] of Object.entries(classPreamble.theoremDefs)) theoremDefs[key] ??= value;
    const inherited = /\\LoadClass(?:WithOptions)?\b(?:\s*\[[^\]]*\])?\s*\{([^{}]+)\}/.exec(cleaned)?.[1]?.trim();
    if (!inherited) break;
    baseClass = inherited;
  }
  preamble.baseClass = baseClass;

  // ---- 3. body macro expansion ------------------------------------------
  let expandedBody = bodyEntries;
  try {
    expandedBody = [];
    let inCode = null;
    for (const entry of bodyEntries) {
      let text = entry.text;
      if (inCode) {
        expandedBody.push(entry);
        if (text.includes(`\\end{${inCode}}`)) inCode = null;
        continue;
      }
      const beginMatch = LITERAL_BEGIN_RE.exec(text);
      if (beginMatch) {
        const pre = text.slice(0, beginMatch.index);
        const expandedPre = expandMacros(stripBodyDefinitions(pre, macros, theoremDefs), macros);
        expandedBody.push({ ...entry, text: expandedPre + text.slice(beginMatch.index) });
        inCode = beginMatch[1];
        continue;
      }
      const processed = stripBodyDefinitions(text, macros, theoremDefs);
      expandedBody.push({ ...entry, text: expandMacros(processed, macros) });
    }
  } catch (error) {
    warnOnce(`宏展开失败: ${error && error.message ? error.message : error}`);
    expandedBody = bodyEntries;
  }

  // ---- 4. parse the body -------------------------------------------------
  let auxBundle = { labels: new Map(), bibcites: new Map(), bblText: null };
  try {
    if (typeof params.captureParagraph !== 'function') auxBundle = await loadAuxBundle({ root, mainAbsPath: absPath, reader, warn: warnOnce });
  } catch (error) {
    warnOnce(`辅助文件解析失败: ${error && error.message ? error.message : error}`);
  }
  try {
    parsed = parseBodyModel({
      bodyEntries: expandedBody,
      preamble,
      classUses: classUsesChapter(baseClass) || /\\chapter\b/.test(expandedBody.map((entry) => entry.text).join('\n')),
      root,
      relPath,
      warnings,
      mainDir: path.dirname(absPath),
      bblText: auxBundle.bblText,
      captureParagraph: typeof params.captureParagraph === 'function' ? params.captureParagraph : undefined,
      sources,
    });
  } catch (error) {
    warnOnce(`正文解析失败: ${error && error.message ? error.message : error}`);
    parsed = null;
  }

  // Internal observation only. Do not load bibliography, render math or
  // attach manuscript source text to the ordinary document returned by RPC.
  if (typeof params.captureParagraph === 'function') return {complete:!!parsed &&
    !warnings.some(message=>/未找到 .*文件|无法读取被引用文件|循环引用|展开失败|嵌套层数过多/.test(message))};
  const doc = emptyDoc({ root, relPath, absPath, warnings });
  doc.class = className;
  doc.usesChapter = parsed ? parsed.usesChapter : classUsesChapter(baseClass);
  doc.hash = crypto
    .createHash('sha1')
    .update([...sources.map((source) => source.text), ...classSources].join('\n'))
    .digest('hex');

  if (!parsed) {
    doc.language = manuscriptLanguage(expandedBody.map(entry => entry.text).join('\n'));
    doc.rootBlocks = [{
      t: 'raw',
      id: 'raw1',
      sectionId: 'root',
      file: relPath,
      line: 1,
      env: 'document',
      text: expandedBody.map((entry) => entry.text).join('\n').slice(0, 300000),
    }];
    doc.stats = { blocks: 1, sentences: 0, equations: 0, sections: 0 };
    return doc;
  }

  doc.meta = parsed.meta;
  doc.rootBlocks = parsed.rootBlocks;
  doc.sections = parsed.sections;
  doc.labels = parsed.labels;
  doc.stats = parsed.stats;
  const prose = [];
  walkDocBlocks(doc, block => {
    if (block.t === 'bibliography' || block.t === 'code' || block.t === 'eq') return;
    for (const item of [block, ...(block.t === 'list' ? block.items || [] : [])]) {
      for (const sentence of item.sentences || []) prose.push(sentence.text);
    }
  }, false);
  doc.language = manuscriptLanguage(prose.join('\n')) || manuscriptLanguage(runsToPlainText(doc.meta.title)) ||
    manuscriptLanguage((doc.meta.abstract?.blocks || []).map(block => runsToPlainText(block.runs)).join('\n'));
  if (macros.size) doc.mathMacros = Object.fromEntries(macros);

  // Aux fallback: labels the parser did not see (raw/unparsed constructs) resolve
  // from the compiled .aux registry instead of rendering "??".
  try {
    augmentLabelsWithAux(doc.labels, auxBundle.labels);
    applyCompiledTheoremNumbers(doc, auxBundle.labels);
    walkDocBlocks(doc, block => {
      const label = block.label || (block.t === 'eq' && block.items?.find(item => item.label)?.label);
      const page = label && auxBundle.labels.get(label)?.page;
      if (page && /^(?:[1-9]\d{0,5}|[ivxlcdm]{1,16})$/i.test(page)) block.pdfPageLabel = page;
    });
  } catch (error) {
    warnOnce(`aux 标签合并失败: ${error && error.message ? error.message : error}`);
  }

  // ---- 5. bibliography (may require reading .bib project files) ----------
  try {
    const bib = await buildBibliography({
      doc,
      bibSource: parsed.bibSource,
      preambleBibFiles: Array.isArray(preamble.bibFiles) ? preamble.bibFiles : [],
      root,
      mainAbsPath: absPath,
      reader,
      hasReaderOverride: typeof params.readFile === 'function',
      auxBibcites: auxBundle.bibcites,
      classOptions: preamble.classOptions,
      warn: warnOnce,
    });
    doc.bib = bib;
    fillBibliographyBlocks(doc, bib);
  } catch (error) {
    warnOnce(`参考文献解析失败: ${error && error.message ? error.message : error}`);
    doc.bib = null;
  }

  // ---- 6. post-processing (refs, citations, math rendering) --------------
  try {
    resolveReferences(doc, {
      labels: doc.labels,
      bib: doc.bib,
      warnings,
    });
  } catch (error) {
    warnOnce(`引用解析失败: ${error && error.message ? error.message : error}`);
  }
  try {
    renderAllMath(doc, { labels: doc.labels, macros, warnings });
  } catch (error) {
    warnOnce(`公式渲染失败: ${error && error.message ? error.message : error}`);
  }
  doc.warnings = dedupeWarnings(warnings);
  return doc;
}

function dedupeWarnings(warnings) {
  const out = [];
  const seen = new Set();
  for (const warning of Array.isArray(warnings) ? warnings : []) {
    const text = String(warning || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Aux / bbl fallback loading
// ---------------------------------------------------------------------------

function replaceExtension(absPath, extension) {
  const dir = path.dirname(absPath);
  const base = path.basename(absPath, path.extname(absPath));
  return path.join(dir, `${base}${extension}`);
}

/**
 * Load the compiled `.aux` registry (following \@input sub-aux files) and the
 * `.bbl` reference fallback for a project. Missing files are not an error.
 * @returns {Promise<{labels:Map, bibcites:Map, bblText:string|null}>}
 */
async function loadAuxBundle({ root, mainAbsPath, reader, warn }) {
  const readText = async (abs) => {
    try {
      const value = await reader(abs);
      return Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '');
    } catch {
      return '';
    }
  };

  const auxFiles = [];
  const mainAux = replaceExtension(mainAbsPath, '.aux');
  const mainAuxText = await readText(mainAux);
  if (mainAuxText.trim()) {
    auxFiles.push({ abs: mainAux, text: mainAuxText });
  } else {
    // No main aux: merge every *.aux in the project root.
    try {
      const names = fs.readdirSync(root).filter((name) => /\.aux$/i.test(name)).sort();
      for (const name of names) {
        const abs = path.join(root, name);
        const text = await readText(abs);
        if (text.trim()) auxFiles.push({ abs, text });
      }
    } catch {
      /* ignore */
    }
  }

  const labels = new Map();
  const bibcites = new Map();
  const visited = new Set();

  async function consume(file, depth) {
    if (!file || depth > 8 || visited.has(file.abs)) return;
    visited.add(file.abs);
    let parsed;
    try {
      parsed = parseAux(file.text);
    } catch (error) {
      if (warn) warn(`aux 解析失败 ${path.basename(file.abs)}: ${error && error.message ? error.message : error}`);
      return;
    }
    for (const [key, entry] of parsed.labels) {
      if (!labels.has(key)) labels.set(key, entry);
    }
    for (const [key, entry] of parsed.bibcites) {
      if (!bibcites.has(key)) bibcites.set(key, entry);
    }
    const baseDir = path.dirname(file.abs);
    for (const inputName of parsed.inputs) {
      const cleaned = String(inputName || '').trim().replace(/\\/g, '/');
      if (!cleaned) continue;
      const withExt = /\.aux$/i.test(cleaned) ? cleaned : `${cleaned}.aux`;
      const candidates = path.isAbsolute(withExt)
        ? [withExt]
        : [path.resolve(baseDir, withExt), path.resolve(root, withExt)];
      let target = candidates.find((candidate) => {
        try {
          return fs.existsSync(candidate);
        } catch {
          return false;
        }
      });
      if (!target) target = candidates[0];
      const text = await readText(target);
      if (text.trim()) await consume({ abs: target, text }, depth + 1);
    }
  }
  for (const file of auxFiles) await consume(file, 0);

  let bblText = null;
  const mainBbl = replaceExtension(mainAbsPath, '.bbl');
  const mainBblText = await readText(mainBbl);
  if (mainBblText.trim()) {
    bblText = mainBblText;
  } else {
    try {
      const names = fs.readdirSync(root).filter((name) => /\.bbl$/i.test(name)).sort();
      for (const name of names) {
        const candidate = await readText(path.join(root, name));
        if (candidate.trim()) {
          bblText = candidate;
          break;
        }
      }
    } catch {
      /* ignore */
    }
  }
  return { labels, bibcites, bblText };
}

/** Merge aux labels for references to elements the parser cannot see. */
function augmentLabelsWithAux(labels, auxLabels) {
  if (!auxLabels || auxLabels.size === 0) return;
  for (const [key, entry] of auxLabels) {
    if (!key) continue;
    const number = String(entry && entry.number != null ? entry.number : '').trim();
    if (!number) continue;
    if (Object.prototype.hasOwnProperty.call(labels, key)) {
      // A label at an unnumbered heading can still reference the last counter LaTeX stepped.
      if (labels[key].kind === 'section' && !labels[key].number) labels[key].number = number;
      continue;
    }
    labels[key] = {
      kind: (entry && entry.kind) || 'ref',
      number,
      targetId: '',
      source: 'aux',
    };
  }
}

function applyCompiledTheoremNumbers(doc, auxLabels) {
  const numbersByTarget = new Map();
  for (const [key, label] of Object.entries(doc.labels)) {
    if (label.kind !== 'theorem' || !label.targetId) continue;
    const number = String(auxLabels?.get(key)?.number ?? '').trim();
    if (number) numbersByTarget.set(label.targetId, number);
  }
  if (!numbersByTarget.size) return;
  walkDocBlocks(doc, block => {
    if (block.t !== 'theorem' || !numbersByTarget.has(block.id)) return;
    block.number = block.numberText = numbersByTarget.get(block.id);
  });
  for (const label of Object.values(doc.labels)) {
    if (label.kind === 'theorem' && numbersByTarget.has(label.targetId)) label.number = numbersByTarget.get(label.targetId);
  }
}

// ---------------------------------------------------------------------------
// Bibliography assembly
// ---------------------------------------------------------------------------

function bibCandidatePaths(name, searchRoots) {
  const cleaned = String(name || '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/');
  if (!cleaned) return [];
  const withExt = /\.bib$/i.test(cleaned) ? cleaned : `${cleaned}.bib`;
  const out = [];
  for (const base of searchRoots) {
    for (const variant of [withExt, cleaned]) {
      const candidate = path.resolve(base, variant);
      if (!out.includes(candidate)) out.push(candidate);
    }
  }
  return out;
}

function resolveBibFile(name, searchRoots) {
  for (const candidate of bibCandidatePaths(name, searchRoots)) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return {
          abs: candidate,
          rel: normaliseRel(path.relative(searchRoots[0], candidate)),
        };
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

/**
 * When the diff engine parses a historical version it materialises the sources in a
 * mirror directory (`<project>/.paperthink/tmp/diff-*`), so .bib files are resolved
 * against that mirror first and the real project root second.
 */
function bibSearchRoots(root, mainAbsPath) {
  const insideData = (folder) => folder.split(/[\\/]/).some((segment) =>
    segment === DATA_DIRECTORY || segment === LEGACY_DATA_DIRECTORY);
  const roots = [path.resolve(root)];
  const mainDir = path.dirname(path.resolve(mainAbsPath));
  if (!roots.includes(mainDir)) roots.push(mainDir);
  if (insideData(roots[0])) {
    let dir = path.resolve(root);
    for (let depth = 0; depth < 8; depth += 1) {
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
      if (!insideData(dir) && !roots.includes(dir)) {
        roots.push(dir);
        break;
      }
    }
  }
  return roots;
}

/** Walk every block of the document (root, sections, theorem/list children, abstract). */
function walkDocBlocks(doc, visit, includeAbstract = true) {
  const walk = (blocks) => {
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (!block || typeof block !== 'object') continue;
      visit(block);
      if (block.t === 'theorem' && Array.isArray(block.blocks)) walk(block.blocks);
      if (block.t === 'list' && Array.isArray(block.items)) {
        for (const item of block.items) if (Array.isArray(item.blocks)) walk(item.blocks);
      }
    }
  };
  walk(doc.rootBlocks);
  const walkSection = (section) => {
    if (!section) return;
    walk(section.blocks);
    for (const child of section.children || []) walkSection(child);
  };
  for (const section of doc.sections || []) walkSection(section);
  if (includeAbstract && doc.meta?.abstract) walk(doc.meta.abstract.blocks);
}

/** Collect citation keys in document order (first appearance order for numbering). */
function collectCitationKeys(doc) {
  const keys = [];
  const seen = new Set();
  const addRuns = (runs) => {
    walkRunsDeep(runs, (node) => {
      if (!node || node.k !== 'cite' || !Array.isArray(node.keys)) return;
      for (const key of node.keys) {
        if (!key || seen.has(key)) continue;
        seen.add(key);
        keys.push(key);
      }
    });
  };
  const scanBlocks = (blocks) => {
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (!block || typeof block !== 'object') continue;
      walkBlockRuns(block, addRuns);
    }
  };
  if (doc.meta) {
    for (const name of ['title', 'author', 'date', 'keywords']) addRuns(doc.meta[name]);
    if (doc.meta.abstract) {
      addRuns(doc.meta.abstract.titleRuns);
      scanBlocks(doc.meta.abstract.blocks);
    }
  }
  scanBlocks(doc.rootBlocks);
  const scanSection = (section) => {
    if (!section) return;
    addRuns(section.titleRuns);
    scanBlocks(section.blocks);
    for (const child of section.children || []) scanSection(child);
  };
  for (const section of doc.sections || []) scanSection(section);
  return keys;
}

const firstCitationStyles = new Set(['ieeetran', 'ieeetrann', 'ieeetr', 'unsrt', 'unsrtnat', 'elsarticle-num']);

/**
 * Assemble the final reference list:
 *  - items from a `thebibliography` environment (already parsed),
 *  - entries read from the .bib files named by \bibliography{...},
 *  - `.bbl` \bibitem fallback for keys missing from the .bib,
 *  - citation-order styles and numeric previews of author–year bibliographies
 *    follow the current source. Compiled numbers are kept for other styles.
 */
async function buildBibliography({ doc, bibSource, preambleBibFiles, root, mainAbsPath, reader, hasReaderOverride, auxBibcites, classOptions, warn }) {
  const requests = [];
  const pushRequest = (raw) => {
    const value = String(raw || '').trim();
    if (value && !requests.includes(value)) requests.push(value);
  };
  for (const raw of [...(preambleBibFiles || []), ...((bibSource && bibSource.requests) || [])]) {
    const value = String(raw || '');
    if (value.includes(',')) for (const part of value.split(',')) pushRequest(part);
    else pushRequest(value);
  }

  const entries = new Map();
  const fileOrder = [];
  const searchRoots = bibSearchRoots(root, mainAbsPath);
  for (const request of requests) {
    let resolved = resolveBibFile(request, searchRoots);
    let rawBib;
    if (resolved) {
      try {
        rawBib = await reader(resolved.abs);
      } catch {
        warn(`无法读取参考文献文件: ${resolved.rel}`);
        continue;
      }
    } else if (hasReaderOverride) {
      // Virtual filesystems (diff engine historical versions) may not back .bib
      // files with real paths: let the caller-provided reader supply them.
      for (const candidate of bibCandidatePaths(request, searchRoots)) {
        try {
          const text = await reader(candidate);
          if (typeof text === 'string' && text.trim()) {
            resolved = { abs: candidate, rel: normaliseRel(path.relative(searchRoots[0], candidate)) };
            rawBib = text;
            break;
          }
        } catch {
          /* try the next candidate */
        }
      }
    }
    if (!resolved) {
      warn(`未找到参考文献文件: ${request}`);
      continue;
    }
    if (rawBib === undefined) {
      warn(`无法读取参考文献文件: ${resolved.rel}`);
      continue;
    }
    let parsedEntries = [];
    try {
      parsedEntries = parseBibTeX(rawBib);
    } catch (error) {
      warn(`参考文献解析失败 ${resolved.rel}: ${error && error.message ? error.message : error}`);
      continue;
    }
    for (const entry of parsedEntries) {
      if (!entry || !entry.key) continue;
      if (entries.has(entry.key)) {
        warn(`重复的参考文献条目: ${entry.key}`);
        continue;
      }
      entries.set(entry.key, entry);
      fileOrder.push(entry.key);
    }
  }

  const envItems = bibSource && Array.isArray(bibSource.envItems) ? bibSource.envItems : [];
  const bblItems = bibSource && Array.isArray(bibSource.bblItems) ? bibSource.bblItems : [];

  const sourceMap = new Map();
  const sourceMapLower = new Map();
  const envOrder = [];
  for (const item of envItems) {
    if (!item || !item.key) continue;
    if (sourceMap.has(item.key)) continue;
    const entry = { key: item.key, runs: item.runs || [], fromEnv: true };
    sourceMap.set(item.key, entry);
    if (!sourceMapLower.has(item.key.toLowerCase())) sourceMapLower.set(item.key.toLowerCase(), entry);
    envOrder.push(item.key);
  }
  for (const key of fileOrder) {
    if (sourceMap.has(key)) continue;
    const entry = { key, runs: renderBibEntry(entries.get(key)), fromEnv: false };
    sourceMap.set(key, entry);
    if (!sourceMapLower.has(key.toLowerCase())) sourceMapLower.set(key.toLowerCase(), entry);
  }
  for (const item of bblItems) {
    if (!item || !item.key) continue;
    if (sourceMap.has(item.key)) continue;
    const entry = { key: item.key, runs: item.runs || [], fromBbl: true };
    sourceMap.set(item.key, entry);
    if (!sourceMapLower.has(item.key.toLowerCase())) sourceMapLower.set(item.key.toLowerCase(), entry);
  }

  const style = path.basename((bibSource?.style || '').replace(/\\/g, '/').toLowerCase(), '.bst');
  // Author–year .aux files also store ordinals, but those are positions in the
  // compiled bibliography, not citation labels. The reader displays numbers.
  const useFirstAppearance = envItems.length === 0 && (
    firstCitationStyles.has(style) || style === 'elsarticle-harv' ||
    (requests.length > 0 && String(classOptions || '').split(',').some((option) => option.trim() === 'authoryear'))
  );
  const citationKeys = collectCitationKeys(doc);
  const auxNumbers = auxBibcites instanceof Map ? auxBibcites : new Map();
  const auxNumbersLower = new Map();
  for (const [k, v] of auxNumbers) {
    const lk = String(k || '').toLowerCase();
    if (lk && !auxNumbersLower.has(lk)) auxNumbersLower.set(lk, v);
  }
  const numberByKey = new Map();
  const usedNumbers = new Set();

  function lookupSource(key) {
    return sourceMap.get(key) || sourceMapLower.get(String(key || '').toLowerCase()) || null;
  }
  function lookupAux(key) {
    return auxNumbers.get(key) || auxNumbersLower.get(String(key || '').toLowerCase()) || null;
  }

  if (!useFirstAppearance) {
    for (const key of citationKeys) {
      const aux = lookupAux(key);
      if (!aux) continue;
      const raw = String(aux.number ?? '').trim();
      if (!raw) continue;
      const numeric = Number.parseInt(raw, 10);
      if (Number.isFinite(numeric) && numeric > 0) {
        if (usedNumbers.has(numeric)) continue;
        numberByKey.set(key, numeric);
        usedNumbers.add(numeric);
      } else {
        numberByKey.set(key, raw);
      }
    }
  }
  // Fill in numbers for cited keys that do not have a preserved label.
  let nextNumber = 1;
  function takeNumber() {
    while (usedNumbers.has(nextNumber)) nextNumber += 1;
    const value = nextNumber;
    usedNumbers.add(value);
    nextNumber += 1;
    return value;
  }
  function hasSource(key) {
    return Boolean(lookupSource(key) || lookupAux(key));
  }

  const items = [];
  const included = new Set();
  const includedLower = new Set();
  for (const citedKey of citationKeys) {
    const key = useFirstAppearance ? lookupSource(citedKey)?.key || citedKey : citedKey;
    if (included.has(key)) continue;
    if (!hasSource(key)) continue;
    const number = numberByKey.has(key) ? numberByKey.get(key) : takeNumber();
    numberByKey.set(key, number);
    const src = lookupSource(key);
    const runs = src ? src.runs : [{ k: 'text', v: key }];
    items.push({ key, number: String(number), runs });
    included.add(key);
    includedLower.add(key.toLowerCase());
  }
  // 3. Uncited thebibliography entries keep their display order after cited items.
  if (envItems.length > 0) {
    for (const key of envOrder) {
      if (included.has(key) || includedLower.has(key.toLowerCase())) continue;
      const number = takeNumber();
      included.add(key);
      includedLower.add(key.toLowerCase());
      items.push({ key, number: String(number), runs: sourceMap.get(key).runs });
    }
  }
  // Keep provisional numbers for citations introduced by unmerged suggestions.
  const extraNumbers = {};
  if (!useFirstAppearance) {
    for (const [key, aux] of auxNumbers) {
      if (!key || included.has(key) || includedLower.has(key.toLowerCase())) continue;
      const num = String(aux && aux.number != null ? aux.number : '').trim();
      if (num) extraNumbers[key] = num;
    }
  }
  const previewKeys = useFirstAppearance ? [...sourceMap.keys(), ...auxNumbers.keys()] : sourceMap.keys();
  for (const key of previewKeys) {
    if (!key || included.has(key) || includedLower.has(key.toLowerCase()) || extraNumbers[key]) continue;
    extraNumbers[key] = String(takeNumber());
  }
  if (items.length === 0 && Object.keys(extraNumbers).length === 0) return null;
  items.sort((a, b) => {
    const na = Number.parseFloat(a.number);
    const nb = Number.parseFloat(b.number);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return 0;
  });
  return {
    items,
    extraNumbers,
    style: bibSource && bibSource.style ? bibSource.style : null,
  };
}

/** Fill every `{t:'bibliography'}` block with the assembled reference list. */
function fillBibliographyBlocks(doc, bib) {
  const items = bib && Array.isArray(bib.items)
    ? bib.items.map((item) => ({ key: item.key, number: item.number, runs: item.runs }))
    : [];
  walkDocBlocks(doc, (block) => {
    if (block.t === 'bibliography') block.items = items;
  });
}

// ---------------------------------------------------------------------------
// Body model builder
// ---------------------------------------------------------------------------

function parseBodyModel({ bodyEntries, preamble, classUses, root, relPath, warnings, mainDir, bblText, sources, captureParagraph }) {
  const theoremDefs = preamble.theoremDefs || {};
  const numbering = createNumbering({
    usesChapter: classUses, className: preamble.className, classOptions: preamble.classOptions, baseClass: preamble.baseClass,
    secnumdepth: preamble.secnumdepth, theoremDefs,
  });
  const levels = numbering.levels;
  const macros = preamble.macros || new Map();
  const graphicsPaths = Array.isArray(preamble.graphicsPaths) ? preamble.graphicsPaths : [];
  const labels = {};
  const lineMap = new LineMap(bodyEntries);
  const text = lineMap.text;
  const rawSources = new Map(sources.map((source) => [source.rel, source.text.split(/\r\n|\r|\n/)]));

  const rootBlocks = [];
  const sections = [];
  const sectionStack = [];
  const footnotes = { n: 0 };
  let meta = {
    title: [],
    author: [],
    date: [],
    maketitle: !!preamble.maketitle,
    abstract: null,
    keywords: null,
    journal: [],
    authors: [],
    affiliations: [],
  };
  let bibItems = null;
  const bibRequests = [];
  let bibStyle = preamble.bibStyle || null;
  let equationLineCount = 0;
  let sidebarWarningCount = 0;

  function warn(message) {
    const value = String(message || '').trim();
    if (!value) return;
    if (!warnings.includes(value)) warnings.push(value);
    sidebarWarningCount += 1;
  }

  // --- image resolution ---------------------------------------------------
  function resolveImage(relValue, optsRaw) {
    const raw = String(relValue || '').trim().replace(/^["']|["']$/g, '');
    const width = normaliseWidth(optsRaw);
    const directories = [root];
    if (mainDir && path.resolve(mainDir) !== path.resolve(root)) directories.push(path.resolve(mainDir));
    const bases = [];
    if (path.isAbsolute(raw)) {
      bases.push({ dir: '', base: path.relative(root, raw) });
    } else {
      for (const dir of directories) {
        for (const graphicsPath of graphicsPaths) {
          bases.push({ dir, base: path.join(graphicsPath.replace(/\/+$/, ''), raw) });
        }
        bases.push({ dir, base: raw });
      }
    }
    const extensions = ['', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.pdf'];
    const candidates = [];
    if (path.isAbsolute(raw)) {
      candidates.push(raw);
    } else {
      for (const { dir, base } of bases) {
        for (const ext of extensions) candidates.push(path.resolve(dir, `${base}${ext}`));
      }
    }
    let picked = null;
    for (const abs of candidates) {
      try {
        if (isInside(root, abs) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          picked = abs;
          break;
        }
      } catch {
        /* ignore */
      }
    }
    if (!picked) warn(`未找到图片文件: ${raw}`);
    const rel = picked ? normaliseRel(path.relative(root, picked)) : normaliseRel(raw.split(path.sep).join('/'));
    const result = {
      src: projectAssetUrl(root, rel),
      alt: path.basename(raw || 'image'),
      width,
      found: !!picked,
    };
    // A PDF cannot be displayed directly by the browser. Keep the project-relative
    // path so the host figure pipeline (figures.js) can substitute a PNG sibling or
    // a converted cache image during loadDocument.
    if (picked && /\.pdf$/i.test(picked)) result.pdfRel = rel;
    return result;
  }

  const inlineCtx = { warnings, footnotes, resolveImage };

  // --- frontmatter / metadata --------------------------------------------
  const authorEntries = [];
  const affiliationEntries = [];
  const keywordsRaw = preamble.keywords || '';

  /** Repeatedly strip one matched pair of outer braces. */
  function stripOuterBraces(value) {
    let result = String(value ?? '').trim();
    while (result.startsWith('{') && result.endsWith('}')) {
      const inner = readBalanced(result, 0);
      if (inner.end !== result.length) break;
      result = inner.value.trim();
    }
    return result;
  }

  function splitTopLevelCommas(value) {
    const parts = [];
    let current = '';
    let braceDepth = 0;
    const source = String(value ?? '');
    for (let index = 0; index < source.length; index += 1) {
      const ch = source[index];
      if (ch === '\\') {
        current += ch + (source[index + 1] || '');
        index += 1;
        continue;
      }
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      if (ch === ',' && braceDepth === 0) {
        parts.push(current);
        current = '';
        continue;
      }
      current += ch;
    }
    parts.push(current);
    return parts;
  }

  /** `organization={...},city={...},country={...}` -> readable one-line affiliation. */
  function affiliationToText(raw) {
    const source = stripOuterBraces(raw);
    const fields = new Map();
    for (const segment of splitTopLevelCommas(source)) {
      const match = /^\s*([A-Za-z][\w-]*)\s*=\s*([\s\S]*)$/.exec(segment);
      if (!match) continue;
      fields.set(match[1].toLowerCase(), stripOuterBraces(match[2]).replace(/\s+/g, ' ').trim());
    }
    if (fields.size === 0) return source.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
    const order = [
      'organization', 'institution', 'department', 'faculty', 'street', 'address',
      'city', 'postcode', 'zipcode', 'state', 'province', 'country',
    ];
    const parts = [];
    const used = new Set();
    for (const key of order) {
      const value = fields.get(key);
      if (!value || used.has(value)) continue;
      parts.push(value);
      used.add(value);
    }
    for (const [key, value] of fields) {
      if (order.includes(key) || !value || used.has(value)) continue;
      parts.push(value);
      used.add(value);
    }
    return parts.join(', ');
  }

  function setKeywordsFromRaw(raw) {
    const source = String(raw || '').trim();
    if (!source) return;
    const runs = parseInline(source.replace(/\s*\\sep\s*/g, ', '), inlineCtx);
    if (!meta.keywords?.length) meta.keywords = runs;
    else meta.keywords.push({ k: 'br' }, ...runs);
  }

  function addAbstract(blocks) {
    if (!blocks.length) return;
    if (!meta.abstract) meta.abstract = { titleRuns: [], blocks };
    else meta.abstract.blocks.push(...blocks);
  }

  /** Consume a frontmatter metadata command; `pos` points right after its name. */
  function consumeMetaCommand(name, pos) {
    if (keywordEnvironments.has(name.toLowerCase())) name = 'keywords';
    if (/^(?:zh|cn|c|chinese)title$/i.test(name)) name = 'title';
    if (/^(?:en|e|english)title$/i.test(name)) {
      const arg = readArg(text, pos);
      if (!arg.found) return -1;
      if (meta.title.length) meta.title.push({ k: 'br' }, ...parseInline(arg.value, inlineCtx));
      else meta.title = parseInline(arg.value, inlineCtx);
      return arg.end;
    }
    switch (name) {
      case 'title': {
        const arg = readArg(text, pos);
        if (!arg.found) return -1;
        meta.title = parseInline(arg.value, inlineCtx);
        return arg.end;
      }
      case 'author': {
        let cursor = pos;
        const keys = [];
        const opt = readOptionalArg(text, cursor);
        if (opt.found) {
          for (const key of opt.value.split(',')) {
            const value = key.trim();
            if (value) keys.push(value);
          }
          cursor = opt.end;
        }
        const arg = readArg(text, cursor);
        if (!arg.found) return -1;
        // \thanks/\fnref notes attached to the author name are dropped from the name.
        const nameText = arg.value.split(/\\thanks\b|\\fnref\b|\\corref\b/)[0];
        authorEntries.push({ runs: parseInline(nameText.trim(), inlineCtx), keys });
        return arg.end;
      }
      case 'affiliation': {
        let cursor = pos;
        let key = null;
        const opt = readOptionalArg(text, cursor);
        if (opt.found) {
          key = opt.value.trim() || null;
          cursor = opt.end;
        }
        const arg = readArg(text, cursor);
        if (!arg.found) return -1;
        affiliationEntries.push({ key, runs: parseInline(affiliationToText(arg.value), inlineCtx) });
        return arg.end;
      }
      case 'date': {
        const arg = readArg(text, pos);
        if (!arg.found) return -1;
        meta.date = parseInline(arg.value.replace(/\\today\b/g, '').trim(), inlineCtx);
        return arg.end;
      }
      case 'journal': {
        const arg = readArg(text, pos);
        if (!arg.found) return -1;
        meta.journal = parseInline(arg.value, inlineCtx);
        return arg.end;
      }
      case 'keywords': {
        const arg = readArg(text, pos);
        if (!arg.found) return -1;
        setKeywordsFromRaw(arg.value);
        return arg.end;
      }
      case 'cortext':
      case 'fntext':
      case 'tnotetext':
      case 'dedication':
      case 'ead':
      case 'address': {
        let cursor = pos;
        const opt = readOptionalArg(text, cursor);
        if (opt.found) cursor = opt.end;
        const arg = readArg(text, cursor);
        return arg.found ? arg.end : -1;
      }
      case 'maketitle':
        meta.maketitle = true;
        return pos;
      default:
        return -1;
    }
  }

  /** Parse the content of \begin{frontmatter}...\end{frontmatter} (elsarticle). */
  function processFrontmatter(contentStart, contentEnd) {
    let cursor = contentStart;
    while (cursor < contentEnd) {
      const idx = text.indexOf('\\', cursor);
      if (idx < 0 || idx >= contentEnd) break;
      const cmd = readCommandName(text, idx);
      if (cmd.name === 'begin') {
        const arg = readArg(text, cmd.end);
        if (arg.found) {
          const env = arg.value.trim();
          const base = env.replace(/\*$/, '');
          const end = findEnvironmentEnd(text, arg.end, env);
          if (abstractEnvironments.has(base.toLowerCase())) {
            addAbstract(envCtx.parseRegion(arg.end, end.contentEnd, {}));
          } else if (keywordEnvironments.has(base.toLowerCase())) {
            setKeywordsFromRaw(text.slice(arg.end, end.contentEnd));
          }
          cursor = Math.max(end.endAfter, cmd.end);
          continue;
        }
      }
      const after = consumeMetaCommand(cmd.name, cmd.end);
      if (after > cmd.end) {
        cursor = after;
        continue;
      }
      cursor = cmd.end;
    }
  }

  function finalizeMetadata() {
    if (authorEntries.length > 0) {
      const runs = [];
      authorEntries.forEach((entry, index) => {
        if (index > 0) runs.push({ k: 'text', v: ', ' });
        for (const run of entry.runs) runs.push(run);
      });
      meta.author = runs;
      meta.authors = authorEntries.map((entry) => {
        const affiliations = [];
        for (const key of entry.keys) {
          const found = affiliationEntries.find((affiliation) => affiliation.key === key);
          if (found) affiliations.push(found.runs);
        }
        return { name: entry.runs, affiliationKeys: entry.keys.slice(), affiliations };
      });
    } else if (meta.author.length === 0 && preamble.author) {
      const runs = parseInline(expandMacros(String(preamble.author), macros), inlineCtx);
      meta.author = runs;
      if (runs.length > 0) meta.authors = [{ name: runs, affiliationKeys: [], affiliations: [] }];
    }
    if (affiliationEntries.length > 0) {
      meta.affiliations = affiliationEntries.map((entry) => entry.runs);
    }
  }

  // --- .bbl fallback reference items (parsed here so inline runs can be built) --
  let bblItems = [];
  if (bblText) {
    try {
      bblItems = parseBblItems(bblText, inlineCtx);
    } catch (error) {
      warn(`参考文献 .bbl 解析失败: ${error && error.message ? error.message : error}`);
    }
  }

  // --- section helpers ----------------------------------------------------
  function currentSection() {
    return sectionStack.length > 0 ? sectionStack[sectionStack.length - 1].section : null;
  }

  function sectionId() {
    const section = currentSection();
    return section ? section.id : 'root';
  }

  function currentBucket() {
    const section = currentSection();
    return section ? section.blocks : rootBlocks;
  }

  function registerLabel(label, kind, number, targetId) {
    const key = String(label || '').trim();
    if (!key) return;
    if (Object.prototype.hasOwnProperty.call(labels, key)) warn(`重复的标签: ${key}`);
    labels[key] = { kind, number: String(number ?? ''), targetId };
  }

  function nextId(prefix) {
    return numbering.nextId(prefix);
  }

  // --- environment context handed to envs.js -----------------------------
  const envCtx = {
    numbering,
    labels,
    warnings,
    theoremDefs,
    theoremHeadingPunctuation: /ieee/i.test(preamble.className) ? ':' : '.',
    inlineCtx,
    sectionId,
    nextId,
    registerLabel,
    addEquations: (count) => {
      equationLineCount += Number(count) || 0;
    },
    setBib: (items) => {
      bibItems = items;
    },
    setKeywords: (runs) => {
      if (meta.keywords?.length) meta.keywords.push({ k: 'br' }, ...runs);
      else meta.keywords = runs;
    },
    resolveImage,
    parseRegion: (startAbs, endAbs, options) => parseRegion(startAbs, endAbs, options || {}),
  };

  // --- block pushing ------------------------------------------------------
  let unnumberedSectionSeq = 0;

  function pushBlock(block) {
    if (!block) return;
    if (!block.sectionId) block.sectionId = sectionId();
    if (sectionStack.length > 0) sectionStack[sectionStack.length - 1].section.blocks.push(block);
    else rootBlocks.push(block);
  }

  // --- paragraph flush ----------------------------------------------------
  function blankLineLengthAt(pos, limit) {
    if (text[pos] !== '\n') return 0;
    let i = pos + 1;
    while (i < limit && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r')) i += 1;
    if (i < limit && text[i] === '\n') return i - pos + 1;
    return 0;
  }

  function flushParagraph(from, to, regionOptions) {
    const opts = regionOptions || {};
    if (from >= to) return;
    let chunkStart = from;
    let pos = from;
    const bounds = [];
    while (pos < to) {
      const blank = blankLineLengthAt(pos, to);
      if (blank > 0) {
        bounds.push([chunkStart, pos]);
        pos += blank;
        chunkStart = pos;
        continue;
      }
      pos += 1;
    }
    bounds.push([chunkStart, to]);
    for (const [start, end] of bounds) {
      let a = start;
      let b = end;
      while (a < b && /\s/.test(text[a])) a += 1;
      while (b > a && /\s/.test(text[b - 1])) b -= 1;
      if (a >= b) continue;
      let content = text.slice(a, b);
      let noIndent = !!opts.noIndent;
      let guard = 0;
      for (;;) {
        guard += 1;
        if (guard > 20) break;
        const m = /^\\(noindent|indent)\b\s*/.exec(content);
        if (!m) break;
        if (m[1] === 'noindent') noIndent = true;
        else noIndent = false;
        content = content.slice(m[0].length);
      }
      if (!content.trim()) continue;
      let runs;
      let sentences;
      try {
        runs = parseInline(content, inlineCtx);
        const attached = attachSentences(runs);
        runs = attached.runs;
        sentences = attached.sentences;
      } catch (error) {
        warn(`段落解析失败: ${error && error.message ? error.message : error}`);
        runs = [{ k: 'raw', v: content.slice(0, 4000) }];
        sentences = [];
      }
      if (runs.length === 0) continue;
      const loc = lineMap.loc(a);
      const block = {
        t: 'p',
        id: nextId('p'),
        sectionId: sectionId(),
        file: loc.file,
        line: loc.line,
        runs,
        sentences,
      };
      if (captureParagraph) {
        // Prefer the author's macro spelling only for a complete, verified paragraph.
        // Never reconstruct comments or neighbouring material into a model request.
        let snippet = content;
        const last = lineMap.loc(b - 1);
        if (macros.size && last.file === loc.file && last.line >= loc.line &&
            last.line - loc.line < 512 && last.line - loc.line === content.split('\n').length - 1) {
          const lines = rawSources.get(loc.file)?.slice(loc.line - 1, last.line);
          if (lines && lines.every(line => findCommentStart(line) < 0)) {
            const original = lines.join('\n').trim();
            if (original !== content && original.length <= 32000 &&
                lines.map(line => expandMacros(line, macros)).join('\n').trim() === content) snippet = original;
          }
        }
        captureParagraph({blockId:block.id,file:block.file,line:block.line,
          text:snippet,quote:runsToPlainText(runs),sectionPath:sectionStack.map(x=>x.section.title)});
      }
      if (noIndent) block.noIndent = true;
      if (opts.alignCenter) block.align = 'center';
      if (sectionStack.length > 0) sectionStack[sectionStack.length - 1].section.blocks.push(block);
      else rootBlocks.push(block);
    }
  }

  // --- headings -----------------------------------------------------------
  function handleSectionCommand(name, cmdStart, cmdEnd) {
    let pos = cmdEnd;
    const star = readStar(text, pos);
    pos = star.end;
    const opt = readOptionalArg(text, pos);
    if (opt.found) pos = opt.end;
    const titleArg = readArg(text, pos);
    if (titleArg.found) pos = titleArg.end;
    let pendingLabel = null;
    const look = skipSpaces(text, pos);
    if (text.startsWith('\\label', look)) {
      const labelArg = readArg(text, look + '\\label'.length);
      if (labelArg.found) {
        pendingLabel = labelArg.value.trim();
        pos = labelArg.end;
      }
    }
    const titleText = titleArg.found ? titleArg.value : '';
    const level = levels[name];
    const number = numbering.newSection(level, star.starred);
    const titleRuns = parseInline(titleText, inlineCtx);
    const loc = lineMap.loc(cmdStart);
    const section = {
      id: number ? `s${number}` : `su${++unnumberedSectionSeq}`,
      level,
      number,
      ...(name === 'paragraph' || name === 'subparagraph' ? { runIn: true } : {}),
      title: runsToPlainText(titleRuns),
      titleRuns,
      file: loc.file,
      line: loc.line,
      blocks: [],
      children: [],
    };
    if (pendingLabel) registerLabel(pendingLabel, 'section', section.number ?? '', section.id);
    while (sectionStack.length > 0 && sectionStack[sectionStack.length - 1].level >= level) {
      sectionStack.pop();
    }
    if (sectionStack.length > 0) sectionStack[sectionStack.length - 1].section.children.push(section);
    else sections.push(section);
    sectionStack.push({ section, level });
    return pos;
  }

  function handlePartCommand(cmdStart, cmdEnd) {
    let pos = cmdEnd;
    const star = readStar(text, pos);
    pos = star.end;
    const opt = readOptionalArg(text, pos);
    if (opt.found) pos = opt.end;
    const arg = readArg(text, pos);
    if (arg.found) pos = arg.end;
    const runs = parseInline(arg.found ? arg.value : '', inlineCtx);
    const attached = attachSentences(runs);
    const loc = lineMap.loc(cmdStart);
    const block = {
      t: 'heading',
      id: nextId('hd'),
      sectionId: sectionId(),
      file: loc.file,
      line: loc.line,
      level: 0,
      number: null,
      runs: attached.runs,
      sentences: attached.sentences,
    };
    pushBlock(block);
    return pos;
  }

  // --- display math -------------------------------------------------------
  function attachEquationSource(block, start, end) {
    const first = lineMap.loc(start);
    const last = lineMap.loc(end - 1);
    if (first.file !== last.file || !rawSources.has(first.file)) return;
    const raw = rawSources.get(first.file).slice(first.line - 1, last.endLine).join('\n');
    const masked = maskMathSourceComments(raw);
    const expected = text.slice(start, end);
    const matches = [];
    for (const candidate of masked.matchAll(/\\(?:begin\b|\[)|\$\$/g)) {
      const offset = candidate.index;
      const after = displayEquationEnd(masked, offset);
      if (after < 0) continue;
      const sourceLatex = raw.slice(offset, after);
      const expanded = readTexLogicalLines(sourceLatex, first.file)
        .map((entry) => expandMacros(entry.text, macros)).join('\n');
      if (expanded === expected) matches.push({ sourceLatex, offset });
    }
    if (matches.length !== 1) return;
    block.sourceLatex = matches[0].sourceLatex;
    block.line = first.line + raw.slice(0, matches[0].offset).split('\n').length - 1;
  }

  // --- environment handling ----------------------------------------------
  /** Parse the environment starting at the index right after `\begin`; returns its
   *  end position and the blocks it produced (caller decides where they belong). */
  function handleEnvironment(cmdStart, cmdEnd) {
    const arg = readArg(text, cmdEnd);
    if (!arg.found) return { endAfter: cmdEnd, blocks: [] };
    const envName = arg.value.trim();
    if (!envName) return { endAfter: arg.end, blocks: [] };
    const beginPos = cmdEnd;
    let pre;
    try {
      pre = consumeEnvPreamble(envName, text, arg.end, theoremDefs);
    } catch {
      pre = { contentStart: arg.end, args: {} };
    }
    const literal = isLiteralEnv(envName);
    const endInfo = literal
      ? findLiteralEnvironmentEnd(text, pre.contentStart, envName)
      : findEnvironmentEnd(text, pre.contentStart, envName);
    if (endInfo.unclosed) warn(`环境未闭合: ${envName}`);
    const loc = lineMap.loc(beginPos);
    const content = text.slice(pre.contentStart, endInfo.contentEnd);
    let blocks = [];
    try {
      const result = parseEnvironment({
        env: envName,
        content,
        args: pre.args,
        baseOffset: pre.contentStart,
        loc,
        unclosed: endInfo.unclosed,
      }, envCtx);
      blocks = result.blocks || [];
      const first = blocks[0];
      if (!endInfo.unclosed && blocks.length === 1 && first.file === loc.file && first.line === loc.line &&
          ['figure','table','algorithm','raw','eq'].includes(first.t)) {
        const last = lineMap.loc(endInfo.contentEnd);
        if (last.file === first.file && last.line >= first.line) first.endLine = last.line;
      }
      if (!endInfo.unclosed && blocks[0]?.t === 'eq') attachEquationSource(blocks[0], cmdStart, endInfo.endAfter);
      if (result.abstract?.blocks) addAbstract(result.abstract.blocks);
    } catch (error) {
      warn(`环境解析失败 ${envName}: ${error && error.message ? error.message : error}`);
      blocks = [{
        t: 'raw',
        id: nextId('raw'),
        sectionId: sectionId(),
        file: loc.file,
        line: loc.line,
        env: envName,
        text: content,
      }];
    }
    return { endAfter: endInfo.endAfter, blocks };
  }

  // --- the body scanner ---------------------------------------------------
  function parseRegion(startAbs, endAbs, options) {
    const opts = options || {};
    const allowSections = !!opts.allowSections;
    const collected = [];
    const begin = Math.max(0, startAbs);
    const end = Math.min(text.length, endAbs);
    let i = begin;
    let paraStart = begin;
    let depth = 0;

    /** flushParagraph pushes into the active section bucket; when parsing a nested
     *  region we lift the freshly produced blocks out into `collected` instead. */
    function flushParagraphIntoLocal(target, from, to, regionOptions) {
      const section = currentSection();
      const beforeRoot = rootBlocks.length;
      const beforeBlocks = section ? section.blocks.length : 0;
      flushParagraph(from, to, regionOptions);
      if (section) {
        const produced = section.blocks.splice(beforeBlocks);
        for (const block of produced) target.push(block);
      } else {
        const produced = rootBlocks.splice(beforeRoot);
        for (const block of produced) target.push(block);
      }
    }

    const emitBlocks = (blocks) => {
      for (const block of blocks) {
        if (!block.sectionId) block.sectionId = sectionId();
        if (allowSections) {
          if (sectionStack.length > 0) sectionStack[sectionStack.length - 1].section.blocks.push(block);
          else rootBlocks.push(block);
        } else {
          collected.push(block);
        }
      }
    };

    const collectFromFlush = (to) => {
      if (to <= paraStart) return;
      if (allowSections) flushParagraph(paraStart, to, opts);
      else flushParagraphIntoLocal(collected, paraStart, to, opts);
      paraStart = to;
    };

    while (i < end) {
      const ch = text[i];
      if (ch === '\\') {
        const cmd = readCommandName(text, i);
        const name = cmd.name;

        if (cmd.name === '(') {
          const close = text.indexOf('\\)', cmd.end);
          i = close < 0 ? end : close + 2;
          continue;
        }
        if (cmd.name === '[') {
          if (depth === 0) {
            const close = text.indexOf('\\]', cmd.end);
            collectFromFlush(i);
            if (close < 0) {
              warn('未闭合的 \\[ 数学环境');
              i = end;
              paraStart = i;
              continue;
            }
            const block = parseDisplayMathBlock({ content: text.slice(cmd.end, close), env: 'math', loc: lineMap.loc(i), ctx: envCtx });
            attachEquationSource(block, i, close + 2);
            emitBlocks([block]);
            i = close + 2;
            paraStart = i;
            continue;
          }
          const close = text.indexOf('\\]', cmd.end);
          i = close < 0 ? end : close + 2;
          continue;
        }

        if (depth === 0 && name === 'begin') {
          const envArg = readArg(text, cmd.end);
          if (envArg.found && /^CJK\*?$/.test(envArg.value.trim())) {
            const mapping = readOptionalArg(text, envArg.end);
            const encoding = readArg(text, mapping.found ? mapping.end : envArg.end);
            const family = readArg(text, encoding.end);
            if (encoding.found && family.found) {
              collectFromFlush(i);
              // The wrapper configures fonts and encoding; its body contains normal document structure.
              i = family.end;
              paraStart = i;
              continue;
            }
          }
          if (envArg.found && (envArg.value.trim() === 'frontmatter' || envArg.value.trim() === 'frontmatter*')) {
            collectFromFlush(i);
            const env = envArg.value.trim();
            const endInfo = findEnvironmentEnd(text, envArg.end, env);
            if (endInfo.unclosed) warn('环境未闭合: frontmatter');
            processFrontmatter(envArg.end, endInfo.contentEnd);
            i = endInfo.endAfter;
            paraStart = i;
            continue;
          }
          collectFromFlush(i);
          const result = handleEnvironment(i, cmd.end);
          emitBlocks(result.blocks);
          i = result.endAfter;
          paraStart = i;
          continue;
        }
        if (depth === 0 && name === 'end') {
          collectFromFlush(i);
          const arg = readArg(text, cmd.end);
          i = arg.found ? arg.end : cmd.end;
          paraStart = i;
          continue;
        }
        if (depth === 0 && name === '$') {
          // escaped dollar: skip both chars (handled by depth-free branch below)
          i = cmd.end;
          continue;
        }
        if (depth === 0 && (name === 'title' || name === 'author' || name === 'affiliation' || name === 'date' || name === 'journal' ||
          keywordEnvironments.has(name.toLowerCase()) || /^(?:zh|cn|c|chinese|en|e|english)title$/i.test(name) ||
          name === 'cortext' || name === 'fntext' || name === 'tnotetext')) {
          collectFromFlush(i);
          const after = consumeMetaCommand(name, cmd.end);
          i = after > cmd.end ? after : cmd.end;
          paraStart = i;
          continue;
        }
        if (depth === 0 && (name === 'appendix' || name === 'appendix*')) {
          collectFromFlush(i);
          numbering.startAppendix();
          i = cmd.end;
          paraStart = i;
          continue;
        }
        if (depth === 0 && classUses && /^(?:front|main|back)matter$/.test(name)) {
          collectFromFlush(i);
          numbering.setMainMatter(name === 'mainmatter');
          i = cmd.end;
          paraStart = i;
          continue;
        }
        if (depth === 0 && name === 'maketitle') {
          collectFromFlush(i);
          meta.maketitle = true;
          i = cmd.end;
          paraStart = i;
          continue;
        }
        if (depth === 0 && name === 'bibliographystyle') {
          const arg = readArg(text, cmd.end);
          if (arg.found) {
            bibStyle = arg.value.trim();
            i = arg.end;
          } else {
            i = cmd.end;
          }
          continue;
        }
        if (depth === 0 && (name === 'bibliography' || name === 'printbibliography')) {
          collectFromFlush(i);
          const arg = readArg(text, cmd.end);
          if (name === 'bibliography' && arg.found) {
            for (const entry of arg.value.split(',')) {
              const trimmed = entry.trim();
              if (trimmed && !bibRequests.includes(trimmed)) bibRequests.push(trimmed);
            }
          }
          // The references section itself: emit a placeholder block that is filled
          // after the .bib files have been read (project I/O is async).
          const loc = lineMap.loc(i);
          emitBlocks([{
            t: 'bibliography',
            id: nextId('bib'),
            sectionId: sectionId(),
            line: loc.line,
            items: [],
          }]);
          i = arg.found ? arg.end : cmd.end;
          paraStart = i;
          continue;
        }
        if (depth === 0 && (name === 'newcommand' || name === 'renewcommand' || name === 'providecommand' || name === 'def' || name === 'DeclareMathOperator' || name === 'newtheorem')) {
          // Definitions are normally stripped during macro expansion; drop leftovers.
          i = skipCommandDefinition(text, i);
          continue;
        }
        if (depth === 0 && levels[name]) {
          collectFromFlush(i);
          const endAfter = handleSectionCommand(name, i, cmd.end);
          i = endAfter;
          paraStart = i;
          continue;
        }
        if (depth === 0 && name === 'part') {
          collectFromFlush(i);
          const endAfter = handlePartCommand(i, cmd.end);
          i = endAfter;
          paraStart = i;
          continue;
        }
        if (depth === 0 && name === 'setcounter') {
          const counter = readArg(text, cmd.end);
          if (counter.value.trim() === 'secnumdepth') {
            const value = readArg(text, counter.end);
            if (value.found) numbering.setSectionNumberDepth(value.value);
          }
        }
        if (depth === 0 && (name === 'documentclass' || name === 'usepackage' || name === 'setcounter' || name === 'numberwithin')) {
          i = skipCommandArguments(text, cmd.end);
          continue;
        }
        i = cmd.end;
        continue;
      }

      if (ch === '{') {
        depth += 1;
        i += 1;
        continue;
      }
      if (ch === '}') {
        depth = Math.max(0, depth - 1);
        i += 1;
        continue;
      }

      if (ch === '$') {
        if (depth === 0 && text[i + 1] === '$') {
          const close = text.indexOf('$$', i + 2);
          collectFromFlush(i);
          if (close < 0) {
            warn('未闭合的 $$ 数学环境');
            i = end;
            paraStart = i;
            continue;
          }
          const block = parseDisplayMathBlock({ content: text.slice(i + 2, close), env: 'displaymath', loc: lineMap.loc(i), ctx: envCtx });
          attachEquationSource(block, i, close + 2);
          emitBlocks([block]);
          i = close + 2;
          paraStart = i;
          continue;
        }
        const close = findInlineMathEnd(text, i + 1);
        i = close < 0 ? i + 1 : close + 1;
        continue;
      }

      if (ch === '\n' && depth === 0) {
        const blank = blankLineLengthAt(i, end);
        if (blank > 0) {
          collectFromFlush(i);
          i += blank;
          paraStart = i;
          continue;
        }
      }
      i += 1;
    }
    collectFromFlush(end);
    return collected;
  }

  function findInlineMathEnd(source, from) {
    let pos = from;
    while (pos < source.length) {
      if (source[pos] === '\\') {
        pos += 2;
        continue;
      }
      if (source[pos] === '$') return pos;
      pos += 1;
    }
    return -1;
  }

  // --- run the top-level scan --------------------------------------------
  parseRegion(0, text.length, { allowSections: true });

  // --- metadata -----------------------------------------------------------
  // Frontmatter commands fill meta during the scan; fall back to preamble metadata.
  if (meta.title.length === 0 && preamble.title) {
    meta.title = parseInline(safeExpand(preamble.title), inlineCtx);
  }
  if (meta.date.length === 0 && preamble.date) {
    meta.date = parseInline(safeExpand(preamble.date), inlineCtx);
  }
  if (meta.journal.length === 0 && preamble.journal) {
    meta.journal = parseInline(safeExpand(preamble.journal), inlineCtx);
  }
  if (meta.keywords === null && keywordsRaw) {
    meta.keywords = parseInline(safeExpand(keywordsRaw), inlineCtx);
  }
  finalizeMetadata();

  function safeExpand(value) {
    try {
      return expandMacros(String(value || ''), macros);
    } catch {
      return String(value || '');
    }
  }

  // --- bibliography -------------------------------------------------------
  // The final reference list is assembled (async) in parseDocument: a
  // thebibliography environment provides rendered items directly, while
  // \bibliography{...} names .bib files that still have to be read. `.bbl`
  // items are a fallback when the .bib file is absent.
  const bibSource = {
    envItems: bibItems,
    bblItems,
    requests: bibRequests.slice(),
    style: bibStyle || null,
  };

  // --- stats --------------------------------------------------------------
  let blockCount = 0;
  let sentenceCount = 0;
  let equationCount = 0;
  let sectionCount = 0;

  function countBlock(block) {
    if (!block || typeof block !== 'object') return;
    blockCount += 1;
    if (Array.isArray(block.sentences)) sentenceCount += block.sentences.length;
    if (Array.isArray(block.captionSentences)) sentenceCount += block.captionSentences.length;
    if (block.t === 'eq' && Array.isArray(block.items)) equationCount += block.items.length;
    if (block.t === 'list' && Array.isArray(block.items)) {
      for (const item of block.items) {
        if (Array.isArray(item.sentences)) sentenceCount += item.sentences.length;
        if (Array.isArray(item.blocks)) for (const child of item.blocks) countBlock(child);
      }
    }
    if (block.t === 'theorem' && Array.isArray(block.blocks)) {
      for (const child of block.blocks) countBlock(child);
    }
  }

  function countSection(section) {
    sectionCount += 1;
    for (const block of section.blocks) countBlock(block);
    for (const child of section.children) countSection(child);
  }

  for (const block of rootBlocks) countBlock(block);
  for (const section of sections) countSection(section);
  if (meta.abstract) {
    for (const block of meta.abstract.blocks) countBlock(block);
  }

  return {
    usesChapter: classUses,
    meta,
    rootBlocks,
    sections,
    labels,
    bibSource,
    stats: {
      blocks: blockCount,
      sentences: sentenceCount,
      equations: equationCount,
      sections: sectionCount,
    },
  };
}

function findLiteralEnvironmentEnd(text, contentStart, envName) {
  const needle = `\\end{${envName}}`;
  const idx = text.indexOf(needle, contentStart);
  if (idx < 0) return { contentEnd: text.length, endAfter: text.length, unclosed: true };
  return { contentEnd: idx, endAfter: idx + needle.length, unclosed: false };
}

/** Skip a definition command and its arguments (used only for leftover defs). */
function skipCommandDefinition(text, i) {
  const cmd = readCommandName(text, i);
  let pos = cmd.end;
  const star = readStar(text, pos);
  pos = star.end;
  // Optional star/name/optional-arg/body groups (bounded).
  for (let k = 0; k < 6; k += 1) {
    const opt = readOptionalArg(text, pos);
    if (opt.found) {
      pos = opt.end;
      continue;
    }
    const req = readArg(text, pos);
    if (req.found) {
      pos = req.end;
      continue;
    }
    break;
  }
  return Math.max(pos, cmd.end);
}

/** Skip up to two argument groups of an ignored preamble-like command. */
function skipCommandArguments(text, i) {
  let pos = i;
  for (let k = 0; k < 2; k += 1) {
    const opt = readOptionalArg(text, pos);
    if (opt.found) {
      pos = opt.end;
      continue;
    }
    const req = readArg(text, pos);
    if (req.found) {
      pos = req.end;
      continue;
    }
    break;
  }
  return pos;
}

// ---------------------------------------------------------------------------
// Deferred reference resolution
// ---------------------------------------------------------------------------

function resolveReferences(doc, ctx) {
  const labels = ctx.labels || {};
  const bib = ctx.bib;
  const warnings = ctx.warnings || [];
  const bibNumbers = new Map();
  const bibNumbersLower = new Map();
  if (bib && Array.isArray(bib.items)) {
    for (const item of bib.items) {
      bibNumbers.set(item.key, item.number);
      const lk = String(item.key || '').toLowerCase();
      if (lk && !bibNumbersLower.has(lk)) bibNumbersLower.set(lk, item.number);
    }
  }

  function warn(message) {
    const value = String(message || '');
    if (!warnings.includes(value)) warnings.push(value);
  }

  function resolveRun(run) {
    if (!run || typeof run !== 'object') return;
    if (run.k === 'ref') {
      const entry = labels[run.label];
      if (!entry || entry.number === '' || entry.number === null || entry.number === undefined) {
        run.text = '??';
        warn(`未找到引用标签: ${run.label || '(empty)'}`);
        return;
      }
      run.text = run.kind === 'eqref' ? `(${entry.number})` : String(entry.number);
      return;
    }
    if (run.k === 'cite') {
      const keys = Array.isArray(run.keys) ? run.keys : [];
      const numbers = [];
      for (const key of keys) {
        const number = bibNumbers.has(key) ? bibNumbers.get(key) : bibNumbersLower.get(String(key || '').toLowerCase());
        if (number === undefined) {
          warn(`未找到参考文献: ${key}`);
          numbers.push('??');
        } else {
          numbers.push(String(number));
        }
      }
      run.text = keys.length > 0 ? `[${numbers.join(', ')}]` : '[?]';
      return;
    }
    if (Array.isArray(run.children)) {
      for (const child of run.children) resolveRun(child);
    }
  }

  function resolveRuns(runs) {
    if (!Array.isArray(runs)) return;
    for (const run of runs) resolveRun(run);
  }

  function resolveBlocks(blocks) {
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (!block || typeof block !== 'object') continue;
      walkBlockRuns(block, resolveRuns);
    }
  }

  if (doc.meta) {
    for (const key of ['title', 'author', 'date', 'keywords']) {
      if (Array.isArray(doc.meta[key])) resolveRuns(doc.meta[key]);
    }
    if (doc.meta.abstract) {
      resolveRuns(doc.meta.abstract.titleRuns);
      resolveBlocks(doc.meta.abstract.blocks);
    }
  }
  resolveBlocks(doc.rootBlocks);
  const visitSection = (section) => {
    if (!section) return;
    resolveRuns(section.titleRuns);
    resolveBlocks(section.blocks);
    for (const child of section.children || []) visitSection(child);
  };
  for (const section of doc.sections || []) visitSection(section);
}

export { readTexLogicalLines, splitPreamble, dedupeWarnings };
