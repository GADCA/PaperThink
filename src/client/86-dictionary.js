const t=(zh,en)=>PR.lang==='en'?en:zh;
const call=(args,signal)=>PR.api.call('library',args,{timeout:90000,signal});
const button=(text,click,props={})=>h(PR.Button,{size:'sm',onClick:click,...props},text);
const noop=()=>{};
const open=(term='',auto=false,examples)=>window.dispatchEvent(new window.CustomEvent('pt-terms',{detail:{term,auto,examples}}));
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



async function scan({scope,projectRoot,journals,query,variants,purpose,examples,hints},signal,report) {
  const {session,papers}=await call({action:'textScope',projectRoot,scope,journals,purpose,ids:examples?.ids,revision:examples?.revision},signal);
  const summary={total:papers.length,done:0,available:0,missing:0,empty:0,duplicates:0,count:0,results:[],query,variants};
  const seen=new Set(),dois=new Set(),nearby=new Map();
  for (let paper=0;paper<papers.length;paper++) {
    signal.throwIfAborted();
    const record=papers[paper];
    let state='missing';
    if (record.doi && dois.has(record.doi)) state='duplicates';
    else for (let attachment=0;attachment<record.attachments;attachment++) {
      const request={session,paper,attachment,query,variants,suggest:!summary.count,hints};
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
        if (!summary.count) for (const match of data.similar||[]) {
          const id=match.term.toLowerCase();
          const row=nearby.get(id)||{...match,count:0,papers:0,title:record.title,request:{...request,key:data.key}};
          row.papers++;
          row.count+=match.count;
          nearby.set(id,row);
        }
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
  summary.similar=summary.count?[]:[...nearby.values()]
    .sort((a,b)=>b.score-a.score||b.papers-a.papers||b.count-a.count).slice(0,4);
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
    h('button',{type:'button',disabled,onClick:pick,title:choice?aspectNames()[choice.aspect]+' · '+choice.term:t('从本地文献选择范文片段','Select local excerpts')},
      h(PR.TermIcon,{size:18}),h('span',null,choice?choice.term:t('文献依据','Evidence')),
      choice&&h('b',null,choice.refs.length+t(' 篇',choice.refs.length===1?' paper':' papers'))),
    choice&&h('button',{type:'button',disabled,onClick:clear,'aria-label':t('移除文献依据','Remove evidence')},'×'));
  return {choice,control,clear};
};

const aspectNames=()=>({
  term:t('术语用法','Terminology'),sentence:t('句式表达','Sentence style'),
  paragraph:t('段落组织','Paragraph flow'),argument:t('论证方式','Argument'),
});
function evidenceLabels(aspect) {
  const analysis=aspect && aspect!=='term';
  return {
    same:analysis?t('可借鉴','Applicable'):t('用法一致','Same usage'),
    different:analysis?t('不宜套用','Not transferable'):t('用法不同','Different usage'),
    offField:t('领域不同','Different field'),uncertain:t('证据不足','Insufficient evidence'),
  };
}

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
  const labels=evidenceLabels(report.aspect);
  const heading=report.aspect && report.aspect!=='term'?aspectNames()[report.aspect]:t('用词核验','Usage check');
  const counts=Object.keys(labels).map(relation=>({
    relation,count:report.items.filter(item=>item.relation===relation).length,
  })).filter(({count})=>count);
  return h('details',{className:'pt-use-report'},
    h('summary',null,role&&role+' · ',heading,' · ',report.term,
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
  const [aspect,setAspect]=React.useState('term');
  const analysis=aspect!=='term';
  const quoteFor=hit=>aspect==='paragraph'||aspect==='argument'?hit.passage:hit;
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
  const labels={...evidenceLabels(aspect),usage:analysis?t('写法','Technique'):t('文献用法','Usage')};
  function stop() {
    request.current?.abort();
    setBusy(false);
  }
  async function verify() {
    if (busy || !area.trim() || !selected.length) return;
    const refs=selected.map(row=>{
      const {paper,attachment,key}=row.request;
      const hit=row.hits[chosen[row.key]];
      return {paper,attachment,key,page:hit.page,start:hit.start,excerpt:quoteFor(hit).excerpt};
    });
    if (purpose) {
      attach({purpose,aspect,confirmed:true,refs,session:selected[0].request.session,
        term:stats.query,field:area.trim(),variants:stats.variants});
      return;
    }
    setBusy(true);
    setError('');
    const ctrl=new AbortController();
    request.current=ctrl;
    try {
      const result=await PR.api.call('verifyTerm',{session:selected[0].request.session,term:stats.query,
        field:area.trim(),context:context.trim(),aspect,useChat,variants:stats.variants,confirmed:true,refs},
        {timeout:65000,signal:ctrl.signal});
      if (!ctrl.signal.aborted) setAnswer(result.items);
    } catch(e) {
      if (!ctrl.signal.aborted) setError(PR.fx.errorText(e));
    } finally { if (!ctrl.signal.aborted) setBusy(false); }
  }
  function sample(row,index) {
    const picked=chosen[row.key]!=null;
    const pos=chosen[row.key]??0,hit=row.hits[pos];
    const {excerpt,offset}=quoteFor(hit);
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
      h('div',{className:'pt-evidence-quote'},excerpt.slice(0,offset),
        h('mark',null,hit.match),excerpt.slice(offset+hit.match.length)),
      result&&h('div',{className:'pt-term-review'},h('span',{'data-verdict':result.relation},labels[result.relation]),result.reason),
      result?.advice&&h('div',{className:'pt-evidence-advice'},h('b',null,t('写作建议','Writing tip')),'　',result.advice));
  }
  return h('section',{className:'pt-evidence',ref:panel},
    h('div',{className:'pt-result-line'},button(t('← 返回词频','← Frequency'),back,{variant:'ghost'}),
      answer&&button(t('重新选择','Edit selection'),()=>setAnswer(null))),
    h('strong',null,answer&&aspectNames()[aspect]+' · ',stats.query),
    answer?h('div',{className:'pt-evidence-context'},h('span',{className:'pt-term-hint'},area),context.trim()&&h('div',null,context)):
      h(React.Fragment,null,
        h('div',{className:'pt-evidence-aspects',role:'group','aria-label':t('分析角度','Analysis focus')},
          Object.entries(aspectNames()).map(([key,name])=>h('button',{key,type:'button','aria-pressed':aspect===key,
            disabled:busy,onClick:()=>{if(key!==aspect){setAspect(key);choose({});setError('');}}},name))),
        h('input',{className:'pr-input',maxLength:200,value:area,disabled:busy,'aria-label':t('研究方向','Field'),
          placeholder:t('研究方向与子方向（必填）','Research field and specialty (required)'),onChange:e=>setArea(e.target.value)}),
        !purpose&&h('textarea',{className:'pr-input',rows:2,maxLength:600,value:context,disabled:busy,'aria-label':analysis?t('我的原稿','My draft'):t('我的原句或定义','My sentence or definition'),
          placeholder:analysis?t('可粘贴自己的原稿对照，留空只分析范文','Optionally paste your draft to compare'):t('粘贴原句或定义进行对比，留空只看文献用法','Paste a sentence or definition to compare, or leave empty for usage only'),onChange:e=>setContext(e.target.value)}),
        h('div',{className:'pt-result-line'},
          h('select',{className:'pr-select',disabled:busy,value:journal,'aria-label':t('筛选期刊','Filter by journal'),
            onChange:e=>{setJournal(e.target.value);choose({});setLimit(6);setError('');}},
            h('option',{value:''},t('全部命中文献','All matches')+' · '+stats.results.length),
            journals.map(j=>h('option',{value:j,key:j},j))),
          h('span',null,t('已选 ','Selected ')+selected.length+' / '+maximum))),
    answer&&h('div',{role:'status'},(analysis?t('已分析 ','Analyzed '):t('已核验 ','Checked '))+answer.length+t(' 处 · ',' excerpts · ')+
      Object.keys(labels).filter(k=>answer.some(v=>v.relation===k)).map(k=>labels[k]+' '+answer.filter(v=>v.relation===k).length).join(' · ')),
    (answer?selected:papers.slice(0,limit)).map(sample),
    !answer&&papers.length>limit&&button(t('更多文献','More papers'),()=>setLimit(limit+6),{disabled:busy}),
    error&&h('div',{role:'alert'},error),
    !answer&&h('div',{className:'pt-evidence-confirm'},
      busy?h('div',{role:'status'},h(PR.Spinner),t('正在分析所选片段…','Analyzing selected excerpts…')):
      h('div',{className:'pt-term-hint'},purpose?(purpose==='auto'?
        t('启动后，词条、方向、所选题名、来源与片段会发给本次各轮写作和独立审阅模型。终审可见改稿和摘要。','Selected metadata and excerpts go to the writer and reviewer each round. The judge sees revisions and summaries.'):
        t('启动「'+purposeName(purpose)+'」时，词条、方向、所选题名、来源与片段仅随本次任务发送给模型。','Send the term, field, selected titles, venues and excerpts only with this task.')):
        t('将检索词、方向、原稿和所选文献的题名、来源与片段发给词典模型。','Only the term, field, your draft and selected titles, venues and excerpts go to the model.')),
      busy?button(t('停止等待','Stop waiting'),stop):button(purpose?t('附到本次','Attach once'):analysis?t('发送并分析','Send and analyze'):t('发送并核验','Send and check'),verify,
        {variant:'primary',disabled:!selected.length||!area.trim()})));
}

function TermWindow({ctx,initial,close}) {
  const {purpose,examples}=initial;
  const prefs=PR.fx.prefs(ctx);
  const project=ctx.state.project, projectRoot=project?.demo?null:project?.root;
  const [word,setWord]=React.useState(initial.term);
  const [customField,setField]=React.useState(null);
  const [scope,setScope]=React.useState(examples?'examples':'all');
  const [journals,setJournals]=React.useState(prefs.dictionaryJournals!==false);
  const [variants,setVariants]=React.useState(false);
  const [review,setReview]=React.useState(false);
  const [options,setOptions]=React.useState(false);
  const [target,setTarget]=React.useState(null);
  const field=customField??((scope==='target'?target:examples)?.field||prefs.dictionaryField||prefs.translationResearchField||'');
  React.useEffect(()=>{
    if ((!options&&!purpose) || !projectRoot || examples || scope==='target') return;
    const controller=new AbortController();
    call({action:'journalInfo',projectRoot},controller.signal)
      .then(info=>{if (!controller.signal.aborted) setTarget(info.profile);}).catch(noop);
    return ()=>controller.abort();
  },[options,projectRoot,examples,scope,purpose]);
  const [entry,setEntry]=React.useState(null), [stats,setStats]=React.useState(null);
  const [busy,setBusy]=React.useState(''), [error,setError]=React.useState('');
  const [previous,setPrevious]=React.useState(null);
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
    setPrevious(null);
    if (clearAI) setEntry(null);
  }
  const term=word.trim();
  const query=entry && /\p{Script=Han}/u.test(term) ? entry.translation : term;
  async function search(local=false,candidate) {
    if (!term || busy) return;
    reset(!local);
    if (candidate) setPrevious(stats);
    setOptions(false);
    const ctrl=new AbortController();
    controller.current=ctrl;
    const {signal}=ctrl;
    setBusy(local?'scan':'lookup');
    try {
      if (local) {
        const hints=[...new Set([entry?.alternative,...(entry?.variants||[])].filter(Boolean))];
        const result=await scan({query:candidate||query,scope,journals,projectRoot,variants,purpose,hints,examples:scope==='target'?target:examples},signal,
          data=>{if(!signal.aborted)setStats(data);});
        if (!signal.aborted) {
          if (!result.count && !result.similar.length) result.unverified=hints.slice(0,3);
          setStats(result);
          if (candidate) expand(true);
          if (purpose&&result.results.length) setReview(true);
        }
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
  const title=examples?t('范文原文检索','Search journal examples'):purpose?purposeName(purpose)+t(' · 文献依据',' · Evidence'):t('智能词典','AI dictionary');
  const prompt=examples||purpose?t('输入术语或衔接词，如 however','Enter a term or transition, e.g. however'):t('输入中文或英文术语','Enter a Chinese or English term');
  const scopeLabels={target:t('目标期刊','Target journal'),focus:t('重点参考','Priority'),included:t('工程参考','Project'),all:t('全部文献','Library')};
  const range=scope==='target'?scopeLabels.target:examples?examples.ids.length+t(' 篇范文',' examples'):scope==='all'&&journals?t('全库期刊','All journals'):scopeLabels[scope]+(journals?t(' · 期刊',' · Journals'):'');
  const ready=stats&&!busy;
  const details=options&&h('div',{className:'pt-term-options'},
    h('div',{className:'pt-term-scope'},
      h('input',{className:'pr-input',value:field,maxLength:200,'aria-label':t('专业方向','Field'),placeholder:t('专业方向（可选）','Field (optional)'),onChange:e=>{reset();setField(e.target.value);}}),
      !examples&&projectRoot&&h('select',{className:'pr-select',value:scope,'aria-label':t('文献范围','Scope'),onChange:e=>{reset(false);setScope(e.target.value);}},
        (target?['all','included','focus','target']:['all','included','focus']).map(k=>h('option',{key:k,value:k},scopeLabels[k]))),
      !examples&&scope!=='target'&&h('label',null,h('input',{type:'checkbox',checked:journals,onChange:()=>{reset(false);setJournals(!journals);}}),t('仅期刊','Journals only')),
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
  return h(PR.Modal,{open:true,width:pdf?900:review?660:550,title:pdf?t('原文定位','Original PDF'):review&&!purpose?t('范文分析','Analyze examples'):title,
    guide:review?'dictionary.evidence':examples?'library.examples':'dictionary.query',titleIcon:!pdf&&(examples?h(PR.Icon,{name:'quotes',size:22}):h(PR.TermIcon,{size:32})),className:'pt-terms pr-settings-solid',onClose:pdf&&!initial.source?()=>setPDF(null):close},
    pdf&&h(React.Fragment,null,
      h('div',{className:'pt-source'},button(initial.source?t('← 返回','← Back'):t('← 返回结果','← Results'),initial.source?close:()=>setPDF(null)),h('b',null,pdf.title),h('span',null,'p. '+pdf.mark.page)),
      h(PR.LibraryPages,{url:pdf.url,mark:pdf.mark,onPageCount:noop})),
    review&&h('div',{hidden:!!pdf},error&&h('div',{role:'alert'},error),
      h(TermEvidence,{stats,field,useChat:!!prefs.dictionaryChat,preview,back:goBack,purpose,attach:choice=>{initial.attach(choice);close();}})),
    !pdf&&!review&&
    h('div',{className:'pt-terms-inner'},
      (examples||scope==='target')&&h('div',{className:'pt-term-hint'},(examples||target).journal),
      h('form',{onSubmit:e=>{e.preventDefault();search(!!purpose||!!examples);}},
        h('input',{autoFocus:true,placeholder:prompt,'aria-label':prompt,maxLength:160,value:word,
          onChange:e=>{reset();setWord(e.target.value);}}),
        button(busy?t('停止','Stop'):purpose||examples?t('检索','Search'):t('查询','Look up'),busy?e=>{e.preventDefault();reset(false);}:undefined,
          {type:busy?'button':'submit',variant:'primary',disabled:!term})),
      entry&&h(Translation,{entry}),
      busy?h('div',{role:'status',className:'pt-term-hint'},h(PR.Spinner),stats?t('本地检索 ','Searching ')+stats.done+' / '+stats.total:
        busy==='lookup'?t('正在查询专业译法…','Looking up term…'):t('正在读取本地文献…','Reading local papers…')):
      h('div',{className:'pt-term-actions'},
        button(range,()=>{setOptions(!options);setClearing(false);},{variant:'ghost','aria-expanded':options,
          icon:h('svg',{width:17,height:17,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.65,strokeLinecap:'round','aria-hidden':true},
            h('path',{d:'M2 6h3m4 0h9M2 14h9m4 0h3'}),h('circle',{cx:7,cy:6,r:2}),h('circle',{cx:13,cy:14,r:2}))}),
        purpose&&target&&scope!=='target'&&!options&&button(scopeLabels.target,()=>{reset(false);setScope('target');},
          {variant:'ghost',className:'pt-target-scope',title:target.journal,icon:'quotes'}),
        !purpose&&button(t('模型设置','Model settings'),()=>{close();PR.settingsFeature.open('dictionary');},{variant:'ghost',icon:'settings'}),
        !purpose&&button(t('表达库','Expressions'),()=>PR.openExpressions({query:term}),
          {variant:'ghost',icon:'quotes',className:'pe-shelf-open'}),
        purpose||examples?button(t('AI 查词','AI lookup'),()=>search(),{disabled:!term,variant:'ghost'}):
        button(entry?t('全文检索','Search full text'):t('检索原词','Search as typed'),()=>search(true),
          {icon:'search',className:'pt-term-search',variant:'ghost',disabled:!term})),
      details,
      error&&h('div',{role:'alert'},error),
      !busy&&previous&&button(t('← 返回相近表达','← Back to alternatives'),()=>{
        reset(false);setStats(previous);
      },{className:'pt-back-nearby',variant:'ghost'}),
      ready&&h('div',{className:'pt-counts'},
        h('div',{className:'pt-term-hint'},t('原文词频 · ','Full text · '),stats.query,variants&&t(' · 含连字符变体',' · incl. variants')),
        stats.available?h('div',{className:'pt-result-line'},
          h('div',null,h('b',null,stats.count),t(' 次',' hits'),'　',h('b',null,stats.results.length+' / '+stats.available),t(' 篇命中',' papers matched')),
          !!stats.count&&h('div',{className:'pt-count-actions'},
            button(purpose?t('选择片段','Select excerpts'):t('范文分析','Analyze examples'),()=>{setReview(true);setError('');},{className:'pt-check-usage'}),
            button(expanded?t('收起出处','Hide sources'):t('查看出处','Sources'),()=>expand(!expanded)))):
          h('div',null,t('当前范围没有可检索的全文。','No searchable papers in this scope.')),
        !!stats.available&&!stats.count&&h('div',{className:'pt-term-hint'},t('本次可读全文中未找到该表达。','No matches in the readable papers searched.')),
        stats.unverified?.length>0&&h('div',{className:'pt-nearby'},
          h('strong',null,t('AI 备选 · 当前未找到原文依据','AI suggestions · no supporting matches')),
          h('span',null,stats.unverified.join(' · '))),
        stats.similar?.length>0&&h('section',{className:'pt-nearby'},
          h('strong',null,t('原文中的相近表达','Related phrases in your PDFs')),
          stats.similar.map(row=>h('div',{key:row.term},
            h('button',{type:'button',className:'pt-nearby-term',onClick:()=>search(true,row.term)},
              h('b',null,row.term),h('span',null,t('查全部出处','Search all'),' →')),
            h('button',{type:'button',className:'pt-nearby-page',onClick:()=>preview(row,row.hit)},
              h('span',null,row.hit.before,h('mark',null,row.hit.match),row.hit.after),
              h('small',null,row.title,' · p. ',row.hit.page)))),
          h('small',null,t('相近写法可能含义不同，请结合原句核对。','Check the context before using a phrase.'))),
        scope==='target'&&!stats.available&&h('small',null,t('可在文献范围中选择其他来源。','Select another scope to broaden the search.')),
        !examples&&scope!=='target'&&!stats.available&&(journals||scope!=='all')&&h('small',null,t('可取消「仅期刊」或扩大文献范围后再查。','Try a wider scope.')),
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
  const shortcut=PR.fx.prefs(ctx).dictionaryShortcut??'Ctrl+D';
  const [show,setShow]=React.useState(null);
  React.useEffect(()=>setShow(null),[ctx.state.project?.root]);
  React.useEffect(()=>{
    const receive=e=>setShow({...e.detail,root:ctx.state.project?.root});
    const key=e=>{
      if(e.target?.dataset?.hotkey) {
        if(e.key==='Escape'){e.stopPropagation();e.target.blur();}
        return;
      }
      if(!shortcut || PR.shortcutOf(e)!==shortcut) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || document.querySelector('.pt-terms,.pe-shelf')) return;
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
  toolbarRight:ctx=>ctx.state.project?h(PR.IconButton,{key:'terms',icon:'dictionary',size:'sm',title:t('智能词典','AI dictionary'),onClick:()=>open()}):null
});
