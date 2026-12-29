const t=(zh,en)=>PR.lang==='en'?en:zh;
const button=(title,click,primary=false,disabled=false)=>h(PR.Button,{size:'sm',variant:primary?'primary':'default',onClick:click,disabled},title);
PR.useOutlineStyle=function useOutlineStyle(){
  PR.fx.useSignal('outline-style');
  try{return localStorage.getItem('paperthink.outline.style')==='map'?'map':'plain';}catch{return 'plain';}
};
PR.setOutlineStyle=value=>{
  localStorage.setItem('paperthink.outline.style',value);
  PR.fx.emit('outline-style',null);
};
function foldIcon(compact){
  return h('svg',{width:16,height:16,viewBox:'0 0 16 16',fill:'none',stroke:'currentColor',strokeWidth:1.5,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
          h('path',{d:compact?'M5 4l3-3 3 3M5 12l3 3 3-3M2 8h12':'M5 1l3 3 3-3M5 15l3-3 3 3M2 8h12'}));
}
function taskParts(value){
  // Split the presentation only. Preserve the original label, numbering and offsets for edits.
  const bold=/^((?:\d+[.)、]\s*)?)\*\*(.+?)\*\*\s*(.*)$/.exec(value);
  if (bold) return [bold[1]+bold[2],bold[3].replace(/^[：:]\s*/,'')];
  const plain=/^(.+?)(?:\s+[-–—]\s+|：\s*|:\s+|\s*(?=（.{8,}）[。.]?$))(.+)$/.exec(value);
  if (plain && !/[$\x60\\]/.test(plain[1]) && !/^https?$/i.test(plain[1])) return plain.slice(1);
  return [value,''];
}
PR.taskParts=taskParts;
const nextMarker=' <!-- paperthink:next -->';
function parse(text) {
  const roots=[],stack=[],flat=[],tasks=[];
  let offset=0, fence='', math='', node;
  for(const line of text.split('\n')){
    const trimmed=line.trim();
    const heading=!fence&&!math&&/^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/.exec(line);
    if(heading || !node && trimmed){
      const depth=heading?heading[1].length:0;
      while(stack.length&&stack.at(-1).depth>=depth)stack.pop();
      node={title:heading?heading[2].replace(/\s+#+$/,''):t('写作思路','Overview'),depth,offset,children:[],lines:[]};
      // Keep every source offset for task edits, but build the visual tree without progress branches.
      const label=node.title.replace(/^\*\*|\*\*$/g,'').replace(/^\d+[.、]\s*/,'').trim();
      node.progress=!!stack.at(-1)?.progress||/^(?:写作进度|待办事项|任务清单|待办清单|writing progress|to-?dos?|tasks?|task list)(?=$|[（(:：·—-]|\s+[（(:：·—-])/i.test(label);
      if(!node.progress)(stack.at(-1)?.children||roots).push(node);
      flat.push(node);stack.push(node);
    }
    if(node&&!heading){
      const task=!fence&&!math&&/^(\s*[-*+] \[)([ xX])\]\s+(.+)/.exec(line);
      if(task){
        const marker=task[3].match(/ <!-- paperthink:next -->[ \t]*$/);
        const end=offset+line.length;
        const row={ordinal:tasks.length+1,start:offset,end,at:offset+task[1].length,done:task[2]!==' ',node,
          label:marker?task[3].slice(0,marker.index):task[3],labelEnd:end-(marker?.[0].length||0),marked:!!marker};
        tasks.push(row);node.lines.push(row);
      }else{
        if(typeof node.lines.at(-1)==='string')node.lines[node.lines.length-1]+='\n'+line;
        else node.lines.push(line);
      }
    }
    if(fence){if(trimmed.startsWith(fence)&&!trimmed.slice(fence.length).trim())fence='';}
    else if(math){if(trimmed.includes(math))math='';}
    else if(/^(\x60{3,}|~{3,})/.test(trimmed))fence=trimmed.match(/^\x60+|^~+/)[0];
    else if(trimmed.startsWith('$$')&&!trimmed.slice(2).includes('$$'))math='$$';
    else if(trimmed.startsWith('\\[')&&!trimmed.includes('\\]'))math='\\]';
    offset+=line.length+1;
  }
  return {roots,flat,tasks,nextTask:tasks.find(v=>v.marked&&!v.done)};
}
PR.parseWritingOutline=parse;

// Keep the pointer in the project, alongside the checkbox. Work backwards because
// removing one marker changes the offsets of all subsequent lines.
function pinTask(text,tree,row){
  const pin=row!==tree.nextTask&&!row.done;
  for(let i=tree.tasks.length-1;i>=0;i--){
    const task=tree.tasks[i];
    if(!task.marked&&task!==row)continue;
    text=text.slice(0,task.labelEnd)+(pin&&task===row?nextMarker:'')+
      text.slice(task.labelEnd+(task.marked?nextMarker.length:0));
  }
  return text;
}
PR.pinOutlineTask=pinTask;

// A planned heading need not exist in the manuscript yet. Never guess by ordinal.
function manuscriptSection(nodes,title){
  const normalize=s=>String(s||'').trim().replace(/^\d+(?:\.\d+)*[.、]?\s+/,'').replace(/\s+/g,' ').toLowerCase();
  const wanted=normalize(title);
  if(!wanted)return null;
  const hits=[];
  function visit(list){
    for(const node of list){
      if(normalize(node.title)===wanted)hits.push(node);
      if(node.children)visit(node.children);
    }
  }
  visit(nodes);
  return hits.length===1?hits[0]:null;
}
PR.outlineManuscriptSection=manuscriptSection;

// A task is one Markdown line. Change only that line, even when titles and tasks repeat.
function changeTask(text,tree,row,label,section=0){
  if(row){
    if(label===null)return text.slice(0,row.start)+text.slice(row.end+1);
    return text.slice(0,row.labelEnd-row.label.length)+label+text.slice(row.labelEnd);
  }
  const at=tree.flat[section+1]?.offset??text.length;
  const before=text.slice(0,at);
  const prefix=before&&!before.endsWith('\n')?'\n':'';
  const next=before+prefix+'- [ ] '+label+'\n'+(at<text.length?'\n':'')+text.slice(at);
  // Do not accidentally insert inside an unfinished code or display-math block.
  return parse(next).tasks.length===tree.tasks.length+1?next:null;
}
PR.changeOutlineTask=changeTask;

function TaskList({tree,text,md,done,visible,disabled,updateTasks,toggleTask,jumpTo}){
  const [value,setValue]=React.useState('');
  const [section,setSection]=React.useState(null);
  const [action,setAction]=React.useState(null);
  const [error,setError]=React.useState('');
  const input=React.useRef(null);
  const editing=action?.kind==='edit';

  const [filter,choose]=React.useState('all'),[compact,fold]=React.useState(false);
  const [menu,popup]=React.useState(null),[undo,offer]=React.useState(null);
  const [picker,pick]=React.useState(false);
  const panel=React.useRef(null),list=React.useRef(null),drag=React.useRef(null);
  const latest=React.useRef();
  latest.current={tree,disabled,visible,action};
  React.useEffect(()=>{popup(null);pick(false);drag.current=null;},[text,visible]);
  React.useEffect(()=>{
    if(!menu&&!picker)return;
    if(menu?.keyboard)panel.current?.querySelector('.wp-task-menu button:not(:disabled)')?.focus();
    const close=e=>{if(!e.target.closest?.('.wp-task-menu,.wp-place')){popup(null);pick(false);}};
    const escape=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();popup(null);pick(false);}};
    document.addEventListener('pointerdown',close,true);
    document.addEventListener('keydown',escape,true);
    return ()=>{document.removeEventListener('pointerdown',close,true);document.removeEventListener('keydown',escape,true);};
  },[menu,picker]);
  React.useEffect(()=>{
    if(!undo)return;
    const timer=setTimeout(()=>offer(null),8000);
    return ()=>clearTimeout(timer);
  },[undo]);
  React.useEffect(()=>{if(visible&&tree.nextTask){choose('all');if(list.current)list.current.scrollTop=0;}},[visible,tree.nextTask?.at]);
  const changed=action&&action.base!==text;
  const index=section?tree.flat.findIndex(n=>n.title===section.title&&n.offset===section.offset):tree.flat.findIndex(n=>n.progress);
  const stale=section&&index<0;
  if(!visible)return null;
  const tasks=tree.tasks;
  const progressNotes=tree.flat.filter(n=>n.progress).flatMap(n=>n.lines.filter(v=>
    typeof v==='string'&&v.trim()&&!/^(?:---+|\*\*\*+)$/.test(v.trim())));
  const pending=tasks.length-done;
  // Keep source order even when a pinned task moves to the top of the list.
  const numbered=tasks.some(task=>/^(?:\*\*)?\d+[.、)]/.test(task.label));
  function reset(){
    pick(false);setSection(null);setAction(null);setValue('');setError('');
  }
  function start(row,kind){
    setAction({row,kind,base:text});setError('');
    if(kind==='edit'){
      setValue(row.label);
      requestAnimationFrame(()=>input.current?.select());
    }
  }
  async function submit(e){
    e.preventDefault();
    if(disabled||changed||!value.trim()||(!editing&&stale))return;
    const next=!editing&&index<0?text+(text?'\n\n':'')+'## 写作进度\n- [ ] '+value.trim()+'\n':
      changeTask(text,tree,action?.row,value.trim(),index);
    if(!editing&&next!==null&&parse(next).tasks.length!==tasks.length+1){
      setError(t('请先在源码中补全公式或代码块。','Close the math or code block first.'));return;
    }
    if(next===null){setError(t('请先在源码中补全公式或代码块。','Close the math or code block first.'));return;}
    if(next===text||await updateTasks(next)){
      if(!editing&&filter==="done")choose("all");reset();requestAnimationFrame(()=>input.current?.focus());
    }
  }

  const clean=title=>title.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/[*`]/g,'').replace(/（[^）]*(?:页|main.tex|已完成|待办事项)[^）]*）/g,'').trim();
  async function remove(row){
    if(disabled||action||!tasks.includes(row))return;
    const next=changeTask(text,tree,row,null);
    if(await updateTasks(next))offer({before:text,after:next});
  }
  function openMenu(e,row,keyboard=false){
    e.preventDefault();e.stopPropagation();
    if(disabled||action)return;
    const box=panel.current.getBoundingClientRect(),rect=e.currentTarget.getBoundingClientRect();
    const x=keyboard?rect.left+16:e.clientX,y=keyboard?rect.top+22:e.clientY;
    popup({row,keyboard,base:text,left:Math.max(4,Math.min(box.width-180,x-box.left)),top:Math.max(4,Math.min(box.height-166,y-box.top))});
  }
  function item(row){
    const pinned=row===tree.nextTask;
    const [title,detail]=taskParts(row.label);
    const locked=disabled||!!action;
    function finish(e,cancel=false){
      const d=drag.current;
      if(!d||d.id!==e.pointerId||d.el!==e.currentTarget)return;
      drag.current=null;
      const el=d.el;
      function clearSwipe(){
        el.removeAttribute('data-armed');
        el.style.removeProperty('--swipe');
      }
      if(cancel||!d.armed||locked||d.row!==row)return clearSwipe();
      const motion=!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const commit=()=>d.dx>0?toggleTask(row):remove(row);
      const animation=motion&&el.animate?.([
        {opacity:1,transform:'translateX(0)'},
        {opacity:1,transform:'translateX(0)',offset:.4},
        {opacity:0,transform:d.dx>0?'translateX(12px)':'translateX(-32px)'}
      ],{duration:260,easing:'ease-out',fill:'forwards'});
      if(!animation){clearSwipe();commit();return;}
      el.style.pointerEvents='none';
      animation.finished.then(async()=>{
        const live=latest.current;
        if(el.isConnected&&live.visible&&!live.disabled&&!live.action&&live.tree===tree)await commit();
      }).catch(()=>{}).finally(()=>{animation.cancel();clearSwipe();el.style.pointerEvents='';});
    }
    return h('div',{key:row.at,className:'wp-todo-row','data-next':pinned,tabIndex:0,'aria-haspopup':'menu',
      onContextMenu:e=>openMenu(e,row),
      onKeyDown:e=>{if(e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey)openMenu(e,row,true);},
      onPointerDown:e=>{
        if(locked||e.button!==0||e.isPrimary===false||e.target.closest('input,button,a'))return;
        drag.current={id:e.pointerId,row,el:e.currentTarget,x:e.clientX,y:e.clientY};
      },
      onPointerMove:e=>{
        const d=drag.current;
        if(!d||d.el!==e.currentTarget||d.id!==e.pointerId)return;
        const dx=e.clientX-d.x,dy=e.clientY-d.y;
        if(!d.active){
          if(Math.max(Math.abs(dx),Math.abs(dy))<9)return;
          if(Math.abs(dx)<1.5*Math.abs(dy)){drag.current=null;return;}
          d.active=true;d.limit=Math.max(72,d.el.clientWidth*.46);d.el.setPointerCapture?.(d.id);
        }
        const amount=Math.abs(dx),side=dx<0?'left':'right';
        const armed=amount>=d.limit-(d.armed&&d.side===side?12:0);
        if(d.side!==side)d.el.dataset.drag=side;
        if(d.armed!==armed)d.el.dataset.armed=String(armed);
        d.dx=dx;d.armed=armed;d.side=side;
        d.el.style.setProperty('--swipe',84*Math.tanh(amount/84)+'px');
      },
      onPointerUp:finish,onPointerCancel:e=>finish(e,true),onLostPointerCapture:e=>finish(e,true)},
      h('div',{className:'wp-swipe','aria-hidden':true},h(PR.Icon,{name:'trash',size:20}),h(PR.Icon,{name:row.done?'reload':'check',size:20})),
      h('div',{className:'wp-todo-line'},
        h('div',{className:'wp-task','data-done':row.done},
          h('input',{type:'checkbox','aria-label':title,checked:row.done,disabled:locked,onChange:()=>toggleTask(row)}),
          h('span',{className:'wp-task-title'},!numbered&&row.ordinal+'. ',md(title))),
        pinned&&h('span',{className:'wp-pinned',title:t('下次继续','Up next')},h(PR.Icon,{name:'pin',size:15}))),
      !compact&&!(row.done&&filter==='all')&&detail&&h('div',{className:'wp-task-detail'},md(detail)),
      !compact&&!(row.done&&filter==='all')&&!row.node.progress&&h('div',{className:'wp-task-meta'},
        h('button',{className:'wp-task-section',title:clean(row.node.title),onClick:()=>jumpTo(row)},clean(row.node.title),h(PR.Icon,{name:'chevronRight',size:12}))));
  }
  function rows(items){
    return items.map((row,i)=>{
      const stage=!compact&&row.node.progress&&row.node.depth>2&&row.node!==items[i-1]?.node;
      return h(React.Fragment,{key:row.at},
        stage&&h('div',{className:'wp-stage',title:clean(row.node.title)},clean(row.node.title)),
        item(row));
    });
  }
  const openTasks=tasks.filter(v=>!v.done&&v!==tree.nextTask);
  if(tree.nextTask)openTasks.unshift(tree.nextTask);
  const finished=tasks.filter(v=>v.done);
  const selected=menu?.base===text&&menu.row;
  function command(icon,label,fn,off=false){
    return h('button',{type:'button',role:'menuitem','data-action':icon,disabled:disabled||off,onClick:()=>{popup(null);fn();}},h(PR.Icon,{name:icon,size:15}),label);
  }
  return h('div',{className:'wp-todos',ref:panel},
    h('div',{className:'wp-todo-head'},
      h('div',{className:'wp-filters'},[['all',t('全部','All'),tasks.length],['pending',t('待办','Open'),pending],['done',t('已完成','Done'),done]].map(([id,name,n])=>
        h('button',{key:id,'data-filter':id,'aria-pressed':filter===id,onClick:()=>{choose(id);list.current.scrollTop=0;}},name,' ',n))),
      h('button',{className:'wp-fold','aria-pressed':compact,onClick:()=>fold(!compact),
        title:compact?t('展开说明','Details'):t('只看标题','Titles')},
        foldIcon(compact),h('span',null,compact?t('展开说明','Details'):t('只看标题','Titles')))),
    tasks.length>0&&h('progress',{max:tasks.length,value:done,'aria-label':t('任务进度','Progress')}),
    selected&&h('div',{role:'menu',className:'wp-task-menu',style:{left:menu.left,top:menu.top},onBlur:e=>{if(!e.currentTarget.contains(e.relatedTarget))popup(null);}},
      !selected.done&&command('pin',selected===tree.nextTask?t('取消置顶','Unpin'):t('置顶 · 下次继续','Pin as next'),()=>updateTasks(pinTask(text,tree,selected))),
      command('annotate',t('编辑','Edit'),()=>start(selected,'edit'),!!value),
      command('trash',t('删除','Delete'),()=>remove(selected))),
    undo&&undo.after===text&&h('div',{role:'status',className:'wp-undo'},t('已删除待办','Task deleted'),
      h('button',{disabled,onClick:async()=>{if(await updateTasks(undo.before))offer(null);}},t('撤销','Undo'))),
    h('form',{onSubmit:submit,onKeyDown:e=>{
      if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();reset();}
      if(value.trim()&&PR.matchesShortcut(e,'save')){e.stopPropagation();submit(e);}
    }},
      h('div',{className:'wp-todo-line'},
        h('input',{ref:input,type:'text',className:'wp-new-task',value,readOnly:disabled,
          'aria-label':editing?t('编辑待办','Edit task'):t('新增待办','New task'),
          placeholder:t('添加待办…','Add a task…'),onChange:e=>{setValue(e.target.value);setError('');}}),
        h('button',{type:'submit',className:'wp-todo-icon',disabled:disabled||!!changed||!value.trim()||!!(!editing&&stale),
          'aria-label':editing?t('保存待办','Save task'):t('添加待办','Add task')},h(PR.Icon,{name:editing?'check':'plus',size:18}))),
      !editing&&value&&tree.flat.length>0&&h('div',{className:'wp-place'},
        h('button',{type:'button',disabled,'aria-expanded':picker,onClick:()=>pick(!picker)},
          t('添加到 · ','Add to · '),section?clean(section.title):t('写作进度','Writing progress'),h(PR.Icon,{name:'chevronDown',size:14})),
        picker&&h('div',{className:'wp-destinations'},[null,...tree.flat.filter(n=>n.depth>1&&(!n.progress||n.depth>2))].map(n=>
          h('button',{type:'button',key:n?.offset??-1,onClick:()=>{setSection(n);pick(false);}},n?clean(n.title):t('写作进度（默认）','Writing progress (default)'))))),
      editing&&button(t('取消','Cancel'),reset,false,disabled)),
    (error||changed)&&h('div',{role:'alert',className:'wp-error'},error||t('大纲已变化，请取消后重新选择待办。','Outline changed. Cancel and select the task again.'),
      changed&&!editing&&button(t('取消','Cancel'),reset)),
    h('div',{className:'wp-todo-list',ref:list,onScroll:()=>{if(menu)popup(null);}},
      !compact&&progressNotes.length>0&&h('details',{className:'wp-progress-notes'},
        h('summary',null,t('进度说明','Progress notes')),progressNotes.map((v,i)=>h('div',{key:i},md(v)))),
      filter!=='done'&&rows(openTasks),
      filter==='all'&&done>0&&h('details',{className:'wp-completed'},
        h('summary',null,h(PR.Icon,{name:'check',size:15}),t('已完成','Completed'),h('span',null,done),h(PR.Icon,{name:'chevronRight',size:14})),
        finished.map(item)),
      filter==='done'&&rows(finished),
      (!tasks.length||filter==='done'&&!done||filter==='pending'&&!pending)&&h('p',null,
        !tasks.length?t('暂无待办','No tasks'):filter==='done'?t('暂无已完成事项','No completed tasks'):t('全部完成','All done'))));
}
function useFormulas(text,macros){
  const cache=React.useMemo(()=>macros?Object.create(null):PR.chat.state().mathCache,[macros]);
  const [,refresh]=React.useReducer(n=>n+1,0);
  React.useEffect(()=>{
    let live=true;
    const timer=setTimeout(async()=>{
      const all=PR.chat.extractMath(text).filter(x=>!cache[x.key]);
      for(let i=0;live&&i<all.length;i+=100){
        const batch=all.slice(i,i+100);
        try{
          const result=await PR.api.call('renderMath',{items:batch,macros});
          if(!live)return;
          result.items.forEach((item,j)=>{if(item.html)cache[batch[j].key]=item;});
          refresh();
        }catch{return;}
      }
    },200);
    return ()=>{live=false;clearTimeout(timer);};
  },[text,cache,macros]);
  return cache;
}

// The fan follows actual label positions, including wrapped titles and late math layout.
function Branches({children,main}){
  const group=React.useRef(null);
  const [paths,setPaths]=React.useState([]);
  React.useLayoutEffect(()=>{
    const el=group.current;
    const items=Array.from(el.children).slice(1);
    const card=el.previousElementSibling;
    const origin=main?card:card.querySelector('.wp-dot')||card.querySelector('.wp-anchor');
    const measure=()=>{
      const box=el.getBoundingClientRect();
      if(!box.width)return;
      const parent=origin.getBoundingClientRect();
      // Use concentric turns, with the longest branch on the outside.
      // Large outlines share one trunk to keep the gutter narrow.
      const shared=main&&items.length>5;
      const next=items.map((item,i)=>{
        const anchor=item.querySelector('.wp-anchor').getBoundingClientRect();
        const y=anchor.top-box.top+anchor.height/2;
        const x=anchor.left-box.left+anchor.width/2;
        const offset=shared?0:4*(i-(items.length-1)/2);
        const lane=main?12-offset:parent.left-box.left+parent.width/2;
        const radius=Math.min(11,x-lane);
        let d;
        if(main){
          const top=parent.top-box.top+parent.height/2-offset;
          const turn=12+offset;
          d='M '+(parent.left-box.left)+' '+top+' H '+(lane+turn)+' A '+turn+' '+turn+' 0 0 0 '+lane+' '+(top+turn);
        }else{
          d='M '+lane+' '+(parent.bottom-box.top);
        }
        d+=' V '+(y-radius)+' A '+radius+' '+radius+' 0 0 0 '+(lane+radius)+' '+y+' H '+x;
        return {d,color:getComputedStyle(item).getPropertyValue('--accent')};
      });
      // Width changes only move connectors when a title or paragraph reflows.
      setPaths(previous=>previous.length===next.length &&
        next.every(({d,color},i)=>previous[i].d===d && previous[i].color===color)
        ? previous : next);
    };
    const observer=new ResizeObserver(measure);
    observer.observe(el);observer.observe(card);items.forEach(item=>observer.observe(item));
    measure();
    return ()=>observer.disconnect();
  },[children,main]);
  return h('div',{ref:group,className:'wp-fan','data-main':main},
    h('svg',{'aria-hidden':true},paths.map(({d,color},i)=>h('path',{key:i,d,stroke:color}))),children);
}
PR.OutlineBranches=Branches;
PR.useReadingMath=useFormulas;
function motif(){
  return h('svg',{className:'wp-motif',viewBox:'0 0 100 80','aria-hidden':true},
    h('path',{d:'M4 30 96 4 61 77 42 49Z',fill:'#98ceff'}),
    h('path',{d:'M4 30 96 4 32 42Z',fill:'#66aaff'}),
    h('path',{d:'M32 42 96 4 39 69Z',fill:'#385bea'}),
    h('path',{d:'M39 69 42 49 61 50Z',fill:'#8590ff'}),
    h('path',{d:'M42 49 96 4 61 77Z',fill:'#528aff'}));
}
PR.OutlineRules=function OutlineRules({projectRoot}){
  const [info,setInfo]=React.useState(null),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false);
  const [mcp,setMcp]=React.useState(null),[scope,setScope]=React.useState({});
  const [confirm,setConfirm]=React.useState(false);
  const fields=[['saved',t('个人摘录与范文分析','Saved excerpts and analyses')],
    ['library',t('全库已索引的 PDF','All indexed PDFs')],['feedback',t('本工程作者退回意见','Author revisions in this project')],
    ['rules',t('本篇已启用的写作规则','Active project rules')],
    ['preferences',t('已启用的跨论文个人偏好','Active personal preferences')],
    ['requests',t('提交新批注改稿检查请求','Request checks for new annotation drafts')]];
  function update(data){
    setMcp(data);
    setScope(Object.fromEntries(fields.map(([key])=>[key,!!data[key]])));
    setConfirm(false);
  }
  React.useEffect(()=>{
    let live=true;
    PR.api.call('writingOutline',{projectRoot,action:'rules'}).then(v=>{if(live)setInfo(v);},e=>{if(live)setError(e.message);});
    PR.api.call('writingOutline',{projectRoot,action:'mcp'}).then(v=>{if(live)update(v);},e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[projectRoot]);
  async function change(upgrade=false){
    setBusy(true);setError('');
    try{setInfo(await PR.api.call('writingOutline',{projectRoot,action:'setRules',revision:info.revision,enable:upgrade||!info.enabled,upgrade}));}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  async function configure(action,params){
    setBusy(true);setError('');
    try{update(await PR.api.call('writingOutline',{projectRoot,action,...params,confirmed:true,revision:mcp.revision}));}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  async function copy(text){
    const ok=await PR.fx.copyText(text);
    PR.getActions().toast(ok?t('已复制本机配置','Configuration copied'):t('复制失败','Copy failed'),ok?'success':'error');
  }
  const dirty=fields.some(([key])=>!!mcp?.[key]!==scope[key]);
  const managed=mcp?.config==='managed',outdated=mcp?.config==='outdated';
  return h('div',{className:'wp-rules'},
    h('strong',null,t('PA 协作目录','PA task index')),
    h('code',null,projectRoot),
    info&&h('details',null,h('summary',null,t('预览 AGENTS.md 规则','Preview AGENTS.md rules')),h('pre',null,info.rules)),
    info&&h('div',{className:'wp-mcp-actions'},
      info.upgrade&&button(t('升级为精简目录','Upgrade to compact index'),()=>change(true),true,busy),
      button(info.enabled?t('移除 PA 规则','Remove PA rules'):t('将 PA 规则加入 AGENTS.md','Add PA rules to AGENTS.md'),()=>change(),false,busy)),
    h('strong',{className:'wp-mcp-title'},t('本机检索 · MCP','Local retrieval · MCP'),mcp?.enabled&&t('　已授权','　Authorized'),h(PR.GuideLink,{to:'outline.mcp'})),
    h('div',null,t('默认只查本工程已索引的参考文献。外部工具可能将结果发给模型。','Only indexed project references by default. External tools may send results to models.')),
    mcp&&h('div',{className:'wp-mcp-scope'},fields.map(([key,label])=>h('label',{key},
      h('input',{type:'checkbox',checked:!!scope[key],disabled:busy||confirm,onChange:e=>setScope({...scope,[key]:e.target.checked})}),label))),
    scope.requests&&h('div',null,t('请在「帮我查 → 自动检查」开启时选择「仅 MCP 指定的新改稿」。复核可能收费，外部工具看不到检查结果。',
      'In Check drafts, choose MCP requests only when enabling automatic checks. Charges may apply. No results return through MCP.')),
    mcp&&h('div',{className:'wp-mcp-actions'},
      (!mcp.enabled||dirty)&&button(mcp.enabled?t('保存授权范围','Save scope'):t('授权本工程','Authorize project'),
        ()=>configure('setMcp',{enable:true,...scope}),true,busy||confirm),
      mcp.enabled&&button(managed?t('关闭并移除本工具创建的配置','Disable and remove managed config'):t('关闭授权','Revoke access'),
        ()=>configure('setMcp',{enable:false,removeConfig:managed}),false,busy||confirm)),
    mcp?.enabled&&h(React.Fragment,null,
      h('div',null,outdated?t('本工程 Codex 配置指向旧版 PaperThink。','This project still points to an earlier PaperThink release.'):
        managed?t('已写入本工程 Codex 配置。','Project Codex config installed.'):mcp.config==='custom'?
        t('已有 Codex 配置，请复制后合并。','Existing Codex config. Copy and merge manually.'):t('选择外部工具的接入方式。','Connect an external agent.'),
        t('在受信任的工程中启动新会话。配置仅供本机使用，请勿提交。','Start a new session in a trusted project. Keep the configuration local.')),
      confirm&&h('div',null,outdated?t('仅更新本工程 .codex/config.toml 中的 PaperThink 启动路径。','Only update the PaperThink launch paths in this project’s .codex/config.toml.'):t('在工程中新建 .codex/config.toml，允许 Codex 启动已授权的本机工具。','Create .codex/config.toml to launch authorized local tools from Codex.')),
      h('div',{className:'wp-mcp-actions'},
        outdated&&button(confirm?t('确认更新','Confirm update'):t('更新 Codex 路径','Update Codex paths'),
          ()=>confirm?configure('codexMcp',{install:true,upgrade:true,previousId:mcp.previousId}):setConfirm(true),true,busy||dirty),
        mcp.config==='absent'&&button(confirm?t('确认新建','Confirm creation'):t('接入 Codex','Connect Codex'),
          ()=>confirm?configure('codexMcp',{install:true}):setConfirm(true),true,busy||dirty),
        confirm?button(t('取消','Cancel'),()=>setConfirm(false),false,busy):button(t('复制 Codex 配置','Copy Codex config'),()=>copy(mcp.codex)),
        !confirm&&button(t('复制 MCP JSON','Copy MCP JSON'),()=>copy(mcp.json)))),
    error&&h('div',{role:'alert'},error));
};

function ExternalPlan({projectRoot,disabled,actions}){
  const [error,setError]=React.useState(''),[fallback,setFallback]=React.useState('');
  const [task,setTask]=React.useState(0);
  const tasks=[t('整理写作大纲','Organize outline'),t('从正文起草','Draft from manuscript'),t('更新写作进度','Update progress')];
  const requests=['根据我本次提供的思路，补充各节目标、依据和衔接。','先读取正文主文件和分章，按真实结构起草大纲，保留已有规划并指出差异。','对照现有正文和已有大纲，更新写作进度，记录已完成、进行中、未解决的问题及下一步。'];
  async function copy(){
    setError('');setFallback('');
    const sep=projectRoot.includes('\\')?'\\':'/';
    const base=projectRoot.replace(/[\\/]+$/,'')+sep+'.paperthink'+sep;
    const prompt='按 PA '+tasks[task]+'。读「'+base+'AI_OUTLINE_GUIDE.md」和已有大纲。'+requests[task]+
      '只写同目录 outline.md。保留勾选状态与 <!-- paperthink:next -->，完成该项才移除。新待办用「- [ ] **标题** 说明」。';
    try{
      await PR.api.call('writingOutline',{projectRoot,action:'guide'});
      if(await PR.fx.copyText(prompt))actions.toast(t('已复制大纲提示词','Outline prompt copied'),'success');
      else setFallback(prompt);
    }catch(e){setError(e.message);}
  }
  return h('div',{className:'wp-external'},
    h('strong',null,'Codex · Antigravity'),
    h('select',{value:task,'aria-label':t('协作任务','Task'),onChange:e=>{setTask(Number(e.target.value));setFallback('');}},
      tasks.map((name,i)=>h('option',{value:i,key:i},name))),
    button(t('复制大纲提示词','Copy outline prompt'),copy,true,disabled),
    h('small',null,disabled?t('请先保存或放弃草稿。','Save or discard your draft first.'):t('复制时在工程内创建协作指南。外部工具直接写入大纲，请先保存工作。','Copying creates a local guide. External tools edit the file directly.')),
    fallback&&h('textarea',{readOnly:true,value:fallback,onFocus:e=>e.target.select()}),
    error&&h('div',{role:'alert'},error),
    h('details',null,h('summary',null,t('为此工程启用 PA 简短指令','Project PA shortcuts')),h(PR.OutlineRules,{projectRoot})));
}

function OutlineHistory({projectRoot,file,close,restore}){
  const [entries,list]=React.useState(null),[id,select]=React.useState('');
  const [preview,show]=React.useState(null),[error,fail]=React.useState('');
  const [current,compare]=React.useState(false);
  React.useEffect(()=>{
    let live=true;
    PR.api.call('writingOutline',{projectRoot,action:'history'}).then(({entries})=>{
      if(live){list(entries);select(entries[0]?.id||'');}
    }).catch(e=>{if(live)fail(e.message);});
    return ()=>{live=false;};
  },[projectRoot]);
  React.useEffect(()=>{
    if(!id)return;
    let live=true;
    fail('');compare(false);
    PR.api.call('writingOutline',{projectRoot,action:'previewHistory',id}).then(({text})=>{
      if(live)show({id,text});
    }).catch(e=>{if(live)fail(e.message);});
    return ()=>{live=false;};
  },[projectRoot,id]);
  const ready=preview?.id===id;
  const stats=React.useMemo(()=>{
    if(!ready)return null;
    const progress=text=>{
      const {tasks}=parse(text);
      return tasks.filter(x=>x.done).length+'/'+tasks.length;
    };
    return progress(file.text)+' → '+progress(preview.text);
  },[ready,file.text,preview]);
  return h('section',{className:'wp-history',onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();close();}}},
    h('div',{className:'wp-history-head'},h('b',null,t('大纲版本历史','Outline history')),
      h(PR.IconButton,{icon:'close',title:t('返回','Back'),onClick:close})),
    entries?.length>0&&h('select',{value:id,'aria-label':t('选择历史版本','Select version'),onChange:e=>select(e.target.value)},
      entries.map(({id,time},i)=>h('option',{key:id,value:id},new Date(time).toLocaleString(PR.lang==='en'?'en-US':'zh-CN',{hour12:false})+(i===0?t(' · 最近',' · Latest'):'')))),
    error?h('small',{role:'alert'},error):entries?.length===0?
      h('small',null,t('还没有历史版本。下次保存更改时，会在本机保留修改前的内容。','Previous versions will appear here after you save changes.')):
      !ready?h(PR.Spinner):h(React.Fragment,null,
        h('div',{className:'wp-views'},[false,true].map(v=>h('button',{key:String(v),'aria-pressed':current===v,onClick:()=>compare(v)},
          v?t('当前版本','Current'):t('历史版本','Previous')))),
        h('pre',{key:id+current},(current?file.text:preview.text)||t('（空文件）','(Empty file)')),
        h('small',null,t('待办完成数 · 当前 → 历史','Tasks · Current → Previous')+'　'+stats),
        button(file.text===preview.text?t('与当前版本相同','Same as current'):t('载入为草稿','Load as draft'),
          ()=>restore(preview.text),true,current||file.text===preview.text),
        h('small',null,t('包含大纲和待办，保存后才会替换当前文件。','Includes tasks. Only Save replaces the file.'))));
}

// Preserve unsaved work when navigating home or switching projects in this session.
const drafts=new Map();
PR.WritingPlan=function WritingPlan({state,actions,active,tasksOpen,showOutline}){
  const [history,openHistory]=React.useState(false);
  React.useEffect(()=>{if(!active||tasksOpen)openHistory(false);},[active,tasksOpen]);
  const [external,setExternal]=React.useState(false);
  const [proposal,setProposal]=React.useState(false);
  const [original,setOriginal]=React.useState(false);
  const projectRoot=state.project.root;
  const [file,setFile]=React.useState(null),[draft,setDraft]=React.useState('');
  const [mode,setMode]=React.useState(''),[error,setError]=React.useState('');
  const style=PR.useOutlineStyle();
  const [busy,setBusy]=React.useState(false),[confirm,setConfirm]=React.useState('');
  const [collapsed,setCollapsed]=React.useState([]),[compact,setCompact]=React.useState(false);
  const [focus,setFocus]=React.useState(null);
  const [selected,setSelected]=React.useState(null);
  const editor=React.useRef(null),picker=React.useRef(null);
  const text=original?file?.text||'':draft;
  const tree=React.useMemo(()=>parse(text),[text]);
  const focused=tree.flat.find(n=>!n.progress&&n.offset===focus?.offset&&n.title===focus.title);
  const previewRef=React.useRef(null);
  function explore(node){
    setSelected(node);
    setFocus(node?{offset:node.offset,title:node.title}:null);
    if(node){
      remember(node);
      const ancestors=[-1,node.offset];
      let depth=node.depth;
      for(let i=tree.flat.indexOf(node)-1;i>=0;i--){
        const parent=tree.flat[i];
        if(parent.depth<depth){ancestors.push(parent.offset);depth=parent.depth;}
      }
      setCollapsed(old=>old.filter(offset=>!ancestors.includes(offset)));
    }
    requestAnimationFrame(()=>{
      const el=previewRef.current;
      if(!el)return;
      el.scrollTop=0;
      if(!node&&focused)el.querySelector('[data-offset="'+focused.offset+'"]')?.scrollIntoView?.({block:'nearest'});
    });
  }
  const dirty=!!file&&draft!==file.text;
  const key='paperthink.outline.resume.'+projectRoot;
  const [resume,setResume]=React.useState(()=>{try{return localStorage.getItem(key)||'';}catch{return '';}});
  const [position,setPosition]=React.useState(()=>{try{return Number(localStorage.getItem(key+'.offset'));}catch{return -1;}});
  const current=tree.flat.find(n=>!n.progress&&n.title===resume&&n.offset===position)||tree.flat.find(n=>!n.progress&&n.title===resume);
  const [introHidden,hideIntro]=React.useState(()=>{try{return localStorage.getItem(key+'.intro')==='hidden';}catch{return false;}});
  const sections=state.doc?.sections||[];
  const macros=React.useMemo(()=>({
    ...Object.fromEntries(['Ker','rank','Rank','diag','tr','span','col','Range','Null'].map(name=>
      [name,{nargs:0,body:'\\operatorname{'+name+'}'}])),
    ...state.doc?.mathMacros
  }),[projectRoot,state.doc?.mathMacros]);
  const resumeTitle=tree.nextTask&&taskParts(tree.nextTask.label)[0];
  const cache=useFormulas(active?text:resumeTitle||'',macros);
  const md=value=>h('div',{className:'prfx-chat-md wp-md'},PR.chat.renderAnswerBlocks(value,null,cache));
  const inline=value=>h('span',{className:'prfx-chat-md wp-md'},PR.chat.renderInlineMarkdown(value,cache));
  async function load(){
    setBusy(true);setError('');setConfirm('');
    try{
      const data=await PR.api.call('writingOutline',{action:'load',projectRoot});
      PR.chat.detachPlan(projectRoot);
      const cached=drafts.get(projectRoot);
      setFile(cached?.file||data);setDraft(cached?.draft??data.text);setProposal(!!cached?.proposal);setOriginal(false);setCollapsed([]);setFocus(null);setSelected(null);
      if(cached && cached.file.revision!==data.revision)setError(t('文件已变化，请先复制草稿再重新加载。','File changed. Copy the draft before reloading.'));
    }catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  React.useEffect(()=>{
    if(!file&&!busy)load();
    if(!active)PR.chat.detachPlan(projectRoot);
  },[active]);
  // Refresh on focus and tab changes. Only poll while the plan or its tasks are visible.
  React.useLayoutEffect(()=>{
    if(!file||busy)return;
    let live=true,pending=false;
    async function check(){
      if(!live||pending||document.hidden)return;
      pending=true;
      try{
        const data=await PR.api.call('writingOutline',{projectRoot,action:'poll',revision:file.revision});
        if(!live||data.unchanged)return;
        PR.chat.detachPlan(projectRoot);
        if(dirty){
          setError(t('外部大纲已更新，当前草稿已保留。请先复制草稿，再重新加载。','External changes detected. Copy your draft before reloading.'));
          return;
        }
        openHistory(false);setFile(data);setDraft(data.text);setError('');setCollapsed([]);setConfirm('');
        if(active)actions.toast(t('已同步外部大纲','Outline refreshed'),'success');
      }catch(e){if(live)setError(e.message);}
      finally{pending=false;}
    }
    if(active&&!dirty)check();
    const timer=active?setInterval(check,2500):null;
    window.addEventListener('focus',check);
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('focus',check);};
  },[active,file,busy,dirty,projectRoot]);
  React.useEffect(()=>{
    const open=()=>setMode('edit');
    window.addEventListener('wp-edit',open);
    return ()=>window.removeEventListener('wp-edit',open);
  },[projectRoot]);
  React.useEffect(()=>{
    return PR.fx.on('outline-proposal',data=>{
      if(data.projectRoot!==projectRoot)return;
      if(busy||!file||dirty||data.text!==draft||data.revision!==file.revision){
        actions.toast(t('大纲已经变化，请基于最新版重新生成','Outline changed. Generate again.'),'error');return;
      }
      const next=data.content.trim().replace(/^\x60{3}(?:md|markdown)?\s*\n([\s\S]*)\n\x60{3}$/i,'$1').trim();
      if(!/^#{1,6}\s+\S/m.test(next)||next===draft){
        actions.toast(t('回复没有新的 Markdown 大纲','No new Markdown outline found'),'error');return;
      }
      setDraft(next);setProposal(true);setOriginal(false);setCollapsed([]);setFocus(null);setSelected(null);setMode('');setCompact(false);setConfirm('');
      PR.fx.emit('outline-show',projectRoot);
    });
  },[file,busy,draft,projectRoot]);
  React.useEffect(()=>{
    if(!file)return;
    if(!dirty){drafts.delete(projectRoot);return;}
    PR.chat.detachPlan(projectRoot);
    drafts.set(projectRoot,{file,draft,proposal});
    function guard(e){e.preventDefault();e.returnValue='';}
    window.addEventListener('beforeunload',guard);
    return ()=>window.removeEventListener('beforeunload',guard);
  },[dirty,draft,file,proposal,projectRoot]);
  async function save(value,fromTask=false){
    if(busy||!file)return;
    setBusy(true);setError('');
    try{
      const cursor=editor.current?.selectionStart;
      const result=await PR.api.call('writingOutline',{action:'save',projectRoot,text:value,revision:file.revision});
      if(cursor!=null)remember(tree.flat.findLast(n=>n.offset<=cursor));
      drafts.delete(projectRoot);
      PR.chat.refreshPlan(projectRoot,value,result.revision);
      setFile({text:value,revision:result.revision});setDraft(value);setProposal(false);setOriginal(false);setConfirm('');
      if(result.historyWarning)setError(t('保存成功，但本机版本历史写入失败。上一个版本仍保存在 outline.md.bak。','Saved. Local history failed. The previous version remains in outline.md.bak.'));
      else if(!fromTask)actions.toast(t('写作大纲已保存','Outline saved'),'success');
      return true;
    }catch(e){PR.chat.detachPlan(projectRoot);setError(e.message);}
    finally{setBusy(false);}
  }
  function remember(node){
    if(!node)return;
    setResume(node.title);setPosition(node.offset);
    try{localStorage.setItem(key,node.title);localStorage.setItem(key+'.offset',String(node.offset));}catch{}
  }
  function locate(node){
    remember(node);
    setMode('edit');
    requestAnimationFrame(()=>{
      const el=editor.current;
      if(!el)return;
      el.focus();el.setSelectionRange(node.offset,node.offset);
      const mirror=document.createElement('div');
      mirror.style.cssText='position:absolute;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;';
      const style=getComputedStyle(el);
      mirror.style.font=style.font;mirror.style.lineHeight=style.lineHeight;
      mirror.style.width=(el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight))+'px';
      mirror.textContent=el.value.slice(0,node.offset);
      el.parentNode.append(mirror);el.scrollTop=Math.max(0,mirror.offsetHeight-36);mirror.remove();
    });
  }
  async function updateTasks(next){
    if(busy||original||!file)return false;
    if(dirty){setDraft(next);return true;}
    return save(next,true);
  }
  function toggleTask(line){
    const next=text.slice(0,line.at)+(line.done?' ':'x')+text.slice(line.at+1);
    return updateTasks(line.marked?next.slice(0,line.labelEnd)+next.slice(line.labelEnd+nextMarker.length):next);
  }
  function renderNode(node,depth=0,branch=0){
    const intro=node.depth===1&&tree.roots[0]===node;
    const folded=!compact&&(intro?introHidden:collapsed.includes(node.offset));
    function toggle(){
      if(!intro)return setCollapsed(folded?collapsed.filter(n=>n!==node.offset):[...collapsed,node.offset]);
      hideIntro(!folded);
      try{localStorage.setItem(key+'.intro',folded?'shown':'hidden');}catch{}
    }
    const content=compact?[]:node.lines.map((line,i)=>typeof line==='string'&&line.trim()&&h('div',{key:i},md(line)));
    const root=depth===0&&(focused||tree.roots.length===1||node.virtual);
    const chapter=!root&&depth===(focused||tree.roots.length===1||style==='map'?1:0)&&!/^(?:\d+(\.\d+)+\b|第[一二三四五六七八九十百零〇\d]+[章篇节])/.test(node.title);
    const match=chapter&&/^(\d{1,3})[、.]?\s+(.+)$/.exec(node.title);
    const number=String(match?match[1]:branch+1).padStart(2,'0');
    const canFold=!compact&&((!intro&&node.children.length>0)||content.some(Boolean));
    const zoom=t('聚焦此节','Focus section');
    const children=(intro||!folded)&&node.children.map((n,i)=>renderNode(n,depth+1,root?i:branch));
    return h('div',{className:'wp-node',key:node.offset,'data-offset':node.offset,'data-root':!!root,'data-chapter':chapter,'data-branch':branch%4},
      h('div',{className:'wp-card','data-current':node===selected},
        root&&style!=='map'&&motif(),
        h('div',{className:'wp-row'},
          !root&&h('button',{className:'wp-anchor',title:zoom,'aria-label':zoom+' · '+node.title,onClick:()=>explore(node)},
            chapter?number:h('span',{className:'wp-dot'})),
          h(compact||intro&&!canFold?'div':'button',{className:'wp-title','aria-expanded':canFold?!folded:undefined,
            title:intro&&canFold?(folded?t('展开核心主轴','Show overview'):t('收起核心主轴','Hide overview')):undefined,
            onClick:compact?undefined:intro?(canFold?toggle:undefined):canFold?()=>{setSelected(node===selected?null:node);toggle();}:()=>explore(node)},
            md(match?match[2]:node.title),
            canFold&&h('svg',{className:'wp-arrow',viewBox:'0 0 16 16','aria-hidden':true},h('path',{d:'M4 6l4 4 4-4'})))),
        !folded&&!compact&&content.some(Boolean)&&h('div',{className:'wp-copy'},content)),
      children?.length>0&&(style==='map'?h(Branches,{main:!!root},children):h('div',{className:'wp-branch'},children)));
  }
  function toc(nodes,level=1){
    return nodes.map(s=>'#'.repeat(Math.min(level,6))+' '+s.title+'\n\n'+toc(s.children||[],level+1)).join('');
  }
  function jump(s){

    if(state.prefs.focusMode)actions.setFocusSection(s.id);
    else PR.appContext?.scrollToSection(s.id);
  }
  function directory(nodes){
    return nodes.map(s=>h('div',{key:s.id,className:'wp-section'},
      h('button',{onClick:()=>jump(s)},h('small',null,s.number),' ',s.title),
      directory(s.children||[])));
  }
  function ask(){
    if(text.length>24000){setError(t('AI 整理支持 24000 字以内的大纲','AI supports up to 24000 characters.'));return;}
    PR.chat.plan({projectRoot,text,revision:file.revision,headings:toc(sections).slice(0,4000)});
  }
  const done=tree.tasks.filter(v=>v.done).length;
  const nextTask=tree.nextTask;
  function resumeTask(){
    if(!nextTask)return;
    if(nextTask.node.progress){showOutline(true);return;}
    showOutline();setMode('');setCompact(false);explore(nextTask.node);
    const match=manuscriptSection(sections,nextTask.node.title);
    requestAnimationFrame(()=>{
      if(match)jump(match);
    });
  }
  const resumeLink=!active&&nextTask&&h('button',{className:'wp-resume-task',type:'button',
    title:nextTask.node.title+' · '+nextTask.label,onClick:resumeTask},
    h(PR.Icon,{name:'pin',size:16}),
    h('span',null,h('small',null,t('下次继续','Up next')),h('strong',null,inline(resumeTitle))),
    h(PR.Icon,{name:'chevronRight',size:15}));
  const summary=current&&h('div',{className:'wp-summary'},
    h('button',{title:t('聚焦此节','Focus section'),onClick:()=>explore(current)},t('继续 · ','Resume · '),current.title));
  const preview=active&&!tasksOpen&&mode!=='edit'&&h('div',{ref:previewRef,className:'wp-preview'+(style==='map'?' wp-map':'')},
    tree.roots.length?(focused?renderNode(focused):
      style==='map'&&tree.roots.length>1?renderNode({title:t('写作大纲','Writing outline'),offset:-1,virtual:true,lines:[],children:tree.roots}):
      tree.roots.map((n,i)=>renderNode(n,0,i))):
    h('div',{className:'wp-empty'},h('strong',null,t('从研究问题开始','Start with a question')),
      h('p',null,t('在右侧告诉 AI 你的研究目标，或沿用现有章节。','Describe your goal in chat or start from existing sections.')),
      sections.length>0&&button(t('从正文目录起草','Use headings'),()=>setDraft(toc(sections)+draft)),
      button(t('导入或编辑 Markdown','Import or edit Markdown'),()=>setMode('edit'))));
  const feedback=error&&h('div',{role:'alert',className:'wp-error'},error,
    button(t('重新加载','Reload'),()=>dirty?setConfirm('load'):load(),false,busy));
  const example=t('# 研究问题\n> **核心主轴**：本文要解决什么问题？\n\n## 方法\n定义误差 $e(t)$，说明成立条件。\n\n## 写作进度\n- [ ] 核对假设','# Research question\n> **Core argument**: State the research goal.\n\n## Method\nDefine $e(t)$.\n\n## Writing progress\n- [ ] Check assumptions');
  function insert(kind){
    const el=editor.current;
    const {selectionStart:a,selectionEnd:b}=el;
    const active=tree.flat.findLast(n=>n.offset<=a);
    const depth=Math.max(1,Math.min(6,(active?.depth||0)+(kind==='child'?1:0)));
    const prefix=kind==='math'?'$':(a&&draft[a-1]!=='\n'?'\n':'')+(kind==='task'?'- [ ] ':'#'.repeat(depth)+' ');
    const value=draft.slice(a,b)||(kind==='math'?'x(t)':kind==='task'?t('待完成事项','Task'):t('章节标题','Heading'));
    const end=kind==='math'?'$':'\n';
    el.focus();
    el.setRangeText(prefix+value+end,a,b,'end');
    setDraft(el.value);
    el.setSelectionRange(a+prefix.length,a+prefix.length+value.length);
  }
  const source=h('div',{className:'wp-source'},
    h('div',{className:'wp-tools'},
      !text.trim()&&sections.length>0&&button(t('从正文目录起草','Use headings'),()=>setDraft(toc(sections))),
      !text.trim()&&button(t('使用示例','Example'),()=>setDraft(example)),
      !text.trim()&&button(t('导入 MD','Import MD'),()=>picker.current.click(),false,busy||!file),
      [['heading',t('标题','Heading')],['child',t('子标题','Subheading')],['task',t('待办','Task')],['math',t('公式','Math')]].map(([kind,name])=>
        h(PR.Button,{key:kind,size:'sm',disabled:busy||!file,onClick:()=>insert(kind)},name)),
      h('input',{ref:picker,hidden:true,type:'file',accept:'.md,.markdown',onChange:async e=>{
        const item=e.target.files[0];if(!item)return;
        e.target.value='';
        if(item.size>1048576)return setError(t('文件超过 1 MB','File exceeds 1 MB'));
        setBusy(true);
        try{setDraft(new TextDecoder('utf8',{fatal:true}).decode(await item.arrayBuffer()).replace(/\r\n?/g,'\n'));}
        catch{setError(t('请使用 UTF-8 文件','Use UTF-8'));}
        finally{setBusy(false);}
      }})),
    h('textarea',{ref:editor,value:draft,readOnly:busy||!file,placeholder:example,spellCheck:false,'aria-label':'Markdown',
      onChange:e=>setDraft(e.target.value)}));
  const views=[['',t('大纲','Plan')],['compare',t('对照','Compare')],['edit',t('源码','MD')]];
  return h(React.Fragment,null,resumeLink,h('div',{className:'wp-panel','data-view':tasksOpen?'tasks':mode,hidden:!active,'data-prfx-ignore-selection':'1',onKeyDown:e=>{
    if(PR.matchesShortcut(e,'save')){e.preventDefault();e.stopPropagation();if(!original&&dirty&&!confirm)save(draft);}
  }},
    history&&active&&!tasksOpen&&!dirty&&file&&!busy?h(OutlineHistory,{projectRoot,file,close:()=>openHistory(false),
      restore:value=>{
        openHistory(false);setDraft(value);setOriginal(false);setProposal(false);setMode('edit');
        setConfirm('');setError('');setFocus(null);setSelected(null);setCollapsed([]);
        PR.chat.detachPlan(projectRoot);
      }}):h(React.Fragment,null,
    !tasksOpen&&h('div',{className:'wp-viewbar'},
      h('div',{className:'wp-views'},views.map(([id,name])=>h('button',{key:id,'aria-pressed':mode===id,
        title:id==='compare'?t('与正文目录并排查看，可拖宽左栏','Compare with contents'):name,
        disabled:id==='compare'&&!sections.length,onClick:()=>{setMode(id);if(id==='edit')setOriginal(false);}},name))),
      mode!=='edit'&&text&&h('button',{className:'wp-outline-fold','aria-pressed':compact,
        title:compact?t('恢复大纲详情','Restore details'):t('收起全部说明，保留各级标题','Show all headings without descriptions'),
        onClick:()=>{setCompact(!compact);setFocus(null);setSelected(null);if(previewRef.current)previewRef.current.scrollTop=0;}},
        foldIcon(compact),
        h('span',null,compact?t('显示详情','Details'):t('只看标题','Headings')))),
    feedback,
    !tasksOpen&&mode!=='edit'&&focused&&h('div',{className:'wp-back'},
      h('button',{onClick:()=>explore(null)},t('‹  全篇大纲','‹  Full outline')),
      !original&&h('button',{onClick:()=>locate(focused)},t('编辑此节','Edit section'))),
    file&&external&&h(ExternalPlan,{projectRoot,disabled:busy||dirty,actions}),
    file&&h('div',{className:'wp-actions'},
      h('button',{'aria-expanded':external,onClick:()=>setExternal(!external),title:t('复制大纲提示词或设置 PA 协作','Copy prompt or configure PA')},t('外部 AI','Agents')),
      h('button',{className:'wp-ai',title:dirty?t('先保存大纲再交给 AI','Save before sending'):t('将大纲与正文目录附到右侧对话','Attach outline and headings'),onClick:ask,disabled:busy||dirty},h(PR.Icon,{name:'manuscript',size:16}),t('AI 整理','AI outline')),
      h(PR.GuideLink,{to:external?'outline.agents':tasksOpen?(nextTask?'outline.resume':'outline.tasks'):mode==='edit'?'outline.create':'outline.views'}),
      !tasksOpen&&h('button',{className:'wp-history-open',onClick:()=>openHistory(true),disabled:busy||dirty,
        title:dirty?t('先保存或放弃草稿再查看历史','Save or discard your draft first'):t('大纲版本历史','Outline history')},
        h(PR.Icon,{name:'clock',size:15})),
      !dirty&&h('button',{onClick:load,disabled:busy,title:t('重新读取文件','Reload')},h(PR.Icon,{name:'reload',size:15}))),
    dirty&&h('div',{className:'wp-tools wp-save'},
      h('small',null,proposal?t('AI 建议 · 尚未保存','AI draft'):t('未保存','Unsaved')),
      proposal&&button(original?t('看建议','Draft'):t('看原稿','Original'),()=>{setMode('');setOriginal(!original);}),
      button(t('放弃','Discard'),()=>setConfirm('discard'),false,busy),
      button(proposal?t('采纳并保存','Accept'):t('保存','Save'),()=>save(draft),true,busy||original)),
    confirm&&h('div',{className:'wp-tools',role:'alert'},t('放弃未保存的更改？','Discard unsaved changes?'),
      button(t('取消','Cancel'),()=>setConfirm('')),
      button(t('确认','Confirm'),()=>{if(confirm==='load'){drafts.delete(projectRoot);load();}else{setConfirm('');setDraft(file.text);setOriginal(false);setProposal(false);}})),
    file&&h(TaskList,{tree,text,md:inline,done,visible:tasksOpen,disabled:busy||original,updateTasks,toggleTask,
      jumpTo:row=>{if(row===nextTask)return resumeTask();showOutline();setMode('');setCompact(false);explore(row.node);}}),
    !active?null:!file?(!error&&h(PR.Spinner)):tasksOpen?null:mode==='edit'?source:h(React.Fragment,null,
      mode==='compare'?h('div',{className:'wp-compare'},h('div',null,h('small',null,t('规划','Plan')),preview),
        h('div',null,h('small',null,PR.t('toc.title')),h('div',{className:'wp-directory'},directory(sections)))):preview,!focused&&!compact&&summary))));
};
