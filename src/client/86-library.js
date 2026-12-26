const label = (zh,en) => PR.lang === 'en' ? en : zh;
const icon = name => h(PR.Icon,{name,size:17});
const btn = (title,onClick,disabled=false,primary=false,glyph) => h(PR.Button,{
  size:'sm',icon:glyph,variant:primary?'primary':'default',disabled,onClick},title);
const api = params => PR.api.call('library',params,{timeout:0});
const empty = { groups:[],sources:[],items:[],folders:[] };
let visible = false;
let initialReader = null;
let recent = [];
function setRecent(rows) {
  if (!Array.isArray(rows)) return;
  recent=rows;
  PR.fx.emit('reading-history',null);
}
PR.library = {
  Workspace:Library,
  isOpen:()=>visible,
  close() { visible=false;initialReader=null;PR.fx.emit('library-ui',null); },
  open() { initialReader=null;visible=true;PR.fx.emit('library-ui',null); },
  async resume(id) {
    const entry=await api({action:'resume',id});
    initialReader=entry;visible=true;PR.fx.emit('library-ui',null);
  },
  async forget(id) { setRecent(await api({action:'forget',id})); },
  useRecent() {
    PR.fx.useSignal('reading-history');
    React.useEffect(()=>{
      let active=true;
      api({action:'recent'}).then(rows=>{if(active)setRecent(rows);}).catch(PR.util.noop);
      return ()=>{active=false;};
    },[]);
    return recent;
  },
};

function useCatalog(project,verifyExamples=false) {
  const projectRoot = project?.demo ? null : project?.root;
  const [data,setData] = React.useState(empty);
  const [busy,setBusy] = React.useState(false);
  const [message,setMessage] = React.useState('');
  const [progress,setProgress] = React.useState('');
  const generation = React.useRef(0);
  async function run(action,params={}) {
    const ticket = ++generation.current;
    setBusy(true);setMessage('');setProgress('');
    let timer;
    if (['connect','refresh','previewLinkPDF','applyLinkPDF'].includes(action)) timer = setInterval(async () => {
      const v = await api({action:'progress'}).catch(()=>null);
      if (ticket === generation.current && v?.total) setProgress(v.done + ' / ' + v.total);
    },600);
    try {
      const result = await api({...params,projectRoot,action,verifyExamples});
      if (ticket !== generation.current) return;
      if (result?.items) {
        setData(result);
        if (action!=='list') window.dispatchEvent(new CustomEvent('paperthink-library',{detail:generation}));
      }
      return result;
    } catch(e) { if (ticket === generation.current) setMessage(e.message); }
    finally { clearInterval(timer);if (ticket === generation.current) setBusy(false); }
  }
  React.useEffect(()=>{setData(empty);},[projectRoot]);
  React.useEffect(()=>{
    run('list');
    function reload(e) { if (e.detail!==generation) run('list'); }
    window.addEventListener('paperthink-library',reload);
    return () => { generation.current++;window.removeEventListener('paperthink-library',reload); };
  },[projectRoot,verifyExamples]);
  return {data,run,busy,message,setMessage,projectRoot,
    status:busy ? h('div',{className:'lib-notice',role:'status'},h(PR.Spinner,{size:15}),
      label('正在加载','Loading'),' ',progress) : message ? h('div',{className:'lib-notice',role:'alert'},message) : null};
}

function tree(collections) {
  const seen = new Set(), rows=[];
  function add(c,depth) {
    if (seen.has(c.key)) return;
    seen.add(c.key);
    rows.push({...c,depth});
    for (const child of collections) if (child.parent === c.key) add(child,depth+1);
  }
  for (const c of collections) if (!c.parent) add(c,0);
  for (const c of collections) add(c,0);
  return rows;
}

function CompareReferences({model,source}) {
  const {run,busy} = model;
  const [result,setResult] = React.useState(null);
  const [checked,setChecked] = React.useState([]);
  const [done,setDone] = React.useState(false);
  async function compare() {
    setChecked([]);setDone(false);
    setResult(await run('compare',{source:source.id}));
  }
  async function link() {
    setResult(null);
    setDone(!!await run('linkMatches',{source:source.id,token:result.token,ids:checked}));
  }
  return h('div',null,
    h('div',{className:'lib-source-row'},h('div',null,
      h('strong',null,label('匹配 Zotero 题录','Match Zotero records')),
      h('p',null,label('仅在本机比对工程参考与已连接范围内的 PDF。','Compare project references with indexed PDFs locally.'))),
      btn(label('核对工程 PDF','Compare PDFs'),compare,busy)),
    done && h('p',{role:'status'},label('已更新工程参考，原文件仍在原处。','References updated. Original files kept.')),
    result && h('div',{className:'lib-scope'},
      h('strong',null,label('文件内容一致 ','Exact matches '),result.matches.length),
      h('p',null,label('勾选后用 Zotero 题录替换工程中的本地引用，合并重点和用途。保留原文件，不写入 Zotero。',
        'Replace selected references, preserving priority, purpose and files. No Zotero writes.')),
      h('div',{className:'lib-choices'},result.matches.map(m=>h('label',{key:m.id},
        h('input',{type:'checkbox',checked:checked.includes(m.id),onChange:e=>setChecked(e.target.checked ?
          [...checked,m.id] : checked.filter(id=>id!==m.id))}),m.name,' → ',m.title))),
      [[result.ambiguous,label('多个条目使用同一文件','Multiple records')],[result.unmatched,label('未匹配','No match')]]
        .map(([names,title])=>names.length ? h('details',{key:title},h('summary',null,title,' · ',names.length),
          h('ol',{className:'lib-choices'},names.map((n,i)=>h('li',{key:i},n)))) : null),
      h('div',{className:'lib-line'},btn(label('关闭','Close'),()=>setResult(null),busy),
        result.matches.length>0 && btn(label('替换所选引用','Replace selected'),link,busy||!checked.length,true))));
}

function PDFLinkControls({model,source}) {
  const {run,busy,projectRoot,data}=model;
  const [id,select]=React.useState('');
  const [plan,setPlan]=React.useState(null);
  const [done,setDone]=React.useState('');
  const [kind,setKind]=React.useState('');
  const [batch,setBatch]=React.useState(null);
  const [step,setStep]=React.useState(-1);
  const reviewing=step>=0&&!!batch;
  const full=!source.scope.keys.length;
  const local=data.items.filter(r=>r.included&&!r.missing&&(r.source==='project'||
    data.sources.some(s=>s.id===r.source&&s.kind==='directory')));
  const selected=local.find(r=>r.id===id);
  const title=label('新增 PDF 写回 Zotero','Link new PDFs to Zotero');
  const target={source:source.id,id,kind};
  function choose(next){
    select(next);setKind('');setPlan(null);setDone('');model.setMessage('');
  }
  function reset(list=null){
    setBatch(list);setStep(-1);choose('');
  }
  function advance(){
    if(!batch||step+1>=batch.length){reset();return;}
    setStep(step+1);choose(batch[step+1]);
  }
  React.useEffect(()=>{reset();},[projectRoot,source.id,source.linkPDF]);
  const describe=r=>r.title===r.files[0].name.replace(/\.pdf$/i,'')?r.files[0].name:r.title+' · '+r.files[0].name;
  async function preview(){
    setPlan(null);setDone('');
    setPlan(await run('previewLinkPDF',target));
  }
  async function apply(){
    setPlan(null);
    const result=await run('applyLinkPDF',{...target,token:plan.token});
    if(!result)return;
    advance();
    setDone(label('工程已关联 Zotero 条目 · ','Linked project reference · ')+result.title);
    window.dispatchEvent(new CustomEvent('paperthink-library'));
  }
  return h('div',{className:'lib-export'},
    h('div',{className:'lib-source-row'},
      h('div',null,h('strong',null,title),h('p',null,full?
        label('逐篇查重并确认。只链接原文件，移动原件会导致链接失效。','Check one project PDF at a time. Moving the original breaks its link.'):
        label('请先连接完整个人库，以便全库查重。','Connect the entire personal library to check duplicates.'))),
      h(PR.Toggle,{title,checked:!!source.linkPDF,disabled:busy||!full,
        onChange:enabled=>run('linkPDFSetting',{source:source.id,enabled})})),
    full&&source.linkPDF&&h('div',{className:'lib-scope'},
      done&&h('p',{role:'status'},done),
      !projectRoot?h('p',null,label('打开论文工程后可选择参考 PDF。','Open a writing project to select a PDF.')):
      !local.length?h('p',null,label('当前工程暂无本地参考 PDF。','No local project references.')):
      batch&&!reviewing?h('div',{className:'lib-batch'},
        h('div',{className:'lib-line'},
          h('strong',null,label('已选 ','Selected '),batch.length,' / ',local.length),
          btn(batch.length===local.length?label('清空','Clear'):label('全选','Select all'),
            ()=>setBatch(batch.length===local.length?[]:local.map(r=>r.id)),busy)),
        h('div',{className:'lib-batch-list'},local.map(r=>h('label',{key:r.id},
          h('input',{type:'checkbox',checked:batch.includes(r.id),disabled:busy,
            onChange:e=>setBatch(e.target.checked?[...batch,r.id]:batch.filter(v=>v!==r.id))}),describe(r)))),
        h('div',{className:'lib-line'},btn(label('取消','Cancel'),()=>reset(),busy),
          btn(label('逐篇核对','Review one by one'),advance,busy||!batch.length,true))):
      h('div',{className:'lib-line'},
        reviewing?h('strong',{className:'lib-batch-current'},step+1,' / ',batch.length,' · ',
          selected?describe(selected):label('文件已不可用，请跳过','File unavailable. Skip to continue.')):
        h('select',{className:'pr-select lib-link-select','aria-label':label('工程本地参考','Local project PDF'),value:selected?id:'',disabled:busy,
          onChange:e=>choose(e.target.value)},
          h('option',{value:''},label('选择一篇工程参考 PDF','Choose a local PDF')),
          local.map(r=>h('option',{key:r.id,value:r.id},describe(r)))),
        selected?.doi&&h('select',{className:'pr-select','aria-label':label('新题录类型','New record type'),disabled:busy,
          value:kind||(/^10\.48550\/arxiv\./i.test(selected.doi)?'preprint':'journalArticle'),
          onChange:e=>{setPlan(null);setKind(e.target.value);}},
          h('option',{value:'journalArticle'},label('期刊论文','Journal article')),
          h('option',{value:'conferencePaper'},label('会议论文','Conference paper')),
          h('option',{value:'preprint'},label('预印本','Preprint'))),
        btn(label('查重并预览','Check duplicates'),preview,busy||!selected),
        reviewing&&btn(label('跳过','Skip'),advance,busy),
        reviewing?btn(label('结束核对','End review'),()=>reset(),busy):
          local.length>1&&btn(label('批量选择','Select multiple'),()=>reset([]),busy)),
      selected&&model.message&&h('p',{role:'alert'},model.message),
      plan&&selected&&h('div',{className:'lib-link-plan'},
        h('p',null,label('已核对 ','Checked '),plan.total,label(' 篇 · ',' records · '),plan.name),
        h('strong',null,({
          reuse:label('复用已有文献，不写入 Zotero','Reuse existing record without writing'),
          attach:label('同 DOI 题录缺少 PDF，添加文件链接','Link to existing DOI record'),
          standalone:label('新建独立 PDF，题录待完善','Create a standalone PDF without metadata'),
          record:plan.record?.itemType==='preprint'?label('新建预印本和 PDF 链接','Create preprint and PDF link'):
            plan.record?.itemType==='conferencePaper'?label('新建会议论文和 PDF 链接','Create conference paper and PDF link'):
            label('新建期刊论文和 PDF 链接','Create journal article and PDF link')
        })[plan.mode]),
        plan.localTitle!==plan.title&&h('p',null,label('本地 · ','Local · '),plan.localTitle),
        plan.mode!=='standalone'&&h('p',null,plan.title,plan.doi?' · '+plan.doi:''),
        plan.record&&h('p',null,[plan.record.creators.map(c=>c.name).join(', '),plan.record.publicationTitle||plan.record.proceedingsTitle||plan.record.repository,plan.record.date].filter(Boolean).join(' · ')),
        plan.unavailable>0&&h('p',null,label('未能读取的附件数 · ','Unavailable attachments · '),plan.unavailable),
        plan.mode!=='reuse'&&h('p',null,label('将本机文件路径写入 Zotero。题录和链接可能随 Zotero 同步，不上传 PDF。','Zotero may sync metadata and the linked path. No PDF upload.')),
        h('p',null,label('工程将改用 Zotero 引用，保留重点、用途和原文件。','Switch the project reference and keep priority, purpose and original file.')),
        h('div',{className:'lib-line'},btn(label('取消','Cancel'),()=>setPlan(null),busy),
          btn(plan.mode==='reuse'?label('确认关联','Link reference'):label('确认并授权写入','Confirm and authorize'),apply,busy,true)))));
}

function ExportControls({model,source}) {
  const {run,busy,projectRoot} = model;
  const [plan,setPlan] = React.useState(null);
  const [done,setDone] = React.useState('');
  const target = {source:source.id};
  const title = label('同步工程分类至 Zotero','Send project collections to Zotero');
  async function preview() {
    setDone('');
    setPlan(await run('previewExport',target));
  }
  async function apply() {
    setPlan(null);
    const result = await run('applyExport',{...target,token:plan.token});
    if (result) {
      setDone(label('已添加分类关联，涉及 ','Updated ')+result.count+label(' 篇文献。',' items.'));
      await run('refresh',target);
    }
  }
  return h('div',{className:'lib-export'},
    h('div',{className:'lib-source-row'},
      h('div',null,h('strong',null,label('同步 PaperRead 分类操作','Sync PaperRead collection edits')),
        h('p',null,label('新建、移动、重命名 Zotero 分类或拖入同库文献时，直接更新个人库。需 Zotero 10 或更高版本授权，可能同步到云端。本地分类和来源别名不会上传。','Create, move or rename collections and add existing items directly in Zotero 10+ with authorization. Changes may sync to the cloud. Local folders and aliases stay private.'))),
      h(PR.Toggle,{title:label('同步分类操作','Sync collections'),checked:!!source.organize,disabled:busy,
        onChange:enabled=>run('organizeSetting',{...target,enabled})})),
    h('div',{className:'lib-source-row'},h('div',null,h('strong',null,title),
      h('p',null,label('仅为个人库已有文献添加分类，手动预览并确认后写入。','Manually preview and add memberships for existing personal items only.'))),
      h(PR.Toggle,{title,checked:source.write,disabled:busy,onChange:enabled=>{
        setPlan(null);setDone('');run('writeSetting',{...target,enabled});
      }})),
    source.write && h('div',{className:'lib-scope'},
      h('p',null,label('不上传本地 PDF，不移除条目或已有分类。Zotero 自身可能将变更同步到云端。','No PDF uploads or removals. Zotero may sync changes to the cloud.')),
      h('p',null,label('若在 Zotero 选择单次允许，每次写操作都会重新请求授权。','One-time permission requires approval for each write.')),
      done && h('p',{role:'status'},done),
      !projectRoot ? h('p',null,label('打开自己的工程后可预览。','Open your project to preview.')) :
      !plan ? btn(label('预览分类变更','Preview changes'),preview,busy) :
      h(React.Fragment,null,h('strong',null,plan.path.join(' / ')),
        plan.create.length>0 && h('p',null,label('新增分类 · ','New collections · '),plan.create.join('、')),
        h('p',null,label('工程条目 ','Items '),plan.total,label(' · 重点 ',' · Priority '),plan.focus,
          label(' · 跳过其他来源及失效条目 ',' · Other or unavailable sources skipped '),plan.excluded),
        h('p',null,label('需要更新的文献 ','Items to update '),plan.titles.length),
        h('ol',{className:'lib-choices'},plan.titles.map((t,i)=>h('li',{key:i},t))),
        h('div',{className:'lib-line'},btn(label('关闭','Close'),()=>setPlan(null),busy),
          plan.titles.length>0 && btn(label('确认并向 Zotero 申请写入','Confirm and authorize'),apply,busy,true)))));
}

function Sources({model,row}) {
  const {data,run,busy} = model;
  const [info,setInfo] = React.useState(null);
  const [groups,setGroups] = React.useState([]);
  const [keys,setKeys] = React.useState([]);
  const [children,setChildren] = React.useState(true);
  const [remove,setRemove] = React.useState('');
  async function choose(group) {
    const value = await run('discover',{group});
    if (!value) return;
    if (!group) setGroups(value.groups);
    const before = data.sources.find(s => s.scope?.group === group && s.scope.instance === value.instance);
    setKeys(before?.scope.keys.filter(k => value.collections.some(c=>c.key===k)) || []);
    setChildren(before?.scope.children ?? true);
    setInfo(value);
  }
  async function connect() {
    const name = groups.find(g => g.id === info.group)?.name;
    if (await run('connect',{group:info.group,keys,children,instance:info.instance,name})) setInfo(null);
  }
  const zotero = h(React.Fragment,null,
    h('div',{className:'lib-source-row'},h('div',null,!row && h('strong',null,'Zotero'),
      h('p',null,label('打开 Zotero，在「设置 → 高级」允许本机其他应用通信。','Enable local app access in Zotero → Settings → Advanced.'))),
      btn(label('选择文献库','Choose library'),()=>choose(0),busy,true,'book')),
    info && h('div',{className:'lib-scope'},
      h('select',{className:'pr-select',value:info.group,disabled:busy,onChange:e=>choose(+e.target.value)},
        h('option',{value:0},label('我的文库','My Library')),groups.map(g=>h('option',{key:g.id,value:g.id},g.name))),
      h('p',null,label('不选分类时读取整个库。重新选择会替换该库的索引范围，保留工程清单。','Select none for the entire library. Replaces the scope and keeps project references.')),
      h('div',{className:'lib-choices'},tree(info.collections).map(c=>h('label',{key:c.key,style:{paddingLeft:Math.min(c.depth,6)*14}},
        h('input',{type:'checkbox',checked:keys.includes(c.key),onChange:e=>setKeys(e.target.checked?[...keys,c.key]:keys.filter(k=>k!==c.key))}),c.name))),
      h('div',{className:'lib-line'},h('label',null,h('input',{type:'checkbox',checked:children,onChange:e=>setChildren(e.target.checked)}),
        label('包含子分类','Include subcollections')),btn(label('取消','Cancel'),()=>setInfo(null),busy),
        btn(keys.length ? label('同步所选分类','Sync selected') : label('同步整个库','Sync entire library'),connect,busy,true))));
  const local = h(React.Fragment,null,
    h('div',{className:'lib-source-row'},h('div',null,!row && h('strong',null,label('本地文件夹','Local folder')),
      h('p',null,label('包含子目录中的 PDF，文件保留在原处。','Include PDFs from subfolders, without copying files.'))),
      btn(label('添加目录','Add folder'),()=>run('directory'),busy,false,'folder')),
    data.folders.map(folder=>h('div',{key:folder,className:'lib-source-row'},folder,
      btn(label('关联工程目录','Link project folder'),()=>run('folder',{folder}),busy))));
  const connected = data.sources.map(s=>h(React.Fragment,{key:s.id},h('div',{className:'lib-source-row'},
      h('div',null,h('strong',null,s.name),h('p',null,s.dir || (s.scope.keys.length ?
        s.collections.filter(c=>s.scope.keys.includes(c.key)).map(c=>c.name).join(' · ') : label('全部分类','All collections'))),
        h('p',null,s.count,label(' 篇 · ',' papers · '),new Date(s.updated).toLocaleString())),
      h('div',{className:'lib-line'},remove===s.id ? h(React.Fragment,null,
        label('只清除索引，保留文件','Only remove index'),btn(label('取消','Cancel'),()=>setRemove('')),
        btn(label('确认断开','Disconnect'),()=>run('disconnect',{source:s.id}),busy)) :
        h(React.Fragment,null,btn(label('刷新','Refresh'),()=>run('refresh',{source:s.id}),busy,false,'reload'),
          btn(label('断开','Disconnect'),()=>setRemove(s.id),busy)))),
      model.projectRoot && s.kind==='zotero' ? h(CompareReferences,{model,source:s}) : null,
      s.scope?.instance && s.scope.group===0 ? h(PDFLinkControls,{model,source:s}) : null,
      s.scope?.instance && s.scope.group===0 ? h(ExportControls,{model,source:s}) : null));
  const title = label('已连接来源','Connected sources');
  return h('div',{className:'pr-model-group'},
    h('h2',{className:'pr-settings-group-title'},label('文献来源','Library sources')),
    row('zotero','Zotero',label('选择个人文库、群组和要同步的分类','Choose a library, group and collections'),zotero),
    row('folders',label('本地文件夹','Local folders'),
      label('添加 PDF 文件夹或关联工程目录','Add PDF folders or link a project directory'),local),
    row('sources',title,label('刷新文献索引，管理同步和连接','Refresh the index and manage connections'),
      connected.length ? connected : h('p',null,label('尚未连接文献来源。','No sources connected.')),
      String(connected.length)));
}

PR.LibrarySettings = function LibrarySettings({fctx,row,go}) {
  const model = useCatalog(fctx.state.project);
  return h('div',{className:'lib-sources'},model.status,h(PR.InsightSettings,{row,go}),h(Sources,{model,row}));
};

function Reader({id,title,url,token,positionKey,back,onNote,leaveRef}) {
  const [areaMode,setAreaMode]=React.useState(false);
  const [count,setCount] = React.useState(0), [page,setPage] = React.useState(1);
  const [display,update] = useLocalView(positionKey+'.view',{rotation:0,marks:[]});
  const [panel,setPanel]=React.useState('');
  const [study,setStudy]=React.useState(false);
  const [bilingual,setBilingual]=React.useState(false);
  const [studyPage,setStudyPage]=React.useState(1);
  const [mark,setMark]=React.useState(null);
  function openStudy(){
    if(leaveRef.current?.())return;
    setAreaMode(false);
    if(!study){setStudyPage(page);update({showNotes:false});if(panel==='find')setPanel('');setMark(null);}
    setStudy(!study);
  }
  function toggleNotes(){
    if(!display.showNotes)setStudy(false);
    update({showNotes:!display.showNotes});
  }
  const scale=display.readScale ?? (display.scale==='page'?'page':'auto');
  const rotation=[90,180,270].includes(display.rotation)?display.rotation:0;
  const marks=Array.isArray(display.marks)?display.marks.filter(n=>Number.isInteger(n)&&n>0):[];
  const fitPage=scale==='page';
  const zoom=typeof scale==='number'?scale/100:scale;
  const marked=marks.includes(page);
  function go(value) {
    const el=section.current.querySelector('.pr-pdf-scroll');
    const target=el.children[value-1];
    if(study&&target)setStudyPage(value);
    if (!target) return;
    el.scrollTop=target.offsetTop-12;
    pageInput.current.value=value;
    pageInput.current.blur();
  }
  function scaleBy(delta) {
    const scroll=section.current.querySelector('.pr-pdf-scroll');
    const percent=100*scroll.children[page-1]?.offsetWidth/Number(scroll.dataset.natural);
    if (percent) update({readScale:Math.min(800,Math.max(10,Math.round(percent)+delta))});
  }
  function toggleBookmark() {
    update({marks:marked?marks.filter(n=>n!==page):[...marks,page].sort((a,b)=>a-b)});
  }
  React.useEffect(()=>{
    if (!count) return;
    PR.library.activePaper=id;
    api({action:'remember',token}).then(setRecent).catch(PR.util.noop);
    return ()=>{PR.library.activePaper=null;PR.stats.flush();};
  },[count,token,id]);
  const section = React.useRef(null);
  const pageInput = React.useRef(null);
  const showPage = React.useCallback(number=>{
    setPage(number);
    const input = pageInput.current;
    if (input && input!==document.activeElement) input.value=number;
  },[]);
  React.useEffect(()=>{
    function shortcut(e) {
      if (!count || e.defaultPrevented || e.target.closest?.('input,textarea,select,[contenteditable=true]') ||
          document.querySelector('.pr-modal-mask')) return;
      if(PR.matchesShortcut(e,'comfort'))update({readScale:'auto'});
      else if(PR.matchesShortcut(e,'larger'))scaleBy(10);
      else if(PR.matchesShortcut(e,'smaller'))scaleBy(-10);
      else if(PR.matchesShortcut(e,'map'))setPanel(v=>v==='map'?'':'map');
      else if(PR.matchesShortcut(e,'annotations'))toggleNotes();
      else if(PR.matchesShortcut(e,'bookmark'))toggleBookmark();
      else if(PR.matchesShortcut(e,'bilingual')){setStudy(false);setBilingual(v=>!v);}
      else if(PR.matchesShortcut(e,'find')){setStudy(false);setPanel('find');requestAnimationFrame(()=>section.current?.querySelector('.pm-find input')?.focus());}
      else if (e.altKey||e.shiftKey||e.ctrlKey||e.metaKey)return;
      else if (e.key==='PageDown') go(Math.min(count,page+1));
      else if (e.key==='PageUp') go(Math.max(1,page-1));
      else return;
      e.preventDefault();
    }
    const scroll=section.current.querySelector('.pr-pdf-scroll');
    function wheel(e) {
      if(!count || !e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      scaleBy(e.deltaY<0?10:-10);
    }
    scroll?.addEventListener('wheel',wheel,{passive:false});
    window.addEventListener('keydown',shortcut);
    return ()=>{window.removeEventListener('keydown',shortcut);scroll?.removeEventListener('wheel',wheel);};
  },[page,count,scale,display,study,panel]);
  return h('section',{className:'lib-reader',ref:section},
    h('div',{className:'lib-line lib-controls'},
      btn(label('返回文献库','Back'),back),
      btn(label('阅读大纲','Outline'),()=>{setMark(null);setPanel(panel?'':'toc');},!count,!!panel,'bookOpen'),
      h('strong',{title},title),
      h('form',{onSubmit:e=>{e.preventDefault();go(Number(pageInput.current.value));}},
        btn('‹',()=>go(page-1),page<=1),
        h('input',{ref:pageInput,type:'number',className:'pr-input',name:'page',required:true,min:1,max:count||1,
          defaultValue:1,'aria-label':label('页码','Page')}),' / ',count,
        btn('›',()=>go(page+1),page>=count)),
      !study&&h('div',{className:'lib-line'},
        btn('−',()=>scaleBy(-10),!count||scale<=10),
        h('select',{className:'pr-select lib-zoom','aria-label':label('缩放','Zoom'),value:scale,
          onChange:e=>update({readScale:Number(e.target.value)||e.target.value})},
          h('option',{value:'auto'},label('舒适阅读','Comfort')),
          h('option',{value:'width'},label('适应宽度','Fit width')),
          h('option',{value:'page'},label('适应整页','Fit page')),
          [...new Set([25,50,75,90,100,110,125,150,175,200,250,300,400,typeof scale==='number'?scale:100])].sort((a,b)=>a-b).map(n=>
            h('option',{key:n,value:n},n+'%'))),
        btn('+',()=>scaleBy(10),!count||scale>=800),
        btn(label('旋转','Rotate')+(rotation?' '+rotation+'°':''),()=>update({rotation:(rotation+90)%360}),!count)),
      !study&&h(PR.Button,{size:'sm',variant:bilingual?'primary':'default','aria-pressed':bilingual,
        title:label('选中文字后自动调用翻译模型，在原文下方显示译文','Automatically translate selected text below the original'),
        disabled:!count,onClick:()=>setBilingual(v=>!v)},label('中英对照','Auto-translate')),
      btn(study?label('返回原文','Back to PDF'):label('双语精读','Study'),openStudy,!count,study),
      !study&&h(PR.Button,{size:'sm',disabled:!count,variant:areaMode?'primary':'default','aria-pressed':areaMode,
        title:label('拖选公式、图片或扫描页中的区域写感想','Drag around an equation, figure or scanned passage'),className:'pm-area-toggle',
        onClick:()=>{if(!leaveRef.current?.())setAreaMode(v=>!v);}},label('框选批注','Area note')),
      btn(label('批注','Annotations'),toggleNotes,!count,display.showNotes,'annotate'),
      onNote && h(PR.Button,{className:'lib-reader-note',size:'sm',disabled:!count,
        onClick:()=>onNote(page)},label('笔记','Note')),
      h('div',{className:'lib-line'},btn(marked?label('取消书签','Unmark'):label('加书签','Bookmark'),toggleBookmark,!count,marked),
        marks.length>0 && h('select',{className:'pr-select lib-marks',value:'','aria-label':label('书签','Bookmarks'),
          onChange:e=>go(Number(e.target.value))},
          h('option',{value:'',disabled:true},label('书签','Bookmarks')+' · '+marks.length),
          marks.map(n=>h('option',{value:n,key:n,disabled:n>count},label('第 '+n+' 页','Page '+n)))))),
    h(PR.PdfReading,{url,bilingual,areaMode,setAreaMode,leaveRef,zoom,rotation,fitPage,panel,setPanel,mark,setMark,page,study,studyPage,setStudyPage,closeStudy:()=>setStudy(false),onPageCount:setCount,onPage:showPage,positionKey,token,title,go,
      showNotes:!!display.showNotes,openNotes:()=>update({showNotes:true}),closeNotes:()=>update({showNotes:false})}));
}

const stages = () => [
  ['',label('未标记','Unmarked')],['later',label('待读','To read')],
  ['reading',label('在读','Reading')],['done',label('已读','Finished')],
];
const splitLabels = value=>value.split(/[;\n；]+/).map(v=>v.trim()).filter(Boolean);
function PersonalEditor({paper,ids,model,close,apply,notePage}) {
  const noteRef=React.useRef(null), formRef=React.useRef(null);
  const [discard,setDiscard]=React.useState(false);
  function requestClose() {
    if (model.busy) return;
    if (discard) return setDiscard(false);
    if (restore) return setRestore(false);
    if (Array.from(formRef.current.elements).some(el=>el.value!==el.defaultValue)) return setDiscard(true);
    close();
  }
  function addPage() {
    const el=noteRef.current;
    const at=el.selectionEnd;
    const prefix=at && el.value[at-1]!=='\n'?'\n':'';
    el.setRangeText(prefix+label('第 '+notePage+' 页 · ','Page '+notePage+' · '),at,at,'end');
    el.focus();
    el.scrollTop=el.scrollHeight;
  }
  const [restore,setRestore] = React.useState(false);
  const fields=[
    ['title',label('标题','Title'),1000],['authors',label('作者','Authors'),null],
    ['journal',label('期刊 / 会议','Journal / conference'),500],['year',label('年份','Year'),4],
    ['volume',label('卷','Volume'),80],['issue',label('期','Issue'),80],['pages',label('页码','Pages'),120],
    ['doi','DOI',500],['tags',label('标签','Tags'),null],['abstract',label('摘要','Abstract'),16000],
    ['note',label('个人笔记','Private note'),12000],
  ];
  function submit(e) {
    e.preventDefault();
    if (model.busy || discard) return;
    const values=new FormData(e.currentTarget);
    if (notePage) return apply('metadata',ids,{revision:paper.revision,note:values.get('note')});
    if (!paper) return apply('tags',ids,{value:splitLabels(values.get('tags'))});
    if (restore) return apply('restore',ids,{revision:paper.revision});
    const changes={};
    for (const [key] of fields) {
      if (key==='note') continue;
      const initial=paper[key]??'';
      if (Array.isArray(initial) && initial.join('; ')===values.get(key)) continue;
      const value=key==='authors'||key==='tags'?splitLabels(values.get(key)):values.get(key);
      if (JSON.stringify(value)!==JSON.stringify(initial)) changes[key]=value;
    }
    apply('metadata',ids,{fields:changes,note:values.get('note'),revision:paper.revision});
  }
  return h(PR.Modal,{open:true,closeOnMask:false,className:'lib-metadata',width:paper?710:440,
    title:notePage?label('个人笔记','Private note'):paper?label('编辑文献信息','Edit paper'):label('批量添加标签','Add tags')+' · '+ids.length,
    onClose:requestClose,footer:discard?h('div',{className:'lib-line'},
      btn(label('放弃更改','Discard'),close),
      btn(label('继续编辑','Keep editing'),()=>setDiscard(false),false,true)):
      h('div',{className:'lib-line'},
      notePage && btn(label('插入当前页码','Insert page number'),addPage,model.busy),
      !notePage && paper?.corrected && !restore && btn(label('恢复来源题录','Restore source fields'),()=>setRestore(true),model.busy),
      btn(label('取消','Cancel'),requestClose,model.busy),
      h(PR.Button,{type:'submit',form:'lib-personal-form',variant:'primary',disabled:model.busy},
        restore?label('确认恢复','Restore'):label('保存','Save')))},
    discard && h('p',{role:'alert'},label('更改尚未保存，确定放弃吗？','Discard unsaved changes?')),
    h('form',{id:'lib-personal-form',ref:formRef,hidden:discard,onSubmit:submit,onKeyDown:e=>{
      if (PR.matchesShortcut(e,'save')) {
        e.preventDefault();e.stopPropagation();
        if (!restore && !e.repeat) e.currentTarget.requestSubmit();
      }
    }},
      h('p',null,notePage?paper.title:restore?label('恢复来源题录和标签，保留已保存的笔记、收藏及阅读状态。未保存的更改会丢失。','Restore source metadata and tags. Keep saved notes, favorites and status. Unsaved changes will be lost.'):
        label('仅保存到本机。作者和标签用分号分隔。','Saved locally. Separate authors and tags with semicolons.')),
      h('div',{className:'lib-form-grid',hidden:restore},
        fields.filter(([key])=>notePage?key==='note':paper||key==='tags').map(([key,title,maxLength])=>{
          const value=paper?.[key]??'';
          const multi=['abstract','note','title'].includes(key);
          return h('label',{key,'data-field':key},notePage?label('仅保存在本机','Saved locally'):title,
            h(multi?'textarea':'input',{className:'pr-input',name:key,disabled:restore,
              defaultValue:Array.isArray(value)?value.join('; '):value,required:key==='title'||!paper,
              ref:key==='note'?noteRef:undefined,
              autoFocus:notePage?true:paper?key==='title':key==='tags',
              onFocus:notePage?e=>{const el=e.target;if(!el.selectionStart&&!el.selectionEnd)el.selectionStart=el.selectionEnd=el.value.length;}:undefined,
              rows:notePage?10:key==='title'?2:4,maxLength:maxLength||undefined}));
        })),
      model.status));
}

function StatusSelect({value,onChange,disabled=false,filter=false}) {
  return h('select',{className:'pr-select lib-status-select',value,disabled,
    'aria-label':label('阅读状态','Reading status'),onChange:e=>onChange(e.target.value)},
    filter && h('option',{value:'any'},label('全部状态','All statuses')),
    stages().map(([id,name])=>h('option',{key:id,value:id},name)));
}

function PaperDetails({paper,open,model,change,editPaper,apply}) {
  if (!paper) return null;
  const {busy,projectRoot} = model;
  const fields = [
    [label('个人笔记','Private note'),paper.note],
    [label('作者','Authors'),paper.authors.join(', ')],
    [label('出版来源','Publication'),paper.venue],
    [label('出版','Published'),[paper.date || paper.year, paper.volume && 'Vol. '+paper.volume,paper.issue && 'No. '+paper.issue,paper.pages].filter(Boolean).join(' · ')],
    ['DOI',paper.doi],['ISSN',paper.issn],['ISBN',paper.isbn],
    [label('标签','Tags'),paper.tags.join(' · ')],
    [label('摘要','Abstract'),paper.abstract],
  ];
  return h('aside',{className:'lib-details'},
    h('div',{className:'lib-kicker lib-line'},paper.corrected?label('本地题录','Local edits'):label('文献信息','Details'),
      !paper.missing && btn(label('编辑','Edit'),()=>editPaper(paper),busy,false,'annotate')),
    h('h2',null,paper.title),
    !paper.missing && h('div',{className:'lib-line lib-personal'},
      h('button',{className:'lib-star',type:'button','aria-pressed':paper.favorite,disabled:busy,
        onClick:()=>apply('favorite',[paper.id],{value:!paper.favorite})},
        paper.favorite?label('★ 已收藏','★ Saved'):label('☆ 收藏','☆ Favorite')),
      h(StatusSelect,{value:paper.reading,disabled:busy,onChange:value=>apply('reading',[paper.id],{value})})),

    projectRoot && h('div',{className:'lib-line'},
      btn(paper.included ? label('移出工程','Remove') : label('加入工程','Add to project'),
        ()=>change(paper.included?'remove':'add',[paper.id]),busy||(!paper.included&&paper.missing)),
      !paper.missing && btn(paper.focus?label('取消重点','Unpin'):label('设为重点','Prioritize'),
        ()=>change(paper.focus?'normal':'focus',[paper.id]),busy,!paper.focus)),
    paper.included && !paper.missing && h('input',{key:paper.id+paper.purpose,className:'pr-input',defaultValue:paper.purpose||'',
      placeholder:label('用途，如理论基础、实验设计','Purpose'),maxLength:100,
      onKeyDown:e=>{if(e.key==='Enter') e.currentTarget.blur();},
      onBlur:e=>{if(e.target.value !== (paper.purpose||'')) change('purpose',[paper.id],e.target.value);}}),
    h('div',{className:'lib-files'},paper.files.length ? paper.files.map(f=>h('button',{key:f.key,disabled:busy||!f.available,
      onClick:()=>open(paper,f)},icon('pdfPreview'),h('span',null,f.name),h('b',null,f.available?label('打开','Open'):label('本机未找到','Not found locally')))) :
      h('p',null,paper.missing?label('来源已断开，已保留题录','Source unavailable'):label('暂无 PDF 附件','No PDF attachment'))),
    fields.map(([title,value])=>value?h('div',{className:'lib-field',key:title},h('small',null,title),h('div',null,value)):null));
}

function useLocalView(key,defaults) {
  const [view,set] = React.useState(()=>{
    try { return {...defaults,...JSON.parse(localStorage.getItem(key))}; }
    catch { return defaults; }
  });
  React.useEffect(()=>{try {localStorage.setItem(key,JSON.stringify(view));} catch {}},[view,key]);
  return [view,patch=>set(prev=>({...prev,...patch}))];
}

const hasPDF=i=>i.files.some(f=>f.available);
function JournalPanel({model,rows,selected,reset}) {
  const {data,run,busy}=model;
  const profile=data.journalProfile;
  const [draft,setDraft]=React.useState(null);
  const values=draft||{journal:'',field:'',topics:''};
  const journals=React.useMemo(()=>{
    const counts=new Map();
    for (const {journalName:name} of data.items) if (name) counts.set(name,(counts.get(name)||0)+1);
    return [...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)||a.localeCompare(b));
  },[data]);
  async function save(next) {
    if (await run('journalProfile',{profile:next,revision:profile?.revision})) {
      setDraft(null);reset();
    }
  }
  function input(key,title,placeholder,maxLength) {
    return h('label',null,title,h('input',{className:'pr-input',name:key,maxLength,placeholder,value:values[key],
      disabled:busy,list:key==='journal'?'lib-journals':undefined,required:key==='journal',
      onChange:e=>setDraft({...values,[key]:e.target.value})}));
  }
  if (!profile || draft) return h('form',{className:'lib-target-form',onSubmit:e=>{e.preventDefault();if (!busy&&values.journal.trim()) save(values);}},
    input('journal',label('目标期刊','Target journal'),label('输入刊名或从文献库选择','Enter a journal or select from the library'),500),
    h('datalist',{id:'lib-journals'},journals.map(name=>h('option',{key:name,value:name}))),
    journals.length>0 && h('div',{className:'lib-journal-options'},journals.slice(0,3).map(name=>
      h('button',{key:name,type:'button',title:name,disabled:busy,'aria-pressed':values.journal===name,
        onClick:()=>setDraft({...values,journal:name})},name))),
    input('field',label('研究方向','Research field'),label('如 自适应控制','e.g. Adaptive control'),100),
    input('topics',label('子方向与关键词','Topics and keywords'),label('如 参数辨识、active excitation，用逗号分隔','e.g. parameter estimation, active excitation'),400),
    h('div',{className:'lib-line'},
      profile&&btn(label('清除条件','Clear criteria'),()=>save(null),busy),
      profile&&btn(label('取消','Cancel'),()=>setDraft(null),busy),
      h(PR.Button,{type:'submit',size:'sm',variant:'primary',disabled:busy||!values.journal.trim()},label('保存并筛选','Save and filter'))));
  const subset=selected.length?selected:rows;
  const ids=subset.map(i=>i.id);
  const count=rows.filter(hasPDF).length;
  return h('div',{className:'lib-target'},
    h('div',{className:'lib-line'},h('strong',null,profile.journal),
      h(PR.IconButton,{icon:'annotate',title:label('编辑目标期刊','Edit target journal'),onClick:()=>setDraft(profile)})),
    (profile.field||profile.topics)&&h('small',null,[profile.field,profile.topics].filter(Boolean).join(' · ')),
    h('div',{className:'lib-line'},h('small',null,count,label(' 篇有 PDF · ',' with PDF · '),rows.length-count,label(' 篇仅题录',' metadata only')),
      btn(selected.length?label('检索所选原文','Search selected'):label('检索范文原文','Search full text'),
        ()=>PR.openTerms('',false,{ids,revision:profile.revision,field:profile.field,journal:profile.journal}),
        busy||!subset.some(hasPDF),false,'search')));
}

function Library({project,close}) {
  const [scope,setScope] = React.useState('all'), [query,setQuery] = React.useState('');
  const examples=scope==='examples';
  const model = useCatalog(project,examples);
  const {data,run,projectRoot,busy,setMessage} = model;
  const [related,setRelated]=React.useState(false), [exampleSort,setExampleSort]=React.useState('related');
  const profile=data.journalProfile;
  const setup=examples&&!profile;
  React.useEffect(()=>setRelated(false),[profile?.revision]);
  const [journal,setJournal] = React.useState(''), [year,setYear] = React.useState(''), [onlyPDF,setPDF] = React.useState(false);
  const [chosen,setChosen] = React.useState([]), [current,setCurrent] = React.useState(''), [limit,setLimit] = React.useState(60);
  const [reader,setReader] = React.useState(initialReader);
  const leaveRef=React.useRef(null);
  const [editor,setEditor] = React.useState(null);
  const [drag,setDrag] = React.useState(null);
  const [over,setOver] = React.useState('');
  const settings = ()=>PR.settingsFeature.open('library');
  const groups = data.groups || [];
  const local = groups.find(g=>scope==='local/'+g.key);
  const localIds = new Set(local?.ids);
  React.useEffect(()=>{
    if (scope.includes('/') && !local && !data.sources.some(s=>
      s.collections?.some(c=>scope===s.id+'/'+c.key))) navigate('all');
    else if (/^[a-f0-9]{32}$/.test(scope) && !data.sources.some(s=>s.id===scope)) navigate('all');
  },[data]);
  React.useEffect(()=>{
    function escape(e) {
      if (PR.matchesShortcut(e,'find') && !reader && !document.querySelector('.pr-modal-mask')) {
        e.preventDefault();
        document.querySelector('.lib-search input')?.focus();
        return;
      }
      if (e.key!=='Escape' || e.defaultPrevented || PR.settingsFeature.isOpen() ||
          document.querySelector('.pr-modal[role=dialog]')) return;
      if (reader) { if(!leaveRef.current?.())setReader(null); }
      else close();
    }
    document.addEventListener('keydown',escape);
    return ()=>document.removeEventListener('keydown',escape);
  },[reader,close]);
  const [status,setStatus] = React.useState('any'), [tag,setTag] = React.useState('');
  const [editing,setEditing] = React.useState(null);
  const [view,setView] = useLocalView('paperthink.read.layout', {sort:'year',compact:false,nav:true,details:true});
  const sort=examples?exampleSort:view.sort;
  const layout=React.useRef(null);
  async function apply(op,ids,params) {
    if (!await run('personal',{op,ids,...params})) return;
    setEditing(null);
    setChosen([]);
    if (op==='metadata'||op==='restore'||op==='tags') PR.getActions().toast(label('已保存到本机','Saved locally'),'success');
  }
  function editPaper(paper) {
    setMessage('');
    setEditing({paper,ids:paper?[paper.id]:selected});
  }
  const upload = React.useRef(null), list = React.useRef(null);
  async function viewLocal() {
    const result = await run('pickPDF');
    if (result?.url) setReader(result);
  }
  const filter = scope.split('/');
  const source = data.sources.find(s=>s.id===filter[0]);
  const keywords = query.trim().toLowerCase().split(/\s+/);
  const scoped = data.items.filter(i=>examples ? !!i.exampleTerms : localIds.has(i.id) || (scope==='favorites' && i.favorite) || scope==='all' || (scope==='included' && i.included) || (scope==='focus' && i.focus) ||
    (i.source===filter[0] && (!filter[1] || i.collections.includes(filter[1]))));
  const matches = scoped.filter(i=>(!examples||!related||i.exampleTerms.length) && (status==='any'||i.reading===status) && (!tag||i.tags.includes(tag)) &&
    (!year||i.year===year) && (!journal||i.venue===journal) &&
    (!onlyPDF||i.files.some(f=>f.available)) && (!query || keywords.every(q=>
      [i.title,i.venue,i.year,i.doi,i.purpose,i.note,i.abstract,...i.authors,...i.tags].join(' ').toLowerCase().includes(q))))
    .sort((a,b)=>{
      if (sort==='related' && a.exampleTerms.length!==b.exampleTerms.length) return b.exampleTerms.length-a.exampleTerms.length;
      if (sort==='title') return a.title.localeCompare(b.title);
      if (sort==='author') return (a.authors[0]||'').localeCompare(b.authors[0]||'');
      if (sort==='venue') return a.venue.localeCompare(b.venue);
      if (sort==='oldest') return Number(a.year||9999)-Number(b.year||9999);
      return Number(b.year||0)-Number(a.year||0);
    });
  const readingPaper=reader?.itemId && data.items.find(i=>i.id===reader.itemId&&!i.missing);
  const paper = matches.find(i=>i.id===current) || matches[0];
  const chosenSet = new Set(chosen);
  const selectedItems = matches.filter(i=>chosenSet.has(i.id));
  const selected = selectedItems.map(i=>i.id);
  React.useEffect(()=>{
    setChosen([]);setLimit(60);setCurrent('');
    if (list.current) list.current.scrollTop=0;
  },[scope,journal,year,onlyPDF,query,sort,status,tag,related,profile?.revision]);
  function navigate(id) {
    setRelated(false);setScope(id);setTag('');setStatus('any');setJournal('');setYear('');setPDF(false);setQuery('');setMessage('');
  }
  async function open(paper,file) {
    if (!file) return setMessage(label('没有可打开的 PDF','No available PDF'));
    const result = await run('open',{id:paper.id,file:file.key});
    if (result) setReader(result);
  }
  async function change(mode,ids,purpose) {
    if (await run('change',{mode,ids,purpose})) setChosen([]);
  }
  async function importFiles(e) {
    const files = [...e.target.files];
    e.target.value='';
    for (const file of files) {
      if (file.size>45*1024*1024) return setMessage(label('超过 45 MB 的 PDF 请通过添加目录接入。','Use Add folder for PDFs over 45 MB.'));
      try {
        const content = await new Promise((resolve,reject)=>{
          const reader = new FileReader();
          reader.onerror=()=>reject(reader.error);
          reader.onload=()=>resolve(reader.result.split(',')[1]);
          reader.readAsDataURL(file);
        });
        if (!await run('import',{content,name:file.name})) return;
      } catch(error) {setMessage(error.message);return;}
    }
    if (files.length) navigate('project');
  }
  function startDrag(e,value) {
    e.dataTransfer.effectAllowed=value.ids?'copy':'move';
    e.dataTransfer.setData('application/x-paperthink',JSON.stringify(value));
    setDrag(value);
  }
  async function organize(params) {
    const result = await run('organize',params);
    if (!result) return;
    setEditor(null);
    setChosen([]);
    if (params.op==='create') navigate(params.source ?
      params.source+'/'+result.sources.find(s=>s.id===params.source).collections.at(-1).key :
      'local/'+result.groups.at(-1).key);
    if (params.op==='delete' && local?.key===params.group) navigate('all');
    if (params.op==='add') PR.getActions().toast(label('已加入分类','Added to collection'),'success');
  }
  function assign(target,ids) {
    const [id,key] = target.split('/');
    if (id==='local') return organize({op:'add',group:key,ids});
    const s=data.sources.find(x=>x.id===id);
    if (!s?.organize) return setMessage(label('在设置 → PaperRead → 已连接来源中开启个人库分类同步，或拖入本地分类。','Enable personal library sync in PaperRead settings or use a local folder.'));
    return organize({op:'add',source:id,collection:key,sync:true,ids});
  }
  function dropTarget(id) {
    const [dest,parent='']=id.split('/');
    const allowed = !busy && (drag?.collection ? drag.source===dest && drag.collection!==parent :
      drag?.group ? dest==='local' && drag.group!==parent : drag?.ids && !!parent);
    return {'data-over':over===id,
      onDragOver:e=>{if(allowed){e.preventDefault();e.dataTransfer.dropEffect=drag.ids?'copy':'move';setOver(id);}},
      onDragLeave:e=>{if(!e.currentTarget.contains(e.relatedTarget)) setOver('');},
      onDrop:e=>{
        if (!allowed) return;
        e.preventDefault();
        setOver('');setDrag(null);
        if (drag.collection) {
          const s=data.sources.find(v=>v.id===dest);
          const to=s.collections.find(c=>c.key===parent)?.name || s.name;
          edit('move',{source:dest,collection:drag.collection,sync:true,parent,to},drag.name);
        } else if (drag.group) organize({op:'move',group:drag.group,parent:id.split('/')[1]||''});
        else assign(id,drag.ids);
      }};
  }
  function edit(op,target={},name='') {
    setMessage('');
    setEditor({op,...target,name});
  }
  function nav(id,name,count,glyph='folder',depth=0,target) {
    return h('div',{key:id,className:'lib-nav-row',...dropTarget(id)},
      h('button',{type:'button',className:'lib-nav',title:name,'aria-pressed':scope===id,
        draggable:!!(target?.group||target?.movable)&&!busy,
        onDragStart:e=>startDrag(e,{...target,name}),
        onDragEnd:()=>{setOver('');setDrag(null);},
        onContextMenu:target?e=>{e.preventDefault();edit('rename',target,name);}:undefined,
        style:{paddingInlineStart:(10+Math.min(depth,5)*12)+'px'},onClick:()=>navigate(id)},icon(glyph),
        h('span',null,name),h('small',null,count)),
      target && h('button',{className:'lib-rename',title:label('重命名','Rename')+' · '+name,
        onClick:()=>edit('rename',target,name)},icon('annotate')));
  }
  const folders=tree(groups);
  const assignIds=selected.length?selected:paper?[paper.id]:[];
  const sourceIds=new Set((selected.length?selectedItems:paper?[paper]:[]).map(i=>i.source));
  const destinations=[
    ...folders.map(g=>['local/'+g.key,'　'.repeat(g.depth)+g.name]),
    ...data.sources.filter(s=>s.organize && sourceIds.size===1 && sourceIds.has(s.id))
      .flatMap(s=>tree(s.collections).map(c=>[s.id+'/'+c.key,'Zotero · '+c.name]))];
  function selector(title,field,value,set) {
    const values = [...new Set([value,...scoped.flatMap(i=>i[field])].filter(Boolean))].sort();
    return h('select',{className:'pr-select',value,onChange:e=>set(e.target.value),'aria-label':title},
      h('option',{value:''},title), (field==='year'?values.reverse():values).map(v=>h('option',{value:v,key:v},v)));
  }
  const hasProject = !!projectRoot;
  const groupTitle = {examples:label('期刊范文','Journal examples'),favorites:label('我的收藏','Favorites'),all:label('全部文献','All papers'),included:label('工程参考','References'),focus:label('重点参考','Priority'),project:label('工程文件','Project files')};
  function divider(right) {
    const key=right?'right':'left';
    const clamp=v=>Math.max(right?220:160,Math.min(right?530:420,v));
    const width=v=>v?clamp(v)+'px':undefined;
    return h(PR.PanelDivider,{title:PR.t('toolbar.dragHint'),invert:right,
      folded:!(right?view.details:view.nav), minimum:()=>right?220:160,
      onFold:folded=>setView({[right?'details':'nav']:!folded}),
      maximum:w=>Math.min(right?530:420,w*(w<=980 ? (right ? .30 : .23) : (right ? .34 : .26))),
      measure:()=>layout.current.querySelector(right?'.lib-details':'nav').offsetWidth,
      previewProperty:'--lib-'+key,
      onLive:v=>layout.current.style.setProperty('--lib-'+key,width(v)),
      onCommit:v=>setView({[key]:clamp(v)}),
      onReset:()=>setView({[key]:null})});
  }
  const name = groupTitle[scope] || local?.name || source?.collections?.find(c=>c.key===filter[1])?.name || source?.name;
  return h('section',{className:'pr-app-screen lib-dialog','aria-label':'PaperRead'},
    h('header',{className:'lib-toolbar'},
      h('div',{className:'lib-line'},btn(project?'← PaperWrite':label('← 首页','← Home'),()=>{if(!leaveRef.current?.())close();}),
        !reader && h(PR.IconButton,{className:'lib-left-toggle',icon:view.nav?'panelClose':'panelOpen',
          title:label('显示或隐藏分类','Toggle collections'),onClick:()=>setView({nav:!view.nav})})),
      h('strong',null,icon('bookOpen'),'PaperRead'),
      h('div',{className:'lib-line'},
        h(PR.IconButton,{icon:'quotes',className:'pe-shelf-open',title:label('个人表达库','Saved expressions'),onClick:()=>PR.openExpressions()}),
        h(PR.IconButton,{icon:'dictionary',title:label('智能词典','AI dictionary'),onClick:()=>PR.openTerms(query.slice(0,160))}),
        !reader && h(PR.IconButton,{icon:'compactRows',className:'lib-compact-toggle',active:view.compact,
          title:label('紧凑列表','Compact list'),onClick:()=>setView({compact:!view.compact})}),
        !reader && h(PR.IconButton,{icon:'panelRight',className:'lib-right-toggle',active:view.details,
          title:label('显示或隐藏文献信息','Toggle details'),onClick:()=>setView({details:!view.details})}),
        h(PR.GuideLink,{to:reader?'pdf.notes':examples?'library.examples':'library.folders'}),
        h(PR.IconButton,{icon:'settings',title:label('设置','Settings'),onClick:settings}))),
    h('div',{className:'lib-body'},
    h('div',{className:'lib-layout',ref:layout,hidden:!!reader,
      style:{'--lib-left':view.left?view.left+'px':undefined,'--lib-right':view.right?view.right+'px':undefined},
      'data-nav':view.nav,'data-details':view.details && !!paper,'data-compact':view.compact,'data-prfx-ignore-selection':'1'},
      view.nav && h('nav',null,h('div',{className:'lib-kicker'},label('个人文库','Library')),
        nav('all',groupTitle.all,data.items.length,'book'),
        nav('favorites',groupTitle.favorites,data.items.filter(i=>i.favorite).length,'star'),
        hasProject && h(React.Fragment,null,h('div',{className:'lib-kicker',title:projectRoot},projectRoot.split(/[\\/]/).pop()),
          nav('included',groupTitle.included,data.items.filter(i=>i.included).length,'bookOpen'),
          nav('focus',groupTitle.focus,data.items.filter(i=>i.focus).length,'check'),
          nav('examples',groupTitle.examples,profile?data.items.filter(i=>i.exampleTerms).length:'','quotes'),
          nav('project',groupTitle.project,data.items.filter(i=>i.source==='project').length)),
        h('div',{className:'lib-kicker lib-local',...dropTarget('local')},label('本地分类','Local collections'),
          h(PR.IconButton,{icon:'plus',title:label('新建分类','New collection'),onClick:()=>edit('create')})),
        folders.map(g=>nav('local/'+g.key,g.name,g.ids.length,'folder',g.depth,{group:g.key})),
        h('div',{className:'lib-kicker'},label('文献来源','Sources')),
        data.sources.map(s=>h(React.Fragment,{key:s.id},nav(s.id,s.name,s.count,'book',0,{source:s.id}),
          tree(s.collections||[]).map(c=>nav(s.id+'/'+c.key,c.name,'','folder',c.depth+1,
            {source:s.id,collection:c.key,sync:!!s.organize,movable:s.organize&&!s.scope.keys.length}))))),
      divider(false),
      h(React.Fragment,null,h('main',{className:'lib-main'},
        h('div',{className:'lib-head'},h('h2',null,name),!setup&&h('small',null,matches.length,label(' 篇',' papers')),
          h('div',{className:'lib-line'},
            hasProject && h('input',{hidden:true,ref:upload,type:'file',accept:'.pdf',multiple:true,onChange:importFiles}),
            btn(hasProject?label('导入工程 PDF','Import PDF'):label('打开 PDF','Open PDF'),hasProject?()=>upload.current.click():viewLocal,busy,false,hasProject?'plus':'pdfPreview'),
            source?.organize && !source.scope.keys.length && btn(label('新建 Zotero 分类','New Zotero collection'),
              ()=>edit('create',{source:source.id,parent:filter[1]||'',sync:true}),busy,false,'plus'),
            local && btn(label('新建子分类','New subcollection'),()=>edit('create',{parent:local.key}),busy,false,'plus'),
            !data.sources.length && btn(label('添加来源','Add source'),settings,busy,true,'folder'))),
        model.status,
        data.folders.length>0 && h('button',{className:'lib-notice',onClick:settings},
          label('发现可关联的工程目录 · ','Link project folder · '),data.folders.join('、')),
        examples && h(JournalPanel,{key:profile?.revision||projectRoot,model,rows:matches,selected:selectedItems,reset:()=>navigate(scope)}),
        !setup && h('div',{className:'lib-search'},icon('search'),h('input',{placeholder:label('搜索标题、作者、期刊、标签、笔记或 DOI','Search title, authors, journal, tags, notes or DOI'),
          value:query,onChange:e=>setQuery(e.target.value)})),
        !setup && h('div',{className:'lib-line lib-filter'},
          examples && (profile.field||profile.topics) && h('label',null,h('input',{type:'checkbox',checked:related,onChange:e=>setRelated(e.target.checked)}),label('仅方向匹配','Topic matches')),
          !examples && selector(label('全部期刊','Journals'),'venue',journal,setJournal),
          selector(label('年份','Year'),'year',year,setYear),
          h(StatusSelect,{value:status,onChange:setStatus,filter:true}),
          selector(label('全部标签','All tags'),'tags',tag,setTag),
          h('select',{className:'pr-select',value:sort,'aria-label':label('排序','Order'),onChange:e=>examples?setExampleSort(e.target.value):setView({sort:e.target.value})},
            examples&&h('option',{value:'related'},label('方向优先','Topic first')),
            h('option',{value:'year'},label('最新年份','Newest')),h('option',{value:'oldest'},label('最早年份','Oldest')),
            h('option',{value:'title'},label('按标题','Title')),h('option',{value:'author'},label('按作者','Author')),
            h('option',{value:'venue'},label('按来源','Publication'))),
          h('label',null,h('input',{type:'checkbox',checked:onlyPDF,onChange:e=>setPDF(e.target.checked)}),' PDF'),
          (related||journal||year||status!=='any'||tag||onlyPDF||query) && btn(label('重置','Reset'),()=>navigate(scope))),
        matches.length>0 && h('div',{className:'lib-line lib-batch'},
          h('label',null,h('input',{type:'checkbox',checked:selected.length===matches.length,onChange:e=>setChosen(e.target.checked?matches.map(i=>i.id):[])}),
            selected.length?label(' 已选 ',' Selected ')+selected.length:label(' 全选结果',' Select results')),
          destinations.length>0 && h('select',{className:'pr-select',disabled:busy,value:'',
            'aria-label':label('加入分类','Add to collection'),onChange:e=>assign(e.target.value,assignIds)},
            h('option',{value:'',disabled:true},label('加入分类…','Add to collection…')),
            destinations.map(([id,title])=>h('option',{key:id,value:id},title))),
          selected.length>0 && h(React.Fragment,null,
            btn(label('加标签','Tag'),()=>editPaper(null),busy),
            h('select',{className:'pr-select lib-batch-status',value:'-',disabled:busy,
              onChange:e=>apply('reading',selected,{value:e.target.value})},
              h('option',{value:'-',disabled:true},label('标为…','Mark as…')),
              stages().map(([id,title])=>h('option',{key:id,value:id},title)))),
          local && btn(label('移出分类','Remove from collection'),()=>organize({op:'remove',group:local.key,ids:assignIds}),busy),
          hasProject && selected.length>0 && h(React.Fragment,null,btn(label('加入工程','Add'),()=>change('add',selected),busy),
            btn(label('设为重点','Prioritize'),()=>change('focus',selected),busy,true),
            btn(label('移出工程','Remove'),()=>change('remove',selected),busy)) ),
        !setup && h('div',{className:'lib-list',ref:list,tabIndex:0,onScroll:e=>{
          const el=e.currentTarget;
          if (el.scrollHeight-el.scrollTop-el.clientHeight<160 && limit<matches.length) setLimit(limit+60);
        }},
          !matches.length && !busy && h('div',{className:'lib-blank'},h(PR.Icon,{name:'bookOpen',size:42}),
            h('h2',null,data.items.length?label('没有匹配的文献','No matches'):label('添加第一批文献','Start your library')),
            h('p',null,examples&&!scoped.length?label('请核对完整刊名，或在文献来源中添加该刊论文。','Check the full journal name or add articles from this journal.'):data.items.length?label('试试其他关键词或筛选条件。','Try another filter.'):
              label('连接本机 Zotero，或选择已有 PDF 文件夹。','Connect Zotero or add a local PDF folder.')),
            !data.items.length && btn(label('选择文献来源','Choose source'),settings,false,true)),
          matches.slice(0,limit).map(i=>h('div',{key:i.id,className:'lib-item','data-current':paper?.id===i.id,
            draggable:!busy&&!i.missing,onDragStart:e=>startDrag(e,{ids:selected.includes(i.id)?selected:[i.id]}),
            onDragEnd:()=>{setOver('');setDrag(null);}},
            h('input',{type:'checkbox','aria-label':i.title,checked:chosenSet.has(i.id),
              onChange:e=>setChosen(e.target.checked?[...chosen,i.id]:chosen.filter(id=>id!==i.id))}),
            h('button',{onClick:()=>setCurrent(i.id),onDoubleClick:()=>open(i,i.files.find(f=>f.available))},
              h('strong',null,i.favorite?'★ ':'',i.focus?'◆ ':'',i.title),
              examples && h('span',{className:'lib-match'},hasPDF(i)?'PDF':label('仅题录','Metadata only'),
                i.exampleTerms.length>0 && ' · '+label('题录匹配 ','Matched ')+i.exampleTerms.join(' / ')),
              h('small',null,[i.reading && stages().find(([id])=>id===i.reading)?.[1],i.authors.slice(0,2).join(', '),i.venue,i.year,i.purpose].filter(Boolean).join(' · ') || i.files[0]?.name || '—')),
            !view.details && !i.missing && h(PR.IconButton,{icon:'annotate',title:label('编辑','Edit'),onClick:()=>editPaper(i)}),
            (examples?hasPDF(i):i.files.length>0) && h(PR.IconButton,{icon:'pdfPreview',title:label('打开 PDF','Open PDF'),
              onClick:()=>open(i,i.files.find(f=>f.available))}))),
          matches.length>limit && btn(label('显示更多','Show more'),()=>setLimit(limit+60)))),
        paper && divider(true),
        view.details && h(PaperDetails,{key:paper?.id,model,paper,open,change,editPaper,apply}))),
    reader && h(Reader,{key:reader.token,...reader,title:readingPaper?.title||reader.title,
      onNote:readingPaper&&!busy?page=>{setMessage('');setEditing({paper:readingPaper,ids:[readingPaper.id],notePage:page});}:null,
      leaveRef,back:()=>{if(!leaveRef.current?.())setReader(null);}})),
    editing && h(PersonalEditor,{...editing,model,apply,close:()=>{setEditing(null);setMessage('');}}),
    editor && h(PR.Modal,{open:true,width:420,title:editor.op==='move'?label('移动 Zotero 分类','Move Zotero collection'):
        editor.op==='create'?(editor.sync?label('新建 Zotero 分类','New Zotero collection'):label('新建本地分类','New local collection')):
        editor.op==='delete'?label('删除本地分类','Delete local collection'):label('重命名','Rename'),onClose:()=>setEditor(null)},
      h('form',{className:'lib-edit',onSubmit:e=>{e.preventDefault();if(!busy)organize(editor);}},
        !['delete','move'].includes(editor.op) && h('input',{className:'pr-input',autoFocus:true,required:true,maxLength:100,value:editor.name,
          placeholder:label('输入名称','Enter a name'),onFocus:e=>e.target.select(),onChange:e=>setEditor({...editor,name:e.target.value})}),
        h('p',null,editor.op==='delete'?label('仅移除分类，文献和原文件将保留。','Keep all papers and files.'):
          editor.op==='move'?label('将「'+editor.name+'」移至「'+editor.to+'」下方，并同步到 Zotero 个人库。','Move '+editor.name+' into '+editor.to+' in Zotero.'):
          editor.sync && editor.op==='create'?label('保存后将在 Zotero 个人库创建这个分类。','Create this collection in Zotero.'):
          editor.sync?label('保存后将同步重命名 Zotero 个人库中的该分类。','Saving also renames the collection in Zotero.'):
          editor.collection?label('仅修改本地显示名称。可在设置 → PaperRead → 已连接来源中开启分类同步。','Local alias only. Enable sync in PaperRead settings.'):
          label('仅在 PaperRead 中生效，原文件保持不变。','Local to PaperRead. Original files stay unchanged.')),
        model.status,
        h('div',{className:'lib-line'},
          editor.group && editor.op==='rename' && btn(label('删除分类','Delete collection'),()=>setEditor({...editor,op:'delete'}),busy),
          btn(label('取消','Cancel'),()=>setEditor(null),busy),
          btn(editor.op==='delete'?label('确认删除','Delete'):label('保存','Save'),e=>e.currentTarget.form.requestSubmit(),busy,true)))));
}

PR.fx.registerFeature('library',{
  id:'library',order:42,
  toolbarRight:ctx=>ctx.state.project?h(PR.IconButton,{key:'library',icon:'book',size:'sm',className:'pr-library-toggle',
    title:label('文献库','Library'),onClick:PR.library.open}):null,

});
