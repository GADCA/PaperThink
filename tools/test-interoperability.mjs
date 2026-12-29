import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import pdf from '../vendor/pdf-lib/pdf-lib.cjs';
import {createLibrary} from '../lib/host/library.js';
import {createInsights} from '../lib/host/reading-insights.js';
import {createAccount} from '../lib/host/github-account.js';
import {buildChatMessages} from '../lib/host/chat.js';
import {buildDiff} from '../lib/host/diff.js';

async function temp(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pt-interop-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
test('PDF writeback retains foreign comments, keeps locators and skips stale, unconfirmed or malformed requests',async t=>{
  const dir=await temp(t),file=path.join(dir,'sample.pdf');
  const d=await pdf.PDFDocument.create();
  for(const rotation of [0,90,180,270]){
    const page=d.addPage([630,830]);
    page.setCropBox(10,10,600,800);
    page.setRotation(pdf.degrees(rotation));
    page.node.addAnnot(d.context.register(d.context.obj({Type:'Annot',Subtype:'FreeText',
      Contents:pdf.PDFHexString.fromText('读者注解'),Rect:[20,40,90,60]})));
  }
  const bytes=Buffer.from(await d.save());await fs.writeFile(file,bytes);
  const app=createLibrary({directory:path.join(dir,'profile'),pdfPicker:async()=>file});
  t.after(()=>app.close());
  const {token}=await app.run({action:'pickPDF'});
  const run=(op,p={})=>app.run({action:'pdfMarks',token,op,...p});
  const draft={before:'',after:'',quote:'Initial text',note:'跨页批注',kind:'underline',scope:'selection',color:'rose',
    boxes:[1,2,3,4].map(n=>[n,.15,.27,.87,.45])};
  assert.equal((await run('inspect')).external.length,4);
  const [m]=await run('add',draft);
  const shelf=(op,data={})=>app.run({token,action:'expressions',op,...data});
  await shelf('add',draft);
  const [ref]=(await shelf('list')).items;
  await assert.rejects(run('embed',{versions:[]}));
  await assert.rejects(run('embed',{confirm:true,versions:[]}));
  const result=await run('embed',{confirm:true,versions:[[m.id,m.revision]]});
  assert.deepEqual(await fs.readFile(result.backup),bytes);
  const snapshot=await run('inspect');
  assert.equal(snapshot.external.length,4);
  assert.equal(snapshot.external[0].note,'读者注解');
  assert.equal(snapshot.embedded[0].note,draft.note);
  assert.equal(snapshot.embedded[0].kind,'underline');
  assert.deepEqual(snapshot.embedded[0].boxes.map(box=>box.map(n=>+n.toFixed(4))),draft.boxes);
  assert.ok((await shelf('open',ref)).url);
  await run('remove',m);
  await run('embed',{confirm:true,versions:[]});
  assert.equal((await run('inspect')).embedded.length,0);
  assert.equal((await run('inspect')).external.length,4);
  assert.ok((await shelf('open',ref)).url);
  await fs.writeFile(file,Buffer.from('new'));
  await assert.rejects(run('embed',{confirm:true,versions:[]}),/已变化/);
});
test('signed PDF stays read-only while local notes still work',async t=>{
  const dir=await temp(t),file=path.join(dir,'signed.pdf');
  const d=await pdf.PDFDocument.create();
  const page=d.addPage();
  page.node.addAnnot(d.context.register(d.context.obj({Type:'Annot',Subtype:'Widget',FT:'Sig',Rect:[35,45,120,90]})));
  const bytes=Buffer.from(await d.save());await fs.writeFile(file,bytes);
  const app=createLibrary({directory:path.join(dir,'profile'),pdfPicker:async()=>file});
  t.after(()=>app.close());
  const {token}=await app.run({action:'pickPDF'});
  const run=(op,p={})=>app.run({action:'pdfMarks',token,op,...p});
  assert.equal((await run('inspect')).locked,true);
  const [m]=await run('add',{quote:'sample',note:'批注',kind:'highlight',color:'mint',boxes:[[1,0,0,.2,.2]]});
  await assert.rejects(run('embed',{confirm:true,versions:[[m.id,m.revision]]}),/签名/);
  assert.deepEqual(await fs.readFile(file),bytes);
});
test('reading insights require consent, filter input, respect intervals and never silently switch providers',async t=>{
  const dir=await temp(t),sessions=[];
  const settings={apiBase:'https://fake.invalid',model:'example'};
  let now=1e12;
  const run=createInsights({dir,load:async()=>settings,now:()=>now,generate:async(s,rows)=>{sessions.push(rows);return '注意限定适用条件。';}});
  await fs.mkdir(path.join(dir,'pdf-annotations'));
  const put=(name,data)=>fs.writeFile(path.join(dir,name+'.json'),JSON.stringify(data));
  await put('expressions',[{id:'a',quote:'example',note:'收藏',before:'secret',locator:{path:'secret'}}]);
  await put('paper-edits',{a:{note:'文献笔记',tags:['secret']}});
  await put('pdf-annotations/'+'a'.repeat(64),[{id:1,note:'想法',quote:'原文'},{id:2,imported:true,note:'secret'}]);
  const cfg={op:'configure',days:2,enabled:true,target:(await run({op:'status'})).target};
  await assert.rejects(run(cfg));
  assert.equal(await run({op:'tick'}),null);
  await run({...cfg,confirm:true});
  await run({op:'tick'});
  assert.equal(sessions[0].length,3);
  assert.ok(!JSON.stringify(sessions).includes('secret'));
  assert.deepEqual(await run({op:'guide',...settings}),[]);
  await run({...cfg,confirm:true,use:true});
  assert.equal((await run({op:'guide',...settings})).length,1);
  assert.deepEqual(await run({op:'guide',...settings,model:'other'}),[]);
  const input={messages:[{role:'user',content:'修改这句话'}],model:'example',readingHint:'限定',
    getReadingGuide:(hint,apiBase,model)=>run({op:'guide',hint,apiBase,model})};
  const writer=await buildChatMessages(input,settings,'写作');
  assert.match(writer.messages.at(-1).content,/注意限定适用条件/);
  assert.doesNotMatch(writer.messages.at(-1).content,/文献笔记|收藏|secret/);
  assert.doesNotMatch((await buildChatMessages(input,settings)).messages.at(-1).content,/注意限定适用条件/);
  now+=86400000;
  assert.equal(await run({op:'tick'}),null);
  now+=86400000;
  await run({op:'tick'});
  assert.equal(sessions.length,1);
  await put('expressions',[]);
  assert.deepEqual(await run({op:'guide',...settings}),[]);
  settings.apiBase='other';
  await assert.rejects(run({op:'run'}));
  assert.equal((await run({op:'status'})).changed,true);
  assert.equal((await run({op:'clear'})).enabled,false);
});

test('private split GitHub repositories, snapshot preview, conflict, compare, restore and sign-out',async t=>{
  const dir=await temp(t),root=path.join(dir,'work');
  await fs.mkdir(path.join(root,'.paperthink','references'),{recursive:true});
  const tex='\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n';
  await fs.writeFile(path.join(root,'main.tex'),tex);
  await fs.writeFile(path.join(root,'.paperthink','outline.md'),'# A');
  await fs.writeFile(path.join(root,'.paperthink','settings.json'),'secret');
  await fs.writeFile(path.join(root,'.paperthink','references','paper.pdf'),'secret');
  await fs.writeFile(path.join(root,'token.md'),'secret');
  const repos=new Map(),blobs=new Map();
  let index,tree,head,n=0;
  const id=()=>String(++n).padStart(40,'a');
  const mock=async (url,method='GET',body)=>{
    const missing=()=>{throw Object.assign(Error('Missing'),{code:404});};
    if(url==='/user')return {login:'tester'};
    if(url==='/user/repos'){
      assert.equal(body.private,true);
      const rec={name:body.name,private:true,owner:{login:'tester'}};
      repos.set(body.name,rec);return rec;
    }
    if(url.endsWith('/contents/projects.json')){
      if(method==='PUT')index=body;
      return index||missing();
    }
    if(url.endsWith('/project/commits/main'))return {sha:id()};
    if(url.endsWith('/git/ref/heads/paperthink-backup'))return head?{object:{sha:head}}:missing();
    if(url.endsWith('/git/blobs')){
      const key=id();
      blobs.set(key,{...body,sha:key});return {sha:key};
    }
    if(url.includes('/git/blobs/'))return blobs.get(url.split('/').at(-1));
    if(url.endsWith('/git/trees')){tree=body.tree;return {sha:id()};}
    if(url.includes('/git/trees/'))return {tree:tree.map(r=>({...r,size:Buffer.from(blobs.get(r.sha).content,'base64').length}))};
    if(url.endsWith('/git/commits')){assert.match(body.message,/^V1.3 第二章\n\nPaperThink snapshot /);return {sha:id()};}
    if(url.includes('/git/commits/'))return {message:'V1.3 第二章\n\nPaperThink snapshot 2026-12-19T00:00:00.000Z',author:{date:'2026-12-19T00:00:00Z'},tree:{sha:'a'.repeat(40)}};
    if(url.endsWith('/git/refs')){assert.equal(body.ref,'refs/heads/paperthink-backup');head=body.sha;return {};}
    if(url.endsWith('/git/refs/heads/paperthink-backup')){assert.equal(body.force,false);head=body.sha;return {};}
    return repos.get(url.split('/').at(-1))||missing();
  };
  const app=createAccount({directory:dir,authorize:async()=>'test_session_token',connect:async()=>mock,picker:async()=>({path:dir})});
  const run=(op,p={})=>app.run({op,repo:'project',...p},root);
  const login=()=>run('login');
  await login();
  await run('bind',{login:'tester',confirm:true,create:true,name:'测试论文'});
  assert.deepEqual([...repos.keys()],['paperthink-profile','project']);
  const preview=(await run('preview')).preview;
  assert.deepEqual(preview.files.map(r=>r.path).sort(),['.paperthink/outline.md','main.tex']);
  await fs.writeFile(path.join(root,'main.tex'),tex+'% changed');
  await assert.rejects(run('push',{confirm:true,id:preview.id}),/变化/);
  assert.equal(blobs.size,0);
  await fs.writeFile(path.join(root,'main.tex'),tex);
  const push=async()=>run('push',{confirm:true,message:'V1.3 第二章',id:(await run('preview')).preview.id});
  await push();
  const stale=await run('preview');head=id();
  await assert.rejects(run('push',{confirm:true,id:stale.preview.id}),/变化/);
  await push();
  const snapshot=await run('compare',{confirm:true});
  assert.equal(snapshot.subject,'V1.3 第二章');assert.equal(snapshot.date,'2026-12-19');
  const cloud=app.comparison(root);
  assert.equal(cloud.tree.get('main.tex'),tex);
  const result=await buildDiff({projectRoot:root,relPath:'main.tex',source:{kind:'cloud'}},cloud);
  assert.equal(result.original.commit,head);
  await run('logout');
  assert.equal(app.comparison(root),undefined);
  await assert.rejects(run('list'));
  assert.equal((await login()).projects[0].repo,'project');
  assert.equal((await run('status')).binding,'project');
  assert.ok(!(await fs.readFile(path.join(dir,'github-projects.json'),'utf8')).includes('test_session_token'));
  const {dest}=await run('restore',{confirm:true});
  assert.notEqual(dest,root);
  assert.equal(await fs.readFile(path.join(dest,'main.tex'),'utf8'),tex);
  // A second device has no open project and an independent local binding map.
  repos.get('project').default_branch='main';
  const another=path.join(dir,'second-device');
  const newDevice=()=>createAccount({directory:another,authorize:async()=>'mock',connect:async()=>mock,picker:async()=>({path:dir})});
  const second=newDevice();
  const remote=await second.run({op:'login',overview:true});
  assert.deepEqual(remote.projects,[{name:'测试论文',repo:'project'}]);
  assert.deepEqual(remote.local,[]);
  await assert.rejects(second.run({op:'restore',login:'other',repo:'project',confirm:true}),/账号/);
  const download=await second.run({op:'restore',overview:true,login:'tester',repo:'project',confirm:true});
  assert.equal(download.source,'paperthink-backup');
  assert.equal(download.local[0].binding,'project');
  assert.notEqual(download.dest,dest);
  assert.equal(await fs.readFile(path.join(download.dest,'main.tex'),'utf8'),tex);
  const restored=await newDevice().run({op:'status',overview:true,recentRoots:[download.dest]});
  assert.equal(restored.local[0].binding,'project');
  assert.equal(restored.projects.length,1);
  const copy=await second.run({op:'restore',overview:true,login:'tester',repo:'project',source:'default',confirm:true});
  assert.equal(copy.source,'main');
  assert.notEqual(copy.dest,download.dest);
  head=null;
  assert.equal((await second.run({op:'restore',repo:'project',confirm:true})).source,'main');
  repos.get('project').private=false;
  await assert.rejects(run('restore',{confirm:true}),/私有/);
});

import {execFileSync} from 'node:child_process';
import {browserLogin} from '../lib/host/github-login.js';
import {createGitWorkspace,githubRemotes} from '../lib/host/git-workspace.js';

test('local discovery filters URLs, deduplicates targets and verifies account + remote before linking',async t=>{
  const dir=await temp(t),root=path.join(dir,'paper');
  await fs.mkdir(root);
  const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,stdio:'pipe'});
  git('init','-b','main');
  assert.deepEqual(await githubRemotes(root),[]);
  git('remote','add','origin','https://example:fake_secret@github.com/Writer/Paper.git');
  git('remote','add','alias','git@github.com:writer/Paper.git');
  git('remote','add','alt','ssh://git@github.com/Writer/Alt.git');
  git('remote','add','other','https://github.com/Other/Other.git');
  git('remote','add','bad','https://github.com.invalid/Writer/Wrong.git');
  git('remote','add','private','https://github.com/Writer/paperthink-profile.git');
  const targets=await githubRemotes(root);
  assert.deepEqual(targets.map(r=>r.repo),['Paper','Alt','Other']);
  assert.ok(targets[0].origin);
  assert.doesNotMatch(JSON.stringify(targets),/secret|https|example/);
  let writes=0,archived=false;
  const api=async(url,method='GET',body)=>{
    if(url==='/user')return {login:'writer'};
    if(method==='PUT'){
      assert.equal(url,'/repos/writer/paperthink-profile/contents/projects.json');
      assert.deepEqual(JSON.parse(Buffer.from(body.content,'base64')).projects,[{name:'论文别名',repo:'Paper'}]);
      writes++;return {};
    }
    if(url.endsWith('/contents/projects.json'))throw Object.assign(Error('missing'),{code:404});
    assert.ok(['/repos/writer/Paper','/repos/writer/paperthink-profile'].includes(url));
    return {private:true,owner:{login:'writer'},name:url.split('/').pop(),archived};
  };
  const app=createAccount({directory:dir,authorize:async()=>'mock',connect:async()=>api});
  const run=p=>app.run(p,root);
  assert.deepEqual((await run({op:'login'})).remotes,targets);
  assert.deepEqual((await run({op:'status'})).remotes,targets);
  const link={op:'bind',login:'writer',name:'论文别名',repo:'Paper',detected:true,confirm:true};
  await assert.rejects(run({...link,confirm:false}));
  await assert.rejects(run({...link,login:'other'}),/账号已变化/);
  await assert.rejects(run({...link,repo:'Other'}),/远程仓库已变化/);
  archived=true;
  await assert.rejects(run(link),/私有仓库/);
  archived=false;
  git('remote','remove','alias');
  git('remote','set-url','origin','https://github.com/Writer/Changed.git');
  await assert.rejects(run(link),/远程仓库已变化/);
  assert.equal(writes,0);
  git('remote','set-url','origin','git@github.com:Writer/Paper.git');
  assert.equal((await run(link)).binding,'Paper');
  assert.equal(writes,1);
  assert.equal((await run({op:'status'})).binding,'Paper');
});
test('GitHub profile sync across devices keeps usage local and protects newer or public files',async t=>{
  const dir=await temp(t);
  let repo,stored;
  const mock=async(url,method='GET',body)=>{
    const missing=()=>{throw Object.assign(Error('Missing'),{code:404});};
    if(url==='/user')return {login:'tester',name:'GADCA',email:'public@example.org',canReadEmail:false};
    if(url==='/user/repos'){
      assert.equal(body.name,'paperthink-profile');
      assert.equal(body.private,true);
      return repo={name:body.name,private:true,owner:{login:'tester'}};
    }
    if(url==='/repos/tester/paperthink-profile')return repo||missing();
    if(url.endsWith('/contents/projects.json'))return missing();
    assert.equal(url,'/repos/tester/paperthink-profile/contents/profile.json');
    if(method==='PUT'){
      assert.equal(body.sha,stored?.sha);
      stored={content:body.content,encoding:'base64',sha:(stored?'b':'a').repeat(40)};
      return {content:{sha:stored.sha}};
    }
    return stored||missing();
  };
  const device=id=>{
    const app=createAccount({directory:path.join(dir,id),authorize:async()=>'demo',connect:async()=>mock});
    return (op,params={})=>app.run({op,login:'tester',...params});
  };
  const a=device('a'),b=device('b');
  await a('login');await b('login');
  assert.deepEqual(await a('profile'),{profile:{name:'GADCA',avatar:''},version:'',email:'public@example.org'});
  assert.equal(repo,undefined);
  const avatar='data:image/jpeg;base64,'+Buffer.from([255,216,255,...Array(40).fill(0),255,217]).toString('base64');
  const edit={confirm:true,version:'',profile:{name:'示例',avatar,seconds:900}};
  await assert.rejects(a('saveProfile',{...edit,login:'other'}),/账号/);
  await assert.rejects(a('saveProfile',{...edit,profile:{name:'demo',avatar:'https://example.org'}}),/头像/);
  const saved=await a('saveProfile',edit);
  assert.deepEqual(JSON.parse(Buffer.from(stored.content,'base64').toString()),{format:'PaperThinkProfile/1',name:'示例',avatar});
  assert.deepEqual(await b('profile'),saved);
  await assert.rejects(b('saveProfile',edit),/刷新/);
  await b('saveProfile',{...edit,version:saved.version,profile:{name:'新昵称',avatar:''}});
  assert.equal((await a('profile')).profile.name,'新昵称');
  repo.private=false;
  await assert.rejects(a('profile'),/私有/);
  await assert.rejects(a('saveProfile',edit),/私有/);
});

test('display cache survives restart without network, keeps verified primary email local and clears on logout',async t=>{
  const directory=await temp(t);
  const app=createAccount({directory,authorize:async()=>'secret',connect:async()=>async url=>{
    if(url==='/user')return {login:'alice',name:'Alice'};
    if(url==='/user/emails')return [{primary:true,verified:false,email:'wrong@example.org'},
      {primary:true,verified:true,email:'alice@example.org'}];
    throw Object.assign(Error('missing'),{code:404});
  }});
  await app.run({op:'login'});
  const result=await app.run({op:'profile',login:'alice'});
  assert.equal(result.email,'alice@example.org');
  assert.deepEqual(result.profile,{name:'Alice',avatar:''});
  const offline=createAccount({directory,authorize:async()=>assert.fail('unexpected authentication')});
  assert.deepEqual(await offline.run({op:'cachedProfile'}),{login:'alice',name:'Alice',avatar:'',email:'alice@example.org'});
  await offline.run({op:'logout'});
  assert.deepEqual(await offline.run({op:'cachedProfile'}),{});
});

test('unavailable email scope uses only local display email isolated by account',async t=>{
  const directory=await temp(t);
  let name='alice',queries=0;
  const app=createAccount({directory,authorize:async()=>'mock',connect:async()=>async url=>{
    if(url==='/user')return {login:name,canReadEmail:false};
    if(url==='/user/emails')queries++;
    throw Object.assign(Error('missing'),{code:404});
  }});
  await app.run({op:'login'});
  await app.run({op:'profile',login:name});
  await assert.rejects(app.run({op:'localEmail',login:'bob',email:'wrong@example.org'}));
  await app.run({op:'localEmail',login:name,email:'display@example.org'});
  assert.equal((await app.run({op:'profile',login:name})).localEmail,'display@example.org');
  assert.equal((await createAccount({directory}).run({op:'cachedProfile'})).localEmail,'display@example.org');
  assert.equal(queries,0);
  name='bob';
  await app.run({op:'login'});
  assert.equal((await app.run({op:'profile',login:name})).localEmail,undefined);
  assert.equal((await app.run({op:'cachedProfile'})).localEmail,undefined);
});

test('browser sign-in remembers only identity, restores silently and disconnects',async t=>{
  const directory=await temp(t),calls=[];
  const authorize=(route,name)=>browserLogin(route,name,async(args,input,env)=>{
    calls.push([args,input,env.GCM_INTERACTIVE]);
    return args[0]==='get'?'username=alice\npassword=mock_token_123\n\n':'';
  });
  const connect=async token=>{
    assert.equal(token,'mock_token_123');
    return async url=>url==='/user'?{login:'alice'}:null;
  };
  const app=()=>createAccount({directory,authorize,connect});
  assert.equal((await app().run({op:'login',route:'direct'})).login,'alice');
  assert.ok(calls[0][0].includes('--browser'));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory,'github-identity.json'),'utf8')),{login:'alice'});
  assert.equal((await app().run({op:'status',route:'direct'})).login,'alice');
  assert.equal(calls.length,3);assert.equal(calls[2][2],'never');
  assert.match(calls[2][1],/username=alice/);
  await app().run({op:'logout'});
  assert.equal((await app().run({op:'status'})).login,'');
});
test('reading organizer can differ from the authorized writing model',async t=>{
  const dir=await temp(t),settings={apiBase:'example',model:'translate',chatModel:'writer'};
  let model;
  const run=createInsights({dir,load:async()=>settings,generate:async (s,batch)=>{
    assert.match(JSON.stringify(batch),/idea/);
    assert.doesNotMatch(JSON.stringify(batch),/private/);
    model=s.insightModel;return 'note';
  }});
  const info=await run({op:'status'});
  const configure=target=>run({op:'configure',confirm:true,days:1,use:true,enabled:true,target});
  await configure(info.target);
  const changed=await run({op:'model',site:info.site,model:'organizer'});
  assert.ok(changed.changed);
  await assert.rejects(run({op:'run'}));
  await configure(changed.target);
  await fs.writeFile(path.join(dir,'expressions.json'),JSON.stringify([{id:'1',note:'idea'},
    {id:'2',quote:'private excerpt',note:'private note',analysis:{reason:'private analysis'}}]));
  await run({op:'run'});
  assert.equal(model,'organizer');
  assert.deepEqual(await run({op:'guide',apiBase:'example',model:'writer'}),['note']);
  settings.chatModel='different';
  assert.deepEqual(await run({op:'guide',apiBase:'example',model:'different'}),[]);
});
test('Git selected commits, push, clean fast-forward and divergence protection in temporary repositories',async t=>{
  const dir=await temp(t),root=path.join(dir,'work'),bare=path.join(dir,'remote.git'),other=path.join(dir,'other');
  function git(cwd,...args){return execFileSync('git',args,{cwd,encoding:'utf8',windowsHide:true,stdio:'pipe'}).trim();}
  function init(cwd){git(cwd,'config','user.name','Tester');git(cwd,'config','user.email','tester@example.invalid');}
  git(dir,'init','--bare','-b','main',bare);git(dir,'init','-b','main',root);init(root);
  git(root,'remote','add','origin',bare);
  const workspace=createGitWorkspace({allowLocal:true});
  const status=()=>workspace(root,{op:'status'});
  const run=async(op,params={})=>workspace(root,{op,version:(await status()).version,confirm:true,...params});
  const put=(name,text)=>fs.writeFile(path.join(root,name),text);
  await put('main.tex','Hello');await put('other.txt','unpicked');
  const stale=await status();
  await put('main.tex','Hello world');
  await assert.rejects(run('commit',{version:stale.version,message:'test',files:['main.tex']}));
  await assert.rejects(run('commit',{message:'test',files:['../outside']}));
  await run('commit',{message:'V1.0 第一版',files:['main.tex']});
  assert.equal(git(root,'log','-1','--format=%s'),'V1.0 第一版');
  assert.equal(git(root,'ls-tree','--name-only','HEAD'),'main.tex');
  assert.equal((await createGitWorkspace()(root,{op:'status'})).target,'');
  await run('push');
  const pushed=await status();
  assert.equal(pushed.remoteHead,pushed.head);
  git(dir,'clone',bare,other);init(other);
  await put('main.tex','updated');git(root,'add','other.txt');
  await run('commit',{message:'V1.1 更新正文\n\n补充说明',files:['main.tex']});
  assert.equal(git(root,'diff','--cached','--name-only'),'other.txt');
  await assert.rejects(run('pull'));
  await run('commit',{message:'V1.2 补充材料',files:['other.txt']});
  await run('push');
  git(other,'pull','--ff-only');
  const remoteEdit=async()=>{
    await fs.appendFile(path.join(other,'main.tex'),' remote');
    git(other,'commit','-am','remote update');git(other,'push');
  };
  await remoteEdit();await run('pull');
  assert.equal(await fs.readFile(path.join(root,'main.tex'),'utf8'),'updated remote');
  await remoteEdit();await put('main.tex','local');
  await run('commit',{message:'local',files:['main.tex']});
  await assert.rejects(run('push'));await assert.rejects(run('pull'));
  assert.equal(await fs.readFile(path.join(root,'main.tex'),'utf8'),'local');
});
test('Git nested manuscript keeps sibling changes and partial staging out of commits',async t=>{
  const dir=await temp(t),root=path.join(dir,'论文');
  const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8',windowsHide:true,stdio:'pipe'}).trim();
  git('init','-b','main');git('config','user.name','Tester');git('config','user.email','tester@example.invalid');
  git('config','commit.gpgsign','false');
  await fs.mkdir(root);
  const put=(name,text)=>fs.writeFile(path.join(root,name),text);
  await put('main.tex','before');await put('../other.tex','sibling');git('add','-A');git('commit','-m','before');
  await put('main.tex','staged');git('add','论文/main.tex');
  await put('main.tex','changed');await put('../other.tex','outside');await put('[图 1].tex','figure');
  const ws=createGitWorkspace(),before=await ws(root,{op:'status'});
  assert.ok(before.nested);assert.equal(before.files.length,2);
  assert.ok(before.files.find(f=>f.name==='main.tex').blocked);
  const req={op:'commit',message:'V2 图 1',confirm:true,version:before.version};
  await assert.rejects(ws(root,{...req,files:['main.tex']}));
  await ws(root,{...req,files:['[图 1].tex']});
  assert.equal(git('show','HEAD:论文/[图 1].tex'),'figure');
  assert.equal(git('show',':论文/main.tex'),'staged');
  assert.equal(git('show','HEAD:论文/main.tex'),'before');
  assert.equal(git('show','HEAD:other.tex'),'sibling');
  const head=git('rev-parse','HEAD');
  const log=await ws(root,{op:'history',head});
  assert.deepEqual(log.entries.map(e=>e.subject),['V2 图 1','before']);
  assert.deepEqual((await ws(root,{op:'commitDetails',head,offset:1,commit:log.entries[1].sha})).files,
    [{code:'A',name:'main.tex'}]);
  assert.deepEqual((await ws(root,{op:'commitDetails',head,commit:head})).files,
    [{code:'A',name:'[图 1].tex'}]);
});
test('Git history paginates without overlap and rejects stale or mismatched rows',async t=>{
  const root=await temp(t);
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,stdio:'pipe'}).trim();
  git('init','-b','main');git('config','user.name','Tester');git('config','user.email','tester@example.invalid');
  git('config','commit.gpgsign','false');
  for(let n=1;n<=31;n++){
    await fs.writeFile(path.join(root,'main.tex'),String(n));
    if(n===1)git('add','main.tex');
    git('commit','-am','第 '+n+' 版','-m','修改摘要');
  }
  const ws=createGitWorkspace(),head=git('rev-parse','HEAD');
  const first=await ws(root,{op:'history',head});
  assert.equal(first.entries.length,30);assert.equal(first.more,true);
  assert.equal(first.entries[0].author,'Tester');
  assert.match(first.entries[0].date,/^\d{4}-\d\d-\d\dT/);
  const tail=await ws(root,{op:'history',head,offset:30});
  assert.equal(tail.more,false);
  assert.deepEqual([...first.entries,...tail.entries].map(e=>e.subject),Array.from({length:31},(_,i)=>'第 '+(31-i)+' 版'));
  assert.deepEqual(await ws(root,{op:'commitDetails',head,commit:head}),
    {message:'第 31 版\n\n修改摘要',files:[{name:'main.tex',code:'M'}]});
  await assert.rejects(ws(root,{op:'history',head,offset:-1}));
  await assert.rejects(ws(root,{op:'commitDetails',head,offset:1,commit:head}));
  await assert.rejects(ws(root,{op:'history',head:tail.entries[0].sha}));
});

test('account overview discovers two recent projects, binds only the confirmed folder and keeps other roots isolated',async t=>{
  // The desktop passes canonical writing roots. Windows TEMP may have different casing.
  const dir=await fs.realpath(await temp(t)),recentRoots=[];
  for(const repo of ['Third','Fourth']){
    const cwd=path.join(dir,repo,'manuscript');
    await fs.mkdir(cwd,{recursive:true});
    await fs.writeFile(path.join(cwd,'main.tex'),'test');
    const git=(...args)=>execFileSync('git',args,{cwd,windowsHide:true,stdio:'pipe'});
    git('init','-b','main');
    git('remote','add','origin','git@github.com:Writer/'+repo+'.git');
    recentRoots.push(cwd);
  }
  let index,writes=0,offline=false;
  const api=async(url,method='GET',body)=>{
    if(url==='/user')return {login:'writer'};
    if(offline)throw Error('offline');
    if(url.endsWith('/contents/projects.json')){
      if(method==='PUT'){index=body;writes++;}
      if(!index)throw Object.assign(Error('missing'),{code:404});
      return index;
    }
    assert.equal(method,'GET');
    return {private:true,owner:{login:'writer'},name:url.split('/').pop()};
  };
  const app=createAccount({directory:dir,authorize:async()=>'mock',connect:async()=>api});
  const run=(op,extra={})=>app.run({op,overview:true,recentRoots:[...recentRoots,recentRoots[0],path.join(dir,'missing')],...extra},recentRoots[0]);
  const before=await run('login');
  assert.deepEqual(before.local.map(l=>l.remotes[0].repo),['Third','Fourth']);
  assert.equal(writes,0);
  const params={login:'writer',localRoot:recentRoots[1],repo:'Fourth',name:'第四篇',confirm:true,detected:true};
  await assert.rejects(run('bind',{...params,localRoot:dir}),/工程已变化/);
  await assert.rejects(run('bind',{...params,repo:'Third'}),/远程仓库已变化/);
  await assert.rejects(run('preview',params),/工程已变化/);
  const mixed=await run('bind',params);
  assert.equal(writes,1);
  assert.deepEqual(mixed.local.map(l=>l.binding),[undefined,'Fourth']);
  assert.equal(mixed.binding,undefined);
  assert.deepEqual(JSON.parse(Buffer.from(index.content,'base64')).projects,[{repo:'Fourth',name:'第四篇'}]);
  const after=await run('bind',{...params,repo:'Third',name:'第三篇',localRoot:recentRoots[0]});
  assert.equal(after.binding,'Third');
  assert.deepEqual(after.local.map(l=>l.binding),['Third','Fourth']);
  assert.equal(writes,2);
  offline=true;
  assert.equal((await run('status')).catalogError,'offline');
  await run('logout');
  assert.equal((await run('status')).login,'');
});

test('email refresh distinguishes absent permission, public address, verified primary and temporary errors',async t=>{
  const directory=await temp(t);
  let grant=false, email=null, failure=0;
  const app=createAccount({directory,authorize:async()=>'mock',connect:async()=>async url=>{
    if(url==='/user')return {login:'alice',canReadEmail:grant,email};
    if(url==='/user/emails'&&!failure)return [{primary:true,verified:true,email:'primary@example.org'}];
    throw Object.assign(Error('missing'),{code:url==='/user/emails'&&failure||404});
  }});
  const refresh=()=>app.run({op:'profile',login:'alice',refreshEmail:true});
  await app.run({op:'login'});
  assert.equal((await refresh()).emailStatus,'permission');
  email='public@example.org';
  assert.equal((await refresh()).email,email);
  grant=true;
  assert.equal((await refresh()).email,'primary@example.org');
  failure=503;
  const retry=await refresh();
  assert.equal(retry.emailStatus,'retry');
  assert.equal(retry.email,'primary@example.org');
  grant=false;email=null;failure=0;
  assert.equal((await refresh()).email,undefined);
  assert.equal((await app.run({op:'cachedProfile'})).email,'');
});

import {deviceSession} from '../lib/host/github-device.js';
test('device login, throttling, account migration, protected restart, rotation and signout',async t=>{
  const directory=await temp(t);
  let now=0, count=0;
  const request=async(endpoint,fields)=>{
    assert.equal(fields.client_id,'demo');
    assert.ok(!fields.client_secret);
    if(endpoint==='device/code')return {device_code:'internal',user_code:'ABCD-EFGH',expires_in:900,interval:5};
    if(fields.grant_type==='refresh_token'){
      assert.equal(fields.refresh_token,'refresh-original');
      return {access_token:'rotated',refresh_token:'replacement',expires_in:3600};
    }
    count++;
    if(count===1)return {error:'slow_down'};
    return {access_token:'original',refresh_token:'refresh-original',expires_in:3600};
  };
  const options={id:'demo',request,clock:()=>now};
  if(process.platform!=='win32')options.crypt=async(v,decode)=>Buffer.from(v,decode?'base64':'utf8').toString(decode?'utf8':'base64');
  let used;
  const create=()=>createAccount({directory,device:deviceSession(directory,options),authorize:async()=>'legacy',
    connect:async credential=>async url=>{
      used=credential;
      if(url==='/user')return {login:'tester'};
      throw Object.assign(Error('missing'),{code:404});
    }});
  let app=create();
  const login=deviceKey=>app.run({op:'login',deviceKey,overview:true});
  const {device}=await login();
  assert.equal(device.code,'ABCD-EFGH');
  assert.ok(!JSON.stringify(device).includes('internal'));
  assert.equal((await login(device.key)).wait,5000);
  now+=5000;
  assert.equal((await login(device.key)).wait,10000);
  now+=10000;
  assert.equal((await login(device.key)).login,'tester');
  assert.equal(used,'original');
  const file=path.join(directory,'github-device.json');
  assert.ok(!(await fs.readFile(file,'utf8')).includes('original'));
  app=create();now+=3600000;
  assert.equal((await app.run({op:'status'})).login,'tester');
  assert.equal(used,'rotated');
  const next=await login();
  await app.run({op:'cancelDevice',deviceKey:next.device.key});
  await assert.rejects(login(next.device.key));
  assert.equal((await app.run({op:'status'})).login,'tester');
  await app.run({op:'logout'});
  await assert.rejects(fs.stat(file),{code:'ENOENT'});
});
