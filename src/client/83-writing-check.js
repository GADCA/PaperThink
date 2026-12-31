const fx = PR.fx;
const t = (zh,en) => PR.lang === 'en' ? en : zh;
const action = (label,onClick,disabled,primary=false) => h(PR.Button,{
  type:'button',size:'sm',variant:primary?'primary':'ghost',disabled,onClick,
},label);
const sessions = new Set();
// Nothing in this map is persisted to project preferences or forwarded to writers.
const autos=new Map();
function publish(root,data) {
  if(data?.enabled) autos.set(root,data);
  else autos.delete(root);
  fx.emit('auto-check-state',root);
}
function useAuto(root) {
  const [,redraw]=React.useReducer(n=>n+1,0);
  React.useEffect(()=>fx.on('auto-check-state',key=>{if(key===root) redraw();}),[root]);
  return autos.get(root);
}
const pauseText=code=>({
  limit:t('今日自动检查次数已用完','Daily automatic check limit reached'),
  permission:t('授权、模型或规则已变更，请关闭后重新确认','Permission, model or rules changed. Reauthorize to resume.'),
  service:t('检查服务异常，队列已暂停。请检查连接后重新开启。','Check service failed. Check the connection and enable again.'),
  counter:t('无法记录调用次数，已暂停','Cannot record usage. Paused.'),
  offline:t('自动检查已中断，请重新开启','Interrupted. Enable again.'),
})[code];

// One dispatch per pulse. Closing the document stops dispatch, even if a window disappears abruptly.
PR.useAutoObserver=function useAutoObserver(fctx) {
  const root=fx.projectRoot(fctx),relPath=fx.relPath(fctx),latest=fx.useLatest(fctx);
  const nonce=useAuto(root)?.nonce;
  React.useEffect(()=>{
    if(!nonce) return;
    let disposed=false, inFlight=false,previous='',scanned='';
    async function pulse() {
      const current=autos.get(root);
      if(disposed || inFlight || !current || current.nonce!==nonce || document.visibilityState==='hidden') return;
      if(current.relPath!==relPath || current.locale!==PR.lang) {PR.clearWritingCheck(root);return;}
      const versions=fx.annotationsOf(latest.current).filter(row=>row.status==='replied' && row.proposalVersion && !row.patchIssue)
        .map(row=>row.proposalVersion);
      const stamp=JSON.stringify(versions);
      // Wait for two equal observations of the completed reply before queueing.
      const changed=scanned!==stamp;
      const scan=stamp===previous && (changed || current.requested);
      previous=stamp;
      if (!scan && !current.active && !current.waiting && !current.paused) return;
      if (current.paused && current.paused!=='limit') return;
      if (current.paused==='limit' && !scan && current.day===new Date().toDateString()) return;
      inFlight=true;
      try {
        const data=await PR.api.call('writingCheck',{op:'autoPulse',projectRoot:root,nonce,scan,versions:scan && changed?versions:undefined});
        if(disposed || autos.get(root)?.nonce!==nonce) return;
        if(scan) scanned=stamp;
        if(data.paused && data.paused!==current.paused) fx.toastFor(latest.current,pauseText(data.paused),'info');
        if (!changed && current.requested && data.enabled && !data.active && !data.waiting &&
            !current.active && !current.waiting && current.paused===data.paused &&
            current.used===data.used && JSON.stringify(current.items)===JSON.stringify(data.items)) return;
        publish(root,{...current,...data,day:new Date().toDateString()});
      } catch {
        if(!disposed && autos.get(root)?.nonce===nonce) publish(root,{...current,paused:'offline'});
      } finally {inFlight=false;}
    }
    const timer=window.setInterval(pulse,1500);
    void pulse();
    return ()=>{disposed=true;window.clearInterval(timer);};
  },[root,relPath,nonce,PR.lang]);
};

function AutoSettings({root,relPath,model}) {
  const auto=useAuto(root);
  const [limit,setLimit]=React.useState('20');
  const [info,setInfo]=React.useState(null);
  const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState('');
  const live=React.useRef(true);
  React.useEffect(()=>{
    live.current=true;
    return ()=>{live.current=false;};
  },[]);
  async function change(op,requested=!!info?.requested) {
    setBusy(true);setError('');
    const params={projectRoot:root,model,relPath,locale:PR.lang,limit:Number(limit),requested};
    sessions.add(root);
    try {
      const data=await PR.api.call('writingCheck',{op,...params,ticket:info?.ticket,confirmed:op==='autoEnable'});
      if(!sessions.has(root)) return;
      if(op==='autoPreview') {if(live.current) setInfo(data);return;}
      publish(root,{...params,...data});
      setInfo(null);
    } catch(e) {setInfo(null);setError(fx.errorText(e));}
    finally {setBusy(false);}
  }
  return h('div',{className:'pt-check pt-check-auto'},
    h('div',{className:'pt-check-line'},
      h('strong',null,t('AI 改稿后自动检查','Check new AI drafts automatically')),
      h('span',null),
      auto ? action(t('关闭','Turn off'),()=>change('autoStop'),busy) :
        !info && action(t('开启…','Enable…'),()=>change('autoPreview'),busy || !model)),
    error && h('small',{role:'alert'},error),
    auto && h('small',{role:'status'},auto.paused?pauseText(auto.paused):
      (auto.requested?t('仅 MCP 指定 · 今日已用 ','MCP requests only · Used today '):
        t('本次打开期间 · 今日已用 ','This session · Used today '))+auto.used+'/'+auto.limit+
      (auto.active?t(' · 检查中',' · Checking'):'')+(auto.waiting?t(' · 排队 ',' · Queued ')+auto.waiting:'')),
    info && h(React.Fragment,null,
      h('small',null,info.provider+' · '+model+' · '+relPath),
      info.canRequest && h('label',null,t('检查范围','Check scope'),
        h('select',{value:info.requested?'requested':'all',disabled:busy,
          onChange:e=>change('autoPreview',e.target.value==='requested')},
          h('option',{value:'all'},t('所有新批注改稿','All new annotation drafts')),
          h('option',{value:'requested'},t('仅 MCP 指定的新改稿','Only new drafts requested via MCP')))),
      h('div',null,info.requested?t('仅本次打开期间。外部 AI 指定新批注改稿后，自动发送原文、改稿和适用规则，可能收费。检查结果不通过 MCP 返回。',
        'This session only. External requests send the original, revision and applicable rules for new drafts. Charges may apply. MCP receives no results.'):
      t('仅本次打开期间。内置或外部 AI 写回新改稿后，自动发送原文、改稿和适用规则，可能收费。检查意见仍需你确认才会转交。',
        'For this document session only. New built-in and external AI drafts send the original, revision and applicable rules. Charges may apply. Only you can approve sharing findings.')),
      h('label',null,t('本工程每日上限','Daily project limit'),
        h('input',{type:'number',min:1,max:100,value:limit,disabled:busy,
          onChange:e=>setLimit(e.target.value)}),t('次','calls')),
      h('small',null,t('今日已用 ','Used today ')+info.used+t(' 次 · 每次输入最多 12,000 字符，输出最多 2,048 Token。',' · Up to 12,000 input characters and 2,048 output tokens per request.')),
      h('div',{className:'pt-check-line'},
        action(t('确认开启','Confirm enable'),()=>change('autoEnable'),busy || !Number.isInteger(Number(limit)) || limit<1 || limit>100,true),
        action(t('取消','Cancel'),()=>setInfo(null),busy))));
}

PR.clearWritingCheck = (root,keepFiles=false) => {
  if (!sessions.has(root)) return;
  const keep=keepFiles===true && PR.fileTrackingActive(root);
  if (!keep) {sessions.delete(root);fx.emit('file-clear',root);}
  publish(root,null);
  fx.emit('check-cleared',root);
  PR.api.call('writingCheck',{op:keep?'clearReports':'clear',projectRoot:root}).catch(()=>{});
};
fx.on('model-connection',()=>sessions.forEach(PR.clearWritingCheck));

// A review uses only the configured connection. Never try a second service.
const reviewerDefaults=new Map([
  ['https://www.dmxapi.cn/v1',{id:'gemini-4-neon',name:'Gemini 4 Neon'}],
  ['https://api.deepseek.com',{id:'deepseek-flash',name:'DeepSeek Flash'}],
]);
PR.reviewChoice=function reviewChoice(apiBase,prefs,chosen=prefs.checkModel) {
  const preset=reviewerDefaults.get(apiBase);
  // Older selections weren't bound to a provider. Retire the old DeepSeek
  // presets, while allowing an explicit selection on this connection.
  const stale=prefs.checkModelBase ? prefs.checkModelBase!==apiBase :
    preset && ['deepseek-flash','deepseek-v4-pro'].includes(chosen);
  const selected=stale?'':chosen||'';
  return {preset,selected,model:selected || preset?.id || ''};
};
PR.CheckSettings = function CheckSettings({fctx,prefs,apiBase}) {
  const [models,setModels] = React.useState(null);
  const {selected,preset,model:reviewer}=PR.reviewChoice(apiBase,prefs);
  React.useEffect(()=>{
    let live = true;
    PR.api.call('chatConfig').then(c=>{ if(live) setModels(c.models || []); },()=>{ if(live) setModels([]); });
    return ()=>{ live=false; };
  },[apiBase]);
  return h('div',{className:'pr-think-models'},
    h('label',null,t('检查模型','Check model'),
      h('select',{value:selected, disabled:!models, onChange:e=>{
        PR.clearWritingCheck(fx.projectRoot(fctx),true);
        fx.setPref(fctx,'checkModelBase',apiBase);
        fx.setPref(fctx,'checkModel',e.target.value);
      }},
      h('option',{value:''},preset?t('默认 · ','Default · ')+preset.name:t('请选择模型','Select a model')),
      selected && !models?.some(m=>m.id===selected) &&
        h('option',{disabled:true,value:selected},selected),
      models?.map(m=>h('option',{key:m.id,value:m.id},m.label || m.id)))),
    h('label',null,t('点击帮我查','When clicked'),
      h('select',{'aria-label':t('点击帮我查','When clicked'),value:prefs.checkMode==='local'?'local':'direct',
        onChange:e=>fx.setPref(fctx,'checkMode',e.target.value)},
        h('option',{value:'direct'},t('直接 AI 复核（推荐）','Review with AI (default)')),
        h('option',{value:'local'},t('先在本机检查','Check locally first')))),
    h('small',null,prefs.checkMode==='local'?
      t('本机检查后，可预览并确认发送。','Preview and confirm before sending.'):
      t('点击即发送原文、改稿和适用规则，可能收费。','A click sends the original, draft and relevant rules. Charges may apply.')),
    models && !models.length && h('small',{role:'alert'},t('未获取到模型，请检查连接。','Check your model connection.')),
    fx.projectRoot(fctx) && fx.relPath(fctx) && !fx.project(fctx)?.demo &&
      h(AutoSettings,{key:JSON.stringify([fx.projectRoot(fctx),fx.relPath(fctx),reviewer]),
        root:fx.projectRoot(fctx),relPath:fx.relPath(fctx),model:reviewer}),
    fx.projectRoot(fctx) && fx.relPath(fctx) && !fx.project(fctx)?.demo &&
      h(PR.FileCheckSettings,{fctx,track:root=>sessions.add(root)}));
};

const percent = (hit,input) => hit == null || !input ? t('未知','Unknown') : (100*hit/input).toFixed(1)+'%';
const checkCost=(range,by=1)=>range && by?
  '¥'+(range.min/by).toFixed(5)+(range.min!==range.max?'–'+(range.max/by).toFixed(5):''):t('未知','Unknown');
const ratingLabels=()=>({
  helpful:t('有帮助','Helpful'),falseAlarm:t('有误报','False alarm'),missed:t('有漏检','Missed issue'),
});
function CheckStats({data}) {
  const secs=ms=>ms==null?'—':(ms/1000).toFixed(2)+' s';
  const labels={manual:t('手动','Manual'),auto:t('自动','Automatic'),mcp:t('MCP 指定','MCP only'),
    draft:t('仅改稿','Draft only'),neighbors:t('附前后句','Adjacent sentences'),paragraph:t('段落分析','Paragraph review'),bridge:t('段间衔接','Paragraph transitions'),
    basic:t('基础检查','Basic'),sources:t('附文献原句','With sources')};
  const row=(name,value)=>h('div',{className:'pt-check-metric'},h('span',null,name),h('b',null,value));
  const ratings=group=>group.rated>0 && h(React.Fragment,null,
    row(t('已评价 / 完成报告','Rated / completed reports'),group.rated+' / '+group.completed),
    row(Object.values(ratingLabels()).join(' / '),[group.helpful,group.falseAlarm,group.missed].join(' / ')));
  if(!data?.requests)return h('small',null,t('本次尚无模型请求','No requests yet'));
  return h('div',{className:'pt-check-stats'},
    row(t('复核完成 / 请求','Completed / requested'),data.completed+' / '+data.requests),
    row(t('有费用估算','Price coverage'),data.priced+' / '+data.requests),
    row(t('每次完成估算','Per completion'),checkCost(data.cost,data.completed)),
    row(t('输入缓存命中','Cached input'),percent(data.hit,data.input)),
    row(t('有缓存明细','Cache coverage'),data.measured+' / '+data.requests),
    row(t('本地复用','Reused results'),data.reused+' · '+percent(data.reused,data.reused+data.requests)),
    row(t('合并并发请求','Coalesced'),data.joined||0),
    row(t('含文献原句','With sources'),data.withSources||0),
    row(t('已转交 / 模型意见','Shared / AI findings'),data.forwarded+' / '+data.findings),
    ratings(data),
    [['trigger',t('按触发方式','By trigger'),data.groups],['kind',t('按检查内容','By content'),data.withSources && data.kinds],
      ['context',t('按上下文范围','By context'),(data.contexts?.neighbors || data.contexts?.paragraph || data.contexts?.bridge) && data.contexts]]
      .map(([id,title,series])=>series ? h('div',{key:id},h('small',null,title),
      Object.entries(series).map(([key,group])=>h('details',{key},
      h('summary',null,labels[key]+' · '+group.requests+t(' 次',' requests')+' · '+checkCost(group.cost)),
      row(t('完成 / 失败','Completed / failed'),group.completed+' / '+group.failed),
      row(t('输入缓存命中','Cached input'),percent(group.hit,group.input)),
      row(t('有缓存明细','Cache coverage'),group.measured+' / '+group.requests),
      row(t('已转交 / 模型意见','Shared / AI findings'),group.forwarded+' / '+group.findings),
      ratings(group),
      row(t('耗时中位数 / P95','Median / P95'),secs(group.median)+' / '+secs(group.p95)),
      h('small',null,t('最近完成 ','Last ')+group.samples+t(' 次复核，不含排队与本地复用。',' completed reviews, excluding queueing and local reuse.'))))) : null));
}
PR.CheckUsage = function CheckUsage({fctx,model}) {
  const projectRoot=fx.projectRoot(fctx);
  const [data,setData]=React.useState(null);
  const [open,setOpen]=React.useState(false);
  const [refresh,reload]=React.useReducer(n=>n+1,0);
  const auto=useAuto(projectRoot);
  React.useEffect(()=>{
    let here=true;
    if (projectRoot && model && sessions.has(projectRoot)) {
      PR.api.call('writingCheck',{op:'stats',details:true,projectRoot,model})
        .then(v=>{if(here)setData(v);},()=>{if(here)setData(null);});
    }
    return ()=>{here=false;};
  },[projectRoot,model,refresh,auto?.active,auto?.used]);
  React.useEffect(()=>{setData(null);},[projectRoot,model]);
  if (!sessions.has(projectRoot)) return null;
  return h('details',{className:'pt-check pt-check-session',onToggle:e=>setOpen(e.currentTarget.open)},
    h('summary',null,t('帮我查 · 本次工程会话','Check draft · Project session')+
      (data?.requests?' · '+data.requests+t(' 次 · 估算 ',' requests · Est. ')+checkCost(data.cost):'')),
    model && h('small',null,model),
    open && data && h(CheckStats,{data}),
    h('div',{className:'pt-check-line'},
      model && action(t('刷新统计','Refresh'),reload),
      action(t('清除检查缓存','Clear checks'),()=>{PR.clearWritingCheck(projectRoot);setData(null);})));
};


function reviewText(fctx,text) {
  return /[\\$_^]/.test(text)?h(PR.AnnotationMathText,{fctx,inline:true,text}):text;
}

function Coverage({report,fctx}) {
  const {glossary,entries,incomplete,omitted,coverage}=report.meta;
  const status={
    absent:t('未找到术语表','No glossary'), unreadable:t('术语表不可读或过大','Unreadable or oversized glossary'),
    unsupported:t('未识别到禁用词','No recognized terms'), partial:t('部分识别','Partial'),
    ok:t('已读取','Loaded'),
  }[glossary];
  return h('details',{className:'pt-check-coverage'},
    h('summary',null,h(PR.Icon,{name:'chevronDown',size:14}),t('本机检查范围','Local coverage')+
      (incomplete?t(' · TeX 解析不完整',' · Incomplete TeX'):'')+
      (omitted?t(' · 另有 ',' · ')+omitted+t(' 项未列出',' more omitted'):'')),
    h('div',null,t('本机比对公式、引用、量词和部分英文句式。AI 复核另行检查用词和含义。','Local checks compare math, references, qualifiers and some English structures. AI review also checks wording and meaning.')),
    h('div',null,'GLOSSARY.md · '+status+' · '+entries+t(' 个禁用词',' terms')),
    coverage.map(({id,hits})=>h('div',{key:id},id+' · ',reviewText(fctx,report.rules[id]),' · ',
      h('small',null,hits===null?t('需语义复核','Needs contextual review'):hits?t('匹配 ','Matches ')+hits:t('未匹配','No match')))));
}

function paragraphPosition(position){
  return ({start:t('段首','Opening'),middle:t('段中','Middle'),end:t('段末','Closing'),whole:t('整段','Whole paragraph')})[position];
}

function ParagraphText({paragraph,draft,fctx}){
  const box=React.useRef(null);
  React.useLayoutEffect(()=>{
    const node=box.current;
    const center=()=>{
      if(!node.clientHeight)return;
      const mark=node.querySelector('mark');
      const top=mark.getBoundingClientRect().top-node.getBoundingClientRect().top+node.scrollTop;
      node.scrollTop=Math.max(0,top-node.clientHeight/3);
    };
    const details=node.closest('details');
    center();
    details?.addEventListener('toggle',center);
    return ()=>details?.removeEventListener('toggle',center);
  },[paragraph,draft]);
  return h(React.Fragment,null,
    paragraph.adjacent?.previous && h('blockquote',{className:'pt-adjacent-text',tabIndex:0},t('前段 · ','Previous paragraph · '),reviewText(fctx,paragraph.adjacent.previous)),
    h('div',{className:'pt-paragraph-text',ref:box,tabIndex:0,
    'aria-label':t('本次检查的段落，高亮为改稿','Reviewed paragraph with the draft highlighted')},
    paragraph.left && reviewText(fctx,paragraph.left+' '),h('mark',null,reviewText(fctx,draft)),paragraph.right && reviewText(fctx,' '+paragraph.right)),
    paragraph.adjacent?.next && h('blockquote',{className:'pt-adjacent-text',tabIndex:0},t('后段 · ','Next paragraph · '),reviewText(fctx,paragraph.adjacent.next)));
}

function RelatedFinding({selected,paragraph,children}) {
  const [open,setOpen]=React.useState(false);
  return h('div',{className:'pt-check-related'},
    !selected && h('button',{type:'button','aria-expanded':open,onClick:()=>setOpen(!open)},
      h(PR.Icon,{name:'chevronDown',size:14}),
      paragraph ? (open?t('收起段落意见','Hide paragraph review'):t('另看段落意见','View related paragraph review')) :
        open?t('收起含义意见','Hide meaning review'):t('另看含义意见','View related meaning review')),
    (open || selected) && children);
}

function ChangeList({changes,fctx}){
  const [limit,show]=React.useState(3);
  const {kind,before,after,rows}=changes;
  const total=rows?.length??Math.max(before.length,after.length);
  function formulas(label,list){
    if(!list.length)return null;
    return h('div',{className:'pt-check-diff-row'},h('small',null,label),
      h('div',{className:'pt-check-equations'},list.slice(0,limit).map((expr,i)=>{
        const tex=/(?:^|[^\\])&|\\\\/.test(expr) && !/\\begin\b/.test(expr)?'\\begin{aligned}'+expr+'\\end{aligned}':expr;
        return h(PR.AnnotationMathText,{key:i,fctx,inline:true,text:'\\('+tex+'\\)'});
      })));
  }
  return h('div',{className:'pt-check-diff'},kind==='math'?h(React.Fragment,null,
    formulas(t('原文','Original'),before),formulas(t('改稿','Draft'),after)):
    rows.slice(0,limit).map(({key,before,after})=>{
      const number=PR.reviewReference(fctx,kind,key);
      const change=before===0 && after===1?t('新增','Added'):before===1 && after===0?t('已移除','Removed'):
        before+' → '+after+t(' 次',' times');
      return h('div',{key,className:'pt-check-diff-row'},
        h('small',null,change),
        h('div',null,number && h('b',null,number),h('code',null,key)));
    }),
    total>3 && h('button',{type:'button',className:'pt-check-more',onClick:()=>show(limit>=total?3:limit+6)},
      limit>=total?t('收起','Show less'):t('查看更多','Show more')+' · '+limit+' / '+total));
}

const isMajor=item=>!item.local && item.state==='issue' && !item.contextLimited && item.severity==='major';
function CheckFinding({item,rules,value,update,disabled,onLookup,grouped,children,fctx,localOnly,assessment}) {
  const level=localOnly || item.local ? undefined : isMajor(item)?'major':'minor';
  const priority=level && (level==='major'?t('重要','Important'):
    item.contextLimited?t('需结合上下文','Check context'):item.state==='uncertain'?t('待核实','Verify'):t('建议','Suggestion'));
  const label = item.title || {T:t('术语规范','Terminology'), C:t('可读性','Readability'), P:t('段落逻辑','Paragraph logic'), S:t('学术表达','Academic style'), M:t('原意与条件','Meaning and conditions')}[item.rule] || rules[item.rule];
  function toggleRow(e){
    if(disabled || e.defaultPrevented || e.target.closest('input,button,a,summary,[role="button"],[role="link"]'))return;
    // Expanded evidence and related findings have their own interactions.
    if(e.target.closest('.pt-check-finding,.pt-check-evidence,.pt-check-related')!==e.currentTarget)return;
    const selection=window.getSelection();
    if(selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(e.currentTarget))return;
    update(value===undefined ? item.suggestion : undefined);
  }
  const quote=!grouped && h('div',{className:'pt-check-quote'},item.source!=='diff' && h('small',null,item.source==='after'?t('改稿 · ','Draft · '):t('原文 · ','Original · ')),reviewText(fctx,item.quote),
    onLookup && action(t('查原文','Find sources'),onLookup,disabled));
  const suggestion=!item.changes && h('div',{className:'pt-check-suggestion'},reviewText(fctx,value ?? item.suggestion));
  return h('div',{className:'pt-check-finding','data-rule':item.rule,'data-severity':level,onClick:toggleRow},
    h('div',{className:'pt-check-caption'},h('input',{type:'checkbox',disabled,checked:value!==undefined,
      'aria-label':priority?priority+' · '+label:label,
      onChange:e=>update(e.target.checked ? item.suggestion : undefined)}),
      level && h('span',{className:'pt-check-level',title:priority,'aria-hidden':true}),
      h('strong',null,reviewText(fctx,label))),
    item.changes?h(ChangeList,{changes:item.changes,fctx}):item.local && quote,
    h('div',{className:'pt-check-reason'},reviewText(fctx,assessment || item.reason)),
    item.local?suggestion:h('details',{className:'pt-check-evidence'},
      h('summary',{'aria-label':label+' · '+t('摘录与建议','Excerpt and suggestion'),title:t('摘录与建议','Excerpt and suggestion')},
        h(PR.Icon,{name:'chevronDown',size:15})),
      h('div',null,quote,assessment && assessment!==item.reason && h('div',null,reviewText(fctx,item.reason)),suggestion)),
    children);
}

// Several distinct questions can concern the same sentence. Display it once,
// but keep every choice and its editable handoff text independent.
function findingGroups(rows){
  const groups=[],byAnchor=new Map();
  for(const row of rows){
    const key=!row.local && ['M','P','C'].includes(row.rule) && row.quote.length>=12 && row.source+'|'+row.quote;
    if(key && byAnchor.has(key))byAnchor.get(key).push(row);
    else {
      const group=[row];
      groups.push(group);
      if(key)byAnchor.set(key,group);
    }
  }
  return groups;
}

PR.WritingCheck = function WritingCheck({fctx,annotation,draft,model:chosenModel,dirty,disabled,onDeliver,fileSession,initialReport}) {
  const prefs=fx.prefs(fctx);
  const direct=!fileSession && prefs.checkMode!=='local';
  const apiBase=fx.state(fctx).settings?.apiBase;
  const [preview,setPreview] = React.useState(null);
  const [report,setReport] = React.useState(initialReport||null);
  const [localOpen,setLocalOpen]=React.useState(false);
  const [choices,setChoices] = React.useState({});
  const [attached,setAttached]=React.useState(null);
  const evidence=PR.useTermChoice('check',report?.selectionScope,report?.selectionScope);
  const confirming=!!preview?.pending;
  const sourceMode=!!report?.termReport;
  const compared=report?.termReport?.items.some(row=>['same','different'].includes(row.relation));
  const usageDiffers=report?.termReport?.items.some(row=>row.relation==='different');
  const sourceStatus=!compared ? t('依据不足','Insufficient evidence') :
    usageDiffers ? t('用法有差异','Usage differs') : t('未报告问题','No issues reported');
  const searchTerm=report?.issues.find(i=>i.rule==='T'&&i.quote.length<=160)?.quote ||
    report?.issues.find(i=>i.local && i.source==='after' && i.quote.length<=160)?.quote || '';
  const [busy,setBusy] = React.useState('');
  const [error,setError] = React.useState('');
  const projectRoot = fx.projectRoot(fctx);
  const generation = React.useRef(0);
  React.useEffect(()=>()=>{ generation.current++; },[]);
  const auto=useAuto(projectRoot);
  const state=!fileSession && !draft && auto?.items?.find(i=>i.version===annotation.proposalVersion)?.state;
  const model=preview?.model || (state==='ready' && auto.model) || PR.reviewChoice(apiBase,prefs,chosenModel || '').model;
  const [ignored,setIgnored]=React.useState(false);
  const [showTools,setShowTools]=React.useState(false);
  React.useEffect(()=>{
    if (state!=='ready' || ignored || (report && !report.local) || preview || busy || error) return;
    let active=true;
    const token=generation.current;
    PR.api.call('writingCheck',{...params,op:'autoView',nonce:auto.nonce,localReport:report?.id}).then(data=>{
      if(active && token===generation.current) {
        setPreview({ticket:data.ticket});
        setAttached(null);
        setReport(data.result);
      }
    },e=>{if(active && token===generation.current) setError(fx.errorText(e));});
    return ()=>{active=false;};
  },[state,auto?.nonce,ignored,report,preview,busy,error]);
  React.useEffect(()=>fx.on('check-cleared',root=>{
    if (root===projectRoot) { generation.current++; dismiss(); setBusy(''); }
  }),[projectRoot]);
  const params = {projectRoot,relPath:fx.relPath(fctx),id:annotation.id,
    proposalVersion:annotation.proposalVersion,model,draft,locale:PR.lang,fileSession};
  // Retain already selected feedback. Suppress a generic structural hint when
  // the model has located the same sentence and provided a specific suggestion.
  const shown=(report?.issues||[]).filter(row=>!row.local || row.rule!=='C' || choices[row.id]!==undefined ||
    !report.issues.some(x=>!x.local && x.rule==='C' && x.source==='after' && x.quote.length>=8 &&
      (row.quote.includes(x.quote)||x.quote.includes(row.quote))));
  const related=new Map(shown.filter(row=>row.relatedTo!=null).map(row=>[row.relatedTo,row]));
  const primary=shown.filter(row=>row.relatedTo==null);
  const main=report?.local ? primary : primary.filter(row=>!row.local).sort((a,b)=>Number(isMajor(b))-Number(isMajor(a)));
  // A single finding already has a summary. Keep the supporting detail
  // alongside the verbatim quote instead of repeating the verdict up front.
  const single=main.length===1 && !report.local && !sourceMode && !report.flow &&
    !main[0].contextLimited && !related.size && report.assessment;
  const localRows=report?.local ? [] : primary.filter(row=>row.local);
  const visibleLocal=localOpen ? localRows : localRows.filter(row=>choices[row.id]!==undefined);
  const selected = [...main.flatMap(row=>related.has(row.id)?[row,related.get(row.id)]:[row]),...localRows]
    .filter(row=>choices[row.id]!==undefined)
    .map(row=>({id:row.id,text:choices[row.id].trim()}));
  // Bulk selection must never include a collapsed alternative or overwrite
  // an author's edited choice of the other recommendation for this claim.
  const unpicked=main.filter(row=>choices[row.id]===undefined && choices[related.get(row.id)?.id]===undefined);
  const blocked = !!busy || disabled;
  const settings = () => PR.settingsFeature.open('checkModel');
  async function rate(tag) {
    if (blocked) return;
    const token=generation.current;
    setBusy('rate');
    setError('');
    try {
      const {ratings}=await PR.api.call('writingCheck',{op:'rate',projectRoot,model,report:report.id,
        tag,enabled:!report.ratings?.includes(tag)});
      if (token===generation.current) setReport(old=>old?.id===report.id?{...old,ratings}:old);
    } catch(e) {
      if (token===generation.current) setError(fx.errorText(e));
    } finally { if (token===generation.current) setBusy(''); }
  }
  async function request(op,fresh=false,selection=null,withContext=false,paragraph=false,bridge=false) {
    if (blocked) return;
    const token = generation.current;
    setBusy(op);
    setError('');
    sessions.add(projectRoot);
    const termChoice=op==='preview'?selection:op==='run'?preview?.selection:op==='deliver'?attached:null;
    let requestModel=model;
    const send = (operation=op,ticket=preview?.ticket) => PR.api.call('writingCheck',{...params,model:requestModel,op:fileSession&&operation==='deliver'?'filePublish':operation,confirmed:operation==='run'||operation==='deliver',
      local:op==='deliver' && report.local,localReport:report?.local ? report.id : undefined,
      withContext:op==='preview'?withContext:op==='run'?!!preview?.neighbors:op==='deliver'&&!!report?.withContext,
      paragraph:op==='preview'?paragraph:op==='run'?!!preview?.paragraph:op==='deliver'&&!!report?.flow,
      bridge:op==='preview'?bridge:op==='run'?!!preview?.paragraph?.adjacent:op==='deliver'&&!!report?.flow?.bridge,
      ticket,fresh,termChoice:termChoice || undefined,report:report?.id,
      selected:op==='deliver'?selected:undefined},{timeout:90000});
    try {
      if (op==='deliver') {
        await onDeliver(send);
        PR.removeCheckRow(fctx,params.id);
      }
      else {
        let authorization=preview;
        if (op==='preview' || op==='direct') {
          // A reopened project can precede the settings screen. Read the
          // local endpoint, without contacting the provider or loading keys.
          const base=apiBase || (await PR.api.call('getSettings')).apiBase;
          if (token!==generation.current) return;
          const choice=PR.reviewChoice(base,prefs,chosenModel || '');
          requestModel=choice.model;
          if(!requestModel)throw Error(t('请先为当前服务选择检查模型。','Choose a reviewer for this provider first.'));
          const info=await send('preview');
          if (token!==generation.current) return;
          if (!choice.selected && info.provider!==new URL(base).host)
            throw Error(t('请先为当前服务选择检查模型。','Choose a reviewer for this provider first.'));
          if (op==='preview') {
            setPreview({...info,selection,pending:true,fresh,cached:info.cached&&!fresh});
            return;
          }
          // One deliberate click covers the revision only. A different scope
          // (or an old ticket) must never authorize a larger request.
          if (!info.ticket || info.model!==requestModel || info.neighbors || info.paragraph || info.evidence)
            throw Error(t('检查范围已变更，请重新检查。','Review scope changed. Please try again.'));
          authorization=info;
        }
        const reviewed=op==='run'||op==='direct';
        const response = await send(reviewed?'run':op,authorization?.ticket);
        const result = fileSession&&op==='local'?response.report:response;
        if (token!==generation.current) return;
        setShowTools(false);
        if (reviewed && result.id!==report?.id) PR.removeCheckRow(fctx,params.id);
        // Keep the confirmed preview with its result, even if the author
        // opens and cancels a different preview. Never pass it to delivery.
        setReport(result.flow && preview?.paragraph ? {...result,reviewedText:{
          paragraph:preview.paragraph,draft:preview.paragraphDraft,
        }} : result);
        setAttached(termChoice);
        evidence.clear();
        setPreview(reviewed?{...authorization,pending:false}:null);
        setChoices(old=>Object.fromEntries(result.issues.filter(i=>i.local && old[i.id]!==undefined).map(i=>[i.id,old[i.id]])));
      }
    } catch(e) {
      if (token!==generation.current) return;
      setError(fx.errorText(e));
      if (op==='run' && confirming) setPreview(null);
    } finally { if (token===generation.current) setBusy(''); }
  }
  const title = t('帮我查','Check draft');
  const dismiss = () => {evidence.clear();setAttached(null);setPreview(null);setReport(null);setChoices({});setLocalOpen(false);setError('');};
  function ignore() {
    setIgnored(true);
    PR.removeCheckRow(fctx,params.id);
    if (auto && state==='ready') {
      PR.api.call('writingCheck',{...params,op:'autoIgnore',nonce:auto.nonce}).then(data=>{
        if(autos.get(projectRoot)?.nonce===auto.nonce) publish(projectRoot,{...auto,...data});
      }).catch(()=>{});
    }
    dismiss();
  }
  const usage = report?.usage;
  const cost = usage?.cost;
  const compact = !report && !error && (!state || ignored || state==='ready');
  const canExplore = report && !confirming && !evidence.choice;
  function renderGroup(group){
    const first=group[0],grouped=group.length>1;
    const finding=(item,hideQuote,child)=>h(CheckFinding,{key:item.id,item,fctx,localOnly:report.local,grouped:hideQuote,rules:report.rules,disabled:blocked || confirming,
      assessment:!confirming && item===main[0] && single,
      onLookup:!confirming && item.quote.length<=160 && (item.rule==='T'||item.local&&item.source==='after') &&
        item.quote!==searchTerm ? ()=>evidence.pick(item.quote):null,
      value:choices[item.id],update:v=>setChoices({...choices,[item.id]:v})},child);
    const findings=group.map(item=>{
      const peer=related.get(item.id);
      return finding(item,item!==first,peer && h(RelatedFinding,{key:report.id,paragraph:peer.rule==='P',selected:choices[peer.id]!==undefined},
        finding(peer,peer.quote===item.quote)));
    });
    return grouped?h('div',{key:first.id,className:'pt-finding-group'},findings):findings[0];
  }
  const toolsPanel=canExplore && showTools && h('div',{className:'pt-check-tools'},
    h('div',{className:'pt-check-line pt-check-actions'},
      action(t('查原文','Find sources'),()=>evidence.pick(report.termReport?.term || searchTerm),blocked),
      !report.local && !report.flow && action(t('段落分析','Review paragraph'),
        ()=>request('preview',false,attached,false,true),blocked),
      report.flow && !report.flow.bridge && !fileSession &&
        action(t('补看相邻段','Preview adjacent paragraphs'),()=>request('preview',false,attached,false,true,true),blocked),
      main.length>1 && action(!unpicked.length?t('全不选','Select none'):
        related.size?t('选主要意见','Select main findings'):localRows.length?t('全选 AI 意见','Select AI feedback'):t('全选','Select all'),
        ()=>setChoices(!unpicked.length?{}:
          {...choices,...Object.fromEntries(unpicked.map(row=>[row.id,row.suggestion]))}),blocked),
      !fileSession && !dirty && !report.edited && selected.length>0 &&
        h(PR.AddCheckRow,{fctx,params,report,selected,attached,disabled:blocked}),
      h(PR.GuideLink,{to:'review.check'})),
    main.length>0 && !single && report.assessment && h('div',{className:'pt-check-assessment'},reviewText(fctx,report.assessment)),
    h('div',{className:'pt-check-details'},
    localRows.length>0 && h('div',{className:'pt-check-local'},
      h('button',{type:'button','aria-expanded':localOpen,onClick:()=>setLocalOpen(v=>!v)},
        h(PR.Icon,{name:'chevronDown',size:14}),t('本机比对','Local comparison'),' · ',
        localRows.length===1 && localRows[0].title ? localRows[0].title : localRows.length),
      visibleLocal.map(row=>renderGroup([row]))),
    usage && h('details',null,h('summary',null,t('复核详情','Review details')+
      (report.reused?t(' · 本地复用',' · Reused'):'')),
      h('small',null,report.model+(sourceMode?'':t(' · 未查文献',' · No literature search'))+' · '+(report.elapsed/1000).toFixed(1)+' s · '+
        t('输入 / 输出 ','Input / output ')+(usage.input??'—')+' / '+(usage.output??'—')+
        t(' · 输入缓存命中 ',' · Cached input ')+percent(usage.hit,usage.input)+
        (cost?t(' · 估算 ¥',' · Est. ¥')+cost.min.toFixed(5)+(cost.max!==cost.min?'–'+cost.max.toFixed(5):''):
          t(' · 费用未知',' · Cost unknown'))),
      report.meta?.coverage.map(({id})=>h('div',{key:id},id+' · '+report.rules[id]+' · '+
        (report.issues.some(i=>!i.local && (i.rule===id || i.also?.includes(id)))?t('需查看','Review'):t('未报告问题','No findings')))),
      report.meta && h(Coverage,{report,fctx}),
      action(t('模型设置 ↗','Model settings ↗'),settings,blocked),
      !confirming && !evidence.choice && action(t('重新检查（可能收费）','Recheck (may incur charges)'),
        ()=>report.flow?request('preview',true,attached,false,true,!!report.flow.bridge):sourceMode?request('preview',true,attached):preview?.ticket?request('run',true):request('preview'),blocked)),
    !usage && report.meta && h(Coverage,{report,fctx}),
    canExplore && !report.local && h('details',{className:'pt-check-rate',key:report.id},
      h('summary',null,t('评价这次复核','Rate this review'),
        report.ratings?.length>0 && ' · '+report.ratings.map(tag=>ratingLabels()[tag]).join(' · ')),
      h('div',{className:'pt-check-line'},Object.entries(ratingLabels()).map(([key,label])=>
        h('button',{key,type:'button',disabled:blocked,'aria-pressed':!!report.ratings?.includes(key),onClick:()=>rate(key)},label))),
      h('small',null,t('仅本次工程会话可见。','Only visible in this project session.')))));
  const clear=report && !report.local && !main.length && (!sourceMode || (compared && !usageDiffers));
  const status=report?.local ? (main.length ? t('本机检查 · ','Local check · ')+main.length+t(' 项待核对',' to review') :
    t('本机检查未发现问题','No local findings')) :
    main.length ? (main.every(x=>x.contextLimited)?t('待核实上下文','Check context'):
      main.length+t(' 条意见',' comments')) :
      sourceMode ? sourceStatus : t('AI 暂无修改建议','No changes suggested by AI');
  return h('section',{className:fx.cls('pt-check',compact && 'pt-check-compact'),'aria-label':title},
    h('div',{className:'pt-check-line pt-check-head'},
      !report ? h(PR.Button,{
        size:'sm',className:'pt-check-start',
        icon:busy?h(PR.Spinner,{size:16}):'review',
        title, hintDetail:direct?(model?model+' · ':'')+t('发送原文、改稿和适用规则，可能收费。','Send original, draft and applicable rules. Charges may apply.'):
          t('先在本机检查改稿、公式和引用。','Check the draft, equations and citations locally first.'),
        'aria-busy':!!busy, disabled:blocked, onClick:()=>request(direct?'direct':'local'),
      },busy?t('检查中…','Checking…'):title) :
        h('strong',{className:'pt-check-title'},h(PR.Icon,{name:'review',size:17}),title),
      !report && h(PR.GuideLink,{to:'review.check'}),
      !report && error && action(t('模型设置 ↗','Model settings ↗'),settings,blocked),
      !report && error && direct && action(t('仅本机检查','Check locally'),()=>request('local'),blocked),
      report && h('span',{role:'status',title:report.model,'data-severity':clear?'clear':undefined},status),
      report && h('div',{className:'pt-check-line pt-check-controls'},
        canExplore && report.local && action(t('AI 复核','AI review'),()=>request('preview'),blocked),
        canExplore && h('button',{type:'button',className:'pt-check-tools-toggle','aria-expanded':showTools,
          'aria-label':t('更多复核操作','More review options'),title:t('更多','More'),onClick:()=>setShowTools(!showTools)},
          h('svg',{width:18,height:18,viewBox:'0 0 18 18',fill:'currentColor','aria-hidden':true},
            [3,9,15].map(cx=>h('circle',{key:cx,cx,cy:9,r:1.45})))),
        h('button',{type:'button',disabled:blocked,'aria-label':t('忽略','Dismiss'),title:t('收起复核结果','Dismiss review'),onClick:ignore},
          h(PR.Icon,{name:'close',size:16})))),
    toolsPanel,
    !report && !ignored && state && state!=='ready' && h('small',{role:'status'},
      state==='failed'?(pauseText(auto.paused)||t('自动检查未完成，可手动检查。','Automatic check incomplete. Try manually.')):
      auto.paused?pauseText(auto.paused):state==='running'?t('自动检查中…','Checking automatically…'):t('等待自动检查','Queued for checking')),
    error && h('div',{className:'prfx-err',role:'alert'},error,report && action(t('模型设置 ↗','Model settings ↗'),settings,blocked)),
    report && evidence.choice && !confirming && h('div',{className:'pt-check-line'},
      evidence.control(blocked),
      action(t('预览核验内容','Preview source check'),()=>request('preview',false,evidence.choice),blocked,true)),
    confirming && h(React.Fragment,null,
      h('small',null,preview.provider+' · '+preview.model),
      h('div',null,preview.cached?t('本地已有结果，可直接查看。','A local result is available.') :
        t('将原文、改稿和适用规则发给检查模型，可能收费。结果仅你可见。','Send the original, draft and applicable rules to the checker. Charges may apply. Findings stay private.')),
      h('div',{className:'pt-check-line'},action(preview.neighbors?t('移除邻句','Remove context'):t('附上前后句','Include context'),
        ()=>request('preview',preview.fresh,preview.selection,!preview.neighbors),blocked),
        action(preview.paragraph?t('取消段落分析','Remove paragraph'):t('段落分析','Review paragraph'),
          ()=>request('preview',preview.fresh,preview.selection,false,!preview.paragraph),blocked),
        preview.paragraph && !fileSession && action(preview.paragraph.adjacent?t('移除相邻段','Remove adjacent paragraphs'):t('附上相邻段','Include adjacent paragraphs'),
          ()=>request('preview',preview.fresh,preview.selection,false,true,!preview.paragraph.adjacent),blocked)),
      preview.paragraph && h('div',{className:'pt-source-preview'},
        h('small',null,t('改稿所在段落 · ','Revised paragraph · '),paragraphPosition(preview.paragraph.position)),
        h(ParagraphText,{fctx,paragraph:preview.paragraph,draft:preview.paragraphDraft}),
        h('small',null,preview.cached?t('仅查看本地结果','Cached result only'):
          preview.paragraph.adjacent?t('确认后仅附上所示段落。相邻段每侧最多一段，过长或无法安全提取时跳过。','Only the paragraphs shown will be included. Long or unsafe neighbors are skipped.'):
          t('高亮为改稿。确认后将一并发送段内上下文。','Draft highlighted. Confirm to include the surrounding paragraph.'))),
      preview.paragraph?.adjacent && report.flow && selected.length>0 && h('small',null,
        t('新报告将替换本轮 AI 意见，取消预览会保留原勾选。','A new report replaces the AI findings. Cancel to keep your selections.')),
      preview.neighbors && h('div',{className:'pt-source-preview'},
        h('small',null,preview.cached?t('缓存对应的邻句','Context of the cached check'):t('仅本次复核附带以下原文邻句','Extra source context for this check only')),
        preview.neighbors.previous && h('blockquote',null,t('前句 · ','Previous · '),reviewText(fctx,preview.neighbors.previous)),
        preview.neighbors.next && h('blockquote',null,t('后句 · ','Next · '),reviewText(fctx,preview.neighbors.next))),
      fileSession && !preview.cached && h('details',null,h('summary',null,t('将发送的段落文本','Paragraph text to send')),
        annotation.aiResponse.originalLatex&&h('pre',null,annotation.aiResponse.originalLatex),
        h('pre',null,annotation.aiResponse.proposedLatex)),
      preview.evidence && h('div',{className:'pt-source-preview'},
        h('strong',null,preview.evidence.term+' · '+preview.evidence.field),
        h('small',null,preview.cached?t('查看缓存不会重新发送片段。','Viewing a cached result sends nothing.'):
          t('还将发送以下题名、来源和原句，仅用于本次核验。','These titles, venues and passages will also be sent for this check.')),
        preview.evidence.samples.map(row=>h('div',{key:row.id},
          h('b',null,row.title),h('small',null,' · '+row.venue+' · p. '+row.locator.page),
          h('blockquote',null,row.excerpt))),
        !report.local && h('small',null,t('核验成功后将更新模型意见，请重新勾选。','Successful review replaces model findings. Select feedback again.'))),
      Object.keys(preview.rules).length>0 && h('details',null,h('summary',null,t('适用规则','Applicable rules')),
        Object.entries(preview.rules).map(([id,text])=>h('div',{key:id},text))),
      h('div',{className:'pt-check-line'},
        action(busy==='run'?t('检查中…','Checking…'):preview.cached?t('查看结果','View result'):t('确认检查','Run check'),
          ()=>request('run',preview.fresh),blocked,true),
        action(t('取消','Cancel'),()=>setPreview(null),blocked),
        action(t('模型设置 ↗','Model settings ↗'),settings,blocked))),
    report && h(React.Fragment,null,
      report.assessment && !main.length && !confirming && h('div',{className:'pt-check-assessment','data-severity':clear?'clear':undefined},reviewText(fctx,report.assessment)),
      report.flow && !confirming && h('details',{className:'pt-paragraph-flow'},
        h('summary',null,report.flow.bridge?t('段间衔接 · ','Transitions · '):t('段落分析 · ','Paragraph · '),paragraphPosition(report.flow.position),' · ',reviewText(fctx,report.flow.role)),
        report.reviewedText && h(ParagraphText,{fctx,...report.reviewedText}),
        h('div',null,h('strong',null,t('段落主旨','Purpose')),' ',reviewText(fctx,report.flow.goal)),
        h('div',null,h('strong',null,t('逻辑衔接','Connection')),' ',reviewText(fctx,report.flow.link))),
      report.flow?.comparison && !confirming && h('div',{className:'pt-check-comparison'},
        h('strong',null,t('本机核对','Local comparison')),' ',report.flow.comparison),
      sourceMode && h(PR.UsageReport,{report:report.termReport,root:projectRoot,
        role:compared?
          t('已核对原句','Sources checked'):t('已检索 · 依据不足','Searched · Insufficient evidence')}),
      main.length>0 && h('div',{className:'pt-check-list'},findingGroups(main).map(renderGroup)),
      !toolsPanel && localRows.filter(row=>choices[row.id]!==undefined).map(row=>renderGroup([row])),
      !confirming && selected.length>0 && (report.edited || dirty ?
        h('small',null,report.edited?t('临时微调稿仅供检查，恢复原改稿后可转交。','Restore the proposed draft to share feedback.'):
          t('请先保存批注。','Save the annotation before sharing.')) :
        h('div',{className:'pt-check-submit'},
          h('details',{className:'pt-check-outbox',key:report.id},
            h('summary',null,h(PR.Icon,{name:'chevronDown',size:14}),
              t('已选 '+selected.length+' 条','Selected '+selected.length),h('span',null,t('查看与编辑','Review and edit'))),
            h('small',null,t('只将以下内容写入共享批注。','Only the following text will be shared in the annotation.')),
            selected.map(({id})=>h('textarea',{key:id,className:'prfx-textarea',rows:2,maxLength:1200,
              disabled:blocked,value:choices[id],'aria-label':t('交付意见','Feedback to share')+' '+id,
              onChange:e=>setChoices({...choices,[id]:e.target.value})}))),
          action(fileSession?t('创建批注并转交','Create and share annotation'):t('同意并交给写作模型','Approve and share with writer'),
            ()=>request('deliver'),blocked || selected.some(row=>!row.text),true)))));
};

PR.cssParts.push(`
.pr-root:has(.prfx-anno-overlay,.pt-file-dialog) .pr-modal-mask:has(>.pr-settings-dialog){z-index:1600}
.pt-check{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0;overflow-wrap:anywhere;font-size:.94em;margin-block:6px}
.pt-check-session:not([open]){display:block}
.pt-check-stats{display:grid;gap:6px;font-size:.94em;line-height:1.6}
.pt-check-stats details{padding:6px 0;border-top:1px solid var(--dsw-alias-border-primary)}
.pt-check-stats summary{font-weight:600}
.pt-check-metric{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 12px;font-variant-numeric:tabular-nums}
.pt-check-metric b{font-weight:550}
.pt-check-line{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.pt-check-line>span{margin-right:auto}
.pt-check-rate .pt-check-line{margin-block:6px}
.pt-check-rate button{font:inherit;font-size:.93em;padding:4px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-primary);background:transparent;color:inherit;cursor:pointer}
.pt-check-rate button:is(:hover,[aria-pressed=true]){color:var(--dsw-alias-brand-primary);border-color:currentColor}
.pt-check-rate button[aria-pressed=true]{background:color-mix(in srgb,currentColor 10%,transparent);font-weight:600}
.pt-check-rate button:disabled{cursor:default}
.pt-check-head{gap:6px 8px}
.prfx-ai-card:has(> .pt-check-compact + .prfx-ai-card-actions){flex-flow:row wrap;align-items:center}
.prfx-ai-card:has(> .pt-check-compact + .prfx-ai-card-actions) > :is(.prfx-ai-card-head,.prfx-ai-reply){
  flex:1 0 100%;box-sizing:border-box;min-width:0
}
.prfx-ai-card > .pt-check-compact{margin-block:0}
.prfx-ai-card:has(> .pt-check) > .prfx-ai-card-actions{
  margin-inline-start:auto;justify-content:flex-end;padding-top:0;max-width:100%
}
.prfx-ai-card .prfx-btn-approve{
  --dsw-alias-state-success-primary:#167642;
  min-height:32px;border-radius:9px;white-space:normal
}
.pt-check-title{display:inline-flex;align-items:center;gap:6px}
.pt-check-title svg{color:var(--dsw-alias-brand-primary)}
.pt-check-head .pt-check-start{
  --check-accent:var(--dsw-alias-brand-primary);
  min-height:32px;padding:4px 12px;gap:6px;border-radius:9px;font-weight:600;line-height:1.4;
  color:color-mix(in srgb,var(--check-accent) 80%,var(--dsw-alias-label-primary));
  background:color-mix(in srgb,var(--check-accent) 9%,var(--dsw-alias-bg-overlay));
  border:1px solid color-mix(in srgb,var(--check-accent) 42%,var(--dsw-alias-bg-overlay))
}
.pt-check-head .pt-check-start:hover:not(:disabled){
  border-color:var(--check-accent);
  background:color-mix(in srgb,var(--check-accent) 16%,var(--dsw-alias-bg-overlay))
}
.pt-check-head .pt-check-start:focus-visible{outline:2px solid var(--check-accent);outline-offset:2px}
.pt-check-head .pt-check-start[aria-busy=true]{cursor:progress;opacity:1}
.prfx-ai-card:has(> .pt-check:not(.pt-check-compact)){
  border-color:var(--dsw-alias-border-l2);border-radius:12px
}
.prfx-ai-card-head ~ .pt-check:not(.pt-check-compact){padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1)}
.pt-check-controls{margin-inline-start:auto;gap:3px}
.pt-check-controls>button:not(.pr-btn),.pt-check-evidence>summary{
  display:grid;place-items:center;cursor:pointer;padding:0;width:28px;height:28px;
  color:var(--dsw-alias-label-secondary);background:transparent;border:0;border-radius:7px;list-style:none
}
.pt-check-controls>button:not(.pr-btn):is(:hover,[aria-expanded=true]),.pt-check-evidence>summary:hover{
  color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)
}
.pt-check-tools{display:grid;gap:8px;border-radius:9px;padding:10px 12px;background:var(--dsw-alias-bg-layer-2)}
.pt-check-tools .pt-check-actions{gap:6px}
.pt-check :is(summary,small){font-size:.92em;color:var(--dsw-alias-label-secondary);line-height:1.55}
.pt-check summary,.pt-check label{cursor:pointer}
.pt-check-list{min-width:0}
.pt-check-list:has(> :nth-child(5)){max-height:min(52vh,36em);overflow:auto;scrollbar-width:thin}
.pt-check-finding{position:relative;display:grid;grid-template-columns:minmax(0,1fr);gap:5px;
  padding:12px 4px 12px 27px;line-height:1.6}
.pt-check-finding:has(>.pt-check-caption>input:enabled){cursor:pointer}
.pt-check-finding :is(.pt-check-evidence,.pt-check-related){cursor:auto}
@media (hover:hover){
  .pt-check-finding:hover:has(>.pt-check-caption>input:enabled):not(:has(>.pt-check-evidence:hover,>.pt-check-related:hover)){
    background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,transparent)}
}
.pt-check-list>*+*,.pt-finding-group>*+*{border-block-start:1px solid var(--dsw-alias-border-l1)}
.pt-check-list>:first-child:is(.pt-check-finding),.pt-check-list>.pt-finding-group:first-child>:first-child{padding-top:5px}
.pt-check-list>:last-child:is(.pt-check-finding),.pt-check-list>.pt-finding-group:last-child>:last-child{padding-bottom:4px}
.pt-check-head [role=status],.pt-check .pt-check-diff-row>small,.pt-check .pt-check-coverage summary{
  color:var(--dsw-alias-label-secondary)}
.pt-check-head [role=status]{font-size:.9em}
.pt-check-reason{font-size:1em;color:var(--dsw-alias-label-primary);line-height:1.64}
.pt-check [data-severity=major]{--level-color:#d3373b}
.pt-check [data-severity=minor]{--level-color:#e8a000}
.pt-check [data-severity=clear]{--level-color:#16935b}
.pt-check-head [role=status][data-severity=clear]{
  display:inline-flex;align-items:center;gap:5px;line-height:1.6;font-weight:600;
  color:color-mix(in srgb,var(--level-color) 58%,var(--dsw-alias-label-primary))}
.pt-check-head [data-severity=clear]::before{
  content:"";width:7px;height:7px;border-radius:50%;background:var(--level-color)}
.pt-check-caption{position:relative;display:flex;align-items:flex-start;gap:7px;min-height:24px;margin-inline-end:28px}
.pt-check-caption>strong{min-width:0;font-size:.95em;font-weight:600}
.pt-check-level{flex:none;width:8px;height:8px;margin-block-start:calc(.76em - 4px);border-radius:2px;background:var(--level-color)}
.pt-check-diff{display:grid;gap:6px;padding:8px 11px;background:var(--dsw-alias-bg-layer-2);border-radius:7px;min-width:0}
.pt-check-diff-row{display:grid;grid-template-columns:5em minmax(0,1fr);gap:6px;align-items:baseline}
.pt-check-diff-row>small{font-size:.88em;font-variant-numeric:tabular-nums}
.pt-check-diff-row code{font-family:var(--pr-mono);font-size:.92em;overflow-wrap:anywhere}
.pt-check-diff-row b{font-weight:600;color:var(--dsw-alias-brand-primary);margin-inline-end:.65em}
.pt-check-equations{display:flex;gap:4px 16px;align-items:baseline;flex-wrap:wrap;min-width:0}
.pt-check-equations>span{overflow-x:auto;max-width:100%;padding:2px 0;scrollbar-width:thin}
.pt-check .pr-math-display{max-width:100%;overflow-x:auto}
.pt-check-more{justify-self:start;color:var(--dsw-alias-brand-primary);font:inherit;font-size:.9em;cursor:pointer;border:0;background:none}
.pt-check-coverage summary{display:inline-flex;align-items:center;gap:4px;border-radius:4px}
.pt-check-coverage summary::-webkit-details-marker{display:none}
.pt-check-coverage:not([open]) summary svg{transform:rotate(-90deg)}
.pt-check-coverage summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.pt-check-coverage>div{padding-inline-start:18px;color:var(--dsw-alias-label-secondary);font-size:.93em}
.pt-check-related{border-top:1px solid var(--dsw-alias-border-primary);padding-top:5px;margin-top:3px}
.pt-check-comparison{font-variant-numeric:tabular-nums;font-size:.95em;overflow-wrap:anywhere}
.pt-check-comparison strong{color:var(--dsw-alias-brand-primary);margin-inline-end:4px}
.pt-check-related>button{display:flex;align-items:center;gap:4px;font:inherit;font-size:.92em;color:var(--dsw-alias-label-secondary);background:none;padding:3px 0;border:0;cursor:pointer}
.pt-check-related>button:hover{color:var(--dsw-alias-brand-primary)}
.pt-check-related>button[aria-expanded=false] svg{transform:rotate(-90deg)}
.pt-check-related>.pt-check-finding{padding-block:5px 3px}
.pt-paragraph-text{max-height:15em;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65}
.pt-paragraph-text mark{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,transparent);color:inherit}
.pt-paragraph-flow{padding:8px 10px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);overflow-wrap:anywhere;line-height:1.6}
.pt-paragraph-flow summary{cursor:pointer;font-weight:600}
.pt-paragraph-flow div{margin-top:5px}
.pt-paragraph-flow .pt-paragraph-text{margin:9px 0;padding:7px 10px;border-inline-start:2px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1);border-radius:3px}
.pt-check-assessment{font-size:1.02em;line-height:1.65;padding:4px 0 4px 12px;border-inline-start:3px solid var(--level-color,var(--dsw-alias-brand-primary))}
.pt-check-evidence{height:0;margin-top:-5px}
.pt-check-evidence[open]{height:auto;margin-top:2px}
.pt-check-evidence>summary{position:absolute;inset-inline-end:0;top:10px}
.pt-check-list>.pt-check-finding:first-child>.pt-check-evidence>summary,
.pt-check-list>.pt-finding-group:first-child>:first-child>.pt-check-evidence>summary,
.pt-check-related .pt-check-evidence>summary{top:3px}
.pt-check-evidence[open]>summary svg{transform:rotate(180deg)}
.pt-check-evidence>summary::-webkit-details-marker,.pt-check-outbox>summary::-webkit-details-marker{display:none}
.pt-check-evidence>div{display:grid;gap:5px;min-width:0}
.pt-check-quote{font-size:.94em;padding:6px 10px;border-radius:7px;background:var(--dsw-alias-bg-layer-2)}
.pt-check-suggestion{font-size:.96em}
.pt-check-local{display:grid;gap:7px;grid-template-columns:minmax(0,1fr)}
.pt-check-local>button{display:inline-flex;align-items:center;gap:5px;justify-self:start;padding:0;cursor:pointer;font:inherit;font-size:.92em;line-height:1.55;color:var(--dsw-alias-label-secondary);background:none;border:0}
.pt-check-local>button[aria-expanded=false] svg{transform:rotate(-90deg)}
.pt-check-details{display:flex;align-items:flex-start;gap:6px 18px;flex-wrap:wrap}
.pt-check-details>details[open],.pt-check-local:has(.pt-check-finding){flex:1 0 100%;min-width:0}
.pt-check-details>details[open]>small{display:block;margin-block:6px}
.pt-check-details>details>summary{display:flex;align-items:center;gap:7px;list-style:none;width:fit-content;max-width:100%}
.pt-check-details>details>summary::before{content:'';flex:none;width:5px;height:5px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(-45deg);margin-inline:3px}
.pt-check-details>details[open]>summary::before{transform:rotate(45deg)}
.pt-check :is(summary,.pt-check-local>button):hover{color:var(--dsw-alias-brand-primary)}
.pt-check-finding input{position:absolute;inset-inline-start:-26px;top:4px;cursor:pointer;
  margin:0;width:16px;height:16px;accent-color:var(--dsw-alias-brand-primary)}
@media (forced-colors:none){
  .pt-check-finding input{appearance:none;box-sizing:border-box;border-radius:5px;
    border:1.5px solid color-mix(in srgb,var(--dsw-alias-label-secondary) 62%,transparent);background:transparent}
  .pt-check-finding input:hover{border-color:var(--dsw-alias-brand-primary)}
  .pt-check-finding input:checked{border-color:transparent;background:var(--dsw-alias-brand-primary)}
  .pt-check-finding input:checked::after{content:'';position:absolute;inset:1px auto auto 4px;width:4px;height:8px;
    border:solid white;border-width:0 2px 2px 0;transform:rotate(45deg)}
  .pt-check-finding input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
}
.pt-check-submit{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap;justify-content:space-between;
  border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px;margin-top:3px}
.pt-check-submit>button{margin-inline-start:auto;border-radius:8px;min-height:32px}
.pt-check-outbox{min-width:0}
.pt-check-outbox[open]{flex-basis:100%}
.pt-check-outbox>summary{display:flex;align-items:center;gap:5px;list-style:none;min-height:28px;width:fit-content}
.pt-check-outbox>summary span{margin-inline-start:3px;color:var(--dsw-alias-brand-primary)}
.pt-check-outbox:not([open])>summary svg{transform:rotate(-90deg)}
.pt-check-outbox textarea{display:block;width:100%;margin-top:6px;min-width:0;min-height:3.8em;box-sizing:border-box;font:inherit;resize:vertical}
.pt-check button{white-space:normal}
.pt-check .pt-source-preview{display:grid;gap:8px;min-width:0}
.pt-check blockquote{margin:5px 0;padding-left:10px;border-left:2px solid var(--dsw-alias-brand-primary);font-size:.94em;line-height:1.55}
.pt-adjacent-text{max-height:8em;overflow:auto;white-space:pre-wrap}
.pt-check .pt-use-report{margin:0}
.pt-check .pt-use-report>div{display:block}
body[data-ds-dark-theme] .pt-check .pt-use-report :is(summary,button){color:#97baff}
body[data-ds-dark-theme] .pt-check .pt-use-report [data-relation=same]{color:#65d79d}
body[data-ds-dark-theme] .pt-check .pt-use-report [data-relation=different]{color:#ff9f91}
.pt-check .pt-use-choice{max-width:100%}
.pt-check-auto{flex:1 0 100%;box-sizing:border-box;border-top:1px solid var(--dsw-alias-border-primary);padding-top:10px}
.pt-check-auto label{display:flex;align-items:center;gap:8px}
.pt-check-auto select{min-width:0;max-width:100%;padding:5px 8px;color:inherit;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-primary);border-radius:8px}
.pt-check-auto input{width:5em;background:var(--dsw-alias-bg-layer-2);color:inherit;border:1px solid var(--dsw-alias-border-primary);border-radius:6px;padding:4px}
`);
