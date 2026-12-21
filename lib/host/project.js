/**
 * Project discovery for the PaperThink plugin.
 *
 * A "paper project" is any folder the user picks; the authoritative document is
 * the shallowest `main.tex` found inside it (the convention the user asked for).
 * When no main.tex exists we fall back to the shallowest .tex that declares a
 * document class, and report candidates so the UI can explain what happened.
 *
 * Contract: docs/CONTRACT.md §4 `openProject({path}) -> ProjectInfo`.
 * Exports kept stable for the RPC layer: openProject / gitInfo / resolveInside.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveRepo } from './git.js';
import { DATA_DIRECTORY, LEGACY_DATA_DIRECTORY, inspectProjectData } from './data-directory.js';

const SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', 'build', 'dist', 'out', 'outdir', DATA_DIRECTORY, LEGACY_DATA_DIRECTORY,
  '.idea', '.vscode', '__pycache__', 'site-packages', '.venv', 'venv', '.cache', '.next',
  'target', 'bin', 'obj', '.gradle', '.DS_Store',
]);
const MAX_WALK_ENTRIES = 40000;
const MAX_DEPTH = 8;
const MAX_TEX_FILES = 800;
const DOCUMENTCLASS_SCAN_BYTES = 8192;

function projectError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Git facts for a project root. Never throws: outside a repo (or without git)
 * returns { isRepo:false, root:null, branch:null, dirty:false }.
 */
export async function gitInfo(root) {
  try {
    const repo = await resolveRepo(root);
    if (!repo.isRepo) return { isRepo: false, root: null, branch: null, dirty: false };
    return { isRepo: true, root: repo.root, branch: repo.branch, dirty: repo.dirty };
  } catch {
    return { isRepo: false, root: null, branch: null, dirty: false };
  }
}

function isTex(name) {
  return name.toLowerCase().endsWith('.tex');
}

/**
 * Walk the project tree collecting .tex files and every main.tex candidate.
 * Never follows symlinked directories; bounded by depth and entry count.
 */
async function scanProject(root, firstOnly=false) {
  const texFiles = [];
  const mainCandidates = [];
  let visited = 0;
  let truncated = false;

  async function walk(dir, depth) {
    if (depth > MAX_DEPTH || truncated) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (visited++ > MAX_WALK_ENTRIES) {
        truncated = true;
        return;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        await walk(full, depth + 1);
        if (truncated || (firstOnly && texFiles.length)) return;
        continue;
      }
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      if (!isTex(entry.name)) continue;
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (rel.split('/').some((segment) => SKIP_DIRS.has(segment))) continue;
      let size = 0;
      let mtime = 0;
      try {
        const stat = await fs.stat(full);
        size = stat.size;
        mtime = stat.mtimeMs;
      } catch {
        /* unreadable file: still list it with zeros */
      }
      const record = { rel, abs: full, size, mtime, depth: depth + 1 };
      if (texFiles.length < MAX_TEX_FILES) texFiles.push(record);
      if (firstOnly) return;
      if (entry.name.toLowerCase() === 'main.tex') mainCandidates.push(record);
    }
  }

  await walk(root, 0);
  mainCandidates.sort((a, b) => a.depth - b.depth || a.rel.localeCompare(b.rel));
  texFiles.sort((a, b) => a.depth - b.depth || a.rel.localeCompare(b.rel));
  return { texFiles, mainCandidates, truncated };
}

/** Find the shallowest .tex declaring a \documentclass (reads a small prefix only). */
async function findDocumentTex(texFiles) {
  for (const file of texFiles) {
    let handle = null;
    try {
      handle = await fs.open(file.abs, 'r');
      const length = Math.min(file.size || DOCUMENTCLASS_SCAN_BYTES, DOCUMENTCLASS_SCAN_BYTES);
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      const text = buffer.subarray(0, bytesRead).toString('utf8');
      if (/\\documentclass\s*(\[[^\]]*\])?\s*\{/.test(text)) return file;
    } catch {
      /* unreadable file: skip */
    } finally {
      if (handle) {
        try {
          await handle.close();
        } catch {
          /* ignore */
        }
      }
    }
  }
  return null;
}

/**
 * openProject({path}) -> ProjectInfo
 * {
 *   root, mainRelPath, mainAbsPath,
 *   texFiles:[{rel,abs,size,mtime}],
 *   git:{isRepo,root,branch,dirty},
 *   warnings:[]
 * }
 */
export async function openProject(params = {}) {
  const requested = String((params && params.path) || '').trim();
  if (!requested) throw projectError('NO_PATH', '未提供工程文件夹路径');
  let abs = path.resolve(requested);
  let stat;
  try {
    stat = await fs.stat(abs);
  } catch {
    throw projectError('NOT_FOUND', `工程文件夹不存在: ${abs}`);
  }
  let pinnedMainRel = null;
  if (stat.isFile()) {
    // Tolerate a .tex file being picked instead of its folder (useful in tests
    // and when the OS file picker is used): treat the parent folder as project.
    if (!isTex(abs)) throw projectError('NOT_DIRECTORY', `不是文件夹: ${abs}`);
    pinnedMainRel = path.basename(abs);
    abs = path.dirname(abs);
  } else if (!stat.isDirectory()) {
    throw projectError('NOT_DIRECTORY', `不是文件夹: ${abs}`);
  }

  const warnings = [];
  const scan = await scanProject(abs);
  if (scan.truncated) warnings.push('工程目录过大，只扫描了前一部分文件。');
  if (scan.texFiles.length >= MAX_TEX_FILES) {
    warnings.push(`工程中 .tex 文件超过 ${MAX_TEX_FILES} 个，只列出了前 ${MAX_TEX_FILES} 个。`);
  }

  let main = null;
  if (pinnedMainRel) {
    main = scan.texFiles.find((file) => file.rel === pinnedMainRel) || null;
    if (!main) {
      main = {
        rel: pinnedMainRel,
        abs: path.join(abs, pinnedMainRel),
        size: 0,
        mtime: 0,
        depth: 1,
      };
    }
  }
  if (!main) {
    main = scan.mainCandidates[0] || null;
    if (scan.mainCandidates.length > 1) {
      warnings.push(`找到 ${scan.mainCandidates.length} 个 main.tex，使用最浅层的：${main.rel}`);
    }
  }
  if (!main) {
    const documentTex = await findDocumentTex(scan.texFiles);
    if (documentTex) {
      main = documentTex;
      warnings.push(`未找到 main.tex，使用最浅层含 \\documentclass 的论文文件：${documentTex.rel}`);
    } else if (scan.texFiles.length > 0) {
      warnings.push('未找到 main.tex，也没有含 \\documentclass 的 .tex，请在界面中选择一个 tex 文件。');
    } else {
      warnings.push('该文件夹中没有找到 .tex 文件。');
    }
  }

  let dataDirectoryWarning;
  if (main) {
    try {
      if (inspectProjectData(abs).conflict) {
        dataDirectoryWarning = '工程里同时有新旧两份 PaperThink 数据，已保留两份。当前使用 .paperthink 目录。';
      }
    } catch (error) {
      dataDirectoryWarning = error.message;
    }
  }
  if (dataDirectoryWarning) warnings.push(dataDirectoryWarning);
  const git = await gitInfo(abs);

  return {
    root: abs,
    mainRelPath: main ? main.rel : null,
    mainAbsPath: main ? main.abs : null,
    texFiles: scan.texFiles.slice(0, MAX_TEX_FILES).map((file) => ({
      rel: file.rel,
      abs: file.abs,
      size: file.size,
      mtime: file.mtime,
    })),
    git,
    warnings,
    ...(dataDirectoryWarning ? { dataDirectoryWarning } : {}),
  };
}

/**
 * Resolve a project-relative path safely (used by other host modules).
 * Rejects absolute paths and anything that escapes the project root.
 */
export function resolveInside(root, rel) {
  const rootAbs = path.resolve(String(root || ''));
  const raw = String(rel == null ? '' : rel);
  if (raw.includes('\u0000')) throw projectError('OUTSIDE_PROJECT', '路径包含非法字符');
  const abs = path.resolve(rootAbs, raw);
  const relative = path.relative(rootAbs, abs);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw projectError('OUTSIDE_PROJECT', `路径越界: ${raw}`);
  }
  return abs;
}

// Discovery does not open, parse or write to recent manuscripts.
export async function hasWritingSource(root) {
  return (await scanProject(root,true)).texFiles.length>0;
}
