/* Search the reader's rendered text without changing its nodes or selection. */
(function () {
  'use strict';

  const skip = 'button:not(.pr-ref),input,textarea,select,svg,script,style,[hidden],.katex-mathml,.pr-gutter,' +
    '.pr-focusbar,.pr-diffbar,.pr-doc-warnings,.pr-deleted,del,.pr-proof-action,.pr-proof-inline>.pr-proof-summary,details:not([open]):not(.pr-thm-proof)';
  const textBoundary = 'article,blockquote,br,dd,div,dt,figcaption,h1,h2,h3,h4,h5,h6,hr,li,p,pre,section,td,th';
  const textHighlight = 'pr-find-hit';
  const activeHighlight = 'pr-find-active';

  function indexReader(root) {
    const groups = [];
    const aliases = [];
    let nodes = [];
    let length = 0;
    const flush = () => {
      if (!nodes.length) return;
      groups.push({ nodes, text: nodes.map(({ node }) => node.data).join('') });
      nodes = [];
      length = 0;
    };
    function walk(node) {
      if (node.nodeType === 3) {
        if (node.length) {
          length += node.length;
          nodes.push({ node, end: length });
        }
        return;
      }
      if (node.nodeType !== 1 || node.matches(skip)) return;
      const boundary = node.matches(textBoundary);
      if (boundary) flush();
      if (node.dataset.prFind) aliases.push(node);
      for (const child of node.childNodes) walk(child);
      if (boundary) flush();
    }
    walk(root);
    return { groups, aliases, document: root.ownerDocument };
  }

  function findRanges(index, query) {
    if (!index || !query) return [];
    const pattern = query.split(/\s+/).map(word => word.replace(/[.*+?^\u0024{}()|[\]\\]/g, '\\$&')).join('\\s+');
    const expression = new RegExp(pattern, 'giu');
    const hits = [];
    for (const { nodes, text } of index.groups) {
      let cursor = 0;
      for (const match of text.matchAll(expression)) {
        const start = match.index;
        const end = start + match[0].length;
        while (nodes[cursor].end <= start) cursor += 1;
        const first = nodes[cursor];
        const startOffset = start - (cursor ? nodes[cursor - 1].end : 0);
        while (nodes[cursor].end < end) cursor += 1;
        const last = nodes[cursor];
        const endOffset = end - (cursor ? nodes[cursor - 1].end : 0);
        if (!first.node.isConnected || !last.node.isConnected ||
            startOffset > first.node.length || endOffset > last.node.length) continue;
        const range = index.document.createRange();
        range.setStart(first.node, startOffset);
        range.setEnd(last.node, endOffset);
        hits.push(range);
      }
    }
    const textCount = hits.length;
    const aliasExpression = new RegExp(pattern, 'iu');
    for (const element of index.aliases) {
      if (!element.isConnected || !element.dataset.prFind?.split('\n').some(term => aliasExpression.test(term)) ||
          aliasExpression.test(element.textContent)) continue;
      const range = index.document.createRange();
      range.selectNodeContents(element);
      hits.push(range);
    }
    if (hits.length !== textCount) hits.sort((a, b) => a.compareBoundaryPoints(0, b));
    return hits;
  }

  function useReaderIndex(readerRef) {
    const [index, setIndex] = React.useState(null);
    React.useEffect(() => {
      const reader = readerRef.current;
      if (!reader) return;
      let frame;
      function update() {
        frame = undefined;
        const root = reader.querySelector('.pr-doc:not(.pr-doc-empty)');
        setIndex(root ? indexReader(root) : null);
      }
      function schedule(changes) {
        // Proof text is indexed in either state. Opening a hit must not reset the search.
        if (changes?.every(change => change.attributeName === 'open' && change.target.matches('.pr-thm-proof'))) return;
        if (frame === undefined) frame = window.requestAnimationFrame(update);
      }
      schedule();
      const observer = new MutationObserver(schedule);
      observer.observe(reader, { subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ['hidden', 'open', 'data-pr-find'] });
      return () => {
        observer.disconnect();
        if (frame !== undefined) window.cancelAnimationFrame(frame);
      };
    }, [readerRef]);
    return index;
  }

  function matchElement(range) {
    const node = range.startContainer;
    return node.nodeType === 1 ? node : node.parentElement;
  }

  function scrollReader(reader, top) {
    if (reader.scrollTo) reader.scrollTo({ top, behavior: 'instant' });
    else reader.scrollTop = top;
  }

  function reveal(reader, match) {
    PR.revealProof(matchElement(match));
    const move = () => {
      const rect = match.getBoundingClientRect?.();
      if (!rect?.height) return false;
      const pane = reader.getBoundingClientRect();
      if (rect.top < pane.top + 76 || rect.bottom > pane.bottom - 20) {
        const offset = reader.scrollTop + rect.top - pane.top - reader.clientHeight * .4;
        scrollReader(reader, Math.max(0, offset));
      }
      return true;
    };
    if (move()) return;
    const element = matchElement(match);
    (element?.closest('[data-block-id]') || element)?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    const frame = window.requestAnimationFrame(move);
    return () => window.cancelAnimationFrame(frame);
  }

  PR.useReaderFind = function useReaderFind(documentKey, readerRef, expandsView) {
    const [openKey, setOpenKey] = React.useState('');
    const inputRef = React.useRef(null);
    const previousScroll = React.useRef(0);
    const open = !!documentKey && documentKey === openKey;
    React.useEffect(() => { setOpenKey(''); }, [documentKey]);

    const show = React.useCallback(() => {
      if (open) {
        inputRef.current?.focus({ preventScroll: true });
        inputRef.current?.select();
        return;
      }
      previousScroll.current = readerRef.current?.scrollTop || 0;
      setOpenKey(documentKey);
    }, [documentKey, open, readerRef]);

    const close = () => {
      setOpenKey('');
      if (expandsView) {
        const reader = readerRef.current;
        const top = previousScroll.current;
        if (reader) window.requestAnimationFrame(() => scrollReader(reader, top));
      }
      readerRef.current?.focus({ preventScroll: true });
    };

    React.useEffect(() => {
      if (!documentKey) return;
      function shortcut(event) {
        if (PR.library?.isOpen()) return;
        if (!PR.matchesShortcut(event,'find')) return;
        if (document.querySelector('.pr-modal-mask:not([data-leaving]),.prfx-modal-backdrop:not([data-leaving]),' +
            '.prfx-anno-overlay:not([data-leaving]),.pr-tour-layer')) return;
        event.preventDefault();
        show();
      }
      window.addEventListener('keydown', shortcut, true);
      return () => window.removeEventListener('keydown', shortcut, true);
    }, [documentKey, show]);
    return { open, show, close, inputRef };
  };

  PR.ReaderFind = function ReaderFind({ readerRef, inputRef, onClose, expandsView }) {
    const [query, setQuery] = React.useState('');
    const [composition, setComposition] = React.useState(false);
    const [position, setPosition] = React.useState(0);
    const index = useReaderIndex(readerRef);
    const deferred = React.useDeferredValue(query.trim());
    const term = composition ? '' : deferred;
    const hits = React.useMemo(() => findRanges(index, term), [index, term]);
    const activeIndex = hits.length ? Math.min(position, hits.length - 1) : -1;
    const active = hits[activeIndex];

    React.useLayoutEffect(() => { inputRef.current?.focus({ preventScroll: true }); }, [inputRef]);
    React.useLayoutEffect(() => {
      const registry = window.CSS?.highlights;
      if (!hits.length || !registry || typeof window.Highlight !== 'function') return;
      const highlight = new window.Highlight();
      for (const hit of hits) highlight.add(hit);
      registry.set(textHighlight, highlight);
      return () => registry.delete(textHighlight);
    }, [hits]);
    React.useLayoutEffect(() => {
      if (!active || !readerRef.current) return;
      const registry = window.CSS?.highlights;
      const anchor = matchElement(active);
      if (registry && typeof window.Highlight === 'function') {
        const highlight = new window.Highlight(active);
        highlight.priority = 1;
        registry.set(activeHighlight, highlight);
      } else {
        anchor?.classList.add('pr-find-active-fallback');
      }
      const cancel = reveal(readerRef.current, active);
      return () => {
        cancel?.();
        registry?.delete(activeHighlight);
        anchor?.classList.remove('pr-find-active-fallback');
      };
    }, [active, readerRef]);

    function move(step) {
      if (hits.length) setPosition(current => (Math.min(current, hits.length - 1) + step + hits.length) % hits.length);
    }

    const status = !term ? '' : hits.length ? PR.t('find.count', { n: activeIndex + 1, total: hits.length }) : PR.t('find.empty');
    return h('div', { id: 'pr-reader-find', className: 'pr-find', role: 'search', 'aria-label': PR.t('find.title'),
      onKeyDown: event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === 'Enter' && event.target === inputRef.current) {
          event.preventDefault();
          move(event.shiftKey ? -1 : 1);
        }
      },
    }, h('div', { className: 'pr-find-row' },
      h(PR.Icon, { name: 'search', size: 15 }),
      h('input', { ref: inputRef, className: 'pr-find-input', value: query, 'aria-label': PR.t('find.title'),
        placeholder: PR.t('find.placeholder'), autoComplete: 'off', spellCheck: false,
        onChange: event => { setQuery(event.target.value); setPosition(0); },
        onCompositionStart: () => setComposition(true), onCompositionEnd: () => setComposition(false),
      }),
      h('span', { className: 'pr-find-count', role: 'status' }, status),
      h(PR.IconButton, { icon: 'chevronLeft', size: 'sm', title: PR.t('find.previous'), disabled: !hits.length, onClick: () => move(-1) }),
      h(PR.IconButton, { icon: 'chevronRight', size: 'sm', title: PR.t('find.next'), disabled: !hits.length, onClick: () => move(1) }),
      h(PR.IconButton, { icon: 'close', size: 'sm', title: PR.t('find.close'), onClick: onClose }),
    ), expandsView ? h('div', { className: 'pr-find-scope' }, PR.t('find.expanded')) : null);
  };

  PR.cssParts.push(`
.pr-main>.pr-find{
  grid-area:1/3;z-index:4;align-self:start;justify-self:end;width:min(410px,calc(100% - 12px));min-width:0;
  margin:8px 6px 0;padding:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;
  background:var(--dsw-alias-bg-overlay);box-shadow:0 4px 16px #14223b22;container-type:inline-size;
}
.pr-find-row{min-width:0;display:flex;align-items:center;gap:3px;color:var(--dsw-alias-label-secondary)}
.pr-find-row>.pr-icon{margin-inline:4px;flex:none}
.pr-find .pr-ibtn{flex:none;width:26px;height:28px}
.pr-find-input{
  min-width:0;flex:1;height:28px;border:1px solid transparent;border-radius:6px;padding:0 5px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;
}
.pr-find-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.pr-find-count,.pr-find-scope{font-size:.78em;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.pr-find-count{margin-inline:4px;white-space:nowrap}
.pr-find-scope{padding:4px 6px 2px}
@container(max-width:215px){.pr-find-row>.pr-icon{display:none}.pr-find .pr-ibtn{width:22px}.pr-find-count{margin-inline:1px}}
::highlight(pr-find-hit){background-color:#f6df87;color:#262019}
::highlight(pr-find-active){background-color:#ffb85d;color:#262019}
.pr-find-active-fallback{outline:2px solid #d19032;outline-offset:2px}
`);
})();
