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

function PreviewPage({ pdf, number, ratio, scrollRef, width, rotation, fitHeight, tailHeight, library }) {
  const sheet = React.useRef(null);
  const canvas = React.useRef(null);
  const [nearby, setNearby] = React.useState(false);
  const [actualRatio, setActualRatio] = React.useState(null);
  const pageRatio = actualRatio || ratio;
  const aspectRatio = rotation%180 ? 1/pageRatio : pageRatio;
  const displayWidth = fitHeight ? Math.min(width,fitHeight*aspectRatio) : width;
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), {
      root: scrollRef.current, rootMargin: '420px 0px',
    });
    watch.observe(sheet.current);
    return () => watch.disconnect();
  }, [scrollRef]);

  React.useEffect(() => {
    if (!nearby || !width) return undefined;
    const surface = canvas.current;
    let cancelled = false;
    let painting;
    setFailed(false);
    pdf.getPage(number).then(page => {
      if (cancelled) return;
      const natural = page.getViewport({ scale: 1 });
      setActualRatio(natural.width / natural.height);
      const rotated = page.getViewport({scale:1,rotation:page.rotate+rotation});
      // Cap raster memory on dense displays and at high zoom.
      const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(16000000*aspectRatio)/displayWidth);
      const viewport = page.getViewport({scale:displayWidth*density/rotated.width,rotation:page.rotate+rotation});
      surface.width = Math.ceil(viewport.width);
      surface.height = Math.ceil(viewport.height);
      painting = page.render({ canvas: surface, viewport });
      return painting.promise;
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      painting?.cancel();
      surface.width = 0;
      surface.height = 0;
    };
  }, [nearby, number, pdf, displayWidth, rotation, aspectRatio]);

  return h('article', { ref: sheet, className: 'pr-pdf-page', style: {aspectRatio,
      // Leave room to scroll the last page to the same top anchor at small zoom.
      marginBottom:tailHeight?Math.max(0,tailHeight-displayWidth/aspectRatio)+'px':undefined,
      width:library && displayWidth?displayWidth+'px':undefined},
    'aria-label': PR.t('pdf.page', { n: number }) },
  h('canvas', { ref: canvas, 'aria-hidden': true }),
  failed ? h('span', { className: 'pr-pdf-page-error' }, PR.t('pdf.renderError')) : null);
}

function PreviewPages({ url, onPageCount, zoom = 1, positionKey, onPage, rotation = 0, fitPage = false }) {
  const scroller = React.useRef(null);
  const [loaded, setLoaded] = React.useState(null);
  const [failed, setFailed] = React.useState(false);
  const [width, setWidth] = React.useState(0);
  const [height,setHeight] = React.useState(0);

  React.useEffect(() => {
    const el = scroller.current;
    let timer;
    const measure = () => {
      setWidth(Math.max(1, el.clientWidth - 24));
      if (positionKey) setHeight(Math.max(1,el.clientHeight-24));
    };
    measure();
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 100);
    });
    observer.observe(el);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    let reading;
    setFailed(false);
    loadPdfRenderer().then(library => {
      if (cancelled) return null;
      reading = library.getDocument({
        url, cMapUrl: pdfAssets + 'cmaps/', cMapPacked: true,
        standardFontDataUrl: pdfAssets + 'standard_fonts/',
        wasmUrl: pdfAssets + 'wasm/', iccUrl: pdfAssets + 'iccs/',
        isEvalSupported: false,
      });
      return reading.promise;
    }).then(async pdf => {
      if (!pdf || cancelled) return;
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (cancelled) return;
      setLoaded({ pdf, ratio: first.width / first.height });
      onPageCount(pdf.numPages);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      if (reading) void reading.destroy().catch(PR.util.noop);
    };
  }, [url, onPageCount]);

  React.useEffect(() => {
    if (!loaded || !positionKey) return;
    const el = scroller.current;
    let page = 1;
    try { page = Number(localStorage.getItem(positionKey)) || 1; } catch { /* storage disabled */ }
    const target = el.children[page - 1];
    if (rotation || zoom<=1) el.scrollLeft=0;
    if (target) el.scrollTop = target.offsetTop - 12;
    let previous;
    const save = () => {
      const y = el.scrollTop + 16;
      let lo=0, hi=el.children.length-1;
      while (lo<hi) {
        const mid=Math.ceil((lo+hi)/2);
        if (el.children[mid].offsetTop<=y) lo=mid;
        else hi=mid-1;
      }
      if (previous===lo) return;
      previous=lo;
      onPage?.(lo+1);
      try { localStorage.setItem(positionKey, String(lo+1)); } catch { /* private mode */ }
    };
    save();
    el.addEventListener('scroll', save);
    return () => el.removeEventListener('scroll', save);
  }, [loaded, positionKey, zoom, rotation,fitPage,onPage,width,height]);

  return h('div', { ref: scroller, className: 'pr-pdf-scroll', tabIndex: 0, 'aria-label': PR.t('pdf.pages') },
    failed ? h('div', { className: 'pr-pdf-empty', role: 'alert' }, PR.t('pdf.renderError')) : null,
    !failed && !loaded ? h('div', { className: 'pr-pdf-empty' }, h(PR.Spinner, { label: PR.t('pdf.loading') })) : null,
    !failed && loaded ? Array.from({ length: loaded.pdf.numPages }, (_, index) =>
      h(PreviewPage, { key: index, pdf: loaded.pdf, ratio: loaded.ratio, number: index + 1, scrollRef: scroller, width:width * zoom, library:!!positionKey,rotation,fitHeight:fitPage?height:0,tailHeight:index===loaded.pdf.numPages-1?height:0 })) : null);
}

PR.LibraryPages = PreviewPages;

function PdfPreviewPanel({ project, relPath, engine, onEngine, onClose }) {
  const [status, setStatus] = React.useState(null);
  const [pageCount, setPageCount] = React.useState(0);
  const recompile = React.useRef(null);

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
    result ? h(PreviewPages, { url: result.url, onPageCount: setPageCount }) :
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
    const open = fctx.state.pdfPreviewOpen;
    return h(PR.IconButton, { key: 'pdf-preview', className: 'pr-pdf-toggle', size: 'sm', icon: 'pdfPreview',
      active: open, 'aria-expanded': open, 'aria-controls': open ? 'pr-pdf-panel' : undefined,
      title: PR.t(open ? 'pdf.close' : 'pdf.preview'), onClick: () => fctx.actions.setPdfPreviewOpen(!open) });
  },
  rightPanel(fctx) {
    const { state, actions } = fctx;
    if (!state.pdfPreviewOpen || !state.project || !state.doc) return null;
    const relPath = state.project.mainRelPath || state.doc.relPath;
    return h(PdfPreviewPanel, { key: state.project.root + '/' + relPath, project: state.project, relPath,
      engine: pdfEngines.includes(state.prefs.pdfPreviewEngine) ? state.prefs.pdfPreviewEngine : 'auto',
      onEngine: value => actions.setPref('pdfPreviewEngine', value), onClose: () => actions.setPdfPreviewOpen(false) });
  },
});
