import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { paperThinkHome } from './settings.js';
import { decodeSource, readSourceText } from './latex/source-encoding.js';

const run = promisify(execFile);
const engineFlags = { pdflatex: '-pdf', xelatex: '-pdfxe', lualatex: '-pdflua' };
const engines = new Set(['auto', ...Object.keys(engineFlags)]);
const cacheLimit = 8;
const generated = /\.(?:aux|log|bbl|blg|toc|fls|fdb_latexmk|out|xdv|spl)$/i;

function inside(root, file) {
  const rel = path.relative(root, file);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

async function fileStamp(file) {
  const stat = await fs.stat(file).catch(() => null);
  return stat?.isFile() ? stat.mtimeMs + ':' + stat.ctimeMs + ':' + stat.size : '';
}

async function hashFile(file, normalizeLineEndings = false) {
  // latexmk records MD5 digests of the files it actually read.
  const hash = createHash('md5');
  let carry = '';
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    size += chunk.length;
    if (!normalizeLineEndings) {
      hash.update(chunk);
      continue;
    }
    const text = carry + chunk.toString('latin1');
    carry = text.endsWith('\r') ? '\r' : '';
    hash.update((carry ? text.slice(0, -1) : text).replaceAll('\r\n', '\n'), 'latin1');
  }
  if (carry) hash.update(carry);
  return { digest: hash.digest('hex'), size };
}

async function inputStamp(files, known) {
  const hashes = await Promise.all(files.map(async (file) => {
    const stamp = await fileStamp(file);
    if (!stamp) return '';
    const cached = known.get(file);
    if (cached?.stamp === stamp) return cached.hash;
    const hash = await hashFile(file).then(value => value.digest).catch(() => '');
    if (hash) known.set(file, { stamp, hash });
    return hash;
  }));
  return JSON.stringify(hashes);
}

async function selectEngine(root, source) {
  const text = await readSourceText(source);
  const directive = /^\s*%\s*!\s*TeX\s+(?:TS-)?program\s*=\s*(pdfLaTeX|XeLaTeX|LuaLaTeX)\b/im.exec(text);
  if (directive) return directive[1].toLowerCase();
  const recipe = /^\s*%\s*!\s*LW\s+recipe\s*=\s*[^\r\n]*?\b(pdfLaTeX|XeLaTeX|LuaLaTeX)\b/im.exec(text);
  if (recipe) return recipe[1].toLowerCase();

  const pending = [{ file: source, text: text.split(/\\begin\s*\{document\}/, 1)[0] }];
  const seen = new Set([source]);
  let prefersUnicode = false;
  let prefersPdf = /\\begin\s*\{CJK\*?\}\s*(?:\[[^\]]*\]\s*)?\{(?:GBK|GB2312)\}/i.test(text.replace(/(?<!\\)%[^\r\n]*/g, ''));
  let declaresXe = false;
  let declaresLua = false;
  for (let i = 0; i < pending.length && i < 50; i++) {
    const entry = pending[i];
    const preamble = entry.text.replace(/(?<!\\)%[^\r\n]*/g, '');
    declaresXe ||= /\\(?:RequireXeTeX|ifXeTeX)\b/i.test(preamble);
    declaresLua ||= /\\(?:RequireLuaTeX|ifLuaTeX|directlua)\b/i.test(preamble);
    prefersPdf ||= /\[(?:[^\]]*,)?\s*GBK\b/i.test(preamble);
    const imports = /\\(documentclass|LoadClass(?:WithOptions)?|usepackage|RequirePackage(?:WithOptions)?|input)\b(?:\s*\[[^\]]*\])?\s*\{([^{}]+)\}/g;
    for (const [, command, names] of preamble.matchAll(imports)) {
      const ext = command === 'input' ? '.tex' : /class/i.test(command) ? '.cls' : '.sty';
      for (const name of names.split(',').map(v => v.trim()).filter(Boolean)) {
        prefersUnicode ||= /^(?:ctex(?:art|rep|book|beamer)?|fontspec|xecjk|unicode-math)$/i.test(name);
        if (pending.length >= 50 || !/^[^\\:{}\0]+$/.test(name) || path.isAbsolute(name)) continue;
        const filename = path.extname(name) ? name : name + ext;
        for (const base of new Set([path.dirname(entry.file), path.dirname(source), root])) {
          const candidate = path.resolve(base, filename);
          if (!inside(root, candidate)) continue;
          const file = await fs.realpath(candidate).catch(() => null);
          if (!file || !inside(root, file)) continue;
          if (seen.has(file)) break;
          seen.add(file);
          const dependency = await readSourceText(file).catch(() => null);
          if (dependency !== null) pending.push({ file, text: dependency });
          break;
        }
      }
    }
  }
  if (declaresLua && !declaresXe) return 'lualatex';
  if (declaresXe && !declaresLua) return 'xelatex';
  const log = await fs.readFile(source.replace(/\.tex$/i, '.log'), 'utf8').catch(() => '');
  if (/^This is Lua(?:HB)?TeX\b/.test(log)) return 'lualatex';
  if (/^This is XeTeX\b/.test(log)) return 'xelatex';
  if (/^This is pdfTeX\b/.test(log) || prefersPdf) return 'pdflatex';
  return prefersUnicode ? 'xelatex' : 'pdflatex';
}

async function recordedInputs(source, recorder, root) {
  const read = (file) => fs.readFile(file, 'utf8').catch(() => '');
  const [contents, database] = await Promise.all([read(recorder), read(recorder.replace(/\.fls$/, '.fdb_latexmk'))]);
  const cwd = path.dirname(source);
  const hashes = new Map([[source, null]]);
  const sizes = new Map();
  const output = source.replace(/\.tex$/i, '.pdf');
  function resolveInput(input) {
    const file = path.resolve(cwd, input);
    return inside(root, file) && file !== output && !generated.test(file) ? file : null;
  }
  for (const line of contents.split(/\r?\n/)) {
    if (!line.startsWith('INPUT ')) continue;
    const file = resolveInput(line.slice(6).trim());
    if (file) hashes.set(file, null);
  }
  // BibTeX and Biber use separate recorders. latexmk tracks their inputs too.
  for (const match of database.matchAll(/^ {2,}"([^"]+)"\s+(\S+)\s+(\d+)\s+([a-f\d]{32})/gim)) {
    const file = resolveInput(match[1]);
    if (!file) continue;
    hashes.set(file, match[2] === '0' ? '' : match[4]);
    sizes.set(file, Number(match[3]));
  }
  return { inputs: [...hashes.keys()].sort(), hashes, sizes, database };
}

async function recordedMismatch(record, stamp, requireHashes = false) {
  const current = JSON.parse(stamp);
  for (const [index, file] of record.inputs.entries()) {
    const previous = record.hashes.get(file);
    if (previous === current[index] || (previous === null && (!requireHashes || !current[index]))) continue;
    if (process.platform !== 'win32' || !previous || !current[index]) return true;
    // Windows latexmk can hash through a handle that translates CRLF to LF,
    // including for graphics. The recorded raw size must still match.
    const normalized = await hashFile(file, true).catch(() => null);
    if (normalized?.size !== record.sizes.get(file) || normalized?.digest !== previous) return true;
  }
  return false;
}

function compilerOutput(value) {
  if (!Buffer.isBuffer(value)) return value || '';
  // Perl and the TeX engine may use different encodings in the same Windows stream.
  return value.toString('latin1').split('\n').map(line => {
    const bytes = Buffer.from(line, 'latin1');
    try { return decodeSource(bytes).text; }
    catch { return bytes.toString('utf8'); }
  }).join('\n');
}

function missingInputs(root, source, diagnostics) {
  const paths = new Set();
  const reports = /(?:Missing input file\s+['`]|(?:LaTeX|Package [\w-]+) Error: File\s+['`]|I can't find file\s+['`])([^\r\n'`]+)['`]/gi;
  for (const [, name] of diagnostics.matchAll(reports)) {
    const extensions = path.extname(name) ? [''] : ['', '.tex', '.sty', '.cls', '.bib', '.pdf', '.png', '.jpg', '.jpeg', '.eps'];
    for (const ext of extensions) {
      const file = path.resolve(path.dirname(source), name + ext);
      if (inside(root, file) && !generated.test(file)) paths.add(file);
    }
  }
  return paths;
}

function compileError(error, engine, diagnostics = '') {
  const missing = error.code === 'ENOENT';
  const fatal = diagnostics.match(/^.*?:\d+: (?:Bad character code \((\d+)\)|.+)(?:\r?\n[^\r\n]*){0,4}/m);
  return {
    code: missing ? 'toolchain' : error.killed ? 'timeout' :
      engine === 'pdflatex' && Number(fatal?.[1]) > 255 ? 'unicodeEngine' : 'compile',
    detail: [fatal?.[0], diagnostics.slice(-6200)].filter(Boolean).join('\n\n') || String(error.message || ''),
  };
}

// SyncTeX horizontal boxes use scaled TeX points from the top left of the sheet.
// Keep only outer lines from project sources, never the text or absolute paths.
async function readBoxes(root, source, pdf) {
  const sidecar = await fs.realpath(pdf.replace(/\.pdf$/i, '.synctex.gz'));
  if (path.dirname(sidecar) !== path.dirname(pdf) || (await fs.stat(sidecar)).size > 8e6) return [];
  const data = await promisify(gunzip)(await fs.readFile(sidecar), {maxOutputLength:32e6});
  const text = data.toString();
  if (!/Magnification:1000\r?\nUnit:1\r?\nX Offset:0\r?\nY Offset:0\r?\n/.test(text)) return [];
  const files = new Map(), boxes = [];
  let page = 0, depth = 0;
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    if (line.startsWith('Input:')) {
      const input = /^Input:(\d+):(.+\.tex)$/i.exec(line);
      if (!input) continue;
      const file = path.resolve(path.dirname(source),input[2]);
      if (inside(root,file)) files.set(input[1],path.relative(root,file).split(path.sep).join('/'));
    } else if (line[0] === '{') {
      page = Number(line.slice(1));
      depth = 0;
    } else if (line[0] === '}') page = 0;
    else if (line[0] === ')') depth = Math.max(0,depth-1);
    else if (line[0] === '(' && depth++ === 0 && page) {
      const match = /^\((\d+),(\d+):(-?\d+),(-?\d+):(\d+),(\d+),(\d+)$/.exec(line);
      if (!match || !files.has(match[1])) continue;
      const [x,y,w,h,d] = match.slice(3).map(n=>Number(n)*72/72.27/65536);
      if (w < 6 || h+d < 2) continue;
      boxes.push([files.get(match[1]),Number(match[2]),page,x,y-h,x+w,y+d]);
      if (boxes.length > 30000) return [];
    }
  }
  return boxes;
}

export function compiledRegion(boxes, {file, line, endLine}) {
  const rows = boxes.filter(b=>b[0]===file && b[1]>=line && b[1]<=endLine);
  if (!rows.length || rows.length>400 || rows.some(b=>b[2]!==rows[0][2])) return null;
  rows.sort((a,b)=>a[4]-b[4]);
  let [, , page, left, top, right, bottom] = rows[0];
  for (const b of rows) {
    // Reject disconnected columns, neighbouring text and split floats.
    if (b[4]-bottom>24 || b[3]>=right || b[5]<=left) return null;
    left=Math.min(left,b[3]); right=Math.max(right,b[5]); bottom=Math.max(bottom,b[6]);
  }
  return {page,left,top,right,bottom};
}

export function createPdfPreview() {
  const jobs = new Map();
  const files = new Map();
  const lifetime = new AbortController();
  let directory;

  function tempDirectory() {
    return (directory ||= fs.mkdtemp(path.join(os.tmpdir(), 'paperthink-pdf-')));
  }

  function cacheBase(source, engine) {
    const key = createHash('sha256').update(source).digest('hex');
    return path.join(paperThinkHome(), 'pdf-preview', 'v1-' + key + '-' + engine);
  }

  function dropFile(result) {
    if (!result) return;
    const file = files.get(result.id);
    files.delete(result.id);
    if (file?.temporary) void fs.unlink(file.path).catch(() => {});
  }

  function publish(job, filePath, engine, temporary, boxes = []) {
    job.boxes = boxes;
    dropFile(job.previous);
    job.previous = job.result;
    const id = randomUUID();
    files.set(id, { path: filePath, temporary });
    job.result = { url: '/paperread/pdf-preview/' + id + '.pdf', engine, id };
  }

  async function snapshot(pdf) {
    const file = path.join(await tempDirectory(), randomUUID() + '.pdf');
    await fs.copyFile(pdf, file);
    return file;
  }

  async function restoreCache(root, source, job) {
    let file;
    try {
      const key = cacheBase(source, job.engine);
      const saved = JSON.parse(await fs.readFile(key + '.json', 'utf8'));
      if (!Array.isArray(saved.inputs) || !saved.inputs.includes(source) ||
          !saved.inputs.every(input => typeof input === 'string' && inside(root, input))) return false;
      if (await inputStamp(saved.inputs, job.hashes) !== saved.stamp) return false;
      file = await snapshot(key + '.pdf');
      if ((await hashFile(file)).digest !== saved.pdfHash) return false;
      publish(job, file, job.engine, true, Array.isArray(saved.boxes) ? saved.boxes : []);
      file = null;
      job.inputs = saved.inputs;
      job.stamp = saved.stamp;
      return true;
    } catch {
      return false;
    } finally {
      if (file) await fs.unlink(file).catch(() => {});
    }
  }

  async function storeCache(source, job, pdf) {
    const key = cacheBase(source, job.engine);
    const tmp = key + '.' + randomUUID();
    try {
      await fs.mkdir(path.dirname(key), { recursive: true });
      const { digest: pdfHash } = await hashFile(pdf);
      await fs.copyFile(pdf, tmp + '.pdf');
      await fs.writeFile(tmp + '.json', JSON.stringify({ inputs: job.inputs, stamp: job.stamp, pdfHash, boxes: job.boxes }));
      await fs.rename(tmp + '.pdf', key + '.pdf');
      await fs.rename(tmp + '.json', key + '.json');
    } finally {
      await Promise.allSettled(['.pdf', '.json'].map(ext => fs.unlink(tmp + ext)));
    }
  }

  async function existingPreview(root, source, job, sibling) {
    if (!sibling) return false;
    const record = await recordedInputs(source, source.replace(/\.tex$/i, '.fls'), root);
    // An existing PDF is reusable only when latexmk recorded a successful
    // build with this engine and its input digests still match the project.
    const rules = record.database.split(/\r?\n/).filter(line => line.startsWith('["'));
    if (rules.some(rule => !/\s0\s*$/.test(rule))) return false;
    const rule = rules.find(line => line.startsWith('["' + job.engine + '"] '));
    const started = Number(rule?.match(/^\["[^"]+"\]\s+(\S+)/)?.[1]) * 1000;
    const ended = Number(rule?.match(/\s+(\S+)\s+0\s*$/)?.[1]) * 1000;
    const pdfTime = Number((await fileStamp(sibling)).split(':', 1)[0]);
    if (!started || !ended || pdfTime < started - 1000 || pdfTime > ended + 5000 || !record.hashes.get(source)) return false;
    const stamp = await inputStamp(record.inputs, job.hashes);
    if (await recordedMismatch(record, stamp, true)) return false;
    const boxes = await readBoxes(root,source,sibling).catch(()=>[]);
    publish(job, await snapshot(sibling), job.engine, true, boxes);
    job.inputs = record.inputs;
    job.stamp = stamp;
    return true;
  }

  async function compile(root, source, job, originalStamp) {
    const base = path.basename(source, path.extname(source));
    const tempRoot = await tempDirectory();
    const work = await fs.mkdtemp(path.join(tempRoot, 'build-'));
    const previousInputs = job.inputs;
    try {
      await run('latexmk', [
        '-norc', engineFlags[job.engine],
        '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', '-recorder',
        '-latexoption=-no-shell-escape', '-synctex=1', '-outdir=' + work,
        './' + path.basename(source),
      ], {
        cwd: path.dirname(source), windowsHide: true, timeout: 180000, maxBuffer: 8 * 1024 * 1024, encoding: 'buffer',
        env: { ...process.env, openout_any: 'p' }, signal: lifetime.signal,
      });
      const output = path.join(work, base + '.pdf');
      const pdf = await snapshot(output);
      const record = await recordedInputs(source, path.join(work, base + '.fls'), root);
      const unchanged = await inputStamp(previousInputs, job.hashes) === originalStamp;
      const stamp = await inputStamp(record.inputs, job.hashes);
      job.inputs = record.inputs;
      publish(job, pdf, job.engine, true, await readBoxes(root,source,output).catch(()=>[]));
      job.stamp = unchanged && !(await recordedMismatch(record, stamp)) ? stamp : '';
      if (job.stamp) await storeCache(source, job, pdf).catch(() => {});
    } catch (error) {
      const diagnostics = [error.stdout, error.stderr].map(compilerOutput).filter(Boolean).join('\n');
      job.error = compileError(error, job.engine, diagnostics);
      const record = await recordedInputs(source, path.join(work, base + '.fls'), root);
      const log = await readSourceText(path.join(work, base + '.log')).catch(() => '');
      const missing = missingInputs(root, source, log + '\n' + diagnostics);
      const unchanged = await inputStamp(previousInputs, job.hashes) === originalStamp;
      job.inputs = [...new Set([...previousInputs, ...record.inputs, ...missing])].sort();
      const failedStamp = await inputStamp(job.inputs, job.hashes);
      // The user can restore a missing dependency while latexmk is exiting.
      const failedHashes = JSON.parse(failedStamp);
      const restored = job.inputs.some((file, index) => missing.has(file) && !previousInputs.includes(file) && failedHashes[index]);
      job.stamp = unchanged && !restored ? failedStamp : '';
    } finally {
      if (path.dirname(work) === tempRoot) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function refresh(root, source, job, requested, force, cachedOnly) {
    let engine = requested;
    if (engine === 'auto') {
      const key = await inputStamp(job.inputs, job.hashes) + '|' + await fileStamp(source.replace(/\.tex$/i, '.log'));
      if (job.auto?.key !== key) job.auto = { key, engine: await selectEngine(root, source) };
      engine = job.auto.engine;
    }
    const stamp = await inputStamp(job.inputs, job.hashes);
    if (!force && job.engine === engine && job.stamp === stamp) return;
    job.engine = engine;
    job.error = null;

    const sibling = await fs.realpath(source.replace(/\.tex$/i, '.pdf')).catch(() => null);
    const existing = sibling && inside(root, sibling) ? sibling : null;
    // Prefer an indexed cache over a sibling PDF without source coordinates.
    if (!force && (await restoreCache(root, source, job) || await existingPreview(root, source, job, existing))) return;
    if (cachedOnly) {
      job.stamp = '';
      return;
    }
    if (existing && !job.result) publish(job, existing, null, false);

    job.running = true;
    job.stamp = stamp;
    job.task = compile(root, source, job, stamp).catch((error) => {
      job.error = compileError(error, job.engine);
    }).finally(() => { job.running = false; job.task = null; });
  }

  async function status(root, { relPath, engine = 'auto', force = false, region }) {
    if (!engines.has(engine) || typeof relPath !== 'string' || !/\.tex$/i.test(relPath)) {
      throw Object.assign(Error('Invalid PDF preview target.'), { code: 'PREVIEW_TARGET' });
    }
    const absolute = path.resolve(root, relPath);
    const source = inside(root, absolute) && await fs.realpath(absolute).catch(() => null);
    if (!source || !inside(root, source)) {
      throw Object.assign(Error('LaTeX source was not found in the open project.'), { code: 'PREVIEW_TARGET' });
    }
    let job = jobs.get(source);
    if (!job) {
      job = { inputs: [source], hashes: new Map(), stamp: '', engine: '', running: false, result: null, error: null };
      jobs.set(source, job);
    }
    job.usedAt = Date.now();
    // Share concurrent checks, but revalidate even an immediate edit.
    let checked = false;
    while (job.checking) {
      checked = region && job.checkingEngine === engine;
      await job.checking;
    }
    if (!lifetime.signal.aborted && !job.running && !checked) {
      job.checkingEngine = engine;
      job.checking = refresh(root, source, job, engine, force === true, !!region).finally(() => { job.checking = null; });
      await job.checking;
    }
    if (jobs.size > cacheLimit) {
      const inactive = [...jobs].filter(([key, item]) => key !== source && !item.running && !item.checking);
      inactive.sort((a, b) => a[1].usedAt - b[1].usedAt);
      const oldest = inactive[0];
      if (oldest) {
        dropFile(oldest[1].previous);
        dropFile(oldest[1].result);
        jobs.delete(oldest[0]);
      }
    }
    if (region) {
      const box = !job.running && job.stamp && !job.error && job.result && compiledRegion(job.boxes,region);
      return box ? {box, url:job.result.url} : {box:null};
    }
    return { building: job.running, result: job.result, error: job.error, engine: job.engine };
  }

  async function close() {
    lifetime.abort();
    await Promise.allSettled([...jobs.values()].map(({ checking }) => checking));
    await Promise.allSettled([...jobs.values()].map(({ task }) => task));
    const root = await directory?.catch(() => null);
    if (root && path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('paperthink-pdf-')) {
      await fs.rm(root, { recursive: true, force: true }).catch(() => {});
    }
  }

  return { status, file: (id) => files.get(id)?.path, close };
}
