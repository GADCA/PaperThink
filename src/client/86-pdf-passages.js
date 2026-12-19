// Turn nearby PDF.js text runs into lines, retaining their exact DOM offsets.
// A paragraph estimate is only a user-selectable alternative to the original range.
function paragraphBreak(prev,next) {
  const size=Math.max(prev.height,next.height);
  if(next.y-prev.y>size*1.86 || next.y-prev.y<size*.45)return true;
  if(Math.max(prev.x,next.x)>Math.min(prev.right,next.right)+size*.2)return true;
  if(Math.max(prev.height,next.height)>Math.min(prev.height,next.height)*1.35)return true;
  const indent=next.x-prev.x;
  return indent>size*.78 || /^[（(](?:\d+|[ivxlcdm]+|[a-z])[）)]\s/i.test(next.str) ||
    (/[.?!。！？][”’"')\]]*$/.test(prev.str.trim()) && next.right-prev.right>size*2);
}
function sentenceBounds(text,start,end){
  while(start<end&&/\s/.test(text[start]))start++;
  while(end>start&&/\s/.test(text[end-1]))end--;
  let left=0,right=text.length;
  for(const match of text.matchAll(/[.?!。？！]+[”’"')）\]]*/gu)){
    const pos=match.index,after=pos+match[0].length;
    if(text[pos]==='.'){
      if(/\d/.test(text[pos-1])&&/\d/.test(text[pos+1]))continue;
      if(/[a-z]/i.test(text[pos-1])&&/[a-z]/i.test(text[pos+1]))continue;
      const prefix=text.slice(Math.max(0,pos-14),pos);
      if(/\b(?:e\.g|i\.e|figs?|eqs?|refs?|no|dr|prof|mr|mrs|sec|vol|vs|al|approx|pp?)$/i.test(prefix)||
         /(?:^|\s)[A-Z]$/u.test(prefix)&&/^\s[A-Z][a-z]/.test(text.slice(after)))continue;
    }
    if(after<=start)left=after;
    else if(after>=end){right=after;break;}
  }
  while(left<start&&/\s/.test(text[left]))left++;
  return [left,right];
}
PR.pdfPassageChoices=function(range,rotation,read) {
  const a=range.startContainer,b=range.endContainer;
  const layer=a.parentElement?.closest('.pr-pdf-text');
  if(!layer||!layer.contains(b)||a.nodeType!==3||b.nodeType!==3)return {};
  const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);
  const lines=[];
  let first,last;
  for(let node;(node=walker.nextNode());){
    const rect=node.parentElement.getBoundingClientRect();
    if(!rect.height||!rect.width)continue;
    const [x,y,right,height]=rotation===90?[rect.top,-rect.right,rect.bottom,rect.width]:
      rotation===180?[-rect.right,-rect.bottom,-rect.left,rect.height]:
      rotation===270?[-rect.bottom,rect.left,-rect.top,rect.width]:[rect.left,rect.top,rect.right,rect.height];
    let line=lines.at(-1);
    const size=Math.max(line?.height||0,height);
    if(!line||Math.abs(y-line.y)>size*.55||x-line.right>size*2||line.x-x>size*2){
      line={x,y,right,height,runs:[],str:''};
      lines.push(line);
    }
    const run={node,x,right};
    if(node===a)first=lines.length-1;
    if(node===b)last=lines.length-1;
    line.runs.push(run);line.str+=node.data;
    line.right=Math.max(line.right,right);
  }
  if(first==null||last==null||first>last)return {};
  for(let i=first;i<last;i++)if(paragraphBreak(lines[i],lines[i+1]))return {};
  while(first>0&&!paragraphBreak(lines[first-1],lines[first]))first--;
  while(last+1<lines.length&&!paragraphBreak(lines[last],lines[last+1]))last++;
  let str='',start,end;
  const runs=[];
  for(const line of lines.slice(first,last+1)){
    let prev;
    for(const run of line.runs){
      const s=run.node.data;
      if(!prev && /[a-z]-$/i.test(str)&&/^[a-z]/.test(s))str=str.slice(0,-1);
      else if(str&&(!prev||run.x-prev.right>line.height*.14)&&!/\s$/.test(str)&&!/^\s/.test(s)&&
        !(/\p{Script=Han}$/u.test(str)&&/^\p{Script=Han}/u.test(s)))str+=' ';
      if(run.node===a)start=str.length+range.startOffset;
      if(run.node===b)end=str.length+range.endOffset;
      runs.push({node:run.node,offset:str.length});
      str+=s;prev=run;
    }
  }
  function extract(left,right) {
    const quote=str.slice(left,right).replace(/\s+/g,' ').trim();
    if(!quote || quote.length>4000)return;
    const head=runs.findLast(r=>r.offset<=left),tail=runs.findLast(r=>r.offset<right);
    if(!head||!tail)return;
    const r=document.createRange();
    r.setStart(head.node,Math.min(left-head.offset,head.node.length));
    r.setEnd(tail.node,Math.min(right-tail.offset,tail.node.length));
    const part=read(r,quote);
    if(part&&part.boxes.length<=1000)return part;
  }
  const [left,right]=sentenceBounds(str,start,end);
  const paragraph=extract(0,str.length);
  return {sentence:left===0&&right===str.length?paragraph:extract(left,right),paragraph};
};
