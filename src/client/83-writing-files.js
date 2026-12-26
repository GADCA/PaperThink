// Per-document UI state only. The baseline stays in the host process.
const fx=PR.fx;
const t=(zh,en)=>PR.lang==='en'?en:zh;
const button=(label,onClick,disabled=false,primary=false)=>h(PR.Button,{
  size:'sm',type:'button',onClick,disabled,variant:primary?'primary':'ghost',
},label);
const watches=new Map();
function current(fctx) {
  const state=watches.get(fx.projectRoot(fctx));
  return state?.relPath===fx.relPath(fctx)?state:null;
}
function publish(root,next) {
  if(next) watches.set(root,next);
  else watches.delete(root);
  fx.emit('file-checks');
}
PR.fileTrackingActive=root=>!!watches.get(root)?.fileSession;
fx.on('file-clear',root=>publish(root,null));
async function control(fctx,op,force=false) {
  const projectRoot=fx.projectRoot(fctx),relPath=fx.relPath(fctx);
  const old=current(fctx);
  if ((!old && op!=='fileStart')||old?.changing) return;
  const passive=op==='fileScan'&&!force;
  const token=passive?old:{...old,relPath,changing:true};
  if (!passive) watches.set(projectRoot,token);
  try {
    const result=await PR.api.call('writingCheck',{op,projectRoot,relPath,locale:PR.lang,fileSession:old?.fileSession,force},{timeout:30000});
    if(current(fctx)!==token) return;
    if(op==='fileStop') publish(projectRoot,null);
    else if(!result.unchanged) publish(projectRoot,{...result,relPath});
    else if(old.error) publish(projectRoot,{...old,error:null,scanning:false});
  } catch(e) {
    if(current(fctx)!==token) return;
    if (!passive) {publish(projectRoot,old);throw e;}
    if (old.error!==fx.errorText(e)) publish(projectRoot,{...old,scanning:false,error:fx.errorText(e)});
  }
}
PR.pollFileChecks=async fctx=>{
  const old=current(fctx);
  if (!old||old.scanning||old.changing) return;
  old.scanning=true;
  try {await control(fctx,'fileScan');}
  finally {old.scanning=false;}
};

PR.FileCheckSettings=function FileCheckSettings({fctx,track}) {
  fx.useSignal('file-checks');
  const state=current(fctx);
  const [busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
  async function toggle() {
    setBusy(true);setError('');
    track(fx.projectRoot(fctx));
    try {await control(fctx,state?.fileSession?'fileStop':'fileStart');}
    catch(e){setError(fx.errorText(e));}
    finally {setBusy(false);}
  }
  return h('div',{className:'pt-check pt-check-auto'},
    h('div',{className:'pt-check-line'},
      h('strong',null,t('TeX 文件变更','TeX file changes')),h('span',null),
      button(state?.fileSession?t('停止跟踪','Stop tracking'):t('开始跟踪','Start tracking'),toggle,busy||state?.changing)),
    h('small',null,state?.fileSession?state.files+t(' 个文件 · 在目录中查看变更。停止后清除本次基线。',' files · See Contents for changes. Stopping clears the baseline.'):
      t('从现在起在本机比对正文段落，仅本次打开有效。AI 复核需另行确认。','Compare paragraphs locally for this session. AI review requires separate approval.')),
    error&&h('small',{className:'prfx-err',role:'alert'},error));
};

PR.FileCheckLink=function FileCheckLink({fctx}) {
  fx.useSignal('file-checks');
  const state=current(fctx);
  if(!state?.fileSession) return null;
  const n=state.rows.filter(x=>!x.delivered).length;
  return h('button',{type:'button',className:'pt-batch-link',onClick:()=>fx.emit('file-check-open',state.fileSession)},
    h('strong',null,t('文件变更','File changes')+' · '+n),
    h('span',null,state.error?t('需刷新','Refresh'):t('查看','View')+' ›'));
};

function Paragraph({fctx,row,state,model,refresh}) {
  const [data,setData]=React.useState(null),[error,setError]=React.useState('');
  const [busy,setBusy]=React.useState(false);
  React.useEffect(()=>{
    let live=true;
    PR.api.call('writingCheck',{op:'local',projectRoot:fx.projectRoot(fctx),relPath:state.relPath,
      id:row.id,proposalVersion:row.proposalVersion,fileSession:state.fileSession,locale:PR.lang})
      .then(info=>{if(live)setData(info);},e=>{if(live)setError(fx.errorText(e));});
    return ()=>{live=false;};
  },[row.proposalVersion,state.fileSession,PR.lang]);
  if(error)return h('div',{className:'prfx-err',role:'alert'},error);
  if(!data)return h('small',null,t('本机检查中…','Checking locally…'));
  const {originalLatex,proposedLatex}=data.item.aiResponse;
  async function deliver(send) {
    setBusy(true);
    try {
      const result=await send();
      if(!result.delivered) throw Error(t('尚未创建批注。','No annotation created.'));
      const latest=current(fctx);
      if(latest?.fileSession!==state.fileSession) return;
      publish(fx.projectRoot(fctx),{...latest,scanning:false,
        rows:latest.rows.map(x=>x.id===row.id?{...x,delivered:true}:x)});
      await refresh(fctx,true);
      fx.toastFor(fctx,t('已创建批注，等待下一轮审阅','Annotation created for review'),'success');
    } finally {setBusy(false);}
  }
  return h('div',{className:'pt-file-paragraph'},
    originalLatex&&h('details',null,h('summary',null,t('变更前','Before')),h(PR.AnnotationMathText,{fctx,text:originalLatex})),
    h(PR.AnnotationMathText,{fctx,text:proposedLatex,className:'pt-batch-text'}),
    h(PR.WritingCheck,{fctx,model,annotation:data.item,fileSession:state.fileSession,initialReport:data.report,
      disabled:busy,onDeliver:deliver}));
}

PR.FileChecks=function FileChecks({fctx,refresh}) {
  fx.useSignal('file-checks');
  const prefs=fx.usePrefs(fctx);
  const state=current(fctx),nonce=state?.fileSession;
  const [open,setOpen]=React.useState(null),[active,setActive]=React.useState(null);
  const [error,setError]=React.useState(''),[busy,setBusy]=React.useState(false);
  const [reset,setReset]=React.useState(false);
  React.useEffect(()=>fx.on('file-check-open',id=>{
    if(nonce&&nonce===id) {setOpen(id);setError('');setReset(false);setActive(null);}
  }),[nonce]);
  if(!nonce||open!==nonce) return null;
  async function run(op) {
    setBusy(true);setError('');
    try {await control(fctx,op,true);setReset(false);setActive(null);}
    catch(e){setError(fx.errorText(e));}
    finally {setBusy(false);}
  }

  return h(PR.Modal,{open:true,width:690,title:t('文件变更','File changes'),guide:'review.check',
    className:'pt-file-dialog',onClose:()=>setOpen(null),footer:h('div',{className:'pt-batch-foot'},
      reset?button(t('取消','Cancel'),()=>setReset(false),busy):
        button(t('更新基线','Update baseline'),()=>setReset(true),busy),
      reset?button(t('以当前正文重新开始','Restart from current text'),()=>run('fileStart'),busy,true):
        button(t('立即刷新','Refresh now'),()=>run('fileScan'),busy,true))},
    h('div',{className:'pt-batch-body'},
      h('small',null,reset?t('将清空本次变更列表，已创建的批注保留。','This clears the list and keeps existing annotations.'):
        t('按开启时的正文比对 · ','Compared with the starting text · ')+state.files+t(' 个文件',' files')),
      !!state.removed?.length&&h('details',null,h('summary',null,t('已移除或无法匹配的原段落 · ','Removed or unmatched paragraphs · ')+state.removed.length),
        state.removed.map((r,i)=>h('p',{key:i},r.file+' · L'+r.line+' · '+r.summary))),
      (error||state.error)&&h('div',{role:'alert',className:'prfx-err'},error||state.error),
      !state.rows.length&&h('div',null,t('暂无新增或修改的正文段落。','No new or modified paragraphs.')),
      state.rows.map(row=>h('section',{key:row.id},
        h('button',{className:'pt-file-row',type:'button',disabled:row.delivered,'aria-expanded':active===row.id,
          onClick:()=>setActive(active===row.id?null:row.id)},
          h('b',null,row.delivered?t('已建批注','Annotated'):row.added?t('新增','Added'):t('修改','Modified')),
          h('span',null,[row.sectionPath.at(-1),row.file+' · L'+row.line].filter(Boolean).join(' / ')),
          !row.delivered&&h('span',null,
            row.findings===undefined?t('展开检查','Check'):row.findings?t('需查看 ','Review ')+row.findings:'',
            active===row.id?' ⌃':' ⌄'),
          active!==row.id&&h('small',null,row.summary)),
        active===row.id&&!row.delivered&&h(Paragraph,{key:JSON.stringify([row.proposalVersion,PR.lang,prefs.checkModel]),fctx,row,state,model:prefs.checkModel,refresh})))));
};

PR.cssParts.push('\
.pt-file-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;text-align:left;gap:5px 10px;width:100%;font:inherit;color:inherit;background:none;border:0;cursor:pointer;padding:0}\
.pt-file-row b{color:var(--dsw-alias-brand-primary)}\
.pt-file-row small{grid-column:1/-1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}\
.pt-file-row:disabled{opacity:.65;cursor:default}\
.pt-file-paragraph{display:grid;gap:10px;min-width:0}\
.pt-file-paragraph details>div,.pt-file-paragraph pre{white-space:pre-wrap;overflow-wrap:anywhere}.pt-file-paragraph .pt-batch-text{overflow-x:auto}\
');
