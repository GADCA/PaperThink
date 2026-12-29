// Stable section.topic addresses are shared by the manual, search and contextual help.
const GUIDE_SECTIONS = PR.guideSections = [
  ['projects', 'home', ['start','open','switch','navigate','pdf']],
  ['library', 'folder', ['folders','zotero','sources','project','examples','writeback']],
  ['pdf', 'bookOpen', ['comfort','map','translate','notes','embed']],
  ['study', 'plugins', ['install','proof','translate']],
  ['expressions', 'quotes', ['collect','use','schedule','model','privacy']],
  ['dictionary', 'dictionary', ['query','search','evidence','attach']],
  ['outline', 'toc', ['create','views','tasks','resume','ai','agents','mcp']],
  ['reading', 'search', ['find','resume','links','proof','bilingual','discipline','lookup','retry']],
  ['review', 'check', ['note','think','check','approve','examples','archive']],
  ['models', 'message', ['connect','test','pick','ask','usage']],
  ['writing', 'manuscript', ['prepare','preview','autonomous','monitor','rules','history','recover']],
  ['compare', 'compare', ['commit','sync','reference','filtered','focus']],
  ['account', 'account', ['login','profile','bind','backup','restore','proxy']],
  ['activity', 'clock', ['ranges','hourly','counts','copy']],
  ['appearance', 'settings', ['shortcuts','comfort','skin','type','layout']],
  ['updates', 'reload', ['check','install','network']],
];

const GUIDE_GROUPS = PR.guideGroups = [
  ['入门与界面','Getting started','home',['projects','appearance']],
  ['文献与精读','PaperRead','bookOpen',['library','pdf','study','expressions']],
  ['论文与审阅','PaperWrite','manuscript',['outline','reading','review','compare']],
  ['AI 与写作','AI tools','message',['dictionary','models','writing']],
  ['账户与维护','Account and updates','settings',['account','activity','updates']],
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
  const [collapsed,collapse]=React.useState(false);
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
  const [id,,topics]=matches.find(([name])=>name===section)||matches[0]||[];
  const prefix='guide.'+id;
  React.useLayoutEffect(()=>{
    if (!open) return;
    search('');
    collapse(false);
    select(initialSection||'projects');
    input.current?.focus({preventScroll:true});
  },[open,initialSection]);
  React.useLayoutEffect(()=>{
    if (!open || !details.current) return;
    details.current.scrollTop=0;
  },[open,id,selection,query]);
  React.useLayoutEffect(()=>{
    if (!open || !id || collapsed) return;
    const tab=document.getElementById('pr-guide-tab-'+id);
    if(!tab)return;
    const reveal=()=>tab.scrollIntoView?.({block:'nearest',inline:'nearest'});
    reveal();
    window.addEventListener('resize',reveal);
    return ()=>window.removeEventListener('resize',reveal);
  },[open,id,collapsed,query]);

  const target = id===section && topics?.includes(topic) ? topic : null;
  const escaped=terms.map(term=>term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
  const pattern=terms.length?new RegExp('('+escaped.join('|')+')','gi'):null;
  function highlight(text) {
    if(!pattern)return text;
    return text.split(pattern).map((s,i)=>i%2?h('mark',{key:i},s):s);
  }
  function paragraphs(text) {
    return text.trim().split(/\n\n+/).filter(Boolean).map((p,i)=>
      h('p',{key:i,lang:PR.lang==='en'?'en':'zh-CN'},highlight(p)));
  }
  function summary(label) {
    return h('summary',null,h('span',null,highlight(label)),h(PR.Icon,{name:'chevronDown',size:17}));
  }
  function article(name) {
    const heading=PR.t(prefix+'.'+name+'.title');
    // The same subheadings are anchors in the Markdown manual and disclosures here.
    const [intro,...steps]=PR.t(prefix+'.'+name+'.body').split(/^#### /m);
    const context=(PR.t(prefix+'.title')+' '+heading).toLowerCase();
    const specific=terms.filter(term=>!context.includes(term));
    const hits=steps.filter(step=>specific.some(term=>step.toLowerCase().includes(term)));
    const body=h('div',{className:'pr-guide-answer'},paragraphs(intro),
      (hits.length?hits:steps).map(step=>{
        const line=step.indexOf('\n');
        return h('details',{className:'pr-guide-step',key:step.slice(0,line),open:hits.length>0},
          summary(step.slice(0,line)),paragraphs(step.slice(line+1)));
      }));
    return h('details',{key:name,className:'pr-guide-sec','data-guide-target':target===name?selection:undefined,
      open:!!terms.length||name===(target||topics[0])},summary(heading),body);
  }
  const group=GUIDE_GROUPS.find(([, , ,names])=>names.includes(id));
  const visible=terms.length?matches:group?.[3].map(key=>matches.find(([name])=>name===key))||[];
  function tabs(label) {
    return h('div',{role:'tablist','aria-label':label,'aria-orientation':'vertical',className:'pr-guide-tabs',onKeyDown:navigate},
      visible.map(([name,mark])=>h(PR.Button,{key:name,id:'pr-guide-tab-'+name,role:'tab',
        size:'sm',variant:'ghost',icon:terms.length?mark:undefined,'aria-selected':id===name,'aria-controls':'pr-guide-active',
        tabIndex:id===name?0:-1,onClick:()=>select(name)},PR.t('guide.'+name+'.title'))));
  }
  function navigate(event) {
    const offset={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[event.key];
    if(!offset && event.key!=='Home' && event.key!=='End') return;
    event.preventDefault();
    const current=visible.findIndex(([value])=>value===id);
    const next=event.key==='Home'?0:event.key==='End'?visible.length-1:(current+offset+visible.length)%visible.length;
    const target=visible[next][0];
    select(target);
    document.getElementById('pr-guide-tab-'+target)?.focus();
  }
  function cycle(event){
    if(event.key!=='Tab')return;
    const nodes=Array.from(event.currentTarget.querySelectorAll('button:not([disabled]):not([tabindex="-1"]),input,summary,[tabindex="0"]'))
      .filter(node=>node.getClientRects().length);
    if(!nodes.length)return;
    const first=nodes[0],last=nodes[nodes.length-1];
    if(event.shiftKey?event.target===first:event.target===last){
      event.preventDefault();
      (event.shiftKey?last:first).focus();
    }
  }
  return h(PR.Modal,{open,title:PR.t('landing.guideTitle'),width:'clamp(950px,70vw,1140px)',onClose,onKeyDown:cycle,className:'pr-guide-dialog pr-settings-solid'},
    h('div',{className:'pr-guide-body'},
      h('nav',{className:'pr-guide-nav','aria-label':PR.t('guide.topics')},
        h('div',{className:'pr-guide-filter'},h(PR.Icon,{name:'search',size:16}),
          h('input',{ref:input,type:'search',value:query,'aria-label':PR.t('guide.search'),placeholder:PR.t('guide.search'),
            onChange:e=>{search(e.target.value);collapse(false);select(section);},
            onKeyDown:e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&id)details.current?.focus();}}),
          query&&h('button',{type:'button','aria-label':PR.lang==='en'?'Clear search':'清空搜索',
            onClick:()=>{search('');input.current?.focus();}},h(PR.Icon,{name:'close',size:15}))),
        h('div',{className:'pr-guide-index'},terms.length?tabs(PR.t('guide.search')):GUIDE_GROUPS.map(item=>{
          const [zh,en,mark,names]=item;
          const label=PR.lang==='en'?en:zh;
          const expanded=item===group&&!collapsed;
          return h('div',{key:mark,className:'pr-guide-group'},
            h('button',{type:'button','data-guide-group':mark,'aria-expanded':expanded,
              onClick:()=>{collapse(expanded);if(item!==group)select(names[0]);}},
              h(PR.Icon,{name:mark,size:17}),label,h(PR.Icon,{name:expanded?'chevronDown':'chevronRight',size:14})),
            expanded&&tabs(label));
        }))),
      id?h('div',{className:'pr-guide-details',ref:details,role:'tabpanel',id:'pr-guide-active',
        tabIndex:0,'aria-label':PR.t(prefix+'.title')},
        h('article',{className:'pr-guide-article',key:id+'|'+selection+'|'+query},
          h('header',{className:'pr-guide-topic-head'},h('h2',null,PR.t(prefix+'.title'))),
          target&&article(target),
          topics.filter(name=>name!==target).map(article))):
        h('p',{className:'pr-guide-details',role:'status'},PR.t('guide.empty'))));
};
