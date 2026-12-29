import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {paperThinkHome,writeJsonAtomic} from './settings.js';

const entry=fileURLToPath(new URL('./pa-mcp.js',import.meta.url));
const fileFor=(home,root)=>path.join(home,'pa-access',createHash('sha256').update(root).digest('hex')+'.json');
async function load(home,root){
  try{return JSON.parse(await fs.readFile(fileFor(home,root),'utf8'));}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
}
export async function checkAccess(home,root,id){
  const current=await load(home,root);
  if(!current||!id||current.id!==id||current.root!==root||await fs.realpath(root)!==root)
    throw Error('Access denied');
  return current;
}

export async function requestAccess(root) {
  const canonical=await fs.realpath(root);
  const record=await load(paperThinkHome(),canonical);
  if (!record?.requests || record.root!==canonical || !record.id || !record.revision)
    throw Error('请先在「外部 AI 协作」授权本工程提交检查请求。');
  return record;
}

// Only called by writingOutline for a live project. No settings, credentials or
// library records are written into the project or into an agent config.
export async function manageAccess(root,params){
  root=await fs.realpath(root);
  const home=paperThinkHome();
  let record=await load(home,root);
  if(params.action==='setMcp'){
    if(params.confirmed!==true||params.revision!==(record?.revision??null)||typeof params.enable!=='boolean')
      throw Error('授权已变化，请重新打开外部 AI 协作设置。');
    if(params.enable){
      record={root,id:record?.id||randomUUID(),revision:randomUUID(),
        rules:params.rules===true,preferences:params.preferences===true,requests:params.requests===true,
        saved:params.saved===true,library:params.library===true,feedback:params.feedback===true};
      await writeJsonAtomic(fileFor(home,root),record,{allowInPlace:false});
    }else if(record){
      // A modified or inaccessible client config must never block revocation.
      if(params.removeConfig===true)
        await manageAccess(root,{action:'codexMcp',install:false,confirmed:true,revision:record.revision}).catch(()=>{});
      await fs.unlink(fileFor(home,root));
      record=null;
    }
  }
  if(!record)return {enabled:false,revision:null};
  const {revision,saved,library,feedback}=record;
  const args=[entry,root,record.id,home];
  const command=process.execPath;
  const format=(exe,script)=>'[mcp_servers.paperthink]\ncommand = '+JSON.stringify(exe)+'\nargs = '+JSON.stringify([script,...args.slice(1)])+'\n';
  const codex=format(command,entry);
  const dir=path.join(root,'.codex'),file=path.join(dir,'config.toml');
  const marker='# PaperThink MCP · local project only\n';
  const managed=marker+codex;
  let previousId;
  // Only a different snapshot of this installation may be migrated. Rebuild
  // the entire previous text so paths, grant, home and all other bytes match.
  function previousConfig(text){
    const releases=path.dirname(path.dirname(path.dirname(command)));
    if (path.basename(releases)!=='desktop-releases') return;
    const id=text.split('\n')[2]?.match(/desktop-releases[\\/]+([a-f0-9]{32})[\\/]+runtime[\\/]+node\.exe"$/)?.[1];
    if (!id) return;
    const old=path.join(releases,id);
    const expected=marker+format(path.join(old,'runtime','node.exe'),path.join(old,'app','lib','host','pa-mcp.js'));
    if (text===expected) return id;
  }
  async function configStatus(){
    try{
      if(!(await fs.lstat(dir)).isDirectory())return 'custom';
      const stat=await fs.lstat(file);
      if(!stat.isFile()||stat.size>16384)return 'custom';
      const text=await fs.readFile(file,'utf8');
      if(text===managed)return 'managed';
      previousId=previousConfig(text);
      return previousId?'outdated':'custom';
    }catch(e){return e.code==='ENOENT'?'absent':'custom';}
  }
  let config=await configStatus();
  if(params.action==='codexMcp'){
    const upgrade=params.install===true && params.upgrade===true;
    if(params.confirmed!==true||params.revision!==revision||config!==(upgrade?'outdated':params.install?'absent':'managed'))
      throw Error('Codex 配置已变化，已保留原文件。');
    if(upgrade){
      const tmp=path.join(dir,'paperthink-'+randomUUID()+'.tmp');
      await fs.writeFile(tmp,managed,{flag:'wx',mode:0o600});
      try{
        if(await configStatus()!=='outdated'||params.previousId!==previousId)
          throw Error('Codex 配置已变化，已保留原文件。');
        await fs.rename(tmp,file);
      }finally{await fs.unlink(tmp).catch(()=>{});}
      config='managed';
    }else if(params.install){
      await fs.mkdir(dir,{recursive:true});
      if(await configStatus()!=='absent')throw Error('已有 Codex 配置，请手动合并。');
      await fs.writeFile(file,managed,{flag:'wx',mode:0o600});
      config='managed';
    }else{
      await fs.unlink(file);
      config='absent';
    }
  }
  return {enabled:true,revision,saved,library,feedback,config,codex,previousId:config==='outdated'?previousId:undefined,
    rules:!!record.rules,preferences:!!record.preferences,requests:!!record.requests,
    json:JSON.stringify({mcpServers:{paperthink:{command,args}}},null,2)};
}
