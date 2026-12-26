// PaperRead annotations use page-relative coordinates before the reader's rotation.
const tr=(zh,en)=>PR.lang==='en'?en:zh;
const palette={yellow:'#ffcc41',mint:'#30ce9d',blue:'#65acff',rose:'#ff829e'};
function rotate([x,y,r,b],angle) {
  if (angle===90) return [1-b,x,1-y,r];
  if (angle===180) return [1-r,1-b,1-x,1-y];
  if (angle===270) return [y,1-r,b,1-x];
  return [x,y,r,b];
}
function selected(root,rotation,range,raw) {
  const layers=[range.startContainer,range.endContainer].map(n=>(n.nodeType===1?n:n.parentElement)?.closest('.pr-pdf-text'));
  if (!layers.every(el=>el && root.contains(el))) return;
  const quote=raw.replace(/-\r?\n(?=[a-z])/g,'').replace(/\s+/g,' ').trim();
  if (!quote) return;
  const boxes=[];
  const clamp=n=>Math.min(1,Math.max(0,n));
  for (const layer of root.querySelectorAll('.pr-pdf-text')) {
    if (!range.intersectsNode(layer)) continue;
    const page=layer.closest('[data-pdf-page]');
    const rect=page.getBoundingClientRect();
    // Read only glyph runs. The range can include whole page containers across a page break.
    const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);
    for(let node; (node=walker.nextNode());) {
      if(!range.intersectsNode(node)) continue;
      const part=document.createRange();
      part.setStart(node,node===range.startContainer?range.startOffset:0);
      part.setEnd(node,node===range.endContainer?range.endOffset:node.length);
      for (const box of part.getClientRects()) {
        if(box.width<0.5 || box.height<0.5) continue;
        const coords=rotate([(box.left-rect.left)/rect.width,(box.top-rect.top)/rect.height,
          (box.right-rect.left)/rect.width,(box.bottom-rect.top)/rect.height].map(clamp),360-rotation);
        if(coords[2]>coords[0] && coords[3]>coords[1]) boxes.push([Number(page.dataset.pdfPage),...coords]);
      }
    }
  }
  if (!boxes.length) return;
  // Stop at a column/paragraph jump. PDF.js uses absolute spans and <br>, so
  // concatenating textContent would silently join a running header to the sentence.
  const flank=before=>{
    const layer=before?layers[0]:layers[1];
    const edge=before?range.startContainer:range.endContainer;
    if(edge.nodeType!==Node.TEXT_NODE)return '';
    const walk=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);
    walk.currentNode=edge;
    let text=before?edge.data.slice(0,range.startOffset):edge.data.slice(range.endOffset);
    let prev=edge.parentElement;
    const vertical=Number(layer.dataset.mainRotation)%180===90;
    while(text.length<240){
      const node=before?walk.previousNode():walk.nextNode();
      if(!node)break;
      const span=node.parentElement;
      const a=prev.getBoundingClientRect(),b=span.getBoundingClientRect();
      const height=vertical?Math.max(a.width,b.width):Math.max(a.height,b.height);
      const delta=vertical?Math.abs(a.left-b.left):Math.abs(a.top-b.top);
      const gap=vertical?Math.max(a.top-b.bottom,b.top-a.bottom):Math.max(a.left-b.right,b.left-a.right);
      if(delta>height*1.85 || (delta<height*.5 && gap>height*2))break;
      const join=delta>height*.55||gap>height*.14?' ':'';
      text=before?node.data+join+text:text+join+node.data;
      prev=span;
    }
    return (before?text.slice(-240):text.slice(0,240)).replace(/\s+/g,' ');
  };
  return {quote,boxes,kind:'highlight',color:'yellow',note:'',before:flank(true),after:flank(false)};
}
// The text below a PDF highlight is not normally stored in its Contents field.
// Match rendered character centres to its quads without changing the user's selection.
function embeddedQuote(layer,sheet,item,rotation){
  const r=sheet.getBoundingClientRect();
  const boxes=item.boxes.map(box=>{
    const [x,y,right,bottom]=rotate(box.slice(1),rotation);
    return [r.left+x*r.width,r.top+y*r.height,r.left+right*r.width,r.top+bottom*r.height];
  });
  const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT),range=document.createRange();
  let result='',prev=null;
  for(let node;(node=walker.nextNode());){
    const rect=node.parentElement.getBoundingClientRect();
    const hits=boxes.filter(([l,t,x,y])=>rect.right>l&&rect.left<x&&rect.bottom>t&&rect.top<y);
    if(!hits.length)continue;
    let i=0;
    for(const char of node.data){
      range.setStart(node,i);i+=char.length;range.setEnd(node,i);
      const p=range.getBoundingClientRect(),cx=p.left+p.width/2,cy=p.top+p.height/2;
      const hit=hits.find(([l,t,x,y])=>cx>=l&&cx<=x&&cy>=t&&cy<=y);
      if(!hit)continue;
      if(prev&&hit!==prev)result+=' ';
      result+=char;prev=hit;
      if(result.length>=4000)return result;
    }
  }
  return result.replace(/\s+/g,' ').trim();
}
PR.PdfMarks=function PdfMarks({annotations,rotation}) {
  return h('div',{className:'pm-layer','aria-hidden':true},annotations.map(({item,box,rendered},i)=>{
    const [x,y,r,b]=rotate(box,rotation);
    const edge=['borderBottom','borderLeft','borderTop','borderRight'][rotation/90];
    if(item.type==='Text')return h('i',{key:i,'data-id':item.id,className:'pm-pin',style:{left:x*100+'%',top:y*100+'%'}},'…');
    return h('i',{key:i,'data-id':item.id,'data-area':item.scope==='area',style:{visibility:rendered?'hidden':undefined,left:x*100+'%',top:y*100+'%',width:(r-x)*100+'%',height:(b-y)*100+'%',
      ...(item.scope==='area'?{border:'2px solid '+palette[item.color],background:palette[item.color]+'20'}:item.kind==='underline'?{[edge]:'2px solid '+palette[item.color]}:{background:palette[item.color],opacity:.49})}});
  }));
};
PR.PdfReading=function PdfReading({token,title,bilingual,areaMode,setAreaMode,leaveRef,showNotes,openNotes,closeNotes,go,panel,setPanel,setMark,page,study,studyPage,setStudyPage,closeStudy,...viewer}) {
  const [pdf,setPdf]=React.useState(null);
  const lastPanel=React.useRef('toc');
  if(panel)lastPanel.current=panel;
  function split(right){
    const key=right?'pdfNotesWidth':'pdfNavWidth', prop=right?'--pm-notes':'--pm-nav';
    const min=right?240:225, fallback=right?0:310;
    const clamp=v=>Math.max(min,Math.min(720,v));
    const live=v=>root.current?.style.setProperty(prop,v?clamp(v)+'px':'');
    const save=v=>{live(v);PR.getActions().setPref(key,v);};
    return h(PR.PanelDivider,{invert:right,title:PR.t('toolbar.dragHint'),minimum:()=>min,
      folded:right?!showNotes:!panel,
      measure:()=>root.current.querySelector(right?'.pm-notes':'.pm-nav').offsetWidth,
      previewProperty:prop,onLive:live,onCommit:v=>save(clamp(v)),onReset:()=>save(fallback),
      maximum:w=>Math.min(720,w*(window.innerWidth<=(right?760:850) ? .88 : .48)),
      onFold:folded=>{
        if(right){if(folded)closeNotes();else openNotes();}
        else setPanel(folded?'':lastPanel.current);
      }});
  }
  const sizes=React.useMemo(()=>{
    const prefs=PR.loadPrefs();
    return {'--pm-nav':(Number(prefs.pdfNavWidth)||310)+'px',
      '--pm-notes':prefs.pdfNotesWidth?Number(prefs.pdfNotesWidth)+'px':undefined};
  },[]);
  const root=React.useRef(null), popup=React.useRef(null);
  const [native,setNative]=React.useState({embedded:[],external:[],locked:true});
  const [sync,setSync]=React.useState(false),[generation,reload]=React.useState(0);
  const [local,setItems]=React.useState([]);
  const items=React.useMemo(()=>[...local,...native.external],[local,native]);
  const pendingWrite=local.length!==native.embedded.length||local.some(m=>!native.embedded.some(n=>m.id===n.id&&n.note===m.note&&n.color===m.color&&n.kind===m.kind));
  const [focus,setFocus]=React.useState(null);
  const [busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
  const [confirm,setConfirm]=React.useState('');
  const [query,setQuery]=React.useState(''),[filter,setFilter]=React.useState('all');
  const drag=React.useRef(null),outline=React.useRef(null);
  const editing=focus?.mode==='edit';
  const original=editing&&items.find(m=>m.id===focus.item.id);
  const dirty=editing&&(focus.item.note!==(original?.note||'')||original&&
    (focus.item.kind!==original.kind||focus.item.color!==original.color));
  const [color,setColor]=React.useState('yellow');
  const request=(op,data={})=>PR.api.call('library',{...data,action:'pdfMarks',token,op});
  React.useEffect(()=>{
    let alive=true;
    request('inspect').then(snapshot=>{if(alive){setNative(snapshot);setItems(snapshot.items);}},e=>{if(alive)setError(PR.api.errText(e));});
    return ()=>{alive=false;};
  },[token]);
  React.useEffect(()=>{
    const el=root.current;
    const relevant=native.external.filter(m=>!m.snippet&&['Highlight','Underline','StrikeOut','Squiggly'].includes(m.type));
    if(!relevant.length)return;
    const scan=layer=>{
      const sheet=layer.closest('[data-pdf-page]');
      if(!sheet)return;
      const matches=new Map();
      for(const m of relevant)if(m.boxes[0][0]===Number(sheet.dataset.pdfPage)){
        const text=embeddedQuote(layer,sheet,m,viewer.rotation);
        if(text)matches.set(m.id,text);
      }
      if(matches.size)setNative(prev=>({...prev,external:prev.external.map(m=>matches.has(m.id)?{...m,snippet:matches.get(m.id)}:m)}));
    };
    const listener=e=>scan(e.target);
    el.addEventListener('pt-text-ready',listener);
    el.querySelectorAll('.pr-pdf-text').forEach(scan);
    return ()=>el.removeEventListener('pt-text-ready',listener);
  },[native.external,viewer.rotation]);
  async function embed(rows=local,fromEditor=false){
    if(!fromEditor&&(busy||protect()))return;
    setBusy(true);
    try{
      const result=await request('embed',{confirm:true,versions:rows.map(m=>[m.id,m.revision])});
      close();setSync(false);
      setNative({...native,embedded:rows});
      reload(n=>n+1);
      PR.getActions().toast(tr('已写入 PDF，原件备份于 ','PDF saved. Backup at ')+result.backup,'success');
    }catch(e){if(fromEditor)close();setError(PR.api.errText(e));}finally{setBusy(false);}
  }
  const annotations=React.useMemo(()=>{
    const pages=new Map();
    const shown=editing?[...items.filter(m=>m.id!==focus.item.id),focus.item]:items;
    for(const item of shown) for(const [page,...box] of item.boxes) {
      if(!pages.has(page))pages.set(page,[]);
      pages.get(page).push({item,box,rendered:item.external||native.embedded.some(m=>m.id===item.id)});
    }
    return pages;
  },[items,native.embedded,editing,focus?.item.boxes,focus?.item.kind,focus?.item.color]);
  function close() { setFocus(null);setError('');setConfirm(''); }
  function protect() {
    if(busy)return true;
    if(!dirty)return false;
    setConfirm('discard');
    return true;
  }
  React.useLayoutEffect(()=>{
    leaveRef.current=protect;
    const unload=e=>{e.preventDefault();e.returnValue='';};
    if(dirty||busy)window.addEventListener('beforeunload',unload);
    return ()=>{leaveRef.current=null;window.removeEventListener('beforeunload',unload);};
  },[dirty,busy,leaveRef]);
  React.useEffect(()=>{
    if(!areaMode)return;
    close();
    window.getSelection()?.removeAllRanges();
    const esc=e=>{
      if(e.key==='Escape'&&!document.querySelector('.pr-modal-mask')){
        e.preventDefault();e.stopPropagation();cancelDrag();setAreaMode(false);
      }
    };
    document.addEventListener('keydown',esc,true);
    return ()=>{cancelDrag();document.removeEventListener('keydown',esc,true);};
  },[areaMode]);
  React.useEffect(()=>{
    if(!focus) return;
    function escape(e) {
      if(e.key==='Escape' && !e.isComposing && !document.querySelector('.pr-modal-mask')) {e.preventDefault();e.stopPropagation();if(confirm)setConfirm('');else if(!protect())close();}
    }
    function outside(e) {
      if(!busy && !popup.current?.contains(e.target) && focus.mode!=='edit')close();
    }
    function dictionary() { if(focus.mode!=='edit')close(); }
    window.addEventListener('pt-terms',dictionary);
    document.addEventListener('keydown',escape,true);
    document.addEventListener('pointerdown',outside,true);
    return ()=>{window.removeEventListener('pt-terms',dictionary);document.removeEventListener('keydown',escape,true);document.removeEventListener('pointerdown',outside,true);};
  },[focus,busy,confirm,dirty]);
  React.useLayoutEffect(()=>{
    const el=popup.current;
    if(!el)return;
    const panel=root.current;
    if(focus.mode==='translation'||editing){
      if(editing){
        el.style.removeProperty('width');
        el.style.removeProperty('max-height');
        el.style.removeProperty('visibility');
      }
      const area=panel.querySelector('.pr-pdf-scroll');
      const last=focus.item.boxes.at(-1)[0];
      const sheet=area.children[last-1];
      if(!sheet)return;
      const boxes=focus.item.boxes.filter(b=>b[0]===last).map(b=>rotate(b.slice(1),viewer.rotation));
      const bottom=Math.max(...boxes.map(b=>b[3])),left=Math.min(...boxes.map(b=>b[0]));
      const top=Math.min(...boxes.map(b=>b[1]));
      const position=(adjust=false)=>{
        const base=panel.getBoundingClientRect(),view=area.getBoundingClientRect(),r=sheet.getBoundingClientRect();
        el.style.width=Math.max(1,Math.min(focus.item.quote.length<50?410:610,view.width-36,Math.max(320,r.width*.88)))+'px';
        el.style.maxHeight=Math.max(80,Math.min(view.height*.43,view.height-(bottom-top)*r.height-36))+'px';
        el.style.left=Math.max(view.left+10,Math.min(r.left+left*r.width,view.right-el.offsetWidth-20))-base.left+'px';
        let y=r.top+bottom*r.height+8;
        if(editing){
          el.style.maxHeight=Math.max(80,view.height-24)+'px';
          el.style.width=Math.max(1,Math.min(465,view.width-24))+'px';
          const right=Math.max(...boxes.map(b=>b[2]));
          const edge=r.left+right*r.width+14;
          const side=edge+el.offsetWidth<view.right-12?edge:r.left+left*r.width-14-el.offsetWidth;
          const fitsSide=side>=view.left+8;
          el.style.left=(fitsSide?side:Math.max(view.left+10,Math.min(r.left+left*r.width,view.right-el.offsetWidth-14)))-base.left+'px';
          if(fitsSide)y=r.top+top*r.height;
          else if(y+el.offsetHeight>view.bottom&&r.top+top*r.height-el.offsetHeight>view.top+12)y=r.top+top*r.height-el.offsetHeight-10;
          else if(adjust&&y+el.offsetHeight>view.bottom&&el.offsetHeight+(bottom-top)*r.height<view.height-30){
            area.scrollTop+=y+el.offsetHeight-view.bottom+12;
            y=sheet.getBoundingClientRect().top+bottom*r.height+8;
          }
          el.style.top=Math.max(8,Math.min(y-base.top,panel.clientHeight-el.offsetHeight-10))+'px';
          return;
        }
        if(adjust){
          const delta=Math.ceil(y+el.offsetHeight+14-view.bottom);
          if(delta>0){
            area.scrollTop+=delta;
            y=sheet.getBoundingClientRect().top+bottom*r.height+8;
          }
        }
        el.style.top=y-base.top+'px';
        el.style.visibility=y<view.top||y>view.bottom?'hidden':'visible';
      };
      const follow=()=>position(false);
      area.style.paddingBottom=Math.ceil(area.clientHeight*.5+32)+'px';
      position(true);
      const resize=new ResizeObserver(()=>position(true));
      resize.observe(el);resize.observe(sheet);
      area.addEventListener('scroll',follow);
      return ()=>{resize.disconnect();area.removeEventListener('scroll',follow);area.style.paddingBottom='';};
    }
    for(const key of ['visibility','width','max-height'])el.style.removeProperty(key);
    const {x,y}=focus;
    el.style.left=Math.max(8,Math.min(x-el.offsetWidth/2,panel.clientWidth-el.offsetWidth-8))+'px';
    el.style.top=Math.max(8,y+el.offsetHeight+18>panel.clientHeight?y-el.offsetHeight-12:y+12)+'px';
  },[focus?.mode,focus?.item.boxes,viewer.rotation]);
  React.useEffect(()=>{if(focus?.mode==='translation')close();},[bilingual]);
  React.useEffect(()=>{if(study&&!dirty)close();},[study]);
  async function save(item,op=item.id?'edit':'add',writeBack=false) {
    if(busy)return;
    setBusy(true);setSync(false);
    try {
      const saved=await request(op,item);
      setItems(saved);
      window.getSelection()?.removeAllRanges();
      if(writeBack)await embed(saved,true);
      else close();
    }catch(e){setError(PR.api.errText(e));}
    finally{setBusy(false);}
  }
  function cancelDrag(){
    drag.current=null;
    if(outline.current)outline.current.hidden=true;
  }
  function startArea(e){
    const sheet=e.target.closest('.pm-stage .pr-pdf-page');
    if(!sheet||!areaMode||busy||e.button!==0)return;
    e.preventDefault();
    root.current.setPointerCapture(e.pointerId);
    const rect=sheet.getBoundingClientRect();
    drag.current={sheet,x:e.clientX-rect.left,y:e.clientY-rect.top,id:e.pointerId};
  }
  function moveArea(e){
    const d=drag.current;
    if(d?.id!==e.pointerId)return;
    const r=d.sheet.getBoundingClientRect(),base=root.current.getBoundingClientRect();
    const x=Math.max(0,Math.min(r.width,e.clientX-r.left)),y=Math.max(0,Math.min(r.height,e.clientY-r.top));
    const l=Math.min(d.x,x),t=Math.min(d.y,y),w=Math.abs(x-d.x),h=Math.abs(y-d.y);
    outline.current.hidden=false;
    Object.assign(outline.current.style,{left:r.left-base.left+l+'px',top:r.top-base.top+t+'px',width:w+'px',height:h+'px'});
    if(w<6||h<6)return;
    return [Number(d.sheet.dataset.pdfPage),...rotate([l/r.width,t/r.height,(l+w)/r.width,(t+h)/r.height],360-viewer.rotation)];
  }
  function pick(e) {
    if(areaMode){
      if(!drag.current)return;
      const box=moveArea(e);
      cancelDrag();
      if(!box)return;
      setAreaMode(false);
      setFocus({mode:'edit',item:{scope:'area',boxes:[box],quote:tr('区域批注','Area note'),kind:'highlight',color,note:''}});
      return;
    }
    if(busy || focus?.mode==='edit' || !e.target.closest('.pr-pdf-page') || e.button!==0)return;
    const bounds=root.current.getBoundingClientRect();
    const point={x:e.clientX-bounds.left,y:e.clientY-bounds.top};
    const sel=window.getSelection();
    const range=sel?.rangeCount&&!sel.isCollapsed?sel.getRangeAt(0):null;
    const selection=range&&selected(root.current,viewer.rotation,range,sel.toString());
    if(selection) {
      if(selection.quote.length>4000 || selection.boxes.length>1000) {
        setError(tr('选段太长，请分段操作。','Please select a shorter passage.'));return;
      }
      const end=window.getSelection().getRangeAt(0).getBoundingClientRect();
      if(end.height<80) point.y=end.bottom-bounds.top;
      const choices={selection};
      // The page may be replaced during a zoom. Keep the manual range usable.
      try { Object.assign(choices,PR.pdfPassageChoices(range,viewer.rotation,(r,text)=>selected(root.current,viewer.rotation,r,text))); }
      catch(e) { if(!(e instanceof DOMException))throw e; }
      const next={...point,choices,item:{...selection,scope:'selection',color},mode:'pick'};
      if(bilingual)translate(next);
      else setFocus(next);
      return;
    }
    const hit=Array.from(e.target.closest('.pr-pdf-page').querySelectorAll('.pm-layer i')).reverse().sort((a,b)=>Number(a.dataset.area==='true')-Number(b.dataset.area==='true')).find(el=>{
      const r=el.getBoundingClientRect();
      return e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
    });
    const item=items.find(m=>m.id===hit?.dataset.id);
    setFocus(item?{...point,item,mode:'edit'}:null);
  }
  function jump(item) {
    if (protect()) return;
    setConfirm('');setAreaMode(false);
    if(study)closeStudy();
    const [page,...box]=item.boxes[0];
    go(page);
    const area=root.current.querySelector('.pr-pdf-scroll'), sheet=area.children[page-1];
    if(!sheet)return;
    const [x,y]=rotate(box,viewer.rotation);
    area.scrollTop=sheet.offsetTop+y*sheet.offsetHeight-area.clientHeight*.32;
    if(area.scrollWidth>area.clientWidth)area.scrollLeft=sheet.offsetLeft+x*sheet.offsetWidth-area.clientWidth*.35;
    const r=sheet.getBoundingClientRect(),base=root.current.getBoundingClientRect();
    setFocus({item,mode:'edit',x:r.left-base.left+x*r.width,y:r.top-base.top+y*r.height});
  }
  function translate(source){
    setFocus({...source,mode:'translation',loading:true,zh:'',failed:'',request:{}});
  }
  const pending=focus?.mode==='translation'?focus.request:null;
  React.useEffect(()=>{
    if(!pending)return;
    const controller=new AbortController();
    const apply=fields=>setFocus(prev=>prev?.request===pending?{...prev,...fields,loading:false}:prev);
    const timer=setTimeout(async()=>{
      try{
        const {zh}=await PR.api.call('translateSelection',{text:focus.item.quote,context:title,
          researchField:PR.loadPrefs().translationResearchField||''},{timeout:120000,signal:controller.signal});
        if(!zh)throw Error(tr('没有收到译文','No translation received'));
        apply({zh});
      }catch(e){if(!controller.signal.aborted)apply({failed:PR.api.errText(e)});}
    },bilingual?250:0);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[pending]);
  const item=focus?.item;
  const button=(text,fn,opts={})=>h('button',{type:'button',disabled:busy,onClick:fn,...opts},text);
  const edit=fields=>{setConfirm('');setFocus({...focus,fromTranslation:focus.fromTranslation&&fields.note===undefined,item:{...item,...fields}});};
  function write(scope=item.scope){
    const target=focus.choices?.[scope]||item;
    const fromTranslation=focus.mode==='translation'||focus.fromTranslation;
    const note=fromTranslation?(scope==='selection'?focus.zh||'':''):item.note;
    window.getSelection()?.removeAllRanges();
    setConfirm('');setError('');
    setFocus({...focus,mode:'edit',request:null,fromTranslation,item:{...target,scope,kind:item.kind,color:item.color,note}});
  }
  const scopes=[['selection',tr('原选','Selection')],['sentence',tr('整句','Sentence')],['paragraph',tr('整段','Paragraph')]];
  const pageLabel=m=>{const a=m.boxes[0][0],b=m.boxes.at(-1)[0];return tr('第 ','p. ')+(a===b?a:a+'–'+b)+tr(' 页','');};
  const scopeName=m=>m.scope==='area'?tr('区域','Area'):scopes.find(([k])=>k===m.scope)?.[1]||tr('选文','Text');
  const shown=items.filter(m=>(filter==='all'||(filter==='note'?m.note:m.kind===filter&&m.scope!=='area'&&(!m.external||['Highlight','Underline'].includes(m.type))))&&
    (m.quote+' '+(m.snippet||'')+' '+m.note+' '+pageLabel(m)).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>a.boxes[0][0]-b.boxes[0][0]||a.boxes[0][2]-b.boxes[0][2]||a.boxes[0][1]-b.boxes[0][1]);
  async function copyNotes(){
    const md=['# '+title,...shown.map(m=>'## '+pageLabel(m)+' · '+scopeName(m)+'\n\n'+
      (m.scope==='area'?'':'> '+(m.snippet||m.quote)+'\n\n')+m.note)].join('\n\n');
    if(await PR.fx.copyText(md,root.current))PR.getActions().toast(tr('已复制当前列表','Copied notes'),'success');
    else setError(tr('无法复制批注','Cannot copy annotations'));
  }
  const excerpt=item && item.scope!=='area' && button(tr('摘录','Collect'),()=>{
    PR.openExpressions({draft:{quote:item.quote,boxes:item.boxes,title,token,
      before:item.before||'',after:item.after||'',note:(item.note||(focus.mode==='translation'?focus.zh:'')||'').slice(0,4000)}});
    if(focus.mode!=='edit')close();
  },{'data-tool':'excerpt',title:tr('收藏到个人表达库','Save to personal expressions')});
  const colors=item && h('div',{className:'pm-colors'},Object.entries(palette).map(([name,shade],i)=>{
    const label=tr(['金黄','薄荷','天蓝','粉红'][i],name);
    return button('',()=>{setColor(name);edit({color:name});},{key:name,title:label,'aria-label':label,'aria-pressed':item.color===name,style:{background:shade}});
  }));
  const kindButtons=item && item.scope!=='area' && ['highlight','underline'].map((kind,i)=>button(i?tr('下划线','Underline'):tr('高亮','Highlight'),
    ()=>focus.mode!=='edit'?save({...item,kind}):edit({kind}),{key:kind,'data-tool':kind,'aria-pressed':focus.mode==='edit'&&kind===item.kind}));
  return h('div',{ref:root,className:'pm-reading',style:sizes,'data-prfx-ignore-selection':'1',onPointerUp:pick,onPointerDown:startArea,onPointerMove:moveArea,onPointerCancel:cancelDrag,
    onLostPointerCapture:cancelDrag,'data-area':areaMode,
    onScrollCapture:e=>{if(e.target.classList.contains('pr-pdf-scroll') && focus?.mode==='pick')close();}},
    pdf && panel && h(PR.ReadingNav,{pdf,title,go,panel,setPanel,setMark,page,items,jump}),
    pdf && split(false),
    h('div',{className:'pm-stage'},
      h(PR.LibraryPages,{...viewer,key:generation,onDocument:setPdf,annotations}),
      study && pdf && h(PR.StudyPage,{key:studyPage,token,title,go,page,studyPage,setStudyPage,count:pdf.numPages,closeStudy})),
    h('div',{ref:outline,hidden:true,className:'pm-region'}),
    areaMode&&h('div',{className:'pm-area-tip'},tr('拖动框选要批注的区域 · Esc 退出','Drag to annotate an area · Esc to cancel')),
    pdf && !study && split(true),
    showNotes && h('aside',{className:'pm-notes'},h('header',null,tr('文中批注','Annotations')+' · '+shown.length,
      h(PR.IconButton,{icon:'copy',disabled:!shown.length,title:tr('复制当前列表为 Markdown','Copy list as Markdown'),onClick:copyNotes}),
      h(PR.IconButton,{icon:'close',title:tr('收起','Close'),onClick:closeNotes})),
      pendingWrite&&h('div',{className:'pm-writeback'},
        h(PR.GuideLink,{to:'pdf.embed'}),
        native.locked?h('small',null,tr('当前 PDF 仅支持本机保存','Local notes only')):
        sync?h(React.Fragment,null,h('p',null,tr('将本机标记和感想写入原文件，已删除的 PaperThink 标记也会移除。其他阅读者或同步服务可能看到批注。写入前会备份原件。','Save notes and deletions to the original after backup. Readers and sync services may see your notes.')),
          button(tr('取消','Cancel'),()=>setSync(false)),button(tr('确认写入','Confirm'),()=>embed())):
        button(tr('将批注写入 PDF','Save annotations to PDF'),()=>{if(!protect())setSync(true);})),
      !!items.length&&h('div',{className:'pm-filters'},h('input',{type:'search',className:'pr-input',value:query,
        placeholder:tr('搜索原文、感想或页码','Search text, notes or pages'),onChange:e=>setQuery(e.target.value)}),
        [['all',tr('全部','All')],['note',tr('感想','Notes')],['highlight',tr('高亮','Highlight')],['underline',tr('划线','Underline')]].map(([id,name])=>
          button(name,()=>setFilter(id),{key:id,'aria-pressed':id===filter}))),
      !items.length && h('p',null,tr('选中文字后点「批注」，可对整句或整段写感想。公式、图片和扫描页可用「框选批注」。','Select text to comment on a sentence or paragraph. Use Area note for scans and figures.')),
      !!items.length&&!shown.length&&h('p',null,tr('没有匹配的批注','No matches')),
      shown.map(m=>
        button(h(React.Fragment,null,h('small',null,pageLabel(m)+' · '+(m.external?(m.snippet?m.quote:tr('原有批注','Embedded')):m.scope==='area'?scopeName(m):(['sentence','paragraph'].includes(m.scope)?scopeName(m)+' · ':'')+(m.kind==='underline'?tr('下划线','Underline'):tr('高亮','Highlight')))),
          m.scope!=='area'&&h('span',null,m.snippet||m.quote),m.note&&h('p',null,m.note)),()=>jump(m),{key:m.id,'aria-current':m.id===item?.id,style:{'--pm-color':palette[m.color]}}))),
    focus && h('div',{className:'pm-popup',role:'dialog',ref:popup,'data-mode':focus.mode,
      onMouseDown:e=>{if(e.target.closest('button'))e.preventDefault();}},
      item.external?h(React.Fragment,null,h('header',null,h('strong',null,item.quote),h('small',null,pageLabel(item)),button('×',close)),
        item.snippet&&h('blockquote',null,item.snippet),
        h('p',null,item.note||tr('此标记没有文字备注。','No comment.')),
        h('small',null,tr('原 PDF 中的批注 · 只读','Embedded annotation · Read only'))):
      focus.mode==='pick'?h('div',{className:'pm-actions'},colors,kindButtons,
        button(tr('批注','Comment'),()=>write(),{'data-tool':'comment'}),
        button(tr('翻译','Translate'),()=>translate(focus),{'data-tool':'translate'}),
        excerpt,item.quote.length<=160&&button(tr('词典','Dictionary'),()=>{close();PR.openTerms(item.quote,true);})):
      focus.mode==='translation'?h(React.Fragment,null,
        h('p',{role:'status'},focus.loading?tr('正在翻译…','Translating…'):focus.failed||focus.zh),
        h('div',{className:'pm-actions'},colors,kindButtons,
          focus.failed&&button(tr('重试','Retry'),()=>translate(focus)),
          button(focus.zh?tr('存为批注','Save as note'):tr('批注','Comment'),()=>write(),{'data-tool':'comment'}),
          excerpt,item.quote.length<=160&&button(tr('词典','Dictionary'),()=>{close();PR.openTerms(item.quote,true);}),
          button('×',close,{'aria-label':tr('关闭','Close')}))):
      h(React.Fragment,null,
        h('header',null,h('strong',null,tr('写感想','Comment')),h('small',null,pageLabel(item)),
          button('×',()=>{if(!protect())close();},{'aria-label':tr('关闭','Close')})),
        focus.choices&&h('div',{className:'pm-scopes'},scopes.map(([key,name])=>
          button(name,()=>write(key),{key,'data-scope':key,'aria-pressed':item.scope===key,disabled:busy||!focus.choices[key]}))),
        item.scope!=='area'&&h('blockquote',{style:{'--pm-color':palette[item.color]}},item.quote),
        h('textarea',{autoFocus:true,disabled:busy,value:item.note,maxLength:4000,placeholder:tr('写下你的理解、疑问或灵感…','Your thoughts, questions or ideas…'),
          onChange:e=>edit({note:e.target.value}),onKeyDown:e=>{
            if(e.nativeEvent.isComposing||busy)return;
            if(PR.matchesShortcut(e,'save')||e.ctrlKey&&e.key==='Enter'){
              e.preventDefault();e.stopPropagation();if(!confirm&&(item.scope!=='area'||item.note.trim()))save(item);
            }
          }}),
        h('div',{className:'pm-actions'},colors,kindButtons,excerpt),
        confirm==='embed'?h('footer',null,h('small',null,tr('备份原件后，将本篇全部本机批注和删除操作写入 PDF，其他阅读者可见。','Back up the original and write all local changes to this PDF. Other readers may see your comments.')),
          button(tr('取消','Cancel'),()=>setConfirm('')),button(tr('确认写入','Confirm'),()=>save(item,undefined,true),{className:'pm-save'})):
        confirm?h('footer',null,h('strong',null,confirm==='remove'?tr('删除这条批注？','Delete this note?'):tr('放弃未保存的修改？','Discard changes?')),
          button(tr('继续编辑','Keep editing'),()=>setConfirm('')),
          button(confirm==='remove'?tr('确认删除','Delete'):tr('放弃','Discard'),()=>confirm==='remove'?save(item,'remove'):close(),{className:'pm-confirm'})):
        h('footer',null,item.id&&button(tr('删除','Delete'),()=>setConfirm('remove'),{className:'pm-remove'}),
          button(tr('取消','Cancel'),()=>{if(!protect())close();}),!native.locked&&button(tr('保存并写入 PDF','Save to PDF'),()=>setConfirm('embed'),{disabled:busy||item.scope==='area'&&!item.note.trim()}),
          button(tr('仅存本机','Save locally'),()=>save(item),{className:'pm-save',disabled:busy||item.scope==='area'&&!item.note.trim()})))),
    error&&h('div',{className:'pm-alert',role:'alert'},error,button('×',()=>setError(''))));
};
PR.cssParts.push(`
.pm-stage{position:relative;display:flex;flex:1;min-width:0;min-height:0}
.pm-reading .pm-popup[data-mode=translation]{padding:12px 16px 7px;overscroll-behavior:contain}
.pm-popup[data-mode=translation] p{font-size:max(16px,1.17em);margin:0 24px 6px 0;line-height:1.68;overflow-wrap:anywhere;user-select:text}
.pm-popup[data-mode=translation] .pm-actions{color:var(--lib-muted);font-size:max(13px,.95em)}
.pm-popup[data-mode=translation] .pm-actions>button:last-child{position:absolute;right:7px;top:7px;font-size:16px}
.pm-reading{display:flex;overflow:hidden;flex:1;position:relative;min-width:0;min-height:0;isolation:isolate}
.pm-reading .pr-pdf-scroll{min-width:0;overflow-anchor:none;background:color-mix(in srgb,var(--lib-sub) 91%,#73849b)}
.pm-reading .pr-pdf-page{box-shadow:0 2px 10px #162b491a}
.pm-layer{position:absolute;inset:0;pointer-events:none;mix-blend-mode:multiply}
.pm-layer .pm-pin{width:19px;height:17px;text-align:center;background:#ffe070;color:#704b05;border:1px solid #b48a18;line-height:10px;font-weight:bold;font-style:normal}
.pm-layer i{position:absolute;border-radius:2px;box-sizing:border-box}
.pm-reading>.pm-nav{width:var(--pm-nav);box-sizing:border-box}
.pm-notes{width:var(--pm-notes,clamp(240px,23%,350px));max-width:48%;overflow:auto;background:var(--lib-bg);padding:18px;border-left:var(--lib-line)}
.pm-notes header,.pm-popup header,.pm-popup footer,.pm-actions,.pm-colors{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.pm-notes header,.pm-popup header{justify-content:space-between;font-weight:650}
.pm-notes>button,.pm-popup button,.pm-alert button{appearance:none;border:none;background:transparent;font:inherit;color:inherit;cursor:pointer}
.pm-notes>button{display:grid;text-align:start;width:100%;padding:13px 9px;gap:6px;border-radius:10px}
.pm-notes>button span,.pm-popup blockquote{border-left:3px solid var(--pm-color,var(--lib-blue));padding-left:10px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;line-height:1.55}
.pm-notes>button small,.pm-popup blockquote,.pm-notes>p{color:var(--lib-muted)}
.pm-notes>button p{margin:0;white-space:pre-wrap}
.pm-popup,.pm-alert{position:absolute;z-index:4;padding:14px;border-radius:15px;box-shadow:0 6px 32px #0f284628,0 0 0 1px #8393b32e;
  background:var(--dsw-alias-bg-overlay);color:var(--lib-ink);max-width:calc(100% - 16px);max-height:calc(100% - 16px);overflow:auto;
  font-size:.94em;box-sizing:border-box;width:360px}
.pm-popup[data-mode=pick]{padding:6px;width:max-content}
.pm-actions{gap:2px}
.pm-colors{gap:8px;padding:5px 12px 5px 7px}
.pm-popup button{padding:6px 9px;border-radius:8px;white-space:nowrap}
.pm-popup button:hover,.pm-popup button[aria-pressed=true],.pm-notes>button:hover{background:var(--lib-soft);color:var(--lib-blue)}
.pm-popup .pm-colors button{width:15px;height:15px;padding:0;border-radius:50%}
.pm-colors button[aria-pressed=true]{outline:1.5px solid var(--lib-muted);outline-offset:2px}
.pm-popup textarea{font:inherit;color:inherit;display:block;resize:vertical;width:100%;box-sizing:border-box;min-height:85px;padding:10px;border:var(--lib-line);border-radius:9px;background:var(--lib-sub)}
.pm-popup footer{justify-content:flex-end;margin-top:10px}
.pm-popup blockquote{margin:12px 0}
.pm-popup p{line-height:1.65;white-space:pre-wrap}
.pm-popup .pm-save{background:#2364db;color:white;padding-inline:16px}
.pm-reading[data-area=true] .pr-pdf-page,.pm-reading[data-area=true] .pr-pdf-page *{cursor:crosshair;user-select:none;touch-action:none}
.pm-region{position:absolute;z-index:3;pointer-events:none;box-sizing:border-box;border:2px solid #397cff;background:#397cff24}
.pm-area-tip{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);pointer-events:none;padding:8px 15px;border-radius:16px;color:white;background:#182335e8}
.pm-popup[data-mode=edit]{padding:16px;overscroll-behavior:contain}
.pm-popup[data-mode=edit] header strong{font-size:1.1em}
.pm-popup[data-mode=edit] header small{margin-right:auto;margin-left:4px;color:var(--lib-muted)}
.pm-popup[data-mode=edit] header button{font-size:1.15em;padding:1px 6px}
.pm-popup[data-mode=edit] blockquote{display:block;max-height:16vh;overflow:auto;overflow-wrap:anywhere;user-select:text;white-space:pre-wrap}
.pm-popup[data-mode=edit] textarea{margin:11px 0 6px;min-height:112px;line-height:1.6;outline-offset:2px;background:color-mix(in srgb,var(--lib-sub) 78%,transparent)}
.pm-popup[data-mode=edit] textarea:focus{outline:1.5px solid var(--lib-blue)}
.pm-popup[data-mode=edit] footer strong{font-weight:540;margin-right:auto}
.pm-popup[data-mode=edit] .pm-confirm{color:var(--dsw-alias-state-error-primary,#c73838)}
.pm-popup button:disabled{opacity:.45;cursor:default}
.pm-scopes,.pm-filters{display:flex;gap:3px;align-items:center;flex-wrap:wrap;margin:12px 0 6px}
.pm-scopes button,.pm-filters button{border:0;background:transparent;padding:5px 11px;border-radius:18px;cursor:pointer;color:var(--lib-muted);font:inherit;font-size:.94em}
.pm-scopes button[aria-pressed=true],.pm-filters button[aria-pressed=true],.pm-notes>button[aria-current=true]{background:var(--lib-soft);color:var(--lib-blue)}
.pm-writeback{font-size:.95em;margin:12px 0;line-height:1.6}
.pm-writeback button{font:inherit;border:0;background:var(--lib-soft);color:var(--lib-blue);cursor:pointer;padding:6px 10px;border-radius:9px;margin-right:5px}
.pm-notes header button:first-of-type{margin-left:auto}
.pm-notes{overflow-wrap:anywhere;flex-shrink:0;box-sizing:border-box}
.pm-notes .pm-filters input{width:100%;flex:0 0 100%;box-sizing:border-box;margin-bottom:5px;padding:7px 10px;font-size:inherit}
.pm-filters button{padding:5px 7px}
.pm-notes>button{border-radius:9px}
.pm-notes>button p{line-height:1.6;overflow-wrap:anywhere}
.pm-popup .pm-remove{margin-right:auto;color:var(--dsw-alias-state-error-primary,#df4242)}
.pm-alert{bottom:16px;left:50%;transform:translateX(-50%);display:flex;justify-content:space-between}
@media(max-width:850px){.pm-reading>.pr-divider[data-divider-side=outline]:not([data-folded]){position:absolute;inset-block:0;left:min(88%,var(--pm-nav));z-index:4}}
@media(max-width:760px){
.pm-reading>.pr-divider[data-divider-side=chat]:not([data-folded]){position:absolute;inset-block:0;right:min(88%,var(--pm-notes,clamp(240px,23%,350px)))}
.pm-notes{max-width:88%;position:absolute;right:0;inset-block:0;z-index:2;box-shadow:-6px 0 20px #0001}}
`);
