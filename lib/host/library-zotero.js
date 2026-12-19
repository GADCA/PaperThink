import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { lstat } from 'node:fs/promises';

const key = /^[A-Z0-9]{8}$/;
const validKey = s => typeof s === 'string' && key.test(s);
const base = 'http://127.0.0.1:23119/api/';
const person = c => c.name || [c.firstName, c.lastName].filter(Boolean).join(' ');
export const normalizeDOI = value => String(value || '').trim().toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, '');

export function zoteroClient(request = fetch) {
  let instance;
  async function send(route, options = {}) {
    const headers = { 'Zotero-API-Version': '3', ...options.headers };
    if (instance) headers['Zotero-Server-ID'] = instance;
    let r;
    try {
      r = await request(base + route, { ...options, headers, redirect: 'error', signal: AbortSignal.timeout(route === 'local/authorize' ? 120000 : 12000) });
    } catch { if (options.method) throw Error('写入结果未确认，请刷新后重新预览。'); throw Error('无法连接本机 Zotero，请确认桌面程序已启动。'); }
    const server = r.headers.get('Zotero-Server-ID') || '';
    if (r.status === 412 || (instance && instance !== server && r.ok))
      throw Error('文献库或条目有变化，请刷新后重试。');
    if (r.status === 403) throw Error('Zotero 未授权。请检查设置 → 高级 → 允许本机其他应用与 Zotero 通信，或检查写入权限。');
    if (!r.ok) throw Object.assign(Error('Zotero 请求未完成（HTTP ' + r.status + '）'), { status: r.status });
    if (instance === undefined) instance = server;
    return r;
  }

  async function pages(route, observe) {
    const result = [], seen = new Set();
    for (;;) {
      const r = await send(route + (route.includes('?') ? '&' : '?') + 'limit=100&start=' + result.length);
      observe?.(r.headers.get('Last-Modified-Version'));
      const batch = await r.json();
      if (!Array.isArray(batch)) throw Error('Zotero 返回的列表无法识别。');
      for (const item of batch) {
        const id = item.key || item.id;
        if (!id || seen.has(id)) throw Error('同步期间文献列表发生变化，请重试。');
        seen.add(id);
        result.push(item);
      }
      const total = r.headers.get('Total-Results');
      if (total !== null ? result.length === Number(total) : batch.length < 100) return result;
      if (!batch.length || (total !== null && result.length > Number(total))) throw Error('文献列表不完整，请重新同步。');
    }
  }

  async function discover(group = 0) {
    if (!Number.isSafeInteger(group) || group < 0) throw Error('无效的文献库。');
    const library = group ? 'groups/' + group : 'users/0';
    const collections = (await pages(library + '/collections')).map(({key, data}) =>
      ({ key, name: data.name, parent: data.parentCollection || '' }));
    const groups = group ? [] : await pages('users/0/groups').catch(error => {
      if (error.status === 404) return [];
      throw error;
    });
    return { library, group, instance, collections, groups: groups.map(g => ({ id: g.id, name: g.data.name })) };
  }

  async function locate(library, id) {
    if (!validKey(id)) throw Error('无效附件。');
    const location = (await (await send(library + '/items/' + id + '/file/view/url')).text()).trim();
    let url;
    try { url = new URL(location); }
    catch { throw Error('附件地址不可用。'); }
    if (url.protocol !== 'file:' || url.host) throw Error('附件不在本机。');
    let file;
    try { file = fileURLToPath(url); }
    catch { throw Error('附件地址不可用。'); }
    if (path.extname(file).toLowerCase() !== '.pdf') throw Error('附件不是 PDF。');
    return file;
  }

  async function read(scope, previous = [], progress = () => {}, observe) {
    const info = await discover(scope.group);
    if (scope.instance !== info.instance) throw Error('Zotero 实例已变化，请重新选择文献库。');
    const { library, collections } = info;
    const selected = new Set(scope.keys || []);
    if ([...selected].some(k => !collections.some(c => c.key === k))) throw Error('所选分类已不存在，请重新选择。');
    if (scope.children) {
      const add = parent => {
        for (const c of collections) if (c.parent === parent && !selected.has(c.key)) {
          selected.add(c.key);
          add(c.key);
        }
      };
      for (const k of selected) add(k);
    }
    const rows = new Map();
    // Limit metadata reads to selected collections. Children are fetched separately below.
    for (const k of selected.size ? selected : ['']) {
      const route = library + (k ? '/collections/' + k : '') + '/items';
      for (const item of await pages(route,observe)) {
        if (!validKey(item.key) || !item.data?.itemType) throw Error('无效的 Zotero 条目。');
        if (!item.data.deleted) rows.set(item.key, item);
      }
    }
    const items = [], byKey = new Map();
    for (const {key, data: d, meta} of rows.values()) {
      if (['note','annotation'].includes(d.itemType) || (d.itemType === 'attachment' &&
        (d.parentItem || !isPDF(d)))) continue;
      const item = { key, title: d.title || d.filename || '未命名文献', type: d.itemType,
        authors: (d.creators || []).filter(c => c.creatorType === 'author').map(person),
        year: (meta?.parsedDate || d.date || '').match(/\b\d{4}\b/)?.[0] || '',
        journal: d.publicationTitle || d.proceedingsTitle || d.conferenceName || d.bookTitle || '',
        repository: d.repository || d.archive || '', arxiv: /arxiv\.org\/(abs|pdf)\//i.test(d.url || ''),
        doi: normalizeDOI(d.DOI), date: d.date, volume: d.volume, issue: d.issue, pages: d.pages,
        issn: d.ISSN, isbn: d.ISBN, language: d.language, abstract: d.abstractNote || '',
        tags: (d.tags || []).map(t => t.tag), collections: d.collections || [], files: [] };
      byKey.set(key, item);
      items.push(item);
    }
    if (selected.size) {
      await pool(items.filter(i => i.type !== 'attachment' && rows.get(i.key).meta?.numChildren !== 0), async i => {
        for (const a of await pages(library + '/items/' + i.key + '/children')) {
          if (a.data.parentItem === i.key && !a.data.deleted) rows.set(a.key, a);
        }
      });
    }
    const old = new Map(previous.flatMap(i => i.files.map(f => [f.key, f])));
    const jobs = [];
    function isPDF(d) { return d.contentType === 'application/pdf' || /\.pdf$/i.test(d.filename || ''); }
    for (const a of rows.values()) {
      const d = a.data;
      const parent = byKey.get(d.parentItem || a.key);
      if (parent && d.itemType === 'attachment' && isPDF(d)) {
        const file = { key: a.key, name: d.filename || d.title || 'PDF', version: a.version, mode: d.linkMode };
        parent.files.push(file);
        jobs.push(file);
      }
    }
    let done = 0;
    await pool(jobs, async f => {
      const prior = old.get(f.key);
      // Moving a linked storage directory does not always change attachment versions.
      const present = file => file && lstat(file).then(s => s.isFile(), () => false);
      if (instance && f.version && f.version === prior?.version && await present(prior.path)) f.path = prior.path;
      else {
        try {
          const file = await locate(library, f.key);
          if (await present(file)) f.path = file;
        }
        catch (e) { if (![400,404,410].includes(e.status) && !/附件/.test(e.message)) throw e; }
      }
      progress(++done, jobs.length);
    });
    return { items, info };
  }

  return { discover, read, send, locate };
}

async function pool(values, task) {
  const it = values.values();
  await Promise.all(Array.from({length: Math.min(5, values.length)}, async () => {
    for (const v of it) await task(v);
  }));
}
