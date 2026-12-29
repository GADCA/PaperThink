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

PR.CheckSettings = function CheckSettings({fctx,prefs}) {
  const [models,setModels] = React.useState(null);
  React.useEffect(()=>{
    let live = true;
    PR.api.call('chatConfig').then(c=>{ if(live) setModels(c.models || []); },()=>{ if(live) setModels([]); });
    return ()=>{ live=false; };
  },[]);
  return h('div',{className:'pr-think-models'},
    h('label',null,t('检查模型','Check model'),
      h('select',{value:prefs.checkModel || '', disabled:!models, onChange:e=>{
        PR.clearWritingCheck(fx.projectRoot(fctx),true);
        fx.setPref(fctx,'checkModel',e.target.value);
      }},
      h('option',{value:''},t('请选择模型','Select a model')),
      prefs.checkModel && !models?.some(m=>m.id===prefs.checkModel) &&
        h('option',{disabled:true,value:prefs.checkModel},prefs.checkModel),
      models?.map(m=>h('option',{key:m.id,value:m.id},m.label || m.id)))),
    models && !models.length && h('small',{role:'alert'},t('未获取到模型，请检查连接。','Check your model connection.')),
    fx.projectRoot(fctx) && fx.relPath(fctx) && !fx.project(fctx)?.demo &&
      h(AutoSettings,{key:JSON.stringify([fx.projectRoot(fctx),fx.relPath(fctx),prefs.checkModel]),
        root:fx.projectRoot(fctx),relPath:fx.relPath(fctx),model:prefs.checkModel || ''}),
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


function Coverage({report}) {
  const {glossary,entries,incomplete,omitted,coverage}=report.meta;
  const status={
    absent:t('未找到术语表','No glossary'), unreadable:t('术语表不可读或过大','Unreadable or oversized glossary'),
    unsupported:t('未识别到禁用词','No recognized terms'), partial:t('部分识别','Partial'),
    ok:t('已读取','Loaded'),
  }[glossary];
  return h('details',null,
    h('summary',null,t('本机检查范围','Local coverage')+
      (incomplete?t(' · TeX 解析不完整',' · Incomplete TeX'):'')+
      (omitted?t(' · 另有 ',' · ')+omitted+t(' 项未列出',' more omitted'):'')+
      (glossary==='ok'?'':' · '+status)),
    h('div',null,t('公式、引用、量词与部分英文句式 · 需人工核对','Math, references, qualifiers and selected English sentence patterns · verify manually')),
    h('div',null,'GLOSSARY.md · '+status+' · '+entries+t(' 个禁用词',' terms')),
    coverage.map(({id,hits})=>h('div',{key:id},id+' · '+report.rules[id]+' · ',
      h('small',null,hits===null?t('需语义复核','Needs contextual review'):hits?t('匹配 ','Matches ')+hits:t('未匹配','No match')))));
}

function paragraphPosition(position){
  return ({start:t('段首','Opening'),middle:t('段中','Middle'),end:t('段末','Closing'),whole:t('整段','Whole paragraph')})[position];
}

function ParagraphText({paragraph,draft}){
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
    paragraph.adjacent?.previous && h('blockquote',{className:'pt-adjacent-text',tabIndex:0},t('前段 · ','Previous paragraph · '),paragraph.adjacent.previous),
    h('div',{className:'pt-paragraph-text',ref:box,tabIndex:0,
    'aria-label':t('本次检查的段落，高亮为改稿','Reviewed paragraph with the draft highlighted')},
    paragraph.left && paragraph.left+' ',h('mark',null,draft),paragraph.right && ' '+paragraph.right),
    paragraph.adjacent?.next && h('blockquote',{className:'pt-adjacent-text',tabIndex:0},t('后段 · ','Next paragraph · '),paragraph.adjacent.next));
}

function CheckFinding({item,rules,value,update,disabled,onLookup,grouped}) {
  const label = item.title || {T:t('术语','Terminology'), C:t('可读性','Readability'), P:t('段落逻辑','Paragraph logic'), S:t('语体','Style'), M:t('含义','Meaning')}[item.rule] || rules[item.rule];
  return h('div',{className:'pt-check-finding','data-rule':item.rule},
    h('label',null,h('input',{type:'checkbox',disabled,checked:value!==undefined,
      onChange:e=>update(e.target.checked ? item.suggestion : undefined)}),
      h('strong',null,label),h('small',null,(item.local?t('本机','Local'):'AI')+(item.contextLimited?t(' · 仅看本句，待核实',' · Sentence only, verify context'):item.state==='uncertain'?t(' · 待核实',' · Verify'):['S','C'].includes(item.rule)?t(' · 表达建议',' · Suggestion'):item.rule==='M'?t(' · 请核对',' · Check'):''))),
    !grouped && h('div',null,item.source!=='diff' && h('small',null,item.source==='after'?t('改稿 · ','Draft · '):t('原文 · ','Original · ')),item.quote,
      onLookup && action(t('查原文','Find sources'),onLookup,disabled)),
    h('div',null,item.reason),
    value===undefined ? h('small',null,item.suggestion) :
      h('textarea',{className:'prfx-textarea',rows:2,maxLength:1200,disabled,value,
        'aria-label':t('交付意见','Feedback to share')+' '+item.id,onChange:e=>update(e.target.value)}));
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

PR.WritingCheck = function WritingCheck({fctx,annotation,draft,model,dirty,disabled,onDeliver,fileSession,initialReport}) {
  const [preview,setPreview] = React.useState(null);
  const [report,setReport] = React.useState(initialReport||null);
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
  const auto=useAuto(projectRoot);
  const state=!fileSession && !draft && auto?.items?.find(i=>i.version===annotation.proposalVersion)?.state;
  const [ignored,setIgnored]=React.useState(false);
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
  const groups=findingGroups(shown);
  const selected = groups.flat().filter(row=>choices[row.id]!==undefined)
    .map(row=>({id:row.id,text:choices[row.id].trim()}));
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
    const send = () => PR.api.call('writingCheck',{...params,op:fileSession&&op==='deliver'?'filePublish':op,confirmed:op==='run'||op==='deliver',
      local:op==='deliver' && report.local,localReport:report?.local ? report.id : undefined,
      withContext:op==='preview'?withContext:op==='run'?!!preview?.neighbors:op==='deliver'&&!!report?.withContext,
      paragraph:op==='preview'?paragraph:op==='run'?!!preview?.paragraph:op==='deliver'&&!!report?.flow,
      bridge:op==='preview'?bridge:op==='run'?!!preview?.paragraph?.adjacent:op==='deliver'&&!!report?.flow?.bridge,
      ticket:preview?.ticket,fresh,termChoice:termChoice || undefined,report:report?.id,
      selected:op==='deliver'?selected:undefined},{timeout:90000});
    try {
      if (op==='deliver') {
        await onDeliver(send);
        PR.removeCheckRow(fctx,params.id);
      }
      else if (op==='preview') {
        const info = await send();
        if (token===generation.current) setPreview({...info,selection,pending:true,fresh,cached:info.cached&&!fresh});
      }
      else {
        const response = await send();
        const result = fileSession&&op==='local'?response.report:response;
        if (token!==generation.current) return;
        if (op==='run' && result.id!==report?.id) PR.removeCheckRow(fctx,params.id);
        // Keep the confirmed preview with its result, even if the author
        // opens and cancels a different preview. Never pass it to delivery.
        setReport(result.flow && preview?.paragraph ? {...result,reviewedText:{
          paragraph:preview.paragraph,draft:preview.paragraphDraft,
        }} : result);
        setAttached(termChoice);
        evidence.clear();
        setPreview(op==='run'?{...preview,pending:false}:null);
        setChoices(old=>Object.fromEntries(result.issues.filter(i=>i.local && old[i.id]!==undefined).map(i=>[i.id,old[i.id]])));
      }
    } catch(e) {
      if (token!==generation.current) return;
      setError(fx.errorText(e));
      if (op==='run' && confirming) setPreview(null);
    } finally { if (token===generation.current) setBusy(''); }
  }
  const title = t('帮我查','Check draft');
  const dismiss = () => {evidence.clear();setAttached(null);setPreview(null);setReport(null);setChoices({});setError('');};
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
  return h('section',{className:fx.cls('pt-check',compact && 'pt-check-compact'),'aria-label':title},
    h('div',{className:'pt-check-line pt-check-head'},
      !report ? h(PR.Button,{
        size:'sm',className:'pt-check-start',
        icon:busy?h(PR.Spinner,{size:16}):'review',
        title, hintDetail:t('先在本机检查改稿、公式和引用。','Check the draft, equations and citations locally first.'),
        'aria-busy':!!busy, disabled:blocked, onClick:()=>request('local'),
      },busy?t('检查中…','Checking…'):title) :
        h('strong',{className:'pt-check-title'},h(PR.Icon,{name:'review',size:17}),title),
      h(PR.GuideLink,{to:'review.check'}),
      report && h('span',{role:'status'},shown.length && shown.every(x=>x.contextLimited)?
        t('待核实上下文','Check context'):shown.length ?
        t('需查看 ','Findings ')+shown.length :
        sourceMode ? sourceStatus : t('未发现匹配项','No findings')),
      report && h('div',{className:'pt-check-line pt-check-actions'},
        canExplore && action(t('查原文','Find sources'),
          ()=>evidence.pick(report.termReport?.term || searchTerm),blocked),
        canExplore && report.local && (model ? action(t('AI 复核','AI review'),()=>request('preview'),blocked):
          action(t('设置复核模型 ↗','Set review model ↗'),settings,blocked)),
        canExplore && !report.local && !report.flow && action(t('段落分析','Review paragraph'),
          ()=>request('preview',false,attached,false,true),blocked),
        canExplore && report.flow && !report.flow.bridge && !fileSession &&
          action(t('补看相邻段','Preview adjacent paragraphs'),()=>request('preview',false,attached,false,true,true),blocked),
        action(t('忽略','Dismiss'),ignore,blocked))),
    !report && !ignored && state && state!=='ready' && h('small',{role:'status'},
      state==='failed'?(pauseText(auto.paused)||t('自动检查未完成，可手动检查。','Automatic check incomplete. Try manually.')):
      auto.paused?pauseText(auto.paused):state==='running'?t('自动检查中…','Checking automatically…'):t('等待自动检查','Queued for checking')),
    error && h('div',{className:'prfx-err',role:'alert'},error),
    report?.meta && h(Coverage,{report}),
    report && evidence.choice && !confirming && h('div',{className:'pt-check-line'},
      evidence.control(blocked),
      model ? action(t('预览核验内容','Preview source check'),()=>request('preview',false,evidence.choice),blocked,true):
        action(t('设置复核模型 ↗','Set review model ↗'),settings,blocked)),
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
        h(ParagraphText,{paragraph:preview.paragraph,draft:preview.paragraphDraft}),
        h('small',null,preview.cached?t('仅查看本地结果','Cached result only'):
          preview.paragraph.adjacent?t('确认后仅附上所示段落。相邻段每侧最多一段，过长或无法安全提取时跳过。','Only the paragraphs shown will be included. Long or unsafe neighbors are skipped.'):
          t('高亮为改稿。确认后将一并发送段内上下文。','Draft highlighted. Confirm to include the surrounding paragraph.'))),
      preview.paragraph?.adjacent && report.flow && selected.length>0 && h('small',null,
        t('新报告将替换本轮 AI 意见，取消预览会保留原勾选。','A new report replaces the AI findings. Cancel to keep your selections.')),
      preview.neighbors && h('div',{className:'pt-source-preview'},
        h('small',null,preview.cached?t('缓存对应的邻句','Context of the cached check'):t('仅本次复核附带以下原文邻句','Extra source context for this check only')),
        preview.neighbors.previous && h('blockquote',null,t('前句 · ','Previous · '),preview.neighbors.previous),
        preview.neighbors.next && h('blockquote',null,t('后句 · ','Next · '),preview.neighbors.next)),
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
      report.flow && !confirming && h('details',{className:'pt-paragraph-flow'},
        h('summary',null,report.flow.bridge?t('段间衔接 · ','Transitions · '):t('段落分析 · ','Paragraph · '),paragraphPosition(report.flow.position),' · ',report.flow.role),
        report.reviewedText && h(ParagraphText,report.reviewedText),
        h('div',null,h('strong',null,t('段落主旨','Purpose')),' ',report.flow.goal),
        h('div',null,h('strong',null,t('逻辑衔接','Connection')),' ',report.flow.link)),
      sourceMode && h(PR.UsageReport,{report:report.termReport,root:projectRoot,
        role:compared?
          t('已核对原句','Sources checked'):t('已检索 · 依据不足','Searched · Insufficient evidence')}),
      usage && h('details',null,h('summary',null,(sourceMode?t('模型用量','Model usage'):t('模型判断 · 未查文献','Model judgment · No literature search'))+
        (report.reused?t(' · 本地复用',' · Reused'):'')),
        h('small',null,report.model+' · '+(report.elapsed/1000).toFixed(1)+' s · '+
          t('输入 / 输出 ','Input / output ')+(usage.input??'—')+' / '+(usage.output??'—')+
          t(' · 输入缓存命中 ',' · Cached input ')+percent(usage.hit,usage.input)+
          (cost?t(' · 估算 ¥',' · Est. ¥')+cost.min.toFixed(5)+(cost.max!==cost.min?'–'+cost.max.toFixed(5):''):
            t(' · 费用未知',' · Cost unknown'))),
        report.meta?.coverage.map(({id})=>h('div',{key:id},id+' · '+report.rules[id]+' · '+
          (report.issues.some(i=>i.rule===id || i.also?.includes(id))?t('需查看','Review'):t('未报告问题','No findings')))),
        action(t('模型设置 ↗','Model settings ↗'),settings,blocked),
        !confirming && !evidence.choice && action(t('重新检查（可能收费）','Recheck (may incur charges)'),
          ()=>report.flow?request('preview',true,attached,false,true,!!report.flow.bridge):sourceMode?request('preview',true,attached):preview?.ticket?request('run',true):request('preview'),blocked)),
      groups.map(group=>{
        const first=group[0],grouped=group.length>1;
        const findings=group.map(item=>h(CheckFinding,{key:item.id,item,grouped,rules:report.rules,disabled:blocked || confirming,
          onLookup:!confirming && item.quote.length<=160 && (item.rule==='T'||item.local&&item.source==='after') &&
            item.quote!==searchTerm ? ()=>evidence.pick(item.quote):null,
          value:choices[item.id],update:v=>setChoices({...choices,[item.id]:v})}));
        return grouped?h('div',{key:first.id,className:'pt-finding-group'},
          h('div',null,h('small',null,first.source==='after'?t('改稿 · ','Draft · '):t('原文 · ','Original · ')),first.quote),
          findings):findings[0];
      }),
      canExplore && !report.local && h('details',{className:'pt-check-rate',key:report.id},
        h('summary',null,t('评价这次复核','Rate this review'),
          report.ratings?.length>0 && ' · '+report.ratings.map(tag=>ratingLabels()[tag]).join(' · ')),
        h('div',{className:'pt-check-line'},Object.entries(ratingLabels()).map(([key,label])=>
          h('button',{key,type:'button',disabled:blocked,'aria-pressed':!!report.ratings?.includes(key),onClick:()=>rate(key)},label))),
        h('small',null,t('可多选，再点取消。仅在本次工程会话统计，不发送给模型。','Toggle any tags. Kept in this project session only, never sent to a model.'))),
      !confirming && report.issues.length>0 && (report.edited || dirty ?
        h('small',null,report.edited?t('当前为临时微调稿，仅供检查。恢复原改稿后可重新检查并转交。','Preview only. Restore the proposed draft to share feedback.'):
          t('批注有未保存的改动，暂不能交付。','Unsaved feedback. Sharing is disabled.')) :
        h(React.Fragment,null,
          selected.length>0 && h('small',null,t('仅将所选意见加入共享批注，供下轮重改。批注可能随工程同步。','Only selected comments enter the shared annotation for the next revision. It may sync.')),
          h('div',{className:'pt-check-line'},
            action(fileSession?t('创建批注并转交','Create and share annotation'):t('同意并交给写作模型','Approve and share with writer'),()=>request('deliver'),
              blocked || !selected.length || selected.some(row=>!row.text),true),
            !fileSession && h(PR.AddCheckRow,{fctx,params,report,selected,attached,disabled:blocked}),
            shown.length>1 && action(selected.length===shown.length?t('全不选','Select none'):t('全选','Select all'),
              ()=>setChoices(selected.length===shown.length?{}:
                Object.fromEntries(shown.map(row=>[row.id,choices[row.id]??row.suggestion]))),blocked))))));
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
.pt-check-line,.pt-check-finding label{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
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
.pt-check-actions .pr-btn-ghost:not(:last-child){
  border-color:var(--dsw-alias-border-l2);border-radius:8px;color:var(--dsw-alias-label-primary)
}
.pt-check :is(summary,small){font-size:.92em;color:var(--dsw-alias-label-secondary);line-height:1.55}
.pt-check summary,.pt-check label{cursor:pointer}
.pt-check-finding{display:grid;grid-template-columns:minmax(0,1fr);gap:5px;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.pt-finding-group{border-radius:10px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.pt-finding-group>div:first-child{padding:10px 12px 5px}
.pt-finding-group>.pt-check-finding{border-radius:0;background:transparent}
.pt-finding-group>.pt-check-finding+.pt-check-finding{border-top:1px solid color-mix(in srgb,currentColor 12%,transparent)}
.pt-paragraph-text{max-height:15em;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65}
.pt-paragraph-text mark{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,transparent);color:inherit}
.pt-paragraph-flow{padding:8px 10px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);overflow-wrap:anywhere;line-height:1.6}
.pt-paragraph-flow summary{cursor:pointer;font-weight:600}
.pt-paragraph-flow div{margin-top:5px}
.pt-paragraph-flow .pt-paragraph-text{margin:9px 0;padding:7px 10px;border-inline-start:2px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1);border-radius:3px}
.pt-check-finding[data-rule="P"] label strong,.pt-check-finding[data-rule="C"] label strong{color:var(--dsw-alias-brand-primary)}
.pt-check-finding:has(input:checked){box-shadow:inset 3px 0 var(--dsw-alias-brand-primary)}
.pt-check-finding input{margin:0;accent-color:var(--dsw-alias-brand-primary)}
.pt-check-finding textarea{width:100%;min-width:0;min-height:3.8em;box-sizing:border-box;font:inherit;resize:vertical}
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
