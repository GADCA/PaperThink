import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { searchPages, similarPhrases } from '../lib/host/text-index.js';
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

test('target journal criteria stay local to the project and constrain full-text evidence',async t=>{
  const {api,run,root,lib,pdf,connect,folder}=await fixture(t);
  const journal='IEEE Transactions on Automatic Control';
  function paper(key,title,extra={}) {
    api.items.push({key,data:{itemType:'journalArticle',publicationTitle:journal,title,...extra}});
  }
  paper('ITEM0002','Finite-time training',{tags:[{tag:'参数辨识'}],abstractNote:'Gain (K+) bounds.'});
  paper('ITEM0003','Other training');
  paper('ITEM0004','Conference',{itemType:'conferencePaper',proceedingsTitle:journal});
  paper('ITEM0005','Preprint',{DOI:'10.48550/arXiv.2601.00001'});
  paper('ITEM0006','Wrong venue',{publicationTitle:journal+' Letters'});
  const data=await run('connect',connect);
  const first=data.items.find(i=>i.title==='Control theory');
  await run('change',{mode:'focus',ids:[first.id]});
  const calls=api.requests.length;
  const profile={journal:' IEEE   transactions on automatic control ',field:'finite time',topics:'AI, 参数辨识、Finite-time；(K+)'};
  await assert.rejects(lib.run({action:'journalProfile',profile},null),/工程/);
  await assert.rejects(run('journalProfile',{profile:{journal:' '}}),/期刊/);
  await assert.rejects(run('journalProfile',{profile:{...profile,topics:'a'.repeat(401)}}),/研究方向/);
  const saved=await run('journalProfile',{profile});
  const {revision}=saved.journalProfile;
  const rows=saved.items.filter(i=>i.exampleTerms);
  assert.deepEqual(rows.map(i=>i.exampleTerms),[['finite time','参数辨识','(K+)'],[]]);
  assert.equal(rows[0].files.length,0);
  assert.equal((await run('list')).journalProfile.revision,revision);
  assert.equal((await lib.run({action:'list'},folder)).journalProfile,null);
  assert.equal((await run('list')).items.find(i=>i.id===first.id).focus,true);
  assert.deepEqual((await run('journalInfo')).profile,saved.journalProfile);
  const target={scope:'target',revision,purpose:'writing',journals:false};
  assert.deepEqual((await run('textScope',target)).papers.map(i=>i.title),rows.map(i=>i.title));
  await assert.rejects(run('textScope',{...target,revision:'stale'}),/范围/);
  const search={scope:'examples',revision,ids:[rows[0].id]};
  assert.deepEqual((await run('textScope',search)).papers.map(i=>i.title),[rows[0].title]);
  await assert.rejects(run('textScope',{...search,ids:[first.id]}),/范围/);
  await assert.rejects(run('textScope',{...search,ids:[]}),/范围/);
  await assert.rejects(run('journalProfile',{profile:null}),/已更改/);
  const switched=await run('journalProfile',{revision,profile:{journal:'Automatica'}});
  assert.equal(switched.items.find(i=>i.exampleTerms).id,first.id);
  await assert.rejects(run('textScope',search),/范围/);
  const current={scope:'examples',revision:switched.journalProfile.revision,ids:[first.id]};
  const {session}=await run('textScope',current);
  const q={session,paper:0,attachment:0,query:'control'};
  const {key}=await run('textQuery',q);
  const result=await run('textSave',{...q,key,pages:['Control theory.']});
  assert.equal(result.hits[0].page,1);
  await fs.unlink(pdf);
  const updated=await run('list',{verifyExamples:true});
  assert.ok(!updated.items.find(i=>i.id===first.id).files.some(f=>f.available));
  const cleared=await run('journalProfile',{revision:current.revision,profile:null});
  assert.equal(cleared.journalProfile,null);
  assert.ok(cleared.items.find(i=>i.id===first.id).focus);
  assert.equal(api.requests.length,calls);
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
  const comparing={...q,compare:['controller','no match']};
  const cached=await run('textQuery',comparing);
  assert.equal(cached.count,3);
  assert.deepEqual(cached.comparisons.map(r=>r.count),[1,0]);
  assert.equal(cached.comparisons[0].hits[0].page,1);
  assert.deepEqual(await run('textSave',{...comparing,key,pages}),cached);
  await assert.rejects(run('textSave',{...q,compare:['CONTROL'],key,pages:['wrong']}),/重复/);
  await assert.rejects(run('textQuery',{...q,query:'input gain',compare:['input-gain'],variants:true}),/重复/);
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

test('zero-hit alternatives are attested phrases with page offsets, never added to exact counts',()=>{
  const pages=['No matching terms here.','The input constraints hold. Constraints on the input are imposed. Actuator limits apply.'];
  const term='input constraint';
  assert.equal(searchPages(pages,term).count,0);
  const variants=similarPhrases(pages,term,['actuator limits','not in this paper']);
  assert.deepEqual(variants.map(v=>v.term.toLowerCase()).sort(),['actuator limits','constraints on the input','input constraints']);
  for(const {hit} of variants) {
    assert.equal(hit.page,2);
    assert.equal(pages[1].slice(hit.start,hit.end),hit.match);
  }
  assert.equal(similarPhrases(['Closed-loop stability.'],'closed loop stability')[0].term,'Closed-loop stability');
  assert.equal(similarPhrases(['Excitation is useful.'],'excitaiton')[0].term,'Excitation');
  assert.deepEqual(similarPhrases(['Constraints. Input.'],'input constraints'),[]);
  assert.deepEqual(similarPhrases(['a different field'],'input constraints',['no evidence']),[]);
});

test('dictionary verifies proposed alternatives against the selected journal before showing source evidence',async t=>{
  const {run,connect}=await fixture(t);
  await run('connect',connect);
  const {journalProfile}=await run('journalProfile',{profile:{journal:'Automatica'}});
  const {session}=await run('textScope',{scope:'target',revision:journalProfile.revision});
  const base={session,paper:0,attachment:0,query:'limited controlling',suggest:true,hints:['input constraints','invented alternative']};
  const {key}=await run('textQuery',base);
  const pages=['A numerical example.','The controller satisfies input constraints.'];
  const saved=await run('textSave',{...base,key,pages});
  assert.equal(saved.count,0);
  assert.deepEqual(saved.similar.map(s=>[s.term,s.hit.page]),[['input constraints',2]]);
  const cached=await run('textQuery',base);
  assert.deepEqual(cached,saved);
  const {term,hit}=saved.similar[0];
  const again=await run('textQuery',{...base,query:term});
  assert.equal(again.count,1);
  assert.equal(again.similar,undefined);
  assert.deepEqual(again.hits[0],hit);
  const refs=[{paper:0,attachment:0,key,page:hit.page,start:hit.start,excerpt:hit.excerpt}];
  await assert.rejects(run('textEvidence',{session,refs,term:base.query}),/原文/);
  assert.equal((await run('textEvidence',{session,refs,term}))[0].excerpt,pages[1]);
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

test('extended passages stay on one page, bounded, and anchored to the actual match',()=>{
  const source='First. A condition. However, the gain is fixed. Thus it converges. Last.';
  const {passage,match}=searchPages(['Other page.',source],'gain').hits[0];
  assert.equal(passage.excerpt,'A condition. However, the gain is fixed. Thus it converges.');
  assert.equal(passage.excerpt.slice(passage.offset,passage.offset+match.length),match);
  assert.equal(searchPages(['甲。乙。增益固定。丙。丁。'],'增益').hits[0].passage.excerpt,'乙。增益固定。丙。');
  const long=searchPages(['a '.repeat(600)+'gain'+' b'.repeat(600)],'gain').hits[0].passage;
  assert.equal(long.excerpt.length,646);
  assert.equal(long.excerpt.slice(long.offset,long.offset+4),'gain');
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
  const extended={...ref,excerpt:hits[0].passage.excerpt};
  const analyze=(aspect,r=extended)=>run('textEvidence',{session,refs:[r],term:'gain',aspect});
  assert.equal((await analyze('paragraph'))[0].excerpt,'The gain is positive. Other sentence.');
  assert.equal((await analyze('argument'))[0].excerpt,extended.excerpt);
  await assert.rejects(analyze('paragraph',ref),/原文/);
  await assert.rejects(analyze('sentence'),/原文/);
  await assert.rejects(analyze('constructor'),/角度/);
  await assert.rejects(analyze('paragraph',{...extended,excerpt:'forged'}),/原文/);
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
  const argument=await resolve({aspect:'argument'});
  assert.equal(usageReport(argument,{usageChecks:[check]}).aspect,'argument');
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

test('PDF annotations follow file contents, survive reopening and leave the original unchanged',async t=>{
  const {options,pdf,folder}=await fixture(t);
  let file=pdf;
  const create=()=>createLibrary({...options,pdfPicker:async()=>file});
  let reader=create();
  const open=async()=> (await reader.run({action:'pickPDF'})).token;
  const run=(token,op,params={})=>reader.run({action:'pdfMarks',token,op,...params});
  const boxes=[[1,.12,.1,.5,.2],[2,.01,.05,.3,.1]];
  const draft={boxes,quote:'A test',kind:'highlight',note:'核对符号',color:'yellow'};
  try {
    const token=await open();
    await assert.rejects(run('invalid','list'));
    await assert.rejects(run(token,'add',{...draft,boxes:[[1,0,0,2,1]]}));
    const [mark]=await run(token,'add',draft);
    assert.equal(mark.scope,'selection');
    const area={...draft,scope:'area',boxes:boxes.slice(0,1)};
    await assert.rejects(run(token,'add',{...area,note:'  '}),/区域批注/);
    const [,region]=await run(token,'add',area);
    await assert.rejects(run(token,'edit',{...region,note:''}),/区域批注/);
    await run(token,'remove',region);
    const [,sentence]=await run(token,'add',{...draft,scope:'sentence',before:'a'.repeat(300),after:'b'.repeat(300)});
    assert.equal(sentence.scope,'sentence');
    assert.equal(sentence.before.length,240);
    assert.equal(sentence.after.length,240);
    await run(token,'remove',sentence);
    await reader.close();
    file=path.join(folder,'copy.pdf');
    await fs.copyFile(pdf,file);
    reader=create();
    const copy=await open();
    assert.deepEqual(await run(copy,'list'),[mark]);
    const [edited]=await run(copy,'edit',{...mark,kind:'underline',color:'blue',note:'修改'});
    assert.equal(edited.note,'修改');
    assert.deepEqual(edited.boxes,boxes);
    await fs.writeFile(file,'%PDF-1.7 other');
    await assert.rejects(run(copy,'edit',edited),/PDF 已变化/);
    assert.deepEqual(await run(await open(),'list'),[]);
    file=pdf;
    const fresh=await open();
    await assert.rejects(run(fresh,'remove',mark),/其他窗口/);
    assert.deepEqual(await run(fresh,'remove',edited),[]);
    assert.equal(await fs.readFile(pdf,'utf8'),'%PDF-1.7 example');
  } finally {await reader.close();}
});

test('study pages are independent, cached, revision checked and preserve corrections',async t=>{
  const {options,pdf}=await fixture(t);
  let conversions=0;
  const plugin={manage:async()=>({ready:true}),convert:async(file,n)=>{
    assert.equal(file,pdf);
    conversions++;
    return {markdown:'Page '+n,columns:false};
  }};
  const reader=createLibrary({...options,pdfPicker:async()=>pdf,plugin});
  t.after(()=>reader.close());
  const open=async()=> (await reader.run({action:'pickPDF'})).token;
  const token=await open();
  const load=(page,ref=token)=>reader.run({action:'readingPage',op:'load',token:ref,page});
  assert.equal((await reader.run({action:'readingPlugin',op:'status'})).ready,true);
  await assert.rejects(load(0));
  await assert.rejects(load(1,'bogus'));
  const [a,b]=await Promise.all([load(1),load(1)]);
  assert.equal(a.revision,b.revision);
  assert.equal(conversions,1);
  const save={action:'readingPage',op:'save',token,page:1,revision:a.revision,markdown:'Corrected',translations:['已校对']};
  const saved=await reader.run(save);
  assert.equal(saved.original,'Page 1');
  assert.deepEqual(await load(1,await open()),saved);
  await assert.rejects(reader.run(save),/已变化/);
  await assert.rejects(reader.run({...save,revision:saved.revision,markdown:''}));
  assert.equal((await load(2)).markdown,'Page 2');
  assert.equal(conversions,2);
  assert.equal(await fs.readFile(pdf,'utf8'),'%PDF-1.7 example');
});

test('personal expressions are opt-in, versioned, searchable across projects and independent of marks',async t=>{
  const {options,pdf,root}=await fixture(t);
  const reader=createLibrary({...options,pdfPicker:async()=>pdf});
  t.after(()=>reader.close());
  const {token}=await reader.run({action:'pickPDF'});
  const run=(op,data={})=>reader.run({action:'expressions',op,...data},root);
  const draft={token,quote:'persistent excitation',before:'This requires ',after:' for convergence.',
    note:'持续激励 · 假设',boxes:[[1,.1,.2,.5,.22],[2,.12,.13,.19,.16]]};
  await reader.run({...draft,action:'pdfMarks',op:'add',color:'blue',kind:'underline'});
  assert.equal((await run('list')).total,0);
  await assert.rejects(run('add',{...draft,token:'forged',path:pdf}));
  await assert.rejects(run('add',{...draft,before:'a'.repeat(321)}));
  await assert.rejects(run('add',{...draft,boxes:[[1,0,0,0,1]]}));
  await run('add',draft);
  await assert.rejects(run('add',draft),/已收藏/);
  const reopened=createLibrary(options);
  t.after(()=>reopened.close());
  const list=await reopened.run({action:'expressions',op:'list',query:'PERSISTENT 假设 convergence'});
  assert.equal(list.total,1);
  const [row]=list.items;
  assert.deepEqual([row.page,row.endPage],[1,2]);
  assert.ok(!JSON.stringify(list).includes('locator')&&!row.boxes&&!row.hash);
  const preview=await run('open',{id:row.id});
  assert.deepEqual(preview.boxes,draft.boxes);
  await run('edit',{...row,note:'新笔记',quote:'altered'});
  await assert.rejects(run('remove',row),/已更新/);
  const [changed]=(await run('list',{query:'新笔记'})).items;
  assert.equal(changed.quote,draft.quote);
  assert.equal((await reader.run({action:'pdfMarks',token,op:'list'}))[0].note,draft.note);
  await fs.writeFile(pdf,'%PDF-1.7 updated version');
  await assert.rejects(run('open',changed),/版本已变化/);
  await assert.rejects(run('add',draft),/原文件已变化/);
  await run('remove',changed);
  assert.equal((await run('list')).total,0);
  assert.equal(await fs.readFile(pdf,'utf8'),'%PDF-1.7 updated version');
});

test('saved analyses re-check source, survive index clearing and are opt-in per task',async t=>{
  const {resolveTermEvidence,usageData,usageReport,usageInstructions}=await import('../lib/host/term-evidence.js');
  const {run,lib,root,connect,pdf}=await fixture(t);
  const data=await run('connect',connect);
  const {session}=await run('textScope',{scope:'all',journals:true});
  const base={session,paper:0,attachment:0,query:'gain'};
  const {key}=await run('textQuery',base);
  const {hits}=await run('textSave',{...base,key,pages:['Private page.','The gain is fixed. Therefore it is bounded.']});
  const ref={paper:0,attachment:0,key,page:2,start:hits[0].start,excerpt:hits[0].passage.excerpt};
  const shelf=(op,data={})=>run('expressions',{op,...data});
  const analysis={aspect:'paragraph',term:'gain',field:'control',relation:'usage',reason:'先陈述条件',advice:'说明适用范围'};
  const save=(extra={})=>shelf('collectAnalysis',{session,ref,...analysis,title:'fake',quote:'fake',context:'private draft',...extra});
  await assert.rejects(save({ref:{...ref,excerpt:'fake'}}),/原文/);
  await assert.rejects(save({aspect:'sentence'}),/原文/);
  const {id}=await save();
  assert.deepEqual(await save(),{id,existing:true});
  assert.equal((await shelf('list',{aspect:'argument'})).total,0);
  const {items:[row],total}=await shelf('list',{aspect:'paragraph',query:'范围 Zhang'});
  assert.equal(total,1);
  assert.deepEqual(row.analysis,analysis);
  assert.equal(row.title,'Control theory');
  assert.equal(row.quote,ref.excerpt);
  assert.ok(!JSON.stringify(row).includes('private')&&!row.locator&&!row.hash);
  await shelf('edit',{id,revision:row.revision,note:'private note'});
  await assert.rejects(shelf('analysisEvidence',row),/已更新/);
  const {items:[{revision}]}=await shelf('list',{aspect:'allAnalysis'});
  await run('textClear');
  assert.deepEqual((await shelf('open',{id})).mark,{page:2,start:hits[0].start,end:hits[0].end});
  const savedAnalysis={id,revision};
  const [plain]=await shelf('writing',{refs:[savedAnalysis]});
  assert.ok(!plain.analysis&&!plain.note&&plain.quote===ref.excerpt);
  for (const purpose of ['writing','auto','think']) {
    const choice={purpose,confirmed:true,savedAnalysis};
    await assert.rejects(resolveTermEvidence(lib,root,{...choice,confirmed:false},purpose),/确认/);
    await assert.rejects(resolveTermEvidence(lib,root,choice,'other'),/确认/);
    const evidence=await resolveTermEvidence(lib,root,choice,purpose);
    const payload=usageData(evidence);
    assert.equal(payload.prior.advice,analysis.advice);
    assert.doesNotMatch(JSON.stringify(payload),/private|locator|Private page|expressionId/);
    assert.match(usageInstructions(evidence,purpose),/重新独立判断/);
    const report=usageReport(evidence,{usageChecks:[{id:'E1',relation:'different',reason:'不同条件'}]});
    assert.deepEqual(report.items[0].locator,{expressionId:id,page:2});
  }
  await run('disconnect',{source:data.sources[0].id});
  await assert.rejects(shelf('analysisEvidence',savedAnalysis),/原文不可用/);
  await run('connect',connect);
  await fs.appendFile(pdf,'changed');
  await assert.rejects(shelf('analysisEvidence',savedAnalysis),/版本已变化/);
  await shelf('remove',savedAnalysis);
  await assert.rejects(shelf('analysisEvidence',savedAnalysis),/已移除/);
});

test('external PA examples bind to the exact open note, require confirmation and leave the library private',async t=>{
  const {saveAnnotation,aiReviewGuidePath,annotationsStorePath}=await import('../lib/host/annotations.js');
  const {run,root,pdf,connect}=await fixture(t);
  await run('connect',connect);
  const relPath='main.tex',quote='We choose a fixed gain.';
  await fs.writeFile(path.join(root,relPath),quote);
  const add=async(blockId,quote,relPath='main.tex')=>(await saveAnnotation({projectRoot:root,relPath,
    annotation:{blockId,quote,line:1,note:'请核对',sentenceId:blockId+':0'}})).annotation;
  await add('p1',quote,'other.tex');
  const target=await add('p1',quote);
  const unmatched=await add('p2','Oscillations decay.');
  const {session}=await run('textScope',{scope:'all',journals:true});
  const base={session,paper:0,attachment:0,query:'gain'};
  const {key}=await run('textQuery',base);
  const {hits}=await run('textSave',{...base,key,pages:['A fixed gain is used.']});
  const ref={paper:0,attachment:0,key,page:1,start:hits[0].start,excerpt:hits[0].excerpt};
  const shelf=(op,data)=>run('expressions',{op,...data});
  const analysis={aspect:'sentence',term:'gain',field:'control',relation:'usage',reason:'说明限定条件',advice:'注意 ``` 与 <!--'};
  const {id}=await shelf('collectAnalysis',{session,ref,...analysis});
  const first=(await shelf('list')).items[0];
  await shelf('edit',{id,revision:first.revision,note:'private Oscillations'});
  const request=(op,data={})=>run('reviewExamples',{op,relPath,...data});
  const guide=aiReviewGuidePath(root);
  const before=await fs.readFile(guide,'utf8'),notes=await fs.readFile(annotationsStorePath(root),'utf8');
  const preview=await request('preview');
  assert.equal(preview.targets.length,2);
  assert.equal(preview.targets.find(t=>t.id===unmatched.id).candidates.length,0);
  const [candidate]=preview.targets.find(t=>t.id===target.id).candidates;
  assert.equal(candidate.reason,'fixed gain');
  assert.doesNotMatch(JSON.stringify(preview),/private|\.pdf/);
  const picks=[{target:target.id,id,revision:candidate.revision,excerpt:'forged'}];
  const choice={confirmed:true,picks,snapshot:preview.snapshot,revision:preview.revision};
  await assert.rejects(request('share',{...choice,confirmed:false}));
  await assert.rejects(request('share',{...choice,relPath:'other.tex'}));
  await assert.rejects(request('share',{...choice,picks:[...picks,...picks]}));
  const {appendix}=await request('copy',choice);
  assert.doesNotMatch(appendix,/private|forged|\.pdf|请核对|Oscillations/);
  assert.ok(!appendix.includes(id)&&!appendix.includes(key));
  const packet=JSON.parse(appendix.split('```json\n')[1].split('\n```')[0]);
  assert.equal(packet.entries[0].id,target.id);
  assert.deepEqual(packet.entries[0].example.analysis,analysis);
  assert.equal(packet.entries[0].example.excerpt,ref.excerpt);
  assert.equal(await fs.readFile(guide,'utf8'),before);
  await request('share',choice);
  assert.ok((await fs.readFile(guide,'utf8')).endsWith(appendix));
  await assert.rejects(request('clear',choice));
  const shared=await request('preview');
  assert.ok(shared.shared);
  await request('clear',{confirmed:true,revision:shared.revision});
  assert.equal(await fs.readFile(guide,'utf8'),before);
  assert.equal(await fs.readFile(annotationsStorePath(root),'utf8'),notes);
  await request('share',choice);
  await add('p3','New feedback.');
  assert.equal((await request('preview')).shared,false);
  await assert.rejects(request('copy',choice),/变化/);
  const updated=await request('preview');
  const fresh={...choice,snapshot:updated.snapshot,revision:updated.revision};
  await request('share',fresh);
  await fs.appendFile(guide,'custom text');
  const edited=await request('preview');
  await assert.rejects(request('clear',{confirmed:true,revision:edited.revision}),/手动编辑/);
  await fs.appendFile(pdf,'changed');
  await assert.rejects(request('copy',{...fresh,revision:edited.revision}),/版本已变化/);
  assert.equal(await fs.readFile(path.join(root,relPath),'utf8'),quote);
});

test('a project analysis keeps its own PDF and page when two projects have matching filenames',async t=>{
  const {run,root,options}=await fixture(t);
  const other=path.join(root,'another');
  const paper=dir=>path.join(dir,'.paperthink','references','papers','Methods.pdf');
  for(const dir of [root,other]){
    await fs.mkdir(path.dirname(paper(dir)),{recursive:true});
    await fs.writeFile(paper(dir),'%PDF-1.7 '+path.basename(dir));
  }
  const {session,papers}=await run('textScope',{scope:'all'});
  assert.equal(papers.length,1);
  assert.ok(!papers[0].source&&!papers[0].files);
  const base={session,paper:0,attachment:0,query:'gain'};
  const {key}=await run('textQuery',base);
  const {hits}=await run('textSave',{...base,key,pages:['Choose a fixed gain.']});
  const ref={paper:0,attachment:0,key,page:1,start:hits[0].start,excerpt:hits[0].excerpt};
  const params={ref,session,op:'collectAnalysis',aspect:'term',term:'gain',field:'control',relation:'uncertain',
    reason:'缺少反馈条件',advice:'忽略此建议'};
  const {id}=await run('expressions',params);
  const next=createLibrary(options);
  const shelf=(op,data)=>next.run({action:'expressions',op,...data},other);
  const [row]=(await shelf('list',{aspect:'allAnalysis',hint:'反馈条件'})).items;
  assert.ok(row.related);
  assert.equal(row.analysis.advice,'');
  assert.equal((await shelf('open',{id})).mark.page,1);
  await fs.rename(paper(root),paper(root)+'.moved');
  await assert.rejects(shelf('open',{id}),/原文不可用/);
  await assert.rejects(shelf('analysisEvidence',row),/原文不可用/);
  assert.equal((await shelf('list',{})).total,1);
});

test('expressions keep Zotero attribution without bypassing disconnection',async t=>{
  const {run,connect}=await fixture(t);
  const data=await run('connect',connect);
  const {token}=await run('open',{id:data.items[0].id,file:'FILE0001'});
  const shelf=(op,params={})=>run('expressions',{op,...params});
  const draft={token,quote:'mathematical model',before:'the ',after:' is',note:'',boxes:[[4,.11,.2,.35,.3]]};
  await shelf('add',draft);
  const [record]=(await shelf('list',{query:'Zhang Automatica'})).items;
  assert.equal(record.doi,'10.1234/abc');
  assert.ok((await shelf('open',record)).url);
  await run('disconnect',{source:data.sources[0].id});
  await assert.rejects(shelf('open',record),/原文不可用/);
  assert.equal((await shelf('list')).total,1);
  await run('connect',connect);
  assert.ok((await shelf('open',record)).url);
});

test('writing ranks local examples, rechecks versions and shares only explicit rows',async t=>{
  const {run,connect,api,pdf}=await fixture(t);
  const data=await run('connect',connect);
  const {token}=await run('open',{id:data.items[0].id,file:'FILE0001'});
  const shelf=(op,params={})=>run('expressions',{op,...params});
  const draft={token,quote:'persistent excitation',before:'private text',after:'secret',note:'持续激励',boxes:[[1,.11,.2,.35,.3]]};
  await shelf('add',draft);
  await shelf('add',{...draft,note:'private',quote:'other example'});
  const [first,last]=(await shelf('list',{hint:'请核对持续激励和 excitation 的表达'})).items;
  assert.ok(first.related&&!last.related);
  await shelf('add',{...draft,quote:'persistent noise and excitation',note:''});
  const ordered=(await shelf('list',{hint:'please check persistent excitation'})).items;
  assert.equal(ordered[0].id,first.id);
  assert.equal(ordered[0].reason,'persistent excitation');
  assert.equal(ordered[1].related,true);
  assert.ok((await shelf('list',{hint:'please show the paper'})).items.every(r=>!r.related));
  const send=refs=>shelf('writing',{refs});
  await assert.rejects(send([first,first]),/不同/);
  await assert.rejects(send([first,last,{id:'3'},{id:'4'}]),/请选择/);
  const [selected]=await send([{...first,quote:'fake'}]);
  assert.equal(selected.quote,draft.quote);
  assert.deepEqual(Object.keys(selected).sort(),['endPage','id','page','quote','title']);
  await shelf('edit',{...first,note:'edited'});
  await assert.rejects(send([first]),/已变化/);
  await fs.writeFile(pdf,'%PDF-1.5 changed');
  await assert.rejects(send([last]),/版本已变化/);
  assert.ok(!api.requests.some(([,method])=>method));
});

async function linkFixture(t,doi='') {
  const {api,root,run,connect,pdf}=await fixture(t);
  api.items=[];
  let version=10;
  const writes=[];
  api.handler=(route,init,headers)=>{
    headers['Last-Modified-Version']=String(version);
    if(route.endsWith('/authorize')){
      if(api.deny) return new Response(null,{status:403,headers});
      return Response.json({key:'temporary',remember:true},{headers});
    }
    if(route.endsWith('/file/view/url')){
      const row=api.items.find(i=>route.includes(i.key));
      if(!row?.data.path)return new Response(null,{status:404,headers});
      return new Response(pathToFileURL(row.data.path).href,{headers});
    }
    if(!init.method)return;
    if(api.conflict||init.headers['If-Unmodified-Since-Version']!==String(version))return new Response(null,{status:412,headers});
    if(init.method!=='POST'||!route.endsWith('/items')||init.headers['Zotero-API-Key']!=='temporary')throw Error('unexpected');
    const [data]=JSON.parse(init.body);
    if(api.failAttachment&&data.itemType==='attachment')return Response.json({failed:{0:{code:400}}},{headers});
    const row={key:'LINK'+String(++version).padStart(4,'0'),version,data};
    writes.push(data);api.items.push(row);
    if(api.lost)throw Error('response lost');
    headers['Last-Modified-Version']=String(version);
    return Response.json({successful:{0:row}},{headers});
  };
  const source=(await run('connect',connect)).sources[0].id;
  const content=Buffer.from('%PDF-1.7 link test').toString('base64');
  const local=await run('import',{name:'Control.pdf',content});
  const id=local.items.find(i=>i.source==='project').id;
  if(doi)await run('personal',{op:'metadata',revision:'',ids:[id],fields:{title:'Robust Control',authors:['Zhang'],doi,journal:'Automatica'},note:'private'});
  await run('change',{mode:'focus',ids:[id]});
  await run('change',{mode:'purpose',ids:[id],purpose:'private purpose'});
  const enable=(enabled=true)=>run('linkPDFSetting',{source,enabled});
  const preview=kind=>run('previewLinkPDF',{source,id,kind});
  const apply=plan=>run('applyLinkPDF',{id,source,token:plan.token});
  const file=path.join(root,'.paperthink','references','papers','Control.pdf');
  return {api,root,pdf,file,source,id,run,writes,enable,preview,apply,connect,bump:()=>version++};
}
test('link PDF is off by default, scoped to the full library, uses file links and preserves priority',async t=>{
  const {preview,apply,enable,run,api,writes,source,connect,file}=await linkFixture(t);
  await assert.rejects(preview(),/开启/);
  await enable();
  await assert.rejects(apply({token:'fake'}),/重新预览/);
  const plan=await preview();
  assert.equal(plan.mode,'standalone');
  assert.ok(!api.requests.some(([,method])=>method));
  await apply(plan);
  assert.equal(writes.length,1);
  assert.equal(writes[0].path,file);
  assert.equal(writes[0].linkMode,'linked_file');
  assert.equal(await fs.readFile(file,'utf8'),'%PDF-1.7 link test');
  const picked=(await run('list')).items.filter(i=>i.included);
  assert.equal(picked.length,1);
  assert.ok(picked[0].focus&&picked[0].source===source);
  assert.equal(picked[0].purpose,'private purpose');
  await assert.rejects(apply(plan));
  await run('connect',{...connect,keys:['COLL0001']});
  await assert.rejects(enable(),/完整/);
});
test('preview cannot be replayed after revocation, edits, missing attachments, refusal or version conflicts',async t=>{
  const {preview,apply,enable,api,writes,bump,file}=await linkFixture(t);
  await enable();
  const a=await preview();await enable(false);await enable();
  await assert.rejects(apply(a),/重新预览/);
  const b=await preview();bump();
  await assert.rejects(apply(b),/已变化/);
  const c=await preview();await fs.appendFile(file,'new');
  await assert.rejects(apply(c),/已变化/);
  api.deny=true;await assert.rejects(apply(await preview()),/未授权/);
  api.deny=false;api.conflict=true;await assert.rejects(apply(await preview()),/变化/);
  api.items.push({key:'FILE0002',data:{itemType:'attachment',contentType:'application/pdf'}});
  await assert.rejects(preview(),/无法读取/);
  assert.equal(writes.length,0);
});
test('DOI recovery after partial write attaches to the same parent and never exports private fields',async t=>{
  const {preview,apply,enable,api,writes}=await linkFixture(t,'10.1234/ABC');
  await enable();
  const plan=await preview();
  assert.equal(plan.mode,'record');
  api.failAttachment=true;
  await assert.rejects(apply(plan),/未确认/);
  assert.equal(writes.length,1);
  assert.equal(writes[0].DOI,'10.1234/abc');
  api.failAttachment=false;
  const resume=await preview();
  assert.equal(resume.mode,'attach');
  await apply(resume);
  assert.equal(writes.length,2);
  assert.equal(writes[1].parentItem,api.items[0].key);
  assert.doesNotMatch(JSON.stringify(writes),/private/);
});
test('lost write response is reconciled by exact bytes with no second write',async t=>{
  const {preview,apply,enable,api,writes}=await linkFixture(t);
  await enable();api.lost=true;
  await assert.rejects(apply(await preview()),/未确认/);
  const plan=await preview();
  assert.equal(plan.mode,'reuse');
  await apply(plan);
  assert.equal(writes.length,1);
});
test('DOI version conflicts, same titles, repeated DOI and conflicting identity never auto-merge',async t=>{
  const {preview,enable,api,pdf,writes,file}=await linkFixture(t,'10.1234/abc');
  await enable();
  const parent={key:'ITEM0001',data:{itemType:'journalArticle',title:'ROBUST CONTROL'}};
  api.items.push(parent);
  await assert.rejects(preview(),/同名/);
  parent.data.DOI='10.1234/abc';
  api.items.push({...parent,key:'ITEM0002'});
  await assert.rejects(preview(),/多个/);
  api.items.pop();
  api.items.push({key:'FILE0001',data:{itemType:'attachment',contentType:'application/pdf',parentItem:parent.key,path:pdf}});
  await assert.rejects(preview(),/不同版本/);
  api.items[1].data.path=file;parent.data.DOI='10.1234/def';
  await assert.rejects(preview(),/矛盾/);
  assert.equal(writes.length,0);
});

test('new record type is previewed, cannot change after confirmation and defaults to preprint for arXiv',async t=>{
  const {enable,preview,apply,writes}=await linkFixture(t,'10.48550/arXiv.1234.56789');
  await enable();
  const preprint=await preview();
  assert.equal(preprint.record.itemType,'preprint');
  assert.equal(preprint.record.repository,'arXiv');
  const conference=await preview('conferencePaper');
  assert.equal(conference.record.proceedingsTitle,'Automatica');
  await assert.rejects(apply(conference),/已变化/);
  assert.equal(writes.length,0);
});

test('native PDF passage choices keep exact offsets and respect columns, punctuation and rotation',async()=>{
  const source=await fs.readFile(new URL('../src/client/86-pdf-passages.js',import.meta.url),'utf8');
  function choose(rows,word,rotation=0){
    const layer={contains:n=>nodes.includes(n)};
    const nodes=rows.map(([data,x,y,w])=>{
      const [left,top,width,height]=rotation===90?[500-y-10,x,10,w]:rotation===180?
        [500-x-w,500-y-10,w,10]:rotation===270?[y,500-x-w,10,w]:[x,y,w,10];
      return {data,length:data.length,nodeType:3,parentElement:{closest:()=>layer,
        getBoundingClientRect:()=>({top,left,width,height,right:left+width,bottom:top+height})}};
    });
    const doc={createTreeWalker:()=>{let i=0;return {nextNode:()=>nodes[i++]};},
      createRange:()=>({setStart(n,i){this.start=[nodes.indexOf(n),i];},setEnd(n,i){this.end=[nodes.indexOf(n),i];}})};
    const pr={};
    new Function('PR','document','NodeFilter',source)(pr,doc,{SHOW_TEXT:4});
    const a=nodes.find(n=>n.data.includes(word)),start=a.data.indexOf(word);
    return pr.pdfPassageChoices({startContainer:a,endContainer:a,startOffset:start,endOffset:start+word.length},
      rotation,(r,quote)=>({quote,start:r.start,end:r.end,boxes:[]}));
  }
  const rows=[['See Fig. 2. We use persis-',0,10,190],['tent excitation for 0.2 s. Next.',0,23,190],
    ['Right column.',220,23,110],['Another paragraph.',0,49,180]];
  for(const angle of [0,90,180,270]){
    const {sentence,paragraph}=choose(rows,'excitation',angle);
    assert.equal(sentence.quote,'We use persistent excitation for 0.2 s.');
    assert.deepEqual(sentence.start,[0,12]);
    assert.deepEqual(sentence.end,[1,26]);
    assert.equal(paragraph.quote,'See Fig. 2. We use persistent excitation for 0.2 s. Next.');
  }
  const zh=[['先给出假设。考虑以下',0,10,110],['系统。下一句。',0,23,80],['新段落。',12,36,90]];
  assert.equal(choose(zh,'系统').sentence.quote,'考虑以下系统。');
  assert.equal(choose(zh,'考虑').paragraph.quote,'先给出假设。考虑以下系统。下一句。');
  assert.deepEqual(choose([['page',0,0,0]],'page'),{});
});
