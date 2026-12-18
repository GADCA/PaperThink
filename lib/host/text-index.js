// PDF.js extracts text in the client. Only the host resolves paths.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function searchPages(pages, query) {
  const term=String(query||'').normalize('NFKC').replace(/[‐‑]/g,'-').trim().replace(/\s+/g,' ');
  if (!term || term.length>160) throw Error('请输入 1–160 个字符。');
  const literal=term.replace(/[.*+?^$()|{}\[\]\\]/g,'\\$&');
  const re=new RegExp((/^[a-z0-9]/i.test(term)?'(?<![a-z0-9_])':'')+literal+
    (/[a-z0-9]$/i.test(term)?'(?![a-z0-9_])':''),'giu');
  let count=0;
  const hits=[];
  pages.forEach((line,i)=>{
    for (const match of line.matchAll(re)) {
      count++;
      if (hits.length>=12) continue;
      const start=match.index,end=start+match[0].length;
      hits.push({page:i+1,start,end,before:line.slice(Math.max(0,start-55),start),
        match:match[0],after:line.slice(end,end+66)});
    }
  });
  return {count,hits,readable:pages.some(page=>/\p{L}/u.test(page))};
}

export function createTextIndex(directory,{digest,issue,atomic,plainDir}) {
  const folder=path.join(directory,'text-v1');
  const sessions=new Map(), hashes=new Map();
  function scope(items) {
    const id=randomUUID();
    if (sessions.size>=8) sessions.delete(sessions.keys().next().value);
    sessions.set(id,{items,at:Date.now()});
    return {session:id,papers:items.map(({files,...paper})=>({...paper,attachments:files.length}))};
  }
  async function query(p) {
    const s=sessions.get(p.session);
    if (!s || Date.now()-s.at>1800000) throw Error('检索范围已过期，请重新查询。');
    s.at=Date.now();
    const item=s.items[p.paper], file=item?.files?.[p.attachment];
    if (!file?.path || !Number.isInteger(p.paper) || !Number.isInteger(p.attachment)) throw Error('附件不可用。');
    const stat=await fs.lstat(file.path);
    if (!stat.isFile()) throw Error('附件已移动。');
    const stamp=[stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join('/');
    let hash=hashes.get(file.path);
    if (hash?.stamp!==stamp || p.action==='textOpen') {
      hash={stamp,key:await digest(file.path)};
      if (hashes.size>=4096) hashes.clear();
      hashes.set(file.path,hash);
    }
    const key=hash.key;
    const open=()=>issue({path:file.path,title:item.title,id:key});
    if (p.key && key!==p.key) throw Error('PDF 已变化，请重新检索。');
    if (p.action==='textOpen') return open();
    await plainDir(folder,true);
    const target=path.join(folder,key+'.json');
    const valid=pages=>Array.isArray(pages) && pages.length>0 && pages.length<=5000 &&
      pages.every(page=>typeof page==='string') && pages.reduce((n,t)=>n+t.length,0)<=8000000;
    let pages;
    if (p.action==='textSave') {
      if (p.key!==key || !valid(p.pages)) throw Error('索引内容无效或超出大小限制。');
      pages=p.pages;
      await atomic(target,pages);
    } else {
      try { pages=JSON.parse(await fs.readFile(target,'utf8')); }
      catch (e) { if (e.code!=='ENOENT' && !(e instanceof SyntaxError)) throw e; }
      if (!valid(pages)) return {key,extract:(await open()).url};
    }
    return {key,...searchPages(pages,p.query)};
  }
  async function clear() {
    sessions.clear();
    hashes.clear();
    if (!await plainDir(folder)) return;
    for (const name of await fs.readdir(folder)) {
      if (/^[0-9a-f]{64}\.json$/.test(name)) await fs.unlink(path.join(folder,name));
    }
  }
  return {scope,query,clear,invalidate:()=>sessions.clear()};
}
