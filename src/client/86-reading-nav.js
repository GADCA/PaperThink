const t=(zh,en)=>PR.lang==='en'?en:zh;
async function embedded(pdf,rows,alive,depth=0) {
  const nodes=[];
  if(depth>12)return nodes;
  for(const row of rows||[]){
    if(!alive())break;
    let page;
    try {
      const dest=typeof row.dest==='string'?await pdf.getDestination(row.dest):row.dest;
      if(dest?.[0]!=null)page=1+(typeof dest[0]==='number'?dest[0]:await pdf.getPageIndex(dest[0]));
    }catch{/* A broken bookmark must not hide its children. */}
    const children=await embedded(pdf,row.items,alive,depth+1);
    if(!(page>0&&page<=pdf.numPages))page=children[0]?.page;
    if(page)nodes.push({title:row.title||String(page),page,children});
  }
  return nodes;
}
function headings(items,page) {
  const lines=[];
  for(const item of items) {
    if(!item.str?.trim())continue;
    const last=lines.at(-1),y=item.transform[5];
    if(last&&Math.abs(y-last.y)<2)last.title+=' '+item.str.trim();
    else lines.push({title:item.str.trim(),y,height:item.height});
  }
  const heights=lines.map(l=>l.height).sort((a,b)=>a-b),body=heights[Math.floor(heights.length/2)]||10;
  const result=[];
  for(const {title,height} of lines) {
    if(title.length>120||title.length<2||/[。;；,，]$/.test(title))continue;
    const section=/^(\d+(?:\.\d+){0,4}|[IVX]{1,6})[.、]?\s+[A-Z\u3400-\u9fff]/.exec(title);
    const sub=/^[A-Z]\.\s+[A-Z]/.test(title);
    const known=/^(?:abstract|introduction|related work|results|discussion|conclusions?|references|acknowledg(?:e)?ments|appendix(?: [A-Z])?|摘要|引言|结论|参考文献|第[一二三四五六七八九十0-9]+[章节])$/i.test(title);
    if(known || section || sub || (height>body*1.16&&height<body*1.8&&title.length<70&&!/[.!?]$/.test(title)))
      result.push({title,page,depth:sub?2:section?section[1].split('.').length:1,children:[]});
  }
  return result;
}
function makeTree(rows) {
  const roots=[],stack=[],seen=new Set();
  for(const row of rows){
    if(seen.has(row.title))continue;
    seen.add(row.title);
    while(stack.length&&stack.at(-1).depth>=row.depth)stack.pop();
    (stack.at(-1)?.children||roots).push(row);
    stack.push(row);
  }
  return roots;
}
PR.ReadingNav=function ReadingNav({pdf,title,go,panel,setPanel,setMark,page,items,jump}) {
  const [tree,setTree]=React.useState([]),[fold,setFold]=React.useState({}),[message,setMessage]=React.useState('');
  const [query,setQuery]=React.useState(''),[results,setResults]=React.useState([]),[status,setStatus]=React.useState('');
  const [width,setWidth]=React.useState(()=>Number(PR.loadPrefs().pdfNavWidth)||310);
  const searching=panel==='find';
  React.useEffect(()=>{
    if(searching||tree.length)return;
    let live=true;
    (async()=>{
      setMessage(t('正在读取目录…','Reading outline…'));
      const nodes=await embedded(pdf,await pdf.getOutline().catch(()=>null),()=>live);
      if(!live)return;
      if(nodes.length){setTree(nodes);setMessage('');return;}
      const found=[],pages=[];
      for(let n=1;live&&n<=pdf.numPages;n++) {
        setMessage(t('识别章节 ','Finding headings ')+n+' / '+pdf.numPages);
        const content=await pdf.getPage(n).then(p=>p.getTextContent()).catch(()=>null);
        if(!live)return;
        const lines=content?.items||[];
        found.push(...headings(lines,n));
        const label=lines.find(i=>i.str?.trim().length>=6)?.str.trim().slice(0,65);
        pages.push({title:label||t('第 '+n+' 页','Page '+n),page:n,children:[]});
      }
      if(!live)return;
      const list=makeTree(found);
      setTree(list.length?list:pages);
      setMessage(list.length?t('根据版面识别 · 点击标题跳转','Detected headings · Click to jump'):t('未识别出章节，按页显示','Showing pages instead of headings'));
    })().catch(()=>{if(live)setMessage(t('目录读取失败','Cannot load outline'));});
    return ()=>{live=false;};
  },[pdf,searching,tree.length]);
  React.useEffect(()=>()=>setMark(null),[setMark]);
  React.useEffect(()=>{
    setResults([]);setStatus('');setMark(null);
    const term=query.trim().toLowerCase();
    if(!term||!searching)return;
    let live=true;
    const timer=setTimeout(async()=>{
      const hits=[];
      try{
        for(let n=1;live&&n<=pdf.numPages&&hits.length<300;n++){
          setStatus(n+' / '+pdf.numPages);
          const data=await (await pdf.getPage(n)).getTextContent();
          const {text}=PR.pdfPageText(data.items),lower=text.toLowerCase();
          for(let pos=lower.indexOf(term);pos>=0&&hits.length<300;pos=lower.indexOf(term,pos+term.length)){
            hits.push({page:n,start:pos,end:pos+term.length,sample:text.slice(Math.max(0,pos-24),pos+term.length+36)});
          }
          if(live&&n%10===0)setResults([...hits]);
        }
        if(live){setResults(hits);setStatus((hits.length===300?'≥ ':'')+hits.length+t(' 处匹配',' matches'));}
      }catch{if(live)setStatus(t('查找中断，请重试。','Search interrupted. Try again.'));}
    },240);
    return ()=>{live=false;clearTimeout(timer);};
  },[query,searching,pdf]);
  const all=[];
  function index(nodes){for(const node of nodes){all.push(node);index(node.children);}}
  index(tree);
  const current=all.findLast(n=>n.page<=page);
  const groups=new Map();
  for(const item of items){
    const owner=all.findLast(n=>n.page<=item.boxes[0][0])||all[0];
    if(!groups.has(owner))groups.set(owner,[]);
    groups.get(owner).push(item);
  }
  const isMap=panel==='map';
  function draw(node,key,depth,branch) {
    const root=!depth;
    const match=depth===1&&/^(\d{1,3})[.、]?\s+(.+)$/.exec(node.title);
    const notes=groups.get(node)||[];
    const canFold=node.children.length||notes.length;
    const expanded=!fold[key];
    return h('div',{className:'wp-node',key,'data-root':root,'data-chapter':depth===1,'data-branch':branch%4},
      h('div',{className:'wp-card','data-current':!root&&node===current},h('div',{className:'wp-row'},
        !root&&h('button',{className:'wp-anchor',onClick:()=>go(node.page),title:t('跳到原文','Go to page')},depth===1?String(match?match[1]:branch+1).padStart(2,'0'):h('span',{className:'wp-dot'})),
        h('button',{className:'wp-title',onClick:()=>go(node.page)},match?match[2]:node.title),
        !root&&h('small',null,'p. '+node.page),
        !!canFold&&h('button',{className:'pm-fold','aria-expanded':expanded,'aria-label':t('折叠或展开','Expand or collapse'),onClick:()=>setFold({...fold,[key]:expanded})},expanded?'⌄':'›')),
        expanded&&isMap&&notes.length>0&&h('div',{className:'wp-copy'},notes.map(note=>h('button',{key:note.id,onClick:()=>jump(note)},note.note||note.quote)))),
      expanded&&!!node.children.length&&h(isMap?PR.OutlineBranches:'div',isMap?{main:root}:{className:'wp-branch'},
        node.children.map((n,i)=>draw(n,key+'.'+i,depth+1,root?i:branch))));
  }
  return h('aside',{className:'pm-nav',style:{width}},
    h('div',{className:'wp-panel'},
      h('div',{className:'wp-views'},[['toc',t('目录','Contents')],['map',t('导图','Map')],['find',t('查找','Find')]].map(([id,label])=>
        h('button',{key:id,'aria-pressed':panel===id,onClick:()=>setPanel(id)},label)),
        h('button',{'aria-label':t('收起大纲','Hide outline'),onClick:()=>{setPanel('');setMark(null);}},'×')),
      searching?h('div',{className:'pm-find'},
        h('input',{className:'pr-input',type:'search',autoFocus:true,value:query,placeholder:t('在文献中查找','Find in paper'),
          onChange:e=>setQuery(e.target.value),onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();setPanel('');setMark(null);}}}),
        h('small',{role:'status'},status),
        results.map((r,i)=>h('button',{key:i,onClick:()=>{go(r.page);setMark({...r});}},h('small',null,t('第 '+r.page+' 页','Page '+r.page)),r.sample))):
        h(React.Fragment,null,message&&h('small',{className:'pm-tip'},message),
          h('div',{className:'wp-preview'+(isMap?' wp-map':'')},isMap?draw({title,page:1,children:tree},'0',0,0):tree.map((n,i)=>draw(n,'0.'+i,1,i))))),
    h('div',{className:'pm-split',onPointerDown:e=>e.target.setPointerCapture(e.pointerId),
      onPointerMove:e=>{if(e.target.hasPointerCapture(e.pointerId))setWidth(Math.min(720,Math.max(225,e.clientX-e.currentTarget.parentElement.getBoundingClientRect().left)));},
      onPointerUp:()=>PR.getActions().setPref('pdfNavWidth',width)}));
};
PR.cssParts.push(`
.pm-nav{display:flex;position:relative;flex:none;min-height:0;max-width:48%;border-right:var(--lib-line)}
.pm-nav .wp-panel{min-width:0}
.pm-nav .wp-views button:last-child{flex:0;padding-inline:9px}
.pm-nav .wp-preview small,.pm-nav .pm-tip,.pm-find small{font-size:12px;color:var(--lib-muted)}
.pm-nav .pm-tip{padding:5px 16px}
.pm-nav .wp-copy button,.pm-find button:not(.pr-btn){display:block;line-height:1.5;text-align:left;width:100%;padding:7px;overflow-wrap:anywhere}
.pm-nav .wp-copy button:hover,.pm-find button:hover{color:var(--lib-blue);background:var(--lib-soft)}
.pm-nav .wp-copy button{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.pm-nav .pm-fold:not(.pr-btn){padding:0 4px;font-weight:bold}
.pm-nav .wp-panel .wp-title{text-align:start;overflow-wrap:anywhere}
.pm-split{width:7px;position:absolute;inset-block:0;right:-4px;z-index:2;cursor:col-resize;touch-action:none}
.pm-split:hover{background:var(--lib-soft)}
.pm-find{padding:12px;overflow:auto}
.pm-find input{width:100%}
.pm-find small{display:block;margin:6px 0}
@media(max-width:850px){.pm-nav{position:absolute;inset:0 auto 0 0;max-width:88%;z-index:3;box-shadow:3px 0 18px #0001}}
`);
