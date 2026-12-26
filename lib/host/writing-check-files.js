// One in-memory baseline per open manuscript. Neither scans nor previews
// write project files. Only paragraph bodies in the main TeX include tree count.
import path from 'node:path';
import fs from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {parseDocument} from './latex/index.js';
import {locateWritingAnchor} from './annotations.js';
import {alignParagraphs} from './diff.js';
import {localPath,readSource} from './writing.js';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changed=()=>{throw Error('文件变更检查已过期，请刷新后重新检查。');};
const normalize=text=>text.replace(/\s+/g,' ').trim();

async function stamp(root,rel) {
  const s=await fs.stat(await localPath(root,rel));
  return [s.size,s.mtimeMs,s.ctimeMs].join(':');
}

async function capture(root,relPath) {
  if (typeof relPath!=='string'||!/\.tex$/i.test(relPath)||path.isAbsolute(relPath)) changed();
  const sources=new Map(), paragraphs=[];
  let bytes=0,failed=false;
  const readFile=async abs=>{
    const rel=path.relative(root,abs).split(path.sep).join('/');
    if (/\.cls$/i.test(rel)) return (await readSource(root,rel)).raw;
    try {
      if (!/\.tex$/i.test(rel)||/(^|\/)(\.paperthink|\.git|\.paperread)(\/|$)/i.test(rel)) changed();
      if (!sources.has(rel)) {
        const time=await stamp(root,rel);
        const {raw,hash}=await readSource(root,rel);
        bytes+=Buffer.byteLength(raw);
        if (bytes>12*1024*1024 || sources.size>=256 || time!==await stamp(root,rel)) changed();
        sources.set(rel,{time,hash,raw});
      }
      return sources.get(rel).raw;
    } catch(e) {failed=true;throw e;}
  };
  const result=await parseDocument({root,relPath,readFile,captureParagraph:row=>paragraphs.push(row)});
  if (failed||!result.complete||paragraphs.length>5000) throw Error('正文解析不完整或工程过大，未更新文件变更。');
  for (const item of sources.values()) delete item.raw;
  return {sources,paragraphs};
}

function compare(base,current,session) {
  const pairs=alignParagraphs(base.map(x=>normalize(x.text)),current.map(x=>normalize(x.text)));
  const prior=new Map(Array.from(pairs,([a,b])=>[b,base[a]]));
  const changes=new Map();
  const seen=new Map();
  for (const [index,row] of current.entries()) {
    const before=prior.get(index)?.text||'';
    if (normalize(before)===normalize(row.text)) continue;
    const fingerprint=hash([session,row.file,row.sectionPath,normalize(before),normalize(row.text)]);
    const occurrence=(seen.get(fingerprint)||0)+1;
    seen.set(fingerprint,occurrence);
    const id=fingerprint+'-'+occurrence;
    const proposalVersion=hash([id,row.blockId,row.line,before,row.text]);
    changes.set(id,{id,proposalVersion,blockId:row.blockId,file:row.file,line:row.line,
      quote:row.quote || row.text,sectionPath:row.sectionPath,
      aiResponse:{originalLatex:before,proposedLatex:row.text}});
  }
  const removed=base.filter((_,i)=>!pairs.has(i)).map(({file,line,quote,text})=>({
    file,line,summary:normalize(quote||text).slice(0,160),
  }));
  return {changes,deleted:removed.length,removed};
}

function view(state) {
  const rows=[];
  for (const item of state.changes.values()) {
    const {id,proposalVersion,file,line,sectionPath,quote,aiResponse}=item;
    rows.push({id,proposalVersion,file,line,sectionPath,summary:normalize(quote).slice(0,120),
      added:!aiResponse.originalLatex,delivered:state.delivered.has(id)});
  }
  return {fileSession:state.nonce,files:state.current.sources.size,rows,deleted:state.deleted,removed:state.removed||[]};
}

export async function fileControl(root,p,session) {
  const state=session.files;
  if (p.op==='fileStart') {
    const base=await capture(root,p.relPath);
    if (session.controller.signal.aborted || session.files!==state) changed();
    session.files={nonce:randomUUID(),relPath:p.relPath,base,current:base,changes:new Map(),deleted:0,delivered:new Set()};
    return view(session.files);
  }
  if (!state||state.nonce!==p.fileSession||state.relPath!==p.relPath) changed();
  if (p.op==='fileStop') {delete session.files;return {};}
  if (p.op!=='fileScan') changed();
  const current=state.current;
  if (!p.force) {
    const times=[];
    for (const [rel,info] of current.sources) {
      const time=await stamp(root,rel);
      if (info.time!==time) times.push([rel,time]);
    }
    // Two matching probes avoid parsing half-written files and save bursts.
    const next=times.length?hash(times):null;
    const stable=next && next===state.pending;
    state.pending=next;
    if (!stable) return {unchanged:true};
  }
  const fresh=await capture(root,state.relPath);
  if (session.files!==state || current!==state.current || session.controller.signal.aborted) changed();
  Object.assign(state,compare(state.base.paragraphs,fresh.paragraphs,state.nonce),{current:fresh,pending:null});
  return view(state);
}

export async function fileCandidate(root,p,session) {
  const state=session.files;
  const item=state?.changes.get(p.id);
  if (!item||state.nonce!==p.fileSession||state.relPath!==p.relPath||p.proposalVersion!==item.proposalVersion||
      state.delivered.has(p.id)||p.draft!=null) changed();
  const current=state.current;
  for (const [rel,info] of current.sources) {
    const source=await readSource(root,rel);
    if (source.hash!==info.hash) changed();
    if (p.op==='filePublish' && item.file===rel) {
      const text=source.raw.replace(/\r\n/g,'\n');
      const match=locateWritingAnchor(text,item.aiResponse.proposedLatex,item.line);
      if (text.slice(0,match.index).split('\n').length!==item.line)
        throw Error('原文位置不唯一，请在正文中选中目标段落后添加批注。');
    }
  }
  if (session.controller.signal.aborted||session.files!==state||state.current!==current) changed();
  return item;
}
