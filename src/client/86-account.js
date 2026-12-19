const t=(zh,en)=>PR.lang==='en'?en:zh;
const button=(label,onClick,disabled=false,primary=false)=>h(PR.Button,{size:'sm',onClick,disabled,variant:primary?'primary':'default'},label);
const line=(...children)=>h('div',{className:'pt-sync-line'},...children);
const hint=text=>h('p',{className:'pt-sync-hint'},text);
const select=(title,value,choices,onChange,disabled=false)=>h('select',{className:'pr-select',value,'aria-label':title,disabled,onChange:e=>onChange(e.target.value)},
  choices.map(([v,label])=>h('option',{key:v,value:v},label)));
PR.cloudVersions=new Map();
PR.AccountSettings=function AccountSettings({fctx,prefs,row}){
  const root=fctx.state.project?.demo?null:fctx.state.project?.root;
  const route=PR.githubRoute(prefs),mode=prefs.updateRoute||'system';
  const [data,setData]=React.useState({}),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
  const [repo,setRepo]=React.useState(''),[name,setName]=React.useState(''),[kind,setKind]=React.useState('bind');
  const [description,describe]=React.useState('');
  const [restore,setRestore]=React.useState('');
  async function run(op,extra={}){
    setBusy(true);setError('');setRestore('');
    if(op==='login')PR.cloudVersions.clear();
    try{
      const result=await PR.api.call('account',{op,route,projectRoot:root,...extra},{timeout:0});
      if(!result)return;
      if(!result.login)PR.showProfile(null);
      setData(result);
      if(op==='login'||op==='logout')PR.cloudVersions.clear();
      if(op==='bind')PR.cloudVersions.delete(root);
      if(result.compare){PR.cloudVersions.set(root,{revision:result.compare,subject:result.subject,date:result.date});PR.fx.emit('diff-ui');}
      if(result.saved)describe('');
    }catch(e){setError(PR.api.errText(e));}finally{setBusy(false);}
  }
  React.useEffect(()=>{run('status');},[root]);
  const disabled=busy||!route;
  const field=(v,change,placeholder)=>h('input',{className:'pr-input',placeholder,'aria-label':placeholder,value:v,disabled:busy,onChange:e=>change(e.target.value)});
  const preview=data.preview;
  return h('div',{className:'pr-model-group pt-sync pt-account'},
    data.login?h(PR.ProfileHeader,{key:data.login,data,route,busy,signOut:()=>run('logout')}):
      h(PR.SignInHero,{onLogin:()=>run('login'),disabled,busy}),
    data.disconnected&&line(hint('@'+data.disconnected+' · '+data.reason),button(t('退出','Sign out'),()=>run('logout'),busy)),
    busy&&line(h(PR.Spinner,{size:15}),t('正在处理…','Working…')),
    error&&h('p',{role:'alert'},error),
    h(PR.stats.Panel),
    data.login&&h(React.Fragment,null,
      row('projectSync',t('当前论文','Current project'),data.binding||t('绑定或创建一个私有仓库','Link or create a private repository'),
        root?h(React.Fragment,null,
          line(select('Repository',kind,[['bind',t('绑定已有','Link existing')],['create',t('新建私有','New private')]],setKind,busy),
            field(repo,setRepo,t('仓库名','Repository')),field(name,setName,t('工程名称','Project name'))),
          hint(t('确认后，工程名和仓库名将写入私有索引 paperthink-profile。论文文件在预览并确认后才上传。','Registers the project in paperthink-profile. Uploading files requires a separate confirmation.')),
          line(button(t('确认绑定','Confirm link'),()=>run('bind',{name:name.trim(),repo:repo.trim(),create:kind==='create',confirm:true}),disabled||!repo.trim()||!name.trim()),
            data.binding&&button(t('预览备份','Preview backup'),()=>run('preview',{repo:data.binding}),disabled,true),
            data.binding&&button(t('载入对比版本','Load for comparison'),()=>run('compare',{repo:data.binding,confirm:true}),disabled)),
          preview&&h('div',null,
            hint(t('请检查每个文件。将上传到独立分支 paperthink-backup，可能包含批注和大纲。参考文献库、模型配置和阅读整理不上传。','Review files, including annotations and outlines. Uses paperthink-backup. Library, model settings and reading summaries are excluded.')),
            field(description,describe,t('版本说明，例如 V1.4 更新第二章','Version notes, e.g. V1.4 Updated section 2')),
            h('div',{className:'pt-sync-list'},preview.files.map(f=>h('div',{className:'pt-sync-line',key:f.path},h('span',null,f.path),Math.ceil(f.size/1024)+' KB'))),
            line(h('strong',null,preview.files.length+' · '+(preview.files.reduce((v,f)=>v+f.size,0)/1048576).toFixed(2)+' MiB'),
              button(t('取消','Cancel'),()=>setData({...data,preview:null}),busy),
              button(t('确认上传','Upload'),()=>run('push',{repo:data.binding,id:preview.id,message:description,confirm:true}),disabled,true))),
          data.saved&&hint(t('备份已完成','Backup saved')),
          data.compare&&hint(t('已下载源文件。请在「对比」中选择 GitHub 版本。','Select the GitHub revision in Compare.'))):
          hint(t('请先打开写作工程。','Open a writing project first.'))),
      row('projectList',t('我的论文','My projects'),t('恢复到新文件夹，保留本机原件','Restore into a new folder'),
        h(React.Fragment,null,button(t('刷新工程','Refresh projects'),()=>run('list'),disabled),
          data.projects?.length===0&&hint(t('尚未绑定论文。','No projects linked.')),
          data.projects?.map(r=>h('div',{key:r.repo},line(h('strong',null,r.name),r.repo,
            root&&r.repo!==data.binding&&button(t('关联当前工程','Link current project'),()=>run('bind',{name:r.name,repo:r.repo,confirm:true}),disabled),
            button(restore===r.repo?t('选择位置并恢复','Choose folder and restore'):t('恢复','Restore'),
              ()=>restore===r.repo?run('restore',{repo:r.repo,confirm:true}):setRestore(r.repo),disabled)),
            restore===r.repo&&hint(t('仅恢复支持的论文源文件和图片。没有备份分支时使用默认分支。仅打开可信来源的工程。','Restores supported files, falling back to the default branch. Open only trusted projects.')))),
          data.dest&&hint(t('已恢复到 ','Restored to ')+data.dest)))),
    h('div',{className:'pr-model-row'},line(h('strong',null,PR.tf('updates.proxy')),
      h('select',{className:'pr-select',id:'pr-update-route','aria-label':PR.tf('updates.proxy'),value:mode,disabled:busy,
        onChange:e=>PR.fx.setPref(fctx,'updateRoute',e.target.value)},
        ['system','direct','manual'].map(key=>h('option',{key,value:key},PR.tf('updates.route.'+key))))),
      mode==='manual'&&h('label',{className:'pr-update-port'},'http://127.0.0.1 :',
        h('input',{className:'pr-input',inputMode:'numeric',maxLength:5,value:prefs.updatePort||'',disabled:busy,
          placeholder:PR.tf('updates.port'),'aria-invalid':!route,onChange:e=>PR.fx.setPref(fctx,'updatePort',e.target.value.replace(/\D/g,'').slice(0,5))})),
      hint(!route?PR.tf('updates.invalidPort'):t('用于 GitHub 登录、同步和软件更新。不会更改模型接口或 Zotero 的连接。','For GitHub and updates only. AI and Zotero connections are unchanged.'))));
};

PR.InsightSettings=function InsightSettings({row,go}){
  const [data,set]=React.useState({days:3,notes:[]}),[busy,working]=React.useState(false),[error,fail]=React.useState('');
  const [confirm,ask]=React.useState('');
  async function run(op,params={}){
    working(true);fail('');ask('');
    try{
      const result=await PR.api.call('readingInsights',{op,...params},{timeout:85000});
      if(Array.isArray(result?.notes))set(result);
    }catch(e){fail(PR.api.errText(e));}finally{working(false);}
  }
  React.useEffect(()=>{run('status');},[]);
  const active=data.enabled&&!data.changed;
  function configure(enabled,use,days=data.days){run('configure',{enabled,use:!!use,days,confirm:true,target:data.target});}
  return h('div',{className:'pr-model-group pt-sync'},
    row('insights',t('AI 阅读整理','Reading insights'),t('从批注、文献笔记和摘录中整理写作思路','Learn from notes and saved expressions'),
      h(React.Fragment,null,
        line(h('strong',null,t('整理模型','Model')),data.model,button(t('模型设置 ↗','Model settings ↗'),()=>go('models','insightModel'),busy)),
        line(h('strong',null,t('定期整理','Schedule')),
          select('Interval',data.days,[1,2,3,7].map((n,i)=>[n,[t('每天','Daily'),t('每两天','Every 2 days'),t('每三天','Every 3 days'),t('每周','Weekly')][i]]),
            days=>active?configure(true,data.use,+days):set({...data,days:+days}),busy),
          button(active?t('关闭','Disable'):t('开启','Enable'),()=>active?configure(false,false):ask('enable'),busy)),
        hint(t('整理结果仅存本机，PaperThink 不收集。开启后，文献笔记、你标注的原文与感想、收藏的表达会分批发送至所配置的第三方模型 API，可能计费或留存。不发送整份 PDF、图片或 GitHub 账户信息。软件运行时到期执行。','Results stay local. Scheduled processing sends notes, marked text and expressions to your model provider, which may charge or retain requests. No PDF or images. Runs while the app is open.')),
        data.changed&&hint(t('模型或接口已变更，请重新确认。','Model or endpoint changed. Confirm again.')),
        active&&line(h('strong',null,t('写作与修改时参考','Use in writing')),
          h(PR.Toggle,{checked:!!data.use,disabled:busy,title:t('参考整理结果','Use insights'),onChange:v=>v?ask('use'):configure(true,false)}),
          button(t('立即整理','Run now'),()=>run('run'),busy||data.running)),
        confirm&&line(h('span',null,confirm==='clear'?t('停止整理并删除本机摘要？原批注保留。','Stop and clear summaries?'):
          confirm==='use'?data.writer+' · '+t('允许手动写作时向写作模型发送最多三条整理摘要？','Send up to three summaries to the writing model?'):
          t('允许按以上范围发送阅读记录并定期整理？','Allow scheduled processing as described?')),
          button(t('取消','Cancel'),()=>ask('')),button(t('确认','Confirm'),()=>confirm==='clear'?run('clear'):configure(true,confirm==='use'),busy,true)),
        (error||data.error)&&h('p',{role:'alert'},error||data.error),
        data.last>0&&hint(new Date(data.last).toLocaleString()+(data.remaining?t(' · 待整理 ',' · Remaining ')+data.remaining:'')),
        data.notes.length>0&&h('details',null,h('summary',null,t('本机整理结果','Local results')+' · '+data.notes.length),
          data.notes.slice().reverse().map((note,i)=>h('p',{key:i,style:{whiteSpace:'pre-wrap'}},note)),
          button(t('清除整理结果','Clear insights'),()=>ask('clear'),busy))),
      active?t('已开启','On'):t('已关闭','Off')));
};
PR.cssParts.push('.pt-sync-line{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:12px 0;overflow-wrap:anywhere}.pt-sync-line strong{font-weight:550;margin-right:auto}.pt-sync-line .pr-input{flex:1;min-width:130px}.pt-sync-hint{color:var(--ps-muted,inherit);font-size:.94em;line-height:1.65;margin:8px 0 16px}.pt-sync-list{max-height:220px;overflow:auto}.pt-sync-list .pt-sync-line{justify-content:space-between;margin:6px 0}.pt-sync summary{cursor:pointer}.pt-sync .pr-update-port input{max-width:88px}');

PR.InsightModel=function InsightModel({fctx,back}){
  const [data,set]=React.useState(null),[models,list]=React.useState([]),[error,fail]=React.useState(''),[busy,wait]=React.useState(false);
  React.useEffect(()=>{
    let live=true;
    Promise.all([PR.api.call('readingInsights',{op:'status'}),PR.api.call('chatConfig',{})])
      .then(([info,config])=>{if(live){list(PR.chat.connectionModels(config,fctx));set(info);}})
      .catch(e=>{if(live)fail(PR.api.errText(e));});
    return ()=>{live=false;};
  },[]);
  async function choose(model){
    fail('');wait(true);
    try{set(await PR.api.call('readingInsights',{op:'model',model,site:data.site}));}
    catch(e){fail(PR.api.errText(e));}finally{wait(false);}
  }
  const choices=models.map(m=>[m.value,m.label]);
  if(data?.choice&&!choices.some(([v])=>v===data.choice))choices.unshift([data.choice,data.choice]);
  return h('div',{className:'pt-sync'},error&&h('p',{role:'alert'},error),
    !data&&!error&&h(PR.Spinner),data&&line(h('strong',null,t('整理模型','Model')),
      select(t('整理模型','Model'),data.choice||'',[['',t('跟随问答模型','Use chat model')+' · '+data.writer],...choices],choose,busy)),
    data?.changed&&hint(t('已暂停定期整理。请返回 PaperRead 确认新的模型。','Schedule paused. Confirm the new model in PaperRead.')),
    line(button(t('前往阅读整理 ↗','Reading schedule ↗'),back,busy)));
};
