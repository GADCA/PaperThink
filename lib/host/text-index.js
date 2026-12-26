// PDF.js extracts text in the client. Only the host resolves paths.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { analysisAspect } from './term-evidence.js';

// Keep page offsets in the indexed text. Bound the preview even on pages without punctuation.
function excerpt(line,start,end,adjacent=false) {
  const radius=adjacent?320:180;
  const left=line.slice(Math.max(0,start-radius),start);
  const boundary=/(?:[。！？]|[.!?]\s+)(?=[A-Z\u3400-\u9fff])/gu;
  let cut=0,previous=0;
  for (const match of (left+line[start]).matchAll(boundary)) {
    previous=cut;
    cut=match.index+match[0].length;
  }
  if (adjacent) cut=previous;
  const right=line.slice(end,end+radius);
  let stop=-1,remaining=adjacent?2:1;
  for (const match of right.matchAll(/[。！？]|[.!?](?=\s|$)/gu)) {
    if (--remaining===0) {stop=match.index;break;}
  }
  const before=left.slice(cut),after=stop<0?right:right.slice(0,stop+1);
  const prefix=(start>left.length && !cut?'…':'')+before;
  return {offset:prefix.length,excerpt:prefix+line.slice(start,end)+after+
    (stop<0 && end+right.length<line.length?'…':'')};
}

function cleanQuery(query){
  const term=typeof query==='string'?query.normalize('NFKC').replace(/[‐‑]/g,'-').trim().replace(/\s+/g,' '):'';
  if (!term || term.length>160) throw Error('请输入 1–160 个字符。');
  return term;
}

// All terms must use the same pages, text boundaries and variant policy.
export function comparisonTerms(query,compare,variants=false){
  if(!Array.isArray(compare)||!compare.length||compare.length>2)throw Error('请添加一至两个对比表达。');
  const terms=[query,...compare].map(cleanQuery);
  const keys=terms.map(term=>variants?term.toLowerCase().replace(/(?<=[a-z])-(?=[a-z])/g,' '):term.toLowerCase());
  if(new Set(keys).size!==keys.length)throw Error('对比表达不能重复。');
  return terms;
}

export function searchPages(pages, query, variants=false) {
  const term=cleanQuery(query);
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
      hits.push({page:i+1,start,end,...excerpt(line,start,end),passage:excerpt(line,start,end,true),before:line.slice(Math.max(0,start-55),start),
        match:match[0],after:line.slice(end,end+66)});
    }
  });
  return {count,hits,readable:pages.some(page=>/\p{L}/u.test(page))};
}

// Suggestions are never counted as exact hits. Keep only strings witnessed on a page.
// Use a bounded English word window, allowing function words and reordering.
const joiners=new Set('the a an of for in on to with under by and'.split(' '));
const stem=word=>word.length<=3?word:word.replace(/ies$/,'y').replace(/(ation|ing|ed|s)$/,'').replace(/e$/,'');
function closeWord(a,b) {
  if (a===b) return true;
  if (Math.min(a.length,b.length)<5 || Math.abs(a.length-b.length)>1) return false;
  let i=0;
  while (a[i]===b[i]) i++;
  if (a.length!==b.length) return a.length>b.length?a.slice(i+1)===b.slice(i):a.slice(i)===b.slice(i+1);
  return a.slice(i+1)===b.slice(i+1) ||
    (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
}
export function similarPhrases(pages,query,variants=[]) {
  const term=query.toLowerCase().trim();
  const found=new Map();
  function offer(value,score) {
    const key=value.toLowerCase();
    if (key===term || key.length>160 || found.size>=32 && !found.has(key)) return;
    const prev=found.get(key);
    if (!prev || prev.score<score) found.set(key,{value,score});
  }
  for (const hint of (Array.isArray(variants)?variants:[]).slice(0,5)) {
    if (typeof hint==='string' && hint.length<=100 && /[a-z]/i.test(hint) && !/[\r\n]/.test(hint)) offer(hint.trim(),4);
  }
  const tokens=(term.match(/[a-z0-9]+/g)||[]).filter(w=>!joiners.has(w));
  const words=tokens.map(stem);
  if (words.length && words.length<=6 && /^[a-z0-9 -]+$/.test(term)) {
    const roots=new Set(words);
    const memo=new Map();
    for (const line of pages) {
      let window=[],end=0;
      for (const m of line.matchAll(/[a-z0-9]+/gi)) {
        if (m.index-end>3 || !/^[ \-‐‑–]+$/.test(line.slice(end,m.index))) window=[];
        end=m.index+m[0].length;
        const word=m[0].toLowerCase();
        if (joiners.has(word)) continue;
        if (!memo.has(word)) {
          if (memo.size>8000) memo.clear();
          const root=stem(word);
          memo.set(word,roots.has(root)?root:words.find((w,i)=>closeWord(w,root)||closeWord(tokens[i],word)));
        }
        const key=memo.get(word);
        if (!key) {window=[];continue;}
        window.push({key,start:m.index});
        if (window.length>words.length) window.shift();
        if (window.length===words.length && words.every(w=>window.filter(v=>v.key===w).length===words.filter(v=>v===w).length)) {
          const phrase=line.slice(window[0].start,end);
          if (phrase.length<=term.length+30) offer(phrase,words.every((w,i)=>window[i].key===w)?3:2);
        }
      }
      if (found.size>=32) break;
    }
  }
  const results=[];
  for (const {value,score} of found.values()) {
    const {count,hits}=searchPages(pages,value);
    if (count) results.push({term:hits[0].match,score,count,hit:hits[0]});
  }
  return results.sort((a,b)=>b.score-a.score||b.count-a.count).slice(0,8);
}

export function createTextIndex(directory,{digest,issue,atomic,plainDir}) {
  const folder=path.join(directory,'text-v1');
  const sessions=new Map(), hashes=new Map();
  function scope(items,root,purpose) {
    const id=randomUUID();
    if (sessions.size>=8) sessions.delete(sessions.keys().next().value);
    sessions.set(id,{items,root,purpose,at:Date.now()});
    return {session:id,papers:items.map(({files,itemId,source,authors,...paper})=>({...paper,attachments:files.length}))};
  }
  async function query(p,s=sessions.get(p.session),collecting=false) {
    if (!s || Date.now()-s.at>1800000) throw Error('检索范围已过期，请重新查询。');
    const terms=p.compare!==undefined&&['textSave','textQuery'].includes(p.action)
      ?comparisonTerms(p.query,p.compare,p.variants===true):null;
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
    if(terms)return {key,...result,comparisons:terms.slice(1).map(term=>searchPages(pages,term,p.variants===true))};
    if (p.action==='usageOpen') {
      const mark=result.hits.find(h=>h.page===p.page && h.start===p.start && h.end===p.end);
      if (!mark) throw Error('索引已变化，请重新检索。');
      return {...await open(),mark};
    }
    if (p.action==='textEvidence') {
      const hit=result.hits.find(h=>h.page===p.page && h.start===p.start);
      const quote=p.aspect==='paragraph'||p.aspect==='argument'?hit?.passage:hit;
      if (!quote || quote.excerpt!==p.excerpt || p.key!==key) throw Error('原文片段已变化，请重新检索。');
      const sample={title:item.title.slice(0,240),venue:item.venue.slice(0,140),excerpt:quote.excerpt};
      if (collecting) return {sample,item,file,mark:{page:hit.page,start:hit.start,end:hit.end}};
      if(!s.purpose && p.aspect==='term')Object.assign(sample,{match:hit.match,offset:hit.offset});
      if(s.purpose) sample.locator={itemId:item.itemId,key,page:hit.page,start:hit.start,end:hit.end};
      return sample;
    }
    if (p.suggest===true && result.readable && !result.count)
      result.similar=similarPhrases(pages,p.query,p.hints);
    return {key,...result};
  }
  async function evidence({session,refs,term,variants,purpose,aspect},root) {
    analysisAspect(aspect);
    const sessionScope=sessions.get(session);
    if (!sessionScope) throw Error('检索范围已过期，请重新检索。');
    if ((sessionScope.purpose||purpose) && (sessionScope.root!==root || sessionScope.purpose!==purpose))
      throw Error('文献依据与当前工程或任务不匹配，请重新选择。');
    if (!Array.isArray(refs) || !refs.length || refs.length>5 ||
        new Set(refs.map(r=>r.paper)).size!==refs.length) throw Error('请从不同文献中各选一处，最多 5 篇。');
    const samples=[];
    for (const {paper,attachment,key,page,start,excerpt} of refs) {
      samples.push(await query({action:'textEvidence',session,query:term,variants,paper,attachment,key,page,start,excerpt,aspect}));
    }
    return samples;
  }
  // Internal only. Source identity and paths never come from the renderer.
  async function collect({session,ref,term,variants,aspect}) {
    const scope=sessions.get(session);
    if (!scope || scope.purpose) throw Error('请重新检索范文并选择片段。');
    const {paper,attachment,key,page,start,excerpt}=ref;
    return query({action:'textEvidence',query:term,variants,aspect,paper,attachment,key,page,start,excerpt},scope,true);
  }
  async function clear() {
    sessions.clear();
    hashes.clear();
    if (!await plainDir(folder)) return;
    for (const name of await fs.readdir(folder)) {
      if (/^[0-9a-f]{64}\.json$/.test(name)) await fs.unlink(path.join(folder,name));
    }
  }
  return {scope,query,evidence,collect,clear,invalidate:()=>sessions.clear()};
}
