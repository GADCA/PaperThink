const t=(zh,en)=>PR.lang==='en'?en:zh;
const call=(args,signal)=>PR.api.call('library',args,{timeout:90000,signal});
const button=(text,click,props={})=>h(PR.Button,{size:'sm',onClick:click,...props},text);
const noop=()=>{};
const open=(mode='ai',term='')=>window.dispatchEvent(new CustomEvent('pt-terms',{detail:{mode,term}}));
PR.openTerms=open;

async function scan({scope,projectRoot,journals,query},signal,report) {
  const {session,papers}=await call({action:'textScope',projectRoot,scope,journals},signal);
  const summary={total:papers.length,done:0,available:0,missing:0,empty:0,duplicates:0,count:0,results:[],query};
  const seen=new Set(),dois=new Set();
  for (let paper=0;paper<papers.length;paper++) {
    signal.throwIfAborted();
    const record=papers[paper];
    let state='missing';
    if (record.doi && dois.has(record.doi)) state='duplicates';
    else for (let attachment=0;attachment<record.attachments;attachment++) {
      const request={session,paper,attachment,query};
      try {
        let data=await call({...request,action:'textQuery'},signal);
        if (data.extract) {
          const pages=await PR.extractPaperText(data.extract,signal);
          data=await call({...request,action:'textSave',key:data.key,pages},signal);
        }
        if (!data.readable) { state='empty'; continue; }
        if (seen.has(data.key)) { state='duplicates'; break; }
        seen.add(data.key);
        if (record.doi) dois.add(record.doi);
        state='available';
        summary.count+=data.count;
        if (data.count) summary.results.push({...record,...data,request:{...request,key:data.key}});
        break; // One readable version per reference.
      } catch (error) {
        signal.throwIfAborted();
        if (error.message?.includes('检索范围已过期')) throw error;
      }
    }
    summary[state]++;
    summary.done++;
    report({total:summary.total,done:summary.done,results:[]});
  }
  return summary;
}

function TermWindow({ctx,initial,close}) {
  const prefs=PR.fx.prefs(ctx);
  const project=ctx.state.project, projectRoot=project?.demo?null:project?.root;
  const [mode,setMode]=React.useState(initial.mode), ai=mode==='ai';
  const [word,setWord]=React.useState(initial.term);
  const [field,setField]=React.useState(prefs.dictionaryField||prefs.translationResearchField||'');
  const [scope,setScope]=React.useState(projectRoot?'focus':'all');
  const [journals,setJournals]=React.useState(ai && prefs.dictionaryJournals!==false);
  const [entry,setEntry]=React.useState(null), [stats,setStats]=React.useState(null);
  const [busy,setBusy]=React.useState(false), [error,setError]=React.useState('');
  const [expanded,expand]=React.useState(!ai), [pdf,setPDF]=React.useState(null);
  const [limit,setLimit]=React.useState(8);
  const [clearing,setClearing]=React.useState(false);
  const intent=React.useRef(0);
  const controller=React.useRef(null),input=React.useRef(null);
  function cancel() {controller.current?.abort();controller.current=null;}
  React.useEffect(()=>()=>cancel(),[]);
  function reset(clearAI=true) {
    intent.current++;cancel();setClearing(false);setBusy(false);setError('');setStats(null);setLimit(8);
    if (clearAI) setEntry(null);
  }
  async function search(forceLocal=false) {
    const term=word.trim();
    if (!term) return;
    reset(false);
    const ctrl=new AbortController();
    controller.current=ctrl;
    const {signal}=ctrl;
    setBusy(true);
    try {
      let query=term;
      if (ai && !forceLocal) {
        const result=entry||await PR.api.call('smartTerm',{term,field,useChat:!!prefs.dictionaryChat},{timeout:50000,signal});
        signal.throwIfAborted();
        setEntry(result);
        if (/\p{Script=Han}/u.test(term)) query=result.translation;
      }
      const result=await scan({query,scope,journals,projectRoot},signal,data=>{if(!signal.aborted)setStats(data);});
      if(!signal.aborted)setStats(result);
    } catch(err) {
      if(!signal.aborted)setError(PR.fx.errorText(err));
    } finally { if(!signal.aborted)setBusy(false); }
  }
  async function preview(row,hit) {
    const ticket=++intent.current;
    try {
      const file=await call({...row.request,action:'textOpen'});
      if(ticket===intent.current)setPDF({...file,mark:{...hit}});
    } catch(e) {if(ticket===intent.current)setError(PR.fx.errorText(e));}
  }
  const title=t('智能词典','AI dictionary'), full=t('全文检索','Full text');
  const choose=next=>{if(next!==mode){reset();setMode(next);setJournals(next==='ai'&&prefs.dictionaryJournals!==false);expand(next==='text');input.current?.focus();}};
  const prompt=ai?t('输入中文或英文术语','Enter a Chinese or English term'):t('搜索词语或原句','Search a term or phrase');
  const toggle=()=>setJournals(v=>!v);
  const callName=error?t('重试','Retry'):ai?t('查询','Look up'):t('检索','Search');
  const scopeLabels={focus:t('重点参考','Priority'),included:t('工程参考','Project'),all:t('全部文献','Library')};
  const ready=stats&&!busy;
  return h(PR.Modal,{open:true,width:pdf?900:580,title:pdf?t('原文定位','Original PDF'):t('学术检索','Academic search'),
    className:'pt-terms pr-settings-solid',onClose:pdf?()=>setPDF(null):close},
    pdf?h(React.Fragment,null,
      h('div',{className:'pt-source'},button(t('← 返回结果','← Results'),()=>setPDF(null)),h('b',null,pdf.title),h('span',null,'p. '+pdf.mark.page)),
      h(PR.LibraryPages,{url:pdf.url,mark:pdf.mark,onPageCount:noop})):
    h('div',{className:'pt-terms-inner'},
      h('div',{className:'pt-term-tabs'},...['ai','text'].map(key=>h('button',{key,'aria-pressed':mode===key,onClick:()=>choose(key)},key==='ai'?title:full)),h('kbd',null,'Ctrl + D')),
      h('form',{onSubmit:e=>{e.preventDefault();if(!busy)search();}},
        h('input',{ref:input,autoFocus:true,placeholder:prompt,'aria-label':prompt,maxLength:160,value:word,
          onChange:e=>{reset();setWord(e.target.value);}}),
        button(busy?t('停止','Stop'):callName,busy?()=>reset(false):undefined,
          {type:busy?'button':'submit',variant:'primary',disabled:!word.trim()})),
      h('div',{className:'pt-term-scope'},
        ai&&h('input',{className:'pr-input',value:field,maxLength:200,'aria-label':t('专业方向','Field'),placeholder:t('专业方向（可选）','Field (optional)'),onChange:e=>{reset();setField(e.target.value);}}),
        h('select',{className:'pr-select',value:scope,'aria-label':t('文献范围','Scope'),onChange:e=>{reset(false);setScope(e.target.value);}},
          (projectRoot?['focus','included','all']:['all']).map(k=>h('option',{key:k,value:k},scopeLabels[k]))),
        h('label',null,h('input',{type:'checkbox',checked:journals,onChange:()=>{reset(false);toggle();}}),t('仅期刊','Journals only'))),
      entry&&h('div',{className:'pt-translation'},h('strong',null,entry.translation),entry.usage&&h('div',null,entry.usage)),
      busy&&h('div',{role:'status',className:'pt-term-hint'},h(PR.Spinner),stats?t('本地检索 ','Searching ')+stats.done+' / '+stats.total:
        ai&&!entry?t('正在查询专业译法…','Looking up term…'):t('正在读取本地文献…','Reading local papers…')),
      error&&h('div',{role:'alert'},error,' ',ai&&!entry&&button(t('仅查本地原词','Search locally'),()=>search(true))),
      ready&&h('div',{className:'pt-counts'},
        h('div',{className:'pt-term-hint'},t('原文词频 · ','Full text · '),stats.query),
        stats.available?h('div',{className:'pt-result-line'},
          h('div',null,h('b',null,stats.count),t(' 次',' hits'),'　',h('b',null,stats.results.length+' / '+stats.available),t(' 篇命中',' papers matched')),
          !!stats.count&&button(expanded?t('收起出处','Hide sources'):t('查看出处','Sources'),()=>expand(!expanded))):
          h('div',null,t('当前范围没有可检索的全文。','No searchable papers in this scope.')),
        !stats.available&&(journals||scope!=='all')&&h('small',null,t('可取消「仅期刊」或扩大文献范围后再查。','Try a wider scope.')),
        h('div',{className:'pt-term-hint'},[
          stats.missing && t('缺失或读取失败 ','Unavailable ')+stats.missing,
          stats.empty && t('无文本层 ','No text ')+stats.empty,
          stats.duplicates && t('重复 ','Duplicates ')+stats.duplicates
        ].filter(Boolean).join(' · ')),
        !!stats.available&&h('details',null,h('summary',null,t('统计口径','Counting method')),
          t('按题录类型筛选期刊论文，每篇取首份可读附件，按 DOI 或相同文件去重。逐页匹配完整词或短语，忽略英文大小写，包含参考文献。仅反映所选库中的字面用法，不代表语义一致。','Journal filter uses catalog metadata. First readable PDF per paper, deduplicated by DOI or file. Case-insensitive literal matches per page, including references.'))),
      ready&&expanded&&stats.results.slice(0,limit).map(row=>h('div',{key:row.key,className:'pt-source-row'},
        h('strong',null,row.title),h('div',{className:'pt-term-hint'},row.venue,' · ',row.count,t(' 次',' hits'),row.count>12?t(' · 前 12 处',' · first 12'):''),
        row.hits.map(hit=>h('button',{key:hit.page+'-'+hit.start,onClick:()=>preview(row,hit)},
          h('b',null,'p. '+hit.page),h('span',null,hit.before,h('mark',null,hit.match),hit.after))))),
      ready&&expanded&&stats.results.length>limit&&button(t('更多文献','More papers'),()=>setLimit(limit+8)),
      !stats&&!busy&&!error&&h('div',{className:'pt-term-hint'},
        ai&&t('词条、方向和术语表将发送至所选模型。','Term, field and glossary go to your model. '),
        t('全文仅在本机索引和检索。','PDFs are indexed and searched locally.')),
      !ai&&!busy&&h('div',{className:'pt-term-hint'},clearing?
        h(React.Fragment,null,t('清除所有本地全文索引？保留 PDF 和笔记。','Clear local indexes? PDFs and notes stay.'),
          button(t('取消','Cancel'),()=>setClearing(false)),
          button(t('确认清除','Clear'),async()=>{
            try {await call({action:'textClear'});reset();setClearing(false);PR.getActions().toast(t('索引已清除','Index cleared'),'success');}
            catch(err){setError(PR.fx.errorText(err));}
          })):button(t('清除本机全文索引','Clear local text index'),()=>setClearing(true),{variant:'ghost'}))));
}
function Terms({ctx}) {
  const [show,setShow]=React.useState(null);
  React.useEffect(()=>{
    const receive=e=>setShow(e.detail);
    const key=e=>{
      if (!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.key.toLowerCase()!=='d'||e.isComposing) return;
      e.preventDefault();
      if (e.repeat || document.querySelector('.pt-terms')) return;
      const el=document.activeElement;
      const selected=el?.type==='password'?'':typeof el?.selectionStart==='number'?
        el.value.slice(el.selectionStart,el.selectionEnd):window.getSelection()?.toString();
      open('ai',(selected||'').trim().slice(0,160));
    };
    window.addEventListener('pt-terms',receive);
    window.addEventListener('keydown',key,true);
    return ()=>{window.removeEventListener('pt-terms',receive);window.removeEventListener('keydown',key,true);};
  },[]);
  return show?h(TermWindow,{ctx,initial:show,close:()=>setShow(null),key:ctx.state.project?.root||'home'}):null;
}
PR.fx.registerFeature('terms',{id:'terms',order:150,
  overlays:ctx=>h(Terms,{ctx}),
  toolbarRight:ctx=>ctx.state.project?h(PR.IconButton,{key:'terms',icon:'search',size:'sm',title:t('智能词典','AI dictionary')+' · Ctrl+D',onClick:()=>open()}):null
});
