import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { projectDataDirectory } from './data-directory.js';

const limit = 1024 * 1024;
const revision = bytes => createHash('sha256').update(bytes).digest('hex');
const queues = new Map();
async function snapshot(file) {
  const stat = await fs.lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (!stat) return {text:'', revision:null};
  if (!stat.isFile() || stat.size > limit) throw Error('大纲必须为 1 MB 以内的普通 Markdown 文件。');
  const bytes = await fs.readFile(file);
  const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  return {text:text.replace(/\r\n/g,'\n'), revision:revision(bytes), bytes};
}

async function access(root,params) {
  const dir = projectDataDirectory(root);
  const file = path.join(dir,'outline.md');
  const old = await snapshot(file);
  if (params.action==='load') return {text:old.text,revision:old.revision};
  if (params.action!=='save' || typeof params.text!=='string' || Buffer.byteLength(params.text)>limit)
    throw Error('请保存 1 MB 以内的 Markdown 文本。');
  const conflict = () => Error('大纲已在其他位置更改。请先复制当前草稿，再重新加载。');
  if (old.revision!==params.revision) throw conflict();
  await fs.mkdir(dir,{recursive:true});
  const bytes = Buffer.from(params.text);
  const tmp = file+'.'+randomUUID()+'.tmp';
  await fs.writeFile(tmp,bytes,{flag:'wx'});
  try {
    if (old.bytes) {
      const backup = tmp+'.bak';
      await fs.writeFile(backup,old.bytes,{flag:'wx'});
      try { await fs.rename(backup,file+'.bak'); }
      finally { await fs.unlink(backup).catch(()=>{}); }
      if ((await snapshot(file)).revision!==old.revision) throw conflict();
      await fs.rename(tmp,file);
    } else {
      await fs.copyFile(tmp,file,fs.constants.COPYFILE_EXCL).catch(e=>{if(e.code==='EEXIST') throw conflict();throw e;});
    }
    return {revision:revision(bytes)};
  } finally { await fs.unlink(tmp).catch(()=>{}); }
}

export function writingOutline(root,params) {
  const task=(queues.get(root)||Promise.resolve()).then(()=>access(root,params));
  const done=task.catch(()=>{}).finally(()=>{if(queues.get(root)===done)queues.delete(root);});
  queues.set(root,done);
  return task;
}
