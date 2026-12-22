// Only explicit collections are shared locally between PaperRead and PaperWrite.
const t=(zh,en)=>PR.lang==='en'?en:zh;
const call=(op,data={})=>PR.api.call('library',{action:'expressions',op,...data},{timeout:90000});
const button=(text,onClick,props={})=>h(PR.Button,{variant:'ghost',size:'sm',onClick,...props},text);
const title=()=>t('个人表达库','Saved expressions');
PR.openExpressions=(detail={})=>window.dispatchEvent(new window.CustomEvent('pt-expressions',{detail}));

function pages(row){
  const from=row.page||row.boxes[0][0],to=row.endPage||row.boxes.at(-1)[0];
  return t('第 ','p. ')+from+(to!==from?'–'+to:'')+t(' 页','');
}
function passage(row,context){
  return h('blockquote',null,context&&row.before,h('mark',null,row.quote),context&&row.after);
}
function review(data){
  if(!data)return null;
  const {aspect,term,field,relation,reason,advice}=data;
  return h('div',{className:'pe-analysis'},
    h('div',{className:'pe-meta'},h('strong',null,'AI · ',PR.analysisAspects()[aspect]),' · ',term,' · ',field),
    h('div',null,relation!=='usage'&&h('b',null,PR.analysisLabels(aspect)[relation],' · '),reason),
    advice&&h('div',null,h('b',null,t('写作建议','Writing tip')),'　',advice));
}
function Shelf({initial,close}){
  const [chosen,choose]=React.useState(initial.chosen||[]);
  const [query,setQuery]=React.useState(initial.query||'');
  const [aspect,setAspect]=React.useState(initial.aspect||'');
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
      call('list',{query,aspect,start,hint:initial.hint}).then(data=>{
        if(!live)return;
        if(start&&!data.items.length){setStart(Math.max(0,start-30));return;}
        setList(data);
        results.current?.closest('.pr-modal-body')?.scrollTo?.(0,0);
      },e=>{if(live)setError(PR.api.errText(e));});
    },100);
    return ()=>{live=false;clearTimeout(timer);};
  },[query,aspect,start,revision]);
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
      const {url,boxes,mark}=await call('open',{id:row.id});
      if(mark){setPreview({row,url,mark});return;}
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
      review(editor.analysis),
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
      initial.pickAnalysis&&h('p',{className:'pe-meta'},
        initial.purpose==='auto'?t('本次每轮写作和独立审阅都会收到','Each writer and reviewer receives '):t('本次任务启动后，模型会收到','Starting this task sends '),
        t('检索词、方向、题名、来源、原文片段和分析，不含个人笔记。','the term, field, title, source, excerpt and analysis. Personal notes stay local.')),
      h('div',{className:'pe-bar pe-search',ref:results},h(PR.Icon,{name:'search',size:17}),
        h('input',{value:query,autoFocus:true,disabled:busy,maxLength:250,'aria-label':t('搜索表达库','Search expressions'),
          placeholder:t('搜索原文、笔记、作者或论文…','Search passages, notes, authors or papers…'),onChange:e=>search(e.target.value)}),
        query&&h(PR.IconButton,{icon:'close',title:t('清空搜索','Clear'),onClick:()=>search('')}),
        list&&h('span',null,list.total+t(' 条',' results')),
        h('select',{className:'pr-select pe-filter',value:aspect,disabled:busy,'aria-label':t('筛选收藏','Filter saved items'),
          onChange:e=>{setAspect(e.target.value);search(query);}},
          !initial.pickAnalysis&&h('option',{value:''},t('全部收藏','All saved')),
          h('option',{value:'allAnalysis'},t('范文分析','All analyses')),
          Object.entries(PR.analysisAspects()).map(([key,label])=>h('option',{key,value:key},label)))),
      !list&&!error&&h(PR.Spinner),
      list&&!list.total&&h('p',{className:'pe-empty'},query?t('没有匹配的摘录，试试其他关键词。','No matches. Try another keyword.'):
        aspect?t('在智能词典的范文分析结果中点击「收藏分析」。','Choose Save analysis in the dictionary results.'):
        t('在 PaperRead 中选中文字，点击「摘录」即可收藏。','Select PDF text in PaperRead and choose Collect.')),
      list?.items.map(row=>h('article',{key:row.id},
        h('div',{className:'pe-meta'},row.related&&h('strong',{className:'pe-related'},t('相关','Related'),row.reason?' · '+row.reason:''),row.title,' · ',pages(row)),
        passage(row,expanded===row.id),
        review(row.analysis),
        row.note&&h('p',{className:'pe-note'},row.note),
        expanded===row.id&&h('div',{className:'pe-meta'},[row.authors?.join(', '),row.detail,row.doi].filter(Boolean).join(' · ')),
        h('div',{className:'pe-bar'},
          button(t('回看原文','Original PDF'),()=>show(row),{icon:'bookOpen',disabled:busy,className:'pe-original'}),
          (row.before||row.after||row.detail||row.doi)&&button(expanded===row.id?t('收起','Less'):t('上下文','Context'),
            ()=>expand(expanded===row.id?'':row.id),{'aria-expanded':expanded===row.id}),
          h('span',{className:'pe-space'}),
          initial.pickExample?button(t('选用','Select'),()=>{initial.pickExample(row);close();},{variant:'primary',disabled:busy}):
          initial.pickAnalysis?button(t('附到本次','Attach once'),()=>{initial.pickAnalysis(row);close();},
            {variant:'primary',className:'pe-attach-analysis',disabled:busy||!row.analysis}):
          initial.pick?h('label',{className:'pe-option'},h('input',{type:'checkbox',className:'pe-pick','aria-label':t('选用摘录','Select excerpt')+' '+row.quote,
            checked:chosen.some(r=>r.id===row.id),disabled:busy||chosen.length>=3&&!chosen.some(r=>r.id===row.id),
            onChange:e=>choose(e.target.checked?[...chosen,row]:chosen.filter(r=>r.id!==row.id))}),t('选用','Select')):button(t('复制含出处','Copy with source'),e=>copy(row,e.currentTarget.parentElement),{icon:'copy'}),
          !initial.pick&&!initial.pickAnalysis&&!initial.pickExample&&button(t('编辑','Edit'),()=>{setEditor(row);setNote(row.note);setError('');},{disabled:busy,className:'pe-edit'})))),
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
function ReviewExamples({request,close}){
  const {projectRoot,relPath,prompt}=request;
  const [info,setInfo]=React.useState(null),[error,setError]=React.useState('');
  const [chosen,setChosen]=React.useState(new Map()),[busy,setBusy]=React.useState(false);
  const [confirm,setConfirm]=React.useState(false);
  const ask=(op,params={})=>PR.api.call('library',{action:'reviewExamples',op,projectRoot,relPath,...params},{timeout:90000});
  React.useEffect(()=>{
    let live=true;
    ask('preview').then(data=>{if(live)setInfo(data);},e=>{if(live)setError(PR.api.errText(e));});
    return ()=>{live=false;};
  },[]);
  function pick(target,item){
    setConfirm(false);
    setError('');
    setChosen(previous=>{
      const next=new Map(previous);
      if(item)next.set(target,item);else next.delete(target);
      return next;
    });
  }
  async function send(op,host){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const picks=Array.from(chosen,([target,{id,revision}])=>({target,id,revision}));
      const result=await ask(op,{confirmed:true,picks,revision:info.revision,snapshot:info.snapshot});
      if(op==='copy'&&!await PR.fx.copyText(prompt+'\n\n以下范例仅供本次任务，优先于指南中的旧范例。\n'+result.appendix,host))
        throw Error(t('复制失败，请重试。','Copy failed. Try again.'));
      PR.getActions().toast(op==='copy'?t('已复制提示词与范例','Prompt and examples copied'):
        op==='clear'?t('已移除指南中的范例','Examples removed'):t('已附到本工程审阅指南','Attached to review guide'),'success');
      close();
    }catch(e){setError(PR.api.errText(e));}
    finally{setBusy(false);}
  }
  const disabled=busy||!chosen.size||chosen.size>50;
  const footer=info&&h('div',{className:'pe-bar'},
    info.shared&&button(t('移除已共享范例','Remove shared examples'),()=>send('clear'),{disabled:busy,className:'pe-danger'}),
    h('span',{className:'pe-space'}),
    button(confirm?t('取消','Cancel'):t('附到工程指南','Attach to guide'),()=>setConfirm(!confirm),{className:'pe-review-guide',disabled:confirm?busy:disabled}),
    button(confirm?t('确认共享','Confirm sharing'):t('复制提示词和范例','Copy with examples'),e=>send(confirm?'share':'copy',e.currentTarget.parentElement),
      {variant:'primary',disabled,className:'pe-review-send'}));
  return h(PR.Modal,{open:true,title:t('外部审稿 · 逐句范例','External review · Examples'),guide:'review.examples',
    className:'pe-shelf pe-review pr-settings-solid',width:720,onClose:()=>{if(!busy)close();},
    footer:h('div',{style:{width:'100%'}},error&&h('div',{role:'alert'},error),
      confirm&&h('p',{className:'pe-meta'},t('将替换 AI_REVIEW_GUIDE.md 中的范例。工程成员和外部工具可读取，Git 也可能同步。PaperThink 下次重写指南时会移除范例。','Replaces the examples in AI_REVIEW_GUIDE.md. Collaborators and agents can read them and Git may sync them. The next guide regeneration removes them.')),footer)},
    !info?!error&&h(PR.Spinner):h(React.Fragment,null,
      h('div',{className:'pe-bar'},h('strong',null,relPath),
        (chosen.size>0||info.targets.some(row=>row.candidates.length))&&button(
          chosen.size?t('清空选择','Deselect all'):t('选用各条首选','Select top matches'),
          ()=>{setError('');setChosen(chosen.size?new Map():new Map(info.targets.filter(row=>row.candidates.length)
            .slice(0,50).map(row=>[row.id,row.candidates[0]])));},
          {className:'pe-review-top',disabled:busy||confirm}),
        h('span',null,t('已选 ','Selected ')+chosen.size+' / '+Math.min(50,info.targets.length))),
      h('p',{className:'pe-meta'},t('按待审批注和原文在本机匹配。只附所选范例的出处、原文及已有分析，不附个人笔记。外部工具可能发送给其模型。','Matched locally. Only selected sources, excerpts and available analyses are included. Agents may send them to their models.')),
      !info.targets.length&&h('p',{className:'pe-empty'},t('当前文档没有可匹配的待审批注。','No pending annotations in this document.')),
      info.targets.map(target=>{
        const item=chosen.get(target.id),current=item||target.candidates[0];
        const options=item&&!target.candidates.some(c=>c.id===item.id&&c.revision===item.revision)?[item,...target.candidates]:target.candidates;
        return h('article',{key:target.id},
          h('div',{className:'pe-bar'},h('strong',null,(target.file||relPath)+' · L'+target.line),
            button(t('从表达库选','Choose from library'),()=>PR.openExpressions({hint:target.quote,pickExample:r=>pick(target.id,{
              id:r.id,revision:r.revision,title:r.title,page:r.page,endPage:r.endPage,venue:r.detail,doi:r.doi,excerpt:r.quote,analysis:r.analysis,
            })}),{icon:'quotes',disabled:busy||confirm})),
          h('div',{className:'pe-target'},target.quote),
          !current?h('div',{className:'pe-meta'},t('没有匹配的范例','No matching examples')):
          h(React.Fragment,null,
            h('div',{className:'pe-bar'},h('label',{className:'pe-option'},h('input',{type:'checkbox',checked:!!item,disabled:busy||confirm,
              onChange:e=>pick(target.id,e.target.checked?current:null)}),t('附上','Attach')),
              h('select',{className:'pr-select','aria-label':t('候选范例','Example candidates'),disabled:busy||confirm,
                value:options.indexOf(current),onChange:e=>pick(target.id,options[Number(e.target.value)])},
                options.map((r,i)=>h('option',{value:i,key:r.id+r.revision},(i+1)+'. '+r.title+' · '+pages(r))))),
            h('div',{className:'pe-meta'},[current.venue,current.doi,current.reason&&t('匹配词 ','Match ')+current.reason].filter(Boolean).join(' · ')),
            passage({quote:current.excerpt},false),review(current.analysis)));
      })));
}
function Expressions(){
  const [initial,setInitial]=React.useState(null);
  const [request,setRequest]=React.useState(null);
  React.useEffect(()=>{
    const open=e=>setRequest(e.detail);
    window.addEventListener('pt-review-examples',open);
    return ()=>window.removeEventListener('pt-review-examples',open);
  },[]);
  React.useEffect(()=>{
    const receive=e=>setInitial(e.detail);
    window.addEventListener('pt-expressions',receive);
    return ()=>window.removeEventListener('pt-expressions',receive);
  },[]);
  return h(React.Fragment,null,request&&h(ReviewExamples,{request,close:()=>setRequest(null)}),
    initial&&h(Shelf,{initial,close:()=>setInitial(null)}));
}
PR.fx.registerFeature('expressions',{id:'expressions',order:151,overlays:ctx=>h(Expressions,{key:JSON.stringify([PR.fx.projectRoot(ctx),PR.fx.relPath(ctx)])})});
PR.cssParts.push(`
.pe-review-actions{display:inline-flex;align-items:center}
.pe-review-actions .pe-review-open{padding-inline:4px}
.pe-review .pe-target{line-height:1.55;max-height:7em;overflow:auto;margin:.3em 0 .8em}
.pe-review .pe-bar select{min-width:0;flex:1}
.pe-review .pe-bar+.pe-meta{margin-top:6px}
.pe-review .pr-modal-foot{display:block}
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
.pe-shelf .pe-filter{background-color:transparent;border:0;border-left:1px solid var(--pe-line);border-radius:0;font-size:.94em;max-width:45%}
.pe-shelf .pe-analysis{margin:8px 0 12px;line-height:1.65;font-size:.96em;user-select:text}
.pe-shelf .pe-analysis strong{color:var(--dsw-alias-brand-primary)}
.pe-shelf .pe-analysis>div+div{margin-top:4px}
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
