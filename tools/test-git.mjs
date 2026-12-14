/**
 * Standalone test of lib/host/git.js + lib/host/project.js.
 *   node paperread-plugin/tools/test-git.mjs
 *
 * Creates a throw-away git repository under fixtures/.tmp-git-<pid>/, exercises
 * gitLog/gitShow (including --follow over a rename and project-in-subdir
 * resolution) and openProject/resolveInside, then removes the fixture.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitLog, gitShow, resolveRepo } from '../lib/host/git.js';
import { gitInfo, openProject, resolveInside } from '../lib/host/project.js';

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE = path.resolve(TOOLS_DIR, '..');
const FIXTURES_DIR = path.join(WORKSPACE, 'fixtures');
// Non-repository fixtures must not inherit the enclosing PaperThink checkout.
process.env.GIT_CEILING_DIRECTORIES = [process.env.GIT_CEILING_DIRECTORIES, FIXTURES_DIR]
  .filter(Boolean).join(path.delimiter);
const TMP_DIR = path.join(FIXTURES_DIR, `.tmp-git-${process.pid}`);

let passed = 0;
let failed = 0;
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

function samePath(name, actual, expected) {
  check(
    name,
    typeof actual === 'string' && path.resolve(actual).toLowerCase() === path.resolve(expected).toLowerCase(),
    `expected ${expected}, got ${actual}`,
  );
}

async function rejectsCode(name, promise, code) {
  try {
    await promise;
    check(name, false, 'expected a rejection, but it resolved');
  } catch (error) {
    check(name, error && error.code === code, `expected code ${code}, got ${error && error.code}: ${error && error.message}`);
  }
}

function run(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`git ${args.join(' ')} failed: ${String(stderr || error.message).trim()}`));
      else resolve(String(stdout || ''));
    });
  });
}

async function writeFile(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

const V1 = `\\documentclass{article}
\\begin{document}
\\section{Introduction}
This is the first version of the paragraph.
\\end{document}
`;

const V2 = `\\documentclass{article}
\\begin{document}
\\section{Introduction}
This is the second, revised version of the paragraph.
\\end{document}
`;

async function gitAvailable() {
  try {
    await run(FIXTURES_DIR, ['--version']);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (!(await gitAvailable())) {
    console.log('SKIP git executable not available');
    return;
  }
  await fs.mkdir(TMP_DIR, { recursive: true });
  const repo = path.join(TMP_DIR, 'repo');
  const projectDir = path.join(repo, 'my paper');
  const mainPath = path.join(projectDir, 'main.tex');

  await fs.mkdir(projectDir, { recursive: true });
  await run(repo, ['init', '-b', 'main']);
  await run(repo, ['config', 'user.email', 'paperread@example.com']);
  await run(repo, ['config', 'user.name', 'PaperThink Tester']);
  await run(repo, ['config', 'commit.gpgsign', 'false']);

  await writeFile(mainPath, V1);
  await writeFile(path.join(projectDir, 'chapters', 'intro.tex'), 'Chapter one content.\n');
  await writeFile(path.join(repo, 'app.tex'), 'Appendix content in version one.\n');
  await run(repo, ['add', '-A']);
  await run(repo, ['commit', '-m', 'initial paper']);
  const firstSha = (await run(repo, ['rev-parse', 'HEAD'])).trim();

  await writeFile(mainPath, V2);
  await run(repo, ['add', '-A']);
  await run(repo, ['commit', '-m', 'revise introduction']);

  await run(repo, ['mv', 'app.tex', 'appendix.tex']);
  await run(repo, ['commit', '-m', 'rename appendix']);
  const headSha = (await run(repo, ['rev-parse', 'HEAD'])).trim();

  // Dirty the working tree on purpose (log/show must still work).
  await writeFile(mainPath, `${V2}% local uncommitted edit\n`);

  /* ------------------------------------------------------------- resolveRepo */
  const repoInfo = await resolveRepo(projectDir);
  equal('resolveRepo isRepo', repoInfo.isRepo, true);
  samePath('resolveRepo repo root', repoInfo.root, repo);
  equal('resolveRepo branch', repoInfo.branch, 'main');
  equal('resolveRepo dirty', repoInfo.dirty, true);
  equal('resolveRepo hasCommits', repoInfo.hasCommits, true);
  equal('resolveRepo headSha', repoInfo.headSha, headSha);

  const outside = await resolveRepo(path.join(TMP_DIR, 'does-not-exist'));
  equal('resolveRepo missing dir isRepo', outside.isRepo, false);
  equal('resolveRepo missing dir error', outside.error, 'PROJECT_NOT_FOUND');

  /* ------------------------------------------------------------------ gitLog */
  const log = await gitLog({ projectRoot: projectDir, relPath: 'main.tex' });
  equal('gitLog isRepo', log.isRepo, true);
  equal('gitLog branch', log.branch, 'main');
  equal('gitLog dirty', log.dirty, true);
  equal('gitLog commit count (touching main.tex)', log.commits.length, 2);
  const [newest, oldest] = log.commits;
  equal('gitLog newest subject', newest.subject, 'revise introduction');
  equal('gitLog newest isHead', newest.isHead, false); // HEAD is the rename commit, which does not touch main.tex
  check('gitLog newest sha looks like a sha', /^[0-9a-f]{40}$/.test(newest.sha), newest.sha);
  check('gitLog newest short sha', typeof newest.short === 'string' && newest.short.length >= 7, newest.short);
  check('gitLog date is ISO', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(newest.date), newest.date);
  equal('gitLog author', newest.author, 'PaperThink Tester');
  equal('gitLog oldest subject', oldest.subject, 'initial paper');
  equal('gitLog oldest isHead', oldest.isHead, false);
  equal('gitLog oldest sha', oldest.sha, firstSha);

  const logFromRoot = await gitLog({ projectRoot: repo, relPath: 'my paper/main.tex' });
  equal('gitLog from repo root uses repo-relative path', logFromRoot.commits.length, 2);

  const renamed = await gitLog({ projectRoot: repo, relPath: 'appendix.tex' });
  equal('gitLog --follow rename count', renamed.commits.length, 2);
  check(
    'gitLog --follow rename subjects',
    renamed.commits.some((commit) => commit.subject === 'initial paper') &&
      renamed.commits.some((commit) => commit.subject === 'rename appendix'),
    renamed.commits.map((commit) => commit.subject).join(' | '),
  );
  equal('gitLog isHead marks the HEAD commit', renamed.commits[0].isHead, true);
  equal('gitLog isHead commit sha', renamed.commits[0].sha, headSha);

  const noRepoLog = await gitLog({ projectRoot: path.join(TMP_DIR, 'plain-dir'), relPath: 'main.tex' });
  equal('gitLog outside repo isRepo', noRepoLog.isRepo, false);
  equal('gitLog outside repo commits', noRepoLog.commits.length, 0);
  const missingLog = await gitLog({ projectRoot: path.join(TMP_DIR, 'nope'), relPath: 'main.tex' });
  equal('gitLog missing dir isRepo', missingLog.isRepo, false);

  // Untracked file: repository exists, but the file has no history -> empty commit list.
  await writeFile(path.join(projectDir, 'untracked.tex'), '\\documentclass{article}\n');
  const untrackedLog = await gitLog({ projectRoot: projectDir, relPath: 'untracked.tex' });
  equal('gitLog untracked file isRepo', untrackedLog.isRepo, true);
  equal('gitLog untracked file commits', untrackedLog.commits.length, 0);

  /* ----------------------------------------------------------------- gitShow */
  const showHead = await gitShow({ projectRoot: projectDir, relPath: 'main.tex', commit: 'HEAD' });
  equal('gitShow HEAD returns latest content', showHead.content, V2);
  equal('gitShow resolves commit sha', showHead.commit, headSha);
  equal('gitShow short sha', showHead.short, headSha.slice(0, 7));
  check('gitShow date', /^\d{4}-\d{2}-\d{2}T/.test(showHead.date), showHead.date);
  equal('gitShow subject of HEAD commit', showHead.subject, 'rename appendix');

  const showFirst = await gitShow({ projectRoot: projectDir, relPath: 'main.tex', commit: firstSha });
  equal('gitShow historical content', showFirst.content, V1);
  equal('gitShow historical commit', showFirst.commit, firstSha);
  equal('gitShow historical subject', showFirst.subject, 'initial paper');

  await rejectsCode(
    'gitShow invalid commit syntax rejects',
    gitShow({ projectRoot: projectDir, relPath: 'main.tex', commit: '--help' }),
    'INVALID_COMMIT',
  );
  await rejectsCode(
    'gitShow unknown commit rejects',
    gitShow({ projectRoot: projectDir, relPath: 'main.tex', commit: 'deadbeefdeadbeef' }),
    'GIT_SHOW_FAILED',
  );
  await rejectsCode(
    'gitShow missing file rejects',
    gitShow({ projectRoot: projectDir, relPath: 'missing.tex', commit: 'HEAD' }),
    'GIT_SHOW_FAILED',
  );
  await rejectsCode(
    'gitShow outside repo rejects',
    gitShow({ projectRoot: path.join(TMP_DIR, 'plain-dir'), relPath: 'main.tex', commit: 'HEAD' }),
    'NOT_A_REPO',
  );

  /* ------------------------------------------------------------------- gitInfo */
  await fs.mkdir(path.join(TMP_DIR, 'plain-dir'), { recursive: true });
  const info = await gitInfo(projectDir);
  equal('gitInfo isRepo', info.isRepo, true);
  equal('gitInfo branch', info.branch, 'main');
  equal('gitInfo dirty', info.dirty, true);
  samePath('gitInfo root', info.root, repo);
  const infoOutside = await gitInfo(path.join(TMP_DIR, 'plain-dir'));
  equal('gitInfo outside repo isRepo', infoOutside.isRepo, false);
  equal('gitInfo outside repo root', infoOutside.root, null);

  /* --------------------------------------------------------------- openProject */
  const project = await openProject({ path: projectDir });
  samePath('openProject root', project.root, projectDir);
  equal('openProject mainRelPath', project.mainRelPath, 'main.tex');
  samePath('openProject mainAbsPath', project.mainAbsPath, mainPath);
  check(
    'openProject lists tex files',
    Array.isArray(project.texFiles) &&
      project.texFiles.some((file) => file.rel === 'main.tex') &&
      project.texFiles.some((file) => file.rel === 'chapters/intro.tex'),
    JSON.stringify(project.texFiles.map((file) => file.rel)),
  );
  check(
    'openProject texFiles entries have size/mtime',
    project.texFiles.every((file) => typeof file.size === 'number' && typeof file.mtime === 'number'),
  );
  equal('openProject git.isRepo', project.git.isRepo, true);
  equal('openProject git.branch', project.git.branch, 'main');
  equal('openProject git.dirty', project.git.dirty, true);
  check('openProject warnings is array', Array.isArray(project.warnings), JSON.stringify(project.warnings));

  const pinned = await openProject({ path: mainPath });
  samePath('openProject accepts a .tex file path', pinned.root, projectDir);
  equal('openProject pinned mainRelPath', pinned.mainRelPath, 'main.tex');

  // Shallowest main.tex wins.
  const nested = path.join(TMP_DIR, 'nested');
  await writeFile(path.join(nested, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nroot\n\\end{document}\n');
  await writeFile(
    path.join(nested, 'sub', 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\ndeep\n\\end{document}\n',
  );
  const nestedProject = await openProject({ path: nested });
  equal('openProject prefers shallowest main.tex', nestedProject.mainRelPath, 'main.tex');

  // Fallback: no main.tex but a root .tex with \documentclass.
  const fallback = path.join(TMP_DIR, 'fallback');
  await writeFile(
    path.join(fallback, 'paper.tex'),
    '\\documentclass[11pt]{article}\n\\begin{document}\nhello\n\\end{document}\n',
  );
  const fallbackProject = await openProject({ path: fallback });
  equal('openProject fallback document tex', fallbackProject.mainRelPath, 'paper.tex');
  check(
    'openProject fallback warning',
    fallbackProject.warnings.some((warning) => String(warning).includes('main.tex')),
    JSON.stringify(fallbackProject.warnings),
  );

  const emptyProject = await openProject({ path: path.join(TMP_DIR, 'plain-dir') });
  equal('openProject empty dir mainRelPath', emptyProject.mainRelPath, null);
  check('openProject empty dir warning', emptyProject.warnings.length > 0);
  equal('openProject empty dir git.isRepo', emptyProject.git.isRepo, false);

  await rejectsCode('openProject missing folder rejects', openProject({ path: path.join(TMP_DIR, 'nope') }), 'NOT_FOUND');
  await rejectsCode('openProject empty path rejects', openProject({}), 'NO_PATH');
  const textFile = path.join(TMP_DIR, 'plain-dir', 'notes.txt');
  await writeFile(textFile, 'not a paper\n');
  await rejectsCode('openProject non-tex file rejects', openProject({ path: textFile }), 'NOT_DIRECTORY');

  /* -------------------------------------------------------------- resolveInside */
  samePath(
    'resolveInside accepts nested path',
    resolveInside(projectDir, 'chapters/intro.tex'),
    path.join(projectDir, 'chapters', 'intro.tex'),
  );
  let traversalCode = null;
  try {
    resolveInside(projectDir, '../outside.txt');
  } catch (error) {
    traversalCode = error.code;
  }
  equal('resolveInside rejects traversal', traversalCode, 'OUTSIDE_PROJECT');
  let absoluteCode = null;
  try {
    resolveInside(projectDir, path.join(TMP_DIR, 'outside.txt'));
  } catch (error) {
    absoluteCode = error.code;
  }
  equal('resolveInside rejects absolute escape', absoluteCode, 'OUTSIDE_PROJECT');
}

try {
  await main();
} catch (error) {
  failed += 1;
  failures.push('unexpected exception');
  console.error(`FAIL unexpected exception -- ${error && error.stack ? error.stack : error}`);
} finally {
  await fs.rm(TMP_DIR, { recursive: true, force: true }).catch(() => {});
}

console.log('');
console.log(`test-git: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
