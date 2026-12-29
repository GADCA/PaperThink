// Offline analysis of anonymized, labelled DeepSeek trials. No requests or project access.
// node tools/eval-writing-check.mjs <metrics.jsonl>
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {estimateDeepSeek} from '../lib/host/model-usage.js';

const number=n=>Number.isSafeInteger(n)&&n>=0;
const ratio=(a,b)=>b ? a/b : null;
const invalid=()=>{throw Error('Invalid evaluation record');};
const dimensions=['T','S','M','C','P'];
const knownRule=key=>dimensions.includes(key) || (typeof key==='string' && /^R[1-9]\d*$/.test(key));
function validate(row) {
  const {mode,phase,id,expected,ms,flags,receipt:r,failed,reused,at}=row;
  if(!['ordinary','stable'].includes(mode)||!['initial','extra','verified','reuse'].includes(phase)||
     !number(id)||!['clean',...dimensions].includes(expected)||typeof failed!=='boolean'||
     reused!==(phase==='reuse')||(!number(ms)&&!(failed&&ms===null))||
     !Array.isArray(flags)||flags.some(f=>!Array.isArray(f)||f.length!==2||
       !knownRule(f[0])||!['issue','uncertain'].includes(f[1]))||
     (failed&&flags.length))invalid();
  if(reused) {
    if(r!==null||failed)invalid();
  } else if(!r) {
    if(!failed)invalid();
  } else if(typeof r.model!=='string'||!number(at)||at>8.64e15||
      !number(r.input)||!number(r.output)||(r.hit!==null&&(!number(r.hit)||r.hit>r.input)))invalid();
}

function summarize(rows) {
  const calls=rows.filter(x=>!x.reused);
  const valid=rows.filter(x=>!x.failed);
  const costs=calls.map(({receipt:r,at})=>r && estimateDeepSeek(r.model,r.input,r.output,r.hit,at)?.CNY);
  const priced=costs.filter(Boolean).length;
  const sum=key=>costs.reduce((acc,cost)=>acc+cost[key],0);
  const range=by=>by&&priced===calls.length&&priced?{min:sum('min')/by,max:sum('max')/by}:null;
  const timed=valid.map(x=>x.ms).sort((a,b)=>a-b);
  const n=timed.length;
  const measured=calls.filter(x=>x.receipt?.hit!=null);
  const tokens=(list,k)=>list.reduce((s,x)=>s+(x.receipt?.[k]??0),0);
  const hits=tokens(measured,'hit'),measuredInput=tokens(measured,'input');
  const clean=valid.filter(r=>r.expected==='clean');
  const target=valid.filter(r=>r.expected!=='clean');
  // A warning about another rule cannot mask a missed target. This measures
  // category-level alerts, not the correctness of an individual suggestion.
  const detected=target.filter(r=>r.flags.some(([rule])=>rule===r.expected));
  // A report can cover several rules. Count each rule only once per task.
  const byRule=Object.fromEntries(dimensions.map(rule=>{
    const flagged=r=>r.flags.some(([key])=>key===rule);
    const expected=target.filter(r=>r.expected===rule);
    return [rule,{targets:expected.length,misses:expected.filter(r=>!flagged(r)).length,
      falseAlarms:clean.filter(flagged).length}];
  }));
  return {tasks:rows.length,requests:calls.length,completed:n,failed:rows.length-n,
    clean:clean.length,falseAlarms:clean.filter(r=>r.flags.length).length,byRule,
    targets:target.length,misses:target.length-detected.length,
    uncertainOnly:detected.filter(r=>!r.flags.some(([rule,state])=>rule===r.expected&&state==='issue')).length,
    flags:valid.reduce((s,r)=>s+r.flags.length,0),
    medianMs:n?(timed[Math.floor((n-1)/2)]+timed[Math.floor(n/2)])/2:null,
    p95Ms:n?timed[Math.ceil(n*.95)-1]:null,measured:measured.length,measuredInput,hits,
    cacheRate:ratio(hits,measuredInput),input:tokens(calls,'input'),output:tokens(calls,'output'),
    priced,cny:range(1),perCompletedCny:range(n)};
}

export function evaluateChecks(rows) {
  if(!rows.length)invalid();
  const labels=new Map(),pairs=new Map();
  for(const row of rows) {
    validate(row);
    const {id,expected,mode,phase}=row;
    if(labels.has(id)&&labels.get(id)!==expected)invalid();
    labels.set(id,expected);
    if(phase!=='initial')continue;
    const pair=pairs.get(id)||{};
    if(pair[mode])invalid();
    pair[mode]=row;
    pairs.set(id,pair);
  }
  const matched=[...pairs.values()].filter(p=>p.ordinary && p.stable &&
    !p.ordinary.failed&&!p.stable.failed&&p.ordinary.receipt.model===p.stable.receipt.model);
  const split=sample=>Object.fromEntries(['ordinary','stable'].map(mode=>[mode,summarize(sample.filter(r=>r.mode===mode))]));
  const phase=name=>rows.filter(r=>r.phase===name);
  const {requests,input,output,hits,cny,priced,measured}=summarize(rows.filter(x=>!x.reused));
  return {total:{requests,input,output,hits,cny,priced,measured},
    initial:split(phase('initial')),paired:split(matched.flatMap(p=>[p.ordinary,p.stable])),
    extra:summarize(phase('extra')),reuse:summarize(phase('reuse')),verified:summarize(phase('verified'))};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const text=await fs.readFile(process.argv[2],'utf8');
    const rows=text.trim().split(/\r?\n/).map(line=>JSON.parse(line));
    console.log(JSON.stringify(evaluateChecks(rows),null,2));
  } catch {
    console.error('Cannot evaluate records. Check the JSONL path, labels and usage fields.');
    process.exitCode=1;
  }
}
