const t=(zh,en)=>PR.lang==='en'?en:zh;
const groups=[
  ['general','通用','General'],
  ['reading','阅读与批注','Reading & notes'],
  ['zoom','页面缩放','Zoom']
];
const keys=[
  ['dictionary','Ctrl+D','general','智能词典','Dictionary','查询选中词语的专业译法和用法','Look up the selected term and its academic usage'],
  ['find','Ctrl+F','general','查找','Find','搜索论文正文、PDF 或文献库','Search the manuscript, PDF or library'],
  ['save','Ctrl+S','general','保存更改','Save changes','保存写作大纲、PDF 批注、文献笔记或精读校对稿','Save the outline, PDF annotations, paper notes or corrected text'],
  ['bilingual','Alt+T','reading','划词中英对照','Auto-translate selection','开启或关闭选区下方的自动翻译','Toggle translation below selected text'],
  ['map','Alt+M','reading','阅读导图','Reading map','显示或收起当前论文的章节导图','Show or hide the paper’s section map'],
  ['annotations','Alt+N','reading','文中批注','Annotations','显示或收起 PDF 批注列表','Show or hide PDF annotations'],
  ['bookmark','Alt+B','reading','切换书签','Toggle bookmark','添加或移除当前页的书签','Bookmark the current page or remove its bookmark'],
  ['comfort','Ctrl+0','zoom','恢复舒适阅读','Reset PDF zoom','恢复默认阅读宽度并居中显示','Center the PDF at the default reading width'],
  ['larger','Ctrl+=','zoom','放大页面','Zoom in','增大 PDF 显示比例','Increase PDF magnification'],
  ['smaller','Ctrl+-','zoom','缩小页面','Zoom out','减小 PDF 显示比例','Decrease PDF magnification']
];
// An empty string explicitly unbinds the action. Only absent preferences use defaults.
const combo=(prefs,id)=>prefs[id+'Shortcut']??keys.find(k=>k[0]===id)[1];
PR.shortcutOf=function(e) {
  if(e.isComposing||!(e.ctrlKey||e.metaKey||e.altKey)||e.getModifierState?.('AltGraph'))return '';
  const plus=e.key==='+';
  const key=plus?'=':e.key?.toUpperCase()||'';
  if(!/^[A-Z0-9=-]$/.test(key))return '';
  return [e.ctrlKey||e.metaKey?'Ctrl':'',e.altKey?'Alt':'',!plus&&e.shiftKey?'Shift':'',key].filter(Boolean).join('+');
};
PR.matchesShortcut=(e,id)=>{
  const value=PR.shortcutOf(e);
  return !!value&&!e.target?.dataset?.hotkey&&value===combo(PR.loadPrefs(),id);
};

PR.ShortcutSettings=function ShortcutSettings({fctx,prefs}) {
  const [editing,setEditing]=React.useState(''),[error,setError]=React.useState(null);
  const [filter,setFilter]=React.useState('all'),[query,setQuery]=React.useState('');
  const [confirm,setConfirm]=React.useState(false);
  const search=React.useRef(null);
  const changed=keys.some(([id,def])=>combo(prefs,id)!==def);
  const unbound=t('未分配','Unassigned');
  const prompt=t('请按组合键','Press shortcut');
  function assign(id,value) {
    const duplicate=value&&keys.find(k=>k[0]!==id&&combo(prefs,k[0])===value);
    if(duplicate){
      setError({id,text:t('该组合键已用于「'+duplicate[3]+'」','Already used by '+duplicate[4])});
      return false;
    }
    if(value===null||/^(Ctrl\+[ACPRTVWXZY]|Alt\+F)$/.test(value)){
      setError({id,text:t('请使用 Ctrl 或 Alt 搭配字母、数字、减号或等号，避开系统常用组合。','Use Ctrl or Alt with a letter, digit, minus or equals. Avoid system shortcuts.')});
      return false;
    }
    PR.fx.setPref(fctx,id+'Shortcut',value);
    setError(null);setConfirm(false);
    return true;
  }
  function resetAll(){
    PR.getActions().setPref(Object.fromEntries(keys.map(([id,def])=>[id+'Shortcut',def])));
    setConfirm(false);setError(null);setFilter('all');setQuery('');
  }
  function record(e,id){
    if(e.key==='Tab')return;
    e.preventDefault();e.stopPropagation();
    if(e.key==='Escape'){e.currentTarget.blur();return;}
    if(['Control','Shift','Alt','Meta'].includes(e.key)||e.repeat||e.isComposing)return;
    const value=PR.shortcutOf(e);
    if(id==='search'){
      if(value){setQuery(value);e.currentTarget.blur();}
    }else if(assign(id,value||null))e.currentTarget.blur();
  }
  const norm=s=>s.toLowerCase().replace(/\s/g,'').replace(/\+\+$/,'+=').replace(/\+/g,'');
  const term=norm(query);
  const visible=keys.filter(([id,def,group,zh,en,desc,info])=>{
    const value=combo(prefs,id);
    if(filter==='changed' && value===def)return false;
    if(filter!=='all' && filter!=='changed' && group!==filter)return false;
    return !term||[zh,en,desc,info,value||unbound].some(s=>norm(s).includes(term));
  });
  function tool(icon,label,action,cls=''){
    return h('button',{type:'button',className:'pk-tool '+cls,'aria-label':label,title:label,onClick:action},h(PR.Icon,{name:icon,size:16}));
  }
  function row([id,def,group,zh,en,desc,info]){
    const title=t(zh,en),value=combo(prefs,id),active=editing===id;
    const editLabel=t('更改快捷键 · ','Change shortcut · ')+title;
    return h('div',{key:id,className:'pk-row'},
      h('div',{className:'pk-copy'},h('strong',null,title),h('p',null,t(desc,info))),
      h('div',{className:'pk-binding'},
        h('button',{type:'button',id:'pe-'+id,className:'pk-edit','data-hotkey':id,'data-active':active,
          'aria-label':editLabel+' · '+(value||unbound),title:editLabel,
          onClick:e=>{e.currentTarget.focus();setEditing(id);setError(null);setConfirm(false);},
          onBlur:()=>{setEditing('');setError(null);},
          onKeyDown:e=>{if(active)record(e,id);}},
          active||value?h('kbd',null,active?prompt:value):h('span',null,unbound),
          h(PR.Icon,{name:'annotate',size:17})),
        error?.id===id&&h('div',{role:'alert'},error.text)),
      h('div',{className:'pk-actions'},
        value!==def&&tool('reload',t('恢复默认值','Reset')+' · '+def,()=>assign(id,def),'pk-restore'),
        value&&tool('trash',t('移除快捷键 · ','Remove shortcut · ')+title,()=>assign(id,''),'pk-clear')));
  }
  return h('div',{className:'pk-settings'},
    h('header',{className:'pk-head'},
      h('div',null,h('h1',null,t('键盘快捷键','Keyboard shortcuts'),h(PR.GuideLink,{to:'appearance.shortcuts'})),h('p',null,t('查看并更改键盘快捷键','View and change keyboard shortcuts'))),
      confirm?h('div',{className:'pk-confirm'},h('button',{type:'button',onClick:()=>setConfirm(false)},t('取消','Cancel')),
        h('button',{type:'button',onClick:resetAll},t('确认重置全部','Confirm reset'))):
      h('button',{type:'button',className:'pk-reset',disabled:!changed,onClick:()=>setConfirm(true)},t('全部重置为默认值','Reset all to defaults'))),
    h('div',{className:'pk-search'},h(PR.Icon,{name:'search',size:17}),
      h('input',{ref:search,placeholder:t('搜索快捷键','Search shortcuts'),'aria-label':t('搜索快捷键','Search shortcuts'),
        'data-hotkey':'search',value:editing==='search'?prompt:query,readOnly:editing==='search',
        onChange:e=>setQuery(e.target.value),onBlur:()=>setEditing(''),
        onKeyDown:e=>{if(editing==='search')record(e,'search');}}),
      query&&tool('close',t('清空搜索','Clear search'),()=>{setQuery('');search.current.focus();}),
      tool('keyboard',t('按组合键查找','Find by keystroke'),()=>{setEditing('search');search.current.focus();},'pk-by-key')),
    h('div',{className:'pk-filters',role:'group','aria-label':t('筛选快捷键','Filter shortcuts')},
      [['all','全部','All'],...groups,['changed','已修改','Modified']].map(([id,zh,en])=>
        h('button',{type:'button',key:id,'aria-pressed':filter===id,onClick:()=>{setFilter(id);setError(null);setConfirm(false);}},t(zh,en)))),
    groups.map(([group,zh,en])=>{
      const list=visible.filter(k=>k[2]===group);
      return list.length>0&&h('section',{className:'pk-group',key:group},h('h2',null,t(zh,en)),list.map(row));
    }),
    !visible.length&&h('p',{role:'status',className:'pk-empty'},filter==='changed'&&!changed?t('所有快捷键均为默认值','All shortcuts use their defaults'):t('没有找到匹配的快捷键','No matching shortcuts')));
};
PR.readPlugin=op=>PR.api.call('library',{action:'readingPlugin',op},{timeout:0});
PR.PluginSettings=function PluginSettings() {
  const [status,setStatus]=React.useState(null),[error,setError]=React.useState(''),[confirm,setConfirm]=React.useState('');
  const [busy,setBusy]=React.useState(false);
  React.useEffect(()=>{
    let live=true,timer;
    function refresh(){
      PR.readPlugin('status').then(s=>{
        if(!live)return;
        setStatus(s);
        if(busy||s.phase)timer=setTimeout(refresh,800);
      },e=>{if(live)setError(e.message);});
    }
    refresh();return ()=>{live=false;clearTimeout(timer);};
  },[busy]);
  async function apply() {
    setBusy(true);setConfirm('');setError('');
    try{
      const result=await PR.readPlugin(confirm);
      setStatus(result);
      if(result.ready)window.dispatchEvent(new CustomEvent('pt-reader-installed'));
    }
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  const working=busy||status?.phase;
  const installed=status?.ready;
  const progress={python:t('正在下载运行环境…','Downloading runtime…'),parser:t('正在下载解析器…','Downloading parser…'),check:t('正在配置与校验…','Verifying installation…')};
  return h('div',{className:'pe-settings'},
    h('h2',{className:'pr-settings-group-title'},t('论文阅读','Reading')),
    h('div',{className:'pe-line'},
      h('div',{className:'pr-model-label'},
      h('strong',null,t('PDF 双语精读','Bilingual PDF'),h('small',null,' · ',t('轻量版','Lite')),h(PR.GuideLink,{to:'study.install'})),
      h('span',null,t('按页提取 Markdown，校对后逐段对照翻译','Extract Markdown by page, proofread and translate paragraph by paragraph'))),
      h('span',{className:'pr-model-status',role:'status'},working?progress[status?.phase]||t('正在配置…','Configuring…'):installed?t('已安装','Installed'):status&&!status.supported?t('仅支持 Windows x64','Windows x64 only'):''),
      !working&&!confirm&&h(PR.Button,{disabled:!status?.supported,size:'sm',variant:installed?'ghost':'default',onClick:()=>setConfirm(installed?'remove':'install')},installed?t('卸载','Uninstall'):t('下载并安装','Install'))),
    h('p',null,t('约 11 MB · 本地解析 · 无需独立显卡','~11 MB · Local extraction · No dedicated GPU')),
    h('p',null,t('支持文字版 PDF。请核对公式和双栏顺序，暂不支持扫描件。','For text PDFs. Check formulas and column order. Scans are not supported.')),
    confirm&&h('div',null,h('p',null,confirm==='install'?t('从 Python 官网和 PyPI 下载独立组件，自动校验并安装。仅在点击翻译时向配置的模型发送所选文字及题名。','Download and verify an isolated Python runtime and pypdf. Translation sends text and title to your model.'):t('移除解析组件，保留校对稿、译文与批注。','Remove the parser and keep corrections, translations and notes.')),
      h(PR.Button,{variant:'ghost',onClick:()=>setConfirm('')},t('取消','Cancel')),
      h(PR.Button,{variant:'primary',onClick:apply},confirm==='install'?t('确认安装','Confirm install'):t('确认卸载','Confirm removal'))),
    error&&h('p',{role:'alert'},error));
};
PR.cssParts.push(`
.pe-line{display:flex;align-items:center;gap:12px;padding:14px 0;flex-wrap:wrap;border-bottom:1px solid var(--ps-line);margin-bottom:14px}
.pe-line .pr-model-label{flex:1 1 min(15em,100%)}
.pe-line .pr-model-status:empty{display:none}
.pe-line small,.pe-settings p{font-weight:400;font-size:.89em;color:var(--ps-muted);line-height:1.6;margin:4px 0}
.pe-settings>div:not(.pe-line){margin-top:20px}
.pk-settings{
  --pk-ink:var(--ps-ink);--pk-secondary:var(--ps-muted);
  --pk-faint:color-mix(in srgb,var(--pk-ink) 49%,transparent);
  --pk-line:var(--ps-line);
  --pk-fill:var(--ps-fill);
  --pk-focus:var(--dsw-alias-brand-primary);
  color:var(--pk-ink);padding-bottom:8px;container-type:inline-size
}
.pk-settings :is(button,input){appearance:none;border:none;background:none;padding:0;color:inherit;font:inherit;line-height:1.4;min-width:0}
.pk-settings button{cursor:pointer;border-radius:9px}
.pk-settings button:focus-visible{outline:2px solid var(--pk-focus);outline-offset:2px}
.pk-settings :is(h1,h2,p){margin:0}
.pk-head,.pk-confirm,.pk-filters,.pk-search,.pk-actions,.pk-settings .pk-edit,.pk-settings .pk-tool{display:flex;align-items:center}
.pk-head{align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;}
.pk-head button{font-size:.91em;padding:5px 10px;background:var(--pk-fill);font-weight:480}
.pk-head button:disabled{cursor:default;color:color-mix(in srgb,var(--pk-ink) 83%,transparent)}
.pk-confirm{gap:6px}
.pk-confirm button:last-child{color:var(--pk-focus)}
.pk-search{border-radius:999px;gap:8px;padding:2px 10px 2px 13px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--pk-ink) 14%,transparent);color:var(--pk-secondary)}
.pk-search:focus-within{box-shadow:inset 0 0 0 1.5px var(--pk-focus)}
.pk-search input{flex:1;color:var(--pk-ink);font-size:.94em;outline:0;line-height:2.05}
.pk-search input[readonly]{color:var(--pk-focus)}
.pr-settings-dialog .pk-settings .pk-search input::placeholder{color:var(--pk-faint)}
.pk-settings .pk-tool{color:var(--pk-faint);width:28px;height:28px;justify-content:center}
.pk-settings .pk-by-key svg{width:18px;height:18px}
.pk-filters{gap:8px;flex-wrap:wrap;margin-top:12px}
.pk-filters button{font-size:.94em;border:1px solid var(--pk-line);border-radius:999px;line-height:1.45;padding:3px 10px}
.pk-settings .pk-tool:hover,.pk-head button:not(:disabled):hover,.pk-filters button[aria-pressed=false]:hover{background:var(--pk-fill);color:var(--pk-ink)}
.pk-filters button[aria-pressed=true]{color:var(--dsw-alias-bg-base);background:var(--pk-ink);border-color:transparent}
.pk-group{margin-top:clamp(25px,4.7cqi,38px)}
.pk-row{display:grid;grid-template-columns:minmax(0,1fr) calc(50% - 65px) 57px;align-items:center;gap:8px;border-top:1px solid var(--pk-line);padding:14px 0;line-height:1.45}
.pk-copy{padding-right:9px;overflow-wrap:anywhere}
.pk-empty{color:var(--pk-secondary);font-size:.89em;line-height:1.5;margin-top:4px}
.pk-settings .pk-edit{gap:9px;color:var(--pk-secondary);font-size:.9em;max-width:100%;text-align:start;min-height:30px}
.pk-edit kbd{font:inherit;background:var(--pk-fill);padding:2px 8px;line-height:1.38;border-radius:7px;overflow-wrap:anywhere}
.pk-edit svg{flex:none;color:var(--pk-faint)}
.pk-settings .pk-edit:is(:hover,[data-active=true]) :is(kbd,svg,span){color:var(--pk-focus)}
.pk-edit[data-active=true] kbd{background:color-mix(in srgb,var(--pk-focus) 10%,transparent);box-shadow:inset 0 0 0 1px var(--pk-focus)}
.pk-actions{justify-content:flex-end}
.pk-settings .pk-clear:hover{color:var(--dsw-alias-state-error-primary,#d53a3a)}
.pk-binding [role=alert]{font-size:.85em;color:var(--dsw-alias-state-error-primary,#cc4141);margin-top:4px}
.pk-settings .pk-empty{text-align:center;margin:48px 0}
@container (max-width:475px){
  .pk-row{grid-template-columns:minmax(0,1fr) auto;gap:5px}
  .pk-copy{grid-column:1/-1}
  .pk-filters{gap:5px}
  .pk-filters button{font-size:.88em;padding:3px 8px}
}
.pe-settings [role=alert]{position:sticky;bottom:0;color:var(--dsw-alias-state-error-primary,#bd3535);background:var(--dsw-alias-bg-overlay);padding:7px}
`);
