import {deviceSession,clientId} from './github-device.js';
import {browserLogin} from './github-login.js';
import {isDemoProject} from './demo.js';
import {hasWritingSource} from './project.js';
import {githubRemotes} from './git-workspace.js';
import https from 'node:https';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {githubAgent} from './update-network.js';
import {pickDirectory} from './picker.js';
import {paperThinkHome,writeJsonAtomic} from './settings.js';

const INDEX='paperthink-profile',BRANCH='paperthink-backup',LIMIT=50*1024*1024;
const invalid=()=>Error('工程或仓库信息不完整，请重新核对。');
const validName=s=>typeof s==='string'&&/^[\w-][\w.-]{0,98}$/.test(s)&&!s.endsWith('.')&&!s.endsWith('.git');
const sha=s=>{if(!/^[a-f0-9]{40}$/.test(s))throw invalid();return s;};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const safePart=v=>!!v&&!/[. ]$|[\\:<>?"*|\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(v)&&!v.startsWith('.');
const skipDir=v=>/^(refs?|references?|literature|conference|papers|参考文献|参考资料|参考文件|node_modules|build|dist|out|backup|archive)$/i.test(v);
function allowed(rel){
  if(['.paperthink/outline.md','.paperthink/annotations.json'].includes(rel))return true;
  const parts=rel.split('/');
  return parts.length<=24&&parts.every(safePart)&&!parts.some(skipDir)&&
    !/(credential|secret|password|token|config|settings)/i.test(rel)&&
    (/\.(tex|bib|sty|bst|cls|bbl|png|jpe?g|eps|svg|tikz|csv|md)$/i.test(rel)||
    /^(figures?|images?|figs|插图)\/.*\.pdf$/i.test(rel));
}
async function snapshot(root){
  const files=[];
  let total=0;
  async function visit(folder,rel=''){
    for(const e of await fs.readdir(folder,{withFileTypes:true})){
      const key=rel+e.name,full=path.join(folder,e.name);
      if(e.isDirectory()){
        if(key==='.paperthink'||!rel.startsWith('.')&&safePart(e.name)&&!skipDir(e.name)&&key.split('/').length<24)
          await visit(full,key+'/');
      }else if(e.isFile()&&allowed(key)){
        const st=await fs.lstat(full);
        if(!st.isFile()||st.nlink>1||await fs.realpath(full)!==full)throw invalid();
        total+=st.size;
        if(total>LIMIT||files.length>=1000)throw Error('单次备份最多 50 MiB、1000 个文件，请单独迁移大型资料。');
        const bytes=await fs.readFile(full);
        files.push({path:key,size:bytes.length,digest:hash(bytes),bytes});
      }
    }
  }
  await visit(await fs.realpath(root));
  if(!files.some(f=>/\.tex$/i.test(f.path)))throw Error('未找到可备份的 LaTeX 源文件。');
  return files.sort((a,b)=>a.path.localeCompare(b.path));
}

async function transport(token,route){
  const agent=await githubAgent(route);
  return (endpoint,method='GET',data)=>new Promise((resolve,reject)=>{
    const req=https.request({hostname:'api.github.com',path:endpoint,method,agent,signal:AbortSignal.timeout(60000),
      headers:{Authorization:'Bearer '+token,'User-Agent':'PaperThink','Accept':'application/vnd.github+json','Content-Type':'application/json'}},res=>{
      let n=0;const chunks=[];
      res.on('data',b=>{n+=b.length;if(n>74*1024*1024)res.destroy(invalid());else chunks.push(b);});
      res.on('error',()=>reject(invalid()));
      res.on('end',()=>{
        const code=res.statusCode;
        if(code<200||code>299){
          const msg=({401:'请重新登录 GitHub',403:'请检查 GitHub 权限或限额',404:'仓库或分支不可见',409:'远端已变化，请刷新',422:'仓库名称、分支或版本冲突'})[code]||'GitHub 请求失败';
          reject(Object.assign(Error(msg+' ('+code+')'),{code}));return;
        }
        try{
          const value=JSON.parse(Buffer.concat(chunks));
          const scopes=res.headers['x-oauth-scopes'];
          if(endpoint==='/user'&&typeof scopes==='string')
            value.canReadEmail=scopes.split(',').some(v=>['user','user:email'].includes(v.trim()));
          resolve(value);
        }catch{reject(invalid());}
      });
    });
    req.on('error',()=>reject(Error('无法连接 GitHub，请检查账户与同步中的代理设置。')));
    req.end(data?JSON.stringify(data):undefined);
  });
}
const optional=promise=>promise.catch(e=>{if(e.code!==404)throw e;return null;});
function profileData(value){
  const {name,avatar}=value||{};
  if(typeof name!=='string'||!name.trim()||name.length>48||/[\x00-\x1f]/.test(name)||
    typeof avatar!=='string'||avatar.length>180000||
    avatar&&!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(avatar))throw Error('请检查昵称或重新选择头像。');
  if(avatar){
    const bytes=Buffer.from(avatar.split(',')[1],'base64');
    if(bytes.length<32||bytes.at(-2)!==255||bytes.at(-1)!==217)throw Error('头像文件不完整。');
  }
  return {name:name.trim(),avatar};
}

export function createAccount({authorize=browserLogin,connect=transport,picker=pickDirectory,directory=paperThinkHome(),
  device=clientId&&authorize===browserLogin?deviceSession(directory):null}={}){
  let usingDevice=false;
  let token='',login='',displayName='',pending=null,busy=false;
  const bindings=new Map(),comparisons=new Map();
  const identity=path.join(directory,'github-identity.json');
  const profileFile=path.join(directory,'github-profile-cache.json');
  let email='',publicEmail='',canReadEmail,localEmail='';
  const address=v=>typeof v==='string'&&/^[^\s@]+@[^\s@]+$/.test(v)&&v.length<=254?v:'';
  async function cachedProfile(){
    const account=await remembered();
    if(!account)return {};
    try{
      const saved=JSON.parse(await fs.readFile(profileFile,'utf8'));
      if(saved.login===account)return {...profileData(saved),login:account,email:address(saved.email),...(address(saved.localEmail)?{localEmail:address(saved.localEmail)}:{})};
    }catch{/* Missing or invalid display cache. */}
    return {login:account,name:account,avatar:''};
  }
  async function signIn(route,expected='',grant=null){
    const saved=expected&&device?await device.restore(expected,route):null;
    const credential=grant?.access||saved||await authorize(route,expected);
    const request=await connect(credential,route);
    const user=await request('/user');
    if(!/^[a-z0-9-]{1,39}$/i.test(user.login)||expected&&expected!==user.login)
      throw Error('GitHub 账号已变化，请重新登录。');
    if(grant){
      const previous=login||await remembered();
      if(previous&&previous!==user.login)throw Error('请使用当前账号授权，切换账号请先退出登录。');
      await grant.save(user.login);
      clear();
    }
    usingDevice=!!(saved||grant);
    if(!expected){
      await fs.mkdir(directory,{recursive:true});
      await writeJsonAtomic(identity,{login:user.login},{allowInPlace:false});
    }
    login=user.login;token=credential;
    publicEmail=address(user.email);
    canReadEmail=user.canReadEmail;
    const prior=await cachedProfile();
    localEmail=prior.login===login?prior.localEmail||'':'';
    email=canReadEmail===false?publicEmail:(prior.login===login&&prior.email)||publicEmail;
    displayName=typeof user.name==='string'&&user.name.trim()?user.name.trim().slice(0,48):login;
  }
  const bindingFile=path.join(directory,'github-projects.json');
  async function localMap(){
    try{return JSON.parse(await fs.readFile(bindingFile,'utf8'));}
    catch(e){if(e.code==='ENOENT')return {};throw e;}
  }
  async function remembered(){
    const saved=await fs.readFile(identity,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;});
    const name=saved?JSON.parse(saved).login:'';
    return /^[a-z0-9-]{1,39}$/i.test(name)?name:'';
  }
  const bindingKey=root=>hash(JSON.stringify([login,root]));
  async function remember(root,name){
    const record=await localMap();
    record[bindingKey(root)]=name;
    await fs.mkdir(directory,{recursive:true});
    await writeJsonAtomic(bindingFile,record,{allowInPlace:false});
    bindings.set(root,name);comparisons.delete(root);pending=null;
  }
  // A discovery record may only authorize a confirmed association, never a file operation.
  const candidates=new Map();
  async function overview(result,root,recent){
    const saved=await localMap();
    const roots=[root,...(Array.isArray(recent)?recent.slice(0,8):[])];
    const seen=new Set(),local=[];
    candidates.clear();
    for(const folder of roots){
      if(typeof folder!=='string'||!path.isAbsolute(folder)||/^[\\/]{2}/.test(folder))continue;
      const real=await fs.realpath(folder).catch(()=>null);
      if(!real||isDemoProject(real)||real===path.parse(real).root||seen.has(real)||/^[\\/]{2}/.test(real))continue;
      seen.add(real);
      if(real!==root&&!await hasWritingSource(real))continue;
      const remotes=real===root?result.remotes:await githubRemotes(real);
      const binding=saved[bindingKey(real)];
      const linked=result.projects.find(r=>r.repo===binding);
      if(linked)bindings.set(real,binding);else bindings.delete(real);
      local.push({root:folder,binding:linked?.repo,remotes});
      candidates.set(folder,real);
    }
    result.local=local;
    result.binding=bindings.get(root);
  }
  function clear(){usingDevice=false;email=publicEmail=localEmail='';canReadEmail=undefined;candidates.clear();token='';login='';displayName='';pending=null;bindings.clear();comparisons.clear();}
  async function run(p,root){
    if(p.op==='logout'){await device?.clear();clear();email='';await fs.rm(identity,{force:true});await fs.rm(profileFile,{force:true});return {};}
    if(!login&&p.op==='status'){
      const name=await remembered();
      if(name){
        try{await signIn(p.route,name);}
        catch(e){return {disconnected:name,reason:e.message};}
      }
    }
    if(p.op==='status'&&login&&p.overview)p={...p,op:'list'};
    if(p.op==='status'){
      if(login&&root&&!bindings.has(root)){
        const name=(await localMap())[bindingKey(root)];
        if(validName(name))bindings.set(root,name);
      }
      return {login,displayName,binding:bindings.get(root)};
    }
    if(p.op==='login'){
      if(device){
        if(!p.deviceKey)return {device:await device.start(p.route)};
        const grant=await device.poll(p.deviceKey);
        if(grant.wait)return {wait:grant.wait};
        await signIn(p.route,'',grant);
      }else{
        clear();
        await signIn(p.route);
      }
    }
    if(!login)throw Error('请先登录 GitHub。');
    if(p.op==='localEmail'){
      if(p.login!==login||typeof p.email!=='string'||(p.email&&!address(p.email)))throw Error('请检查账号和邮箱地址。');
      const previous=await cachedProfile();
      if(previous.login!==login)throw Error('账号已变化，请刷新。');
      await writeJsonAtomic(profileFile,{...previous,localEmail:p.email},{allowInPlace:false});
      localEmail=p.email;
      return {localEmail};
    }
    const api=await connect(token,p.route);
    const base=name=>'/repos/'+login+'/'+name;
    async function repo(name,create=false){
      if(!validName(name))throw invalid();
      let repo=await optional(api(base(name)));
      if(!repo&&create)repo=await api('/user/repos','POST',{name,private:true,auto_init:true});
      if(repo&&(!repo.private||repo.owner?.login!==login||repo.name!==name||repo.archived||repo.fork))
        throw Error('只允许当前账号名下、未归档且非派生的私有仓库。');
      return repo;
    }
    // Profile and project index have independent revisions in the same private repo.
    if(p.op==='profile'||p.op==='saveProfile'){
      const saving=p.op==='saveProfile';
      if(p.login!==login)throw Error('登录账号已变化，请重新打开账户设置。');
      if(saving&&(p.confirm!==true||typeof p.version!=='string'))throw invalid();
      const draft=saving?profileData(p.profile):null;
      const where=base(INDEX)+'/contents/profile.json';
      const index=await repo(INDEX,saving);
      const current=index?await optional(api(where)):null;
      const version=current?sha(current.sha):'';
      if(!saving){
        if(!current)return {profile:{name:displayName,avatar:''},version};
        if(current.encoding!=='base64'||typeof current.content!=='string'||current.content.length>260000)throw invalid();
        const content=JSON.parse(Buffer.from(current.content,'base64').toString('utf8'));
        if(content.format!=='PaperThinkProfile/1')throw invalid();
        return {profile:profileData(content),version};
      }
      if(!index||p.version!==version)throw Error('其他设备已更新资料，请刷新后再编辑。');
      const content=Buffer.from(JSON.stringify({format:'PaperThinkProfile/1',...draft})).toString('base64');
      const saved=await api(where,'PUT',{message:'Update PaperThink profile',content,...(version?{sha:version}:{})});
      return {profile:draft,version:sha(saved.content?.sha)};
    }
    if(p.login&&p.login!==login)throw Error('登录账号已变化，请重新打开账户设置。');
    if(p.op==='bind'&&(!root||p.confirm!==true||!validName(p.repo)||p.repo.toLowerCase()===INDEX||
       typeof p.name!=='string'||!p.name.trim()||p.name.length>120))throw invalid();
    if(p.op==='bind'){
      if(p.login!==login)throw Error('登录账号已变化，请重新打开账户设置。');
      if(p.detected&&(p.create||!(await githubRemotes(root)).some(r=>
        r.owner.toLowerCase()===login.toLowerCase()&&r.repo===p.repo)))
        throw Error('本地 Git 远程仓库已变化，请重新识别后确认。');
      // Reject an inaccessible or ineligible target before creating the private index.
      const existing=await repo(p.repo);
      if(p.create&&existing)throw Error('仓库已存在，请选择绑定已有仓库。');
      if(!existing&&!p.create)throw Error('找不到可访问的私有仓库。');
    }
    const index=await repo(INDEX,p.op==='bind');
    const location=base(INDEX)+'/contents/projects.json';
    const doc=index?await optional(api(location)):null;
    const catalog=doc?JSON.parse(Buffer.from(doc.content,'base64').toString('utf8')):{format:'PaperThink/1',projects:[]};
    if(catalog.format!=='PaperThink/1'||!Array.isArray(catalog.projects)||!catalog.projects.every(row=>validName(row.repo)&&row.repo.toLowerCase()!==INDEX&&typeof row.name==='string'))throw invalid();
    const projects=catalog.projects;
    function status(extra={}){return {login,displayName,projects,binding:bindings.get(root),...extra};}
    if(['login','list'].includes(p.op)){
      if(root){
        const name=(await localMap())[bindingKey(root)];
        if(projects.some(row=>row.repo===name))bindings.set(root,name);
        else bindings.delete(root);
      }
      return status();
    }
    const name=p.repo;
    if(!validName(name)||name.toLowerCase()===INDEX)throw invalid();
    const row=projects.find(v=>v.repo===name);
    if(p.op==='bind'){
      if(p.create&&!await repo(name,true))throw Error('创建私有仓库失败。');
      if(!row){
        projects.push({name:p.name.trim(),repo:name});
        await api(location,'PUT',{message:'Register PaperThink project',content:Buffer.from(JSON.stringify(catalog,null,2)).toString('base64'),sha:doc?.sha});
      }
      await remember(root,name);
      return status();
    }
    if(!row)throw invalid();
    const info=await repo(name);
    if(!info)throw invalid();
    const git=base(name)+'/git';
    const fromDefault=p.op==='restore'&&p.source==='default';
    const head=fromDefault?null:await optional(api(git+'/ref/heads/'+BRANCH));
    const prior=head?sha(head.object.sha):null;
    let commitTree,metadata;
    if(prior){
      const commit=await api(git+'/commits/'+prior);
      metadata=commit;
      commitTree=sha(commit.tree?.sha);
      if(!commit.message?.startsWith('PaperThink snapshot ')&&!/\n\nPaperThink snapshot [\dT:Z.-]+\s*$/.test(commit.message||''))throw Error('备份分支已被其他工具使用，请先核对。');
    }
    if(p.op==='preview'||p.op==='push'){
      if(!root||bindings.get(root)!==name)throw invalid();
      const files=await snapshot(root),list=files.map(({bytes,...r})=>r);
      const signature=hash(JSON.stringify([root,name,prior,list]));
      if(p.op==='preview'){
        pending={signature,id:randomUUID(),until:Date.now()+300000};
        return status({preview:{id:pending.id,files:list,prior}});
      }
      const ticket=pending;pending=null;
      if(!ticket||ticket.id!==p.id||!p.confirm||ticket.signature!==signature||ticket.until<Date.now())
        throw Error('本机或远端已变化，请重新预览文件。');
      const subject=String(p.message||'').trim().slice(0,4000);
      const tree=[];
      for(const f of files){
        const blob=await api(git+'/blobs','POST',{content:f.bytes.toString('base64'),encoding:'base64'});
        tree.push({path:f.path,mode:'100644',type:'blob',sha:sha(blob.sha)});
      }
      const obj=await api(git+'/trees','POST',{tree});
      const commit=await api(git+'/commits','POST',{message:(subject?subject+'\n\n':'')+'PaperThink snapshot '+new Date().toISOString(),tree:sha(obj.sha),parents:prior?[prior]:[]});
      const next=sha(commit.sha);
      if(prior)await api(git+'/refs/heads/'+BRANCH,'PATCH',{sha:next,force:false});
      else await api(git+'/refs','POST',{ref:'refs/heads/'+BRANCH,sha:next});
      if((await api(git+'/ref/heads/'+BRANCH)).object.sha!==next)throw Error('远端版本核对失败，请刷新。');
      return status({saved:next});
    }
    if(!['restore','compare'].includes(p.op)||p.confirm!==true)throw invalid();
    const revision=prior||sha((await api(base(name)+'/commits/'+encodeURIComponent(info.default_branch))).sha);
    if(!commitTree){metadata=await api(git+'/commits/'+revision);commitTree=sha(metadata.tree?.sha);}
    const tree=await api(git+'/trees/'+commitTree+'?recursive=1');
    if(tree.truncated||!Array.isArray(tree.tree))throw invalid();
    const files=tree.tree.filter(f=>f.type==='blob'&&f.mode==='100644'&&allowed(f.path)&&
      (p.op!=='compare'||/\.tex$/i.test(f.path)));
    if(!files.some(f=>/\.tex$/i.test(f.path))||files.length>1000||files.reduce((n,f)=>n+f.size,0)>LIMIT)throw invalid();
    let dest;
    if(p.op==='restore'){
      const picked=await picker({title:'选择恢复位置，将新建独立工程文件夹'});
      if(!picked.path)return status();
      dest=path.join(await fs.realpath(picked.path),name+'-'+randomUUID().slice(0,8));
    }else if(!root||bindings.get(root)!==name)throw invalid();
    const loaded=new Map();
    for(const f of files){
      const blob=await api(git+'/blobs/'+sha(f.sha));
      const bytes=Buffer.from(blob.content,'base64');
      if(blob.encoding!=='base64'||bytes.length!==f.size||blob.sha!==f.sha)throw invalid();
      loaded.set(f.path,bytes);
    }
    if(p.op==='compare'){
      comparisons.set(root,{revision,tree:new Map([...loaded].map(([k,b])=>[k,b.toString('utf8')]))});
      return status({compare:revision,date:metadata.author?.date?.slice(0,10),
        subject:metadata.message?.startsWith('PaperThink snapshot ')?'':metadata.message?.split('\n')[0]});
    }
    await fs.mkdir(dest);
    for(const [rel,bytes] of loaded){
      const out=path.join(dest,rel);
      await fs.mkdir(path.dirname(out),{recursive:true});
      await fs.writeFile(out,bytes,{flag:'wx'});
    }
    await remember(dest,name);
    return status({dest,source:prior?BRANCH:info.default_branch});
  }
  return {username:()=>login||remembered(),comparison:root=>comparisons.get(root),async run(p,root){
    if(p.op==='cancelDevice'){device?.cancel(p.deviceKey);return {};}
    if(p.op==='cachedProfile')return cachedProfile();
    if(busy)throw Error('正在处理 GitHub 请求。');
    busy=true;
    try{
      if(usingDevice&&login&&!['login','logout','localEmail'].includes(p.op)){
        token=await device.restore(login,p.route);
        if(!token)throw Error('请重新登录 GitHub。');
      }
      let target=root;
      if(p.localRoot!==undefined){
        const candidate=candidates.get(p.localRoot);
        if(p.op!=='bind'||!p.detected||!candidate||p.create||p.login!==login||
          await fs.realpath(p.localRoot).catch(()=>null)!==candidate||!await hasWritingSource(candidate))
          throw Error('本机工程已变化，请刷新论文列表。');
        target=candidate;
      }
      const priorToken=token;
      let result;
      try{result=await run(p,target);}
      catch(e){
        if((p.op==='login'&&device&&token===priorToken)||!login||!p.overview||!['status','login','list'].includes(p.op)||e.code===401)throw e;
        result={login,displayName,catalogError:e.message};
      }
      if(root&&result.login&&['login','status','list','bind','restore'].includes(p.op))
        result.remotes=await githubRemotes(root);
      if(p.overview&&result.login&&result.projects&&['login','status','list','bind','restore'].includes(p.op)){
        const recent=Array.isArray(p.recentRoots)?p.recentRoots:[];
        await overview(result,root,result.dest?[result.dest,...recent]:recent);
      }
      if(result.profile){
        if(p.op==='profile'){
          try{
            const api=await connect(token,p.route);
            // A manual refresh also picks up changes to the public profile and grants.
            if(p.refreshEmail===true){
              const user=await api('/user');
              if(user.login!==login)throw Object.assign(Error('GitHub 账号已变化，请重新登录。'),{code:401});
              publicEmail=address(user.email);
              canReadEmail=user.canReadEmail;
            }
            if(canReadEmail===false){
              email=publicEmail;
              result.emailStatus='permission';
            }else{
              const emails=await api('/user/emails');
              if(!Array.isArray(emails))throw invalid();
              email=address(emails.find(e=>e?.primary&&e.verified)?.email)||publicEmail;
              result.emailStatus='missing';
            }
          }catch(e){
            if(e.code===401)throw e;
            if(e.code===404){
              email=publicEmail;
              result.emailStatus='permission';
            }else result.emailStatus='retry';
          }
          if(email&&result.emailStatus!=='retry')delete result.emailStatus;
        }
        if(localEmail)result.localEmail=localEmail;
        await writeJsonAtomic(profileFile,{login,email,localEmail,...result.profile},{allowInPlace:false}).catch(()=>{});
      }
      if(device&&result.login&&!usingDevice)result.upgradeLogin=true;
      if(email&&(result.login||result.profile))result.email=email;
      return result;
    }catch(e){if((p.op==='login'&&!device)||e.code===401)clear();throw e;}finally{busy=false;}
  }};
}
