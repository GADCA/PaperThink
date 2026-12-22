import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {authorWritingFeedback} from './annotations.js';
import {paLibrarySnapshot,paDigest,paPDFCheck,paRanker} from './library.js';
import {comparisonTerms,searchPages,similarPhrases} from './text-index.js';
import {normalizeDOI} from './library-zotero.js';
import {manuscriptInstructions} from './writing-instructions.js';

const clip=(value,n)=>typeof value==='string'?value.slice(0,n):'';
const fingerprint=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const matches=(value,term)=>value.normalize('NFKC').toLowerCase().includes(term.normalize('NFKC').toLowerCase());
const unavailable=()=>new Error('范例已失效，请重新检索。');
export const sources=['all','papers','saved','feedback'];
export function createSearch(directory,root){
  // Handles are local to this stdio session. Reading a handle repeats the
  // lookup and checks the source, instead of trusting stored model output.
  const handles=new Map(),hashes=new Map();
  async function hash(file,refresh){
    if(!file||!await paPDFCheck(file))return null;
    const stamp=async()=>{const s=await fs.stat(file);return [s.dev,s.ino,s.size,s.ctimeMs,s.mtimeMs].join(':');};
    const before=await stamp(),prior=hashes.get(file);
    if(!refresh&&prior?.stamp===before)return prior.hash;
    const key=await paDigest(file);
    if(before!==await stamp())return null;
    if(hashes.size>=4096)hashes.clear();
    hashes.set(file,{stamp:before,hash:key});
    return key;
  }
  async function find({query,source='all',journal='',compare},access,wanted){
    const include=name=>compare?name==='papers':source==='all'||source===name;
    const comparison=compare?comparisonTerms(query,compare).map(term=>({term,count:0,papers:0})):undefined;
    const groups=[],coverage={};
    const snapshot=include('papers')||include('saved')&&access.saved
      ?await paLibrarySnapshot(directory,root,{...access,saved:include('saved')&&access.saved}):{};
    const {profile}=snapshot;
    if(include('papers')){
      const seen=new Set(),dois=new Set(),results=[],extra=[],variants=[];
      const samples=comparison?.map(()=>[]);
      let indexed=0,missing=0;
      const ordered=snapshot.papers.filter(p=>!journal||matches(p.journal||'',journal))
        .sort((a,b)=>Number(b.focus)-Number(a.focus)||Number(b.target)-Number(a.target));
      for(const paper of ordered){
        const doi=normalizeDOI(paper.doi);
        if(doi&&dois.has(doi))continue;
        let found=false;
        for(const file of paper.files){
          if(wanted&&file.path!==wanted.path)continue;
          try{
            const key=await hash(file.path,!!wanted);
            if(!key)continue;
            if(seen.has(key)){if(doi)dois.add(doi);found=true;break;}
            const target=path.join(directory,'text-v1',key+'.json');
            const stat=await fs.lstat(target);
            if(!stat.isFile()||stat.size>48000000)continue;
            const pages=JSON.parse(await fs.readFile(target,'utf8'));
            if(!Array.isArray(pages)||pages.length>5000||!pages.every(t=>typeof t==='string'))continue;
            const first=searchPages(pages,query,!comparison);
            if(!first.readable)continue;
            found=true;seen.add(key);indexed++;
            if(doi)dois.add(doi);
            const sample=(hit,labels)=>({path:file.path,key,data:{source:'papers',title:clip(paper.title,200),
              ...labels,venue:clip(paper.venue,140),doi:clip(paper.doi,150),page:hit.page,match:hit.match,
              excerpt:hit.passage.excerpt,focus:paper.focus,target:paper.target}});
            if(comparison){
              comparison.forEach((row,i)=>{
                const result=i?searchPages(pages,row.term):first;
                if(!result.count)return;
                row.count+=result.count;
                row.papers++;
                if(samples[i].length<6)samples[i].push(sample(result.hits[0],{term:row.term}));
              });
              break;
            }
            const {hits}=first;
            // Prefer independent papers. Only offer witnessed alternatives
            // when there are no direct matches in the selected scope.
            const alternative=!hits.length&&!results.length&&variants.length<3
              ?similarPhrases(pages,query)[0]?.hit:null;
            for(const hit of alternative?[alternative]:hits.slice(0,2)){
              const list=alternative?variants:hit===hits[0]?results:extra;
              if(list.length>=6)continue;
              list.push(sample(hit,{alternative:alternative?hit.match:undefined}));
            }
            break;
          }catch{ /* unreadable, moved or unindexed attachment */ }
        }
        if(!found)missing++;
      }
      coverage.papers={scope:access.library?'library':'project',indexed,missing};
      if(comparison)groups.push(...samples);
      else groups.push(results.length?[...results,...extra]:variants);
    }
    if(include('saved')&&access.saved){
      const results=[];
      for(const {row,reason} of snapshot.rank(query)){
        if(!reason||results.length>=6)break;
        if(wanted&&row.id!==wanted.id||journal&&!matches(row.detail||'',journal))continue;
        const a=row.analysis;
        if(['offField','different','uncertain'].includes(a?.relation))continue;
        let current=await hash(snapshot.attachment(row),!!wanted).catch(()=>null);
        const visited=new Set();
        while(current&&current!==row.hash&&!visited.has(current)){
          visited.add(current);current=snapshot.versions[current];
        }
        if(!current||current!==row.hash)continue;
        results.push({id:row.id,key:row.revision,data:{source:'saved',title:clip(row.title,200),
          venue:clip(row.detail,140),doi:clip(row.doi,150),page:row.page,endPage:row.endPage,
          keyword:reason,excerpt:clip(row.quote,1100),truncated:row.quote.length>1100,
          analysis:a&&{aspect:clip(a.aspect,24),term:clip(a.term,160),field:clip(a.field,140),
            reason:clip(a.reason,160),advice:clip(a.advice,160)}}});
      }
      groups.push(results);
    }
    if(include('feedback')&&access.feedback&&!journal){
      const feedback=await authorWritingFeedback(root,{readOnly:true});
      const rows=feedback.map(r=>({quote:r.feedback,id:r.id,note:'',section:r.section}));
      groups.push(paRanker(rows,true)(query).filter(r=>r.score).slice(0,6).map(({row})=>({
        id:row.id,data:{source:'feedback',section:clip(row.section?.join?.(' / '),110),feedback:clip(row.quote,600)}})));
    }
    // Interleave sources so a long list of papers cannot crowd out author feedback.
    const items=[];
    for(let i=0;i<6;i++)for(const group of groups)if(group[i])items.push(group[i]);
    return {items,coverage,comparison,field:clip(profile?.field,100),target:clip(profile?.journal,100)};
  }
  return async function call(name,args,access){
    if(name==='pa_read'){
      if(args.id==='style')return {instructions:manuscriptInstructions,
        retrieval:'逐句提取待核对的搭配，pa_search 的 compare 可同库对比原词和候选。词频不代表规范性，优先同子方向、同研究对象和目标期刊。对照多个独立来源，逐条核实作者定义、对象、数学角色和搭配，区分用法一致、用法不同、跨领域与证据不足。仅用一致的范例，未给本句时只说明文献用法。只借鉴结构，避免口语和照抄。引用用法时给出论文、页码及短原句。收藏分析和作者意见不是文献证据。无命中不代表错误，覆盖不足要说明。'};
      const handle=handles.get(args.id);
      if(!handle||handle.revision!==access.revision)throw unavailable();
      const {items}=await find(handle.query,access,handle);
      const hit=items.find(item=>fingerprint(item)===handle.stamp);
      if(!hit)throw unavailable();
      return hit.data;
    }
    const source=args.source||'all';
    if((source==='saved'&&!access.saved)||(source==='feedback'&&!access.feedback))
      return {results:[],status:'该来源未授权'};
    const {items,...meta}=await find(args,access);
    const results=items.slice(0,args.limit??3).map(item=>{
      if(handles.size>=96)handles.delete(handles.keys().next().value);
      const id=randomUUID().slice(0,12);
      const {source,title,venue,page,section,excerpt,feedback,analysis,alternative}=item.data;
      handles.set(id,{query:{...args,source},stamp:fingerprint(item),path:item.path,id:item.id,revision:access.revision});
      return {id,source,term:item.data.term,title:clip(title,80)||undefined,venue:clip(venue,65)||undefined,page,section,alternative,
        aspect:analysis?.aspect,preview:clip(excerpt||feedback,96)};
    });
    return {...meta,results};
  };
}
