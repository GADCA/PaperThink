/**
 * Git integration for the PaperThink host.
 *
 * The "project" the user opens is any folder; it may be the repository root, a
 * subfolder of a bigger repository, or no repository at all. Every helper here
 * therefore:
 *   - resolves the repository root with `git rev-parse --show-toplevel` and
 *     converts project-relative paths into repo-relative ones;
 *   - uses `execFile` (never a shell) with windowsHide / timeout / maxBuffer;
 *   - degrades gracefully (isRepo:false, empty commit list) instead of throwing
 *     for normal "not a repo" situations; only explicit `gitShow` requests for
 *     an existing repo may reject with a coded error the RPC layer can surface.
 *
 * Contract: docs/CONTRACT.md §4 (gitLog / gitShow) — do not change the exported
 * shapes without asking the Lead.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { decodeSource } from './latex/source-encoding.js';

const GIT_TIMEOUT_MS = 20000;
const MAX_BUFFER = 64 * 1024 * 1024;
const LOG_LIMIT = 200;
/** Conservative ref/sha syntax: no whitespace, no colon (we build `sha:path`). */
const COMMIT_ARG_RE = /^[A-Za-z0-9][A-Za-z0-9._~^@{}/-]{0,199}$/;

/** Coded error helper shared with the RPC layer (it forwards `.code`). */
export function paperReadError(code, message, detail) {
  const error = new Error(message);
  error.code = code;
  if (detail !== undefined) error.detail = detail;
  return error;
}

function toPosix(value) {
  return String(value).replace(/\\/g, '/');
}

function shortGitError(result) {
  const text = String((result && (result.stderr || result.message)) || '').trim();
  const line = text.split(/\r?\n/).filter(Boolean).slice(-1)[0] || '';
  return line.slice(0, 300) || 'git 命令执行失败';
}

function execGit(cwd, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      {
        cwd,
        windowsHide: true,
        timeout: Number.isFinite(options.timeout) ? options.timeout : GIT_TIMEOUT_MS,
        maxBuffer: Number.isFinite(options.maxBuffer) ? options.maxBuffer : MAX_BUFFER,
        encoding: options.binary ? 'buffer' : 'utf8',
      },
      (error, stdout, stderr) => {
        if (error) {
          resolve({
            ok: false,
            stdout: String(stdout || ''),
            stderr: String(stderr || ''),
            error,
            message: shortGitError({ stderr: String(stderr || ''), message: error.message }),
          });
        } else {
          resolve({ ok: true, stdout: options.binary ? stdout : String(stdout || ''), stderr: String(stderr || ''), error: null, message: '' });
        }
      },
    );
  });
}

/** True when a usable git executable exists (cached for the process). */
let gitAvailableCache = null;
export async function gitAvailable() {
  if (gitAvailableCache !== null) return gitAvailableCache;
  gitAvailableCache = await new Promise((resolve) => {
    execFile('git', ['--version'], { windowsHide: true, timeout: 5000 }, (error) => resolve(!error));
  });
  return gitAvailableCache;
}

function projectRootAbs(projectRoot) {
  const raw = String(projectRoot == null ? '' : projectRoot).trim();
  if (!raw) throw paperReadError('NO_PROJECT_ROOT', '未提供工程文件夹路径');
  return path.resolve(raw);
}

/**
 * Normalize a caller supplied project-relative path.
 * Rejects absolute paths and `..` traversal; keeps `/` separators.
 */
export function normalizeRelPath(relPath, { allowEmpty = false } = {}) {
  let rel = toPosix(String(relPath == null ? '' : relPath)).trim();
  while (rel.startsWith('./')) rel = rel.slice(2);
  rel = rel.replace(/\/{2,}/g, '/');
  if (!rel) {
    if (allowEmpty) return '';
    throw paperReadError('INVALID_REL_PATH', '缺少文件相对路径');
  }
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) {
    throw paperReadError('INVALID_REL_PATH', `需要工程内的相对路径: ${relPath}`);
  }
  const segments = rel.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.' || seg === '')) {
    throw paperReadError('INVALID_REL_PATH', `非法的相对路径: ${relPath}`);
  }
  if (rel.includes('\u0000')) throw paperReadError('INVALID_REL_PATH', '路径包含非法字符');
  return rel;
}

export function normalizeCommit(commit) {
  const raw = String(commit == null || commit === '' ? 'HEAD' : commit).trim();
  if (!COMMIT_ARG_RE.test(raw) || raw.includes(':')) {
    throw paperReadError('INVALID_COMMIT', `非法的版本标识: ${raw}`);
  }
  return raw;
}

/**
 * Resolve repository facts for a project root.
 * Never throws: returns isRepo:false with an `error` code string when the folder
 * is missing, not inside a work tree, or git is unavailable.
 */
export async function resolveRepo(projectRoot) {
  const result = {
    isRepo: false,
    root: null,
    branch: null,
    dirty: false,
    hasCommits: false,
    headSha: null,
    error: null,
  };
  const raw = String(projectRoot == null ? '' : projectRoot).trim();
  if (!raw) {
    result.error = 'NO_PROJECT_ROOT';
    return result;
  }
  const root = path.resolve(raw);
  let stat;
  try {
    stat = await fs.stat(root);
  } catch {
    result.error = 'PROJECT_NOT_FOUND';
    return result;
  }
  if (!stat.isDirectory()) {
    result.error = 'NOT_A_DIRECTORY';
    return result;
  }
  const inside = await execGit(root, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    if (inside.error && inside.error.code === 'ENOENT') result.error = 'GIT_NOT_INSTALLED';
    else result.error = 'NOT_A_REPO';
    return result;
  }
  const top = await execGit(root, ['rev-parse', '--show-toplevel']);
  const repoRoot = top.ok && top.stdout.trim() ? path.resolve(top.stdout.trim()) : root;

  let branch = null;
  const symbolic = await execGit(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (symbolic.ok && symbolic.stdout.trim()) branch = symbolic.stdout.trim();
  if (!branch) {
    const abbrev = await execGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const value = abbrev.ok ? abbrev.stdout.trim() : '';
    branch = value && value !== 'HEAD' ? value : null;
  }
  const head = await execGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  const status = await execGit(root, ['status', '--porcelain']);
  return {
    isRepo: true,
    root: repoRoot,
    branch,
    dirty: status.ok ? status.stdout.trim().length > 0 : false,
    hasCommits: head.ok && Boolean(head.stdout.trim()),
    headSha: head.ok && head.stdout.trim() ? head.stdout.trim() : null,
    error: null,
  };
}

/** Convert a project-relative path to a path relative to the repo root. */
function toRepoRelative(projectRoot, repoRoot, relPath) {
  const projectAbs = path.resolve(projectRoot);
  const abs = path.resolve(projectAbs, relPath);
  const insideProject = path.relative(projectAbs, abs);
  if (insideProject.startsWith('..') || path.isAbsolute(insideProject)) {
    throw paperReadError('OUTSIDE_PROJECT', `路径越界: ${relPath}`);
  }
  const repoRel = toPosix(path.relative(repoRoot, abs));
  return { repoRel, abs };
}

function isoDate(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const time = new Date(text).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : text;
}

function parseLogOutput(stdout, headSha) {
  const commits = [];
  for (const chunk of String(stdout || '').split('\u001e')) {
    const record = chunk.replace(/^[\r\n]+/, '').trimEnd();
    if (!record) continue;
    const parts = record.split('\u001f');
    if (parts.length < 5) continue;
    const sha = parts[0].trim();
    const short = parts[1].trim() || sha.slice(0, 7);
    const date = isoDate(parts[2]);
    const author = parts[3].trim();
    const subject = parts.slice(4).join('\u001f').trim();
    if (!sha) continue;
    commits.push({ sha, short, date, author, subject, isHead: Boolean(headSha) && sha === headSha });
  }
  return commits;
}

/**
 * Commit history touching `relPath` (or the whole repo when relPath is empty).
 * Returns { isRepo, root, branch, dirty, commits:[{sha,short,date,author,subject,isHead}] }.
 */
export async function gitLog(params = {}) {
  const empty = { isRepo: false, root: null, branch: null, dirty: false, commits: [], warnings: [] };
  try {
    const projectRoot = String(params.projectRoot == null ? '' : params.projectRoot).trim();
    if (!projectRoot) return { ...empty, warnings: ['未提供工程文件夹路径'] };
    const repo = await resolveRepo(projectRoot);
    if (!repo.isRepo) {
      return { isRepo: false, root: null, branch: null, dirty: false, commits: [], warnings: [] };
    }
    const projectAbs = path.resolve(projectRoot);
    const relPath = normalizeRelPath(params.relPath, { allowEmpty: true });
    let repoRel = '';
    if (relPath) {
      try {
        repoRel = toRepoRelative(projectAbs, repo.root, relPath).repoRel;
      } catch (error) {
        return {
          isRepo: true,
          root: repo.root,
          branch: repo.branch,
          dirty: repo.dirty,
          commits: [],
          warnings: [String(error && error.message ? error.message : error)],
        };
      }
      if (!repoRel || repoRel.startsWith('..')) {
        return {
          isRepo: true,
          root: repo.root,
          branch: repo.branch,
          dirty: repo.dirty,
          commits: [],
          warnings: [`文件不在 Git 仓库内: ${relPath}`],
        };
      }
    }
    const warnings = [];
    if (!repo.hasCommits) {
      return { isRepo: true, root: repo.root, branch: repo.branch, dirty: repo.dirty, commits: [], warnings: ['仓库还没有任何提交'] };
    }
    const format = ['%H', '%h', '%aI', '%an', '%s'].join('%x1f') + '%x1e';
    const baseArgs = ['-c', 'core.quotepath=false', 'log', `--max-count=${LOG_LIMIT}`, `--format=${format}`];
    const pathArgs = repoRel ? ['--', repoRel] : [];
    // Pathspecs passed to git log are relative to the *cwd*; run from the repo
    // root so that our repo-relative path is interpreted correctly even when
    // the opened project is a subfolder of the repository.
    const logCwd = repo.root;
    let run = await execGit(logCwd, ['-c', 'core.quotepath=false', 'log', '--follow', `--max-count=${LOG_LIMIT}`, `--format=${format}`, ...pathArgs]);
    if (!run.ok && repoRel) {
      warnings.push(`读取文件历史失败（已尝试去掉 --follow）: ${run.message}`);
      run = await execGit(logCwd, [...baseArgs, ...pathArgs]);
    } else if (!run.ok) {
      run = await execGit(logCwd, baseArgs);
    }
    if (!run.ok) {
      warnings.push(`读取 Git 历史失败: ${run.message}`);
      return { isRepo: true, root: repo.root, branch: repo.branch, dirty: repo.dirty, commits: [], warnings };
    }
    return {
      isRepo: true,
      root: repo.root,
      branch: repo.branch,
      dirty: repo.dirty,
      commits: parseLogOutput(run.stdout, repo.headSha),
      warnings,
    };
  } catch (error) {
    return {
      isRepo: false,
      root: null,
      branch: null,
      dirty: false,
      commits: [],
      warnings: [`Git 历史不可用: ${String(error && error.message ? error.message : error)}`],
    };
  }
}

function validateRepoRelative(repoRel) {
  const posix = toPosix(repoRel);
  if (!posix || posix.startsWith('../') || path.isAbsolute(posix)) {
    throw paperReadError('INVALID_REL_PATH', '文件不在 Git 仓库内');
  }
  return posix;
}

async function resolveToBlob(projectRoot, relPath, commit) {
  const commitArg = normalizeCommit(commit);
  const projectAbs = projectRootAbs(projectRoot);
  const repo = await resolveRepo(projectAbs);
  if (!repo.isRepo) {
    throw paperReadError('NOT_A_REPO', '当前工程不在 Git 仓库中，无法读取历史版本');
  }
  const rel = normalizeRelPath(relPath);
  const { repoRel } = toRepoRelative(projectAbs, repo.root, rel);
  const safeRepoRel = validateRepoRelative(repoRel);
  const resolved = await execGit(repo.root, ['rev-parse', '--verify', '--quiet', `${commitArg}^{commit}`]);
  const sha = resolved.ok && resolved.stdout.trim() ? resolved.stdout.trim() : commitArg;
  return { projectAbs, repo, repoRel: safeRepoRel, commit: commitArg, sha };
}

/**
 * Read a project file at a historical commit.
 * -> { content, commit: <full sha>, short, date, subject, author }
 */
export async function gitShow(params = {}) {
  const projectRoot = String(params.projectRoot == null ? '' : params.projectRoot).trim();
  if (!projectRoot) throw paperReadError('NO_PROJECT_ROOT', '未提供工程文件夹路径');
  const relPath = String(params.relPath == null ? '' : params.relPath).trim();
  if (!relPath) throw paperReadError('INVALID_REL_PATH', '缺少文件相对路径');
  const { repo, sha, repoRel } = await resolveToBlob(projectRoot, relPath, params.commit);
  const show = await execGit(repo.root, ['-c', 'core.quotepath=false', 'show', '--no-textconv', `${sha}:${repoRel}`], { binary: true });
  if (!show.ok) {
    throw paperReadError('GIT_SHOW_FAILED', `无法读取 ${params.commit || 'HEAD'} 版本的 ${relPath}: ${show.message}`, {
      commit: sha,
      relPath,
    });
  }
  const meta = await execGit(repo.root, ['show', '-s', '--format=%aI%x1f%s%x1f%an', sha]);
  let date = '';
  let subject = '';
  let author = '';
  if (meta.ok) {
    const fields = meta.stdout.replace(/\r?\n/g, '').split('\u001f');
    date = isoDate(fields[0]);
    subject = String(fields[1] || '').trim();
    author = String(fields[2] || '').trim();
  }
  return { content: decodeSource(show.stdout).text, commit: sha, short: sha.slice(0, 7), date, subject, author };
}

/**
 * Lower level helper for the diff engine: read a blob at a commit without the
 * commit metadata round-trip. `repoRoot` may be supplied by a caller that has
 * already resolved the repo, to avoid repeating `git rev-parse`.
 * Rejects with a coded error when the blob does not exist.
 */
export async function gitShowBlob(params = {}) {
  const projectRoot = String(params.projectRoot == null ? '' : params.projectRoot).trim();
  if (!projectRoot) throw paperReadError('NO_PROJECT_ROOT', '未提供工程文件夹路径');
  const relPath = String(params.relPath == null ? '' : params.relPath).trim();
  if (!relPath) throw paperReadError('INVALID_REL_PATH', '缺少文件相对路径');
  const commitArg = normalizeCommit(params.commit);
  const projectAbs = projectRootAbs(projectRoot);
  const repoRoot = params.repoRoot
    ? path.resolve(String(params.repoRoot))
    : (await resolveRepo(projectAbs)).root;
  if (!repoRoot) throw paperReadError('NOT_A_REPO', '当前工程不在 Git 仓库中');
  const rel = normalizeRelPath(relPath);
  const abs = path.resolve(projectAbs, rel);
  const repoRelRaw = toPosix(path.relative(repoRoot, abs));
  const repoRel = validateRepoRelative(repoRelRaw);
  const resolvedSha =
    typeof params.sha === 'string' && /^[0-9a-f]{40}$/.test(params.sha)
      ? params.sha
      : null;
  let sha = resolvedSha;
  if (!sha) {
    const resolved = await execGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${commitArg}^{commit}`]);
    sha = resolved.ok && resolved.stdout.trim() ? resolved.stdout.trim() : commitArg;
  }
  const show = await execGit(repoRoot, ['-c', 'core.quotepath=false', 'show', '--no-textconv', `${sha}:${repoRel}`], { binary: true });
  if (!show.ok) {
    throw paperReadError('GIT_BLOB_NOT_FOUND', `Git 版本 ${params.commit || 'HEAD'} 中不存在 ${relPath}`, {
      commit: sha,
      repoRel,
    });
  }
  return { content: decodeSource(show.stdout).text, commit: sha, short: sha.slice(0, 7) };
}
