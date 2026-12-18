// PDF.js extracts text in the client. Only the host resolves paths.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Keep page offsets in the indexed text. Bound the preview even on pages without punctuation.
function excerpt(line,start,end) {
  const left=line.slice(Math.max(0,start-180),start);
  const boundary=/(?:[。！？]|[.!?]\s+)(?=[A-Z\u3400-\u9fff])/gu;
  let cut=0;
  for (const match of (left+line[start]).matchAll(boundary)) cut=match.index+match[0].length;
  const right=line.slice(end,end+180);
  const stop=right.search(/[。！？]|[.!?](?=\s|$)/u);
  const before=left.slice(cut),after=stop<0?right:right.slice(0,stop+1);
  const prefix=(start>left.length && !cut?'…':'')+before;
  return {offset:prefix.length,excerpt:prefix+line.slice(start,end)+after+
    (stop<0 && end+right.length<line.length?'…':'')};
}

export function searchPages(pages, query, variants=false) {
  const term=String(query||'').normalize('NFKC').replace(/[‐‑]/g,'-').trim().replace(/\s+/g,' ');
  if (!term || term.length>160) throw Error('请输入 1–160 个字符。');
  let literal=term.replace(/[.*+?^$()|{}\[\]\\]/g,'\\$&');
  if (variants) literal=literal.replace(/(?<=[a-z])[ -](?=[a-z])/gi,'[ -]');
  const re=new RegExp((/^[a-z0-9]/i.test(term)?'(?<![a-z0-9_])':'')+literal+
    (/[a-z0-9]$/i.test(term)?'(?![a-z0-9_])':''),'giu');
  let count=0;
  const hits=[];
  pages.forEach((line,i)=>{
    for (const match of line.matchAll(re)) {
      count++;
      if (hits.length>=12) continue;
      const start=match.index,end=start+match[0].length;
      hits.push({page:i+1,start,end,...excerpt(line,start,end),before:line.slice(Math.max(0,start-55),start),
        match:match[0],after:line.slice(end,end+66)});
    }
  });
  return {count,hits,readable:pages.some(page=>/\p{L}/u.test(page))};
}

export function createTextIndex(directory,{digest,issue,atomic,plainDir}) {
  const folder=path.join(directory,'text-v1');
  const sessions=new Map(), hashes=new Map();
  function scope(items,root,purpose) {
    const id=randomUUID();
    if (sessions.size>=8) sessions.delete(sessions.keys().next().value);
    sessions.set(id,{items,root,purpose,at:Date.now()});
    return {session:id,papers:items.map(({files,itemId,...paper})=>({...paper,attachments:files.length}))};
  }
  async function query(p,s=sessions.get(p.session)) {
    if (!s || Date.now()-s.at>1800000) throw Error('检索范围已过期，请重新查询。');
    s.at=Date.now();
    const item=s.items[p.paper], file=item?.files?.[p.attachment];
    if (!file?.path || !Number.isInteger(p.paper) || !Number.isInteger(p.attachment)) throw Error('附件不可用。');
    const stat=await fs.lstat(file.path);
    if (!stat.isFile()) throw Error('附件已移动。');
    const stamp=[stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join('/');
    let hash=hashes.get(file.path);
    if (hash?.stamp!==stamp || p.action==='textOpen' || p.action==='textEvidence' || p.action==='usageOpen') {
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
      if (!valid(pages) && (p.action==='textEvidence'||p.action==='usageOpen')) throw Error('索引已失效，请重新检索。');
      if (!valid(pages)) return {key,extract:(await open()).url};
    }
    const result=searchPages(pages,p.query,p.variants===true);
    if (p.action==='usageOpen') {
      const mark=result.hits.find(h=>h.page===p.page && h.start===p.start && h.end===p.end);
      if (!mark) throw Error('索引已变化，请重新检索。');
      return {...await open(),mark};
    }
    if (p.action==='textEvidence') {
      const hit=result.hits.find(h=>h.page===p.page && h.start===p.start && h.excerpt===p.excerpt);
      if (!hit || p.key!==key) throw Error('原文片段已变化，请重新检索。');
      const sample={title:item.title.slice(0,240),venue:item.venue.slice(0,140),excerpt:hit.excerpt};
      if(s.purpose) sample.locator={itemId:item.itemId,key,page:hit.page,start:hit.start,end:hit.end};
      return sample;
    }
    return {key,...result};
  }
  async function evidence({session,refs,term,variants,purpose},root) {
    const sessionScope=sessions.get(session);
    if (!sessionScope) throw Error('检索范围已过期，请重新检索。');
    if ((sessionScope.purpose||purpose) && (sessionScope.root!==root || sessionScope.purpose!==purpose))
      throw Error('文献依据与当前工程或任务不匹配，请重新选择。');
    if (!Array.isArray(refs) || !refs.length || refs.length>5 ||
        new Set(refs.map(r=>r.paper)).size!==refs.length) throw Error('请从不同文献中各选一处，最多 5 篇。');
    const samples=[];
    for (const {paper,attachment,key,page,start,excerpt} of refs) {
      samples.push(await query({action:'textEvidence',session,query:term,variants,paper,attachment,key,page,start,excerpt}));
    }
    return samples;
  }
  async function clear() {
    sessions.clear();
    hashes.clear();
    if (!await plainDir(folder)) return;
    for (const name of await fs.readdir(folder)) {
      if (/^[0-9a-f]{64}\.json$/.test(name)) await fs.unlink(path.join(folder,name));
    }
  }
  return {scope,query,evidence,clear,invalidate:()=>sessions.clear()};
}
