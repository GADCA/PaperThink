import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { localPath } from './writing.js';
import { writeJsonAtomic } from './settings.js';

const scopes = new Set(['project', 'theorem', 'proof', 'assumption', 'abstract', 'introduction', 'simulation', 'remark']);
const writes = new Map();
const ledger = '.paperthink/writing-feedback.json';

async function read(root) {
  await localPath(root, '.paperthink', true);
  const file = await localPath(root, ledger, true);
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    if (data?.version !== 1 || !Array.isArray(data.rules)) throw new Error('format');
    return data.rules.filter((rule) => typeof rule?.id === 'string' && typeof rule.text === 'string' && scopes.has(rule.scope));
  } catch (cause) {
    if (cause.code === 'ENOENT') return [];
    throw new Error('无法读取工程写作规则。');
  }
}

export function writingFeedback(root, change) {
  if (!change) return read(root);
  const previous = writes.get(root);
  const next = (previous || Promise.resolve()).catch(() => {}).then(async () => {
    const rules = await read(root);
    const { action, id, scope } = change;
    let updated;
    if (action === 'remove' || action === 'exclude') {
      const rule = rules.find((item) => item.id === id);
      if (!rule) return rules;
      updated = action === 'remove' ? rules.filter((item) => item.id !== id) :
        rules.map((item) => item.id === id ? { ...item, enabled: item.enabled === false } : item);
    } else if (action === 'save') {
      const text = typeof change.text === 'string' ? change.text.trim() : '';
      if (!text || text.length > 1200 || !scopes.has(scope)) throw new Error('请输入 1 至 1200 字的规则并选择适用范围。');
      if (id && !rules.some((item) => item.id === id)) throw new Error('这条规则已变动，请刷新后重试。');
      const existing = rules.find((item) => item.id === id || (!id && item.scope === scope && item.text === text));
      if (!existing && rules.length >= 60) throw new Error('工程已保存 60 条写作规则，请整理后再新增。');
      const rule = { id: existing?.id || randomUUID(), scope, text, enabled: existing?.enabled !== false,
        updatedAt: new Date().toISOString() };
      updated = [rule, ...rules.filter((item) => item.id !== rule.id)];
    } else {
      throw new Error('无效的写作规则操作。');
    }
    if (updated.filter(({ enabled }) => enabled !== false).reduce((size, rule) => size + rule.text.length, 0) > 8000) {
      throw new Error('启用的规则总长度超过 8000 字，请先精简或暂停部分规则。');
    }
    await writeJsonAtomic(await localPath(root, ledger, true), { version: 1, rules: updated }, { allowInPlace: false });
    return updated;
  });
  writes.set(root, next);
  return next.finally(() => { if (writes.get(root) === next) writes.delete(root); });
}
