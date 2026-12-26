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
  permission:t('模型连接或规则已变更，请关闭后重新授权','Connection or rules changed. Turn off and authorize again.'),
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
      const scan=stamp===previous && scanned!==stamp;
      previous=stamp;
      if (!scan && !current.active && !current.waiting && !current.paused) return;
      if (current.paused && current.paused!=='limit') return;
      if (current.paused==='limit' && !scan && current.day===new Date().toDateString()) return;
      inFlight=true;
      try {
        const data=await PR.api.call('writingCheck',{op:'autoPulse',projectRoot:root,nonce,scan,versions:scan?versions:undefined});
        if(disposed || autos.get(root)?.nonce!==nonce) return;
        if(scan) scanned=stamp;
        if(data.paused && data.paused!==current.paused) fx.toastFor(latest.current,pauseText(data.paused),'info');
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
  async function change(op) {
    setBusy(true);setError('');
    const params={projectRoot:root,model,relPath,locale:PR.lang,limit:Number(limit)};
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
      t('本次打开期间 · 今日已用 ','This session · Used today ')+auto.used+'/'+auto.limit+
      (auto.active?t(' · 检查中',' · Checking'):'')+(auto.waiting?t(' · 排队 ',' · Queued ')+auto.waiting:'')),
    info && h(React.Fragment,null,
      h('small',null,info.provider+' · '+model+' · '+relPath),
      h('div',null,t('仅本次打开期间。内置或外部 AI 写回新改稿后，自动发送原文、改稿和适用规则，可能收费。检查意见仍需你确认才会转交。',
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
    h('small',null,models && !models.length ? t('未获取到模型，请检查连接。','Check your model connection.') :
      t('建议使用轻量模型。','Choose a lightweight model.')),
    fx.projectRoot(fctx) && fx.relPath(fctx) && !fx.project(fctx)?.demo &&
      h(AutoSettings,{key:JSON.stringify([fx.projectRoot(fctx),fx.relPath(fctx),prefs.checkModel]),
        root:fx.projectRoot(fctx),relPath:fx.relPath(fctx),model:prefs.checkModel || ''}),
    fx.projectRoot(fctx) && fx.relPath(fctx) && !fx.project(fctx)?.demo &&
      h(PR.FileCheckSettings,{fctx,track:root=>sessions.add(root)}));
};

const percent = (hit,input) => hit == null || !input ? t('未知','Unknown') : (100*hit/input).toFixed(1)+'%';
PR.CheckUsage = function CheckUsage({fctx,model}) {
  const projectRoot = fx.projectRoot(fctx);
  const [data,setData] = React.useState(null);
  React.useEffect(()=>{
    let here = true;
    if (projectRoot && model && sessions.has(projectRoot)) {
      PR.api.call('writingCheck',{op:'stats',projectRoot,model}).then(v=>{ if(here) setData(v); },()=>{});
    }
    return ()=>{ here=false; };
  },[projectRoot,model]);
  if (!sessions.has(projectRoot)) return null;
  return h('details',{className:'pt-check'},
    h('summary',null,t('帮我查 · 本次工程会话','Check draft · Project session')+(model?' · '+model:'')),
    !!data?.requests && h('small',null,t('手动 ','Manual ')+(data.requests-(data.automatic||0))+
      t(' · 自动 ',' · Automatic ')+(data.automatic||0)+t(' · 含原句 ',' · With sources ')+(data.withSources||0)+t(' · 合并 ',' · Coalesced ')+(data.joined||0)+t(' · 本地复用 ',' · Reused ')+data.reused+
      t(' · 输入缓存命中 ',' · Cached input ')+percent(data.hit,data.input)+
      t(' · 有明细 ',' · Measured ')+data.measured+'/'+data.requests),
    action(t('清除检查缓存','Clear checks'),()=>{PR.clearWritingCheck(projectRoot);setData(null);}));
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
    h('div',null,t('公式、引用键、交叉引用与标签 · 仅比对文本变化','Math, citations, references and labels · text comparison only')),
    h('div',null,'GLOSSARY.md · '+status+' · '+entries+t(' 个禁用词',' terms')),
    coverage.map(({id,hits})=>h('div',{key:id},id+' · '+report.rules[id]+' · ',
      h('small',null,hits===null?t('需语义复核','Needs contextual review'):hits?t('匹配 ','Matches ')+hits:t('未匹配','No match')))));
}

function CheckFinding({item,rules,value,update,disabled,onLookup}) {
  const label = item.title || {T:t('术语','Terminology'), S:t('表达','Style'), M:t('含义','Meaning')}[item.rule] || rules[item.rule];
  return h('div',{className:'pt-check-finding'},
    h('label',null,h('input',{type:'checkbox',disabled,checked:value!==undefined,
      onChange:e=>update(e.target.checked ? item.suggestion : undefined)}),
      h('strong',null,label),h('small',null,(item.local?t('本机','Local'):'AI')+(item.state==='uncertain'?t(' · 待核实',' · Verify'):''))),
    h('div',null,item.source!=='diff' && h('small',null,item.source==='after'?t('改稿 · ','Draft · '):t('原文 · ','Original · ')),item.quote,
      onLookup && action(t('查原文','Find sources'),onLookup,disabled)),
    h('div',null,item.reason),
    value===undefined ? h('small',null,item.suggestion) :
      h('textarea',{className:'prfx-textarea',rows:2,maxLength:1200,disabled,value,
        'aria-label':t('交付意见','Feedback to share')+' '+item.id,onChange:e=>update(e.target.value)}));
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
  const selected = (report?.issues || []).filter(row=>choices[row.id]!==undefined)
    .map(row=>({id:row.id,text:choices[row.id].trim()}));
  const blocked = !!busy || disabled;
  const settings = () => PR.settingsFeature.open('checkModel');
  async function request(op,fresh=false,selection=null) {
    if (blocked) return;
    const token = generation.current;
    setBusy(op);
    setError('');
    sessions.add(projectRoot);
    const termChoice=op==='preview'?selection:op==='run'?preview?.selection:op==='deliver'?attached:null;
    const send = () => PR.api.call('writingCheck',{...params,op:fileSession&&op==='deliver'?'filePublish':op,confirmed:op==='run'||op==='deliver',
      local:op==='deliver' && report.local,localReport:report?.local ? report.id : undefined,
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
        setReport(result);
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
  return h('section',{className:'pt-check','aria-label':title},
    h('div',{className:'pt-check-line'},
      !report ? action(busy? t('读取中…','Loading…'):title,()=>request('local'),blocked) :
        h('strong',null,title),
      h(PR.GuideLink,{to:'review.check'}),
      report && h('span',{role:'status'},report.issues.length ?
        t('需查看 ','Findings ')+report.issues.length :
        sourceMode ? sourceStatus : t('未发现匹配项','No findings')),
      report && !confirming && !evidence.choice && action(t('查原文','Find sources'),
        ()=>evidence.pick(report.termReport?.term || searchTerm),blocked),
      report?.local && !confirming && !evidence.choice && (model ? action(t('AI 复核','AI review'),()=>request('preview'),blocked):
        action(t('设置复核模型 ↗','Set review model ↗'),settings,blocked)),
      report && action(t('忽略','Dismiss'),ignore,blocked)),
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
          (report.issues.some(i=>i.rule===id)?t('需查看','Review'):t('未报告问题','No findings')))),
        action(t('模型设置 ↗','Model settings ↗'),settings,blocked),
        !confirming && !evidence.choice && action(t('重新检查（可能收费）','Recheck (may incur charges)'),
          ()=>sourceMode?request('preview',true,attached):preview?.ticket?request('run',true):request('preview'),blocked)),
      report.issues.map(item=>h(CheckFinding,{key:item.id,item,rules:report.rules,disabled:blocked || confirming,
        onLookup:!confirming && item.quote.length<=160 && (item.rule==='T'||item.local&&item.source==='after') &&
          item.quote!==searchTerm ? ()=>evidence.pick(item.quote):null,
        value:choices[item.id],update:v=>setChoices({...choices,[item.id]:v})})),
      !confirming && report.issues.length>0 && (report.edited || dirty ?
        h('small',null,report.edited?t('当前为临时微调稿，仅供检查。恢复原改稿后可重新检查并转交。','Preview only. Restore the proposed draft to share feedback.'):
          t('批注有未保存的改动，暂不能交付。','Unsaved feedback. Sharing is disabled.')) :
        h(React.Fragment,null,
          selected.length>0 && h('small',null,t('仅将所选意见加入共享批注，供下轮重改。批注可能随工程同步。','Only selected comments enter the shared annotation for the next revision. It may sync.')),
          h('div',{className:'pt-check-line'},
            action(fileSession?t('创建批注并转交','Create and share annotation'):t('同意并交给写作模型','Approve and share with writer'),()=>request('deliver'),
              blocked || !selected.length || selected.some(row=>!row.text),true),
            !fileSession && h(PR.AddCheckRow,{fctx,params,report,selected,attached,disabled:blocked}),
            report.issues.length>1 && action(selected.length===report.issues.length?t('全不选','Select none'):t('全选','Select all'),
              ()=>setChoices(selected.length===report.issues.length?{}:
                Object.fromEntries(report.issues.map(row=>[row.id,choices[row.id]??row.suggestion]))),blocked))))));
};

PR.cssParts.push(`
.pr-root:has(.prfx-anno-overlay,.pt-file-dialog) .pr-modal-mask:has(>.pr-settings-dialog){z-index:1600}
.pt-check{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0;overflow-wrap:anywhere;font-size:.94em;margin-block:6px}
.pt-check-line,.pt-check-finding label{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.pt-check-line>span{margin-right:auto}
.pt-check :is(summary,small){font-size:.92em;color:var(--dsw-alias-label-secondary);line-height:1.55}
.pt-check summary,.pt-check label{cursor:pointer}
.pt-check-finding{display:grid;grid-template-columns:minmax(0,1fr);gap:5px;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.pt-check-finding:has(input:checked){box-shadow:inset 3px 0 var(--dsw-alias-brand-primary)}
.pt-check-finding input{margin:0;accent-color:var(--dsw-alias-brand-primary)}
.pt-check-finding textarea{width:100%;min-width:0;min-height:3.8em;box-sizing:border-box;font:inherit;resize:vertical}
.pt-check button{white-space:normal}
.pt-check .pt-source-preview{display:grid;gap:8px;min-width:0}
.pt-check blockquote{margin:5px 0;padding-left:10px;border-left:2px solid var(--dsw-alias-brand-primary);font-size:.94em;line-height:1.55}
.pt-check .pt-use-report{margin:0}
.pt-check .pt-use-report>div{display:block}
body[data-ds-dark-theme] .pt-check .pt-use-report :is(summary,button){color:#97baff}
body[data-ds-dark-theme] .pt-check .pt-use-report [data-relation=same]{color:#65d79d}
body[data-ds-dark-theme] .pt-check .pt-use-report [data-relation=different]{color:#ff9f91}
.pt-check .pt-use-choice{max-width:100%}
.pt-check-auto{flex:1 0 100%;box-sizing:border-box;border-top:1px solid var(--dsw-alias-border-primary);padding-top:10px}
.pt-check-auto label{display:flex;align-items:center;gap:8px}
.pt-check-auto input{width:5em;background:var(--dsw-alias-bg-layer-2);color:inherit;border:1px solid var(--dsw-alias-border-primary);border-radius:6px;padding:4px}
`);
