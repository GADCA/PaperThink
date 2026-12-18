import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { paperThinkHome } from './settings.js';
import { projectDataDirectory } from './data-directory.js';
import { zoteroClient, normalizeDOI } from './library-zotero.js';
import { prepareExport, editZotero } from './library-sync.js';
import { pickDirectory, pickPDF } from './picker.js';
import { createTextIndex } from './text-index.js';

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
  let data = await json(manifest, undefined);
  if (data===undefined) {
    // A user can drop PDFs into papers/ before the first manifest is saved.
    // Keep their local edits stable without writing into a read-only project.
    const stat = exists && await fs.lstat(path.join(dir,'papers')).catch(() => null);
    const id = stat && stat.isDirectory() ? uid(root+'\n'+stat.birthtimeMs) : randomUUID();
    data = {schema:1,id,refs:{},folders:[]};
  }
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

function venue(item) {
  if (item.journal?.trim()) return item.journal.trim();
  if (/^10\.48550\/arxiv\./i.test(item.doi) || item.arxiv || /^arxiv$/i.test(item.repository))
    return 'arXiv · 预印本';
  if (item.type==='preprint') return [item.repository,'预印本'].filter(Boolean).join(' · ');
  return ({journalArticle:'期刊未注明',conferencePaper:'会议论文',thesis:'学位论文',book:'图书',
    bookSection:'书籍章节',report:'报告',manuscript:'手稿',attachment:'PDF'})[item.type] ||
    item.repository || (item.type?'来源未注明':'本地 PDF');
}
const detail = item => [venue(item),item.year].filter(Boolean).join(' · ');

function inScope(source,collection) {
  const scope = source.scope;
  if (!scope?.keys.length) return true;
  const seen = new Set();
  while (collection && !seen.has(collection.key)) {
    if (scope.keys.includes(collection.key)) return true;
    if (!scope.children) break;
    seen.add(collection.key);
    collection = source.collections.find(c=>c.key===collection.parent);
  }
  return false;
}

// Personal metadata is an overlay. Never merge it into the Zotero cache,
// an exported item, a SHA match, or the project's portable manifest.
const textLimits = {title:1000,journal:500,year:4,doi:500,abstract:16000,volume:80,issue:80,pages:120};
function cleanList(value) {
  if (!Array.isArray(value) || value.length>500 || value.some(v=>typeof v!=='string'||v.length>500))
    throw Error('作者或标签格式不正确。');
  return [...new Set(value.map(v=>v.trim()).filter(Boolean))];
}

function applyPersonal(item,record={}) {
  const fields = record.fields || {};
  return {...item,...fields, ...(Object.hasOwn(fields,'year') ? {date:fields.year} : {}),
    favorite:!!record.favorite, reading:record.reading||'', note:record.note||'',
    corrected:Object.keys(fields).length>0, revision:record.revision||''};
}

function editPersonal(item,record={},edit) {
  const next = {...record,fields:{...record.fields},revision:randomUUID()};
  if (edit.op==='metadata' || edit.op==='restore') {
    if (edit.revision!==(record.revision||'')) throw Error('文献已被修改，请重新打开编辑窗口。');
    if (edit.op==='restore') next.fields={};
    else {
      for (const [field,raw] of Object.entries(edit.fields||{})) {
        let value;
        if (field==='authors'||field==='tags') value=cleanList(raw);
        else {
          if (!Object.hasOwn(textLimits,field) || typeof raw!=='string' || raw.trim().length>textLimits[field])
            throw Error('题录字段或长度不正确。');
          value=raw.trim();
          if (field==='title' && !value) throw Error('标题不能为空。');
          if (field==='year' && value && !/^\d{4}$/.test(value)) throw Error('请输入四位年份。');
          if (field==='doi') {
            value=normalizeDOI(value);
            if (value && !/^10\.\d{4,9}\/\S+$/i.test(value)) throw Error('请填写完整 DOI 或留空。');
          }
        }
        if (JSON.stringify(item[field]??'')===JSON.stringify(value)) delete next.fields[field];
        else next.fields[field]=value;
      }
      if (edit.note!=null) {
        if (typeof edit.note!=='string'||edit.note.length>12000) throw Error('笔记最多 12000 字。');
        next.note=edit.note.trim();
      }
    }
  } else if (edit.op==='favorite' && typeof edit.value==='boolean') next.favorite=edit.value;
  else if (edit.op==='reading' && ['','later','reading','done'].includes(edit.value)) next.reading=edit.value;
  else if (edit.op==='tags') {
    const tags=cleanList(edit.value);
    if (!tags.length) throw Error('请填写标签。');
    next.fields.tags=cleanList([...(next.fields.tags||item.tags),...tags]);
  } else throw Error('无效的文献操作。');
  return next;
}

function snapshot(item) {
  const { files, abstract, ...row } = item;
  return row;
}
export function createLibrary({ directory = path.join(paperThinkHome(),'library'), request = fetch, picker = pickDirectory, pdfPicker = pickPDF } = {}) {
  let opening, queue = Promise.resolve(), progress = null;
  const urls = new Map();
  const personalPath = path.join(directory,'paper-edits.json');
  const organizationPath = path.join(directory,'organization.json');
  const historyPath = path.join(directory,'recent-pdfs.json');
  const summary = ({id,title,detail,time,positionKey}) => ({id,title,detail,time,positionKey});
  async function issue(entry) {
    if (!await pdfCheck(entry.path)) throw Error('本机未找到可用的 PDF。请检查原文件或刷新文献来源。');
    const token = randomUUID();
    urls.set(token,entry);
    if (urls.size > 64) urls.delete(urls.keys().next().value);
    return { ...summary(entry), itemId:entry.source ? entry.item : undefined, token, url:'/paperread/library-pdf/' + token + '.pdf' };
  }
  let pending, comparison;
  const index=createTextIndex(directory,{digest,issue,atomic,plainDir});
  async function perform(p,root) {
    const action = p.action || 'list';
    if (action==='textEvidence') return index.evidence(p,root);
    if (action==='textClear') { await index.clear(); return {cleared:true}; }
    if (['textQuery','textSave','textOpen'].includes(action)) return index.query(p);
    if (['remove','disconnect','refresh','change','connect','personal','folder'].includes(action)) index.invalidate();
    const edits = ['pickPDF','forget','remember','discover'].includes(action) ? {} : await json(personalPath,{});
    function localEntry(entry) {
      if (!entry.localPaper) return entry;
      const paper = applyPersonal({title:entry.localPaper.title},edits[entry.localPaper.key]);
      return {...entry,title:paper.title,detail:detail(paper)};
    }
    if (['recent','remember','forget','resume','pickPDF'].includes(action)) {
      if (action === 'pickPDF') {
        const file = await pdfPicker();
        if (!file) return {cancelled:true};
        const id = uid('local:'+file);
        return issue({id,title:path.basename(file),path:file,positionKey:'paperthink.pdf.local.'+id});
      }
      let history = await json(historyPath,[]);
      if (action === 'recent') {
        if (history.some(e=>e.source)) {
          const db = await (opening ||= catalog(directory).catch(err=>{opening=null;throw err;}));
          const sources = db.all();
          for (const e of history) {
            const item = sources.find(s=>s.id===e.source)?.items.find(i=>i.id===e.item);
            if (item) {
              const paper=applyPersonal(item,edits[item.id]);
              Object.assign(e,{title:paper.title,detail:detail(paper)});
            }
          }
        }
        return history.map(e=>summary(localEntry(e)));
      }
      if (action === 'resume') {
        const entry = history.find(e=>e.id===p.id);
        if (!entry) throw Error('该阅读记录已移除。');
        if (!entry.source) return issue(localEntry(entry));
        // Use the current attachment address, including moves and disconnections.
        const db = await (opening ||= catalog(directory).catch(err=>{opening=null;throw err;}));
        const original = db.all().find(s=>s.id===entry.source)?.items.find(i=>i.id===entry.item);
        const item = original && applyPersonal(original,edits[original.id]);
        const file = item?.files.find(f=>f.key===entry.file);
        return issue({...entry,title:item?.title || entry.title,detail:item?detail(item):entry.detail,path:file?.path});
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
    if (action === 'writeSetting' || action === 'organizeSetting') {
      if (!source?.scope?.instance || source.scope.group!==0) throw Error('当前来源不支持写入。');
      pending = null;
      await db.save(source.id,{...source,[action==='writeSetting'?'write':'organize']:p.enabled===true});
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
        // Reconnecting resets permission. Preserve local names only.
        const previous = sources.find(s=>s.id===next.id);
        if (previous) Object.assign(next,{alias:previous.alias,aliases:previous.aliases});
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
    // Store only memberships. Project scans use relative ids, so namespace them by project.
    const groups = await json(organizationPath,[]);
    const member = i=>i.source==='project'?uid(root+'\n'+i.id):i.id;
    const personalKey = i=>i.source==='project' ? uid('project:'+proj.data.id+':'+i.id) : i.id;
    if (action==='usageOpen') {
      const {itemId,key,page,start,end}=p.locator||{};
      const item=items.get(itemId);
      if (!root || !item || !key) throw Error('原文已不在当前文献库，请重新检索。');
      // Look up the current attachment by content, never by an old filesystem path.
      for (const file of item.files.filter(f=>f.path)) {
        if (await digest(file.path).catch(()=>null)!==key) continue;
        // History navigation must not evict an unfinished attachment selection.
        return index.query({action:'usageOpen',paper:0,attachment:0,key,page,start,end,query:p.term,variants:p.variants},
          {at:Date.now(),items:[{files:[file],title:item.title}]});
      }
      throw Error('原 PDF 已移除或发生变化，请重新检索。');
    }
    if (action==='textScope') {
      const refs=proj?.data.refs || {};
      if (!['all','included','focus'].includes(p.scope) || (!proj && p.scope!=='all')) throw Error('请选择有效的文献范围。');
      for (const [id,r] of Object.entries(refs)) if (!items.has(id)) items.set(id,{...r.item,id,files:[]});
      const papers=[];
      for (const original of items.values()) {
        const ref=refs[original.id];
        if (p.scope==='included' && !ref || p.scope==='focus' && !ref?.focus) continue;
        const i=applyPersonal(original,edits[personalKey(original)]);
        if (p.journals && (i.type!=='journalArticle' || (!i.journal?.trim() && (i.arxiv || /^arxiv$/i.test(i.repository))) || /^10\.48550\/arxiv\./i.test(i.doi))) continue;
        papers.push({itemId:i.id,title:i.title,journal:i.type==='journalArticle'?i.journal?.trim()||'':'',venue:detail(i),doi:normalizeDOI(i.doi||''),files:i.files.filter(f=>f.path)});
      }
      return index.scope(papers,root,p.purpose);
    }
    if (action==='personal') {
      const ids = [...new Set(Array.isArray(p.ids)?p.ids:[])];
      if (!ids.length || (['metadata','restore'].includes(p.op) && ids.length!==1)) throw Error('请选择有效文献。');
      for (const id of ids) {
        const item = items.get(id);
        if (!item || !/^[a-f0-9]{32}$/.test(id)) throw Error('文献来源已变化，请刷新。');
        const key = personalKey(item);
        edits[key] = editPersonal(item,edits[key],p);
      }
      await atomic(personalPath,edits);
    }
    if (action === 'organize') {
      const group = groups.find(g=>g.key===p.group);
      const name = typeof p.name==='string' ? p.name.trim() : '';
      if (['rename','create'].includes(p.op) && (!name || name.length>100 || /[\x00-\x1f]/.test(name)))
        throw Error('请输入 1 至 100 字的名称。');
      const ids = [...new Set(Array.isArray(p.ids)?p.ids:[])];
      const selected = ids.map(id=>items.get(id));
      if (['add','remove'].includes(p.op) && (!ids.length || selected.some(i=>!i)))
        throw Error('请选择有效文献。');
      if (p.source) {
        if (!source) throw Error('来源已变化，请刷新。');
        const c = source.collections?.find(c=>c.key===p.collection);
        if (!p.collection && p.op==='rename') source.alias=name;
        else {
          const hierarchy = ['create','move'].includes(p.op);
          if (hierarchy && source.scope?.keys?.length) throw Error('调整 Zotero 分类层级需要先连接完整的个人库。');
          if (p.op!=='create' && (!c || !inScope(source,c))) throw Error('该分类不在已连接范围内。');
          const aliases = source.aliases ||= {};
          if (p.op==='rename' && !source.organize && !p.sync) aliases[c.key]=name;
          else {
            if (!p.sync || !source.organize || !['rename','add','create','move'].includes(p.op) ||
                selected.some(i=>i.source!==source.id)) throw Error('仅支持已开启同步的同一 Zotero 个人库。');
            try {
              await editZotero(request,source,c,{op:p.op,name,parent:p.parent||'',items:selected});
              if (p.op==='rename') delete aliases[c.key];
            } catch (err) {
              // A multi-item operation may have partially completed.
              await db.save(source.id,source);
              throw Error(err.message+' 请刷新来源，核对已完成的变更。');
            }
          }
        }
        await db.save(source.id,source);
      } else {
        const parent = p.parent || '';
        if (parent && !groups.some(g=>g.key===parent)) throw Error('上级分类已不存在。');
        if (p.op!=='create' && !group) throw Error('本地分类已不存在。');
        const target = p.op==='rename' ? group.parent : parent;
        if (['create','rename','move'].includes(p.op) && groups.some(g=>g.parent===target &&
            g.name===(p.op==='move'?group.name:name) && (p.op==='create'||g!==group))) throw Error('同级已有同名分类。');
        if (p.op==='create') groups.push({key:randomUUID(),name,parent,ids:[]});
        else if (p.op==='rename') group.name=name;
        else if (p.op==='move') {
          const seen = new Set([group.key]);
          for (let k=parent;k;k=groups.find(g=>g.key===k)?.parent) {
            if (seen.has(k)) throw Error('不能将分类移到自身或下级分类中。');
            seen.add(k);
          }
          group.parent=parent;
        } else if (p.op==='add') group.ids=[...new Set([...group.ids,...selected.map(member)])];
        else if (p.op==='remove') {
          const remove=new Set(selected.map(member));
          group.ids=group.ids.filter(id=>!remove.has(id));
        } else if (p.op==='delete') {
          if (groups.some(g=>g.parent===group.key)) throw Error('请先移出子分类。');
          groups.splice(groups.indexOf(group),1);
        } else throw Error('无效的分类操作。');
        await atomic(organizationPath,groups);
      }
      pending=null;
    }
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
      const original = items.get(p.id);
      const paper = original && applyPersonal(original,edits[personalKey(original)]);
      const file = paper?.files.find(f => f.key === p.file);
      if (!file) throw Error('未找到 PDF 附件。');
      const local = paper.source==='project';
      const id = uid(local ? 'local:'+file.path : paper.id+':'+file.key);
      const reader = await issue({id,title:paper.title,path:file.path,source:local ? undefined : paper.source,
        item:paper.id,file:file.key,detail:detail(paper),
        localPaper:local ? {key:personalKey(original),title:original.title} : undefined,
        positionKey:local ? 'paperthink.pdf.local.'+id : 'paperthink.pdf.'+paper.id+'.'+file.key});
      return {...reader,itemId:paper.id};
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
    const byMember = new Map([...items.values()].filter(i=>!i.missing).map(i=>[member(i),i.id]));
    return { groups:groups.map(g=>({...g,ids:g.ids.map(k=>byMember.get(k)).filter(Boolean)})),
      sources:sources.map(({items,...s}) => ({...s,name:s.alias||s.name,count:items.length,
        collections:s.collections?.filter(c=>inScope(s,c)).map(c=>({...c,name:(!s.organize && s.aliases?.[c.key])||c.name}))})),
      folders:proj?.folders.filter(f => !proj.data.folders.includes(f)) || [],
      items:[...items.values()].map(i=>i.missing ? i : applyPersonal(i,edits[personalKey(i)])).map(i => ({...i, venue:venue(i), included:!!refs[i.id], focus:!!refs[i.id]?.focus,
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
