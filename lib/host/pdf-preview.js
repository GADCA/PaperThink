import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { paperThinkHome } from './settings.js';

const run = promisify(execFile);
const engines = new Set(['auto', 'pdflatex', 'xelatex']);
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

async function selectEngine(source, requested) {
  if (requested !== 'auto') return requested;
  const text = await fs.readFile(source, 'utf8');
  const directive = /^\s*%\s*!\s*TeX\s+(?:TS-)?program\s*=\s*(pdfLaTeX|XeLaTeX)\b/im.exec(text);
  if (directive) return directive[1].toLowerCase();
  const recipe = /^\s*%\s*!\s*LW\s+recipe\s*=\s*[^\r\n]*?\b(pdfLaTeX|XeLaTeX)\b/im.exec(text);
  if (recipe) return recipe[1].toLowerCase();
  const preamble = text.split(/\\begin\s*\{document\}/, 1)[0];
  if (/\\(?:usepackage|RequirePackage)(?:\s*\[[^\]]*\])?\s*\{[^}]*(?:fontspec|xeCJK|unicode-math|ctex)[^}]*\}|\\documentclass(?:\[[^\]]*\])?\{ctex/i.test(preamble)) {
    return 'xelatex';
  }
  const log = await fs.readFile(source.replace(/\.tex$/i, '.log'), 'utf8').catch(() => '');
  return /^This is XeTeX\b/.test(log) ? 'xelatex' : 'pdflatex';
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

function compileError(error, engine) {
  const missing = error.code === 'ENOENT';
  const diagnostics = [error.stdout, error.stderr].filter(Boolean).join('\n');
  const fatal = diagnostics.match(/^.*?:\d+: (?:Bad character code \((\d+)\)|.+)(?:\r?\n[^\r\n]*){0,4}/m);
  return {
    code: missing ? 'toolchain' : error.killed ? 'timeout' :
      engine === 'pdflatex' && Number(fatal?.[1]) > 255 ? 'unicodeEngine' : 'compile',
    detail: [fatal?.[0], diagnostics.slice(-6200)].filter(Boolean).join('\n\n') || String(error.message || ''),
  };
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

  function publish(job, filePath, engine, temporary) {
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
      publish(job, file, job.engine, true);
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
      await fs.writeFile(tmp + '.json', JSON.stringify({ inputs: job.inputs, stamp: job.stamp, pdfHash }));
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
    publish(job, await snapshot(sibling), job.engine, true);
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
        '-norc', job.engine === 'xelatex' ? '-pdfxe' : '-pdf',
        '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', '-recorder',
        '-latexoption=-no-shell-escape', '-outdir=' + work,
        './' + path.basename(source),
      ], {
        cwd: path.dirname(source), windowsHide: true, timeout: 180000, maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, openout_any: 'p' }, signal: lifetime.signal,
      });
      const output = path.join(work, base + '.pdf');
      const pdf = await snapshot(output);
      const record = await recordedInputs(source, path.join(work, base + '.fls'), root);
      const unchanged = await inputStamp(previousInputs, job.hashes) === originalStamp;
      const stamp = await inputStamp(record.inputs, job.hashes);
      job.inputs = record.inputs;
      publish(job, pdf, job.engine, true);
      job.stamp = unchanged && !(await recordedMismatch(record, stamp)) ? stamp : '';
      if (job.stamp) await storeCache(source, job, pdf).catch(() => {});
    } catch (error) {
      job.error = compileError(error, job.engine);
      const record = await recordedInputs(source, path.join(work, base + '.fls'), root);
      const unchanged = await inputStamp(previousInputs, job.hashes) === originalStamp;
      job.inputs = [...new Set([...previousInputs, ...record.inputs])].sort();
      job.stamp = unchanged ? await inputStamp(job.inputs, job.hashes) : '';
    } finally {
      if (path.dirname(work) === tempRoot) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function refresh(root, source, job, requested, force) {
    let engine = requested;
    if (engine === 'auto') {
      const key = await fileStamp(source) + '|' + await fileStamp(source.replace(/\.tex$/i, '.log'));
      if (job.auto?.key !== key) job.auto = { key, engine: await selectEngine(source, 'auto') };
      engine = job.auto.engine;
    }
    const stamp = await inputStamp(job.inputs, job.hashes);
    if (!force && job.engine === engine && job.stamp === stamp) return;
    job.engine = engine;
    job.error = null;

    const sibling = await fs.realpath(source.replace(/\.tex$/i, '.pdf')).catch(() => null);
    const existing = sibling && inside(root, sibling) ? sibling : null;
    if (!force && (await existingPreview(root, source, job, existing) || await restoreCache(root, source, job))) return;
    if (existing && !job.result) publish(job, existing, null, false);

    job.running = true;
    job.stamp = stamp;
    job.task = compile(root, source, job, stamp).catch((error) => {
      job.error = compileError(error, job.engine);
    }).finally(() => { job.running = false; job.task = null; });
  }

  async function status(root, { relPath, engine = 'auto', force = false }) {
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
    while (job.checking) await job.checking;
    if (!lifetime.signal.aborted && !job.running) {
      job.checking = refresh(root, source, job, engine, force === true).finally(() => { job.checking = null; });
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
