// Only explicit collections are shared locally between PaperRead and PaperWrite.
const t=(zh,en)=>PR.lang==='en'?en:zh;
const call=(op,data={})=>PR.api.call('library',{action:'expressions',op,...data},{timeout:90000});
const button=(text,onClick,props={})=>h(PR.Button,{variant:'ghost',size:'sm',onClick,...props},text);
const title=()=>t('个人表达库','Saved expressions');
PR.openExpressions=(detail={})=>window.dispatchEvent(new CustomEvent('pt-expressions',{detail}));

function pages(row){
  const from=row.page||row.boxes[0][0],to=row.endPage||row.boxes.at(-1)[0];
  return t('第 ','p. ')+from+(to!==from?'–'+to:'')+t(' 页','');
}
function passage(row,context){
  return h('blockquote',null,context&&row.before,h('mark',null,row.quote),context&&row.after);
}
function Shelf({initial,close}){
  const [chosen,choose]=React.useState(initial.chosen||[]);
  const [query,setQuery]=React.useState(initial.query||'');
  const [list,setList]=React.useState(null);
  const [start,setStart]=React.useState(0);
  const [revision,refresh]=React.useReducer(n=>n+1,0);
  const results=React.useRef(null);
  const [editor,setEditor]=React.useState(initial.draft||null);
  const [note,setNote]=React.useState(initial.draft?.note||'');
  const [remove,setRemove]=React.useState(false);
  const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState('');
  const [preview,setPreview]=React.useState(null);
  const [discard,setDiscard]=React.useState(false);
  const [expanded,expand]=React.useState('');
  React.useEffect(()=>{
    if(initial.draft)return;
    if(initial.original){show(initial.original);return;}
    let live=true;
    const timer=setTimeout(()=>{
      call('list',{query,start,hint:initial.hint}).then(data=>{
        if(!live)return;
        if(start&&!data.items.length){setStart(Math.max(0,start-30));return;}
        setList(data);
        results.current?.closest('.pr-modal-body')?.scrollTo?.(0,0);
      },e=>{if(live)setError(PR.api.errText(e));});
    },100);
    return ()=>{live=false;clearTimeout(timer);};
  },[query,start,revision]);
  function search(text){
    setQuery(text);setStart(0);setList(null);expand('');setError('');
  }
  function back(){
    if(busy)return;
    if(initial.original){close();return;}
    if(preview){setPreview(null);return;}
    if(editor && note!==editor.note && !discard){setRemove(false);setDiscard(true);return;}
    if(!editor||initial.draft){close();return;}
    setError('');setEditor(null);setDiscard(false);setRemove(false);
  }
  async function perform(fn){
    if(busy)return;
    setBusy(true);setError('');
    try{await fn();}catch(e){setError(PR.api.errText(e));}
    finally{setBusy(false);}
  }
  function save(){
    perform(async()=>{
      if(initial.draft){
        await call('add',{...editor,note});
        close();
        PR.getActions().toast(t('已收藏到个人表达库','Saved to expressions'),'success');
      }else{
        await call(remove?'remove':'edit',{id:editor.id,revision:editor.revision,note});
        setEditor(null);setList(null);setRemove(false);setDiscard(false);refresh();
      }
    });
  }
  function show(row){
    perform(async()=>{
      const {url,boxes}=await call('open',{id:row.id});
      const annotations=new Map();
      for(const [page,...box] of boxes){
        if(!annotations.has(page))annotations.set(page,[]);
        annotations.get(page).push({box,item:{id:row.id,color:'yellow',kind:'highlight'}});
      }
      setPreview({row,url,annotations,mark:{page:row.page,boxTop:boxes[0][2]}});
    });
  }
  async function copy(row,host){
    const origin=[row.authors?.join(', '),row.title,row.detail,pages(row),row.doi].filter(Boolean).join(' · ');
    const ok=await PR.fx.copyText('“'+row.quote+'”\n— '+origin,host);
    if(ok)PR.getActions().toast(t('已复制原文与出处','Copied with source'),'success');
    else setError(t('无法复制，请手动选择文字。','Select and copy the passage manually.'));
  }
  const caption=preview?t('回看原文','Original PDF'):editor?
    (initial.draft?t('收藏到个人表达库','Save to expressions'):t('编辑摘录','Edit excerpt')):title();
  return h(PR.Modal,{open:true,title:caption,guide:'expressions.collect',titleIcon:h(PR.Icon,{name:'quotes',size:20}),
    onClose:back,width:preview?920:editor?590:720,className:'pe-shelf pr-settings-solid'},
    preview?h(React.Fragment,null,
      h('div',{className:'pe-bar'},button(t('← 返回','← Back'),back),h('strong',null,preview.row.title),pages(preview.row)),
      h(PR.LibraryPages,{url:preview.url,annotations:preview.annotations,mark:preview.mark,onPageCount:PR.util.noop})):
    editor?h('div',{className:'pe-editor'},
      h('div',{className:'pe-meta'},editor.title,' · ',pages(editor)),
      passage(editor,true),
      h('label',null,t('我的笔记','My notes'),
        h('textarea',{autoFocus:true,value:note,maxLength:4000,disabled:busy||remove,placeholder:t('写下适用场景、句式或关键词…','Usage, phrasing or keywords…'),
          onChange:e=>{setNote(e.target.value);setDiscard(false);},
          onKeyDown:e=>{if(!discard&&!remove&&e.ctrlKey&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();save();}}})),
      h('p',{className:'pe-meta'},remove?t('只移除这条摘录，保留 PDF 和原批注。','Only the saved excerpt will be removed.'):
        discard?t('放弃尚未保存的笔记？','Discard your unsaved changes?'):
        t('原文片段、上下文和笔记保存在本机，可跨工程查阅。','Saved locally with context and notes, available across projects.')),
      h('div',{className:'pe-bar'},
        editor.id&&!remove&&!discard&&button(t('移除','Remove'),()=>setRemove(true),{className:'pe-danger',disabled:busy}),
        h('span',{className:'pe-space'}),
        button(remove||discard?t('返回编辑','Keep editing'):t('取消','Cancel'),remove||discard?()=>{setRemove(false);setDiscard(false);}:back,{disabled:busy}),
        button(discard?t('放弃','Discard'):remove?t('确认移除','Confirm removal'):editor.id?t('保存','Save'):t('收藏','Collect'),
          discard?back:save,{variant:discard||remove?'danger':'primary',className:'pe-commit',disabled:busy})))
    :initial.original?(!error&&h(PR.Spinner)):h(React.Fragment,null,
      initial.pick&&h('div',{className:'pe-selection'},
        h('div',{className:'pe-meta'},t('按当前批注和写作要求在本机匹配。发送时仅附所选原文、标题和页码。','Ranked locally. Only the selected text, titles and pages go to the model when you send.')),
        chosen.map((item,i)=>button((i+1)+' · '+item.quote.slice(0,32)+' ×',()=>choose(chosen.filter(v=>v!==item)),{key:item.id,title:item.quote})),
        button(t('用于本轮写作','Use this turn')+' · '+chosen.length+'/3',()=>{initial.pick(chosen);close();},{variant:'primary',disabled:!chosen.length||busy})),
      h('div',{className:'pe-bar pe-search',ref:results},h(PR.Icon,{name:'search',size:17}),
        h('input',{value:query,autoFocus:true,disabled:busy,maxLength:250,'aria-label':t('搜索表达库','Search expressions'),
          placeholder:t('搜索原文、笔记、作者或论文…','Search passages, notes, authors or papers…'),onChange:e=>search(e.target.value)}),
        query&&h(PR.IconButton,{icon:'close',title:t('清空搜索','Clear'),onClick:()=>search('')}),
        list&&h('span',null,list.total+t(' 条',' results'))),
      !list&&!error&&h(PR.Spinner),
      list&&!list.total&&h('p',{className:'pe-empty'},query?t('没有匹配的摘录，试试其他关键词。','No matches. Try another keyword.'):
        t('在 PaperRead 中选中文字，点击「摘录」即可收藏。','Select PDF text in PaperRead and choose Collect.')),
      list?.items.map(row=>h('article',{key:row.id},
        h('div',{className:'pe-meta'},row.related&&h('strong',{className:'pe-related'},t('相关','Related'),row.reason?' · '+row.reason:''),row.title,' · ',pages(row)),
        passage(row,expanded===row.id),
        row.note&&h('p',{className:'pe-note'},row.note),
        expanded===row.id&&h('div',{className:'pe-meta'},[row.authors?.join(', '),row.detail,row.doi].filter(Boolean).join(' · ')),
        h('div',{className:'pe-bar'},
          button(t('回看原文','Original PDF'),()=>show(row),{icon:'bookOpen',disabled:busy,className:'pe-original'}),
          (row.before||row.after||row.detail||row.doi)&&button(expanded===row.id?t('收起','Less'):t('上下文','Context'),
            ()=>expand(expanded===row.id?'':row.id),{'aria-expanded':expanded===row.id}),
          h('span',{className:'pe-space'}),
          initial.pick?h('label',{className:'pe-option'},h('input',{type:'checkbox',className:'pe-pick','aria-label':t('选用摘录','Select excerpt')+' '+row.quote,
            checked:chosen.some(r=>r.id===row.id),disabled:busy||chosen.length>=3&&!chosen.some(r=>r.id===row.id),
            onChange:e=>choose(e.target.checked?[...chosen,row]:chosen.filter(r=>r.id!==row.id))}),t('选用','Select')):button(t('复制含出处','Copy with source'),e=>copy(row,e.currentTarget.parentElement),{icon:'copy'}),
          !initial.pick&&button(t('编辑','Edit'),()=>{setEditor(row);setNote(row.note);setError('');},{disabled:busy,className:'pe-edit'})))),
      list?.total>30&&h('div',{className:'pe-bar'},button(t('上一页','Previous'),()=>setStart(start-30),{disabled:!start||busy}),
        start/30+1+' / '+Math.ceil(list.total/30),button(t('下一页','Next'),()=>setStart(start+30),{disabled:start+30>=list.total||busy}))),
    error&&h('p',{role:'alert'},error));
}
PR.useExpressions=function useExpressions(identity) {
  const [saved,setSaved]=React.useState(null);
  const ticket=React.useRef(0);
  React.useLayoutEffect(()=>{setSaved(null);return ()=>{ticket.current++;};},[identity]);
  const chosen=saved?.identity===identity?saved.chosen:[];
  const clear=()=>{ticket.current++;setSaved(null);};
  return {refs:chosen.length?chosen.map(({id,revision})=>({id,revision})):undefined,clear,
    control:(disabled,hint)=>h('span',{className:'pt-use-choice','data-selected':!!chosen.length},
      h('button',{type:'button',disabled,title:chosen.map(r=>r.quote).join('\n'),onClick:()=>{
        const current=++ticket.current;
        PR.openExpressions({hint,chosen,pick:rows=>{if(ticket.current===current)setSaved({identity,chosen:rows});}});
      }},h(PR.Icon,{name:'quotes',size:16}),t('参考表达','Phrasing'),chosen.length?h('b',null,chosen.length):null),
      !!chosen.length&&h('button',{type:'button',disabled,onClick:clear,'aria-label':t('移除参考表达','Remove examples')},'×'))};
};
PR.ExpressionSources=function ExpressionSources({rows}){
  return h('div',{className:'pe-sources'},rows.map((row,i)=>button(t('表达 ','Example ')+(i+1)+' · '+row.title+' · '+pages(row),
    ()=>PR.openExpressions({original:row}),{key:row.id,icon:'bookOpen',title:t('回看本轮参考原文','View this example')})));
};
function Expressions(){
  const [initial,setInitial]=React.useState(null);
  React.useEffect(()=>{
    const receive=e=>setInitial(e.detail);
    window.addEventListener('pt-expressions',receive);
    return ()=>window.removeEventListener('pt-expressions',receive);
  },[]);
  return initial&&h(Shelf,{initial,close:()=>setInitial(null)});
}
PR.fx.registerFeature('expressions',{id:'expressions',order:151,overlays:()=>h(Expressions)});
PR.cssParts.push(`
.pr-modal-mask:has(>.pe-shelf){z-index:1820}
.pe-shelf{--pe-line:color-mix(in srgb,currentColor 11%,transparent);--pe-quiet:var(--dsw-alias-label-secondary)}
.pe-shelf .pr-modal-title,.pe-shelf .pe-bar{display:flex;gap:9px;align-items:center;flex-wrap:wrap}
.pe-shelf .pr-modal-title{font-weight:560;font-size:1.16em}
.pe-shelf .pr-modal-title svg{color:var(--dsw-alias-brand-primary)}
.pe-shelf .pr-modal-head{background:transparent;border:0;padding:19px 22px 12px}
.pe-shelf .pr-modal-body{padding:4px 22px 18px;font-size:1em;overflow-wrap:anywhere}
.pe-shelf .pe-bar strong{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}
.pe-shelf .pe-space{flex:1}
.pe-shelf .pe-search{padding:6px 12px;border-radius:22px;border:1px solid var(--pe-line);color:var(--pe-quiet)}
.pe-shelf .pe-search:focus-within,.pe-shelf textarea:focus{border-color:var(--dsw-alias-brand-primary)}
.pe-shelf .pe-search input{min-width:0;flex:1;outline:none;color:var(--dsw-alias-label-primary);background:none;font:inherit;border:0;line-height:1.8}
.pe-shelf article:not(.pr-pdf-page){padding:17px 0 9px}
.pe-shelf article:not(.pr-pdf-page)+article{border-top:1px solid var(--pe-line)}
.pe-shelf .pe-meta,.pe-shelf .pe-empty{font-size:.91em;color:color-mix(in srgb,var(--dsw-alias-label-primary) 67%,transparent);line-height:1.6}
.pe-shelf .pe-empty{text-align:center;margin:40px 0}
.pe-shelf blockquote{margin:10px 0;line-height:1.65;font-size:1.14em;color:color-mix(in srgb,var(--dsw-alias-label-primary) 72%,transparent);white-space:pre-wrap;max-height:28vh;overflow:auto;user-select:text}
.pe-shelf mark{color:var(--dsw-alias-label-primary);background:transparent;font-weight:560}
.pe-shelf .pe-editor mark,.pe-shelf article:has([aria-expanded=true]) mark{background:color-mix(in srgb,#e9b338 24%,transparent)}
.pe-shelf .pe-note{white-space:pre-wrap;line-height:1.6;margin:5px 0 10px;padding-left:10px;border-left:2px solid var(--dsw-alias-brand-primary)}
.pe-shelf .pe-bar .pr-btn{font-size:.9em;border-radius:10px}
.pe-shelf .pe-original{color:var(--dsw-alias-brand-primary)}
.pe-shelf .pe-danger,.pe-shelf [role=alert]{color:var(--dsw-alias-state-error-primary,#c34242)}
.pe-shelf [role=alert]{position:sticky;bottom:0;background:var(--dsw-alias-bg-overlay);padding:9px 0}
.pe-shelf textarea{display:block;width:100%;box-sizing:border-box;min-height:90px;margin-top:7px;resize:vertical;border-radius:12px;border:1px solid var(--pe-line);outline:none;background:transparent;color:inherit;font:inherit;padding:10px}
.pe-writing-tools{display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:6px 7px 0}
.pe-writing-tools .pt-use-choice{max-width:100%}
.pe-shelf .pe-related{color:var(--dsw-alias-brand-primary);margin-right:8px}
.pe-shelf .pe-option{display:flex;gap:6px;font-size:.9em;align-items:center;cursor:pointer}
.pe-shelf .pe-selection{margin-bottom:14px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.pe-shelf .pe-selection .pe-meta{width:100%;margin-bottom:4px}
.pe-shelf .pe-selection .pr-btn:not(:last-child){border-radius:16px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);max-width:100%;overflow:hidden}
.pe-shelf .pe-selection .pr-btn:last-child{margin-left:auto}
.pe-shelf .pe-pick{width:18px;height:18px;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.pe-sources .pr-btn{max-width:100%;height:auto;white-space:normal;overflow-wrap:anywhere;text-align:left;color:var(--dsw-alias-brand-primary)}
.pe-shelf .pr-pdf-scroll{height:64vh;position:relative;margin-top:12px}
`);
