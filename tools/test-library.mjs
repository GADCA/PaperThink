import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createLibrary } from '../lib/host/library.js';

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(),'paper-library-'));
  const root = path.join(base,'工程'), directory = path.join(base,'index'), folder = path.join(base,'外部');
  await Promise.all([root,folder].map(dir => fs.mkdir(dir)));
  const pdf = path.join(folder,'测试.pdf');
  await fs.writeFile(pdf,'%PDF-1.7 example');
  const api = { offline:false, server:'library1', requests:[], items:[], collections:[] };
  const options = { directory, picker:async () => ({path:folder}), request:async (url, init) => {
    const {pathname,searchParams} = new URL(url);
    assert.equal(new URL(url).origin,'http://127.0.0.1:23119');
    api.requests.push([pathname,init.method]);
    const headers = {'Zotero-Server-ID':api.server};
    if (api.offline) throw Error();
    if (api.handler) {
      const result = api.handler(pathname,init,headers);
      if (result) return result;
    }
    assert.ok(!init.method);
    if (pathname.endsWith('/file/view/url')) return pathname.includes('FILE0002') ?
      new Response(null,{status:404}) : new Response(pathToFileURL(pdf).href,{headers});
    const parts = pathname.split('/');
    const list = pathname.endsWith('/collections') ? api.collections :
      pathname.endsWith('/groups') ? [] : pathname.endsWith('/children') ?
      api.items.filter(i => i.data.parentItem === parts.at(-2)) : pathname.includes('/collections/') ?
      api.items.filter(i => i.data.collections?.includes(parts.at(-2))) : api.items;
    headers['Total-Results'] = String(list.length);
    const start = Number(searchParams.get('start'));
    return Response.json(list.slice(start,start+100),{headers});
  }};
  const lib = createLibrary(options);
  t.after(async () => { await lib.close();await fs.rm(base,{recursive:true,force:true}); });
  const run = (action, params = {}) => lib.run({action,...params},root);
  const connect = {instance:api.server,group:0,keys:[]};
  api.collections = [{ key:'COLL0001', data:{name:'Control'} },{key:'COLL0002',data:{name:'Child',parentCollection:'COLL0001'}}];
  api.items.push({key:'ITEM0001',version:1,data:{itemType:'journalArticle',title:'Control theory',publicationTitle:'Automatica',date:'May 2024',
    creators:[{creatorType:'author',name:'Zhang'}],collections:['COLL0002'],DOI:'https://doi.org/10.1234/ABC'}});
  for (const key of ['FILE0001','FILE0002','FILE0003']) api.items.push({key,version:1,
    data:{itemType:'attachment',parentItem:key==='FILE0003'?null:'ITEM0001',contentType:'application/pdf',filename:key+'.pdf'}});
  return {api,run,root,pdf,lib,options,connect,folder};
}

test('Zotero pagination, metadata, standalone and missing files, offline restart, instance conflict',async t => {
  const {api,run,lib,options,connect,pdf} = await fixture(t);
  for (let i=0;i<507;i++) api.items.push({key:String(i).padStart(8,'0'),data:{itemType:'book',title:'book '+i}});
  const data = await run('connect',connect);
  assert.equal(data.items.length,509);
  const first = data.items[0];
  assert.deepEqual([first.authors[0],first.journal,first.year,first.doi],['Zhang','Automatica','2024','10.1234/abc']);
  assert.deepEqual(first.files.map(f=>f.available),[true,false]);
  assert.equal(first.files[0].path,undefined);
  const args = {id:first.id,file:'FILE0001'};
  const {url} = await run('open',args);
  assert.equal(lib.file(path.basename(url,'.pdf')),pdf);
  await assert.rejects(run('open',{...args,file:'FILE0002'}));
  const source = data.sources[0].id;
  api.server = 'other';
  await assert.rejects(run('refresh',{source}),/实例/);
  api.offline = true;
  await assert.rejects(run('refresh',{source}));
  const offline = createLibrary(options);
  try {
    assert.equal((await offline.run({})).items.length,509);
    assert.ok((await offline.run({...args,action:'open'})).url);
  } finally { await offline.close(); }
});

test('a moved folder can be refreshed even if the attachment version is unchanged',async t => {
  const {api,run,connect,pdf,lib} = await fixture(t);
  const data = await run('connect',connect);
  const source = data.sources[0].id;
  const moved = pdf + '.new.pdf';
  await fs.rename(pdf,moved);
  api.handler = (route,opts,headers) => route.endsWith('/file/view/url')
    ? new Response(route.includes('FILE0001') ? pathToFileURL(moved).href : '',{headers}) : null;
  const updated = await run('refresh',{source});
  assert.deepEqual(updated.items[0].files.map(f=>f.available),[true,false]);
  const {url} = await run('open',{id:data.items[0].id,file:'FILE0001'});
  assert.equal(lib.file(path.basename(url,'.pdf')),moved);
});

test('same bytes under a new name use an existing record only after confirmation',async t => {
  const {api,run,connect,pdf,root} = await fixture(t);
  const data = await run('connect',connect);
  const source = data.sources[0].id;
  const content = await fs.readFile(pdf);
  const name = '副本.pdf';
  const local = await run('import',{name,content:content.toString('base64')});
  const id = local.items.find(i=>i.source==='project').id;
  const file = path.join(root,'.paperthink/references/papers',name);
  await run('change',{mode:'focus',ids:[id]});
  await run('change',{mode:'purpose',ids:[id],purpose:'理论依据'});
  const compare = ()=>run('compare',{source});
  const link = token=>run('linkMatches',{source,token,ids:[id]});
  // The standalone attachment and article share the PDF. No automatic choice.
  const conflict=await compare();
  assert.deepEqual(conflict.ambiguous,[name]);
  await assert.rejects(link(conflict.token),/失效/);
  api.items.pop();
  await run('refresh',{source});
  const plan=await compare();
  assert.equal(plan.matches.length,1);
  const other=Buffer.from(content);
  other[other.length-1]++;
  await fs.writeFile(file,other);
  await assert.rejects(link(plan.token),/变化/);
  assert.deepEqual((await compare()).unmatched,[name]);
  await fs.writeFile(file,content);
  const token=(await compare()).token;
  const result=await link(token);
  assert.deepEqual(result.items.filter(i=>i.included).map(i=>[i.id,i.focus,i.purpose]),
    [[data.items[0].id,true,'理论依据']]);
  assert.deepEqual(await fs.readFile(file),content);
  await assert.rejects(link(token),/重新核对/);
  assert.equal(api.requests.some(r=>r[1]),false);
});

test('opt-in only, no duplicate items, authorization, version changes, idempotent export',async t => {
  const {api,run,connect} = await fixture(t);
  const data = await run('connect',connect);
  const source = data.sources[0].id;
  const target = {source};
  await run('change',{mode:'focus',ids:[data.items[0].id]});
  await assert.rejects(run('previewExport',target),/开启写回/);
  await run('writeSetting',{source,enabled:true});
  await assert.rejects(run('applyExport',target),/预览/);
  let allow = false, conflict = false, patches = 0;
  const item=api.items[0];
  api.handler=(route,opts,headers)=>{
    if (route.endsWith('/ITEM0001') && !opts.method) return Response.json(item,{headers});
    if (!opts.method) return;
    if (route.endsWith('/authorize')) return allow ? Response.json({remember:!conflict,key:'fixture'},{headers}) : new Response(null,{status:403});
    assert.equal(opts.headers['Zotero-API-Key'],'fixture');
    assert.equal(opts.headers['Zotero-Server-ID'],api.server);
    if (route.endsWith('/collections')) {
      assert.equal(opts.method,'POST');
      const key='TEST000'+api.collections.length;
      api.collections.push({key,data:JSON.parse(opts.body)[0]});
      return Response.json({successful:{0:{key}}},{headers});
    }
    assert.equal(opts.method,'PATCH');
    assert.equal(opts.headers['If-Unmodified-Since-Version'], String(item.version));
    const patch = JSON.parse(opts.body);
    assert.deepEqual(Object.keys(patch),['collections']);
    if (conflict) return new Response(null,{status:412});
    item.version++;
    patches++;
    item.data.collections=patch.collections;
    return new Response(null,{status:204,headers});
  };
  const plan=await run('previewExport',target);
  assert.equal(plan.create.length,3);
  assert.ok(!api.requests.some(r=>r[1]));
  const apply=async token=>run('applyExport',{source,token});
  await assert.rejects(apply(plan.token),/授权/);
  allow=true;
  const stale=await run('previewExport',target);
  item.version++;
  await assert.rejects(apply(stale.token),/发生变化/);
  conflict=true;
  const mark=api.requests.length;
  await assert.rejects(apply((await run('previewExport',target)).token),/条目有变化/);
  assert.equal(api.requests.slice(mark).filter(([route])=>route.endsWith('/authorize')).length,4);
  assert.equal(patches,0);
  conflict=false;
  const again=await run('previewExport',target);
  assert.equal(again.create.length,0);
  await apply(again.token);
  assert.deepEqual(item.data.collections,['COLL0002','TEST0003','TEST0004']);
  assert.equal((await run('previewExport',target)).titles.length,0);
  assert.equal(patches,1);
  await run('writeSetting',{source,enabled:false});
  await assert.rejects(run('previewExport',target));
});
test('scope and subcollections, persisted selection, unlinked source retains metadata',async t => {
  const {run,connect,root,lib,api} = await fixture(t);
  const scope = {...connect,keys:['COLL0001']};
  assert.equal((await run('connect',scope)).items.length,0);
  const data = await run('connect',{...scope,children:true});
  assert.equal(data.items.length,1);
  assert.equal(data.items[0].files.length,2);
  const ids = [data.items[0].id];
  await run('change',{mode:'focus',ids});
  const annotated = await run('change',{mode:'purpose',ids,purpose:'证明方法'});
  assert.ok(annotated.items[0].focus);
  assert.equal(annotated.items[0].purpose,'证明方法');
  assert.equal((await lib.run({})).items[0].included,false);
  const missing = await run('disconnect',{source:data.sources[0].id});
  assert.ok(missing.items[0].missing);
  assert.equal(missing.items[0].journal,'Automatica');
  assert.equal((await run('change',{ids,mode:'remove'})).items.length,0);
  assert.equal(api.requests.some(r => r[1]),false);
  assert.deepEqual(await fs.readdir(path.join(root,'.paperthink/references/papers')),[]);
});

test('local and project PDF, dedup, filename collisions, traversal, relocation, removing membership',async t => {
  const {run,lib,root,pdf} = await fixture(t);
  const data = await run('directory');
  assert.equal(data.items.length,1);
  const content = (await fs.readFile(pdf)).toString('base64');
  const paper = {name:'论文.pdf',content};
  await assert.rejects(run('import',{...paper,name:'../x.pdf'}));
  await assert.rejects(run('import',{...paper,content:'bad'}));
  await run('import',paper);
  const imported = await run('import',{...paper,name:'copy.pdf'});
  assert.equal(imported.items.filter(i => i.included).length,1);
  await assert.rejects(run('import',{...paper,content:Buffer.from('%PDF-two').toString('base64')}),/同名/);
  const moved = root+'2';
  await fs.rename(root,moved);
  const project = (await lib.run({},moved)).items.find(i=>i.included);
  assert.ok((await lib.run({action:'open',id:project.id,file:project.files[0].key},moved)).url);
  await lib.run({action:'change',mode:'remove',ids:[project.id]},moved);
  assert.equal((await fs.readFile(path.join(moved,'.paperthink/references/papers/论文.pdf'))).toString('base64'),content);
  await fs.mkdir(path.join(moved,'References'));
  await fs.copyFile(pdf,path.join(moved,'References/sample.pdf'));
  assert.deepEqual((await lib.run({},moved)).folders,['References']);
  await assert.rejects(lib.run({action:'folder',folder:'..'},moved));
  assert.ok((await lib.run({action:'folder',folder:'References'},moved)).items.some(i=>i.files[0].name==='References/sample.pdf'));
});

test('recent PDFs require a successful reader session, survive restart and never delete files',async t => {
  const {options,pdf,folder} = await fixture(t);
  let picked=null;
  const create = () => createLibrary({...options, pdfPicker:async()=>picked});
  let reader=create();
  const run=(action,params={})=>reader.run({action,...params});
  try {
    assert.deepEqual(await run('pickPDF',{path:pdf}),{cancelled:true});
    picked=pdf;
    const first=await run('pickPDF');
    assert.deepEqual(await run('recent'),[]);
    await assert.rejects(run('remember',{path:pdf,token:'invalid'}));
    await run('remember',first);
    const [saved]=await run('remember',first);
    assert.equal(saved.path,undefined);
    assert.equal((await run('recent')).length,1);
    await reader.close();
    reader=create();
    const restored=await run('resume',{id:saved.id,path:'ignored.pdf'});
    assert.equal(reader.file(restored.token),pdf);
    assert.equal(restored.positionKey,first.positionKey);
    assert.deepEqual(await run('forget',{id:saved.id}),[]);
    await assert.rejects(run('resume',{id:saved.id}));
    assert.equal(await fs.readFile(pdf,'utf8'),'%PDF-1.7 example');
    for(let i=0;i<7;i++) {
      picked=path.join(folder,i+'.pdf');
      await fs.copyFile(pdf,picked);
      await run('remember',await run('pickPDF'));
    }
    assert.deepEqual((await run('recent')).map(r=>r.title),['6.pdf','5.pdf','4.pdf','3.pdf','2.pdf','1.pdf']);
    await fs.unlink(picked);
    await assert.rejects(run('resume',(await run('recent'))[0]));
    assert.equal((await run('recent')).length,6);
  } finally {await reader.close();}
});

test('recent Zotero items respect a disconnected source',async t=>{
  const {connect,run}=await fixture(t);
  const data=await run('connect',connect);
  const opened=await run('open',{id:data.items[0].id,file:'FILE0001'});
  const [saved]=await run('remember',opened);
  assert.equal((await run('resume',saved)).positionKey,opened.positionKey);
  await run('disconnect',{source:data.sources[0].id});
  await assert.rejects(run('resume',saved));
  assert.deepEqual(await run('forget',saved),[]);
});
