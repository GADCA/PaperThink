import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const DATA_DIRECTORY = '.paperthink';
export const LEGACY_DATA_DIRECTORY = '.paperread';

function statDirectory(directory) {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) {
    throw Object.assign(new Error('PaperThink 数据路径必须是普通目录：' + directory), { code: 'DATA_DIRECTORY' });
  }
  return stat;
}

function migrateDirectory(root) {
  const directory = path.resolve(root, DATA_DIRECTORY);
  const legacy = path.resolve(root, LEGACY_DATA_DIRECTORY);
  const current = statDirectory(directory);
  if (!statDirectory(legacy)) return { directory, moved: false, conflict: false };
  if (current && fs.readdirSync(directory).length) {
    if (fs.readdirSync(legacy).length) return { directory, moved: false, conflict: true };
    fs.rmdirSync(legacy);
    return { directory, moved: false, conflict: false };
  }
  // Only an empty destination may be removed. The legacy directory moves
  // as a whole on the same volume, including files unknown to this version.
  if (current) fs.rmdirSync(directory);
  try {
    fs.renameSync(legacy, directory);
  } catch (error) {
    if (error.code === 'ENOENT' && statDirectory(directory) && !statDirectory(legacy)) {
      return { directory, moved: false, conflict: false };
    }
    throw Object.assign(new Error('无法迁移 PaperThink 数据目录，原有文件仍保留。请关闭旧版程序后重试。'), {
      code: 'DATA_DIRECTORY_MIGRATION', cause: error,
    });
  }
  return { directory, moved: true, conflict: false };
}

export function updateDataReference(value) {
  return value.replace(/^(?:\.[\\/])?\.paperread(?=[\\/]|$)/, DATA_DIRECTORY);
}

function refreshInstructions(directory) {
  for (const name of ['AI_REVIEW_GUIDE.md', 'README.md']) {
    const file = path.join(directory, name);
    const temporary = file + '.tmp-' + randomUUID();
    try {
      if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
      const text = fs.readFileSync(file, 'utf8');
      const next = text.replaceAll(LEGACY_DATA_DIRECTORY, DATA_DIRECTORY);
      if (next === text) continue;
      fs.writeFileSync(temporary, next, { flag: 'wx' });
      fs.renameSync(temporary, file);
    } catch {
      // Legacy review files stay readable even if the old instructions are
      // malformed or locked. The next normal save regenerates the guide.
    } finally {
      try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
    }
  }
}

export function inspectProjectData(root) {
  const result = migrateDirectory(root);
  if (result.moved) refreshInstructions(result.directory);
  return result;
}

export function projectDataDirectory(root) {
  return inspectProjectData(root).directory;
}

export function globalDataDirectory(home) {
  // Existing settings stay accessible if an older process still holds files open.
  try { return migrateDirectory(home).directory; }
  catch (error) {
    const old = path.resolve(home, LEGACY_DATA_DIRECTORY);
    if (fs.lstatSync(old, { throwIfNoEntry: false })?.isDirectory()) return old;
    throw error;
  }
}
