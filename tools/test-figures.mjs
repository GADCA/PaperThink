/**
 * Standalone test of lib/host/figures.js.
 *   node paperread-plugin/tools/test-figures.mjs
 *
 * Generates a real 1-page PDF with pdflatex in an OS temp folder (skips the
 * conversion assertions with a clear SKIP when pdflatex is unavailable) and
 * verifies: PDF -> PNG conversion + cache, cache hits, sibling raster
 * preference (case-insensitive), corrupt PDFs, missing files, path traversal,
 * unwritable project dirs, and materializeDocumentImages over synthetic Docs
 * (paragraph runs, figure image arrays, table cells, list items, theorem
 * children, old-parser fallback from a raw PDF asset URL, idempotency).
 *
 * If PAPERREAD_TEST_PAPER points to a real paper project, a read-only
 * diagnostic resolves its PDF figures (expected: sibling PNGs when present).
 * Temporary directories are always removed.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { projectAssetUrl } from '../lib/host/assets.js';
import { figureCacheDir, materializeDocumentImages, resolveFigure } from '../lib/host/figures.js';

const TMP_ROOT = path.join(os.tmpdir(), `paperread-figures-${process.pid}-${Date.now()}`);
const ROOT = path.join(TMP_ROOT, 'paper');
const FIGURES = path.join(ROOT, 'figures');
const USER_PROJECT = process.env.PAPERREAD_TEST_PAPER || '';

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let passed = 0;
let failed = 0;
let skipped = 0;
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

function skip(name, reason) {
  skipped += 1;
  console.log(`SKIP ${name}${reason ? ` -- ${reason}` : ''}`);
}

async function statSafe(target) {
  try {
    return await fs.stat(target);
  } catch {
    return null;
  }
}

function runTool(tool, args, timeoutMs = 120000) {
  return new Promise((resolve) => {
    try {
      execFile(tool, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) =>
        resolve({ ok: !error, stdout: String(stdout || ''), stderr: String(stderr || ''), error }),
      );
    } catch (error) {
      resolve({ ok: false, stdout: '', stderr: '', error });
    }
  });
}

async function writeFileSafe(target, data) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, data);
}

function isPng(buffer) {
  return buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE);
}

async function listCachePngs() {
  const dir = figureCacheDir(ROOT);
  try {
    const entries = await fs.readdir(dir);
    return entries.filter((name) => name.toLowerCase().endsWith('.png'));
  } catch {
    return [];
  }
}

async function generatePdf(workDir, baseName) {
  const texPath = path.join(workDir, `${baseName}.tex`);
  await fs.mkdir(workDir, { recursive: true });
  await fs.writeFile(
    texPath,
    ['\\documentclass{article}', '\\begin{document}', '\\fbox{PaperThink PDF figure conversion test}', '\\end{document}', ''].join(
      '\n',
    ),
    'utf8',
  );
  const result = await runTool('pdflatex', [
    '-interaction=nonstopmode',
    '-halt-on-error',
    `-output-directory=${workDir}`,
    texPath,
  ]);
  const pdfPath = path.join(workDir, `${baseName}.pdf`);
  const stat = await statSafe(pdfPath);
  if (!result.ok || !stat || stat.size <= 0) return null;
  return pdfPath;
}

/* ------------------------------------------------------------ synthetic docs */

function makeImageNode(overrides = {}) {
  return { k: 'img', src: '', alt: 'figure', width: null, ...overrides };
}

function buildSyntheticDoc() {
  const pdfUrl = projectAssetUrl(ROOT, 'figures/tiny.pdf');
  const paragraphImage = makeImageNode({ src: pdfUrl, pdfRel: 'figures/tiny.pdf', alt: 'tiny', width: '40%' });
  const figureImage = makeImageNode({ src: pdfUrl, pdfRel: 'figures/tiny.pdf', alt: 'from figure block' });
  const tableImage = makeImageNode({ src: pdfUrl, pdfRel: 'figures/tiny.pdf', alt: 'from table cell' });
  const listImage = makeImageNode({ src: pdfUrl, pdfRel: 'figures/tiny.pdf', alt: 'from list' });
  const theoremImage = makeImageNode({ src: projectAssetUrl(ROOT, 'figures/tiny.pdf') }); // old parser: no pdfRel
  const missingImage = makeImageNode({ src: pdfUrl, pdfRel: 'figures/missing.pdf', alt: 'missing' });
  const unsafeImage = makeImageNode({ src: 'keep-me', pdfRel: '../escape.pdf', alt: 'unsafe' });
  const doc = {
    v: 1,
    rootBlocks: [
      { t: 'p', id: 'p1', runs: [{ k: 'text', v: 'See ' }, paragraphImage, missingImage, unsafeImage] },
      null,
      'junk',
    ],
    sections: [
      {
        id: 's1',
        blocks: [
          { t: 'figure', id: 'f1', captionRuns: [{ k: 'text', v: 'caption' }], images: [figureImage] },
          {
            t: 'table',
            id: 't1',
            head: [[tableImage]],
            body: [[{ k: 'text', v: 'cell' }]],
            align: ['l'],
          },
          {
            t: 'list',
            id: 'l1',
            ordered: false,
            items: [
              {
                runs: [listImage],
                sentences: [],
                blocks: [{ t: 'p', id: 'lp1', runs: [{ k: 'text', v: 'nested' }] }],
              },
            ],
          },
        ],
        children: [
          {
            id: 's1.1',
            blocks: [
              {
                t: 'theorem',
                id: 'th1',
                blocks: [{ t: 'p', id: 'thp1', runs: [theoremImage] }],
              },
            ],
            children: [],
          },
        ],
      },
    ],
    meta: { abstract: null },
  };
  return { doc, nodes: { paragraphImage, figureImage, tableImage, listImage, theoremImage, missingImage, unsafeImage } };
}

/* ------------------------------------------------------------------- main */

async function main() {
  await fs.mkdir(FIGURES, { recursive: true });

  console.log('--- helpers / safety ---');
  equal('figureCacheDir', figureCacheDir(ROOT), path.join(ROOT, '.paperthink', 'figures-cache'));
  equal('figureCacheDir null root', figureCacheDir(null), null);
  equal('figureCacheDir empty root', figureCacheDir(''), null);

  const traversalCases = [
    ['../outside.pdf', 'parent traversal'],
    ['..\\outside.pdf', 'windows parent traversal'],
    ['figures/../main.pdf', 'nested traversal'],
    ['C:\\Windows\\win.pdf', 'absolute windows path'],
    ['/etc/passwd.pdf', 'absolute posix path'],
    ['', 'empty path'],
    ['figures', 'directory-ish path'],
    ['figures/notpdf.tex', 'non-pdf extension'],
    [null, 'null path'],
    [42, 'non-string path'],
  ];
  for (const [value, label] of traversalCases) {
    let result = 'threw';
    try {
      result = await resolveFigure(ROOT, value);
    } catch (error) {
      result = `threw: ${error && error.message}`;
    }
    equal(`resolveFigure rejects ${label}`, result, null);
  }
  equal('resolveFigure missing pdf', await resolveFigure(ROOT, 'figures/missing.pdf'), null);
  equal('resolveFigure missing project root', await resolveFigure(path.join(TMP_ROOT, 'nope'), 'figures/x.pdf'), null);

  console.log('--- sibling raster preference (no conversion needed) ---');
  await writeFileSafe(path.join(FIGURES, 'tiny.pdf'), '%PDF-1.4 not a real pdf');
  await writeFileSafe(path.join(FIGURES, 'tiny.png'), PNG_1x1);
  equal('sibling .png preferred', await resolveFigure(ROOT, 'figures/tiny.pdf'), 'figures/tiny.png');

  await fs.copyFile(path.join(FIGURES, 'tiny.pdf'), path.join(FIGURES, 'Mixed.PDF'));
  await writeFileSafe(path.join(FIGURES, 'Mixed.PNG'), PNG_1x1);
  equal('sibling match is case-insensitive', await resolveFigure(ROOT, 'figures/Mixed.PDF'), 'figures/Mixed.PNG');

  await writeFileSafe(path.join(FIGURES, 'vec.pdf'), '%PDF-1.4 not a real pdf');
  await writeFileSafe(path.join(FIGURES, 'vec.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  equal('sibling .svg preferred', await resolveFigure(ROOT, 'figures/vec.pdf'), 'figures/vec.svg');

  await writeFileSafe(path.join(FIGURES, 'zero.pdf'), '%PDF-1.4 not a real pdf');
  await writeFileSafe(path.join(FIGURES, 'zero.png'), Buffer.alloc(0));
  equal('zero-byte sibling is ignored', await resolveFigure(ROOT, 'figures/zero.pdf'), null);

  console.log('--- materializeDocumentImages (synthetic doc) ---');
  const { doc, nodes } = buildSyntheticDoc();
  const returned = await materializeDocumentImages(doc, ROOT);
  check('materialize returns the same doc object', returned === doc);
  const tinyPngUrl = projectAssetUrl(ROOT, 'figures/tiny.png');
  const tinyPdfUrl = projectAssetUrl(ROOT, 'figures/tiny.pdf');
  equal('paragraph img src replaced with sibling png', nodes.paragraphImage.src, tinyPngUrl);
  equal('paragraph img pdfHref added', nodes.paragraphImage.pdfHref, tinyPdfUrl);
  equal('paragraph img converted flag', nodes.paragraphImage.converted, true);
  equal('paragraph img preserves alt', nodes.paragraphImage.alt, 'tiny');
  equal('paragraph img preserves width', nodes.paragraphImage.width, '40%');
  equal('figure image array materialized', nodes.figureImage.src, tinyPngUrl);
  equal('figure image array converted', nodes.figureImage.converted, true);
  equal('table cell image materialized', nodes.tableImage.src, tinyPngUrl);
  equal('list item image materialized', nodes.listImage.src, tinyPngUrl);
  equal('old-parser img (src only) derives pdfRel', nodes.theoremImage.pdfRel, 'figures/tiny.pdf');
  equal('old-parser img materialized', nodes.theoremImage.src, tinyPngUrl);
  equal('old-parser img converted', nodes.theoremImage.converted, true);
  equal('missing pdf keeps raw src', nodes.missingImage.src, projectAssetUrl(ROOT, 'figures/tiny.pdf'));
  equal('missing pdf gets pdfHref', nodes.missingImage.pdfHref, projectAssetUrl(ROOT, 'figures/missing.pdf'));
  equal('missing pdf converted=false', nodes.missingImage.converted, false);
  equal('unsafe pdfRel untouched', nodes.unsafeImage.src, 'keep-me');
  equal('unsafe pdfRel not converted', nodes.unsafeImage.converted, undefined);

  const snapshot = JSON.stringify(doc);
  const second = await materializeDocumentImages(doc, ROOT);
  check('materialize is idempotent (same doc)', second === doc);
  equal('materialize is idempotent (same content)', JSON.stringify(doc), snapshot);

  check('materialize handles null doc', (await materializeDocumentImages(null, ROOT)) === null);
  check('materialize handles undefined doc', (await materializeDocumentImages(undefined, ROOT)) === undefined);
  const emptyDoc = {};
  check('materialize handles empty doc', (await materializeDocumentImages(emptyDoc, ROOT)) === emptyDoc);
  const weirdDoc = { rootBlocks: [null, 'junk', { t: 'p' }, { t: 'p', runs: 'nope' }, { t: 'p', runs: [null, { k: 'img' }] }] };
  let weirdThrew = false;
  try {
    await materializeDocumentImages(weirdDoc, ROOT);
  } catch {
    weirdThrew = true;
  }
  check('materialize tolerates malformed blocks', weirdThrew === false);
  check('materialize tolerates missing projectRoot', (await materializeDocumentImages({ rootBlocks: [] }, '')) !== undefined);

  console.log('--- unwritable cache dir ---');
  const lockedRoot = path.join(TMP_ROOT, 'locked-project');
  await writeFileSafe(path.join(lockedRoot, 'figures', 'locked.pdf'), '%PDF-1.4 not a real pdf');
  await writeFileSafe(path.join(lockedRoot, '.paperthink'), 'this is a file, not a directory');
  let lockedResult = 'threw';
  try {
    lockedResult = await resolveFigure(lockedRoot, 'figures/locked.pdf');
  } catch (error) {
    lockedResult = `threw: ${error && error.message}`;
  }
  equal('unwritable cache dir returns null without throwing', lockedResult, null);
  const lockedDoc = { rootBlocks: [{ t: 'p', runs: [makeImageNode({ src: projectAssetUrl(lockedRoot, 'figures/locked.pdf'), pdfRel: 'figures/locked.pdf' })] }] };
  await materializeDocumentImages(lockedDoc, lockedRoot);
  const lockedNode = lockedDoc.rootBlocks[0].runs[0];
  equal('unwritable cache keeps raw src', lockedNode.src, projectAssetUrl(lockedRoot, 'figures/locked.pdf'));
  equal('unwritable cache sets pdfHref', lockedNode.pdfHref, projectAssetUrl(lockedRoot, 'figures/locked.pdf'));
  equal('unwritable cache converted=false', lockedNode.converted, false);

  console.log('--- PDF -> PNG conversion ---');
  const pdflatex = await runTool('pdflatex', ['--version'], 15000);
  if (!pdflatex.ok) {
    skip('PDF conversion and cache tests', 'pdflatex not available');
  } else {
    const generated = await generatePdf(path.join(TMP_ROOT, 'gen'), 'simple');
    if (!generated) {
      skip('PDF conversion and cache tests', 'pdflatex could not generate a test PDF');
    } else {
      await fs.copyFile(generated, path.join(FIGURES, 'simple.pdf'));
      const resolved = await resolveFigure(ROOT, 'figures/simple.pdf');
      check(
        'conversion returns a cached png rel path',
        typeof resolved === 'string' && /^\.paperthink\/figures-cache\/[0-9a-f]{40}\.png$/.test(resolved),
        String(resolved),
      );
      const cacheAbs = resolved ? path.join(ROOT, ...resolved.split('/')) : null;
      const cacheStat = cacheAbs ? await statSafe(cacheAbs) : null;
      check('converted png file exists and is non-empty', Boolean(cacheStat && cacheStat.isFile() && cacheStat.size > 0));
      if (cacheStat) {
        const head = Buffer.alloc(8);
        const handle = await fs.open(cacheAbs, 'r');
        try {
          await handle.read(head, 0, 8, 0);
        } finally {
          await handle.close();
        }
        check('converted file has png signature', isPng(head));
      }
      equal('figureCacheDir matches cache parent', path.dirname(cacheAbs || ''), figureCacheDir(ROOT));

      const cacheBefore = await listCachePngs();
      const mtimeBefore = cacheStat ? cacheStat.mtimeMs : -1;
      const secondResolved = await resolveFigure(ROOT, 'figures/simple.pdf');
      const secondStat = cacheAbs ? await statSafe(cacheAbs) : null;
      equal('second call returns the same cached path', secondResolved, resolved);
      equal('second call does not rewrite the cache', secondStat ? secondStat.mtimeMs : -1, mtimeBefore);
      equal('second call adds no cache files', (await listCachePngs()).length, cacheBefore.length);

      const cacheDirEntries = await fs.readdir(figureCacheDir(ROOT)).catch(() => []);
      equal(
        'conversion leaves no temp files behind',
        cacheDirEntries.filter((name) => name.includes('.tmp-')).length,
        0,
      );

      await writeFileSafe(path.join(FIGURES, 'broken-cache.pdf'), 'not a pdf at all %%%');
      const brokenResolved = await resolveFigure(ROOT, 'figures/broken-cache.pdf');
      equal('corrupt pdf returns null', brokenResolved, null);
      equal('corrupt pdf adds no cache files', (await listCachePngs()).length, cacheBefore.length);

      // No converter on PATH must degrade to null instead of throwing.
      await fs.copyFile(generated, path.join(FIGURES, 'nosibling.pdf'));
      const savedPath = process.env.PATH;
      let noToolResult = 'threw';
      try {
        process.env.PATH = '';
        try {
          noToolResult = await resolveFigure(ROOT, 'figures/nosibling.pdf');
        } catch (error) {
          noToolResult = `threw: ${error && error.message}`;
        }
      } finally {
        process.env.PATH = savedPath;
      }
      if (noToolResult === null) {
        equal('missing converter tools return null gracefully', noToolResult, null);
      } else if (noToolResult === 'threw') {
        check('missing converter tools do not throw', false, String(noToolResult));
      } else {
        skip('missing converter tools return null gracefully', 'PATH override did not hide the TeX tools on this platform');
      }
    }
  }

  console.log('--- real user project (read-only diagnostic) ---');
  const userStat = USER_PROJECT ? await statSafe(path.join(USER_PROJECT, 'main.tex')) : null;
  if (!userStat) {
    skip('user project figures', USER_PROJECT ? `${USER_PROJECT} not present on this machine` : 'PAPERREAD_TEST_PAPER not set');
  } else {
    const expectedSiblings = ['fig1_mechanism', 'fig2_information', 'fig5_input'];
    for (const base of expectedSiblings) {
      const pdfRel = `figures/${base}.pdf`;
      const pngStat = await statSafe(path.join(USER_PROJECT, 'figures', `${base}.png`));
      if (!pngStat) {
        skip(`user figure ${base}`, 'pdf or sibling png missing');
        continue;
      }
      const resolved = await resolveFigure(USER_PROJECT, pdfRel);
      console.log(`INFO user figure ${pdfRel} -> ${resolved}`);
      equal(`user figure ${base} resolves to sibling png`, resolved, `figures/${base}.png`);
    }
  }
}

try {
  await main();
} catch (error) {
  failed += 1;
  failures.push('unexpected exception');
  console.error(`FAIL unexpected exception -- ${error && error.stack ? error.stack : error}`);
} finally {
  await fs.rm(TMP_ROOT, { recursive: true, force: true }).catch(() => {});
}

console.log('');
console.log(`test-figures: ${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
