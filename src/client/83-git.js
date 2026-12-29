const fx=PR.fx;
const t=(zh,en)=>PR.lang==='en'?en:zh;
let opened='',last=null;
const drafts=new Map();
const refresh=()=>fx.emit('git-workspace',null);
PR.GitButton=function GitButton({project}){
  fx.useSignal('git-workspace');
  const git=last?.project===project?last:project.git;
  return h('button',{className:'pr-git pt-branch'+(git.dirty?' pr-git-dirty':''),
    title:t('版本管理 · 提交与同步','Version control · Commit and sync'),
    onClick:()=>{opened=project.root;refresh();}},
    h('span',{className:'pr-git-dot'}),
    h('svg',{width:15,height:15,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.6,'aria-hidden':true},
      h('path',{d:'M5 2v11m0 1Q15 14 15 7'}),h('circle',{cx:5,cy:16,r:2.3}),h('circle',{cx:15,cy:4,r:2.3})),
    h('span',{className:'pr-branch-name'},git.branch||'Git'));
};
function fileMark({code,blocked}){
  const kind=blocked?'!':code==='??'?'U':code.trim();
  return h('b',{className:'pt-git-mark','data-kind':kind,title:blocked?t('需在 Git 中检查','Review in Git'):undefined},kind);
}
function CommitRow({root,data,entry,index}){
  const [open,toggle]=React.useState(false),[detail,show]=React.useState(null),[error,fail]=React.useState('');
  const current=entry.sha===data.head,upstream=entry.sha===data.remoteHead;
  React.useEffect(()=>{
    if(!open||detail)return;
    let active=true;
    fail('');
    PR.api.call('gitWorkspace',{projectRoot:root,op:'commitDetails',head:data.head,offset:index,commit:entry.sha})
      .then(result=>{if(active)show(result);},err=>{if(active)fail(PR.api.errText(err));});
    return ()=>{active=false;};
  },[open,detail,root,data.head,entry.sha,index]);
  return h('li',{className:'pt-git-commit','data-head':current},
    h('button',{type:'button',className:'pt-git-entry','aria-expanded':open,onClick:()=>toggle(!open)},
      h('span',{className:'pt-git-ellipsis pt-git-subject',title:entry.subject},
        (open&&detail?.message)||entry.subject||t('无说明','Untitled')),
      h('span',{className:'pt-git-ellipsis pt-git-author'},entry.author),
      current&&data.branch&&h('span',{className:'pt-git-ref pt-git-ellipsis',title:data.branch},data.branch),
      upstream&&h('span',{className:'pt-git-cloud',title:data.remote+'/'+data.dest.slice(11),role:'img','aria-label':data.remote+'/'+data.dest.slice(11)},
        h('svg',{width:16,height:16,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,'aria-hidden':true},
          h('path',{d:'M7 19a5 5 0 0 1-1-9.9 6.5 6.5 0 0 1 12.7 1A4.5 4.5 0 0 1 18 19Z'}))),
      h('time',{dateTime:entry.date,title:entry.date},entry.date.slice(0,10)),
      h(PR.Icon,{name:open?'chevronDown':'chevronRight',size:14})),
    open&&h('div',{className:'pt-git-detail'},
      !detail?(error||t('正在读取…','Loading…')):
        detail.files.map(file=>h('div',{key:file.name,className:'pt-git-file'},fileMark(file),file.name))));
}
function History({root,data,showProgress}){
  const [entries,list]=React.useState([]),[more,setMore]=React.useState(false);
  const [offset,load]=React.useState(0),[error,fail]=React.useState('');
  React.useEffect(()=>{
    if(offset===null)return;
    let active=true;
    fail('');
    PR.api.call('gitWorkspace',{projectRoot:root,op:'history',head:data.head,offset}).then(result=>{
      if(!active)return;
      list(prev=>prev.concat(result.entries));setMore(result.more);load(null);
    },err=>{if(active){fail(PR.api.errText(err));load(null);}});
    return ()=>{active=false;};
  },[root,data.head,offset]);
  return h('div',{className:'pt-git-history',tabIndex:0,role:'region','aria-label':t('提交历史','History'),'aria-busy':offset!==null},
    h('ol',null,entries.map((entry,index)=>h(CommitRow,{key:entry.sha,root,data,entry,index}))),
    error&&h('div',{role:'alert'},error),
    offset!==null?(showProgress&&h(PR.Spinner)):more||error?
      h(PR.Button,{size:'sm',variant:'ghost',onClick:()=>load(entries.length)},error?t('重试','Retry'):t('加载更早的提交','Load earlier commits')):
      !entries.length&&t('暂无提交','No commits yet'));
}
function Panel({fctx,project}){
  const root=project.root,prefs=fx.usePrefs(fctx);
  const [data,set]=React.useState(null),[selected,select]=React.useState([]),[message,edit]=React.useState(drafts.get(root)||'');
  const [busy,wait]=React.useState(''),[error,fail]=React.useState(''),[notice,say]=React.useState('');
  function close(){if(!busy){opened='';refresh();}}
  function draft(text){edit(text);if(text)drafts.set(root,text);else drafts.delete(root);}
  async function run(op,sync=false){
    if(busy)return;
    const route=PR.githubRoute(prefs);
    if(!route&&(sync||op==='push'||op==='pull')){fail(t('请检查账户与同步的代理端口。','Check the proxy port.'));return;}
    wait(op);fail('');say('');
    const request=(op,version)=>PR.api.call('gitWorkspace',{projectRoot:root,op,version,route,
      ...(op==='commit'?{message,files:selected}:{}),confirm:op!=='status'},{timeout:150000});
    function update(next){
      set(next);last={project,branch:next.branch,dirty:next.files.length>0};refresh();
      select(next.files.filter(f=>!f.blocked&&f.code!=='??').map(f=>f.name));
    }
    let committed=false;
    try{
      const next=await request(op,data?.version);
      update(next);
      if(op==='commit'){
        committed=true;draft('');say(t('已提交到本机。','Committed locally.'));
        if(sync){
          if(next.target!==data.target||next.branch!==data.branch||next.dest!==data.dest)throw Error(t('仓库或分支已变化，请核对后再推送。','Check the updated branch before pushing.'));
          wait('push');
          update(await request('push',next.version));
          say(t('已提交并推送到远端。','Committed and pushed.'));
        }
      }
      if(op==='pull'){
        if(next.head!==data.head)await fx.actions(fctx).reload();
        say(next.head===data.head?t('已是最新版本。','Already up to date.'):t('已拉取并刷新正文。','Pulled and reloaded.'));
      }
      if(op==='push')say(t('已推送到远端。','Pushed.'));
    }catch(e){fail((committed&&sync?t('已在本机提交，尚未推送。','Committed locally. Push incomplete. '):'')+PR.api.errText(e));}
    finally{wait('');if(op!=='status')PR.diffFeature.reloadGitLog(fctx);}
  }
  React.useEffect(()=>{run('status');},[]);
  React.useEffect(()=>{
    if(!notice||busy)return;
    const timer=setTimeout(()=>say(''),3200);
    return ()=>clearTimeout(timer);
  },[notice,busy]);
  const btn=(label,action,disabled,primary,title)=>h(PR.Button,{size:'sm',onClick:action,disabled:!!busy||disabled,
    variant:primary?'primary':'default',title},label);
  const files=data?.files||[],canCommit=!!data&&!data.blocked&&!!message.trim()&&selected.length>0;
  const remote=!!data?.target&&!data.blocked;
  const warning=data?.blocked?t('请切换到分支或完成进行中的 Git 操作','Switch to a branch or finish the pending Git operation'):
    files.some(f=>f.blocked)?t('标有 ! 的文件需先在 Git 中处理','Review files marked ! in Git first'):
    data&&!remote?t('仅本地提交，请检查 GitHub 远端','Local commits only. Check your GitHub remote.'):'';
  const progress={status:t('正在刷新…','Refreshing…'),commit:t('正在提交…','Committing…'),
    pull:t('正在拉取…','Pulling…'),push:t('正在推送…','Pushing…')};
  const status=progress[busy]||(!error&&notice);
  const pushHint=t('推送本分支所有待同步提交，请核对仓库及可见性','Push all outgoing commits. Check the repository and its visibility.');
  const dest=data?.target&&data.target+' / '+data.dest.slice(11);
  const branch=data?.branch||project.git.branch||'Git';
  return h(PR.Modal,{open:true,title:t('版本管理','Version control'),width:690,onClose:close,className:'pt-git-dialog',guide:'compare.commit',
    footer:h('div',{className:'pt-git-line'},
      btn(t('拉取','Pull'),()=>run('pull'),!remote||!data.head||!!files.length,false,t('仅快进，更新整个仓库','Fast-forward the entire repository')),
      btn(t('推送','Push'),()=>run('push'),!remote||!data.head,false,pushHint),
      h('span',{style:{flex:1}}),
      btn(t('提交','Commit'),()=>run('commit'),!canCommit,!remote,t('仅提交到本机 · Ctrl + Enter','Commit locally · Ctrl + Enter')),
      remote&&btn(t('提交并推送','Commit and push'),()=>run('commit',true),!canCommit,true,pushHint))},
    h('div',{className:'pt-git-line pt-git-remote'},
      h('strong',{className:'pt-git-ellipsis',title:branch},branch),
      dest&&h('span',{className:'pt-git-ellipsis',title:dest},'→ ',dest),
      data?.counts&&h('span',{title:t('本地记录的待推送与待拉取数','Cached ahead / behind')},'↑ ',data.counts[0],'  ↓ ',data.counts[1]),
      status&&h('span',{role:'status',className:'pt-git-status'},status),
      h(PR.IconButton,{icon:'reload',size:'sm',title:t('刷新','Refresh'),disabled:!!busy,onClick:()=>run('status')})),
    h('textarea',{className:'pr-input',value:message,rows:2,maxLength:4000,disabled:!!busy,
      placeholder:t('填写版本说明，例如 V1.4 完成第二章推导并更新图 3','Describe this version, e.g. V1.4 Revised section 2'),
      'aria-label':t('版本说明','Commit message'),onChange:e=>draft(e.target.value),
      onKeyDown:e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing&&canCommit){e.preventDefault();run('commit');}}}),
    data&&h(files.length?'details':'div',{className:'pt-git-changes'},
      h(files.length?'summary':'div',null,t('本次更改','Changes'),
        h('span',{className:'pt-git-count',title:t('已选文件 / 全部更改','Selected / total changes')},files.length?selected.length+' / '+files.length:'0'),
        files.length>0&&h(PR.Icon,{name:'chevronDown',size:17})),
      !!files.length&&h('div',{className:'pt-git-files'},
        files.map(f=>h('label',{className:'pt-git-file',key:f.name},h('input',{type:'checkbox',disabled:f.blocked||!!busy,checked:selected.includes(f.name),
          onChange:e=>select(e.target.checked?[...selected,f.name]:selected.filter(n=>n!==f.name))}),
          h('span',null,f.name),fileMark(f))))),
    !status&&(error||warning)&&h('div',{role:error?'alert':'status',className:error?'prfx-err':'pt-git-status'},error||warning),
    data&&h('strong',{className:'pt-git-heading'},t('提交历史','History')),
    data&&(data.head?h(History,{key:data.head,root,data,showProgress:!status&&!error}):h('div',{className:'pt-git-status'},t('暂无提交','No commits yet'))));
}
function Workspace({fctx}){
  fx.useSignal('git-workspace');
  const project=fx.project(fctx);
  React.useEffect(()=>{if(opened!==project?.root)opened='';},[project?.root]);
  return opened&&opened===project?.root?h(Panel,{key:opened,fctx,project}):null;
}
fx.registerFeature('gitWorkspace',{id:'gitWorkspace',order:31,overlays:fctx=>h(Workspace,{fctx})});
PR.cssParts.push(`
.pr-git.pt-branch{border:0;background:transparent;cursor:pointer;padding:4px;border-radius:6px}
.pr-git.pt-branch:hover{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 8%,transparent)}
.pt-git-dialog{
  --git-local:#1a5cff;--git-remote:#652d90;--git-add:#587c0c;--git-mod:#667309;--git-del:#ad0707;
  --git-muted:color-mix(in srgb,var(--pr-dialog-ink) 64%,transparent);
  height:clamp(690px,82dvh,850px);max-height:calc(100dvh - 48px);container:git-panel / inline-size
}
body[data-ds-dark-theme] .pt-git-dialog,.pr-root[data-comfort] .pt-git-dialog{
  --git-local:#57a3f8;--git-remote:#ad80d7;--git-add:#73c991;--git-mod:#e5ba7d;--git-del:#f48771;--git-badge-ink:#101724
}
.pt-git-dialog .pr-modal-body{font-size:max(14px,1em);display:flex;flex-direction:column;gap:9px;padding:12px 18px;overflow-wrap:anywhere}
.pt-git-dialog .pr-modal-body>*{flex:none}
.pt-git-line,.pt-git-file,.pt-git-entry{display:flex;align-items:center;gap:9px}
.pt-git-dialog .pr-modal-foot>.pt-git-line{width:100%;flex-wrap:wrap}
.pt-git-remote,.pt-git-status,.pt-git-history{color:var(--git-muted);font-size:.91em}
.pt-git-remote strong{flex:none;max-width:30%;color:var(--pr-dialog-ink);font-size:1.06em}
.pt-git-remote span:not(.pt-git-ellipsis){white-space:pre}
.pt-git-remote button,.pt-git-remote .pt-git-status{margin-left:auto;flex:none}
.pt-git-remote .pt-git-status+button{margin-left:0}
.pt-git-ellipsis{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-git-dialog textarea.pr-input{font:inherit;width:100%;height:4.6em;min-height:3.5em;max-height:20dvh;resize:vertical;line-height:1.5;padding:9px 12px;border-radius:9px;overflow:auto}
.pt-git-changes{padding:4px 0 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pt-git-changes summary,.pt-git-changes>div:first-child,.pt-git-heading{font-weight:600;font-size:.95em}
.pt-git-changes summary,.pt-git-files label{cursor:pointer}
.pt-git-changes summary{display:flex;align-items:center;list-style:none}
.pt-git-changes summary::-webkit-details-marker{display:none}
.pt-git-changes summary svg{margin-inline-start:auto;color:var(--git-muted);transition:transform .18s}
.pt-git-changes[open] summary svg{transform:rotate(180deg)}
.pt-git-count{font-size:.87em;font-weight:500;border-radius:1em;background:color-mix(in srgb,currentColor 8%,transparent);margin-left:9px;padding:2px 9px;font-variant-numeric:tabular-nums}
.pt-git-files,.pt-git-dialog .pr-modal-body>.pt-git-history{overflow:auto;overscroll-behavior:contain}
.pt-git-files{max-height:min(17dvh,170px);padding-top:6px;font-size:.9em}
.pt-git-file{padding:4px 7px}
.pt-git-file span{flex:1}
.pt-git-mark{font:600 1em var(--pr-mono,monospace);color:var(--git-mod)}
.pt-git-mark:is([data-kind=A],[data-kind=U]){color:var(--git-add)}
.pt-git-mark:is([data-kind=D],[data-kind="!"]){color:var(--git-del)}
.pt-git-dialog .pr-modal-body>.pt-git-history{flex:1 0 5.3em}
.pt-git-history ol{list-style:none;margin:0;padding:0}
.pt-git-commit{position:relative}
.pt-git-commit:not(:last-child):before{content:'';position:absolute;left:10px;top:1.3em;bottom:-1.3em;width:2px;background:var(--git-local);pointer-events:none}
.pt-git-entry{position:relative;width:100%;border:none;background:none;color:inherit;font:inherit;cursor:pointer;padding:0 6px 0 27px;height:2.6em;border-radius:6px;text-align:left}
.pt-git-entry:before{content:'';position:absolute;left:7px;top:calc(1.3em - 4px);background:var(--git-local);width:8px;height:8px;border-radius:50%}
.pt-git-commit[data-head=true] .pt-git-entry:before{outline:2px solid var(--git-local);outline-offset:2px}
.pt-git-entry:hover,.pt-git-entry[aria-expanded=true],.pt-git-files label:hover{background:color-mix(in srgb,var(--git-local) 8%,transparent)}
.pt-git-entry:focus-visible{outline-offset:-2px}
.pt-git-subject{color:var(--pr-dialog-ink);flex:1}
.pt-git-commit[data-head=true] .pt-git-subject{font-weight:650}
.pt-git-author{max-width:18%}
.pt-git-entry time{font-variant-numeric:tabular-nums;white-space:nowrap}
.pt-git-author,.pt-git-entry time{font-size:.88em}
.pt-git-ref,.pt-git-cloud{border-radius:14px;font-size:.85em;line-height:1.6;color:var(--git-badge-ink,white)}
.pt-git-ref{max-width:19%;padding:0 8px;background:var(--git-local)}
.pt-git-cloud{display:grid;place-items:center;background:var(--git-remote);padding:2px 5px}
.pt-git-detail{margin:0 6px 6px 28px;padding:7px 10px;border-left:2px solid var(--dsw-alias-border-l1)}
.pt-git-entry[aria-expanded=true]{height:auto;min-height:2.6em;align-items:flex-start;padding-block:.5em}
.pt-git-entry[aria-expanded=true] .pt-git-subject{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6}
@media (max-height:650px){
  .pt-git-dialog .pr-modal-body{gap:6px;padding-block:8px}
  .pt-git-dialog textarea.pr-input{height:3.8em;padding-block:5px}
  .pt-git-files{max-height:14dvh}
}
@container git-panel (max-width:510px){.pt-git-author{display:none}.pt-git-entry{gap:5px}}
@container git-panel (max-width:380px){.pt-git-ref,.pt-git-cloud{display:none}.pt-git-dialog .pr-modal-foot>.pt-git-line{gap:4px}}
`);
