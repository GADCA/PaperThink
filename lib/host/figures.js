/**
 * PDF figure materialization for the PaperThink host.
 *
 * LaTeX papers routinely include `\includegraphics{figures/fig1.pdf}` and the
 * browser cannot display PDFs inside <img>. This module turns such references
 * into browser-displayable images:
 *
 *   1. Prefer a same-basename raster sibling next to the PDF
 *      (`fig1.png`, `fig1.jpg`, `fig1.jpeg`, `fig1.webp`, `fig1.svg` —
 *      extension and name comparison case-insensitive). Most paper projects
 *      keep an exported PNG next to the PDF, so this is both lossless and
 *      instant.
 *   2. Otherwise render the first PDF page to PNG with `pdftoppm` (fallback
 *      `pdftocairo`, last resort `pdfimages`) at 150 dpi and cache it under
 *      `<projectRoot>/.paperthink/figures-cache/<sha1(rel|mtimeMs|size)>.png`.
 *
 * Everything is defensive: any IO/tool/path failure yields `null` (or keeps the
 * original PDF source URL) and never throws into the RPC layer. No writes ever
 * happen outside `<projectRoot>/.paperthink/`.
 *
 * Contract: docs/ROUND2.md section B.
 */
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { projectAssetUrl } from './assets.js';
import { DATA_DIRECTORY, projectDataDirectory } from './data-directory.js';

const SIBLING_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.svg'];
const CONVERT_DPI = 150;
const CONVERT_TIMEOUT_MS = 30000;
const MAX_BUFFER = 16 * 1024 * 1024;
const CACHE_DIR_PARTS = [DATA_DIRECTORY, 'figures-cache'];
const PDF_EXT_RE = /\.pdf$/i;
const PROJECT_ASSET_PATH_RE = /\/paperread\/assets\/project\/?$/;

/** Absolute project root or null when the input is unusable. */
function projectRootAbs(projectRoot) {
  const raw = String(projectRoot == null ? '' : projectRoot).trim();
  if (!raw) return null;
  try {
    return path.resolve(raw);
  } catch {
    return null;
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toPosix(value) {
  return String(value).replace(/\\/g, '/');
}

/**
 * Normalize a project-relative path to POSIX form; rejects absolute paths,
 * `..` traversal, empty segments and NUL bytes. Returns null when unsafe.
 */
function normalizeRelPath(relPath) {
  if (typeof relPath !== 'string') return null;
  let rel = toPosix(relPath).trim();
  while (rel.startsWith('./')) rel = rel.slice(2);
  rel = rel.replace(/\/{2,}/g, '/');
  if (!rel || rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.includes('\u0000')) return null;
  const segments = rel.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return null;
  return rel;
}

function absoluteFromRel(rootAbs, rel) {
  return path.join(rootAbs, ...rel.split('/'));
}

async function statSafe(target) {
  try {
    return await fs.stat(target);
  } catch {
    return null;
  }
}

/** Run a converter tool; resolves true when it exited successfully. */
function runTool(tool, args, timeoutMs = CONVERT_TIMEOUT_MS) {
  return new Promise((resolve) => {
    try {
      execFile(
        tool,
        args,
        { windowsHide: true, timeout: timeoutMs, maxBuffer: MAX_BUFFER },
        (error) => resolve(!error),
      );
    } catch {
      resolve(false);
    }
  });
}

/* ------------------------------------------------------------ siblings */

/**
 * Find a same-basename raster sibling for the PDF. Returns a project-relative
 * POSIX path (actual on-disk name) or null.
 */
async function findSiblingRaster(rootAbs, pdfRel) {
  const dirRel = path.posix.dirname(pdfRel);
  const dirAbs = dirRel === '.' ? rootAbs : absoluteFromRel(rootAbs, dirRel);
  let entries;
  try {
    entries = await fs.readdir(dirAbs, { withFileTypes: true });
  } catch {
    return null;
  }
  const base = path.posix.basename(pdfRel).replace(/\.[^.]*$/, '').toLowerCase();
  if (!base) return null;
  const byLowerName = new Map();
  for (const entry of entries) {
    if (!entry || !entry.isFile()) continue;
    byLowerName.set(entry.name.toLowerCase(), entry.name);
  }
  for (const extension of SIBLING_EXTENSIONS) {
    const actualName = byLowerName.get(`${base}${extension}`);
    if (!actualName) continue;
    const rel = dirRel === '.' ? actualName : `${dirRel}/${actualName}`;
    const abs = absoluteFromRel(rootAbs, rel);
    const stat = await statSafe(abs);
    if (stat && stat.isFile() && stat.size > 0) return rel;
  }
  return null;
}

/* ------------------------------------------------------------ conversion */

/** Serialize conversions (concurrency limit 1) inside this process. */
let conversionChain = Promise.resolve();
function withConversionLock(task) {
  const run = conversionChain.then(task, task);
  conversionChain = run.catch(() => {});
  return run;
}

/** Process-level cache: pdfAbs -> { signature, rel } (rel may be null). */
const figureMemo = new Map();

export function figureCacheDir(projectRoot) {
  const rootAbs = projectRootAbs(projectRoot);
  return rootAbs ? path.join(rootAbs, ...CACHE_DIR_PARTS) : null;
}

function cacheKeyFor(rel, stat) {
  return crypto
    .createHash('sha1')
    .update(`${rel}|${Math.round(stat.mtimeMs)}|${stat.size}`, 'utf8')
    .digest('hex');
}

function cacheRelForKey(key) {
  return `${CACHE_DIR_PARTS.join('/')}/${key}.png`;
}

async function listCacheLeftovers(cacheDirAbs, prefixBase) {
  try {
    const entries = await fs.readdir(cacheDirAbs);
    return entries.filter((name) => name.startsWith(prefixBase) && name.toLowerCase().endsWith('.png'));
  } catch {
    return [];
  }
}

async function removeLeftovers(cacheDirAbs, prefixBase) {
  for (const name of await listCacheLeftovers(cacheDirAbs, prefixBase)) {
    try {
      await fs.rm(path.join(cacheDirAbs, name), { force: true });
    } catch {
      /* ignore */
    }
  }
}

/** Render first PDF page to `<cacheDir>/<key>.png`; returns cache rel or null. */
async function convertPdfToCache(rootAbs, pdfRel, stat) {
  const key = cacheKeyFor(pdfRel, stat);
  const cacheDirAbs = path.join(projectDataDirectory(rootAbs), 'figures-cache');
  const cacheAbs = path.join(cacheDirAbs, `${key}.png`);
  const cacheRel = cacheRelForKey(key);

  const already = await statSafe(cacheAbs);
  if (already && already.isFile() && already.size > 0) return cacheRel;

  return withConversionLock(async () => {
    const rechecked = await statSafe(cacheAbs);
    if (rechecked && rechecked.isFile() && rechecked.size > 0) return cacheRel;

    // Creating the cache dir is the first write; if the project dir is not
    // writable this fails and we bail out without touching anything.
    try {
      await fs.mkdir(cacheDirAbs, { recursive: true });
    } catch {
      return null;
    }

    const pdfAbs = absoluteFromRel(rootAbs, pdfRel);
    const tmpBase = path.join(cacheDirAbs, `${key}.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`);
    const tmpPng = `${tmpBase}.png`;
    const tmpBaseName = path.basename(tmpBase);
    try {
      const commonArgs = ['-png', '-r', String(CONVERT_DPI), '-f', '1', '-l', '1', '-singlefile'];
      let produced = null;
      if (await runTool('pdftoppm', [...commonArgs, pdfAbs, tmpBase])) {
        produced = await statSafe(tmpPng);
      }
      if (!produced || produced.size === 0) {
        try {
          await fs.rm(tmpPng, { force: true });
        } catch {
          /* ignore */
        }
        if (await runTool('pdftocairo', [...commonArgs, pdfAbs, tmpBase])) {
          produced = await statSafe(tmpPng);
        }
      }
      if (produced && produced.size > 0) {
        try {
          await fs.rename(tmpPng, cacheAbs);
        } catch {
          // Another process may have won the race; accept its cache file.
        }
        const finalStat = await statSafe(cacheAbs);
        return finalStat && finalStat.size > 0 ? cacheRel : null;
      }
      // Last resort: extract embedded raster images of the first page.
      try {
        await fs.rm(tmpPng, { force: true });
      } catch {
        /* ignore */
      }
      if (await runTool('pdfimages', ['-png', '-f', '1', '-l', '1', pdfAbs, tmpBase])) {
        const producedNames = await listCacheLeftovers(cacheDirAbs, tmpBaseName);
        for (const name of producedNames) {
          const abs = path.join(cacheDirAbs, name);
          const extracted = await statSafe(abs);
          if (!extracted || extracted.size === 0) continue;
          try {
            await fs.rename(abs, cacheAbs);
          } catch {
            // fall through to accept any cache file created below
          }
          const finalStat = await statSafe(cacheAbs);
          if (finalStat && finalStat.size > 0) return cacheRel;
        }
      }
      return null;
    } finally {
      await removeLeftovers(cacheDirAbs, tmpBaseName);
    }
  });
}

/**
 * Resolve a PDF figure to a displayable image.
 *
 * @param {string} projectRoot absolute project folder
 * @param {string} pdfRel project-relative PDF path (e.g. "figures/fig1.pdf")
 * @returns {Promise<string|null>} project-relative image path (sibling raster
 *   or `.paperthink/figures-cache/<sha1>.png`), or null when unresolvable.
 */
export async function resolveFigure(projectRoot, pdfRel) {
  try {
    const rootAbs = projectRootAbs(projectRoot);
    if (!rootAbs) return null;
    const rel = normalizeRelPath(pdfRel);
    if (!rel || !PDF_EXT_RE.test(rel)) return null;
    const pdfAbs = absoluteFromRel(rootAbs, rel);
    let stat;
    try {
      stat = await fs.stat(pdfAbs);
    } catch {
      return null;
    }
    if (!stat.isFile()) return null;

    const sibling = await findSiblingRaster(rootAbs, rel);
    if (sibling) return sibling;

    const signature = `${Math.round(stat.mtimeMs)}|${stat.size}`;
    const memoized = figureMemo.get(pdfAbs);
    if (memoized && memoized.signature === signature) return memoized.rel;

    const converted = await convertPdfToCache(rootAbs, rel, stat);
    figureMemo.set(pdfAbs, { signature, rel: converted });
    return converted;
  } catch {
    return null;
  }
}

/* ------------------------------------------------- document adaptation */

/** Recover the PDF rel path from a raw `/paperread/assets/project?...&path=x.pdf` URL. */
function pdfRelFromSrc(src) {
  if (typeof src !== 'string' || !src) return null;
  try {
    const url = new URL(src, 'http://paperread.local');
    if (!PROJECT_ASSET_PATH_RE.test(url.pathname)) return null;
    const rel = normalizeRelPath(url.searchParams.get('path') || '');
    if (!rel || !PDF_EXT_RE.test(rel)) return null;
    return rel;
  } catch {
    return null;
  }
}

function collectImageNodesFromRuns(runs, out) {
  if (!Array.isArray(runs)) return;
  for (const node of runs) {
    if (!isObject(node)) continue;
    if (node.k === 'img') out.push(node);
    else if (Array.isArray(node.children)) collectImageNodesFromRuns(node.children, out);
  }
}

function collectImageNodesFromBlock(block, out) {
  if (!isObject(block)) return;
  collectImageNodesFromRuns(block.runs, out);
  collectImageNodesFromRuns(block.captionRuns, out);
  if (Array.isArray(block.head)) for (const row of block.head) collectImageNodesFromRuns(row, out);
  if (Array.isArray(block.body)) for (const row of block.body) collectImageNodesFromRuns(row, out);
  if (Array.isArray(block.steps)) for (const step of block.steps) if (isObject(step)) collectImageNodesFromRuns(step.runs, out);
  // figure/table image arrays
  if (Array.isArray(block.images)) for (const image of block.images) if (isObject(image)) out.push(image);
  if (Array.isArray(block.blocks)) for (const child of block.blocks) collectImageNodesFromBlock(child, out);
  if (Array.isArray(block.items)) {
    for (const item of block.items) {
      if (!isObject(item)) continue;
      collectImageNodesFromRuns(item.runs, out);
      if (Array.isArray(item.blocks)) for (const child of item.blocks) collectImageNodesFromBlock(child, out);
    }
  }
}

function collectImageNodes(doc) {
  const out = [];
  if (Array.isArray(doc.rootBlocks)) for (const block of doc.rootBlocks) collectImageNodesFromBlock(block, out);
  const abstract = isObject(doc.meta) && isObject(doc.meta.abstract) ? doc.meta.abstract : null;
  if (abstract && Array.isArray(abstract.blocks)) for (const block of abstract.blocks) collectImageNodesFromBlock(block, out);
  const visitSections = (sections) => {
    if (!Array.isArray(sections)) return;
    for (const section of sections) {
      if (!isObject(section)) continue;
      if (Array.isArray(section.blocks)) for (const block of section.blocks) collectImageNodesFromBlock(block, out);
      visitSections(section.children);
    }
  };
  visitSections(doc.sections);
  return out;
}

function pdfRelOfNode(node) {
  if (typeof node.pdfRel === 'string' && node.pdfRel.trim()) {
    const explicit = normalizeRelPath(node.pdfRel);
    if (explicit) return { rel: explicit, explicit: true };
  }
  const derived = pdfRelFromSrc(node.src);
  if (derived) return { rel: derived, explicit: false };
  return null;
}

/**
 * Replace PDF image references in a parsed document with displayable image
 * URLs, in place. For each `{k:'img'}` node / figure image with a `pdfRel` (or
 * a raw project-asset PDF `src` URL) the resolved raster is written into `src`,
 * plus `pdfHref` (the original PDF asset URL) and `converted:boolean`.
 * Failures keep the raw PDF `src` and still expose `pdfHref`, so the client can
 * render a clickable placeholder card.
 *
 * Tolerant of null/missing/unknown shapes, idempotent, never throws.
 *
 * @param {object} doc parsed document (contract Doc)
 * @param {string} projectRoot absolute project folder
 * @returns {Promise<object>} the same doc
 */
export async function materializeDocumentImages(doc, projectRoot) {
  try {
    if (!isObject(doc)) return doc;
    const rootAbs = projectRootAbs(projectRoot);
    if (!rootAbs) return doc;
    const nodes = collectImageNodes(doc);
    if (!nodes.length) return doc;

    // Resolve each distinct PDF once, then apply to every node.
    const resolved = new Map();
    for (const node of nodes) {
      const info = pdfRelOfNode(node);
      if (!info) continue;
      if (!info.explicit) node.pdfRel = info.rel;
      if (!resolved.has(info.rel)) resolved.set(info.rel, await resolveFigure(rootAbs, info.rel));
    }
    for (const node of nodes) {
      const info = pdfRelOfNode(node);
      if (!info) continue;
      const pdfHref = projectAssetUrl(rootAbs, info.rel);
      node.pdfHref = pdfHref;
      const pngRel = resolved.get(info.rel) || null;
      if (pngRel) {
        node.src = projectAssetUrl(rootAbs, pngRel);
        node.converted = true;
      } else {
        node.converted = false;
        if (!node.src) node.src = pdfHref;
      }
    }
    return doc;
  } catch {
    return doc;
  }
}
