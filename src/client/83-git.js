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
    try{
      const next=await request(op,data?.version);
      update(next);
      if(op==='commit'){
        draft('');say(t('已提交到本机。','Committed locally.'));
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
    }catch(e){fail(PR.api.errText(e));}
    finally{wait('');if(op!=='status')PR.diffFeature.reloadGitLog(fctx);}
  }
  React.useEffect(()=>{run('status');},[]);
  const btn=(label,action,disabled=false,primary=false)=>h(PR.Button,{size:'sm',onClick:action,disabled:!!busy||disabled,variant:primary?'primary':'default'},label);
  const files=data?.files||[],canCommit=!!data&&!data.blocked&&!!message.trim()&&selected.length>0;
  const remote=!!data?.target&&!data.blocked;
  return h(PR.Modal,{open:true,title:t('版本管理','Version control'),width:640,onClose:close,className:'pt-git-dialog',guide:'compare.commit',
    footer:h('div',{className:'pt-git-line'},
      btn(t('拉取','Pull'),()=>run('pull'),!remote||!data.head||!!files.length),
      btn(t('推送','Push'),()=>run('push'),!remote||!data.head),
      h('span',{style:{flex:1}}),
      btn(t('提交','Commit'),()=>run('commit'),!canCommit,!remote),
      remote&&btn(t('提交并推送','Commit and push'),()=>run('commit',true),!canCommit,true))},
    h('div',{className:'pt-git-body'},
      h('div',{className:'pt-git-line'},h('strong',null,data?.branch||project.git.branch||'Git'),
        data?.target&&h('span',null,' → ',data.target,' / ',data.dest.slice(11)),
        data?.counts&&h('span',{title:t('本地记录的待推送与待拉取数','Cached ahead / behind')},'↑ ',data.counts[0],'  ↓ ',data.counts[1]),
        h('span',{style:{flex:1}}),btn(t('刷新','Refresh'),()=>run('status'))),
      h('textarea',{className:'pr-input',value:message,rows:3,maxLength:4000,disabled:!!busy,
        placeholder:t('填写版本说明，例如 V1.4 完成第二章推导并更新图 3','Describe this version, e.g. V1.4 Revised section 2'),
        'aria-label':t('版本说明','Commit message'),onChange:e=>draft(e.target.value),
        onKeyDown:e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing&&canCommit){e.preventDefault();run('commit');}}}),
      h('div',{className:'pt-git-line'},h('strong',null,t('本次更改','Changes'),' · ',selected.length,' / ',files.length),
        h('span',{style:{flex:1}}),h('span',null,t('Ctrl + Enter 仅提交','Ctrl + Enter to commit locally'))),
      data&&h('div',{className:'pt-git-files'},!files.length&&t('当前工程没有未提交的更改。','No pending changes.'),
        files.map(f=>h('label',{key:f.name},h('input',{type:'checkbox',disabled:f.blocked||!!busy,checked:selected.includes(f.name),
          onChange:e=>select(e.target.checked?[...selected,f.name]:selected.filter(n=>n!==f.name))}),
          h('span',null,f.name),h('small',null,f.blocked?t('需检查','Review'):f.code==='??'?t('新增','New'):f.code.trim())))),
      files.some(f=>f.blocked)&&h('span',null,t('部分暂存、冲突或特殊条目请先在外部 Git 中处理。','Review partial staging, conflicts and special entries in Git.')),
      data?.blocked&&h('span',null,t('请先切换到分支，或完成正在进行的 Git 操作。','Switch to a branch or finish the pending Git operation.')),
      data&&h('span',null,remote?t('推送包含当前分支所有未推送的提交，请核对仓库及可见性。拉取仅允许快进，会更新整个仓库。','Push includes all outgoing commits. Pull updates the entire repository by fast-forward only.'):
        t('请检查 GitHub 远端和当前分支。可在本机提交。','Check the GitHub remote and branch. Local commits are available.')),
      busy&&h('span',{role:'status'},h(PR.Spinner),t(' 正在处理…',' Working…')),
      notice&&h('strong',{role:'status'},notice),error&&h('div',{role:'alert',className:'prfx-err'},error)));
}
function Workspace({fctx}){
  fx.useSignal('git-workspace');
  const project=fx.project(fctx);
  React.useEffect(()=>{if(opened!==project?.root)opened='';},[project?.root]);
  return opened&&opened===project?.root?h(Panel,{key:opened,fctx,project}):null;
}
fx.registerFeature('gitWorkspace',{id:'gitWorkspace',order:31,overlays:fctx=>h(Workspace,{fctx})});
PR.cssParts.push('.pt-branch{border:0;background:transparent;cursor:pointer;padding:4px;border-radius:6px}.pt-branch:hover{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 8%,transparent)}.pt-git-line,.pt-git-files label{display:flex;align-items:center;gap:9px;flex-wrap:wrap}.pt-git-dialog .pr-modal-body{font-size:1em}.pt-git-body{display:grid;gap:15px;overflow-wrap:anywhere;font-size:max(14px,1em)}.pt-git-body span{color:var(--dsw-alias-label-secondary);font-size:.9em}.pt-git-body textarea{font:inherit;width:100%;min-height:6em;resize:vertical;line-height:1.6;padding:12px}.pt-git-files{max-height:32vh;overflow:auto}.pt-git-files label{padding:10px 3px;border-top:1px solid var(--dsw-alias-border-l1);cursor:pointer}.pt-git-files label span{flex:1;color:inherit;font-size:1em}.pt-git-files small{color:var(--dsw-alias-brand-primary)}.pt-git-dialog .pr-modal-foot>.pt-git-line{width:100%}');
