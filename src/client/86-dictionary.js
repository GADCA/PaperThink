const t=(zh,en)=>PR.lang==='en'?en:zh;
const call=(args,signal)=>PR.api.call('library',args,{timeout:90000,signal});
const button=(text,click,props={})=>h(PR.Button,{size:'sm',onClick:click,...props},text);
const noop=()=>{};
const open=(term='',auto=false)=>window.dispatchEvent(new window.CustomEvent('pt-terms',{detail:{term,auto}}));
PR.openTerms=open;

PR.TermIcon=function TermIcon({size=22}) {
  return h('svg',{width:size,height:size,viewBox:'0 0 32 32',fill:'none','aria-hidden':true},
    h('path',{d:'M3 9Q3 6 6 6H25Q29 6 29 10V25Q29 28 26 28H20Q18 28 16 30Q14 28 12 28H6Q3 28 3 25Z',fill:'#2853dd'}),
    h('path',{d:'M2 6Q2 4 4 4Q12 4 16 8V27Q12 24 4 24Q2 24 2 22Z',fill:'#3984ff'}),
    h('path',{d:'M16 8Q20 4 28 4Q30 4 30 6V22Q30 24 28 24Q20 24 16 27Z',fill:'#83e4ff'}),
    h('path',{d:'M16 8L16 26M5.7 19L9 10.5L12.3 19M7 16H11',stroke:'white',strokeWidth:1.85,strokeLinecap:'round',strokeLinejoin:'round'}),
    h('path',{d:'M20 15L26 14M20 19L24 18.3',stroke:'#2350d8',strokeWidth:2,strokeLinecap:'round'}),
    h('path',{d:'M24 0Q24.5 5 30 6Q24.5 7 24 12Q23 7 18 6Q23 5 24 0Z',fill:'#8555ff',stroke:'white',strokeWidth:.9}));
};

function shortcutOf(event) {
  if (event.isComposing || !(event.ctrlKey||event.metaKey||event.altKey) || event.getModifierState?.('AltGraph')) return '';
  const key=event.key?.toUpperCase()||'';
  if (!/^[A-Z0-9]$/.test(key)) return '';
  return [event.ctrlKey||event.metaKey?'Ctrl':'',event.altKey?'Alt':'',event.shiftKey?'Shift':'',key].filter(Boolean).join('+');
}

PR.DictionaryShortcut=function DictionaryShortcut({fctx,prefs}) {
  const [editing,setEditing]=React.useState(false),[error,setError]=React.useState('');
  const set=value=>PR.fx.setPref(fctx,'dictionaryShortcut',value);
  function record(e) {
    if (e.key==='Tab') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key==='Escape') return e.currentTarget.blur();
    if (['Shift','Control','Alt','Meta'].includes(e.key)||e.repeat) return;
    const combo=shortcutOf(e);
    if (!combo || /^(Ctrl\+[0ACFPRSTVWXZY]|Alt\+F)$/.test(combo))
      return setError(t('请换一个含 Ctrl 或 Alt 的字母或数字组合，避开常用快捷键。','Choose another Ctrl or Alt shortcut with a letter or digit.'));
    set(combo);
    e.currentTarget.blur();
  }
  return h('div',null,
    h('div',{className:'pt-key-row'},h('label',{htmlFor:'pt-dict-key'},t('词典快捷键','Shortcut')),
      h('input',{id:'pt-dict-key',className:'pr-input',readOnly:true,
        value:editing?t('按下组合键','Press shortcut'):prefs.dictionaryShortcut,
        onFocus:()=>setEditing(true),onBlur:()=>{setEditing(false);setError('');},onKeyDown:record}),
      button(t('恢复默认','Reset'),()=>set('Ctrl+D'),{variant:'ghost',disabled:prefs.dictionaryShortcut==='Ctrl+D'})),
    error&&h('div',{role:'alert'},error));
};

async function scan({scope,projectRoot,journals,query,variants,purpose},signal,report) {
  const {session,papers}=await call({action:'textScope',projectRoot,scope,journals,purpose},signal);
  const summary={total:papers.length,done:0,available:0,missing:0,empty:0,duplicates:0,count:0,results:[],query,variants};
  const seen=new Set(),dois=new Set();
  for (let paper=0;paper<papers.length;paper++) {
    signal.throwIfAborted();
    const record=papers[paper];
    let state='missing';
    if (record.doi && dois.has(record.doi)) state='duplicates';
    else for (let attachment=0;attachment<record.attachments;attachment++) {
      const request={session,paper,attachment,query,variants};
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

function selectedTerm() {
  const el=document.activeElement;
  if (el?.matches?.('input[type=password],.prfx-key-input,[autocomplete=current-password],[autocomplete=new-password]')) return '';
  const text=typeof el?.selectionStart==='number'
    ? el.value.slice(el.selectionStart,el.selectionEnd) : window.getSelection()?.toString();
  return (text||'').replace(/\u00ad/g,'').replace(/\s+/g,' ').trim();
}

function Translation({entry}) {
  const labels={standard:t('用法规范','Standard'),revise:t('建议修改','Consider revising'),context:t('需看语境','Context needed')};
  return h('div',{className:'pt-translation','aria-live':'polite'},
    h('strong',null,entry.translation),
    entry.verdict&&h('div',{className:'pt-term-review'},
      h('span',{'data-verdict':entry.verdict},labels[entry.verdict]),entry.reason),
    entry.alternative&&h('div',{className:'pt-term-alternative'},t('建议用法','Suggested wording'),' ',h('b',null,entry.alternative)));
}

const purposeName=purpose=>({
  think:t('帮我想','Feedback'),
  writing:t('论文写作','Writing'),
  auto:t('自动审改','Auto review'),
})[purpose];

// The chooser lives above the annotation modal. Keep its result local to one
// mounted editor, one project and one set of targets and models.
PR.useTermChoice=function useTermChoice(purpose,identity) {
  const [saved,setSaved]=React.useState(null);
  const ticket=React.useRef(0);
  React.useLayoutEffect(()=>{
    setSaved(null);
    return ()=>{ticket.current++;};
  },[identity]);
  const choice=saved?.identity===identity?saved.choice:null;
  const clear=()=>{ticket.current++;setSaved(null);};
  function pick() {
    const id=++ticket.current;
    window.dispatchEvent(new window.CustomEvent('pt-terms',{detail:{
      purpose,term:choice?.term||'',attach:value=>{
        if(id===ticket.current)setSaved({identity,choice:value});
      },
    }}));
  }
  const control=disabled=>h('span',{className:'pt-use-choice','data-selected':!!choice},
    h('button',{type:'button',disabled,onClick:pick,title:choice?.term||t('从本地文献选择用词依据','Select local usage examples')},
      h(PR.TermIcon,{size:18}),h('span',null,choice?choice.term:t('文献依据','Evidence')),
      choice&&h('b',null,choice.refs.length+t(' 篇',choice.refs.length===1?' paper':' papers'))),
    choice&&h('button',{type:'button',disabled,onClick:clear,'aria-label':t('移除文献依据','Remove evidence')},'×'));
  return {choice,control,clear};
};

PR.UsageReport=function UsageReport({report,root,role}) {
  const [error,setError]=React.useState('');
  const current=React.useRef(0);
  React.useLayoutEffect(()=>()=>{current.current++;},[root,report?.term]);
  if (!report?.items?.length) return null;
  async function locate(item) {
    const id=++current.current;
    setError('');
    try {
      const source=await call({action:'usageOpen',projectRoot:root,term:report.term,variants:report.variants,locator:item.locator});
      if (id===current.current) window.dispatchEvent(new window.CustomEvent('pt-terms',{detail:{term:'',source}}));
    } catch(e) { setError(PR.fx.errorText(e)); }
  }
  const labels={same:t('用法一致','Same usage'),different:t('用法不同','Different usage'),
    offField:t('领域不同','Different field'),uncertain:t('证据不足','Insufficient evidence')};
  const counts=Object.keys(labels).map(relation=>({
    relation,count:report.items.filter(item=>item.relation===relation).length,
  })).filter(({count})=>count);
  return h('details',{className:'pt-use-report'},
    h('summary',null,role||t('用词核验','Usage check'),' · ',report.term,
      h('span',null,counts.map(({relation,count})=>h('b',{key:relation,'data-relation':relation},
        labels[relation],report.items.length>1?' '+count:'')))),
    h('small',null,report.field),
    report.items.map(item=>h('div',{key:item.id},
      h('strong',{'data-relation':item.relation},labels[item.relation]),'　',item.reason,
      h('button',{type:'button',onClick:()=>locate(item)},item.title,' · ',item.venue,' · p. ',item.locator.page,' ↗'))),
    error&&h('div',{role:'alert'},error));
};

function TermEvidence({stats,field,useChat,preview,back,purpose,attach}) {
  const maximum=purpose?3:5;
  const [area,setArea]=React.useState(field);
  const [context,setContext]=React.useState('');
  const [journal,setJournal]=React.useState('');
  const [chosen,choose]=React.useState({});
  const [limit,setLimit]=React.useState(6);
  const [answer,setAnswer]=React.useState(null);
  const [busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
  const request=React.useRef(null);
  React.useEffect(()=>()=>request.current?.abort(),[]);
  const panel=React.useRef(null);
  React.useLayoutEffect(()=>{const body=panel.current?.closest('.pr-modal-body');if(body) body.scrollTop=0;},[answer]);
  const papers=stats.results.filter(row=>!journal || row.journal===journal);
  const selected=papers.filter(row=>chosen[row.key]!=null);
  const journals=[...new Set(stats.results.map(r=>r.journal).filter(Boolean))].sort();
  const labels={same:t('用法一致','Same usage'),different:t('用法不同','Different usage'),offField:t('领域不同','Different field'),
    usage:t('文献用法','Usage'),uncertain:t('证据不足','Insufficient evidence')};
  function stop() {
    request.current?.abort();
    setBusy(false);
  }
  async function verify() {
    if (busy || !area.trim() || !selected.length) return;
    const refs=selected.map(row=>{
      const {paper,attachment,key}=row.request;
      const {page,start,excerpt}=row.hits[chosen[row.key]];
      return {paper,attachment,key,page,start,excerpt};
    });
    if (purpose) {
      attach({purpose,confirmed:true,refs,session:selected[0].request.session,
        term:stats.query,field:area.trim(),variants:stats.variants});
      return;
    }
    setBusy(true);
    setError('');
    const ctrl=new AbortController();
    request.current=ctrl;
    try {
      const result=await PR.api.call('verifyTerm',{session:selected[0].request.session,term:stats.query,
        field:area.trim(),context:context.trim(),useChat,variants:stats.variants,confirmed:true,refs},
        {timeout:65000,signal:ctrl.signal});
      if (!ctrl.signal.aborted) setAnswer(result.items);
    } catch(e) {
      if (!ctrl.signal.aborted) setError(PR.fx.errorText(e));
    } finally { if (!ctrl.signal.aborted) setBusy(false); }
  }
  function sample(row,index) {
    const picked=chosen[row.key]!=null;
    const pos=chosen[row.key]??0,hit=row.hits[pos];
    const result=answer?.[index];
    return h('article',{key:row.key,className:'pt-evidence-paper','data-picked':picked},
      h('label',null,!answer&&h('input',{type:'checkbox',checked:picked,disabled:busy||(!picked&&selected.length>=maximum),
        onChange:()=>choose({...chosen,[row.key]:picked?null:0})}),h('b',null,row.title.slice(0,240))),
      h('div',{className:'pt-evidence-meta'},
        h('span',null,row.venue.slice(0,140)),
        !answer&&row.hits.length>1&&h('select',{'aria-label':t('选择出处','Select excerpt'),className:'pr-select',value:pos,
          disabled:busy||(!picked&&selected.length>=maximum),onChange:e=>choose({...chosen,[row.key]:Number(e.target.value)})},
          row.hits.map((v,i)=>h('option',{key:i,value:i},t('第 ','Hit ')+(i+1)+t(' 处','')))),
        button('p. '+hit.page+' ↗',()=>preview(row,hit),{variant:'ghost',disabled:busy})),
      h('div',{className:'pt-evidence-quote'},hit.excerpt.slice(0,hit.offset),
        h('mark',null,hit.match),hit.excerpt.slice(hit.offset+hit.match.length)),
      result&&h('div',{className:'pt-term-review'},h('span',{'data-verdict':result.relation},labels[result.relation]),result.reason));
  }
  return h('section',{className:'pt-evidence',ref:panel},
    h('div',{className:'pt-result-line'},button(t('← 返回词频','← Frequency'),back,{variant:'ghost'}),
      answer&&button(t('重新选择','Edit selection'),()=>setAnswer(null))),
    h('strong',null,stats.query),
    answer?h('div',{className:'pt-evidence-context'},h('span',{className:'pt-term-hint'},area),context.trim()&&h('div',null,context)):
      h(React.Fragment,null,
        h('input',{className:'pr-input',maxLength:200,value:area,disabled:busy,'aria-label':t('研究方向','Field'),
          placeholder:t('研究方向与子方向（必填）','Research field and specialty (required)'),onChange:e=>setArea(e.target.value)}),
        !purpose&&h('textarea',{className:'pr-input',rows:2,maxLength:600,value:context,disabled:busy,'aria-label':t('我的原句或定义','My sentence or definition'),
          placeholder:t('粘贴原句或定义进行对比，留空只看文献用法','Paste a sentence or definition to compare, or leave empty for usage only'),onChange:e=>setContext(e.target.value)}),
        h('div',{className:'pt-result-line'},
          h('select',{className:'pr-select',disabled:busy,value:journal,'aria-label':t('筛选期刊','Filter by journal'),
            onChange:e=>{setJournal(e.target.value);choose({});setLimit(6);setError('');}},
            h('option',{value:''},t('全部命中文献','All matches')+' · '+stats.results.length),
            journals.map(j=>h('option',{value:j,key:j},j))),
          h('span',null,t('已选 ','Selected ')+selected.length+' / '+maximum))),
    answer&&h('div',{role:'status'},t('已核验 ','Checked ')+answer.length+t(' 处 · ',' excerpts · ')+
      Object.keys(labels).filter(k=>answer.some(v=>v.relation===k)).map(k=>labels[k]+' '+answer.filter(v=>v.relation===k).length).join(' · ')),
    (answer?selected:papers.slice(0,limit)).map(sample),
    !answer&&papers.length>limit&&button(t('更多文献','More papers'),()=>setLimit(limit+6),{disabled:busy}),
    error&&h('div',{role:'alert'},error),
    !answer&&h('div',{className:'pt-evidence-confirm'},
      busy?h('div',{role:'status'},h(PR.Spinner),t('正在核验所选片段…','Checking selected excerpts…')):
      h('div',{className:'pt-term-hint'},purpose?(purpose==='auto'?
        t('启动后，词条、方向、所选题名、来源与片段会发给本次各轮写作和独立审阅模型。终审可见改稿和摘要。','Selected metadata and excerpts go to the writer and reviewer each round. The judge sees revisions and summaries.'):
        t('启动「'+purposeName(purpose)+'」时，词条、方向、所选题名、来源与片段仅随本次任务发送给模型。','Send the term, field, selected titles, venues and excerpts only with this task.')):
        t('将词条、方向、原句和所选文献的题名、来源与片段发给词典模型。','Only the term, field, your example and selected titles, venues, years and excerpts go to the model.')),
      busy?button(t('停止等待','Stop waiting'),stop):button(purpose?t('附到本次','Attach once'):t('发送并核验','Send and check'),verify,
        {variant:'primary',disabled:!selected.length||!area.trim()})));
}

function TermWindow({ctx,initial,close}) {
  const purpose=initial.purpose;
  const prefs=PR.fx.prefs(ctx);
  const project=ctx.state.project, projectRoot=project?.demo?null:project?.root;
  const [word,setWord]=React.useState(initial.term);
  const [field,setField]=React.useState(prefs.dictionaryField||prefs.translationResearchField||'');
  const [scope,setScope]=React.useState('all');
  const [journals,setJournals]=React.useState(prefs.dictionaryJournals!==false);
  const [variants,setVariants]=React.useState(false);
  const [review,setReview]=React.useState(false);
  const [options,setOptions]=React.useState(false);
  const [entry,setEntry]=React.useState(null), [stats,setStats]=React.useState(null);
  const [busy,setBusy]=React.useState(''), [error,setError]=React.useState('');
  const [expanded,expand]=React.useState(false), [pdf,setPDF]=React.useState(initial.source||null);
  const [limit,setLimit]=React.useState(8);
  const [clearing,setClearing]=React.useState(false);
  const intent=React.useRef(0);
  const controller=React.useRef(null);
  function cancel() {controller.current?.abort();controller.current=null;}
  React.useEffect(()=>{
    // Only an explicit shortcut with a selection starts a model request.
    if (!initial.auto) return cancel;
    const timer=window.setTimeout(()=>search(),0);
    return ()=>{window.clearTimeout(timer);cancel();};
  },[]);
  function reset(clearAI=true) {
    intent.current++;cancel();setClearing(false);setBusy('');setError('');setStats(null);setLimit(8);expand(false);
    if (clearAI) setEntry(null);
  }
  const term=word.trim();
  const query=entry && /\p{Script=Han}/u.test(term) ? entry.translation : term;
  async function search(local=false) {
    if (!term || busy) return;
    reset(!local);
    setOptions(false);
    const ctrl=new AbortController();
    controller.current=ctrl;
    const {signal}=ctrl;
    setBusy(local?'scan':'lookup');
    try {
      if (local) {
        const result=await scan({query,scope,journals,projectRoot,variants,purpose},signal,
          data=>{if(!signal.aborted)setStats(data);});
        if(!signal.aborted){setStats(result);if(purpose&&result.results.length)setReview(true);}
      } else {
        const result=await PR.api.call('smartTerm',{term,field,useChat:!!prefs.dictionaryChat},{timeout:50000,signal});
        if(!signal.aborted)setEntry(result);
      }
    } catch(err) {
      if(!signal.aborted){setStats(null);setError(PR.fx.errorText(err));}
    } finally { if(!signal.aborted)setBusy(''); }
  }
  async function preview(row,hit) {
    const ticket=++intent.current;
    setError('');
    try {
      const file=await call({...row.request,action:'textOpen'});
      if(ticket===intent.current)setPDF({...file,mark:{...hit}});
    } catch(e) {if(ticket===intent.current)setError(PR.fx.errorText(e));}
  }
  const title=purpose?purposeName(purpose)+t(' · 文献依据',' · Evidence'):t('智能词典','AI dictionary');
  const prompt=t('输入中文或英文术语','Enter a Chinese or English term');
  const scopeLabels={focus:t('重点参考','Priority'),included:t('工程参考','Project'),all:t('全部文献','Library')};
  const range=scope==='all'&&journals?t('全库期刊','All journals'):scopeLabels[scope]+(journals?t(' · 期刊',' · Journals'):'');
  const ready=stats&&!busy;
  const details=options&&h('div',{className:'pt-term-options'},
    h('div',{className:'pt-term-scope'},
      h('input',{className:'pr-input',value:field,maxLength:200,'aria-label':t('专业方向','Field'),placeholder:t('专业方向（可选）','Field (optional)'),onChange:e=>{reset();setField(e.target.value);}}),
      projectRoot&&h('select',{className:'pr-select',value:scope,'aria-label':t('文献范围','Scope'),onChange:e=>{reset(false);setScope(e.target.value);}},
        ['all','included','focus'].map(k=>h('option',{key:k,value:k},scopeLabels[k]))),
      h('label',null,h('input',{type:'checkbox',checked:journals,onChange:()=>{reset(false);setJournals(!journals);}}),t('仅期刊','Journals only')),
      h('label',null,h('input',{type:'checkbox',checked:variants,onChange:()=>{reset(false);setVariants(!variants);}}),
        t('合并连字符和空格写法','Include hyphen and space variants'))),
    h('div',{className:'pt-term-hint'},t('查词时仅发送词条、专业方向和术语表给模型。全文检索在本机进行。','Lookup sends your term, field and glossary to your model. Full text stays local.')),
    clearing?h('div',null,t('清除本机索引？PDF 和笔记会保留。','Clear indexes? PDFs and notes stay.'),
      button(t('取消','Cancel'),()=>setClearing(false)),
      button(t('确认清除','Clear'),async()=>{
        try {await call({action:'textClear'});reset(false);PR.getActions().toast(t('索引已清除','Index cleared'),'success');}
        catch(err){setError(PR.fx.errorText(err));}
      })):button(t('清除本机全文索引','Clear local text index'),()=>setClearing(true),{variant:'ghost'}));
  const goBack=()=>{intent.current++;setReview(false);setError('');};
  return h(PR.Modal,{open:true,width:pdf?900:550,title:pdf?t('原文定位','Original PDF'):review&&!purpose?t('文献用法核验','Check usage'):title,
    titleIcon:!pdf&&h(PR.TermIcon,{size:32}),className:'pt-terms pr-settings-solid',onClose:pdf&&!initial.source?()=>setPDF(null):close},
    pdf&&h(React.Fragment,null,
      h('div',{className:'pt-source'},button(initial.source?t('← 返回','← Back'):t('← 返回结果','← Results'),initial.source?close:()=>setPDF(null)),h('b',null,pdf.title),h('span',null,'p. '+pdf.mark.page)),
      h(PR.LibraryPages,{url:pdf.url,mark:pdf.mark,onPageCount:noop})),
    review&&h('div',{hidden:!!pdf},error&&h('div',{role:'alert'},error),
      h(TermEvidence,{stats,field,useChat:!!prefs.dictionaryChat,preview,back:goBack,purpose,attach:choice=>{initial.attach(choice);close();}})),
    !pdf&&!review&&
    h('div',{className:'pt-terms-inner'},
      h('form',{onSubmit:e=>{e.preventDefault();search(!!purpose);}},
        h('input',{autoFocus:true,placeholder:prompt,'aria-label':prompt,maxLength:160,value:word,
          onChange:e=>{reset();setWord(e.target.value);}}),
        button(busy?t('停止','Stop'):purpose?t('检索','Search'):t('查询','Look up'),busy?e=>{e.preventDefault();reset(false);}:undefined,
          {type:busy?'button':'submit',variant:'primary',disabled:!term})),
      entry&&h(Translation,{entry}),
      busy?h('div',{role:'status',className:'pt-term-hint'},h(PR.Spinner),stats?t('本地检索 ','Searching ')+stats.done+' / '+stats.total:
        busy==='lookup'?t('正在查询专业译法…','Looking up term…'):t('正在读取本地文献…','Reading local papers…')):
      h('div',{className:'pt-term-actions'},
        button(range,()=>{setOptions(!options);setClearing(false);},{variant:'ghost','aria-expanded':options,
          icon:h('svg',{width:17,height:17,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.65,strokeLinecap:'round','aria-hidden':true},
            h('path',{d:'M2 6h3m4 0h9M2 14h9m4 0h3'}),h('circle',{cx:7,cy:6,r:2}),h('circle',{cx:13,cy:14,r:2}))}),
        purpose?button(t('AI 查词','AI lookup'),()=>search(),{disabled:!term,variant:'ghost'}):
        button(entry?t('全文检索','Search full text'):t('检索原词','Search as typed'),()=>search(true),
          {icon:'search',className:'pt-term-search',variant:'ghost',disabled:!term})),
      details,
      error&&h('div',{role:'alert'},error),
      ready&&h('div',{className:'pt-counts'},
        h('div',{className:'pt-term-hint'},t('原文词频 · ','Full text · '),stats.query,variants&&t(' · 含连字符变体',' · incl. variants')),
        stats.available?h('div',{className:'pt-result-line'},
          h('div',null,h('b',null,stats.count),t(' 次',' hits'),'　',h('b',null,stats.results.length+' / '+stats.available),t(' 篇命中',' papers matched')),
          !!stats.count&&h('div',{className:'pt-count-actions'},
            button(purpose?t('选择片段','Select excerpts'):t('核对用法','Check usage'),()=>{setReview(true);setError('');},{className:'pt-check-usage'}),
            button(expanded?t('收起出处','Hide sources'):t('查看出处','Sources'),()=>expand(!expanded)))):
          h('div',null,t('当前范围没有可检索的全文。','No searchable papers in this scope.')),
        !!stats.available&&!stats.count&&h('div',{className:'pt-term-hint'},t('本次可读全文中未找到该表达。','No matches in the readable papers searched.')),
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
      ready&&expanded&&stats.results.length>limit&&button(t('更多文献','More papers'),()=>setLimit(limit+8))));
}
function Terms({ctx}) {
  const shortcut=PR.fx.prefs(ctx).dictionaryShortcut||'Ctrl+D';
  const [show,setShow]=React.useState(null);
  React.useEffect(()=>setShow(null),[ctx.state.project?.root]);
  React.useEffect(()=>{
    const receive=e=>setShow({...e.detail,root:ctx.state.project?.root});
    const key=e=>{
      if(e.target?.id==='pt-dict-key') {
        if(e.key==='Escape'){e.stopPropagation();e.target.blur();}
        return;
      }
      if(shortcutOf(e)!==shortcut) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || document.querySelector('.pt-terms')) return;
      const selected=selectedTerm();
      if (selected.length>160) {
        PR.getActions().toast(t('选中内容过长，请选择 160 个字符以内的词或短语。','Select up to 160 characters.'),'error');
        return;
      }
      open(selected,!!selected);
    };
    window.addEventListener('pt-terms',receive);
    window.addEventListener('keydown',key,true);
    return ()=>{window.removeEventListener('pt-terms',receive);window.removeEventListener('keydown',key,true);};
  },[shortcut,ctx.state.project?.root]);
  return show&&show.root===ctx.state.project?.root?h(TermWindow,{ctx,initial:show,close:()=>setShow(null),key:ctx.state.project?.root||'home'}):null;
}
PR.fx.registerFeature('terms',{id:'terms',order:150,
  overlays:ctx=>h(Terms,{ctx}),
  toolbarRight:ctx=>ctx.state.project?h(PR.IconButton,{key:'terms',icon:h(PR.TermIcon),size:'sm',title:t('智能词典','AI dictionary'),onClick:()=>open()}):null
});
