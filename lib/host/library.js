import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { paperThinkHome } from './settings.js';
import { projectDataDirectory } from './data-directory.js';
import { zoteroClient } from './library-zotero.js';
import { prepareExport } from './library-sync.js';
import { pickDirectory, pickPDF } from './picker.js';

const uid = s => createHash('sha256').update(s).digest('hex').slice(0,32);
const isPDF = s => path.extname(s).toLowerCase() === '.pdf';
async function json(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
async function atomic(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(data), { flag:'wx', mode:0o600 });
  await fs.rename(tmp,file);
}
async function plainDir(dir, create = false) {
  if (create) await fs.mkdir(dir).catch(e => { if (e.code !== 'EEXIST') throw e; });
  const s = await fs.lstat(dir).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (s && !s.isDirectory()) throw Error('文献目录不能是链接或普通文件。');
  return !!s;
}

async function catalog(directory) {
  await fs.mkdir(directory, { recursive:true });
  // The server also runs on Node 18. Fall back to atomic JSON on older runtimes.
  const sqlite = await import('node:sqlite').catch(() => null);
  const fallback = path.join(directory, 'catalog.json');
  if (!sqlite || await fs.stat(fallback).catch(() => null)) {
    if (await fs.stat(path.join(directory, 'catalog.sqlite')).catch(() => null)) throw Error('请使用支持 SQLite 的 Node.js 运行时打开此文献库。');
    const records = await json(fallback, {});
    return { all: () => Object.values(records), close() {},
      async save(id, source) {
        const next = { ...records, [id]:source };
        if (!source) delete next[id];
        await atomic(fallback, next);
        if (source) records[id] = source;
        else delete records[id];
      } };
  }
  const db = new sqlite.DatabaseSync(path.join(directory, 'catalog.sqlite'));
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS papers(source TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(source,id))');
  const get = db.prepare('SELECT data FROM papers WHERE source=? ORDER BY rowid');
  const upsert = db.prepare('INSERT INTO papers VALUES(?,?,?) ON CONFLICT(source,id) DO UPDATE SET data=excluded.data WHERE data<>excluded.data');
  return {
    all: () => db.prepare('SELECT id,data FROM sources').all().map(s => ({
      ...JSON.parse(s.data), items:get.all(s.id).map(row => JSON.parse(row.data)) })),
    save(id, source) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (source) {
          const {items, ...meta} = source;
          db.prepare('INSERT OR REPLACE INTO sources VALUES(?,?)').run(id, JSON.stringify(meta));
          const removed = new Set(db.prepare('SELECT id FROM papers WHERE source=?').all(id).map(r => r.id));
          for (const item of items) {
            upsert.run(id,item.id,JSON.stringify(item));
            removed.delete(item.id);
          }
          const del = db.prepare('DELETE FROM papers WHERE source=? AND id=?');
          for (const key of removed) del.run(id,key);
        } else {
          db.prepare('DELETE FROM papers WHERE source=?').run(id);
          db.prepare('DELETE FROM sources WHERE id=?').run(id);
        }
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
    },
    close: () => db.close(),
  };
}

async function scan(dir, source, base = dir) {
  const result = [];
  for (const entry of await fs.readdir(dir, { withFileTypes:true })) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink() || entry.name === 'node_modules') continue;
    const file = path.join(dir,entry.name);
    if (entry.isDirectory()) result.push(...await scan(file,source,base));
    if (!entry.isFile() || !isPDF(file)) continue;
    const relative = path.relative(base,file).split(path.sep).join('/');
    const id = uid(source + ':' + relative);
    result.push({ id, source, title:path.basename(file,path.extname(file)), authors:[], tags:[],
      collections:[], files:[{key:id, name:relative, path:file}] });
  }
  return result;
}

async function project(root, create = false) {
  const dir = path.join(projectDataDirectory(root),'references');
  if (create) await plainDir(path.dirname(dir),true);
  const exists = await plainDir(dir,create);
  const manifest = path.join(dir,'manifest.json');
  if (exists && (await fs.lstat(manifest).catch(() => null))?.isSymbolicLink()) throw Error('工程文献清单不能是链接。');
  const data = await json(manifest, { schema:1, id:randomUUID(), refs:{}, folders:[] });
  if (data.schema !== 1 || !data.refs || !Array.isArray(data.folders)) throw Error('无法识别工程文献清单。');
  const folders = (await fs.readdir(root,{withFileTypes:true})).filter(e => e.isDirectory() &&
    /^(references?|refs|literature|papers|参考文献|参考资料|参考文件)$/i.test(e.name)).map(e => e.name);
  const papers = path.join(dir,'papers');
  const items = await plainDir(papers,create) ? await scan(papers,'project') : [];
  for (const name of folders) if (data.folders.includes(name))
    items.push(...await scan(path.join(root,name),'project',root));
  return { data, manifest, papers, items, folders };
}

async function pdfCheck(file) {
  if (!file || !isPDF(file) || !path.isAbsolute(file)) return false;
  if (!(await fs.lstat(file).catch(() => null))?.isFile()) return false;
  if (await fs.realpath(file).catch(() => null) !== file && process.platform !== 'win32') return false;
  const reader = await fs.open(file,'r').catch(() => null);
  if (!reader) return false;
  try { return (await reader.read(Buffer.alloc(1024),0,1024,0)).buffer.includes('%PDF-'); }
  finally { await reader.close(); }
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// Compare only selected local references against the connected scope. Size is
// a cheap filter, never an identity. A supplement can belong to multiple items.
async function matchReferences(source, items, refs) {
  const local = [], sizes = new Set();
  const stat = async file => {
    if (!file) return;
    const info = await fs.lstat(file).catch(() => null);
    if (info?.isFile()) return info.size;
  };
  for (const id of Object.keys(refs)) {
    const item = items.get(id);
    if (!item || item.key || item.files.length !== 1) continue;
    const file = item.files[0].path;
    if (!await pdfCheck(file)) continue;
    const size = await stat(file);
    if (size === undefined) continue;
    local.push({item,file,size});
    sizes.add(size);
  }
  if (!local.length) throw Error('请先把工程文件或本地目录中的 PDF 加入工程参考。');
  const candidates = new Map();
  for (const paper of source.items) {
    for (const f of paper.files) {
      const size = await stat(f.path);
      if (!sizes.has(size)) continue;
      const hash = await digest(f.path);
      if (!candidates.has(hash)) candidates.set(hash,new Map());
      candidates.get(hash).set(paper.id,paper);
    }
  }
  const matches = [], ambiguous = [], unmatched = [];
  for (const {item,file} of local) {
    const hash = await digest(file);
    const found = candidates.get(hash);
    const name = item.files[0].name;
    if (!found) unmatched.push(name);
    else if (found.size > 1) ambiguous.push(name);
    else {
      const [target] = found.values();
      matches.push({id:item.id,hash,target:target.id,name,title:target.title});
    }
  }
  return {matches,ambiguous,unmatched};
}
async function importPDF(proj, {name, content}) {
  if (typeof name !== 'string' || /[<>:"/\\|?*\x00-\x1f]/.test(name) || name.startsWith('.') || !isPDF(name) ||
    /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) throw Error('请选择有效的 PDF 文件名。');
  const bytes = Buffer.from(content,'base64');
  if (!bytes.subarray(0,1024).includes('%PDF-')) throw Error('文件缺少 PDF 标识。');
  const sha = createHash('sha256').update(bytes).digest('hex');
  for (const item of proj.items) {
    const file = item.files[0].path;
    if ((await fs.stat(file)).size === bytes.length && await digest(file) === sha) return item;
  }
  const target = path.join(proj.papers,name);
  try { await fs.writeFile(target,bytes,{flag:'wx'}); }
  catch (e) { if (e.code === 'EEXIST') throw Error('同名 PDF 内容不同，请重命名后导入。'); throw e; }
  return (await scan(proj.papers,'project')).find(i => i.files[0].path === target);
}

function snapshot(item) {
  const { files, abstract, ...row } = item;
  return row;
}
export function createLibrary({ directory = path.join(paperThinkHome(),'library'), request = fetch, picker = pickDirectory, pdfPicker = pickPDF } = {}) {
  let opening, queue = Promise.resolve(), progress = null;
  const urls = new Map();
  const historyPath = path.join(directory,'recent-pdfs.json');
  const summary = ({id,title,detail,time,positionKey}) => ({id,title,detail,time,positionKey});
  async function issue(entry) {
    if (!await pdfCheck(entry.path)) throw Error('本机未找到可用的 PDF。请检查原文件或刷新文献来源。');
    const token = randomUUID();
    urls.set(token,entry);
    if (urls.size > 64) urls.delete(urls.keys().next().value);
    return { ...summary(entry), token, url:'/paperread/library-pdf/' + token + '.pdf' };
  }
  let pending, comparison;
  async function perform(p,root) {
    const action = p.action || 'list';
    if (['recent','remember','forget','resume','pickPDF'].includes(action)) {
      if (action === 'pickPDF') {
        const file = await pdfPicker();
        if (!file) return {cancelled:true};
        const id = uid('local:'+file);
        return issue({id,title:path.basename(file),path:file,positionKey:'paperthink.pdf.local.'+id});
      }
      let history = await json(historyPath,[]);
      if (action === 'recent') return history.map(summary);
      if (action === 'resume') {
        const entry = history.find(e=>e.id===p.id);
        if (!entry) throw Error('该阅读记录已移除。');
        if (!entry.source) return issue(entry);
        // Use the current attachment address, including moves and disconnections.
        const db = await (opening ||= catalog(directory).catch(err=>{opening=null;throw err;}));
        const item = db.all().find(s=>s.id===entry.source)?.items.find(i=>i.id===entry.item);
        const file = item?.files.find(f=>f.key===entry.file);
        return issue({...entry,title:item?.title || entry.title,path:file?.path});
      }
      if (action === 'remember') {
        const entry = urls.get(p.token);
        if (!entry) throw Error('阅读会话已过期。');
        const record = {...entry,time:Date.now()};
        if (record.source) delete record.path;
        history = [record,...history.filter(e=>e.id!==record.id)].slice(0,6);
      } else history = history.filter(e=>e.id!==p.id);
      await fs.mkdir(directory,{recursive:true});
      await atomic(historyPath,history);
      return history.map(summary);
    }
    if (action === 'discover') return zoteroClient(request).discover(p.group);
    const db = await (opening ||= catalog(directory).catch(err => { opening = null; throw err; }));
    let sources = db.all();
    const editing = ['change','folder','import'].includes(action);
    if (editing && !root) throw Error('请先打开自己的论文工程。');
    let proj = root && await project(root,editing);
    const source = sources.find(s => s.id === p.source);
    if (action === 'writeSetting') {
      if (!source?.scope?.instance || source.scope.group!==0) throw Error('当前来源不支持写入。');
      pending = null;
      await db.save(source.id,{...source,write:p.enabled===true});
      sources = db.all();
    }
    if (action === 'previewExport' || action === 'applyExport') {
      const prior = pending;
      pending = null;
      if (action === 'applyExport' && (!prior || prior.token!==p.token || prior.source!==p.source ||
          prior.root!==root || prior.until<Date.now())) throw Error('请先预览本次分类变更。');
      const plan = await prepareExport(request,source,proj?.data,root && path.basename(root));
      if (action === 'previewExport') {
        pending = { token:randomUUID(),root,source:p.source,until:Date.now()+300000,fingerprint:plan.fingerprint };
        return { ...plan.preview, token:pending.token };
      }
      if (plan.fingerprint!==prior.fingerprint) throw Error('预览后文献发生变化，请重新预览。');
      return plan.apply(()=>atomic(proj.manifest,proj.data));
    }
    if (action === 'connect' || action === 'refresh' || action === 'directory') {
      if (action === 'refresh' && !source) throw Error('找不到该文献来源。');
      let next = source;
      if (action === 'directory') {
        const picked = await picker({ title:'选择存放参考 PDF 的目录' });
        if (picked?.path) {
          const dir = await fs.realpath(picked.path);
          next = { id:uid(dir), name:path.basename(dir) || dir, kind:'directory', dir };
        } else next = null;
      }
      if (action === 'connect') {
        const {instance,group,keys,children,name} = p;
        if (!Array.isArray(keys) || typeof instance !== 'string' || !Number.isSafeInteger(group)) throw Error('请重新选择文献库。');
        const id = uid('zotero:' + instance + ':' + group);
        next = { kind:'zotero', id, name:group ? name : 'Zotero · 我的文库', scope:{instance,group,keys,children} };
      }
      if (next) {
        if (next.kind === 'directory') {
          if (!await plainDir(next.dir)) throw Error('目录已移动或不可用，保留上次索引。');
          next.items = await scan(next.dir,next.id);
        } else {
          const old = sources.find(s => s.id === next.id);
          progress = { done:0,total:0 };
          const result = await zoteroClient(request).read(next.scope, old?.items, (done,total) => { progress = {done,total}; });
          next.collections = result.info.collections;
          next.items = result.items.map(i => ({...i,id:uid(next.id + ':' + i.key),source:next.id}));
        }
        next.updated = Date.now();
        await db.save(next.id,next);
      }
    } else if (action === 'disconnect' && source) await db.save(source.id,null);
    if (['connect','refresh','directory','disconnect'].includes(action)) sources = db.all();

    if (action === 'folder') {
      if (!proj.folders.includes(p.folder)) throw Error('目录已不存在。');
      proj.data.folders = [...new Set([...proj.data.folders,p.folder])];
      await atomic(proj.manifest,proj.data);
      proj = await project(root);
    }
    const items = new Map([...sources.flatMap(s => s.items), ...(proj?.items || [])].map(i => [i.id,i]));
    if (action === 'compare' || action === 'linkMatches') {
      if (!proj || source?.kind !== 'zotero') throw Error('请先打开工程并连接 Zotero。');
      const before = comparison;
      comparison = null;
      if (action === 'linkMatches' && (!before || before.root !== root || before.source !== source.id ||
        before.until < Date.now() || before.token !== p.token)) throw Error('请重新核对工程 PDF。');
      const result = await matchReferences(source,items,proj.data.refs);
      const stamp = uid(JSON.stringify([proj.data,result]));
      if (action === 'compare') {
        comparison = {root,source:source.id,token:randomUUID(),until:Date.now()+300000,stamp};
        return {...result,token:comparison.token};
      }
      if (before.stamp !== stamp) throw Error('文件或工程参考已变化，请重新核对。');
      const selected = new Set(p.ids);
      const refs = proj.data.refs;
      for (const pair of result.matches) {
        if (!selected.has(pair.id)) continue;
        const from = refs[pair.id];
        const dest = refs[pair.target] ||= {item:snapshot(items.get(pair.target))};
        dest.focus = !!(dest.focus || from.focus);
        dest.purpose = [...new Set([dest.purpose,from.purpose].filter(Boolean))].join('、');
        if (dest.purpose.length > 100) throw Error('合并后的用途超过 100 字，请先精简用途。');
        delete refs[pair.id];
        selected.delete(pair.id);
      }
      if (selected.size) throw Error('选择已失效，请重新核对。');
      await atomic(proj.manifest,proj.data);
      pending = null;
    }
    if (action === 'open') {
      const paper = items.get(p.id);
      const file = paper?.files.find(f => f.key === p.file);
      if (!file) throw Error('未找到 PDF 附件。');
      const local = paper.source==='project';
      const id = uid(local ? 'local:'+file.path : paper.id+':'+file.key);
      return issue({id,title:paper.title,path:file.path,source:local ? undefined : paper.source,
        item:paper.id,file:file.key,detail:[paper.journal,paper.year].filter(Boolean).join(' · ') || (local ? path.basename(root) : ''),
        positionKey:local ? 'paperthink.pdf.local.'+id : 'paperthink.pdf.'+paper.id+'.'+file.key});
    }
    if (action === 'import') {
      const item = await importPDF(proj,p);
      items.set(item.id,item);
      if (!proj.data.refs[item.id]) {
        proj.data.refs[item.id] = { item:snapshot(item) };
        await atomic(proj.manifest,proj.data);
      }
    }
    if (action === 'change') {
      for (const id of p.ids) {
        if (!/^[a-f0-9]{32}$/.test(id)) throw Error('无效文献标识。');
        const refs = proj.data.refs, item = items.get(id);
        if (p.mode === 'remove') delete refs[id];
        else {
          if (!item) throw Error('文献已失效，请刷新。');
          const ref = refs[id] ||= {};
          ref.item = snapshot(item);
          if (p.mode === 'focus' || p.mode === 'normal') ref.focus = p.mode === 'focus';
          if (p.mode === 'purpose') ref.purpose = String(p.purpose || '').slice(0,100);
        }
      }
      await atomic(proj.manifest,proj.data);
    }
    const refs = proj?.data.refs || {};
    for (const [id,r] of Object.entries(refs)) if (!items.has(id))
      items.set(id,{ ...r.item, id, missing:true, files:[] });
    return { sources:sources.map(({items,...s}) => ({...s,count:items.length})),
      folders:proj?.folders.filter(f => !proj.data.folders.includes(f)) || [],
      items:[...items.values()].map(i => ({...i, included:!!refs[i.id], focus:!!refs[i.id]?.focus,
        purpose:refs[i.id]?.purpose, files:i.files.map(({path,...f}) => ({ ...f, available:!!path })) })) };
  }
  return {
    run(p,root) {
      if (p.action === 'progress') return Promise.resolve(progress);
      const task = queue.then(() => perform(p,root)).finally(() => { progress = null; });
      queue = task.catch(() => {});
      return task;
    },
    file(token) { return urls.get(token)?.path; },
    async close() { await queue; (await opening)?.close(); }
  };
}
