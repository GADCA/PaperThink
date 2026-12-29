// Draft selections live only in this window. No storage, clipboard or writer
// access until the author confirms the exact texts returned by the host.
const fx=PR.fx;
const t=(zh,en)=>PR.lang==='en'?en:zh;
const queues=new Map();
const keyOf=fctx=>JSON.stringify([fx.projectRoot(fctx),fx.relPath(fctx)]);
const btn=(label,onClick,disabled=false,primary=false)=>h(PR.Button,{
  type:'button',size:'sm',variant:primary?'primary':'ghost',onClick,disabled,
},label);
function update(key,rows) {
  if (rows.length) queues.set(key,rows);
  else queues.delete(key);
  fx.emit('check-list');
}
fx.on('check-cleared',root=>{
  for (const key of queues.keys()) if (JSON.parse(key)[0]===root) update(key,[]);
});
PR.removeCheckRow=(fctx,id)=>{
  const key=keyOf(fctx), list=queues.get(key);
  if (list?.some(x=>x.id===id)) update(key,list.filter(x=>x.id!==id));
};

PR.AddCheckRow=function AddCheckRow({fctx,params,report,selected,attached,disabled}) {
  fx.useSignal('check-list');
  const key=keyOf(fctx), list=queues.get(key)||[];
  const {id,proposalVersion,model,locale}=params;
  const previous=list.find(row=>row.id===id);
  const same=previous?.report===report.id && JSON.stringify(previous.selected)===JSON.stringify(selected);
  function add() {
    const entry={id,proposalVersion,model,locale,report:report.id,expires:report.expires,
      local:!!report.local,withContext:!!report.withContext,paragraph:!!report.flow,bridge:!!report.flow?.bridge,termChoice:attached||undefined,selected};
    update(key,previous?list.map(x=>x===previous?entry:x):[...list,entry]);
    fx.toastFor(fctx,t('已暂存到目录下的转交清单，尚未共享','Saved in the contents pane. Still private.'),'info');
  }
  return same ? btn(t('移出清单','Remove from list'),()=>PR.removeCheckRow(fctx,id),disabled) :
    btn(previous?t('更新清单','Update list'):t('加入转交清单','Add to list'),add,
      disabled||!selected.length||selected.some(x=>!x.text)||(!previous&&list.length>=100));
};

PR.CheckListLink=function CheckListLink({fctx}) {
  fx.useSignal('check-list');
  const key=keyOf(fctx),count=queues.get(key)?.length;
  return count?h('button',{type:'button',className:'pt-batch-link',onClick:()=>fx.emit('check-list-open',key)},
    h('strong',null,t('转交清单','Review list')+' · '+count),h('span',null,t('预览','Preview')+' ›')):null;
};

PR.CheckList=function CheckList({fctx,refresh,prompt}) {
  fx.useSignal('check-list');
  fx.useSignal('annotations');
  const key=keyOf(fctx),list=queues.get(key)||[];
  const [open,setOpen]=React.useState(false);
  const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState('');
  const [preview,setPreview]=React.useState(null);
  const [receipt,setReceipt]=React.useState(null);
  const live=React.useRef(false);
  const close=()=>{setPreview(null);setReceipt(null);setError('');setOpen(false);};
  React.useEffect(()=>{
    live.current=true;
    const off=fx.on('check-list-open',id=>{if(id===key)setOpen(true);});
    const clear=fx.on('check-cleared',root=>{if(root===fx.projectRoot(fctx))close();});
    return ()=>{live.current=false;off();clear();};
  },[key]);
  if (!open) return null;
  const records=new Map(fx.annotationsOf(fctx).map(row=>[row.id,row]));
  const outdated=row=>{
    const a=records.get(row.id);
    return row.expires<=Date.now()||row.locale!==PR.lang||!a||a.status!=='replied'||
      a.proposalVersion!==row.proposalVersion||a.patchIssue||a.anchorState==='unresolved';
  };
  const active=list.filter(row=>row.included!==false);
  const invalid=active.some(row=>outdated(row)||row.selected.some(p=>!p.text.trim()));
  function change(row,patch) {
    setPreview(null);setError('');
    const next=patch?list.map(x=>x===row?{...row,...patch}:x):list.filter(x=>x!==row);
    update(key,next);
    if (!next.length) close();
  }
  async function send() {
    if (busy||invalid||!active.length||preview&&preview.list!==list) return;
    setBusy(true);setError('');
    const rows=active.map(({expires,included,locale,...row})=>row);
    try {
      const data=await PR.api.call('writingCheck',{projectRoot:fx.projectRoot(fctx),relPath:fx.relPath(fctx),
        locale:PR.lang,op:preview?'batchDeliver':'batchPreview',rows,
        ticket:preview?.ticket,confirmed:!!preview},{timeout:90000});
      if (!live.current||queues.get(key)!==list) return;
      if (!preview) {setPreview({...data,list});return;}
      if (!data.delivered) throw Error(t('未确认写入，请刷新后重试','Write not confirmed. Refresh and retry.'));
      setReceipt(rows);setPreview(null);
      update(key,list.filter(row=>!active.includes(row)));
      await refresh(fctx,true);
    } catch(e) {
      if (live.current) {setError(fx.errorText(e));setPreview(null);}
    } finally {if(live.current)setBusy(false);}
  }
  async function copy() {
    const text=prompt(fctx)+'\n'+t('本轮仅处理以下文稿和批注，逐条核对 id 和 checkDelivery.id，已变化的跳过。其他批注不动。',
      'Only process the following document and annotations. Match both id and checkDelivery.id. Skip changed or unrelated items.')+
      '\n'+JSON.stringify({relPath:fx.relPath(fctx),items:receipt.map(r=>({id:r.id,'checkDelivery.id':r.report}))});
    const ok=await fx.copyText(text);
    fx.toastFor(fctx,ok?PR.tf('fx.aiPromptCopied'):PR.tf('fx.copyFailed'),ok?'success':'error');
  }
  const shown=preview?active:list;
  const count=active.reduce((n,row)=>n+row.selected.length,0);
  const title=t('转交清单','Review list');
  return h(PR.Modal,{open:true,width:660,title,guide:'review.check',className:'pt-batch',closeOnMask:false,
    onClose:busy?null:close,footer:h('div',{className:'pt-batch-foot'},
      receipt?btn(t('完成','Done'),close):btn(preview?t('返回编辑','Back'):t('稍后处理','Later'),
        preview?()=>setPreview(null):close,busy),
      receipt?btn(t('复制本批审稿提示词','Copy batch prompt'),copy,false,true):
        btn(busy?t('请稍候…','Please wait…'):preview?t('确认转交','Confirm sharing'):t('预览本批意见','Preview feedback'),
          send,busy||!active.length||!!invalid||!!(preview&&preview.list!==list),true))},
    receipt?h('div',{className:'pt-batch-body',role:'status'},
      h('strong',null,t('已写入共享批注 · ','Queued for revision · ')+receipt.length),
      h('small',null,t('可复制提示词交给外部 AI，也可在论文写作中继续。正文未改动。','Copy the prompt for an external AI or continue in Writing. Manuscript unchanged.'))) :
    h('div',{className:'pt-batch-body'},
      h('strong',null,active.length+t(' 条批注 · ',' annotations · ')+count+t(' 条意见',' comments')),
      h('small',null,preview?t('仅将下列文字追加到对应批注。外部 AI 可读取，批注可能随工程同步。','The text below will be appended to shared annotations. External AI can read it and project sync may copy it.'):
        t('清单仅在本次打开文稿期间暂存，取消勾选可留到下一批。','Private to this document session. Uncheck to save for later.')),
      error&&h('div',{role:'alert',className:'prfx-err'},error),
      shown.map((row,i)=>{
        const a=records.get(row.id), stale=outdated(row);
        const label=(a?.sectionPath?.at(-1)||a?.file||fx.relPath(fctx))+(a?.line?' · L'+a.line:'');
        return h('section',{key:row.id},
          h('div',{className:'pt-batch-row'},
            h('label',null,!preview&&h('input',{type:'checkbox',checked:row.included!==false,disabled:busy,
              onChange:e=>change(row,{included:e.target.checked})}),h('b',null,(i+1)+'. '+label)),
            !preview&&btn(t('移除','Remove'),()=>change(row),busy)),
          stale?h('div',{className:'prfx-err'},t('检查已过期或改稿有变动，请移除或重新检查。','Stale review. Remove or check again.')):
            h('details',null,h('summary',null,t('查看改稿','View draft')),h('div',null,a.aiResponse?.proposedLatex)),
          preview?h('div',{className:'pt-batch-text'},preview.feedback[i]):
            row.selected.map((pick,j)=>h('div',{className:'pt-batch-row',key:pick.id},
              h('textarea',{'aria-label':t('意见','Feedback')+' '+(i+1)+'.'+(j+1),value:pick.text,rows:2,maxLength:1200,
                disabled:busy||!!stale||row.included===false,onChange:e=>change(row,{selected:row.selected.map(x=>
                  x===pick?{...pick,text:e.target.value}:x)})}),
              row.selected.length>1&&btn(t('移除此项','Remove comment'),()=>change(row,{selected:row.selected.filter(x=>x!==pick)}),busy))));
      })));
};

PR.cssParts.push('\
.pt-batch-link{display:flex;width:100%;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;border:0;cursor:pointer;font:inherit;font-size:.94em;padding:8px 10px;margin-top:6px;border-radius:9px;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 8%,transparent)}\
.pt-batch-link:hover{background:color-mix(in srgb,currentColor 14%,transparent)}\
.pt-batch-body{display:grid;gap:10px;overflow-wrap:anywhere;line-height:1.6;font-size:max(14px,1em)}\
.pt-batch-body section{display:grid;gap:8px;padding:12px 0;border-top:1px solid var(--dsw-alias-border-primary)}\
.pt-batch-body :is(small,details){color:var(--dsw-alias-label-secondary);font-size:.94em}\
.pt-batch-body summary{cursor:pointer}\
.pt-batch-body textarea,.pt-batch-text{font:inherit;color:inherit;line-height:1.55;white-space:pre-wrap;box-sizing:border-box;padding:9px 12px;border-radius:9px;border:1px solid var(--dsw-alias-border-primary);background:var(--dsw-alias-bg-layer-2)}\
.pt-batch-body textarea{flex:1;min-width:0;resize:vertical}\
.pt-batch-foot,.pt-batch-row,.pt-batch-row label{display:flex;align-items:center;gap:8px}\
.pt-batch-row label{flex:1;cursor:pointer}\
.pt-batch-foot{justify-content:space-between;width:100%}\
');
