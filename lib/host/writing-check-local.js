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

// Analyze prose only. Formulas, citation keys, code and comments were removed by scan.
// A sentence length alone is not a finding. Limit structural hints per draft.
function proseChecks(before,after,t,add) {
  let count=0;
  for(const sentence of after.split(/(?<=[.!?])\s+|[。！？]/u)) {
    if (count>=2) break;
    const words=sentence.match(/[a-z]+(?:[-'][a-z]+)*/gi)||[];
    const relatives=words.filter(w=>/^(?:which|whose|whom|who)$/i.test(w)).length;
    const nouns=words.filter(w=>/(?:tion|sion|ment|ance|ity|alization)$/i.test(w)).length;
    const of=words.filter(w=>/^of$/i.test(w)).length;
    let reason,tip;
    const opening=sentence.match(/^(using|applying|combining|comparing|analy[sz]ing)\s+[^,]{2,130},\s+/i);
    const passive=opening && sentence.slice(opening[0].length).match(/^(?:the |an? )?(?:(?:tracking|control|estimated|model|prediction|mean|absolute|relative|total|peak) ){0,2}(gains?|errors?|coefficients?|parameters?|accuracy|variance|energy|performance|precision|overshoot)\b(?: of [^,.;]{1,50})? (?:is|are|was|were) (?:[a-z-]+ly )?(?:[a-z-]+ed|shown|given)\b/i);
    if (/\bthe reason (?:why|that)\b.{1,180}\bis because\b/i.test(sentence)) {
      reason=t('原因句同时用了两种因果结构。','Two causal constructions overlap.');
      tip=t('保留一种因果结构，先写结果，再用 because 引出原因。','State the result, then introduce the cause with “because”.');
    } else if (/^(?:after|before|by|when|while)\s+(?:reducing|decreasing|increasing|lowering|raising|selecting|choosing|adjusting|tuning|setting|applying|comparing|replacing)\b[^,]{2,130},\s*(?:the |an? )?(?:(?:tracking|estimation|prediction|mean|absolute|peak|steady-state|relative|total|control) ){0,3}(?:error|accuracy|variance|energy|performance|precision|overshoot|convergence rate|settling time)\b/i.test(sentence)) {
      reason=t('句首动作由谁执行？主句主语是结果或指标，可能无法执行这一动作。','The main subject is an outcome or metric. Check who performs the opening action.');
      tip=t('在句首从句中写明动作执行者，再说明观测结果。保留原有时间关系。','Name the actor in the opening clause, then give the observation. Preserve the timing.');
    } else if (passive) {
      reason=t('句首的 '+opening[1]+' 在语法上指向 '+passive[1]+'，请确认谁在执行这个动作。',
        'The opening “'+opening[1]+'” modifies “'+passive[1]+'”. Check who performs that action.');
      tip=t('若主语不能执行句首动作，写明执行者或将方法移到谓语之后。','If the subject cannot perform the action, name the actor or put the method after the verb.');
    } else if (words.length>=26 && relatives>=2 && (/\bwhose\b|\bthereby\b/i.test(sentence)||relatives>=3)) {
      reason=t('多个修饰从句叠在一起，请核对各自修饰的对象。','Several relative clauses compete for an antecedent.');
      tip=t('先写主语和主要动作，把第二层修饰另起一句，写明它指向的对象。','State the main action first. Move the nested modifier to a new sentence and name its subject.');
    } else if(words.length>=24 && nouns>=4 && of>=4 && /\b(?:is|are|was|were) (?:conducted|performed|achieved|made)\b/i.test(sentence)) {
      reason=t('连续名词化结构可能掩盖主要动作。','A chain of nouns may obscure the main action.');
      tip=t('写明谁执行主要动作，把方法和评价指标分开表述。','Name the actor and use a direct verb. Separate the method from the metric.');
    }
    if (!tip) continue;
    const quote=compact(sentence.replace(/\s*\|\s*/g,' … ').trim());
    add(passive?t('句首动作与主语','Opening modifier'):t('可读性','Readability'),quote,reason,tip,'after','C');
    count++;
  }
  // A formerly explicit action can disappear when its time phrase is
  // moved to the front of another clause. Reordering alone is harmless.
  const time=after.match(/^(?:after|before|during|following) (?:the |an? )?[a-z-]+(?: [a-z-]+){0,2}(?=,)/i)?.[0];
  if(time){
    const old=before.match(new RegExp('\\b(?:was|were|is|are) ([a-z-]+ed) '+time+'[.!?]','i'));
    if(old && !new RegExp('\\b'+old[1]+'\\b','i').test(after))
      add(t('时间修饰范围','Time modifier'),time,
        t('原文中受这个时间限制的动作未在改稿中找到。','The original action qualified by this phrase is missing from the draft.')+' '+old[0],
        t('请确认时间限制仍对应原来的动作。','Check which action the time phrase qualifies.')+' '+old[1]+' · '+time,'after','M');
  }
  for(const pattern of [/\bfor (?:any|some|every|all) [a-z-]+(?: [a-z-]+)?/gi,/\b(?:necessary|sufficient) conditions?\b/gi]) {
    const a=before.match(pattern)||[], b=after.match(pattern)||[];
    if(a.length!==1 || b.length!==1)continue;
    const old=a[0].toLowerCase(), next=b[0].toLowerCase();
    if(old===next)continue;
    if(old.startsWith('for ')){
      if(old.includes('for some ')===next.includes('for some ') ||
         old.split(' ')[2]!==next.split(' ')[2])continue;
    }else if(old.split(' ')[0]===next.split(' ')[0])continue;
    add(t('逻辑条件','Logical scope'),a[0]+' → '+b[0],
      t('限定词发生变化，可能改变结论的适用范围。','A changed qualifier may alter the scope of the claim.'),
      t('请核对这一变化是否符合原命题。','Verify this change against the original claim.')+' '+a[0]+' → '+b[0],'diff','M');
  }
}

function mathKey(body) {
  // Compare tokens, not algebra. Keep command boundaries and text-mode spaces.
  if (/\\(?:text\w*|mbox|operatorname)\b/.test(body)) return body;
  return JSON.stringify(body.match(/\\[a-zA-Z]+|\\.|[^\s]/gu));
}

// Only describe an omitted equality when the draft literally keeps its last
// term. Ignore '=' in arguments, inequalities, definitions and aligned rows.
function keptRightSide(before,after){
  if(before.length!==1 || after.length!==1 || /[&:<>!]|\\(?:begin|end|text|iff|implies|Rightarrow|Longrightarrow)\b/.test(before[0]))return false;
  const parts=before[0].split('=');
  if(parts.length<2 || parts.some(x=>!x.trim() || (x.match(/{/g)||[]).length!==(x.match(/}/g)||[]).length))return false;
  return mathKey(parts.at(-1))===mathKey(after[0]);
}

function referenceChanges(before,after){
  const counts=new Map();
  for(const [side,keys] of [['before',before],['after',after]])for(const key of keys){
    if(!counts.has(key))counts.set(key,{key,before:0,after:0});
    counts.get(key)[side]++;
  }
  return [...counts.values()].filter(row=>row.before!==row.after);
}

export function localFindings(input,enabled,glossary,locale,context) {
  const t=(zh,en)=>locale==='en'?en:zh;
  const before=scan(input.before),after=scan(input.after);
  const positions={previous:t('前句','previous sentence'),next:t('后句','next sentence'),
    left:t('本段上文','preceding part of the paragraph'),right:t('本段下文','following part of the paragraph')};
  const labels=s=>s.match(/\b(?:condition|assumption|hypothesis)\s+(?:[A-Z]\d*|\d+(?:\.\d+)*)\b/gi)||[];
  const key=s=>s.replace(/\s+/g,' ').toLowerCase();
  const nearby=Object.entries(positions).filter(([side])=>context?.[side]).map(([side,name])=>{
    const s=scan(context[side]);
    return [name,{plain:s.plain,labels:new Set(labels(s.plain).map(key)),math:new Set(s.formulas.map(mathKey))}];
  });
  function locate(match) {
    const sides=nearby.filter(([,s])=>match(s)).map(([name])=>name);
    return sides.length?t('同一写法也出现在','Same notation found in the ')+sides.join(t('和',' and '))+
      t('，请核对适用范围。',' — verify its scope.'):'';
  }
  const issues=[];
  const add=(title,quote,reason,suggestion,source='after',rule,located=false)=>{
    issues.push({id:'L'+(issues.length+1),local:true,title,rule,state:'uncertain',source,quote,reason,suggestion:compact(suggestion,1199),
      ...(located?{located:true}:{})});
    return issues.at(-1);
  };
  const a=before.formulas.map(mathKey),b=after.formulas.map(mathKey);
  const first=Array.from({length:Math.max(a.length,b.length)},(_,i)=>i).find(i=>a[i]!==b[i]);
  if (first!==undefined) {
    // Compare multiplicities before pairing by position. A newly inserted formula
    // must not hide a later missing bound or turn reordering into a deletion.
    const removed=difference(a,b), added=difference(b,a);
    const moved=!removed.length&&!added.length;
    const oldByKey=new Map(a.map((key,i)=>[key,before.formulas[i]]));
    const newByKey=new Map(b.map((key,i)=>[key,after.formulas[i]]));
    const prev=moved?before.formulas:removed.map(k=>oldByKey.get(k));
    const next=moved?after.formulas:added.map(k=>newByKey.get(k));
    const pick=list=>list.slice(0,3).map(x=>compact(x,110)).join(', ');
    const change=moved?t('公式顺序变化','Formula order changed'):
      (pick(prev)||'∅')+' → '+(pick(next)||'∅');
    const where=removed.slice(0,3).map(k=>{
      const hint=locate(s=>s.math.has(k));
      return hint && (removed.length===1?'':'$'+oldByKey.get(k)+'$ · ')+hint;
    }).filter(Boolean);
    const title=moved?t('公式顺序变化','Formula order changed'):
      !added.length?t('移除公式','Removed math'):!removed.length?t('新增公式','Added math'):t('公式改写','Revised math');
    const tip=moved?t('公式内容相同，顺序变了。请确认每个公式仍对应原来的说明。','The same formulas appear in a different order. Check that each still matches its description.'):
      keptRightSide(prev,next)?t('改稿只保留了等式右端。请确认上下文是否已说明这些量相等。','Only the right-hand side remains. Check that the surrounding text still states the equality.'):
      !added.length?t('请确认删去后是否仍能看出原来的条件或变量。','Check whether the original conditions or variables are still clear after the removal.'):
      !removed.length?t('请确认新增的符号都有定义，且与正文一致。','Check that the new symbols are defined and consistent with the text.'):
      t('请对照两种写法，确认变量和适用条件是否一致。','Compare the variables and conditions in the two versions.');
    const describe=list=>list.map(x=>'$'+x+'$').join(t('、',', '));
    const details=moved?'':[prev.length && t('原文 ','Original ')+describe(prev),next.length && t('改稿 ','Draft ')+describe(next)].filter(Boolean).join(' → ');
    const finding=add(title,change,where.length?[...new Set(where)].join(' '):tip,
      tip+(details && details.length+tip.length<1199?' '+details:''),'diff','M');
    finding.changes={kind:'math',before:prev,after:next,moved};
  }
  proseChecks(before.plain,after.plain,t,add);
  // Report a missing operating condition only when the measured quantity
  // remains. Reordered modifiers and conditions already given nearby are fine.
  const operating=/\b(torque|voltage|current|speed|power|efficiency|temperature|response|error|performance|accuracy)\s+(under (?:full |partial |rated |nominal |heavy |light )?(load|saturation|noise|disturbances?|uncertainty|constraints?))(?=[,.;:]|$|\s+(?:and|or|is|are|was|were)\b)/i;
  const qualifier=before.plain.match(operating);
  if(qualifier && occurs(after.plain,qualifier[1])){
    const word=qualifier[3].replace(/s$/i,'');
    const retained=new RegExp('\\b'+word,'i');
    if(!retained.test(after.plain) && !nearby.some(([,s])=>retained.test(s.plain)))
      add(t('工况限定','Operating condition'),qualifier[0],
        t('改稿保留了 '+qualifier[1]+'，但未找到原文的 '+qualifier[2]+'。','The draft keeps “'+qualifier[1]+'” but omits “'+qualifier[2]+'”.'),
        t('请核对 '+qualifier[0]+' 的工况。若上下文已有说明，无需重复。','Check the scope of “'+qualifier[0]+'”. Avoid repeating a condition already stated nearby.'),'before','M');
  }
  for(const [kind,title,tip] of [
    ['citations',t('文献引用','Citations'),t('请确认改稿中的论述仍有对应的文献支持。','Check that the claims still have supporting citations.')],
    ['references',t('交叉引用','Cross-references'),t('请确认读者仍能找到这句话所指的公式、图表或章节。','Check that the referenced equations, figures or sections are still easy to locate.')],
    ['labels',t('标签定义','Label definitions'),t('请确认文中指向这些标签的引用仍然有效。','Check that references to these labels still resolve.')]
  ]){
    const keys=side=>kind==='citations'?side.citations:side.references
      .filter(x=>x.startsWith('\\label{')===(kind==='labels')).map(x=>kind==='labels'?x.slice(7,-1):x);
    const rows=referenceChanges(keys(before),keys(after));
    if(!rows.length)continue;
    const detail=rows.map(({key,before,after})=>key+' '+before+' → '+after+t(' 次','')).join(t('、',', '));
    const removedAll=rows.every(x=>!x.after);
    const addedAll=rows.every(x=>!x.before);
    const equations=kind==='references' && rows.every(x=>/^eq[:._-]/i.test(x.key));
    const action=equations && removedAll?t('请确认这里是否还需要引用'+(rows.length===1?'这条':'这些')+'公式。','Check whether the omitted equation references are still needed.'):
      equations && addedAll?t('请确认新增的引用指向正确的公式。','Check that the new references point to the intended equations.'):
      kind==='references' && removedAll?t('请确认这里是否仍需保留原文的引用。','Check whether the omitted references are still needed.'):tip;
    const finding=add(title,compact(detail),action,action+' '+title+' · '+detail,'diff');
    finding.changes={kind,rows};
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
  const retained=new Set(labels(after.plain).map(key));
  for(const qualifier of labels(before.plain)){
    const id=key(qualifier);
    if(!/(?:\s[A-Z]\d*|\s\d+(?:\.\d+)*)$/.test(qualifier) || retained.has(id))continue;
    retained.add(id);
    const location=locate(s=>s.labels.has(id));
    add(t('条件引用','Condition reference'),qualifier, location ||
      (nearby.length?t('改稿和所附上下文中未找到这一条件编号，请核对适用范围。','Label absent from the draft and attached context. Check its scope.'):
        t('这处条件在当前改稿中未找到，可能已在邻句说明。','This condition may have moved outside the draft.')),
      t('请确认以下条件是否仍适用，若已在上下文说明，无需重复。','Check whether this condition still applies. Avoid repeating it if stated nearby.')+' '+qualifier,'before','M',!!location);
  }
  // Keep this check narrow. A reporting verb is evidence about wording only.
  if(before.citations.length===1 && after.citations.length===1 && before.citations[0]===after.citations[0]){
    const weak=/\b(?:suggests?|suggested|indicates?|indicated|reports?|reported|observes?|observed)\b/gi;
    const strong=/\b(?:proves?|proved|proven|establishes|establish|established|guarantees?|guaranteed)\b/gi;
    const old=before.plain.match(weak),now=after.plain.match(strong);
    if(old?.length===1 && now?.length===1 && !before.plain.match(strong) && !after.plain.match(weak) &&
       !/\b(?:not|never|cannot|may|might|could)\b/i.test(after.plain)){
      add(t('引文措辞','Citation wording'),old[0]+' → '+now[0],
        compact(after.citations[0])+' · '+t('改稿可能加强了对文献结果的描述。尚未核对文献原文。','The draft may overstate the cited result. The source was not verified.'),
        t('请核对文献能否支持更强的表述。','Check whether the source supports the stronger wording.')+' '+old[0]+' → '+now[0],'diff','M');
    }
  }
  return {issues:issues.slice(0,24),meta:{coverage,glossary:glossary.status,entries:glossary.entries.length,
    incomplete:before.incomplete || after.incomplete,omitted:Math.max(0,issues.length-24)}};
}
