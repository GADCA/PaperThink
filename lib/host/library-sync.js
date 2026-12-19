import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { zoteroClient } from './library-zotero.js';

function authorizedWriter(api,library,beforeWrite) {
  let auth;
  return async function write(route,method,payload,headers={}) {
    if (!auth?.remember) {
      auth = await (await api.send('local/authorize',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({appName:'PaperThink'})})).json();
      if (!auth.key) throw Error('未获得 Zotero 写入授权。');
    }
    await beforeWrite?.();
    try {
      return await api.send(library + route,{method,body:JSON.stringify(payload),
        headers:{...headers,'Content-Type':'application/json','Zotero-API-Key':auth.key}});
    } catch (e) {
      if (e.status === 401) throw Error('Zotero 授权已失效。请重新预览，确认剩余变更并授权。');
      throw e;
    }
  };
}

// Additive export only. Never send an item body, PDF, tag or removal to Zotero.
export async function prepareExport(request, source, project, name) {
  if (!source?.write || !source.scope?.instance || source.scope.group !== 0 || !project)
    throw Error('仅支持开启写回的 Zotero 个人库和已打开的论文工程。');
  const api = zoteroClient(request);
  const {collections,instance,library} = await api.discover();
  if (instance !== source.scope.instance) throw Error('Zotero 实例已变化，停止写入。');
  const chosen = source.items.filter(i => project.refs[i.id]);
  if (!chosen.length) throw Error('当前工程未选用这个库中的文献。');
  const pinned = chosen.filter(i => project.refs[i.id].focus);
  const binding = project.bindings?.[source.id] || {};
  const steps = [];
  function collection(label, parent, saved) {
    const exists = saved && collections.find(c=>c.key===saved);
    if (saved && (!exists || exists.parent !== (parent?.key || '')))
      throw Error('关联分类已移动或删除，请先核对 Zotero 分类。');
    const found = !parent || parent.key ?
      collections.filter(c=>c.parent===(parent?.key||'') && c.name===label) : [];
    if (!exists && found.length>1) throw Error('存在同名分类，无法自动确定目标。');
    const target = exists || found[0];
    const entry = { key:target?.key, name:target?.name||label, parent };
    steps.push(entry);
    return entry;
  }
  const top = collection('PaperThink',null,binding.top);
  const main = collection(name+' · '+project.id.slice(0,8),top,binding.main);
  const focus = pinned.length ? collection('重点参考',main,binding.focus) : null;
  const edits = [];
  for (const item of chosen) {
    if (!/^[A-Z0-9]{8}$/.test(item.key)) throw Error('文献标识有误。');
    const live = await (await api.send(library + '/items/' + item.key)).json();
    const {data,version} = live;
    if (live.key!==item.key || data?.deleted || !Number.isSafeInteger(version) || !Array.isArray(data?.collections))
      throw Error('文献已变化，请刷新后重试。');
    const targets = project.refs[item.id].focus ? [main,focus] : [main];
    if (targets.some(t=>!t.key || !data.collections.includes(t.key))) {
      edits.push({key:item.key,title:data.title||item.title,version,original:data.collections,targets});
    }
  }
  const preview = { path:steps.map(s=>s.name), create:steps.filter(s=>!s.key).map(s=>s.name),
    titles:edits.map(e=>e.title), total:chosen.length, focus:pinned.length,
    excluded:Object.keys(project.refs).length-chosen.length };
  const fingerprint = createHash('sha256').update(JSON.stringify({instance,steps,edits,preview})).digest('hex');

  async function apply(persist) {
    const write = authorizedWriter(api,library);
    for (const target of steps) {
      if (target.key) continue;
      const body = [{name:target.name,parentCollection:target.parent?.key||false}];
      const response = await write('/collections','POST',body,{'Zotero-Write-Token':randomUUID().replaceAll('-','')});
      const result = await response.json();
      const key = result.successful?.[0]?.key || result.success?.[0];
      if (!/^[A-Z0-9]{8}$/.test(key)) throw Error('未能创建分类，请在 Zotero 中检查后重新预览。');
      target.key = key;
    }
    project.bindings ||= {};
    project.bindings[source.id] = {top:top.key,main:main.key,focus:focus?.key||binding.focus};
    await persist();
    for (const e of edits) {
      const collections = [...new Set([...e.original,...e.targets.map(t=>t.key)])];
      await write('/items/'+e.key,'PATCH',{collections},{'If-Unmodified-Since-Version':String(e.version)});
    }
    return {count:edits.length};
  }
  return {preview,fingerprint,apply};
}

// Only direct edits in the opted-in personal library. Read the current object
// before every PATCH so memberships outside the indexed scope survive.
export async function editZotero(request,source,collection,{op,name,parent,items}) {
  if (!source.organize || !source.scope?.instance || source.scope.group !== 0)
    throw Error('请先在设置 → PaperRead → 已连接来源中开启分类同步。');
  const api = zoteroClient(request);
  const {instance, library, collections} = await api.discover();
  if (instance !== source.scope.instance) throw Error('Zotero 实例已变化，停止写入。');
  const write = authorizedWriter(api,library);
  if (op==='create' || op==='move') {
    const seen = new Set([collection?.key]);
    for (let key=parent;key;) {
      const dest = collections.find(c=>c.key===key);
      const cached = source.collections.find(c=>c.key===key);
      if (!dest || !cached || dest.name!==cached.name || dest.parent!==cached.parent || seen.has(key))
        throw Error('目标分类已变化或形成循环。');
      seen.add(key);
      key=dest.parent;
    }
    if (collections.some(c=>c.key!==collection?.key && c.parent===parent && c.name===(op==='create'?name:collection?.name)))
      throw Error('同级已有同名分类。');
    if (op==='create') {
      const result = await (await write('/collections','POST',[{name,parentCollection:parent||false}],
        {'Zotero-Write-Token':randomUUID().replaceAll('-','')})).json();
      const key = result.successful?.[0]?.key || result.success?.[0];
      if (!/^[A-Z0-9]{8}$/.test(key)) throw Error('分类创建未确认。');
      source.collections.push({key,name,parent});
      return;
    }
  }
  const remote = collections.find(c=>c.key===collection.key);
  if (!remote || remote.name!==collection.name || remote.parent!==collection.parent ||
      !/^[A-Z0-9]{8}$/.test(collection.key)) throw Error('分类已变化，请刷新来源。');
  async function patch(type,key,update) {
    if (!/^[A-Z0-9]{8}$/.test(key)) throw Error('无效的 Zotero 标识。');
    const route = '/'+type+'/'+key;
    const live = await (await api.send(library+route)).json();
    if (live.key!==key || !live.data || live.data.deleted || !Number.isSafeInteger(live.version))
      throw Error('条目已变化，请刷新来源。');
    const payload = update(live.data);
    if (payload) await write(route,'PATCH',payload,{'If-Unmodified-Since-Version':String(live.version)});
  }
  if (op==='rename' || op==='move') {
    if (op==='rename' && collections.some(c=>c.key!==remote.key && c.parent===remote.parent && c.name===name))
      throw Error('同级已有同名分类。');
    await patch('collections',remote.key,d=>{
      if (d.name!==remote.name || (d.parentCollection||'')!==remote.parent) throw Error('分类已变化，请刷新来源。');
      return op==='move'?{parentCollection:parent||false}:{name};
    });
    if (op==='move') collection.parent=parent;
    else collection.name=name;
  } else {
    for (const item of items) {
      let next;
      await patch('items',item.key,d=>{
        if (!Array.isArray(d.collections) || d.parentItem) throw Error('条目已变化，请刷新来源。');
        next = [...new Set([...d.collections,remote.key])];
        return d.collections.includes(remote.key) ? null : {collections:next};
      });
      item.collections=next;
    }
  }
}

// New links are independent of classification permissions. Re-read the entire personal
// library for each preview AND confirmation; never trust an attachment path from the UI.
const titleKey = title=>title.normalize('NFKC').toLowerCase().replace(/\.pdf$/i,'').replace(/[^\p{L}\p{N}]/gu,'');
export async function prepareLink(request,source,item,{digest,pdfCheck,progress,kind}) {
  if (!source?.linkPDF || !source.scope?.instance || source.scope.group!==0 || source.scope.keys.length)
    throw Error('请连接完整 Zotero 个人库，并单独开启新增 PDF 写回。');
  const api=zoteroClient(request);
  const file=item.files[0].path;
  if (!await pdfCheck(file) || /^[/\\]{2}/.test(file)) throw Error('请使用可读的本机 PDF。');
  const hash=await digest(file),size=(await fs.stat(file)).size;
  let version;
  const {items,info}=await api.read(source.scope,[],progress,v=>{
    if (!/^\d+$/.test(v)||version!==undefined&&version!==v) throw Error('无法确认完整库版本，请刷新后重试。');
    version=v;
  });
  const exact=[],sameDOI=[],sameTitle=[];
  let unavailable=0;
  for (const paper of items) {
    if(item.doi && paper.doi===item.doi)sameDOI.push(paper);
    if(titleKey(paper.title)===titleKey(item.title))sameTitle.push(paper);
    for(const f of paper.files){
      if(!f.path){unavailable++;continue;}
      if((await fs.stat(f.path)).size===size && await digest(f.path)===hash && !exact.includes(paper))exact.push(paper);
    }
  }
  const existing=exact[0]||sameDOI[0];
  if(exact.length>1 || sameDOI.length>1 || exact.length&&sameDOI.length&&exact[0]!==sameDOI[0] ||
      item.doi && existing?.doi && item.doi!==existing.doi)
    throw Error('文件与 DOI 对应多个条目或相互矛盾，请在 Zotero 核对后重试。');
  if(!exact.length){
    if(existing?.files.length)throw Error('相同 DOI 已有其他 PDF，可能是不同版本，已停止新增。');
    if(!existing&&sameTitle.length)throw Error('发现同名题录，请先核对版本并补充 DOI。');
    if(unavailable)throw Error('有 '+unavailable+' 个 PDF 无法读取，暂不能完成全库查重。请先在 Zotero 下载或修复附件。');
  }
  const mode=exact.length?'reuse':existing?'attach':item.doi?'record':'standalone';
  const arxiv=/^10\.48550\/arxiv\./i.test(item.doi);
  const itemType=kind||(arxiv?'preprint':'journalArticle');
  if(!['journalArticle','conferencePaper','preprint'].includes(itemType))throw Error('请选择支持的题录类型。');
  const record=mode==='record'?{
    itemType,title:item.title,DOI:item.doi,date:item.year||'',
    ...(itemType==='preprint'?{repository:arxiv?'arXiv':item.journal||''}:
      itemType==='conferencePaper'?{proceedingsTitle:item.journal||''}:{publicationTitle:item.journal||''}),
    creators:item.authors.map(name=>({creatorType:'author',name}))
  }:undefined;
  const preview={mode,name:path.basename(file),localTitle:item.title,title:existing?.title||item.title,doi:existing?.doi||item.doi||'',
    record,total:items.length,unavailable};
  const signature=JSON.stringify([hash,file,version,preview,existing?.key]);
  async function apply(checkProject) {
    if(mode==='reuse') return existing.key;
    const write=authorizedWriter(api,info.library,async()=>{
      await checkProject();
      if(!await pdfCheck(file)||await digest(file)!==hash)throw Error('PDF 内容有变化，请重新核对。');
    });
    async function create(data){
      const result=await write('/items','POST',[data],{'If-Unmodified-Since-Version':version,
        'Zotero-Write-Token':randomUUID().replaceAll('-','')});
      const json=await result.json();
      const key=json.successful?.[0]?.key||json.success?.[0];
      version=result.headers.get('Last-Modified-Version');
      if(!/^[A-Z0-9]{8}$/.test(key)||!/^\d+$/.test(version)||json.failed?.[0])
        throw Error('Zotero 未确认写入。请重新预览，核对已有题录和附件。');
      return key;
    }
    // Save a parent only with an explicit DOI: after interruption, it can be
    // found again unambiguously. A bare PDF remains eligible for metadata lookup.
    const parent=existing?.key||(record?await create(record):null);
    const key=await create({itemType:'attachment',linkMode:'linked_file',contentType:'application/pdf',
      path:file,title:parent?path.basename(file):item.title,...(parent?{parentItem:parent}:{})});
    return parent||key;
  }
  return {preview,signature,apply,hash};
}
