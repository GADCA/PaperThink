import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {githubProxy} from './update-network.js';

const locked=new Set();
const changed=()=>Error('分支或文件已变化，请刷新后重新确认。');
const optional=async promise=>promise.catch(()=>'');

function command(root,args,{input='',env={},network=false}={}){
  return new Promise((resolve,reject)=>{
    const child=execFile('git',['--literal-pathspecs',...args],{
      cwd:root,windowsHide:true,timeout:network?120000:20000,maxBuffer:8388608,
      env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',...env}
    },(err,out,stderr)=>{
      if(!err)return resolve(out);
      const why=/identity unknown|email address/i.test(stderr)?'请先配置 Git 用户名和邮箱。':
        /Authentication failed|credentials|could not read Username/i.test(stderr)?'请在账户与同步中重新登录 GitHub。':
        /non-fast-forward|fetch first|fast-forward|divergent/i.test(stderr)?'远端有新提交，请先拉取。若分支已分叉，请在外部合并。':
        network?'同步失败，请检查网络、仓库权限和分支状态。':'Git 操作失败，请检查仓库、文件锁及提交钩子。';
      reject(Error(why));
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(input);
  });
}

// Read local configuration only. Never pass the raw URL (which can contain credentials) to the UI.
export async function githubRemotes(root){
  const output=await optional(command(root,['remote','-v']));
  const repos=new Map();
  for(const line of output.split(/\r?\n/)){
    const match=/^(\S+)\s+(?:https:\/\/(?:[^/?#\s@]+@)?github\.com(?::443)?\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)([a-z0-9-]{1,39})\/([\w.-]+)\/?\s+\((?:fetch|push)\)$/i.exec(line);
    if(!match)continue;
    const [,remote,owner,raw]=match;
    const repo=raw.replace(/\.git$/i,'');
    if(!/^[\w-][\w.-]{0,98}$/.test(repo)||repo.endsWith('.')||repo.toLowerCase()==='paperthink-profile')continue;
    const key=(owner+'/'+repo).toLowerCase();
    if(remote==='origin'||!repos.has(key))repos.set(key,{owner,repo,origin:remote==='origin'});
  }
  return [...repos.values()].sort((a,b)=>Number(b.origin)-Number(a.origin));
}

async function inspect(root,allowLocal){
  const git=(...args)=>command(root,args);
  const [prefix,ref,head,status,gitdir]=await Promise.all([
    git('rev-parse','--show-prefix'),optional(git('symbolic-ref','-q','HEAD')),
    optional(git('rev-parse','--verify','HEAD')),
    git('status','--porcelain=v1','--no-renames','-z','-uall','--','.'),
    git('rev-parse','--absolute-git-dir')
  ]);
  const branch=ref.trim().replace(/^refs\/heads\//,'');
  const base=prefix.trimEnd(),files=[],stamps=[];
  for(const record of status.split('\0').filter(Boolean)){
    const rel=record.slice(3);
    if(!rel.startsWith(base))throw changed();
    const name=rel.slice(base.length),code=record.slice(0,2);
    const stat=await fs.lstat(path.join(root,name)).catch(e=>{if(e.code!=='ENOENT')throw e;});
    const blocked=!!stat?.isDirectory()||(!code.includes(' ')&&code!=='??')||code==='D ';
    files.push({name,code,blocked});
    stamps.push([stat?.size,stat?.mtimeMs,stat?.ctimeMs]);
  }
  const [remoteName,mergeRef,busy]=await Promise.all([
    optional(git('config','--get','branch.'+branch+'.remote')),
    optional(git('config','--get','branch.'+branch+'.merge')),
    Promise.all(['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply','index.lock'].map(f=>
      fs.access(path.join(gitdir.trim(),f)).then(()=>true,()=>false)))
  ]);
  const remote=remoteName.trim()||'origin',dest=mergeRef.trim()||ref.trim();
  let target='',https=false,counts=null;
  if(/^[\w][\w.-]*$/.test(remote)&&branch&&dest.startsWith('refs/heads/')){
    const [fetch,push]=await Promise.all(['','--push'].map(flag=>
      optional(git('remote','get-url','--all',...[flag].filter(Boolean),remote))));
    const url=fetch.trim();
    const match=url.match(/^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+)$/i);
    if(url&&url===push.trim()&&(match||allowLocal&&path.isAbsolute(url))){
      target=(match?'github.com/'+match[2].replace(/\.git$/i,''):url);
      https=!!match?.[1].startsWith('https:');
      const upstream='refs/remotes/'+remote+'/'+dest.slice(11);
      const c=await optional(git('rev-list','--left-right','--count','HEAD...'+upstream));
      if(c)counts=c.trim().split(/\s+/).map(Number);
    }
  }
  const state={branch,files,head:head.trim(),remote,dest,target,https,counts,
    blocked:!branch||busy.some(Boolean),nested:!!base};
  state.version=createHash('sha256').update(JSON.stringify([state,stamps])).digest('hex');
  return state;
}

export function createGitWorkspace({allowLocal=false,username=()=>''}={}){
  return async function workspace(root,p){
    if(locked.has(root))throw Error('正在处理 Git 操作。');
    locked.add(root);
    try{
      const state=await inspect(root,allowLocal);
      if(p.op==='status')return state;
      if(!['commit','push','pull'].includes(p.op)||p.confirm!==true||state.blocked||p.version!==state.version)throw changed();
      if(p.op==='commit'){
        const message=typeof p.message==='string'?p.message.trim():'';
        if(!message||message.length>4000||message.includes('\0'))throw Error('请填写版本说明。');
        const names=new Set(Array.isArray(p.files)?p.files:[]);
        const files=state.files.filter(f=>names.has(f.name)&&!f.blocked);
        if(!files.length||files.length!==names.size)throw changed();
        const write=(args,rows)=>command(root,[...args,'--pathspec-from-file=-','--pathspec-file-nul'],
          {input:rows.map(f=>f.name+'\0').join('')});
        const fresh=files.filter(f=>f.code==='??');
        if(fresh.length)await write(['add','--intent-to-add'],fresh);
        try{
          await write(['commit','--only','-m',message],files);
        }catch(e){
          if(fresh.length)await write(['reset','-q'],fresh);
          throw e;
        }
      }else{
        if(!state.target||!state.head)throw Error('请检查当前分支的 GitHub 远端。');
        if(p.op==='pull'&&(await command(root,['status','--porcelain','-uall'])).trim())
          throw Error('请先处理仓库中的本地更改，再拉取。');
        const args=['-c','push.followTags=false','-c','push.recurseSubmodules=no'];
        if(state.https){
          const proxy=await githubProxy(p.route);
          args.push('-c','http.proxy='+proxy);
          const user=await username();
          if(user)args.push('-c','credential.https://github.com.username='+user,
            '-c','credential.helper=','-c','credential.helper=manager');
        }
        // Only the named branch. No force, automatic stash, rebase or conflict resolution.
        if(p.op==='push')await command(root,[...args,'push',state.remote,state.head+':'+state.dest],{network:true});
        else{
          await command(root,[...args,'fetch','--no-recurse-submodules',state.remote,state.dest],{network:true});
          const next=(await command(root,['rev-parse','--verify','FETCH_HEAD'])).trim();
          const current=await inspect(root,allowLocal);
          if(current.head!==state.head||current.branch!==state.branch||current.blocked||
             (await command(root,['status','--porcelain','-uall'])).trim())throw changed();
          await command(root,['merge','--ff-only','--no-autostash',next]);
        }
      }
      return await inspect(root,allowLocal);
    }finally{locked.delete(root);}
  };
}
