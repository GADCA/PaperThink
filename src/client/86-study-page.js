const t=(zh,en)=>PR.lang==='en'?en:zh;
const drafts=new Map();
const blocks=text=>text.trim().split(/\n\s*\n/);
const btn=(title,onClick,disabled=false,primary=false)=>h(PR.Button,{size:'sm',onClick,disabled,variant:primary?'primary':'ghost'},title);
const md=text=>h('div',{className:'prfx-chat-md'},PR.chat.renderAnswerBlocks(text));
PR.StudyPage=function StudyPage({token,title,go,page,studyPage,setStudyPage,count,closeStudy}) {
  const [peek,setPeek]=React.useState(false);
  const [data,setData]=React.useState(null),[edit,setEdit]=React.useState(null),[error,setError]=React.useState('');
  const [ready,setReady]=React.useState(null),[retry,reload]=React.useReducer(n=>n+1,0);
  const [busy,setBusy]=React.useState(false),[progress,setProgress]=React.useState('');
  const cancel=React.useRef(false);
  const call=(op,fields={})=>PR.api.call('library',{action:'readingPage',op,token,page:studyPage,...fields},{timeout:65000});
  PR.useReadingMath(data?[data.markdown,...data.translations].join('\n'):'');
  React.useEffect(()=>{
    let live=true;
    async function load(){
      setError('');
      const status=await PR.readPlugin('status');
      if(!live)return;
      setReady(status.ready);
      if(!status.ready)return;
      const record=await call('load');
      if(!live)return;
      setData(record);
      setEdit(drafts.get(record.revision)??null);
    }
    load().catch(e=>{if(live)setError(PR.api.errText(e));});
    return ()=>{live=false;cancel.current=true;};
  },[retry,token,studyPage]);
  React.useEffect(()=>{
    function refresh(){if(!data)reload();}
    window.addEventListener('pt-reader-installed',refresh);
    return ()=>window.removeEventListener('pt-reader-installed',refresh);
  },[data]);
  const correcting=edit!==null;
  React.useEffect(()=>{
    if(!correcting || edit===data?.markdown)return;
    function guard(e){e.preventDefault();e.returnValue='';}
    window.addEventListener('beforeunload',guard);
    return ()=>window.removeEventListener('beforeunload',guard);
  },[correcting,edit,data]);
  async function persist(markdown,translations) {
    const result=await call('save',{markdown,translations,revision:data.revision});
    drafts.delete(data.revision);
    setData(result);
    return result;
  }
  async function save() {
    if(!edit?.trim()||busy)return;
    setBusy(true);setError('');
    try{
      const old=blocks(data.markdown);
      const known=new Map(old.map((s,i)=>[s,data.translations[i]||'']));
      const translations=blocks(edit).map(s=>known.get(s)||'');
      await persist(edit,translations);setEdit(null);
    }catch(e){setError(PR.api.errText(e));}finally{setBusy(false);}
  }
  async function translate() {
    if(busy||!data)return;
    cancel.current=false;
    setError('');setBusy(true);
    let record=data;
    try{
      const parts=blocks(record.markdown);
      for(let i=0;i<parts.length&&!cancel.current;i++){
        if(record.translations[i])continue;
        if(parts[i].length>4000)throw Error(t('请在校对中用空行拆分超长段落。','Split long passages with a blank line.'));
        setProgress((i+1)+' / '+parts.length);
        const {zh}=await PR.api.call('translateSelection',{text:parts[i].replace(/^#+\s*/,''),context:title,
          researchField:PR.loadPrefs().translationResearchField||''},{timeout:120000});
        if(!zh?.trim())throw Error(t('没有收到译文。','Empty translation.'));
        const translations=parts.map((_,n)=>n===i?zh:record.translations[n]||'');
        record=await call('save',{markdown:record.markdown,revision:record.revision,translations});
        setData(record);
      }
    }catch(e){setError(PR.api.errText(e));}
    finally{setProgress('');setBusy(false);}
  }
  function move(n){setStudyPage(n);go(n);}
  function draft(value){drafts.set(data.revision,value);setEdit(value);}
  const done=data&&blocks(data.markdown).every((_,i)=>data.translations[i]);
  return h('section',{className:'ps-study','data-peek':peek,onKeyDown:e=>{
    if(e.key==='Escape'){e.stopPropagation();if(!busy&&!correcting)closeStudy();}
    if(correcting&&PR.matchesShortcut(e,'save')){e.preventDefault();e.stopPropagation();save();}
  }},
    h('header',null,h('strong',null,t('双语精读 · 第 '+studyPage+' 页','Bilingual · Page '+studyPage)),
      page!==studyPage&&btn(t('转到当前页','Follow PDF'),()=>move(page),busy||correcting),
      h(PR.GuideLink,{to:data?'study.proof':'study.install'}),
      data&&btn(peek?t('继续精读','Back to text'):t('核对原页','View PDF'),()=>{if(!peek)go(studyPage);setPeek(!peek);}),
      btn('×',closeStudy,busy||correcting)),
    error&&h('p',{role:'alert'},error,!data&&btn(t('重试','Retry'),reload)),
    !error&&!data&&(ready===false?h('div',{className:'ps-empty'},
      h(PR.Icon,{name:'plugins',size:28}),h('h3',null,t('安装双语精读插件','Install bilingual reading')),
      h('p',null,t('本地提取本页内容，校对后可逐段对照阅读。','Extract locally and proofread before translating.')),
      btn(t('前往插件设置','Plugin settings'),()=>PR.settingsFeature.open('plugins'),false,true),
      btn(t('已安装，重新加载','Reload'),reload)):
      h('p',{role:'status'},t('正在本地解析本页…','Extracting this page locally…'))),
    data&&h(React.Fragment,null,h('div',{className:'ps-tools'},
      correcting?h(React.Fragment,null,
        btn(t('保存校对','Save'),save,busy||!edit.trim(),true),
        btn(t('取消','Cancel'),()=>{drafts.delete(data.revision);setEdit(null);setError('');},busy),
        btn(t('载入初稿','Load initial draft'),()=>draft(data.original),busy)):
        h(React.Fragment,null,
          progress?btn(t('停止 · ','Stop · ')+progress,()=>{cancel.current=true;}):
          btn(done?t('本页已翻译','Translated'):t('翻译本页','Translate page'),translate,busy||done,!done),
          btn(t('校对原文','Proofread'),()=>draft(data.markdown),busy),
          btn(t('复制 MD','Copy MD'),()=>PR.fx.copyText(data.markdown)))),
      h('small',null,correcting?t('用空行分段。保存后需重新翻译有改动的段落。','Separate paragraphs with blank lines. Edited sections require translation again.'):
        data.columns?t('已按双栏提取，请核对顺序与公式。','Check column order and equations.'):t('点「核对原页」可随时查看 PDF。','Use View PDF to compare against the original.')),
      correcting?h('textarea',{className:'pr-input',value:edit,maxLength:60000,disabled:busy,autoFocus:true,
        onChange:e=>draft(e.target.value),'aria-label':t('校对 Markdown','Edit Markdown')}):
        h('div',{className:'ps-text'},blocks(data.markdown).map((part,i)=>h('section',{key:i},md(part),
          data.translations[i]&&h('div',{className:'ps-zh'},md(data.translations[i])))))));
};
PR.cssParts.push(`
.ps-study{position:absolute;inset:0;display:flex;flex-direction:column;min-width:0;padding:16px max(22px,calc((100% - 880px)/2));gap:12px;background:var(--lib-bg);box-sizing:border-box;overflow:auto}
.ps-study[data-peek=true]{inset:auto 12px 12px auto;width:max-content;max-width:94%;padding:8px 12px;box-shadow:0 6px 24px #091d3d25;border-radius:12px}
.ps-study[data-peek=true]>:not(header){display:none}
.pm-stage:has(.ps-study[data-peek=false]) .pr-pdf-scroll{visibility:hidden}
.ps-study .ps-text{padding:10px 14px 120px 0;scrollbar-width:thin}
.ps-study .ps-text section{font-size:1.2em;line-height:1.72;margin:0 0 1.5em;user-select:text}
.ps-study .ps-text section>.prfx-chat-md{font-family:Georgia,'Times New Roman',serif;font-size:1.17em}
.ps-study .ps-text section p{margin:.3em 0;line-height:1.72}
.ps-zh{line-height:1.68}
.ps-study header,.ps-tools{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.ps-study header strong{margin-right:auto}
.ps-study small,.ps-empty p{color:var(--lib-muted);line-height:1.55}
.ps-study textarea{flex:1;min-height:160px;resize:none;line-height:1.8;white-space:pre-wrap}
.ps-text{overflow:auto;min-height:0;padding-right:8px}
.ps-text section{margin:0 0 20px;font-size:1.08em;line-height:1.7;overflow-wrap:anywhere}
.ps-text .ps-zh{padding-inline-start:13px;border-inline-start:3px solid var(--lib-soft);color:var(--lib-muted);margin-top:9px}
.ps-study [role=alert]{color:var(--dsw-alias-state-error-primary,#b64435)}
.ps-empty{margin:auto;text-align:center}
.ps-empty svg{color:var(--lib-blue)}
.lib-reader .lib-controls{flex-wrap:wrap;gap:7px}
.lib-reader .lib-controls strong{text-overflow:ellipsis;white-space:nowrap;overflow:hidden}

`);
