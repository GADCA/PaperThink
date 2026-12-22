import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {paperThinkHome,loadSettings,preferredChatModel,writeJsonAtomic} from './settings.js';
import {summarizeReading} from './translate.js';

async function read(file,fallback){
  try{return JSON.parse(await fs.readFile(file,'utf8'));}
  catch(e){if(e.code==='ENOENT')return fallback;throw e;}
}
const hash=s=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
export function createInsights({dir=path.join(paperThinkHome(),'library'),load=loadSettings,generate=summarizeReading,now=Date.now}={}){
  const file=path.join(dir,'reading-insights.json');
  let running=false,epoch=0,controller;
  const get=()=>read(file,{days:3,enabled:false,use:false,notes:[]});
  async function save(data){
    await fs.mkdir(dir,{recursive:true});
    await writeJsonAtomic(file,data,{allowInPlace:false});
  }
  async function collect(){
    const rows=new Map();
    function add(kind,id,text){
      if(!text.trim())return;
      for(let i=0;i<text.length;i+=4000){
        const part=text.slice(i,i+4000);
        rows.set(hash([kind,id,i,part]),{kind,text:part});
      }
    }
    for(const [id,row] of Object.entries(await read(path.join(dir,'paper-edits.json'),{})))
      if(row.note)add('文献笔记',id,row.note);
    for(const m of await read(path.join(dir,'expressions.json'),[]))
      if (!m.analysis) add('表达摘录',m.id,[m.quote,m.note].filter(Boolean).join('\n'));
    const marks=path.join(dir,'pdf-annotations');
    const prior=new Set(Object.values(await read(path.join(dir,'pdf-versions.json'),{})));
    for(const name of await fs.readdir(marks).catch(e=>{if(e.code==='ENOENT')return [];throw e;})){
      if(!/^[a-f0-9]{64}\.json$/.test(name)||prior.has(name.slice(0,-5)))continue;
      for(const m of await read(path.join(marks,name),[])){
        // Imported PDF metadata and foreign comments are never an automatic input.
        if(m.imported)continue;
        add('原文批注',m.id,[m.scope==='area'?'':m.quote,m.note].filter(Boolean).join('\n'));
      }
    }
    return rows;
  }
  return async function handle(p={}){
    const settings=await load(),writer=preferredChatModel(settings)||settings.model;
    const state=await get(),site=hash(settings.apiBase);
    if(p.op==='model'){
      if(running)throw Error('请等待当前整理完成。');
      if(p.site!==site||typeof p.model!=='string'||p.model.length>200||/[\x00-\x1f]/.test(p.model))throw Error('请重新选择模型。');
      state.models={...state.models,[site]:p.model.trim()};
      await save(state);
    }
    const choice=state.models?.[site]||'',model=choice||writer;
    const target=hash([settings.apiBase,model]);
    const writerAllowed=state.writer?state.writer===writer:writer===model;
    const authorized=state.enabled&&target===state.target;
    const status=()=>({target,model,choice,site,writer,enabled:state.enabled,days:state.days,use:state.use&&writerAllowed,changed:state.enabled&&state.target!==target,
      last:state.last,notes:state.notes.map(n=>n.summary),running,error:state.error,remaining:state.remaining});
    if(p.op==='status'||p.op==='model')return status();
    if(p.op==='configure'){
      if(![1,2,3,7].includes(p.days)||typeof p.enabled!=='boolean'||p.enabled&&(p.confirm!==true||p.target!==target))
        throw Error('请确认第三方模型的数据使用范围。');
      controller?.abort();epoch++;
      Object.assign(state,{enabled:p.enabled,days:p.days,use:p.enabled&&p.use===true,writer,target,error:''});
      await save(state);return status();
    }
    if(p.op==='clear'){
      controller?.abort();epoch++;state.notes=[];state.last=0;state.remaining=0;state.enabled=false;state.use=false;state.error='';
      await save(state);return status();
    }
    if(p.op==='guide'){
      if(!authorized||!state.use||!state.notes.length||p.apiBase!==settings.apiBase||!writerAllowed||p.model!==writer)return [];
      const rows=await collect();
      const words=new Set((String(p.hint||'').toLowerCase().match(/[a-z]{4,}|[\p{Script=Han}]{2}/gu)||[]).slice(0,200));
      return state.notes.filter(n=>n.keys.every(k=>rows.has(k))).map(n=>n.summary).reverse()
        .map(summary=>({summary,score:[...words].filter(w=>summary.toLowerCase().includes(w)).length}))
        .sort((a,b)=>b.score-a.score).slice(0,3).map(n=>n.summary);
    }
    if(!['run','tick'].includes(p.op))throw Error('无效的整理操作。');
    if(running||p.op==='tick'&&(!authorized||now()<(state.retry||0)||now()<(state.last||0)+86400000*state.days))return null;
    if(!authorized)throw Error('请先确认当前模型服务的数据使用范围。');
    running=true;controller=new AbortController();
    const ticket=epoch;
    try{
      const rows=await collect();
      state.notes=state.notes.filter(n=>n.keys.every(k=>rows.has(k)));
      const seen=new Set(state.notes.flatMap(n=>n.keys));
      const keys=[],batch=[];
      let length=0;
      for(const [k,v] of rows){
        if(seen.has(k))continue;
        if(length+v.text.length>12000||keys.length>=40)break;
        batch.push(v);keys.push(k);length+=v.text.length;
      }
      if(ticket!==epoch)return null;
      if(keys.length){
        const summary=await generate({...settings,insightModel:model},batch,controller.signal);
        if(ticket!==epoch)return null;
        if(typeof summary!=='string'||!summary.trim())throw Error('模型没有返回有效的整理内容。');
        state.notes.push({keys,summary:summary.trim().slice(0,1000)});
      }
      state.remaining=rows.size-seen.size-keys.length;
      state.last=now();state.error='';state.retry=0;
      await save(state);
    }catch{
      if(epoch!==ticket)return null;
      state.error='整理失败，请检查模型设置后重试。';state.retry=now()+86400000*state.days;
      await save(state);
    }finally{running=false;controller=null;}
    return status();
  };
}
