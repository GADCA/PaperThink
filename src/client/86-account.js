const t=(zh,en)=>PR.lang==='en'?en:zh;
const button=(label,onClick,disabled=false,primary=false)=>h(PR.Button,{size:'sm',onClick,disabled,variant:primary?'primary':'default'},label);
const line=(...children)=>h('div',{className:'pt-sync-line'},...children);
const hint=text=>h('p',{className:'pt-sync-hint'},text);
const select=(title,value,choices,onChange,disabled=false)=>h('select',{className:'pr-select',value,'aria-label':title,disabled,onChange:e=>onChange(e.target.value)},
  choices.map(([v,label])=>h('option',{key:v,value:v},label)));
// The native select remains the keyboard and screen-reader target.
function projectChoice(title,value,choices,onChange,disabled,id){
  const selected=choices.find(([v])=>v===value)?.[1];
  return h('span',{className:'pt-project-choice'},
    h('span',{'aria-hidden':true},selected),
    h('select',{id,'aria-label':title,value,disabled,onChange:e=>onChange(e.target.value),
      title:selected},
      choices.map(([v,label])=>h('option',{key:v,value:v},label))),
    h(PR.Icon,{name:'chevronDown',size:15}));
}
function endpoint(github,caption,content,extra){
  return h('div',{className:'pt-endpoint'},
    h('span',{className:'pt-end-icon'},github?h(PR.GitHubMark,{size:21}):h(PR.Icon,{name:'manuscript',size:21})),
    h('div',{className:'pt-end-info'},h('span',{className:'pt-end-caption'},caption),content,extra));
}
function actions(...items){
  return h('div',{className:'pt-link-actions'},...items);
}
function RecentWritingProject({state,disabled}){
  const roots=state.recentProjects||[];
  const [picked,pick]=React.useState('');
  if(state.project||!roots.length)return hint(t('请先打开含有 LaTeX 文件的写作工程。','Open a writing project containing LaTeX files first.'));
  const root=roots.includes(picked)?picked:roots[0];
  return h('div',{className:'pt-link-project'},
    endpoint(false,t('最近工程','Recent projects'),
      projectChoice(t('选择工程','Choose project'),root,roots.map(r=>[r,PR.projectDisplayName({root:r},state.projectAliases)]),pick,disabled)),
    actions(h('span',{className:'pt-link-note',title:root},root),
      button(t('打开工程','Open project'),()=>PR.getActions().openPath(root),disabled||!!state.loading,true)));
}
function LinkProject({state,data,run,disabled}){
  const [choice,choose]=React.useState(''),[manual,setManual]=React.useState(''),[label,rename]=React.useState('');
  const [change,relink]=React.useState(false),[custom,setCustom]=React.useState('');
  const {login,binding,remotes=[]}=data;
  const own=remotes.filter(r=>r.owner.toLowerCase()===login.toLowerCase());
  const remoteOptions=own.map(r=>['git:'+r.repo,login+'/'+r.repo]);
  const registered=(data.projects||[]).filter(r=>!own.some(o=>o.repo===r.repo)).map(r=>['index:'+r.repo,login+'/'+r.repo]);
  const options=[...remoteOptions,['bind',t('手动绑定已有仓库','Enter existing repository')],['create',t('新建私有仓库','New private repository')],...registered];
  const mode=options.some(([id])=>id===choice)?choice:options[0][0];
  const detected=mode.startsWith('git:');
  const indexed=mode.startsWith('index:');
  const repo=detected?mode.slice(4):indexed?mode.slice(6):manual.trim();
  const project=state.project;
  const display=PR.projectDisplayName(project,state.projectAliases);
  const folder=PR.util.baseName(project.root);
  const known=data.projects?.find(r=>r.repo===repo);
  const paperTitle=PR.util.plainText(state.doc?.meta?.title).replace(/\s+/g,' ').trim();
  const names=[...new Set([display,folder,paperTitle,detected&&repo].filter(v=>v&&v.length<=120))];
  const customName=!known&&(label===null||!names.length);
  const name=known?.name||(customName?custom.trim():names.includes(label)?label:names[0]);
  const canLink=repo&&name&&repo.toLowerCase()!==binding?.toLowerCase()&&!disabled;
  const title=t('工程名称','Project name');
  const github=t('GitHub 仓库','GitHub repository');
  const bound=binding&&!change;
  const editField=(caption,value,onChange,maxLength)=>h('input',{className:'pt-link-input',maxLength,
    placeholder:caption,'aria-label':caption,value,disabled,onChange:e=>onChange(e.target.value)});
  return h('div',{className:'pt-link-project','data-linked':!!bound},
    !bound&&h('div',{className:'pt-endpoints'},
      endpoint(false,t('本地工程','Local project'),
        bound||known?h('strong',null,bound?display:known.name):
          projectChoice(title,customName?'':name,[...names.map(n=>[n,n]),['',t('自定义名称…','Custom name…')]],v=>rename(v||null),disabled),
        !bound&&customName&&editField(t('自定义名称','Custom name'),custom,setCustom,120)),
      endpoint(true,github,bound?h('strong',null,login+'/'+binding):
        projectChoice(t('选择仓库','Choose repository'),mode,options,id=>{choose(id);setManual('');},disabled),
        !bound&&!detected&&!indexed&&h('div',{className:'pt-repo-input'},h('span',{title:login},login),
          editField(t('仓库名','Repository name'),manual,setManual,99)))),
    !bound&&!own.length&&remotes.length>0&&hint(t('检测到其他账号的仓库，请切换账号或选择自己的私有仓库。','This remote belongs to another account. Switch accounts or choose your own private repository.')),
    bound?actions(
      button(t('更换绑定','Change repository'),()=>relink(true),disabled),
      h('span',{className:'pt-link-space'}),
      button(t('载入对比版本','Load for comparison'),()=>run('compare',{repo:binding,confirm:true}),disabled),
      button(t('预览备份','Preview backup'),()=>run('preview',{repo:binding}),disabled,true),
      h(PR.GuideLink,{to:'account.backup'})):
    actions(h('span',{className:'pt-link-note'},t('绑定后不会自动上传论文。','Linking won’t upload your files.')),
      binding&&button(t('取消','Cancel'),()=>relink(false),disabled),
      h(PR.Button,{variant:'ghost',size:'sm',className:'pt-redetect',icon:'reload',title:t('重新识别','Detect again'),
        disabled,onClick:()=>{choose('');setManual('');run('status');}}),
      button(mode==='create'?t('创建并绑定','Create and link'):t('确认绑定','Confirm link'),
        ()=>run('bind',{login,name,repo,detected,create:mode==='create',confirm:true}),!canLink,true)));
}

// The private index describes the account. A local Git remote alone never counts as a binding.
function PaperConnections({data,state,root,disabled,run,children,operation}){
  const [choices,choose]=React.useState({}),[download,ask]=React.useState(''),[source,from]=React.useState('auto');
  React.useEffect(()=>{if(data.dest)ask('');},[data.dest]);
  const [copy,pick]=React.useState({});
  const list=React.useRef(null),start=React.useRef(new Map());
  const local=data.local||[],projects=data.projects||[];
  const login=data.login,open=path=>PR.getActions().openPath(path);
  const same=(a,b)=>a&&b&&PR.projectPathKey(a)===PR.projectPathKey(b);
  const [expanded,expand]=React.useState(false);
  const manage=()=>expand(v=>!v);
  const pending=local.filter(l=>!l.binding);
  const label=l=>PR.projectDisplayName(same(l.root,root)?state.project:{root:l.root},state.projectAliases);
  const textButton=(text,fn,primary=false)=>h('button',{type:'button',className:primary?'pt-connect-now':'pt-connect-alt',disabled,onClick:fn},text);
  const lock=linked=>h('svg',{className:'pt-lock',viewBox:'0 0 24 24',width:18,height:18,fill:'none',
    stroke:'currentColor',strokeWidth:1.8,strokeLinecap:'round','aria-hidden':true},
    h('rect',{x:5,y:10,width:14,height:11,rx:3}),
    h('path',{className:'pt-shackle',d:linked?'M8 10V7a4 4 0 0 1 8 0v3':'M8 10V7a4 4 0 0 1 8 0'}),
    h('path',{d:'M12 14v2.5'}));
  React.useLayoutEffect(()=>{
    const moved=data.justLinked;
    if(!moved)return;
    const row=list.current?.querySelector('.pt-joined');
    if(!row)return;
    const y=start.current.get(moved);
    row.scrollIntoView?.({block:'nearest'});
    if(y!=null&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      row.animate?.([{transform:'translateY('+(y-row.getBoundingClientRect().top)+'px)',opacity:.65},
        {transform:'translateY(0)',opacity:1}],{duration:480,easing:'cubic-bezier(.2,.75,.25,1)'});
    start.current.clear();
  },[data.justLinked]);
  function group(linked,rows){
    return h('section',{className:'pt-branch', 'data-linked':linked},
      h('div',{className:'pt-branch-label'},lock(linked),linked?t('已绑定','Linked'):t('待绑定','Not linked'),h('span',null,rows.length)),
      rows.length?rows:h('div',{className:'pt-no-papers'},linked?
        t('还没有绑定的论文','No linked projects'):t('没有待绑定的本机工程','No local projects awaiting a link')));
  }
  const linked=projects.map(r=>{
    const copies=local.filter(l=>l.binding===r.repo);
    const here=copies.find(l=>l.root===copy[r.repo])||copies.find(l=>same(l.root,root))||copies[0];
    const current=same(here?.root,root),selecting=download===r.repo;
    const fresh=data.justLinked===r.repo;
    const chooseDownload=()=>{from('auto');ask(selecting?'':r.repo);};
    return h('div',{className:'pt-paper'+(fresh?' pt-joined':''),key:r.repo},
      h('div',{className:'pt-paper-line'},
        h('div',{className:'pt-paper-info'},h('strong',null,r.name),
          h('small',{title:here?.root},login+'/'+r.repo),
          copies.length>1&&projectChoice(t('本机副本','Local copy'),here.root,copies.map(l=>[l.root,l.root]),v=>pick({...copy,[r.repo]:v}),disabled)),
        h('div',{className:'pt-paper-ops'},
          here&&textButton(current?t('备份与对比','Backup & compare'):t('打开','Open'),current?manage:()=>open(here.root)),
          textButton(selecting?t('取消','Cancel'):here?t('下载副本','Get a copy'):t('下载到本机','Download'),chooseDownload,!here&&!selecting))),
      current&&expanded&&children,
      selecting&&h('div',{className:'pt-transfer'},
        projectChoice(t('下载来源','Download source'),source,[['auto',t('优先使用 PaperThink 备份','Prefer PaperThink backup')],['default',t('GitHub 默认分支','GitHub default branch')]],from,disabled),
        hint(source==='auto'?t('没有备份时读取默认分支。仅下载支持的文件到新文件夹，不覆盖本机论文。','Falls back to the default branch. Downloads supported files to a new folder.'):
          t('从默认分支下载支持的文件到新文件夹，不含 Git 历史。','Downloads supported files from the default branch to a new folder without Git history.')),
        textButton(t('选择位置并下载','Choose folder and download'),()=>run('restore',{repo:r.repo,login,source,confirm:true}),true)),
      data.downloaded===r.repo&&h('div',{className:'pt-download-result',role:'status'},
        h('span',{title:data.dest},t('已下载 · ','Downloaded · ')+data.source+' · '+data.dest),
        textButton(t('打开论文','Open paper'),()=>open(data.dest))));
  });
  const waiting=pending.map(l=>{
    const options=l.remotes.filter(r=>r.owner.toLowerCase()===login.toLowerCase());
    const repo=options.find(r=>r.repo===choices[l.root])?.repo||options[0]?.repo;
    const known=projects.find(r=>r.repo===repo);
    const name=known?.name||label(l).slice(0,120);
    const current=same(l.root,root);
    return h('div',{key:l.root,className:'pt-paper'},h('div',{className:'pt-paper-line'},
      h('div',{className:'pt-paper-info'},h('strong',{title:l.root},label(l)),
        options.length>1?projectChoice(t('选择仓库','Repository'),repo,options.map(r=>[r.repo,login+'/'+r.repo]),
          v=>choose({...choices,[l.root]:v}),disabled):
          h('small',null,repo?login+'/'+repo:l.remotes.length?t('仓库属于其他账号','Different GitHub account'):t('未识别到 GitHub 仓库','No GitHub repository detected'))),
      h('div',{className:'pt-paper-ops'},current?textButton(t('设置仓库','Set repository'),manage):repo?
        textButton(known?t('关联本机','Link local copy'):t('确认绑定','Confirm link'),event=>{
          start.current.set(repo,event.currentTarget.closest('.pt-paper').getBoundingClientRect().top);
          run('bind',{localRoot:l.root,login,name,repo,detected:true,confirm:true});
        },true):textButton(t('打开工程','Open project'),()=>open(l.root)))),
      current&&expanded&&children);
  });
  return h('section',{className:'pt-connections',ref:list,'aria-label':t('我的论文','My projects')},
    h('div',{className:'pt-paper-head'},h(PR.GitHubMark,{size:19}),
      h('span',null,t('我的论文','My projects')),h(PR.GuideLink,{to:'account.restore'}),
      h(PR.Button,{variant:'ghost',size:'sm',icon:'reload',title:t('刷新论文','Refresh projects'),disabled,onClick:()=>run('list')})),
    data.catalogError?h('p',{role:'alert'},data.catalogError):h(React.Fragment,null,
      linked.length>0&&group(true,linked),waiting.length>0&&group(false,waiting),
      !local.some(l=>same(l.root,root))&&children,
      h('div',{role:'status',className:'pt-binding-message'},operation==='bind'?t('正在核对并绑定仓库…','Verifying repository…'):data.justLinked?
        t('已绑定 ','Linked ')+login+'/'+data.justLinked+t('，未上传文件。','. No files uploaded.'):
        waiting.length?t('绑定不会自动上传论文。','Linking won’t upload files.'):null)));
}

PR.cloudVersions=new Map();
PR.AccountSettings=function AccountSettings({fctx,prefs,row,go}){
  PR.fx.useSignal('account-profile');
  const project=fctx.state.project;
  const root=project&&!project.demo&&(project.mainRelPath||project.texFiles?.length)?project.root:null;
  const route=PR.githubRoute(prefs),mode=prefs.updateRoute||'system';
  const [data,setData]=React.useState({}),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
  const [description,describe]=React.useState('');
  const alert=React.useRef(null);
  React.useEffect(()=>{if(error)alert.current?.scrollIntoView?.({block:'nearest'});},[error]);
  const [operation,setOperation]=React.useState('status');
  const [device,setDevice]=React.useState(null);
  const flow=React.useRef(null),wakePoll=React.useRef(null);
  function cancelDevice(){
    const key=flow.current;
    flow.current=null;
    wakePoll.current?.();
    if(key)PR.api.call('account',{op:'cancelDevice',deviceKey:key}).catch(PR.util.noop);
  }
  React.useEffect(()=>cancelDevice,[root]);
  async function run(op,extra={}){
    setBusy(true);setError('');setOperation(op);
    if(op==='login')PR.cloudVersions.clear();
    try{
      if(op==='status')await PR.warmProfile();
      const overview=['login','status','list','bind','restore'].includes(op);
      const request=key=>PR.api.call('account',{op,route,projectRoot:root,...extra,deviceKey:key,
        ...(overview?{overview:true,recentRoots:fctx.state.recentProjects||[]}:{})},{timeout:0});
      let result=await request();
      if(result?.device){
        const step=result.device;
        flow.current=step.key;
        setDevice(step);
        try{
          let wait=step.wait;
          while(flow.current===step.key){
            await new Promise(resolve=>{
              const timer=setTimeout(resolve,wait);
              wakePoll.current=()=>{clearTimeout(timer);resolve();};
            });
            wakePoll.current=null;
            if(flow.current!==step.key)return;
            result=await request(step.key);
            if(!result.wait)break;
            wait=result.wait;
          }
          if(flow.current!==step.key)return;
        }catch(e){if(flow.current===step.key)throw e;return;}finally{flow.current=null;setDevice(null);}
      }
      if(!result)return;
      if(!result.login&&!result.disconnected)PR.showProfile(null);
      if(result.login&&PR.accountProfile?.login!==result.login)
        PR.showProfile({login:result.login,name:result.displayName||result.login,email:result.email,avatar:''});
      if(result.dest){
        const item=result.projects.find(r=>r.repo===extra.repo);
        PR.getActions().rememberDownload(result.dest,item?.name||extra.repo);
        result.downloaded=extra.repo;
      }
      if(op==='bind')result.justLinked=extra.repo;
      setData(old=>result.login&&result.login===old.login?{...result,remotes:result.remotes??old.remotes,
        local:result.local??old.local,projects:result.projects??old.projects}:result);
      if(op==='login'||op==='logout'){
        PR.cloudVersions.clear();
        PR.clearWritingCheck(root);
      }
      if(op==='bind')PR.cloudVersions.delete(extra.localRoot||root);
      if(result.compare){PR.cloudVersions.set(root,{revision:result.compare,subject:result.subject,date:result.date});PR.fx.emit('diff-ui');}
      if(result.saved)describe('');
    }catch(e){setError(PR.api.errText(e));}finally{setBusy(false);}
  }
  React.useEffect(()=>{run('status');},[root]);
  const disabled=busy||!route;
  const field=(v,change,placeholder)=>h('input',{className:'pr-input',placeholder,'aria-label':placeholder,value:v,disabled:busy,onChange:e=>change(e.target.value)});
  const preview=data.preview;
  const cached=PR.accountProfile;
  return h('div',{className:'pr-model-group pt-sync pt-account'},
    device?null:data.login||cached?h(PR.ProfileHeader,{key:data.login||cached.login,data:data.login?data:cached,route:data.login?route:null,busy,signOut:()=>run('logout')}):
      operation==='status'&&data.login===undefined&&!error&&!data.disconnected?null:h(PR.SignInHero,{onLogin:()=>run('login'),disabled,busy}),
    device&&h('div',{className:'pt-device',role:'status'},
      h(PR.AppIcon,{size:60}),
      h('strong',null,t('在 GitHub 确认登录','Confirm on GitHub')),
      h('button',{type:'button',title:t('复制设备代码','Copy device code'),onClick:async()=>{if(await PR.fx.copyText(device.code))PR.getActions().toast(t('已复制设备码','Code copied'),'success');}},device.code),
      h('small',null,t('仅在 github.com/login/device 输入此代码。授权包含个人资料、邮箱和仓库读写权限（含私有仓库）。','Enter only at github.com/login/device. Access includes profile, email and read/write access to repositories including private ones.')),
      h('div',null,h('a',{href:'https://github.com/login/device',target:'_blank',rel:'noopener noreferrer'},t('打开 GitHub','Open GitHub')),
        button(t('取消','Cancel'),cancelDevice,false))),
    !device&&(data.upgradeLogin||data.disconnected&&cached)&&line(
      button(data.upgradeLogin?t('使用 PaperThink 重新授权','Authorize PaperThink'):t('重新登录','Sign in again'),()=>run('login'),disabled)),
    data.disconnected&&!cached&&line(hint('@'+data.disconnected+' · '+data.reason),button(t('退出','Sign out'),()=>run('logout'),busy)),
    busy&&!device&&!['bind','status'].includes(operation)&&line(h(PR.Spinner,{size:15}),operation==='restore'?t('正在准备下载…','Preparing download…'):t('正在处理…','Working…')),
    error&&h('p',{role:'alert',ref:alert},error),
    h(PR.stats.Panel),
    !device&&data.login&&row('projectSync',t('同步','Sync'),null,
      h(PaperConnections,{key:'connections:'+data.login,state:fctx.state,root,data,run,disabled,operation:busy?operation:''},
        root?h(React.Fragment,null,
          h(LinkProject,{key:data.login+'/'+(data.binding||''),state:fctx.state,data,run,disabled}),
          preview&&h('div',null,
            hint(t('请检查每个文件。将上传到独立分支 paperthink-backup，可能包含批注和大纲。参考文献库、模型配置和阅读整理不上传。','Review files, including annotations and outlines. Uses paperthink-backup. Library, model settings and reading summaries are excluded.')),
            field(description,describe,t('版本说明，例如 V1.4 更新第二章','Version notes, e.g. V1.4 Updated section 2')),
            h('div',{className:'pt-sync-list'},preview.files.map(f=>h('div',{className:'pt-sync-line',key:f.path},h('span',null,f.path),Math.ceil(f.size/1024)+' KB'))),
            line(h('strong',null,preview.files.length+' · '+(preview.files.reduce((v,f)=>v+f.size,0)/1048576).toFixed(2)+' MiB'),
              button(t('取消','Cancel'),()=>setData({...data,preview:null}),busy),
              button(t('确认上传','Upload'),()=>run('push',{repo:data.binding,id:preview.id,message:description,confirm:true}),disabled,true))),
          data.saved&&hint(t('备份已完成','Backup saved')),
          data.compare&&hint(t('已下载源文件。请在「对比」中选择 GitHub 版本。','Select the GitHub revision in Compare.'))):
          !data.local?.length&&fctx.state.recentProjects?.length>0&&h(RecentWritingProject,{state:fctx.state,disabled}))),
    h('div',{className:'pr-model-row pt-network'},line(
      h('div',{className:'pt-project-copy'},h('strong',null,PR.tf('updates.proxy'),h(PR.GuideLink,{to:'account.proxy'})),
        h('small',null,t('仅用于 GitHub 登录、同步与软件更新','Used only for GitHub sign-in, sync and updates'))),
      projectChoice(PR.tf('updates.proxy'),mode,['system','direct','manual'].map(key=>[key,PR.tf('updates.route.'+key)]),
        value=>PR.fx.setPref(fctx,'updateRoute',value),busy,'pr-update-route')),
      mode==='manual'&&h('label',{className:'pr-update-port'},'http://127.0.0.1 :',
        h('input',{className:'pr-input',inputMode:'numeric',maxLength:5,value:prefs.updatePort||'',disabled:busy,
          placeholder:PR.tf('updates.port'),'aria-invalid':!route,onChange:e=>PR.fx.setPref(fctx,'updatePort',e.target.value.replace(/\D/g,'').slice(0,5))})),
      !route&&hint(PR.tf('updates.invalidPort'))));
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
PR.cssParts.push(`
.pt-account{--pt-solid:color-mix(in srgb,var(--ps-ink) 91%,var(--dsw-alias-bg-base))}
.pt-account .pr-model-label>strong,.pt-account .pt-project-copy strong{font-weight:600}
.pt-account .pr-model-trigger{padding-block:20px}
.pt-account .pr-model-label>span:empty{display:none}
.pt-account .pr-model-status{margin-inline-end:2px}
.pt-link-state{display:inline-flex;gap:7px;align-items:center;font-size:.93em}
.pt-link-state:before{content:'';flex:none;width:7px;height:7px;background:currentColor;border-radius:50%}
.pt-link-state[data-linked=true]:before{background:var(--dsw-alias-state-success-primary)}
.pt-account .pr-model-body{padding-top:0}
.pt-connections{padding:17px 0 12px;border-top:1px solid var(--ps-line);--pt-rail:color-mix(in srgb,var(--ps-ink) 23%,transparent)}
.pt-paper-head,.pt-branch-label,.pt-paper-line,.pt-paper-ops,.pt-download-result{display:flex;align-items:center;gap:9px}
.pt-paper-head{padding-left:4px;font-size:1.02em}
.pt-paper-head>span{color:var(--ps-muted);font-size:.86em}
.pt-paper-head>button:last-child{margin-left:auto;border-radius:50%;width:32px;height:32px;padding:0}
.pt-branch{position:relative;padding:12px 0 4px;--pt-link:var(--ps-muted)}
.pt-branch[data-linked=true]{--pt-link:var(--dsw-alias-state-success-primary);--pt-rail:color-mix(in srgb,var(--pt-link) 55%,transparent)}
.pt-branch-label{color:var(--pt-link);font-size:.88em;font-weight:600;gap:7px;padding:3px 0 3px 6px}
.pt-branch-label span{font-variant-numeric:tabular-nums;font-weight:450}
.pt-branch:before,.pt-paper:before,.pt-paper:after{content:'';position:absolute;left:15px;border-left:1.5px solid var(--pt-rail)}
.pt-branch:before{top:0;height:12px}
.pt-branch[data-linked=false]:before{top:5px;height:7px;border-left-style:dashed}
.pt-branch[data-linked=false] .pt-shackle{transform:translate(-1px,-2px) rotate(-26deg);transform-origin:8px 10px}
.pt-paper{position:relative;padding-left:43px;min-width:0}
.pt-paper:before{top:0;height:36px;width:19px;border-bottom:1.5px solid var(--pt-rail);border-bottom-left-radius:12px}
.pt-paper:not(:last-child):after{top:28px;bottom:0}
.pt-branch[data-linked=false] .pt-paper:before{border-style:none none dashed dashed}
.pt-branch[data-linked=false] .pt-paper:after{border-left-style:dashed}
.pt-paper-line{min-height:72px;padding:10px 0;box-sizing:border-box;gap:12px}
.pt-paper+.pt-paper .pt-paper-line{border-top:1px solid var(--ps-line)}
.pt-paper-info{flex:1;min-width:0;display:grid;grid-template-columns:minmax(0,1fr);gap:3px;justify-items:start}
.pt-paper-info strong,.pt-paper-info small{max-width:100%;line-height:1.5;overflow-wrap:anywhere}
.pt-paper-info strong{font-weight:570}
.pt-paper-info small,.pt-paper-info .pt-project-choice{font-size:.86em;color:var(--ps-muted);font-weight:400}
.pt-paper-info .pt-project-choice{margin-left:-6px}
.pt-paper-ops{gap:6px;flex-wrap:wrap;justify-content:flex-end}
.pt-connections :is(.pt-connect-now,.pt-connect-alt){
  font:inherit;font-size:.86em;font-weight:520;line-height:1.4;padding:7px 14px;cursor:pointer;white-space:nowrap;
  border:0;border-radius:999px;color:var(--ps-ink);background:var(--ps-fill);transition:background .18s}
.pt-connections .pt-connect-now{background:var(--pt-solid);color:var(--dsw-alias-bg-base)}
.pt-connections .pt-connect-alt:hover{background:color-mix(in srgb,var(--ps-ink) 11%,transparent)}
.pt-connections .pt-connect-now:hover{opacity:.86}
.pt-connections button:disabled{opacity:.55;cursor:default}
.pt-binding-message,.pt-no-papers{font-size:.84em;color:var(--ps-muted);margin:6px 0 8px 43px}
.pt-binding-message:empty{display:none}
.pt-transfer,.pt-download-result{padding:6px 0 16px}
.pt-transfer>.pt-project-choice{background:var(--ps-fill);font-size:.91em;padding:6px 11px;border-radius:15px}
.pt-download-result span{font-size:.86em;flex:1;min-width:0;overflow-wrap:anywhere}
.pt-link-project[data-linked=true] .pt-endpoints .pt-endpoint+.pt-endpoint:before,
.pt-link-project[data-linked=true] .pt-endpoints .pt-endpoint:first-child:after{border-inline-start:1.5px solid var(--dsw-alias-state-success-primary)}
@container account (max-width:490px){
  .pt-paper-line{align-items:stretch;flex-direction:column;gap:7px}
  .pt-paper-ops{justify-content:flex-start}
  .pt-download-result{align-items:flex-start;flex-direction:column}
}
@media (prefers-reduced-motion:no-preference){
  .pt-joined:before{transform-origin:top left;animation:pt-wire .42s .18s ease-out both}
  .pt-joined .pt-paper-info strong{animation:pt-linked 1.6s ease-out}
  .pt-branch:has(.pt-joined) .pt-shackle{transform-origin:8px 10px;animation:pt-latch .55s ease-out}
  @keyframes pt-wire{from{transform:scaleY(0)}}
  @keyframes pt-latch{from{transform:translate(-1px,-2px) rotate(-26deg)}}
  @keyframes pt-linked{0%,55%{color:var(--pt-link)}}
}
.pt-link-project{min-width:0}
.pt-endpoints{display:grid;gap:22px;padding:5px 0}
.pt-endpoint{display:flex;gap:14px;position:relative;align-items:center;min-width:0}
.pt-end-icon{display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:50%;
  color:var(--pt-solid);background:var(--ps-fill)}
.pt-endpoints .pt-endpoint:first-child:after{content:'';position:absolute;inset-inline-start:19.5px;
  top:calc(50% + 24px);height:calc(50% - 4px);border-inline-start:1.5px dashed color-mix(in srgb,var(--ps-ink) 22%,transparent)}
.pt-endpoints .pt-endpoint+.pt-endpoint:before{content:'';position:absolute;inset-inline-start:19.5px;
  bottom:calc(50% + 24px);height:calc(50% - 22px);border-inline-start:1.5px dashed color-mix(in srgb,var(--ps-ink) 22%,transparent)}
.pt-end-info{min-width:0;flex:1;display:grid;grid-template-columns:minmax(0,1fr);justify-items:start;gap:1px}
.pt-end-info strong{line-height:1.65;font-size:1em;font-weight:550;overflow-wrap:anywhere}
.pt-end-caption,.pt-account .pt-link-note,.pt-account .pt-project-copy small,.pt-account .pt-sync-hint{
  color:var(--ps-muted);font-size:.875em;line-height:1.5;font-weight:400}
.pt-end-caption{font-size:.82em}
.pt-project-choice{display:inline-flex;align-items:center;position:relative;max-width:100%;min-width:0;
  padding:2px 6px;gap:6px;border-radius:8px;font-size:1em;font-weight:550;line-height:1.55;box-sizing:border-box}
.pt-project-choice>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pt-project-choice>svg{flex:none;color:var(--ps-muted)}
.pr-settings-dialog .pt-account .pt-project-choice select{
  position:absolute;inset:0;width:100%;height:100%;opacity:0;overflow:hidden;cursor:pointer;font:inherit;margin:0;min-width:0}
.pt-end-info .pt-project-choice{margin-inline-start:-6px}
.pt-project-choice:has(select:disabled){opacity:.55}
.pt-project-choice select:disabled{cursor:default}
.pt-project-choice:has(select:focus-visible),.pt-link-input:focus-visible{outline:2px solid var(--ps-focus);outline-offset:1px}
.pt-project-choice option{background:var(--dsw-alias-bg-overlay);color:var(--ps-ink)}
@supports (appearance:base-select){
  .pr-settings-dialog .pt-account .pt-project-choice select,.pt-project-choice select::picker(select){appearance:base-select}
  .pt-project-choice select::picker-icon{display:none}
  .pt-project-choice select::picker(select){
    background:var(--dsw-alias-bg-overlay);color:var(--ps-ink);padding:5px;border-radius:15px;
    border:1px solid var(--ps-line);box-shadow:0 9px 36px #10182821,0 2px 5px #1018280a;
    margin-block:5px;max-height:min(340px,60vh);max-width:min(460px,90vw);min-width:min(205px,86vw);
    scrollbar-width:thin;font:inherit;font-size:.94em}
  .pt-project-choice option{padding:8px 11px;border-radius:10px;font-weight:450;cursor:pointer;
    background:transparent;white-space:normal;overflow-wrap:anywhere;gap:14px;line-height:1.5}
  .pt-project-choice option::checkmark{order:1;margin-left:auto}
  .pt-project-choice option:hover,.pt-project-choice option:focus-visible{background:var(--ps-fill)}
  .pt-project-choice:has(select:open) svg{transform:rotate(180deg)}
}
.pt-project-choice:has(select:enabled:is(:hover,:focus-visible)){background:var(--ps-fill)}
.pt-link-input{background:transparent;color:var(--ps-ink);border:1px solid color-mix(in srgb,var(--ps-ink) 15%,transparent);
  font:inherit;padding:7px 12px;max-width:100%;width:min(100%,380px);min-width:0;border-radius:11px;margin-top:6px}
.pt-repo-input{display:flex;align-items:center;gap:7px;margin-top:7px;padding:0 12px;width:min(100%,420px);
  color:var(--ps-muted);border:1px solid color-mix(in srgb,var(--ps-ink) 15%,transparent);border-radius:12px;box-sizing:border-box}
.pt-repo-input span{max-width:45%;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.pt-repo-input:before{content:'/';order:1}
.pt-repo-input .pt-link-input{order:2;flex:1;width:0;margin:0;padding:8px 0;outline:none;border:none}
.pt-repo-input:focus-within{border-color:var(--ps-focus);box-shadow:0 0 0 1px var(--ps-focus)}
.pt-link-input::placeholder{color:var(--ps-muted)}
.pt-link-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:21px}
.pt-link-space,.pt-link-note{flex:1 1 10em;min-width:0;overflow-wrap:anywhere}
.pt-link-project>.pt-link-actions>.pt-link-note{flex-basis:16em}
.pt-link-actions .pt-redetect svg{width:16px;height:16px}
.pr-settings-dialog .pt-account .pr-model-body .pt-link-actions .pt-redetect{
  padding:0;min-width:34px;height:34px;border:0;background:transparent;color:var(--ps-muted)}
.pr-settings-dialog .pt-account .pr-model-body .pt-link-actions .pt-redetect:hover{background:var(--ps-fill);color:var(--ps-ink)}
.pt-account .pt-project-copy{display:grid;flex:1;min-width:0;gap:4px}
.pt-account .pt-network .pt-sync-line{margin:0;padding:20px 0}
.pt-network .pt-project-choice{font-weight:450;font-size:.91em;
  border-radius:999px;padding:6px 11px 6px 14px;background:var(--ps-fill)}
.pt-network .pt-project-choice:has(select:hover){background:color-mix(in srgb,var(--ps-ink) 10%,transparent)}
.pt-account .pt-sync-list{padding:0 4px;scrollbar-width:thin}
.pt-account .pt-sync-list .pt-sync-line{font-variant-numeric:tabular-nums;color:var(--ps-muted);font-size:.91em}
.pt-account .pt-sync-list .pt-sync-line span{color:var(--ps-ink);min-width:0;flex:1}
.pt-account .pt-stats-more summary{display:inline-flex;align-items:center;gap:7px;list-style:none}
.pt-account .pt-stats-more summary::-webkit-details-marker{display:none}
.pt-account .pt-stats-more summary:after{content:'';width:6px;height:6px;border:solid currentColor;border-width:0 1.4px 1.4px 0;transform:rotate(45deg) translateY(-2px)}
.pt-account .pt-stats-more[open] summary:after{transform:rotate(225deg)}
@container pr-settings (max-width:750px){
  .pt-link-actions .pt-link-space{display:none}
  .pt-link-actions .pt-link-note{flex-basis:100%}
  .pt-account .pt-network .pt-sync-line{align-items:flex-start}
  .pt-account .pt-project-copy{flex-basis:12em}
}
`);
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
