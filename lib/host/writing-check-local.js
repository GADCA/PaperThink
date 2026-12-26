// Only literal entries from explicitly labelled glossary columns are actionable.
// Never pass the file, its examples, or findings to the model.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { localPath } from './writing.js';
import { CITE_COMMANDS, REF_COMMANDS, MATH_ENVS } from './latex/inline.js';
import { readCommandName, readArg, readOptionalArg, readStar, findLiteralEnd } from './latex/util.js';

const clean = text => text.normalize('NFKC').replace(/[‐‑‒–—]/gu,'-').replace(/[\s~]+/gu,' ').trim();
const phrase = text => clean(text).toLowerCase();
const tableCells = s => s.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(v=>v.trim());
const marker = /^(?:-{2,}|[—–-]|无|暂无|无禁用词|none|n\/a)$/i;
function terms(cell, strict=false) {
  // Only accept standalone entries. Even an "avoid" cell can contain usage advice.
  const list=[];
  let partial=false;
  const value=cell.replace(/\x60[^\x60]*\x60|[（(][^()（）]*[）)]/g,s=>s.startsWith('\x60')?s:'');
  for (const chunk of value.split(/\s+\/\s+|[;；、]|<br\s*\/?>/i)) {
    const part=chunk.trim().replace(/^\*+|\*+$/g,'');
    if (!part || marker.test(part)) continue;
    const code=part.match(/^\x60([^\x60]+)\x60$/);
    const term=clean(code?.[1] || part);
    const advice = strict && !code && (/\p{Script=Han}|^(?:use|avoid|only|instead|prefer|when|except|if)\b/iu.test(term) ||
      term.split(' ').length>12);
    if (!term || term.length>120 || /[$\\{}[\]<>|:：。]/.test(term) || advice ||
        (!code && !/^[\p{L}\p{N}][\p{L}\p{N} .'-]*$/u.test(term))) partial=true;
    else list.push(term);
  }
  return {list,partial};
}

export function parseGlossary(source) {
  const lines = source.split(/\r?\n/);
  let table, fence, skipped=0;
  const entries=[];
  for (let i=0;i<lines.length;i++) {
    const row=lines[i].trim();
    if (/^(?:\x60{3}|~~~)/.test(row)) { fence=!fence; table=null; continue; }
    if (fence || !row.includes('|')) { table=null; continue; }
    const cells=tableCells(row);
    if (/^\|?\s*:?-{3}/.test(lines[i+1]?.trim() || '') && tableCells(lines[i+1]).every(c=>/^:?-{3,}:?$/.test(c))) {
      const avoid=cells.findIndex(c=>/严禁使用|禁止使用|禁用|不推荐|避免使用|\b(?:avoid|forbidden|deprecated)\b/i.test(c));
      const prefer=cells.findIndex((c,index)=>index!==avoid && /标准(?:英文)?术语|推荐用词|^推荐|标准写法|首选|preferred|use instead/i.test(c));
      table=avoid>=0 && tableCells(lines[i+1]).length===cells.length ? {avoid,prefer,width:cells.length}:null;
      i++;
      continue;
    }
    if (!table) continue;
    const raw=cells[table.avoid];
    if (cells.length!==table.width || row.length>8192) {skipped++;continue;}
    if (!raw || marker.test(raw)) continue;
    const {list:avoid,partial}=terms(raw,true);
    if (!avoid.length || partial) skipped++;
    const preferred=terms(cells[table.prefer] || '').list.filter(v=>!avoid.some(b=>phrase(v)===phrase(b)));
    for (const term of avoid) entries.push({term,preferred:preferred.slice(0,3),line:i+1});
    if (entries.length>2500) throw Error('oversize');
  }
  return {entries,skipped};
}

export async function projectGlossary(root) {
  try {
    const file=await localPath(root,'GLOSSARY.md',true);
    const stat=await fs.lstat(file);
    if (!stat.isFile() || stat.size>512*1024) throw Error('size');
    const bytes=await fs.readFile(file);
    const revision=createHash('sha256').update(bytes).digest('hex');
    const data=parseGlossary(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    return {...data,revision,status:!data.entries.length?'unsupported':data.skipped?'partial':'ok'};
  } catch (error) {
    const status=error.code==='ENOENT'?'absent':'unreadable';
    return {entries:[],revision:status,status};
  }
}

const formats=new Set(['emph','text','textbf','textit','textup','textrm','texttt','underline','mbox','textnormal']);
const mathEnvs=new Set([...MATH_ENVS,'aligned','alignedat','gathered','multlined','IEEEeqnarray','IEEEeqnarray*']);
const refs=new Set([...REF_COMMANDS,'label','Vref','crefrange','Crefrange','autopageref']);
const cites=new Set([...CITE_COMMANDS,'citeyearpar','citeauthor','citenum','cites','textcites','parencites','autocites','nocite']);
function scan(tex) {
  let prose='', i=0, math=null, incomplete=false;
  const formulas=[],citations=[],references=[];
  const append=s=>{ if(math) math.body+=s; else prose+=s; };
  const finish=()=>{
    if (math.body.trim()) formulas.push(math.body.trim());
    math=null; prose+='\n|\n';
  };
  while(i<tex.length) {
    const start=i;
    if(tex[i]==='%') {
      const end=tex.indexOf('\n',i);
      i=end<0?tex.length:end+1;
      continue;
    }
    if (math && tex.startsWith(math.end,i)) {i+=math.end.length;finish();continue;}
    if (!math && tex[i]==='$') {
      const end=tex[i+1]==='$'?'$$':'$';
      math={end,body:''};i+=end.length;continue;
    }
    if (tex[i]!=='\\') {
      if (math || !'{}'.includes(tex[i])) append(tex[i]);
      i++;continue;
    }
    const cmd=readCommandName(tex,i), name=cmd.name;
    i=cmd.end;
    if (!math && (name==='(' || name==='[')) {
      math={end:name==='('? '\\)':'\\]',body:''};continue;
    }
    if (name==='verb') {
      i=readStar(tex,i).end;
      const end=tex.indexOf(tex[i],i+1);
      if(end<0){incomplete=true;break;}
      i=end+1;append('|');continue;
    }
    if (!math && (name==='begin'||name==='end')) {
      const arg=readArg(tex,i),env=arg.value.trim();
      i=arg.end;
      if(name==='begin' && mathEnvs.has(env)) math={end:'\\end{'+env+'}',body:''};
      else if(name==='begin' && /^(?:verbatim\*?|lstlisting|minted)$/.test(env)) {
        const end=findLiteralEnd(tex,i,env);
        incomplete ||= end.unclosed;
        i=end.endAfter;
      }
      prose+='|';continue;
    }
    if (cites.has(name)||refs.has(name)) {
      i=readStar(tex,i).end;
      let multi=/^(?:cites|textcites|parencites|autocites|[cC]refrange)$/.test(name);
      let parts=0;
      do {
        for(let j=0;j<2;j++){
          const opt=readOptionalArg(tex,i);
          if (!opt.found) break;
          i=opt.end;
        }
        const arg=readArg(tex,i);
        if (!arg.found || arg.unclosed) {incomplete=true;break;}
        const list=cites.has(name)?citations:references;
        const keys=arg.value.split(',').map(k=>k.trim()).filter(Boolean);
        if (!keys.length) incomplete=true;
        list.push(...keys.map(k=>name==='label'?'\\label{'+k+'}':k));
        i=arg.end;
        parts++;
        if (/range$/.test(name) && parts===2) multi=false;
      } while(multi && /^[\s]*[[{]/.test(tex.slice(i)));
      if (!math) append('|');
      continue;
    }
    if (math) {append(tex.slice(start,i));continue;}
    if (formats.has(name)) continue;
    if (['url','href','path','includegraphics'].includes(name)) i=readArg(tex,i).end;
    prose+=' ';
  }
  return {plain:clean(prose),formulas,citations,references,incomplete:!!(incomplete || math)};
}

// Keep multiplicity for repeated citations, but ignore the order of keys in a group.
function difference(left,right) {
  const counts=new Map();
  for(const k of right) counts.set(k,(counts.get(k)||0)+1);
  return left.filter(k=>{
    if (!counts.get(k)) return true;
    counts.set(k,counts.get(k)-1);
    return false;
  });
}
function compact(text,n=180) {return text.length>n?text.slice(0,n)+'…':text;}
function occurs(prose,term) {
  const key=phrase(term);
  if (!key || !prose.toLowerCase().includes(key)) return null;
  const literal=key.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return new RegExp((/^[a-z0-9]/.test(key)?'(?<![a-z0-9_])':'')+literal+
    (/[a-z0-9]$/.test(key)?'(?![a-z0-9_])':''),'iu').exec(prose)?.[0];
}


function forbidden(text) {
  const match=text.trim().match(/^(?:禁止(?:使用)?|禁用(?:词)?|不要(?:使用|用)|避免使用|avoid(?: using)?|never use|do not use)\s*[:：]?\s*(.+)$/i);
  if (!match) return [];
  const tokens=[];
  const rest=match[1].replace(/“([^”]+)”|"([^"]+)"|‘([^’]+)’|\x60([^\x60]+)\x60/g,(_,a,b,c,d)=>{
    tokens.push(clean(a||b||c||d));
    return '';
  });
  // A qualifier (e.g. "except in proofs") requires contextual review.
  if (!/^(?:\s|[，,、。.]|和|或|and|or)*$/i.test(rest)) return [];
  return tokens.filter(term=>term && term.length<=120);
}

function mathKey(body) {
  // Compare tokens, not algebra. Keep command boundaries and text-mode spaces.
  if (/\\(?:text\w*|mbox|operatorname)\b/.test(body)) return body;
  return JSON.stringify(body.match(/\\[a-zA-Z]+|\\.|[^\s]/gu));
}

export function localFindings(input,enabled,glossary,locale) {
  const t=(zh,en)=>locale==='en'?en:zh;
  const before=scan(input.before),after=scan(input.after);
  const issues=[];
  const add=(title,quote,reason,suggestion,source='after')=>{
    issues.push({id:'L'+(issues.length+1),local:true,title,state:'uncertain',source,quote,reason,suggestion:compact(suggestion,1199)});
  };
  const a=before.formulas.map(mathKey),b=after.formulas.map(mathKey);
  const first=Array.from({length:Math.max(a.length,b.length)},(_,i)=>i).find(i=>a[i]!==b[i]);
  if (first!==undefined) {
    const change= t('第 '+(first+1)+' 处','Expression '+(first+1))+' · '+
      compact(before.formulas[first] || '∅')+' → '+compact(after.formulas[first] || '∅');
    add(t('公式与变量','Math and variables'),change,
      t('首处公式差异，需核对符号、顺序和条件。','First math difference. Verify symbols, order and conditions.'),
      t('请核对公式变化（','Please check the math change (')+change+t('）。',').'), 'diff');
  }
  for (const [field,title] of [['citations',t('引用键','Citation keys')],['references',t('交叉引用与标签','References and labels')]]) {
    const added=difference(after[field],before[field]),removed=difference(before[field],after[field]);
    if (!added.length && !removed.length) continue;
    const detail=[removed.length && '− '+compact(removed.join(', ')),added.length && '+ '+compact(added.join(', '))].filter(Boolean).join('   ');
    add(title,detail,t('键名或出现次数有变化。','Key names or counts changed.'),
      t('请核对','Please verify ')+title+' · '+detail,'diff');
  }
  const coverage=enabled.map((rule,i)=>{
    const terms=forbidden(rule.text);
    let hits=0;
    for (const term of terms) {
      const quote=occurs(after.plain,term);
      if (!quote) continue;
      hits++;
      add(rule.personal?t('个人禁用词','Personal restriction'):t('工程禁用词','Project restriction'),quote,
        'R'+(i+1)+' · '+rule.text,t('请根据以下规则核对“','Check “')+quote+'” · '+rule.text);
    }
    return {id:'R'+(i+1),hits:terms.length?hits:null};
  });
  const seen=new Set();
  for (const {term,preferred,line} of glossary.entries) {
    const quote=occurs(after.plain,term);
    if (!quote || seen.has(phrase(term))) continue;
    seen.add(phrase(term));
    const location='GLOSSARY.md · L'+line;
    const hint=preferred.length?t('推荐用词 ','Preferred ')+preferred.join(' / '):
      t('命中禁用列，请核对适用条件。','Found in the avoid column. Check scope.');
    add(t('工程术语','Project glossary'),quote,location+' · '+hint,
      t('请按 ','Please use ')+location+t(' 核对“',' to check “')+quote+'”'+
        (preferred.length?t('，确认是否应改用 ',' and verify whether to use ')+preferred.join(' / '):'')+t('。','.'));
  }
  return {issues:issues.slice(0,24),meta:{coverage,glossary:glossary.status,entries:glossary.entries.length,
    incomplete:before.incomplete || after.incomplete,omitted:Math.max(0,issues.length-24)}};
}
