const t=(zh,en)=>PR.lang==='en'?en:zh;
PR.showProfile=profile=>{
  PR.accountProfile=profile;
  PR.fx.emit('account-profile');
};
// Read only the local display identity first. Never use it to authorize a project operation.
PR.warmProfile=()=>PR.profileReady??=(async()=>{
  const cached=await PR.api.call('account',{op:'cachedProfile'});
  if(PR.accountProfile!==undefined)return;
  PR.showProfile(cached?.login?cached:null);
  if(!cached?.login||cached.avatar!==undefined&&cached.email!==undefined)return;
  const route=PR.githubRoute(PR.loadPrefs());
  if(!route)return;
  const state=await PR.api.call('account',{op:'status',route});
  if(state.login!==cached.login)return;
  const result=await PR.api.call('account',{op:'profile',login:state.login,route});
  if(PR.accountProfile===cached)PR.showProfile({...result.profile,login:state.login,email:result.email,localEmail:result.localEmail});
})().catch(()=>{if(PR.accountProfile===undefined)PR.showProfile(null);});

PR.HomeAccount=function HomeAccount(){
  PR.fx.useSignal('account-profile');
  React.useEffect(()=>{PR.warmProfile();},[]);
  const p=PR.accountProfile;
  if(p===undefined)return null;
  return h('button',{className:'pt-home-account',type:'button',title:t('账户与同步','Account & sync'),
    onClick:()=>PR.settingsFeature.open('account')},
    p?h(PR.ProfileFace,{profile:p,small:true}):h('svg',{className:'pt-face',viewBox:'0 0 24 24',fill:'currentColor','aria-hidden':true},
      h('circle',{cx:12,cy:9,r:4}),h('path',{d:'M3 23a9 9 0 0 1 18 0Z'})),
    h('span',null,p?.name||p?.login||t('未登录','Not signed in')));
};

// A local illustration also works offline and makes no requests to avatar hosts.
PR.ProfileFace=function ProfileFace({profile,small=false}){
  const id=small?'pt-mini':'pt-full';
  const fill=n=>'url(#'+id+n+')';
  const gradient=(suffix,colors)=>h('linearGradient',{id:id+suffix,x1:0,y1:0,x2:0,y2:1},
    colors.map((color,i)=>h('stop',{key:i,offset:i/(colors.length-1),stopColor:color})));
  return profile.avatar?h('img',{alt:'',className:'pt-face',src:profile.avatar}):
    h('svg',{viewBox:'0 0 120 120',className:'pt-face','aria-hidden':true},
      h('defs',null,gradient('sky',['#557de2','#a4ccff','#ffdfa9','#f2ba94']),
        gradient('peak',['#4965ae','#939fdf','#cfb6c3']),gradient('lake',['#91daf1','#2262ae'])),
      h('path',{d:'M0 0H120V82H0Z',fill:fill('sky')}),
      h('circle',{cx:80,cy:42,r:16,fill:'#fff7d9'}),
      h('path',{d:'M0 52L13 44 27 50 37 42 45 49 67 44 84 55 97 48 107 55 120 49V85H0Z',fill:'#8c9ecc'}),
      h('path',{d:'M0 65L17 55 24 57 48 29 56 41 61 40 76 57 85 62 95 57 120 73V84H0Z',fill:fill('peak')}),
      h('path',{d:'M48 29L24 57 39 48 36 55 47 43 51 48 49 39 56 46 62 45 76 57 61 40 56 41Z',fill:'#fff2ec'}),
      h('path',{d:'M0 62L9 59 26 68 50 72 68 69 86 71 111 55 120 58V85H0Z',fill:'#375b9e'}),
      h('path',{d:'M0 78H120V120H0Z',fill:fill('lake')}),
      h('path',{d:'M15 81H97L62 83 78 84 43 85 17 84 37 83ZM65 89H98L70 91H53ZM39 96H69L35 98Z',fill:'#ffe2cb'}),
      h('path',{d:'M0 58L14 66 25 76 52 81H0ZM120 55L112 64 92 73 68 79H120ZM0 85L17 87 33 99 58 105 73 120H0ZM120 82L105 88 94 99 72 109 58 120H120Z',fill:'#19365f'}),
      [12,18,23,30,101,108,113].map((x,i)=>h('path',{key:x,transform:'translate('+x+' '+(i<4?87+i*4:94-(i-4)*6)+')',d:'M0 -23L-4 -10H-2L-6 1H6L2 -10H4Z',fill:'#19365f'})),
      h('path',{d:'M59 20q3 0 5 3 1-3 5-4M78 26q2 0 3 2 1-2 3-3',fill:'none',stroke:'#30436f',strokeWidth:1.1,strokeLinecap:'round'}));
};

PR.GitHubMark=function GitHubMark({size=20}){
  return h('svg',{viewBox:'0 0 24 24',width:size,height:size,fill:'currentColor','aria-hidden':true},
        h('path',{d:'M12 .6a11.7 11.7 0 0 0-3.7 22.8c.6.1.8-.3.8-.6v-2.3c-3.3.7-4-1.4-4-1.4-.5-1.4-1.3-1.7-1.3-1.7-1.1-.8.1-.8.1-.8 1.2.1 1.9 1.2 1.9 1.2 1 1.9 2.7 1.4 3.4 1 .1-.7.4-1.2.7-1.5-2.6-.3-5.4-1.3-5.4-5.8 0-1.3.5-2.3 1.3-3.2-.2-.3-.6-1.5.1-3.2 0 0 1-.3 3.3 1.2a11 11 0 0 1 6 0C17.5 4.8 18.5 5.1 18.5 5.1c.7 1.7.3 2.9.1 3.2.8.9 1.3 1.9 1.3 3.2 0 4.5-2.8 5.5-5.4 5.8.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A11.7 11.7 0 0 0 12 .6Z'}));
};
PR.SignInHero=function SignInHero({onLogin,disabled,busy}){
  return h('div',{className:'pt-me pt-guest'},
    h('div',{className:'pt-me-tools'},h(PR.GuideLink,{to:'account.login'})),
    h('div',{className:'pt-app-mark'},h(PR.AppIcon,{size:78})),
    h('h2',null,'PaperThink'),
    h('div',{className:'pt-me-sub'},t('用 GitHub 备份论文，在不同设备上接续写作','Back up papers with GitHub and continue on another device')),
    h('button',{className:'pt-gh-login',disabled,onClick:onLogin},
      h(PR.GitHubMark),
      busy?t('连接中…','Connecting…'):t('使用 GitHub 登录','Sign in with GitHub')));
};

async function readAvatar(file){
  if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)
    throw Error(t('请选择 10 MB 以内的 JPG、PNG 或 WebP 图片。','Choose a JPG, PNG or WebP up to 10 MB.'));
  const image=new Image();
  image.src=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error(t('无法读取头像','Image unavailable')));
    reader.readAsDataURL(file);
  });
  await image.decode();
  const size=Math.min(image.naturalWidth,image.naturalHeight);
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=320;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,320,320);
  ctx.drawImage(image,(image.naturalWidth-size)/2,(image.naturalHeight-size)/2,size,size,0,0,320,320);
  const uri=canvas.toDataURL('image/jpeg',.87);
  if(uri.length>180000)throw Error(t('请选择更小的图片','Choose a smaller image'));
  return uri;
}

PR.ProfileHeader=function ProfileHeader({data,route,busy,signOut}){
  const {login,displayName}=data;
  const [remote,setRemote]=React.useState(null),[draft,edit]=React.useState(null),[processing,work]=React.useState(false);
  const [error,fail]=React.useState(''),input=React.useRef(null),loaded=React.useRef(0);
  const profile=draft||remote?.profile||(PR.accountProfile?.login===login?PR.accountProfile:null)||{name:displayName||login,avatar:''};
  const [editingEmail,setEditingEmail]=React.useState(null);
  const cached=PR.accountProfile?.login===login?PR.accountProfile:null;
  const githubEmail=remote?remote.email:data.email||cached?.email;
  const emailHint=remote?.emailStatus==='permission'
    ?t('当前 GitHub 授权不含邮箱读取权限。','This GitHub login lacks email access.')
    :remote?.emailStatus==='retry'?t('暂时无法获取邮箱，请刷新重试。','Email lookup failed. Refresh to retry.')
    :t('GitHub 未返回可用邮箱。','No email available from GitHub.');
  const localEmail=remote?.localEmail??cached?.localEmail??'';
  async function saveEmail(e){
    e.preventDefault();
    if(!remote||processing||busy)return;
    work(true);fail('');
    try{
      const result=await PR.api.call('account',{op:'localEmail',login,email:editingEmail.trim()});
      if(PR.accountProfile?.login!==login)return;
      setRemote({...remote,localEmail:result.localEmail});
      PR.showProfile({...PR.accountProfile,localEmail:result.localEmail});
      setEditingEmail(null);
    }catch(err){fail(PR.api.errText(err));}finally{work(false);}
  }
  const disabled=processing||busy||!route||editingEmail!==null;
  async function sync(save=false,refreshEmail=false){
    if(disabled)return;
    work(true);fail('');
    try{
      const result=await PR.api.call('account',{login,route,op:save?'saveProfile':'profile',refreshEmail,
        ...(save?{confirm:true,version:remote.version,profile:draft}:{})},{timeout:150000});
      if(PR.accountProfile?.login!==login)return;
      setRemote(result);edit(null);PR.showProfile({...result.profile,login,email:result.email,localEmail:result.localEmail});loaded.current=Date.now();
    }catch(e){fail(PR.api.errText(e));}finally{work(false);}
  }
  React.useEffect(()=>{if(route&&!busy&&!draft&&!remote&&!error)sync();},[login,route,busy]);
  React.useEffect(()=>{
    const onFocus=()=>{if(!draft&&!document.hidden&&Date.now()-loaded.current>60000)sync();};
    window.addEventListener('focus',onFocus);
    return ()=>window.removeEventListener('focus',onFocus);
  });
  async function change(event){
    const file=event.target.files?.[0];event.target.value='';
    if(!file)return;
    work(true);fail('');
    try{edit({...profile,avatar:await readAvatar(file)});}
    catch(e){fail(PR.api.errText(e));}finally{work(false);}
  }
  const link=(label,fn,off=false)=>h('button',{type:'button',className:'pt-quiet',onClick:fn,disabled:off},label);
  return h('div',{className:'pt-me pt-identified'},
    !draft&&h('div',{className:'pt-me-tools'},
      h(PR.GuideLink,{to:'account.profile'}),
      h(PR.IconButton,{icon:'reload',title:t('刷新个人资料','Refresh profile'),disabled,onClick:()=>sync(false,true)}),
      link(t('退出登录','Sign out'),signOut,busy||processing)),
    h('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp',ref:input,onChange:change}),
    h('button',{className:'pt-portrait',type:'button',title:t('更换头像','Change avatar'),disabled:disabled||!remote,onClick:()=>input.current.click()},
      h(PR.ProfileFace,{profile}),h('span',null,h('svg',{viewBox:'0 0 24 24',width:15,height:15,fill:'none',stroke:'currentColor',strokeWidth:1.8},
        h('path',{d:'M3 7h4l2-3h6l2 3h4a1 1 0 0 1 1 1v11H2V8a1 1 0 0 1 1-1Z'}),h('circle',{cx:12,cy:13,r:4})))),
    !draft?h('h2',null,h('button',{type:'button',className:'pt-name',title:t('编辑昵称','Edit name'),disabled:disabled||!remote,onClick:()=>edit({...profile})},
        profile.name,h('svg',{width:15,height:15,viewBox:'0 0 24 24',stroke:'currentColor',fill:'none',strokeWidth:1.7,strokeLinejoin:'round'},
          h('path',{d:'m16 4 4 4M4 16 17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1Z'})))):
      h('input',{className:'pr-input pt-name-input',autoFocus:true,maxLength:48,'aria-label':t('昵称','Display name'),value:draft.name,
        disabled:processing,onChange:e=>edit({...draft,name:e.target.value})}),
    h('div',{className:'pt-me-sub'},githubEmail||(editingEmail===null?
      h('button',{type:'button',className:'pt-quiet pt-email',disabled:disabled||!remote||!!draft,
        title:emailHint+' '+t('设置本机显示邮箱','Set local display email'),onClick:()=>setEditingEmail(localEmail)},
        localEmail||'@'+login,!draft&&remote&&h('span',null,localEmail?t('本机','Local'):h(PR.Icon,{name:'annotate',size:13}))):
      h('form',{className:'pt-email-form',onSubmit:saveEmail},
        h('input',{type:'email',className:'pr-input',value:editingEmail,autoFocus:true,maxLength:254,
          'aria-label':t('本机显示邮箱','Local display email'),placeholder:'name@example.com',
          onChange:e=>setEditingEmail(e.target.value),disabled:processing,
          onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();setEditingEmail(null);}}}),
        link(t('取消','Cancel'),()=>setEditingEmail(null),processing),
        h('button',{className:'pt-save-profile',type:'submit',disabled:processing||busy},editingEmail.trim()?t('保存','Save'):t('清除','Clear')),
        h('small',null,emailHint+' '+t('填写的邮箱仅在本机显示，退出登录后清除。','Local only, cleared on sign-out.'))))),
    draft&&h(React.Fragment,null,
      h('div',{className:'pt-edit-actions'},
        link(t('更换头像','Change avatar'),()=>input.current.click(),processing),
        !!draft.avatar&&link(t('恢复默认头像','Reset avatar'),()=>edit({...draft,avatar:''}),processing),
        link(t('取消','Cancel'),()=>{edit(null);fail('');},processing),
        h('button',{type:'button',className:'pt-save-profile',disabled:disabled||!draft.name.trim(),onClick:()=>sync(true)},t('保存并同步','Save and sync'))),
      h('small',null,t('昵称和头像将保存到私有仓库 paperthink-profile。读写时长仅存本机。','Profile stored in the private paperthink-profile repository. Reading and writing times stay local.'))),
    error&&h('div',{role:'alert'},error));
};
PR.cssParts.push(`
.pt-account{container:account / inline-size;display:block;color:var(--ps-ink)}
.pt-account>.pr-model-row{border-top:1px solid var(--ps-line)}
.pt-me{isolation:isolate;position:relative;display:flex;align-items:center;flex-direction:column;text-align:center;padding:3px 0 17px}
.pt-guest:before{content:'';position:absolute;pointer-events:none;inset:-23px 0 10%;z-index:-1;background:
  radial-gradient(ellipse 37% 52% at 49% 42%,#fff8,transparent),
  radial-gradient(ellipse 35% 47% at 39% 40%,#70dcff3d,transparent),
  radial-gradient(ellipse 33% 49% at 61% 45%,#9b97ff33,transparent)}
body[data-ds-dark-theme] .pt-me:before{opacity:.32}
.pt-me .pt-app-mark{display:grid;place-items:center;margin-bottom:10px;filter:drop-shadow(0 6px 14px #405cbb25)}
.pr-settings-dialog .pt-me h2{font-size:1.7em;line-height:1.22;margin:0;color:var(--ps-ink);font-weight:660;letter-spacing:-.025em;max-width:90%}
.pt-device{display:grid;justify-items:center;text-align:center;gap:12px;padding:18px 0}
.pt-device>button{font:600 24px monospace;letter-spacing:.14em;color:inherit;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:transparent;padding:10px 18px;cursor:pointer}
.pt-device small{max-width:390px;color:var(--dsw-alias-label-secondary)}
.pt-device>div{display:flex;align-items:center;gap:18px}
.pt-device a{color:var(--ps-focus)}
.pt-email span{font-size:.88em;margin-inline-start:10px;color:var(--ps-focus)}
.pt-email-form{display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap}
.pt-email-form small{flex-basis:100%}
.pt-me-sub{font-size:.94em;color:var(--ps-muted);line-height:1.55;margin-top:5px;overflow-wrap:anywhere}
.pt-account .pt-me .pt-gh-login,.pt-save-profile{border:0;border-radius:999px;background:linear-gradient(170deg,#293443,#151923);color:white;cursor:pointer;display:inline-flex;align-items:center;gap:9px;font-size:.95em;font-weight:550;line-height:1.4;padding:10px 23px;margin-top:16px;box-shadow:inset 0 1px 1px #ffffff36,0 4px 12px #15233919;transition:transform .17s,box-shadow .17s}
.pt-account .pt-me .pt-gh-login:hover:not(:disabled),.pt-save-profile:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 6px 17px #273d6233}
body[data-ds-dark-theme] .pt-account .pt-me .pt-gh-login,body[data-ds-dark-theme] .pt-save-profile{background:#edf3ff;color:#14203a}
.pt-save-profile{margin:0;padding:7px 16px}
.pt-me button:disabled{cursor:default}
.pt-me .pt-name,.pt-portrait,.pt-quiet,.pt-time-axis button{font:inherit;background:none;border:0;color:inherit;cursor:pointer;padding:0}
.pt-me .pt-name{position:relative;max-width:100%;font-weight:inherit;overflow-wrap:anywhere}
.pt-name svg{position:absolute;left:calc(100% + 9px);top:50%;transform:translateY(-50%);color:var(--ps-muted)}
.pt-name:hover svg,.pt-quiet:hover{color:var(--ps-focus)}
.pt-portrait{position:relative;margin:2px 0 12px;border-radius:50%}
.pt-portrait span{position:absolute;right:-1px;bottom:0;display:grid;place-items:center;width:26px;height:26px;border-radius:50%;background:var(--dsw-alias-bg-base);box-shadow:0 1px 7px #18274722}
.pt-face{display:block;width:98px;height:98px;border-radius:50%;object-fit:cover}
.pt-home-account{transition:color var(--pr-motion-control) ease-out,background-color var(--pr-motion-control) var(--pr-ease-out);display:inline-flex;align-items:center;gap:8px;background:none;border:0;color:inherit;cursor:pointer;font:inherit;font-size:.92em;font-weight:600;padding:4px 9px 4px 4px;border-radius:999px}
.pt-home-account:is(:hover,:focus-visible){background:color-mix(in srgb,currentColor 9%,transparent)}
.pt-home-account .pt-face{height:29px;width:29px;background:color-mix(in srgb,currentColor 12%,transparent)}
.pt-home-account span{max-width:12ch;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media(max-width:660px){.pt-home-account span{max-width:5ch}.pt-home-account{gap:4px;padding-inline:2px}}
.pr-settings-nav #pr-settings-tab-account .pt-face{height:32px;width:32px;flex:none;box-shadow:none}
#pr-settings-tab-account:has(.pt-face) .pr-btn-label{display:grid;min-width:0}
#pr-settings-tab-account strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
#pr-settings-tab-account small,.pt-me small,.pt-quiet{color:var(--ps-muted);font-weight:400;font-size:.85em}
.pt-me-tools,.pt-edit-actions{display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap}
.pt-edit-actions{margin:12px 0}
.pt-me-tools{position:absolute;top:0;right:0;gap:7px}
.pt-name-input{max-width:250px;text-align:center}
.pt-account .prfx-stats-card{background:transparent;border:0;box-shadow:none;border-radius:0;gap:10px;padding:15px 0 16px;border-top:1px solid var(--ps-line)}
.pt-account .prfx-stats-labelrow,.pt-account .prfx-stats-act-title{font-size:1.02em;color:var(--ps-ink);font-weight:570}
.pt-account .prfx-stats-seg{background:var(--ps-fill);padding:4px}
.pt-account .prfx-stats-seg-btn{padding:4px 12px;min-height:28px;font-size:.86em}
.pt-account .prfx-stats-seg-pill{background:color-mix(in srgb,var(--dsw-alias-bg-base) 85%,transparent)}
.pt-account .prfx-stats-num{font-size:2.35em;font-weight:630}
.pt-account .prfx-stats-hero{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px 6px}
.pt-account .prfx-stats-period-data{grid-column:1;flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px 24px}
.pt-legend{display:flex;align-items:center;gap:14px;font-size:.91em;color:var(--ps-muted)}
.pt-stats-more{font-size:.91em;color:var(--ps-muted)}
.pt-stats-more summary{width:fit-content;cursor:pointer}
.pt-stats-more summary:hover{color:var(--ps-ink)}
.pt-stats-extra{display:grid;gap:8px;line-height:1.6;padding-top:10px}
.pt-stats-extra .prfx-stats-pop-row{max-width:23em}
.pt-account .pt-me .pt-gh-login{font-family:inherit}

.pt-account .prfx-hourly{grid-column:1/-1;min-width:0}
.pt-time-axis{display:flex;align-items:center;gap:4px;background:var(--ps-fill);border-radius:999px;padding:3px}
.pt-time-axis button{padding:6px 12px;font-size:.85em;line-height:1.2;border-radius:999px;color:var(--ps-muted)}
.pt-time-axis button[aria-pressed=true]{background:var(--ps-ink);color:var(--dsw-alias-bg-base);font-weight:540}
.pt-account .prfx-hourly-svg{height:clamp(118px,20cqi,154px)}
.pt-account .prfx-hourly-xlabel{font-size:12px}
.pt-account .prfx-stats-divider{background:var(--ps-line)}
.pt-account .prfx-stats-activity{display:grid;grid-template-columns:auto 1fr;align-items:baseline;gap:12px}

.pt-account .prfx-heatmap-stage{grid-column:1/-1;min-width:0}
.pt-account .prfx-heatmap-inner{display:flex;width:100%;min-width:425px}
.pt-account .prfx-heatmap-grid{grid-template-columns:repeat(var(--pt-weeks),1fr);grid-template-rows:repeat(7,auto);gap:clamp(2px,.4cqi,4px)}
.pt-account .prfx-hm-cell{width:100%;height:auto;aspect-ratio:1;border-radius:30%}
.pt-account .prfx-heatmap-month{max-width:100%;font-size:1.06em}
@container account (max-width:500px){
.pt-me-tools{position:static;align-self:flex-end}
.pt-account .prfx-stats-hero,.pt-account .prfx-stats-activity{grid-template-columns:100%}

.pt-time-axis{justify-self:start}
.pt-account .prfx-hourly-xlabel{font-size:15px}
.pt-account .prfx-stats-seg-btn{padding-inline:6px}
}
`);
