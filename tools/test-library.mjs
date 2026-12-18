import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { searchPages } from '../lib/host/text-index.js';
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

test('PaperRead local collections persist without copying or deleting PDFs',async t=>{
  const {run,lib,options,root,pdf}=await fixture(t);
  const data=await run('directory');
  const source=data.sources[0].id, id=data.items[0].id;
  const edit=params=>run('organize',params);
  await edit({op:'rename',source,name:'控制文库'});
  assert.equal((await run('refresh',{source})).sources[0].name,'控制文库');
  const group=(await edit({op:'create',name:'理论'})).groups[0].key;
  const child=(await edit({op:'create',name:'证明',parent:group})).groups[1].key;
  await assert.rejects(edit({op:'move',group,parent:child}),/自身/);
  await assert.rejects(edit({op:'delete',group}),/子分类/);
  await edit({op:'move',group:child,parent:''});
  await edit({op:'rename',group,name:'理论基础'});
  await edit({op:'add',group,ids:[id,id]});
  await edit({op:'add',group:child,ids:[id]});
  const other=createLibrary(options);
  try {
    const saved=await other.run({action:'list'},root);
    assert.deepEqual(saved.groups.map(g=>[g.name,g.ids]),[['理论基础',[id]],['证明',[id]]]);
  } finally {await other.close();}
  await edit({op:'remove',group,ids:[id]});
  const result=await edit({op:'delete',group});
  assert.equal(result.items.length,1);
  assert.deepEqual(result.groups[0].ids,[id]);
  assert.equal(await fs.readFile(pdf,'utf8'),'%PDF-1.7 example');
});

test('cached arXiv DOI yields preprint venue even for old recent history',async t=>{
  const {api,run,connect,options}=await fixture(t);
  Object.assign(api.items[0].data,{publicationTitle:'',DOI:'10.48550/arXiv.2509.16650'});
  const data=await run('connect',connect);
  const paper=data.items.find(i=>i.key==='ITEM0001');
  assert.equal(paper.venue,'arXiv · 预印本');
  const entry=await run('open',{id:paper.id,file:'FILE0001'});
  await run('remember',{token:entry.token});
  const file=path.join(options.directory,'recent-pdfs.json');
  const history=JSON.parse(await fs.readFile(file,'utf8'));
  history[0].detail='2024';
  await fs.writeFile(file,JSON.stringify(history));
  assert.equal((await run('recent'))[0].detail,'arXiv · 预印本 · 2024');
});

test('Zotero organization requires separate permission and preserves all existing memberships',async t=>{
  const {api,run,connect}=await fixture(t);
  const data=await run('connect',connect), source=data.sources[0].id;
  const edit=params=>run('organize',{source,collection:'COLL0001',sync:true,...params});
  await assert.rejects(edit({op:'rename',name:'New'}));
  await edit({op:'rename',name:'本地别名',sync:false});
  assert.equal((await run('refresh',{source})).sources[0].collections[0].name,'本地别名');
  assert.ok(api.requests.every(([,method])=>!method));
  await run('organizeSetting',{source,enabled:true});
  assert.equal((await run('list')).sources[0].collections[0].name,'Control');
  let writes=0, reject=false;
  api.handler=(route,opts,headers)=>{
    if (route.endsWith('/authorize')) return Response.json({key:'temporary'},{headers});
    if (opts.method==='POST' && route.endsWith('/collections')) {
      api.collections.push({key:'COLL0003',data:JSON.parse(opts.body)[0]});
      return Response.json({success:{0:'COLL0003'}},{headers});
    }
    const row=[...api.collections,...api.items].find(c=>route.endsWith('/'+c.key));
    if (!row) return;
    if (!opts.method) return Response.json({...row,version:8},{headers});
    assert.equal(opts.method,'PATCH');
    assert.equal(opts.headers['If-Unmodified-Since-Version'],'8');
    assert.equal(opts.headers['Zotero-API-Key'],'temporary');
    if (reject) return new Response(null,{status:412,headers});
    writes++;
    Object.assign(row.data,JSON.parse(opts.body));
    return new Response(null,{status:204,headers});
  };
  await edit({op:'rename',name:'Control 2'});
  assert.equal(api.collections[0].data.name,'Control 2');
  const id=data.items.find(i=>i.key==='ITEM0001').id;
  api.items[0].data.collections.push('OUTSIDE1');
  await edit({op:'add',ids:[id]});
  await edit({op:'add',ids:[id]});
  assert.deepEqual(api.items[0].data.collections,['COLL0002','OUTSIDE1','COLL0001']);
  assert.equal(writes,2);
  await assert.rejects(edit({op:'move',parent:'COLL0002'}),/循环/);
  await edit({op:'create',name:'New',collection:null});
  await edit({op:'move',parent:'COLL0003'});
  assert.equal(api.collections[0].data.parentCollection,'COLL0003');
  reject=true;
  await assert.rejects(edit({op:'rename',name:'stale'}),/变化/);
  assert.equal((await run('list')).sources[0].collections[0].name,'Control 2');
  api.server='other';
  await assert.rejects(edit({op:'rename',name:'stale'}),/实例/);
  assert.equal(writes,3);
});

test('personal metadata survives Zotero refresh and restart without changing source or exported references',async t=>{
  const {run,api,options,root,connect}=await fixture(t);
  const paper=(await run('connect',connect)).items.find(i=>i.title==='Control theory');
  const {id,source,revision}=paper;
  const op={op:'metadata',ids:[id],revision,fields:{title:'Local version',tags:[' control ','control'],
    authors:['Doe, A.','Li'],doi:'https://doi.org/10.5555/Test',year:'2025'},note:'Check (12).'};
  const find=data=>data.items.find(i=>i.id===id);
  const edited=find(await run('personal',op));
  assert.equal(edited.doi,'10.5555/test');
  assert.deepEqual(edited.tags,['control']);
  assert.equal(edited.date,'2025');
  assert.ok(edited.corrected);
  await assert.rejects(run('personal',op),/已被修改/);
  const pdf=await run('open',{id,file:paper.files[0].key});
  await run('remember',{token:pdf.token});
  await run('change',{mode:'add',ids:[id]});
  const manifest=await fs.readFile(path.join(root,'.paperthink/references/manifest.json'),'utf8');
  assert.doesNotMatch(manifest,/Local version|Check \(12\)|favorite|revision/);
  api.items[0].data.title='New source title';
  api.items[0].data.publicationTitle='Updated journal';
  api.items[0].version++;
  const refreshed=find(await run('refresh',{source}));
  assert.equal(refreshed.title,'Local version');
  assert.equal(refreshed.venue,'Updated journal');
  assert.deepEqual(refreshed.authors,['Doe, A.','Li']);
  const next=createLibrary(options);
  try {
    assert.equal(find(await next.run({})).note,op.note);
    assert.equal((await next.run({action:'recent'}))[0].title,'Local version');
  } finally {await next.close();}
  const ids=(await run('list')).items.map(i=>i.id);
  await run('personal',{op:'favorite',ids,value:true});
  await run('personal',{op:'reading',ids,value:'reading'});
  const tagged=await run('personal',{op:'tags',ids,value:['check','check']});
  assert.ok(tagged.items.every(i=>i.favorite && i.reading==='reading' && i.tags.includes('check')));
  assert.deepEqual(find(tagged).tags,['control','check']);
  const restored=find(await run('personal',{op:'restore',ids:[id],revision:find(tagged).revision}));
  assert.equal(restored.title,'New source title');
  assert.equal(restored.corrected,false);
  assert.equal(restored.note,op.note);
  assert.equal(restored.reading,'reading');
  assert.equal(restored.favorite,true);
  assert.equal((await run('recent'))[0].title,restored.title);
  assert.ok(api.requests.every(([,method])=>!method));
});

test('invalid edits and partial batches never save',async t=>{
  const {run}=await fixture(t);
  const data=await run('directory');
  const {id,revision}=data.items[0];
  for (const fields of [{files:[]},{path:'local'},{title:' '},{doi:'invalid'},{year:'20xx'},{authors:[1]},{tags:'invalid'}])
    await assert.rejects(run('personal',{op:'metadata',ids:[id],fields,revision}));
  await assert.rejects(run('personal',{op:'reading',ids:[id],value:'unknown'}));
  await assert.rejects(run('personal',{op:'favorite',ids:[id,'bad'],value:true}));
  assert.deepEqual((await run('list')).items,data.items);
});

test('manual PDF edits stay local across scans, manifest creation, relocation and same-name projects',async t=>{
  const {root,lib,pdf,run}=await fixture(t);
  const dir=path.join(root,'.paperthink/references/papers');
  await fs.mkdir(dir,{recursive:true});
  await fs.copyFile(pdf,path.join(dir,'copy.pdf'));
  const [item]=(await run('list')).items;
  const file=item.files[0].key;
  const opened=await run('open',{id:item.id,file});
  await run('remember',{token:opened.token});
  await run('personal',{op:'metadata',ids:[item.id],fields:{title:'Edited title'},note:'Private',revision:item.revision});
  assert.equal((await run('list')).items[0].note,'Private');
  await assert.rejects(fs.stat(path.join(dir,'../manifest.json')),{code:'ENOENT'});
  assert.equal((await run('recent'))[0].title,'Edited title');
  assert.equal((await run('resume',{id:opened.id})).title,'Edited title');
  await run('change',{mode:'add',ids:[item.id]});
  await fs.rename(root,root+'-moved');
  assert.equal((await lib.run({},root+'-moved')).items[0].note,'Private');
  await fs.mkdir(root);
  const [other]=(await run('import',{name:'copy.pdf',content:(await fs.readFile(pdf)).toString('base64')})).items;
  assert.equal(other.note,'');
  assert.equal(other.title,'copy');
});

test('journal scope spans the imported library even when a writing project is active',async t=>{
  const {api,run,connect}=await fixture(t);
  api.items.push(
    {key:'ITEM0002',data:{itemType:'journalArticle',title:'Missing publication title'}},
    {key:'ITEM0003',data:{itemType:'journalArticle',title:'Preprint',DOI:'10.48550/arXiv.2601.00001'}},
    {key:'ITEM0004',data:{itemType:'journalArticle',title:'Repository',url:'https://arxiv.org/abs/2601.00001'}},
    {key:'ITEM0005',data:{itemType:'conferencePaper',title:'Conference paper'}});
  const data=await run('connect',connect);
  await run('change',{mode:'focus',ids:[data.items[0].id]});
  const titles=async scope=>(await run('textScope',{scope,journals:true})).papers.map(p=>p.title).sort();
  assert.deepEqual(await titles('all'),['Control theory','Missing publication title']);
  assert.deepEqual(await titles('focus'),['Control theory']);
});

test('local full text: scope, journal filter, offsets, cache reuse and replacement',async t=>{
  const {run,connect,pdf}=await fixture(t);
  const data=await run('connect',connect);
  assert.equal((await run('textScope',{scope:'focus'})).papers.length,0);
  await run('change',{mode:'focus',ids:[data.items[0].id]});
  const {session,papers}=await run('textScope',{scope:'focus',journals:true});
  assert.equal(papers.length,1);
  assert.equal((await run('textScope',{scope:'all',journals:true})).papers.length,1);
  const q={session,paper:0,attachment:0,query:'control'};
  const {key,extract}=await run('textQuery',q);
  assert.ok(extract);
  await assert.rejects(run('textSave',{...q,key:'../x',pages:['bad']}));
  const pages=['controller control','Control control  控制器 x(t).'];
  const result=await run('textSave',{...q,key,pages});
  assert.equal(result.count,3);
  assert.equal(result.hits[2].page,2);
  assert.equal(result.hits[2].start,8);
  assert.deepEqual(await run('textQuery',q),result);
  assert.equal((await run('textQuery',{...q,query:'控制器'})).count,1);
  assert.equal((await run('textQuery',{...q,query:'x(t)'})).count,1);
  assert.ok((await run('textOpen',{...q,key})).url);
  await fs.writeFile(pdf,'%PDF-1.7 changed file');
  await assert.rejects(run('textOpen',{...q,key}));
  assert.notEqual((await run('textQuery',q)).key,key);
  const changed=await run('textQuery',q);
  assert.equal((await run('textSave',{...q,key:changed.key,pages:['',' ']})).readable,false);
  await run('textClear');
  await assert.rejects(run('textQuery',q));
  const fresh=await run('textScope',{scope:'focus'});
  assert.ok((await run('textQuery',{...q,session:fresh.session})).extract);
  assert.equal(await fs.readFile(pdf,'utf8'),'%PDF-1.7 changed file');
});

test('usage evidence: exact by default, optional hyphen variants, real offsets and bounded excerpts',()=>{
  const text='First sentence. We study closed-loop stability. Closed loop stability follows. Next sentence.';
  assert.equal(searchPages([text],'closed loop').count,1);
  const result=searchPages([text],'closed loop',true);
  assert.equal(result.count,2);
  assert.equal(result.hits[0].excerpt,'We study closed-loop stability.');
  assert.equal(result.hits[1].excerpt,'Closed loop stability follows.');
  assert.equal(searchPages([text],'closed-loop',true).count,2);
  assert.equal(searchPages([text],'closedloop',true).count,0);
  for (const hit of result.hits) assert.equal(text.slice(hit.start,hit.end),hit.match);
  assert.ok(searchPages(['a '.repeat(600)+'signal'+' b'.repeat(600)],'signal').hits[0].excerpt.length<400);
});

test('usage evidence: check the exact PDF, sample and session before sharing',async t=>{
  const {run,connect,pdf}=await fixture(t);
  await run('connect',connect);
  const {session}=await run('textScope',{scope:'all',journals:true});
  const base={session,paper:0,attachment:0,query:'gain'};
  const {key}=await run('textQuery',base);
  const {hits}=await run('textSave',{...base,key,pages:['Private page.','The gain is positive. Other sentence.']});
  const ref={paper:0,attachment:0,key,page:2,start:hits[0].start,excerpt:hits[0].excerpt};
  const check=(refs)=>run('textEvidence',{session,refs,term:'gain'});
  assert.deepEqual(await check([ref]),[{title:'Control theory',venue:'Automatica · 2024',excerpt:'The gain is positive.'}]);
  await assert.rejects(check([]));
  await assert.rejects(check([ref,ref]));
  await assert.rejects(check([{...ref,excerpt:'made up'}]));
  await assert.rejects(check([{...ref,page:1}]));
  await fs.writeFile(pdf,'%PDF replaced');
  await assert.rejects(check([ref]),/PDF 已变化/);
  await run('textClear');
  await assert.rejects(check([ref]),/过期/);
});

test('task evidence is bound to source, project and role and can reopen the original page',async t=>{
  const {resolveTermEvidence,usageReport}=await import('../lib/host/term-evidence.js');
  const {lib,run,root,connect,pdf}=await fixture(t);
  await run('connect',connect);
  const {session}=await run('textScope',{scope:'all',journals:true,purpose:'writing'});
  const base={session,paper:0,attachment:0,query:'gain'};
  const {key}=await run('textQuery',base);
  const {hits}=await run('textSave',{...base,key,pages:['Other page.','Use a fixed gain.']});
  const ref={paper:0,attachment:0,key,page:2,start:hits[0].start,excerpt:hits[0].excerpt,title:'forged'};
  const choice={session,term:'gain',field:'控制',confirmed:true,purpose:'writing',refs:[ref]};
  const resolve=(patch={},purpose='writing',project=root)=>resolveTermEvidence(lib,project,{...choice,...patch},purpose);
  await assert.rejects(resolve({confirmed:false}));
  await assert.rejects(resolve({purpose:'auto'},'auto'));
  await assert.rejects(resolve({},'writing',root+'other'));
  await assert.rejects(resolve({refs:[ref,ref,ref,ref]}));
  const evidence=await resolve();
  assert.equal(evidence.samples[0].title,'Control theory');
  const check={id:'E1',relation:'same',reason:'Same quantity.',locator:{}};
  assert.equal(usageReport(evidence,{usageChecks:[{...check,id:'E2'}]}),null);
  assert.equal(usageReport(evidence,{usageChecks:[check,check]}),null);
  const {items}=usageReport(evidence,{usageChecks:[check]});
  const open=()=>run('usageOpen',{locator:items[0].locator,term:choice.term});
  const file=await open();
  assert.ok(file.url);
  assert.equal(file.mark.page,2);
  assert.equal(file.mark.excerpt,ref.excerpt);
  for (let i=0;i<9;i++) await open();
  await resolve();
  await fs.writeFile(pdf,'%PDF changed');
  await assert.rejects(open());
  await assert.rejects(resolve());
});
