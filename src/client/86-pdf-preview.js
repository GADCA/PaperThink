/* The right-hand PDF preview renders pages from the local compiler in a worker. */
const pdfAssets = '/paperread/assets/pdfjs/';
const pdfEngines = ['auto', 'pdflatex', 'xelatex', 'lualatex'];
const pdfEngineLabels = { pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' };
let pdfRenderer;

function loadPdfRenderer() {
  if (!pdfRenderer) {
    pdfRenderer = import(pdfAssets + 'build/pdf.min.mjs').then(library => {
      library.GlobalWorkerOptions.workerSrc = pdfAssets + 'build/pdf.worker.min.mjs';
      return library;
    }).catch(error => {
      pdfRenderer = null;
      throw error;
    });
  }
  return pdfRenderer;
}

function pdfOptions(url) {
  return {url,cMapUrl:pdfAssets+'cmaps/',cMapPacked:true,standardFontDataUrl:pdfAssets+'standard_fonts/',
    wasmUrl:pdfAssets+'wasm/',iccUrl:pdfAssets+'iccs/',isEvalSupported:false};
}

// Keep the same character offsets for indexing and for the original PDF overlay.
function pageText(items, mark) {
  let text='', last;
  const spans=[];
  for (const item of items) {
    if (!item.str) continue;
    const raw=item.str.normalize('NFKC').replace(/[‐‑]/g,'-').replace(/\u00ad/g,'');
    const value=raw.trim().replace(/\s+/g,' ');
    if (!value) { if (last) last.space=true; continue; }
    const [,,,,x,y]=item.transform;
    if (last) {
      const newline=last.eol || Math.abs(last.y-y)>Math.max(2,item.height*.6);
      if (newline && /[a-z]-$/i.test(text) && /^[a-z]/.test(value)) text=text.slice(0,-1);
      else if ((newline || last.space || /^\s/.test(raw) || x-last.right>item.height*.14) &&
        !(/\p{Script=Han}$/u.test(text) && /^\p{Script=Han}/u.test(value))) text+=' ';
    }
    const start=text.length;
    text+=value;
    if (mark && start<mark.end && text.length>mark.start)
      spans.push({item,left:Math.max(0,(mark.start-start)/value.length),right:Math.min(1,(mark.end-start)/value.length)});
    last={right:x+item.width,y,eol:item.hasEOL,space:/\s$/.test(raw)};
  }
  return {text,spans};
}

PR.pdfPageText=pageText;
PR.extractPaperText=async function(url,signal) {
  const renderer=await loadPdfRenderer();
  signal.throwIfAborted();
  const task=renderer.getDocument(pdfOptions(url));
  task.onPassword=()=>task.destroy().catch(PR.util.noop);
  const stop=()=>task.destroy().catch(PR.util.noop);
  signal.addEventListener('abort',stop,{once:true});
  try {
    const pdf=await task.promise,pages=[];
    if (pdf.numPages>5000) throw Error('页数过多');
    let size=0;
    for (let n=1;n<=pdf.numPages;n++) {
      signal.throwIfAborted();
      const page=await pdf.getPage(n);
      const {text}=pageText((await page.getTextContent()).items);
      if ((size+=text.length)>8000000) throw Error('文件过大');
      pages.push(text);
      page.cleanup();
    }
    return pages;
  } finally {
    signal.removeEventListener('abort',stop);
    await task.destroy().catch(PR.util.noop);
  }
};

// Per document. Give pages approaching the viewport both slots. Speculative
// work runs one page at a time, after the visible paints have finished.
function previewQueue(){
  const near=new Set(), later=new Set(), recent=new Map();
  let active=0, timer;
  function pump(){
    clearTimeout(timer);
    while(active<2 && near.size)start(near);
    if(!active && later.size)timer=setTimeout(()=>start(later),40);
  }
  function start(queue){
    const job=queue.values().next().value;
    queue.delete(job);
    active++;
    job().finally(()=>{active--;pump();});
  }
  function schedule(job,foreground){
    const queue=foreground?near:later;
    queue.add(job);
    pump();
    return ()=>{if(queue.delete(job))pump();};
  }
  // Retain at most eight small, already visited pages outside the warm range.
  // A page leaves this list as soon as it is needed again.
  schedule.retain=host=>{
    recent.set(host,host.firstElementChild);
    if(recent.size>8){
      const [old,image]=recent.entries().next().value;
      recent.delete(old);
      if(old.firstElementChild===image)old.replaceChildren();
    }
    return ()=>recent.delete(host);
  };
  // Share the two visibility margins across the entire manuscript. During a
  // resize keep the current bitmaps and defer text/high-DPI work. Only a
  // missing page entering the near zone needs a small preview immediately.
  const sheets=new Map(), pending=new Map();
  let nearWatch, aheadWatch, layout;
  function flush(){
    pending.forEach((value,update)=>update(value));
    pending.clear();
  }
  function visibility(entries,nearby){
    const sizing=layout?.dataset.sizing;
    for(const {target,isIntersecting} of entries){
      const sheet=sheets.get(target);
      if(!sheet)continue;
      const update=nearby?sheet.near:sheet.ahead;
      if(sizing){
        pending.set(update,isIntersecting);
        if(nearby && isIntersecting && !target.querySelector('canvas')){
          sheet.ahead(true);
          pending.set(sheet.ahead,true);
        }
      }else{
        pending.delete(update);
        update(isIntersecting);
      }
    }
  }
  schedule.watch=(root,node,short,near,ahead)=>{
    if(!sheets.size){
      layout=root.closest('.pr-main');
      layout?.addEventListener('pr-panels-resized',flush);
      nearWatch=new IntersectionObserver(entries=>visibility(entries,true),{root,rootMargin:'900px 0px'});
      aheadWatch=short?null:new IntersectionObserver(entries=>visibility(entries,false),{root,rootMargin:'3200px 0px'});
    }
    sheets.set(node,{near,ahead});
    nearWatch.observe(node);
    aheadWatch?.observe(node);
    return ()=>{
      sheets.delete(node);
      pending.delete(near);
      pending.delete(ahead);
      nearWatch.unobserve(node);
      aheadWatch?.unobserve(node);
      if(!sheets.size){
        nearWatch.disconnect();
        aheadWatch?.disconnect();
        layout?.removeEventListener('pr-panels-resized',flush);
      }
    };
  };
  return schedule;
}

function PreviewPage({ pdf, number, ratio, scrollRef, width, rotation, fitHeight, tailHeight, library, mark, annotations, enqueue }) {
  const sheet = React.useRef(null);
  const raster = React.useRef(null);
  const textHost = React.useRef(null);
  const [nearby, setNearby] = React.useState(false);
  const [ahead,setAhead]=React.useState(false);
  const short=enqueue && pdf.numPages<=12;
  const warm=!!enqueue && (short || ahead);
  const [actualRatio, setActualRatio] = React.useState(null);
  const pageRatio = actualRatio || ratio;
  const aspectRatio = rotation%180 ? 1/pageRatio : pageRatio;
  const displayWidth = fitHeight ? Math.min(width,fitHeight*aspectRatio) : width;
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if(enqueue)return enqueue.watch(scrollRef.current,sheet.current,short,setNearby,setAhead);
    const watch = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), {
      root: scrollRef.current, rootMargin: '420px 0px',
    });
    watch.observe(sheet.current);
    return () => watch.disconnect();
  }, [scrollRef,enqueue,short]);

  // A resize may reuse the last completed page. A new document, orientation
  // or search hit must not inherit an old image or its painted highlights.
  React.useLayoutEffect(()=>{
    raster.current.replaceChildren();
  },[pdf,rotation,mark]);

  React.useEffect(() => {
    const host=raster.current;
    if (!displayWidth || (!nearby && !enqueue)) {
      host.replaceChildren();
      return;
    }
    const previous=host.firstElementChild;
    if (!nearby && !warm && !previous)return;
    // Cache inexpensive short papers at full resolution. For large sheets
    // retain a small copy, keeping the offscreen pixel budget independent of DPI.
    const fullDensity=Math.min(window.devicePixelRatio||1,2,Math.sqrt(16000000*aspectRatio)/displayWidth);
    const fullWidth=displayWidth*fullDensity;
    const keepFull=short && fullWidth*fullWidth/aspectRatio*pdf.numPages<=16000000;
    const pixels=nearby||keepFull?fullWidth:Math.min(fullWidth,Math.sqrt(210000*aspectRatio));
    const target=Math.ceil(pixels);
    if(!nearby && previous){
      if(previous.width>target){
        // Shrink the finished bitmap instead of replaying the PDF on scroll.
        const small=document.createElement('canvas');
        small.width=target;
        small.height=Math.ceil(target*previous.height/previous.width);
        small.getContext('2d',{alpha:false}).drawImage(previous,0,0,small.width,small.height);
        host.replaceChildren(small);
      }
      return warm?undefined:enqueue.retain(host);
    }
    if(previous?.width===target)return;
    let cancelled = false;
    let painting;
    setFailed(false);
    const draw=async()=>{
      try {
        const page=await pdf.getPage(number);
        if (cancelled) return;
        const natural = page.getViewport({ scale: 1 });
        setActualRatio(natural.width / natural.height);
        const rotated = page.getViewport({scale:1,rotation:page.rotate+rotation});
        const density=pixels/displayWidth;
        const viewport = page.getViewport({scale:pixels/rotated.width,rotation:page.rotate+rotation});
        // PDF.js uses an opaque canvas. Resizing it clears its backing store to
        // black. Keep that canvas off the page until its render promise resolves.
        const surface=document.createElement('canvas');
        surface.width = target;
        surface.height = Math.ceil(viewport.height);
        painting = page.render({canvas:surface,viewport,background:'#fff'});
        await painting.promise;
        painting=null;
        if(cancelled)return;
        host.replaceChildren(surface);
        if (!mark) return;
        if (mark.boxTop!=null) {
          if (!mark.located) {
            mark.located=true;
            const el=scrollRef.current;
            const rect=sheet.current.getBoundingClientRect();
            el.scrollTop+=rect.top-el.getBoundingClientRect().top+mark.boxTop*rect.height-el.clientHeight*.32;
          }
          return;
        }
        const {spans}=pageText((await page.getTextContent()).items,mark);
        if (cancelled) return;
        const ctx=surface.getContext('2d');
        ctx.fillStyle='rgba(255,191,0,.42)';
        let top;
        for (const {item,left,right} of spans) {
          const [,,,,x,y]=item.transform;
          const [a,b]=viewport.convertToViewportPoint(x+left*item.width,y+item.height*.88);
          const [c,d]=viewport.convertToViewportPoint(x+right*item.width,y-item.height*.22);
          ctx.fillRect(a,b,c-a,d-b);
          top??=Math.min(b,d)/density;
        }
        if (top!=null && !mark.located) {
          mark.located=true;
          const el=scrollRef.current;
          el.scrollTop+=sheet.current.getBoundingClientRect().top-el.getBoundingClientRect().top+top-el.clientHeight*.32;
        }
      } catch {
        if(!cancelled && nearby)setFailed(true);
      }
    };
    let dequeue,upgrade;
    if(!enqueue)void draw();
    // Skip full-resolution work for a page that only flashes past during a
    // fast fling. A cold page with no bitmap never waits for this timer.
    else if(nearby && previous && previous.width<target)
      upgrade=setTimeout(()=>{dequeue=enqueue(draw,true);},70);
    else dequeue=enqueue(draw,nearby);
    return () => {
      cancelled = true;
      clearTimeout(upgrade);
      dequeue?.();
      painting?.cancel();
    };
  }, [nearby,warm,short,enqueue,number,pdf,displayWidth,rotation,aspectRatio,mark]);

  // A compiled page has fixed line breaks. Lay out its transparent selection
  // layer once at a reference width and scale the wrapper with the page.
  // PaperRead annotations still use the native zoomed CSS coordinates.
  const textWidth=enqueue && displayWidth ? 800 : displayWidth;
  React.useEffect(()=>{
    if (!nearby || !textWidth || !textHost.current) return;
    const host=textHost.current;
    let cancelled=false,layer,resize;
    if(enqueue && typeof ResizeObserver==='function'){
      resize=new ResizeObserver(([entry])=>{
        host.style.transform='scale('+(entry.contentRect.width/textWidth)+')';
      });
      resize.observe(sheet.current);
    }
    Promise.all([loadPdfRenderer(),pdf.getPage(number)]).then(async ([renderer,page])=>{
      if (cancelled) return;
      const angle=page.rotate+rotation;
      const scale=textWidth/page.getViewport({scale:1,rotation:angle}).width;
      const viewport=page.getViewport({scale,rotation:angle});
      const container=document.createElement('div');
      container.className='pr-pdf-text';
      container.style.setProperty('--total-scale-factor',String(scale*page.userUnit));
      layer=new renderer.TextLayer({container,viewport,textContentSource:page.streamTextContent()});
      await layer.render();
      if(cancelled)return;
      host.append(container);
      if(library)container.dispatchEvent(new CustomEvent('pt-text-ready',{bubbles:true}));
    }).catch(()=>{
      // A PDF with unusable text must still display its rendered pages.
      if (!cancelled) host.replaceChildren();
    });
    return ()=>{cancelled=true;resize?.disconnect();layer?.cancel();host.replaceChildren();};
  },[nearby,number,pdf,textWidth,rotation,library,enqueue]);

  return h('article', { ref: sheet, 'data-pdf-page':number, className: 'pr-pdf-page', style: {aspectRatio,
      // Leave room to scroll the last page to the same top anchor at small zoom.
      marginBottom:tailHeight?Math.max(0,tailHeight-displayWidth/aspectRatio)+'px':undefined,
      width:library && displayWidth?displayWidth+'px':undefined},
    'aria-label': PR.t('pdf.page', { n: number }) },
  h('div', { ref: raster, 'aria-hidden': true }),
  nearby && annotations?.length>0 && h(PR.PdfMarks,{annotations,rotation}),
  h('div',{ref:textHost,className:enqueue?'pr-preview-text':undefined}),
  failed ? h('span', { className: 'pr-pdf-page-error' }, PR.t('pdf.renderError')) : null);
}

// Hold the same point on the same sheet as the page heights change. An
// absolute scroll offset would sweep across dozens of pages in a thesis.
PR.previewPdfWidth=function(layout){
  const el=layout.querySelector(':scope > #pr-pdf-panel .pr-pdf-scroll');
  if(!el || !el.clientWidth || !el.children.length || typeof ResizeObserver!=='function')return;
  const y=el.scrollTop+12;
  let lo=0,hi=el.children.length-1;
  while(lo<hi){
    const mid=Math.ceil((lo+hi)/2);
    if(el.children[mid].offsetTop<=y)lo=mid;
    else hi=mid-1;
  }
  const page=el.children[lo];
  const fraction=(y-page.offsetTop)/(page.offsetHeight||1);
  const align=()=>{
    if(page.parentElement===el)el.scrollTop=page.offsetTop+fraction*page.offsetHeight-12;
  };
  const observer=new ResizeObserver(align);
  observer.observe(el);
  return ()=>{
    observer.disconnect();
    requestAnimationFrame(()=>{
      if(el.isConnected && !layout.dataset.sizing)align();
    });
  };
};

function PreviewPages({ url, target, onDocument, onPageCount, zoom = 1, positionKey, onPage, rotation = 0, fitPage = false, mark, annotations, preload=false }) {
  const scroller = React.useRef(null);
  const [loaded, setLoaded] = React.useState(null);
  const [failed, setFailed] = React.useState(false);
  const [width, setWidth] = React.useState(0);
  const [height,setHeight] = React.useState(0);

  React.useEffect(() => {
    const el = scroller.current;
    const layout=preload ? el.closest('.pr-main') : null;
    let timer;
    const measure = () => {
      if(layout?.dataset.sizing)return;
      setWidth(Math.max(1, el.clientWidth - 24));
      if (positionKey) setHeight(Math.max(1,el.clientHeight-24));
    };
    measure();
    function schedule(){
      window.clearTimeout(timer);
      if(!layout?.dataset.sizing)timer = window.setTimeout(measure, 100);
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    layout?.addEventListener('pr-panels-resized',schedule);
    return () => { observer.disconnect(); layout?.removeEventListener('pr-panels-resized',schedule); window.clearTimeout(timer); };
  }, [preload]);

  React.useEffect(() => {
    let cancelled = false;
    let reading;
    setFailed(false);
    loadPdfRenderer().then(library => {
      if (cancelled) return null;
      reading = library.getDocument(pdfOptions(url));
      return reading.promise;
    }).then(async pdf => {
      if (!pdf || cancelled) return;
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (cancelled) return;
      setLoaded({ pdf, ratio:first.width/first.height, naturalWidth:first.width*4/3, enqueue:preload?previewQueue():null });
      onDocument?.(pdf);
      onPageCount(pdf.numPages);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      if (reading) void reading.destroy().catch(PR.util.noop);
    };
  }, [url, onPageCount,preload]);

  React.useEffect(() => {
    if (loaded && mark && width && !mark.located)
      scroller.current.children[mark.page-1]?.scrollIntoView({block:'start'});
  },[loaded,mark,width]);
  React.useEffect(() => {
    if (!target || !loaded || !width) return;
    let cancelled=false;
    loaded.pdf.getPageLabels().catch(()=>null).then(labels=>{
      if(cancelled || !scroller.current)return;
      const index=labels && typeof target.pageLabel==='string'
        ? labels.indexOf(target.pageLabel) : Number(target.pageLabel)-1;
      const sheet=scroller.current.children[index];
      if(sheet)scroller.current.scrollTop=sheet.offsetTop-12;
    });
    return ()=>{cancelled=true;};
  },[loaded,target,!!width]);
  const natural = loaded ? loaded.naturalWidth / (rotation%180 ? loaded.ratio : 1) : 0;
  const display = !positionKey || zoom==='width' ? width :
    zoom==='auto' ? Math.min(width,Math.round(natural*1.18),1040) :
    fitPage ? width : Math.round(natural*zoom);
  const anchor=React.useRef(null);
  React.useLayoutEffect(() => {
    if (!loaded || !positionKey || !width) return;
    const el = scroller.current;
    let page = 1;
    try { page = Number(localStorage.getItem(positionKey)) || 1; } catch { /* storage disabled */ }
    const point=anchor.current;
    const target=el.children[(point?.page || page)-1] || el.children[0];
    if (target) {
      el.scrollTop=target.offsetTop-12+(point?.y||0)*target.offsetHeight;
      el.scrollLeft=Math.max(0,(point?.x ?? .5)*target.offsetWidth-(el.clientWidth-24)/2);
    }
    let previous;
    const save = () => {
      const y = el.scrollTop + 16;
      let lo=0, hi=el.children.length-1;
      while (lo<hi) {
        const mid=Math.ceil((lo+hi)/2);
        if (el.children[mid].offsetTop<=y) lo=mid;
        else hi=mid-1;
      }
      const item=el.children[lo];
      if (!item?.offsetHeight) return;
      anchor.current={page:lo+1,y:Math.max(0,(el.scrollTop+12-item.offsetTop)/item.offsetHeight),
        x:item.offsetWidth>el.clientWidth-24?(el.scrollLeft+(el.clientWidth-24)/2)/item.offsetWidth:.5};
      if (previous===lo) return;
      previous=lo;
      onPage?.(lo+1);
      try { localStorage.setItem(positionKey, String(lo+1)); } catch { /* private mode */ }
    };
    save();
    el.addEventListener('scroll', save);
    return () => el.removeEventListener('scroll', save);
  }, [loaded, positionKey, zoom, rotation,fitPage,onPage,width,height]);

  return h('div', { ref: scroller, className: 'pr-pdf-scroll', 'data-natural':natural, tabIndex: 0, 'aria-label': PR.t('pdf.pages') },
    failed ? h('div', { className: 'pr-pdf-empty', role: 'alert' }, PR.t('pdf.renderError')) : null,
    !failed && !loaded ? h('div', { className: 'pr-pdf-empty' }, h(PR.Spinner, { label: PR.t('pdf.loading') })) : null,
    !failed && loaded ? Array.from({ length: loaded.pdf.numPages }, (_, index) =>
      h(PreviewPage, { key: index, enqueue:loaded.enqueue, mark:mark?.page===index+1?mark:null, pdf: loaded.pdf, ratio: loaded.ratio, number: index + 1, scrollRef: scroller, width:display, annotations:annotations?.get(index+1), library:!!positionKey,rotation,fitHeight:fitPage?height:0,tailHeight:index===loaded.pdf.numPages-1?height:0 })) : null);
}

PR.LibraryPages = PreviewPages;

// Share the PDF worker while visible snippets are being drawn. Keep only
// rendered canvases after a short idle period, not the entire document.
const snippetTasks = new Map();
async function drawSnippet({url,box}, signal) {
  const library = await loadPdfRenderer();
  signal.throwIfAborted();
  let entry = snippetTasks.get(url);
  if (!entry) {
    const task = library.getDocument(pdfOptions(url));
    task.onPassword = () => task.destroy().catch(PR.util.noop);
    entry = {task, users:0};
    snippetTasks.set(url,entry);
  }
  clearTimeout(entry.timer);
  entry.users++;
  try {
    const pdf = await entry.task.promise;
    const page = await pdf.getPage(box.page);
    signal.throwIfAborted();
    const sheet = page.getViewport({scale:1});
    const {left, top, right, bottom} = box;
    if (page.rotate || page.view[0] || page.view[1] || left<0 || top<0 ||
        right>sheet.width || bottom>sheet.height || bottom-top>sheet.height*.88) return;
    const w=right-left+6, h=bottom-top+6;
    const scale=Math.min(3,1800/w,2100/h);
    const canvas=document.createElement('canvas');
    canvas.width=Math.ceil(w*scale);
    canvas.height=Math.ceil(h*scale);
    canvas.style.cssText='display:block;max-width:100%;height:auto;margin:auto;width:'+Math.round(w*1.65)+'px';
    const render = page.render({canvasContext:canvas.getContext('2d'),viewport:page.getViewport({scale}),
      transform:[1,0,0,1,(3-left)*scale,(3-top)*scale]});
    const cancel=()=>render.cancel();
    signal.addEventListener('abort',cancel,{once:true});
    try { await render.promise; } finally { signal.removeEventListener('abort',cancel); }
    return canvas;
  } finally {
    if (!--entry.users) entry.timer=setTimeout(()=>{
      snippetTasks.delete(url);
      entry.task.destroy().catch(PR.util.noop);
    },3000);
  }
}

PR.CompiledBlock = function CompiledBlock({block,state,actions,children}) {
  const container=React.useRef(null);
  const [image,setImage]=React.useState(null);
  const projectRoot=state.project.root, relPath=state.project.mainRelPath || state.doc?.relPath;
  const engine=state.prefs.pdfPreviewEngine || 'auto';
  React.useEffect(()=>{
    setImage(null);
    if (!relPath || typeof IntersectionObserver==='undefined') return;
    const controller=new AbortController(), signal=controller.signal;
    let visible=false, version=0;
    async function refresh() {
      if (!visible || signal.aborted) return;
      const request=++version;
      try {
        const {file,line,endLine}=block;
        const data=await PR.api.call('pdfPreview',{projectRoot,relPath,engine,region:{file,line,endLine}});
        if (signal.aborted || version!==request) return;
        if (!data.box) { setImage(null); return; }
        const canvas=await drawSnippet(data,signal);
        if (canvas && !signal.aborted && version===request) setImage({canvas,block,page:data.box.page});
      } catch { /* Missing or ambiguous output keeps the normal TeX view. */ }
    }
    const observer=new IntersectionObserver(([entry])=>{
      if (!entry.isIntersecting) return;
      visible=true;
      observer.disconnect();
      refresh();
    },{rootMargin:'280px'});
    observer.observe(container.current);
    window.addEventListener('pr-preview-ready',refresh);
    return ()=>{controller.abort();observer.disconnect();window.removeEventListener('pr-preview-ready',refresh);};
  },[block,projectRoot,relPath,engine]);
  const title=PR.lang==='en'?'View compiled PDF':'查看编译版 PDF';
  return h('div',{ref:container},image?.block===block
    ? h('button',{type:'button',title,'aria-label':title,
        style:{display:'block',width:'100%',background:'transparent',border:0,padding:0,cursor:'zoom-in'},
        onClick:e=>{e.stopPropagation();actions.setPdfPreviewOpen(true,image.page);}},
        (block.items||[]).map((item,i)=>h('span',{key:i,'data-pr-find':item.label,'data-pr-equation':item.label})),
        h('span',{ref:el=>{if(el && el.firstChild!==image.canvas) el.replaceChildren(image.canvas);}}))
    : children);
};

function PdfPreviewPanel({ target, project, relPath, engine, onEngine, onClose }) {
  const [status, setStatus] = React.useState(null);
  const [pageCount, setPageCount] = React.useState(0);
  const recompile = React.useRef(null);
  const ready = !status?.building && !status?.error && status?.result?.id;
  React.useEffect(()=>{
    if (ready) window.dispatchEvent(new Event('pr-preview-ready'));
  },[ready]);

  React.useEffect(() => {
    let closed = false;
    let timer;
    let requesting = false;
    let forceRequested = false;
    async function poll() {
      window.clearTimeout(timer);
      if (requesting || closed) return;
      requesting = true;
      const force = forceRequested;
      forceRequested = false;
      let building = false;
      try {
        const next = await PR.api.call('pdfPreview', { projectRoot: project.root, relPath, engine, force });
        if (closed) return;
        building = next.building;
        setStatus(next);
      } catch (error) {
        if (!closed) setStatus(previous => ({
          ...previous, building: false, error: { code: 'connection', detail: String(error.message || '') },
        }));
      } finally {
        requesting = false;
        if (!closed) timer = window.setTimeout(poll, forceRequested ? 0 : building ? 700 : 2400);
      }
    }
    recompile.current = () => { forceRequested = true; setStatus(previous => ({ ...previous, building: true })); void poll(); };
    void poll();
    return () => { closed = true; window.clearTimeout(timer); };
  }, [project.root, relPath, engine]);

  const { result, building, error } = status || {};
  const engineLabel = pdfEngineLabels[status?.engine] || 'LaTeX';
  function changeEngine(value) {
    setStatus(previous => ({ ...previous, building: false, error: null }));
    onEngine(value);
  }

  return h('div', { className: 'pr-pdf-panel' },
    h('header', { className: 'pr-pdf-head' },
      h('div', { className: 'pr-pdf-heading' },
        h(PR.Icon, { name: 'pdfPreview', size: 18 }),
        h('h2', null, PR.t('pdf.preview')),
        result && pageCount ? h('span', { className: 'pr-pdf-count' },
          PR.t('pdf.count', { n: pageCount }), result.engine ? ' · ' + pdfEngineLabels[result.engine] : null) : null,
        h(PR.IconButton, { size: 'sm', icon: 'close', title: PR.t('pdf.close'), onClick: onClose }),
      ),
      h('div', { className: 'pr-pdf-tools' },
        h(PR.Select, { value: engine, disabled: building, title: PR.t('pdf.engine'), onChange: changeEngine,
          options: pdfEngines.map(value => ({ value, label: pdfEngineLabels[value] || PR.t('pdf.auto') })) }),
        h(PR.Button, { size: 'sm', icon: 'reload', variant: 'default', disabled: building, onClick: () => recompile.current?.() },
          PR.t('pdf.recompile')),
        building ? h('span', { className: 'pr-pdf-status', role: 'status' }, PR.t('pdf.compiling', { engine: engineLabel })) : null,
      ),
    ),
    error ? h('div', { className: 'pr-pdf-warning', role: 'alert' },
      PR.t('pdf.error.' + error.code), result ? ' ' + PR.t('pdf.lastResult') : null,
      error.detail ? h('details', null, h('summary', null, PR.t('pdf.log')), h('pre', null, error.detail)) : null,
    ) : null,
    result ? h(PreviewPages, { target, url: result.url, onPageCount: setPageCount, preload:true }) :
      building || !status ? h('div', { className: 'pr-pdf-empty' }, h(PR.Spinner, {
        label: building ? PR.t('pdf.compiling', { engine: engineLabel }) : PR.t('pdf.loading'),
      })) : null,
  );
}

PR.fx.registerFeature('pdfPreview', {
  id: 'pdfPreview',
  order: 41,
  toolbarRight(fctx) {
    if (!fctx.state.project || !fctx.state.doc) return null;
    const open = fctx.state.pdfPreviewOpen && !fctx.state.rightFolded;
    return h(PR.IconButton, { key: 'pdf-preview', className: 'pr-pdf-toggle', size: 'sm', icon: 'pdfPreview',
      active: open, 'aria-expanded': open, 'aria-controls': open ? 'pr-pdf-panel' : undefined,
      title: PR.t(open ? 'pdf.close' : 'pdf.preview'), onClick: () => fctx.actions.setPdfPreviewOpen(!open) });
  },
  rightPanel(fctx) {
    const { state, actions } = fctx;
    if (!state.pdfPreviewOpen || !state.project || !state.doc) return null;
    const relPath = state.project.mainRelPath || state.doc.relPath;
    return h(PdfPreviewPanel, { key: state.project.root + '/' + relPath, project: state.project, relPath,
      target:state.pdfTarget?.root===state.project.root && state.pdfTarget.file===relPath ? state.pdfTarget : null,
      engine: pdfEngines.includes(state.prefs.pdfPreviewEngine) ? state.prefs.pdfPreviewEngine : 'auto',
      onEngine: value => actions.setPref('pdfPreviewEngine', value), onClose: () => actions.setPdfPreviewOpen(false) });
  },
});
