import {readSource} from './writing.js';

// Never send adjacent material in the background. Read only unique source
// matches, and return at most one complete prose sentence on either side.
export async function checkNeighbors(root,file,target) {
  if (!target || !/\.tex$/i.test(file)) return null;
  const text=(await readSource(root,file)).raw.replace(/\r\n/g,'\n');
  const needle=target.replace(/\r\n/g,'\n').trim();
  const at=text.indexOf(needle);
  if(!needle || at<0 || at!==text.lastIndexOf(needle))return null;
  const end=at+needle.length;
  if (text.slice(text.lastIndexOf('\n',at-1)+1,at).includes('%')) return null;
  const result={};
  const take=(s,side)=>{
    if(!s || s.length>320 || !/[.!?。！？]$/u.test(s) ||
      /%|\\(?:begin|end|item|(?:sub)*section|chapter|input|include|label|footnote|url|href|verb|todo|comment|author|title|caption)\b|https?:\/\/|@/i.test(s))return;
    if((s.match(/(?<!\\)\$/g)||[]).length%2 || (s.match(/{/g)||[]).length!==(s.match(/}/g)||[]).length)return;
    if(/(?:\b(?:Fig|Eq|Sec|Dr|et al)|[ei]\.[ge])\.$/i.test(s))return;
    result[side]=s;
  };
  const start=Math.max(0,at-700);
  const left=text.slice(start,at),right=text.slice(end,end+700);
  const split=/(?<=[.!?])\s+|(?<=[。！？])\s*/u;
  if(!/\n\s*\n\s*$/.test(left)){
    const paragraph=left.split(/\n\s*\n/).at(-1);
    // A period inside a TeX comment must not make the rest look like prose.
    const comment=paragraph.lastIndexOf('%');
    const parts=paragraph.trim().split(split);
    const begins=paragraph.lastIndexOf(parts.at(-1));
    if((comment<0 || paragraph.indexOf('\n',comment)>=0 && paragraph.indexOf('\n',comment)<begins) &&
      (!start || parts.length>1 || paragraph!==left))take(parts.at(-1),'previous');
  }
  if(/[.!?。！？]$/u.test(needle) && !/^\s*\n\s*\n/.test(right)){
    take(right.split(/\n\s*\n/)[0].trim().split(split)[0],'next');
  }
  return Object.keys(result).length?result:null;
}

// If the only change is replacing a noun phrase with a pronoun, anchor an
// ambiguity finding to the original phrase, not to a guessed antecedent.
function pronounEdit({before,after}) {
  const tokens=s=>s.match(/[A-Za-z]+(?:-[A-Za-z]+)*|[^\s]/gu)||[];
  const a=tokens(before||''),b=tokens(after);
  let i=0;
  while(i<b.length && a[i]===b[i])i++;
  const n=a.length-b.length+1;
  if(n<1||n>6||!/^(it|they|them|its|their)$/i.test(b[i]||'') ||
     !b.slice(i+1).every((w,j)=>a[i+n+j]===w))return;
  const phrase=a.slice(i,i+n).join(' ');
  if(!/^(?:the|a|an|this|these|those) [a-z][a-z -]*$/i.test(phrase) || !before.includes(phrase))return;
  return {phrase,pronoun:b[i]};
}

// A larger rewrite may still have one unchanged subordinate action.
// Match both the conjunction and its following predicate. Never infer an
// antecedent from proximity when more than one source phrase could match.
function alignedPronoun({before,after}) {
  const parts=[...after.matchAll(/\b(when|after|before|while|until|once|if)\s+(it|they)\s+([a-z-]+)\s+([a-z-]+)\b/gi)];
  if(parts.length!==1 || !before)return;
  const [,link,pronoun,verb,object]=parts[0];
  if(after.match(new RegExp('\\b'+pronoun+'\\b','gi')).length!==1)return;
  const pattern=new RegExp('\\b'+link+'\\s+((?:the|an?) [a-z-]+(?: [a-z-]+){0,2}?)\\s+'+verb+'\\s+'+object+'\\b','gi');
  const sources=[...before.matchAll(pattern)];
  if(sources.length!==1 || /\b(?:and|or|of|in|not|never)\b/i.test(sources[0][1]))return;
  return {phrase:sources[0][1],pronoun};
}

// Restrict automatic merging to the same anchor with a common correction.
// Keep separate comments whenever two different technical issues might be lost.
export function consolidateIssues(issues,input,locale) {
  const change=input && (pronounEdit(input)||alignedPronoun(input));
  const kept=[];
  const priority={M:4,T:3,C:2,S:1};
  const rank=item=>(item.state==='issue' && item.severity==='major'?10:0)+(priority[item.rule]||5);
  const normalize=s=>s.replace(/\s+/g,' ').trim();
  const replacements=s=>Array.from(s.matchAll(/[“"]([^”"]{5,})[”"]/g),m=>m[1]);
  for (let item of issues) {
    if(change && item.source==='after' && ['C','M','S'].includes(item.rule) &&
       new RegExp('\\b'+change.pronoun+'\\b','i').test(item.quote) &&
       (/指代|代词|先行词|pronoun|antecedent|referent/i.test(item.reason)||item.quote===change.pronoun)) {
      const {pronoun,phrase}=change;
      item={...item,rule:'C',state:'uncertain',
        reason:locale==='en'?'The draft replaces “'+phrase+'” with “'+pronoun+'”. Check the referent.':
          '原文的“'+phrase+'”被换成了“'+pronoun+'”，读者可能难以确定指代。',
        suggestion:locale==='en'?'If the referent is unclear, restore “'+phrase+'” in place of “'+pronoun+'”.':
          '如指代不清，将“'+pronoun+'”明确写回原文的“'+phrase+'”。'};
    }
    const index=kept.findIndex(other=>{
      if(item.source!==other.source || !(item.quote.includes(other.quote)||other.quote.includes(item.quote)))return false;
      if(normalize(other.suggestion)===normalize(item.suggestion)){
        // "Check the claim" can be advice about two unrelated errors.
        // Keep distinct paragraph diagnoses available for separate approval.
        if([other.rule,item.rule].includes('P'))return other.quote===item.quote && normalize(other.reason)===normalize(item.reason);
        return true;
      }
      if(![item.rule,other.rule].includes('S')||![item.rule,other.rule].every(r=>priority[r]))return false;
      if([item.rule,other.rule].includes('C') && item.quote===other.quote)return true;
      const changes=replacements(item.suggestion).filter(x=>!item.quote.includes(x));
      return changes.some(x=>replacements(other.suggestion).includes(x)&&!other.quote.includes(x));
    });
    if(index===-1){kept.push(item);continue;}
    const other=kept[index];
    const primary=rank(item)>rank(other)?item:other;
    kept[index]={...primary,also:[...new Set([...(other.also||[]),other.rule,item.rule])].filter(r=>r!==primary.rule)};
  }
  return kept;
}
