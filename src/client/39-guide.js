// Stable section.topic addresses are shared by the manual, search and contextual help.
const GUIDE_SECTIONS = PR.guideSections = [
  ['projects', 'home', ['start','open','switch','navigate','pdf']],
  ['library', 'folder', ['folders','zotero','sources','project','examples','writeback']],
  ['pdf', 'bookOpen', ['comfort','map','translate','notes','embed']],
  ['study', 'plugins', ['install','proof','translate']],
  ['expressions', 'quotes', ['collect','use','schedule','model','privacy']],
  ['dictionary', 'dictionary', ['query','search','evidence','attach']],
  ['outline', 'toc', ['create','views','tasks','resume','ai','agents','mcp']],
  ['reading', 'search', ['find','resume','links','bilingual','discipline','lookup','retry']],
  ['review', 'check', ['note','think','approve','examples','archive']],
  ['models', 'message', ['connect','test','pick','ask','usage']],
  ['writing', 'manuscript', ['prepare','preview','autonomous','monitor','rules','history','recover']],
  ['compare', 'compare', ['commit','sync','reference','filtered','focus']],
  ['account', 'account', ['login','profile','bind','backup','restore','proxy']],
  ['activity', 'clock', ['ranges','hourly','counts','copy']],
  ['appearance', 'settings', ['shortcuts','comfort','skin','type','layout']],
  ['updates', 'reload', ['check','install','network']],
];

PR.GuideLink = function GuideLink({to}) {
  const label = PR.t('landing.guideBtn') + ' · ' + PR.t('guide.'+to+'.title');
  return h('button',{type:'button',className:'pr-guide-link','data-guide':to,
    'aria-haspopup':'dialog','aria-label':label,title:label,
    onClick:event=>{
      event.stopPropagation();
      PR.fx.emit('guide-open',{to,origin:event.currentTarget});
    }},h(PR.Icon,{name:'help',size:17}));
};

PR.UserGuideModal = function UserGuideModal({open,initialSection,onClose}) {
  const [selection,select]=React.useState('projects');
  const [query,search]=React.useState('');
  const details=React.useRef(null);
  const input=React.useRef(null);
  const [section,topic]=selection.split('.');
  const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches=(!open?[]:GUIDE_SECTIONS).map(([id,mark,topics])=>{
    const prefix='guide.'+id;
    const filtered=terms.length?topics.filter(name=>{
      const key=prefix+'.'+name;
      const text=[prefix+'.title',key+'.title',key+'.body'].map(k=>PR.t(k)).join(' ').toLowerCase();
      return terms.every(term=>text.includes(term));
    }):topics;
    return [id,mark,filtered];
  }).filter(([, ,topics])=>topics.length);
  const [id,icon,topics]=matches.find(([name])=>name===section)||matches[0]||[];
  const prefix='guide.'+id;
  React.useLayoutEffect(()=>{
    if (!open) return;
    search('');
    select(initialSection||'projects');
    input.current?.focus({preventScroll:true});
  },[open,initialSection]);
  React.useLayoutEffect(()=>{
    if (!open || !details.current) return;
    details.current.scrollTop=0;
    document.getElementById('pr-guide-tab-'+id)?.scrollIntoView?.({block:'nearest',inline:'nearest'});
  },[open,id,selection,query]);

  const target = id===section && topics?.includes(topic) ? topic : null;
  function article(name) {
    const attrs={key:name,className:'pr-guide-sec'};
    const title=PR.t(prefix+'.'+name+'.title');
    const body=h('p',null,PR.t(prefix+'.'+name+'.body'));
    if(target && name!==target) return h('details',attrs,h('summary',null,title),body);
    return h('section',{...attrs,'data-guide-target':target?selection:undefined},h('h3',null,title),body);
  }
  function navigate(event) {
    const offset={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[event.key];
    if(!offset && event.key!=='Home' && event.key!=='End') return;
    event.preventDefault();
    const current=matches.findIndex(([value])=>value===id);
    const next=event.key==='Home'?0:event.key==='End'?matches.length-1:(current+offset+matches.length)%matches.length;
    const target=matches[next][0];
    select(target);
    document.getElementById('pr-guide-tab-'+target)?.focus();
  }
  function cycle(event){
    if(event.key!=='Tab')return;
    const nodes=event.currentTarget.querySelectorAll('button:not([disabled]):not([tabindex="-1"]),input,summary,[tabindex="0"]');
    const first=nodes[0],last=nodes[nodes.length-1];
    if(event.shiftKey?event.target===first:event.target===last){
      event.preventDefault();
      (event.shiftKey?last:first).focus();
    }
  }
  return h(PR.Modal,{open,title:PR.t('landing.guideTitle'),width:920,onClose,onKeyDown:cycle,className:'pr-guide-dialog pr-settings-solid'},
    h('div',{className:'pr-guide-filter'},h(PR.Icon,{name:'search',size:17}),
      h('input',{ref:input,type:'search',value:query,'aria-label':PR.t('guide.search'),placeholder:PR.t('guide.search'),
        onChange:e=>{search(e.target.value);select(section);},
        onKeyDown:e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&id)details.current?.focus();}})),
    h('div',{className:'pr-guide-body'},
      h('nav',{className:'pr-guide-nav',role:'tablist','aria-label':PR.t('guide.topics'),onKeyDown:navigate},
        matches.map(([name,mark])=>h(PR.Button,{key:name,id:'pr-guide-tab-'+name,role:'tab',
          size:'sm',variant:'ghost',icon:mark,'aria-selected':id===name,'aria-controls':'pr-guide-active',
          tabIndex:id===name?0:-1,onClick:()=>select(name)},PR.t('guide.'+name+'.title')))),
      id?h('div',{className:'pr-guide-details',ref:details,role:'tabpanel',id:'pr-guide-active',
        tabIndex:0,'aria-labelledby':'pr-guide-tab-'+id},
        h('article',{className:'pr-guide-article',key:id},
          h('header',{className:'pr-guide-topic-head'},
            h('span',{className:'pr-guide-topic-icon'},h(PR.Icon,{name:icon,size:22})),
            h('h2',null,PR.t(prefix+'.title'))),
          target&&article(target),
          topics.filter(name=>name!==target).map(article))):
        h('p',{className:'pr-guide-details',role:'status'},PR.t('guide.empty'))));
};
