import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { localPath } from './writing.js';
import { paperThinkHome, writeJsonAtomic } from './settings.js';

const scopes = new Set(['project', 'theorem', 'proof', 'assumption', 'abstract', 'introduction', 'simulation', 'remark']);
const writes = new Map();
const ledger = '.paperthink/writing-feedback.json';

async function read(root, personal=false) {
  if(!personal)await localPath(root, '.paperthink', true);
  const file = await localPath(root, personal?'personal-writing.json':ledger, true);
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    if (data?.version !== 1 || !Array.isArray(data.rules)) throw new Error('format');
    return data.rules.filter((rule) => typeof rule?.id === 'string' && typeof rule.text === 'string' && scopes.has(rule.scope));
  } catch (cause) {
    if (cause.code === 'ENOENT') return [];
    throw new Error('无法读取工程写作规则。');
  }
}

// Never merge across scopes, paraphrase a constraint or lose an audit flag.
export function compactRules(rules) {
  const seen=new Map(),out=[];
  for(const rule of rules){
    if(rule.enabled===false){out.push(rule);continue;}
    const key=JSON.stringify([rule.scope,rule.text.trim()]);
    const index=seen.get(key);
    if(index===undefined){
      seen.set(key,out.length);
      out.push(rule);
    }else if(rule.audit && !out[index].audit) out[index]={...out[index],audit:true};
  }
  return out;
}

export async function applicableRules(root) {
  const [project,personal]=await Promise.all([writingFeedback(root),writingFeedback(root,null,true)]);
  return compactRules([...project.map(rule=>({...rule,personal:false})),...personal.map(rule=>({...rule,personal:true}))]);
}

export function writingFeedback(root, change, personal=false) {
  if(personal)root=paperThinkHome();
  if (!change) return read(root,personal);
  const previous = writes.get(root);
  const next = (previous || Promise.resolve()).catch(() => {}).then(async () => {
    const rules = await read(root,personal);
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
      const rule = { id: existing?.id || randomUUID(), scope, text, audit:change.audit===true, enabled: existing?.enabled !== false,
        updatedAt: new Date().toISOString() };
      updated = [rule, ...rules.filter((item) => item.id !== rule.id)];
    } else {
      throw new Error('无效的写作规则操作。');
    }
    if (updated.filter(({ enabled }) => enabled !== false).reduce((size, rule) => size + rule.text.length, 0) > 8000) {
      throw new Error('启用的规则总长度超过 8000 字，请先精简或暂停部分规则。');
    }
    const active=updated.filter(r=>r.enabled!==false);
    if(personal && active.reduce((n,r)=>n+r.text.length,0)>2000)throw Error('跨工程偏好最多启用 2000 字，请精简或暂停部分规则。');
    if(active.filter(r=>r.audit).length>4)throw Error('每组最多启用 4 条逐项审阅规则。');
    await writeJsonAtomic(await localPath(root, personal?'personal-writing.json':ledger, true), { version: 1, rules: updated }, { allowInPlace: false });
    return updated;
  });
  writes.set(root, next);
  return next.finally(() => { if (writes.get(root) === next) writes.delete(root); });
}
