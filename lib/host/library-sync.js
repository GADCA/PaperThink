import { createHash, randomUUID } from 'node:crypto';
import { zoteroClient } from './library-zotero.js';

function authorizedWriter(api,library) {
  let auth;
  return async function write(route,method,payload,headers={}) {
    if (!auth?.remember) {
      auth = await (await api.send('local/authorize',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({appName:'PaperThink'})})).json();
      if (!auth.key) throw Error('未获得 Zotero 写入授权。');
    }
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
