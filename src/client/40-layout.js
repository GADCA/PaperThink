/*
 * ============================================================================
 *  PaperThink — page shell, toolbar, landing page, extension contract
 * ============================================================================
 *
 *  FEATURE EXTENSION CONTRACT (round 2 — supersedes v1; feature owner agreed)
 *  ------------------------------------------------------------------------
 *  Feature modules (src/client/80-*.js ... 85-*.js) register themselves:
 *
 *      PR.features.translation = {
 *        id: 'translation',
 *        order: 20,                         // optional, default 1000
 *        toolbar(fctx)        -> node|null, // appended to the top toolbar
 *        toolbarRight(fctx)   -> node|null, // appended to the right toolbar group
 *        belowToolbar(fctx)   -> node|null, // strip under the toolbar
 *        sidebarPanel(fctx)   -> node|null, // top of the outline column
 *        rightPanel(fctx)     -> node|null, // right column (e.g. 85-chat.js);
 *                                           // the column only exists while at
 *                                           // least one feature returns a node
 *        rightPanelWidth      -> number?,   // initial px (240–560) for the column
 *                                           // when the user has no stored width
 *        overlays(fctx)       -> node|null, // last inside the page root (dialogs)
 *        init(app)            -> cleanup|void, // once after mount
 *        hooks: { ... },                    // see below
 *      };
 *
 *  Rendering order = registration order (stable sort on `order`). Every slot is
 *  optional, and a throwing feature is contained (console.warn) instead of
 *  breaking the reader. `fctx` is:
 *
 *      { state, actions, t, api, PR, store, app }
 *
 *  state (store snapshot, 30-state.js):
 *      { project, doc, annotations, warnings, mode:'read'|'diff', prefs,
 *        translation, diff, settings, selection, loading, error, toast,
 *        activeSection, focusSectionId, lastProject, localeRevision }
 *    - translation/diff/settings/selection are feature-owned shapes:
 *        translation = { jobId?, state?, done?, total?,
 *                        units:{ [unitId]: { zh, zhRuns? } }, errors?, ... }
 *        (round 2: docview always rebuilds ZH runs from `zh` with the correct
 *         container runs — `zhRuns` is accepted but ignored for rendering)
 *        diff        = { summary?, source?, ... } (state.doc carries the
 *                      diff-augmented Doc; see CONTRACT.md §3)
 *    - prefs keys owned here (persisted in localStorage paperread.prefs):
 *        showZh, showSentences, onlyChanges, tocCollapsed, gutter, serif,
 *        readerFontSize (10–40, default 16 — document content EN+ZH/KaTeX/
 *        captions/tables/algorithms), uiFontSize (12–18, default 14 — round 3
 *        second tier: toolbar/outline/panels/settings/chat/buttons), tocWidth
 *        (220–520, default 300), rightWidth (default 360), focusMode
 *        (default false), hideDeleted (default false — diff accepted view).
 *      The root element exposes both tiers as CSS variables `--pr-font-size`
 *      (reader) and `--pr-ui-font-size` (UI); `.pr-root` font-size is the UI
 *      tier so feature modules can use plain em units inside the chrome.
 *    - focusSectionId is runtime state: when prefs.focusMode is on, the reader
 *      renders only that section's subtree ('' = full document, '__root' =
 *      front matter only).
 *    - selection (round 3, reader-owned, shared with features):
 *        { blockId, sectionId, scope?, sentenceKeys:[string], text, quote,
 *          sectionPath:[], line } | null
 *      Reader sentenceKeys are the exact `data-sid` values rendered by
 *      60-docview. Annotation previews carry their own scope and sentence keys.
 *      60-docview adds `pr-selected` to EN+ZH spans whose data-sid is in
 *      sentenceKeys; selection persists across clicks/scroll/focus and is
 *      cleared only by a new selection, clearSelection(), Esc, or a
 *      document/mode switch (never by feature modules other than those).
 *
 *  actions (30-state.js, shared mutable object):
 *      setDoc, setAnnotations, setTranslation, setDiff, setSettings,
 *      setSelection(sel|null), clearSelection(), setLoading, setActiveSection,
 *      setProject, setWarnings, setError, clearError, setMode, setPref,
 *      toast(msg,type), dismissToast, openProjectDialog, openLastProject,
 *      loadPath/openPath, loadTexFile, reload, refreshAnnotations,
 *      openAnnotationEditor(blockId), scrollToBlock(blockId),
 *      scrollToSection(sectionId), setReaderFontSize(px), setUiFontSize(px),
 *      toggleFocusMode(next?), setFocusSection(id), showFullDocument(),
 *      setTocWidth(px), setRightWidth(px)
 *
 *  Per-node hooks consulted by the document renderer (60-docview.js), direct
 *  `PR.hooks.<name>` first, then each feature's `hooks.<name>` in order:
 *      openAnnotationEditor(blockId, fctx)
 *      buildZhRuns(block, sentence, zh, fctx) -> Inline[]  (block.runs is the
 *          container's real run array, also for captions/list/algorithm steps)
 *      renderBlockAfter(block, fctx) -> node
 *      renderSentenceExtra(sentence, block, fctx) -> node
 *      renderDeletedSentences(section, fctx) -> node     (diff mode; skipped
 *          entirely when prefs.hideDeleted is on)
 *      renderMetaExtra(fctx) -> node
 *      renderSectionAfter(section, fctx) -> node
 *      getZhUnitId(block, sentence, extra) -> string      (optional override)
 *  Notification hooks: onProjectOpen(info,fctx), onDocumentLoaded(doc,bundle,
 *      fctx), onModeChange(mode,fctx), onAnnotationsChanged(list,fctx),
 *      onAppMounted(fctx), onFocusSection(sectionId,fctx),
 *      onSelectionChange(selection,fctx).
 *
 *  init(app) receives { store, actions, PR, h, api, getState, getFctx } and may
 *  return a cleanup function. Feature modules are free to add keys to the
 *  shared `actions` object at init time; the shell reads them lazily on click.
 * ============================================================================
 */
(function () {
  'use strict';

  function renderFeatureSlots(features, slotName, fctx, wrapperClass) {
    const nodes = [];
    features.forEach(function (feature) {
      const fn = feature && feature[slotName];
      if (typeof fn !== 'function') return;
      let node;
      try {
        node = fn(fctx);
      } catch (error) {
        PR.warn('feature ' + feature.id + '.' + slotName + ' failed', error);
        return;
      }
      if (node === null || node === undefined || node === false) return;
      const wrapperProps = {
        key: feature.id + ':' + slotName,
        className: PR.util.cls(wrapperClass, wrapperClass && wrapperClass + '-' + feature.id),
        'data-feature-slot': wrapperClass ? feature.id : undefined,
      };
      nodes.push(
        wrapperClass
          ? h('span', wrapperProps, node)
          : h(React.Fragment, { key: feature.id + ':' + slotName }, node),
      );
    });
    return nodes;
  }

  function projectDisplayName(project, aliases) {
    if (!project) return '';
    if (project.demo) return PR.t('tour.sample');
    const custom =
      typeof PR.lookupProjectAlias === 'function'
        ? PR.lookupProjectAlias(aliases, project.root)
        : aliases && project.root && typeof aliases[project.root] === 'string'
          ? aliases[project.root].trim()
          : '';
    if (custom) return custom;
    if (project.mainRelPath) {
      const base = PR.util.stripExt(PR.util.baseName(project.mainRelPath));
      if (base && base.toLowerCase() !== 'main') return base;
    }
    return PR.util.baseName(project.root) || project.root;
  }

  PR.projectDisplayName=projectDisplayName;

  /** First feature-provided default width for the right column (round 2). */
  function featureRightPanelWidth(features) {
    for (let i = 0; i < features.length; i++) {
      const width = features[i] && features[i].rightPanelWidth;
      if (typeof width === 'number' && isFinite(width)) {
        return PR.util.clamp(width, 240, 560);
      }
    }
    return 0;
  }

  // Keep the real columns live but typeset a long manuscript only on release.
  // Pin the reader's line length (including its percentage-based margins).
  // When space runs out, scale about the visible line, never the top of the paper.
  function previewReaderWidth(layout) {
    const pane = layout.querySelector(':scope > .pr-readerpane');
    const paper = pane?.querySelector(':scope > .pr-doc');
    if (!paper || !pane.clientWidth || typeof ResizeObserver !== 'function') return;
    const width = pane.clientWidth;
    const style = getComputedStyle(paper);
    const left = style.paddingLeft, right = style.paddingRight;
    const top = pane.scrollTop;
    const bounds = pane.getBoundingClientRect();
    const anchor = top && PR.visibleReaderBlock(pane, bounds);
    const offset = anchor && anchor.getBoundingClientRect().top - bounds.top;
    paper.style.width = width + 'px';
    paper.style.paddingLeft = left;
    paper.style.paddingRight = right;
    paper.style.transformOrigin = '0 ' + top + 'px';
    const observer = new ResizeObserver(([entry]) => {
      const scale = Math.min(1, entry.contentRect.width / width);
      paper.style.transform = scale < 1 ? 'scale(' + scale + ')' : '';
    });
    observer.observe(pane);
    return () => {
      observer.disconnect();
      for (const name of ['width', 'padding-left', 'padding-right', 'transform', 'transform-origin'])
        paper.style.removeProperty(name);
      // Wait for the committed grid, including Escape and snap-to-fold.
      if (anchor) requestAnimationFrame(() => {
        if (!anchor.isConnected || !pane.contains(anchor) || layout.dataset.sizing) return;
        const delta = anchor.getBoundingClientRect().top - pane.getBoundingClientRect().top - offset;
        if (Math.abs(delta) >= 1) pane.scrollTo({ top: pane.scrollTop + delta, behavior: 'instant' });
      });
    };
  }

  // Resize the grid directly. Updating inherited variables on the app root
  // every frame would invalidate every math span in the manuscript.
  // All distances are measured from pointer-down, never from a moving track.
  // Reversing inside the dead band preserves the last snap decision.
  function panelStep(startedFolded, folded, delta, width, min) {
    const d = startedFolded ? delta : width + delta - min;
    const close = startedFolded ? 32 : -48;
    const open = startedFolded ? 76 : -12;
    const next = folded ? d < open : d <= close;
    const resistance = next ? Math.max(0, d - (startedFolded ? 0 : close))
      : startedFolded ? Math.min(0, d - open) : Math.min(0, d);
    return { folded: next, resistance: Math.round(20 * Math.tanh(resistance / 42)) };
  }
  function PRDivider(props) {
    const opts = props || {};
    const dragRef = React.useRef(null);
    React.useEffect(() => () => dragRef.current?.cleanup(), []);
    const draggingState = React.useState(false);
    const dragging = draggingState[0];
    const setDragging = draggingState[1];
    function handleDown(event) {
      if (dragRef.current || event.button !== 0) return;
      const target = event.currentTarget;
      const view = target.ownerDocument.defaultView;
      const pointerId = event.pointerId;
      const startX = event.clientX;
      const startedFolded = !!opts.folded;
      let folded = startedFolded;
      const startWidth = startedFolded ? 0 : (opts.measure?.() ?? opts.value ?? 0);
      const min = startedFolded ? 0 : Math.min(startWidth, opts.minimum?.() ?? 0);
      const direction = opts.invert ? -1 : 1;
      const max = Math.max(min, opts.maximum?.(target.parentElement.clientWidth) ?? Infinity);
      const layout = target.parentElement;
      const property = opts.previewProperty || 'grid-template-columns';
      const original = layout.style.getPropertyValue(property);
      let frame = 0, offset = 0, applied = null;
      let releaseReader, releasePdf;
      function resetPreview() {
        if (applied === null) return;
        layout.style.setProperty(property, original);
        applied = null;
      }
      function resize(px) {
        if (opts.previewProperty) {
          opts.onLive(px);
          return;
        }
        // Absolute panels use these same grid tracks during the gesture.
        const left = opts.invert ? 'var(--pr-outline-track)' : px+'px';
        const right = opts.invert ? px+'px' : layout.dataset.chatOpen==='true'
          ? 'min(var(--pr-right-width),max(min(220px,45vw),calc(100% - '+(px+12)+'px - var(--pr-min-reader))))'
          : '0px';
        layout.style.gridTemplateColumns = left+' var(--pr-outline-divider) minmax(0,1fr) var(--pr-chat-divider) '+right;
      }
      function preview(x) {
        offset = x;
        if (!frame) frame = view.requestAnimationFrame(() => {
          frame = 0;
          if (!folded && !startedFolded && applied !== latest) {
            resize(latest);
            applied = latest;
          }
          target.style.transform = offset ? 'translate3d(' + direction * offset + 'px,0,0)' : '';
        });
      }
      function escape(e) {
        if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); finish(e); }
      }
      let latest = startWidth;
      let moved = false;

      function cleanup() {
        view.removeEventListener('pointermove', move);
        view.removeEventListener('pointerup', finish);
        view.removeEventListener('pointercancel', finish);
        view.removeEventListener('blur', finish);
        if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
        view.removeEventListener('keydown', escape, true);
        if (frame) view.cancelAnimationFrame(frame);
        resetPreview();
        if (moved && !opts.previewProperty) {
          delete layout.dataset.sizing;
          releaseReader?.();
          releasePdf?.();
          layout.dispatchEvent(new view.Event('pr-panels-resized'));
        }
        target.style.removeProperty('transform');
        dragRef.current = null;
      }

      function finish(pointerEvent) {
        if (pointerEvent.pointerId != null && pointerEvent.pointerId !== pointerId) return;
        cleanup();
        setDragging(false);
        if (!moved) return;
        if (pointerEvent.type !== 'pointerup') {
          if (startedFolded !== folded) opts.onFold(startedFolded);
        } else if (!startedFolded && !folded && latest !== startWidth) {
          opts.onLive?.(latest);
          opts.onCommit?.(latest);
        }
      }

      function move(pointerEvent) {
        if (pointerEvent.pointerId !== pointerId) return;
        if (pointerEvent.pointerType === 'mouse' && !(pointerEvent.buttons & 1)) {
          finish(pointerEvent);
          return;
        }
        const delta = (pointerEvent.clientX - startX) * direction;
        if (!moved && Math.abs(delta) < 3) return;
        if (!moved && !opts.previewProperty) {
          // Capture once per gesture, even if it crosses the fold threshold
          // several times or ends before the first animation frame.
          releasePdf = PR.previewPdfWidth?.(layout);
          releaseReader = previewReaderWidth(layout);
          layout.dataset.sizing = 'true';
        }
        moved = true;
        if (opts.onFold) {
          const step = panelStep(startedFolded, folded, delta, startWidth, min);
          preview(step.resistance);
          if (folded !== step.folded) {
            resetPreview();
            folded = step.folded;
            opts.onFold(folded);
          }
          if (folded || startedFolded) return;
        }
        latest = Math.round(Math.min(max, Math.max(min, startWidth + delta)));
        if (startWidth + delta >= min) preview(0);
      }

      dragRef.current = { cleanup };
      view.addEventListener('keydown', escape, true);
      view.addEventListener('pointermove', move);
      view.addEventListener('pointerup', finish);
      view.addEventListener('pointercancel', finish);
      view.addEventListener('blur', finish);
      try {
        target.setPointerCapture?.(pointerId);
      } catch (error) {
        /* Window listeners also handle drags when capture is unavailable. */
      }
      setDragging(true);
      event.preventDefault();
    }
    return h('div', {
      className: 'pr-divider',
      'data-folded': opts.folded || undefined,
      'data-divider-side': opts.invert ? 'chat' : 'outline',
      role: 'separator',
      'aria-orientation': 'vertical',
      'aria-label': opts.title || '',
      'aria-expanded': !opts.folded,
      tabIndex: 0,
      onKeyDown: e => {
        if (e.key !== 'Enter' || e.repeat) return;
        e.preventDefault();
        e.stopPropagation();
        opts.onFold?.(!opts.folded);
      },
      'data-pr-hint': opts.folded ? (PR.lang === 'en' ? 'Drag out or double-click to expand' : '向外拖动或双击展开') : opts.title,
      'data-dragging': dragging ? 'true' : undefined,
      onPointerDown: handleDown,
      onDoubleClick: function () {
        if (opts.folded) return opts.onFold(false);
        if (typeof opts.onReset === 'function') opts.onReset();
      },
    });
  }

  PR.PanelDivider = PRDivider;

  /* ------------------------------------------------------------------ toolbar */

  // The host acknowledges support before we expose any window actions.
  // A browser, an older launcher and PaperRead retain their normal title bar.
  function WindowControls({ active }) {
    const [frame, setFrame] = React.useState('');
    const host = window.chrome?.webview;
    React.useEffect(() => {
      if (!active || !host?.postMessage || !host.addEventListener) return;
      function receive({ data }) {
        if (data === 'pt-frame-max' || data === 'pt-frame-normal') setFrame(data);
      }
      host.addEventListener('message', receive);
      host.postMessage('pt-frame-ready');
      return () => {
        host.removeEventListener('message', receive);
        host.postMessage('pt-frame-leave');
        setFrame('');
      };
    }, [active, host]);
    if (!active || !frame) return null;
    const max = frame === 'pt-frame-max';
    const control = (cmd, zh, en, path) => {
      const label = PR.lang === 'en' ? en : zh;
      return h('button', { type:'button', title:label, 'aria-label':label,
        onClick: () => host.postMessage('pt-frame-' + cmd) },
        h('svg', {width:12,height:12,viewBox:'0 0 12 12',fill:'none',stroke:'currentColor','aria-hidden':true},
          h('path',{d:path})));
    };
    return h('div', {className:'pr-window-controls'},
      control('minimize','最小化','Minimize','M1 6.5h10'),
      control('toggle',max?'向下还原':'最大化',max?'Restore':'Maximize',
        max?'M3.5 3.5v-2h7v7h-2 M1.5 3.5h7v7h-7z':'M1.5 1.5h9v9h-9z'),
      control('close','关闭','Close','M1 1l10 10M11 1L1 11'));
  }

  PR.Toolbar = function Toolbar(props) {
    const state = props.state;
    const actions = props.actions;
    const fctx = props.fctx;
    const features = props.features || [];
    const project = state.project;
    const doc = state.doc;
    const git = project && project.git;
    const projectName = projectDisplayName(project, state.projectAliases);
    const mainRel = (doc && doc.relPath) || (project && project.mainRelPath) || '';
    const toolbarNodes = renderFeatureSlots(features, 'toolbar', fctx, 'pr-toolbar-slot');
    const workflowNodes = renderFeatureSlots(features, 'workflowTools', fctx);
    const rightNodes = renderFeatureSlots(features, 'toolbarRight', fctx, 'pr-toolbar-slot');

    const fontControl = doc
      ? h(
          'span',
          { className: 'pr-toolbar-appearance', key: 'appearance' },
          h('span', { className: 'pr-toolbar-group-label' }, PR.t('toolbar.fontSize')),
          h(PR.FontSizeControl, {
            value: state.prefs.readerFontSize,
            onChange: function (next) {
              if (typeof actions.setReaderFontSize === 'function') actions.setReaderFontSize(next);
              else actions.setPref('readerFontSize', next);
            },
          }),
        )
      : null;

    return h(
      'div',
      { className: 'pr-toolbar', role: 'toolbar' },
      h(
        'div',
        { className: 'pr-toolbar-group pr-toolbar-group-project' },
        project
          ? h(
              PR.Button,
              {
                variant: 'ghost',
                size: 'sm',
                icon: h(PR.AppIcon, { size: 32 }),
                className: 'pr-toolbar-home',
                'aria-label': PR.t('toolbar.home'),
                title: PR.t('toolbar.homeTip'),
                onClick: function () {
                  if (typeof actions.goHome === 'function') actions.goHome();
                  else actions.openProjectDialog();
                },
              },
              PR.t('app.name'),
            )
          : h(
              PR.Button,
              {
                variant: 'default',
                size: 'sm',
                icon: 'folder',
                title: PR.t('toolbar.openProject'),
                onClick: function () {
                  actions.openProjectDialog();
                },
              },
              PR.t('toolbar.openProject'),
            ),
        project
          ? h(
              'div',
              { className: 'pr-project-chip', 'data-pr-hint': project.root },
              h('span', { className: 'pr-project-name' }, projectName),
              mainRel ? h('span', { className: 'pr-project-file' }, mainRel) : null,
              h(PR.IconButton, {
                icon: 'reload',
                size: 'sm',
                className: 'pr-project-reload',
                title: PR.t('toolbar.reload'),
                disabled: !!state.loading,
                onClick: actions.reload,
              }),
              git && git.isRepo && !project.demo
                ? h(PR.GitButton,{project})
                : null,
            )
          : h('span', { className: 'pr-muted' }, PR.t('toolbar.noProject')),
        doc ? h('span', { className: 'pr-toolbar-sep pr-toolbar-sep-inner', key: 'sep-inner' }) : null,
        doc
          ? h(
              'div',
              { className: 'pr-seg', role: 'group', 'aria-label': PR.t('toolbar.mode'), 'data-mode': state.mode },
              h('span', { className: 'pr-seg-indicator', 'aria-hidden': true }),
              h(
                'button',
                {
                  type: 'button',
                  className: PR.util.cls('pr-seg-btn', state.mode === 'read' && 'pr-seg-on'),
                  'aria-label': PR.t('toolbar.reading'), 'data-pr-hint': PR.t('toolbar.reading'),
                  'aria-pressed': state.mode === 'read',
                  onClick: function () {
                    actions.setMode('read');
                  },
                },
                h(PR.Icon, { name: 'bookOpen', size: 16 }),
                h('span', null, PR.t('toolbar.reading')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: PR.util.cls('pr-seg-btn', state.mode === 'diff' && 'pr-seg-on'),
                  'data-tour-compare': true,
                  'aria-label': PR.t('toolbar.diff'), 'data-pr-hint': PR.t('toolbar.diff'),
                  'aria-pressed': state.mode === 'diff',
                  'aria-expanded': state.mode === 'diff',
                  'aria-controls': PR.hasFeature('diff') ? 'pr-diff-tray' : undefined,
                  onClick: function () {
                    actions.setMode('diff');
                  },
                },
                h(PR.Icon, { name: 'compare', size: 16 }),
                h('span', null, PR.t('toolbar.diff')),
              ),
            )
          : null,
      ),
      doc ? h('span', { className: 'pr-toolbar-sep', 'aria-hidden': true }) : null,
      h('div', { className: 'pr-toolbar-group pr-toolbar-center' }, toolbarNodes,
        doc ? h('div', { className: 'pr-workflow-tools', role: 'group', 'aria-label': PR.t('toolbar.reviewTools') },
          h(PR.Button, {
            size: 'sm',
            icon: 'focus',
            variant: 'ghost',
            className: state.prefs.focusMode ? 'pr-btn-active' : undefined,
            title: PR.t('toolbar.focusMode'),
            hintDetail: PR.t('toolbar.focusTitle'),
            'aria-pressed': !!state.prefs.focusMode,
            onClick: () => actions.toggleFocusMode?.(),
          }, state.prefs.focusMode ? PR.t('toolbar.focusOn') : PR.t('toolbar.focusMode')),
          workflowNodes,
        ) : null,
      ),
      h(
        'div',
        { className: 'pr-toolbar-group pr-toolbar-right' },
        fontControl,
        state.loading
          ? h(
              'span',
              { className: 'pr-toolbar-loading', 'data-pr-hint': state.loading.label },
              h(PR.Spinner, { size: 14 }),
              h('span', { className: 'pr-toolbar-loading-label' }, state.loading.label),
            )
          : null,
        h(PR.IconButton, {
          icon: state.theme !== 'light' ? 'sun' : 'moon',
          title: state.theme !== 'light' ? PR.t('toolbar.themeLight') : PR.t('toolbar.themeDark'),
          onClick: function () {
            if (typeof actions.toggleTheme === 'function') actions.toggleTheme();
          },
        }),
        rightNodes,
        h(PR.IconButton, { icon: 'help', size: 'sm', title: PR.t('landing.guideBtn'), className: 'pr-reader-guide',
          onClick: () => props.onManual?.() }),
      ),
      h(WindowControls, { active: !props.reading }),
    );
  };

  /* -------------------------------------------------------------- error banner */

  PR.ErrorBanner = function ErrorBanner(props) {
    const error = props.error;
    if (!error) return null;
    const message = typeof error === 'string' ? error : error.message || String(error);
    const details = error && Array.isArray(error.detail) ? error.detail.filter(function (item) { return typeof item === 'string'; }) : [];
    return h(
      'div',
      { className: 'pr-errorbanner', role: 'alert' },
      h(PR.Icon, { name: 'warn', size: 15 }),
      h(
        'div',
        { className: 'pr-errorbanner-body' },
        h('div', { className: 'pr-errorbanner-title' }, PR.t('error.title')),
        h('div', { className: 'pr-errorbanner-msg' }, message),
        details.length
          ? h(
              'ul',
              { className: 'pr-errorbanner-details' },
              details.slice(0, 5).map(function (item, index) {
                return h('li', { key: index }, item);
              }),
            )
          : null,
      ),
      props.onRetry
        ? h(
            PR.Button,
            {
              size: 'sm',
              variant: 'ghost',
              onClick: props.onRetry,
            },
            PR.t('error.retryLoad'),
          )
        : null,
      h(PR.IconButton, { icon: 'close', title: PR.t('app.dismiss'), onClick: props.onDismiss }),
    );
  };

  /* ------------------------------------------------------------- landing page */

  function splitProjectPath(rawPath) {
    const clean = String(rawPath || '').replace(/[\\/]+$/, '');
    if (!clean) return { name: '', dir: '' };
    const sepIdx = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
    if (sepIdx < 0) return { name: clean, dir: '' };
    return {
      name: clean.slice(sepIdx + 1) || clean,
      dir: clean.slice(0, sepIdx) || '',
    };
  }

  function trackCoverPointer(event) {
    if (event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const target = event.currentTarget;
    const bounds = target.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    target.style.setProperty('--pr-cover-pointer-x', PR.util.clamp(2 * x - 1, -1, 1).toFixed(3));
    target.style.setProperty('--pr-cover-pointer-y', PR.util.clamp(2 * y - 1, -1, 1).toFixed(3));
    target.dataset.pointerActive = 'true';
  }

  function resetCoverPointer(event) {
    const target = event.currentTarget;
    target.style.removeProperty('--pr-cover-pointer-x');
    target.style.removeProperty('--pr-cover-pointer-y');
    delete target.dataset.pointerActive;
  }

  const coverPointerEvents = {
    onPointerMove: trackCoverPointer,
    onPointerLeave: resetCoverPointer,
    onPointerCancel: resetCoverPointer,
  };

  const COVER_PERIODS = [
    { id: 'dawn', art: 'dawn', hour: 5, x: 21, y: 47, light: '#fff1d7', sun: .76,
      palette: ['#FEE2CE', '#FDD2C7', '#FCA3A4', '#E78DA5'], base: '#f8d2d5' },
    { id: 'morning', art: 'morning', hour: 7, x: 20, y: 21, light: '#fff5e9', sun: .54,
      palette: ['#B7E3FB', '#A8E0FD', '#B7CAFA', '#E4C3EA'], base: '#ded6f3' },
    { id: 'noon', art: 'day', hour: 11, x: 69, y: 19, light: '#e8f7ff', sun: .62,
      palette: ['#64C5FC', '#59BEFD', '#4B9EF4', '#3A86EB'], base: '#8ec9f6' },
    { id: 'dusk', art: 'dusk', hour: 17, x: 78, y: 31, light: '#ffd5ed', moon: .72, dim: 1,
      palette: ['#6F98F8', '#628DEC', '#626ACE', '#485497'], base: '#484e95' },
    { id: 'night', art: 'night', hour: 19, x: 76, y: 17, light: '#93f9dc', moon: .26, dim: 1,
      palette: ['#21569E', '#174A8D', '#123E82', '#0D306F'], base: '#0d2b60' },
  ];
  const COVER_TRANSITION_MINUTES = 30;
  const COVER_STAR_FIELDS = [
    ['far', 45, 1641, .9, 2.2],
    ['mid', 28, 3203, 1.45, 3.5],
    ['near', 15, 6117, 2.25, 5.6],
  ].map(([name, count, initialSeed, minSize, maxSize]) => {
    let seed = initialSeed;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const columns = Math.ceil(Math.sqrt(count * 2));
    const rows = Math.ceil(count / columns);
    return { name, stars: Array.from({ length: count }, (_, index) => {
      const duration = 2.9 + random() * (name === 'far' ? 10.5 : 6.9);
      return {
        left: (index % columns + .1 + random() * .8) / columns * 100 + '%',
        top: (Math.floor(index / columns) + .14 + random() * .72) / rows * 100 + '%',
        '--pr-star-size': (minSize + random() ** 1.4 * (maxSize - minSize)).toFixed(1) + 'px',
        '--pr-star-color': random() < .19 ? '#ffe6c4' : random() < .5 ? '#c8dfff' : '#f0f6ff',
        '--pr-star-rest': (.13 + random() * .38).toFixed(2),
        '--pr-star-peak': (.65 + random() * .35).toFixed(2),
        '--pr-star-period': duration.toFixed(2) + 's',
        '--pr-star-phase': (-random() * duration).toFixed(2) + 's',
      };
    }) };
  });
  const COVER_METEOR_ANGLE = 149;
  const COVER_METEOR_RADIANS = COVER_METEOR_ANGLE * Math.PI / 180;
  const COVER_METEORS = [
    { x: 77, y: 20, interval: 24, offset: 3.2, size: 1 },
    { x: 54, y: 31, interval: 37, offset: 12.6, size: .73 },
  ].map(({ x, y, interval, offset, size }) => ({
    left: x + '%', top: y + '%', '--pr-meteor-angle': COVER_METEOR_ANGLE + 'deg',
    '--pr-meteor-dx': Math.cos(COVER_METEOR_RADIANS), '--pr-meteor-dy': Math.sin(COVER_METEOR_RADIANS),
    '--pr-meteor-period': interval + 's', '--pr-meteor-delay': offset + 's', '--pr-meteor-size': size,
  }));

  const CoverNightSky = React.memo(function CoverNightSky() {
    return h('div', { className: 'pr-cover-night-sky' },
      COVER_STAR_FIELDS.map(({ name, stars }) => h('div', { key: name, className: 'pr-cover-stars pr-cover-stars-' + name },
        stars.map((style, index) => h('span', { key: index, className: 'pr-cover-star', style })),
      )),
      COVER_METEORS.map((style, index) => h('div', { key: index, className: 'pr-cover-meteor', style },
        h('i', { className: 'pr-cover-meteor-tail' }), h('i', { className: 'pr-cover-meteor-head' }),
      )),
    );
  });

  const CoverArt = React.memo(function CoverArt({ period, layer }) {
    const active = layer !== 'preload';
    const src = '/paperread/assets/cover/' + period.art + '.webp';
    const [top, high, low, bottom] = period.palette;
    const imageRef = React.useRef(null);
    return h('div', { className: 'pr-cover-art', 'data-cover-art': period.art, 'data-cover-layer': layer, 'data-cover-visible': active,
      style: {
        '--pr-scene-art': 'url("' + src + '")',
        '--pr-scene-palette': `linear-gradient(180deg,${top},${high} 33%,${low} 67%,${bottom})`,
      } },
      h('img', { ref: imageRef, className: 'pr-cover-art-image', src, alt: '', decoding: 'async', draggable: false }),
      active ? h(PR.CoverClouds, { art: period.art, imageRef }) : null,
      active ? h('div', { className: 'pr-cover-atmosphere' }) : null,
      active ? h('div', { className: 'pr-cover-atmosphere pr-cover-atmosphere-near' }) : null,
      active && period.art === 'night' ? h('div', { className: 'pr-cover-atmosphere pr-cover-atmosphere-ground' }) : null,
      active ? h('div', { className: 'pr-cover-radiance' }) : null,
      active && period.art === 'dawn' ? h('div', { className: 'pr-cover-flock' },
        [0, 1, 2].map((index) => h('i', { key: index, className: 'pr-cover-swallow' }))) : null,
      active && period.art === 'day' ? h('div', { className: 'pr-cover-glider' }, h('i'), h('b')) : null,
      active && period.art === 'night' ? h(CoverNightSky) : null,
    );
  });

  function useCoverScene(scheduled, ornate) {
    const [current, setCurrent] = React.useState(ornate ? scheduled : null);
    const [transition, setTransition] = React.useState(null);
    React.useLayoutEffect(() => {
      if (!ornate || !current || PR.motion.scroll() === 'instant') {
        setCurrent(ornate ? scheduled : null);
        setTransition(null);
      } else if (!transition && scheduled !== current) {
        setTransition({ from: current, to: scheduled, revealing: false });
      }
    }, [ornate, scheduled, current, transition]);
    function advance(event) {
      if (event.target !== event.currentTarget) return;
      if (transition.revealing) {
        setTransition(null);
      } else {
        // Swap the artwork only once the shared sky has completely covered it.
        setCurrent(scheduled);
        setTransition({ ...transition, revealing: true });
      }
    }
    return { current: (ornate && current) || scheduled, transition, advance };
  }

  function CoverScenes({ current, preload, transition, advance }) {
    const sky = transition?.from.palette.map((color, index) =>
      `color-mix(in oklab,${color},${transition.to.palette[index]} 50%)`);
    return h(React.Fragment, null,
      h(CoverArt, { key: current.id, period: current, layer: 'current' }),
      preload !== current ? h(CoverArt, { key: preload.id, period: preload, layer: 'preload' }) : null,
      transition ? h('div', {
        key: 'sky-transition', className: 'pr-cover-sky-transition',
        'data-phase': transition.revealing ? 'reveal' : 'veil',
        style: {
          '--pr-sky-top': sky[0], '--pr-sky-high': sky[1], '--pr-sky-low': sky[2], '--pr-sky-bottom': sky[3],
          '--pr-sky-light': `color-mix(in oklab,${transition.from.light},${transition.to.light} 50%)`,
        },
        onAnimationEnd: advance,
      }) : null,
    );
  }

  function coverLightAt(now, periods) {
    const minute = now.getHours() * 60 + now.getMinutes();
    const nextIndex = periods.findIndex((period) => minute < period.hour * 60);
    const next = periods[nextIndex < 0 ? 0 : nextIndex];
    const current = periods.at(nextIndex < 0 ? -1 : nextIndex - 1);
    const untilNext = (next.hour * 60 - minute + 24 * 60) % (24 * 60);
    const progress = Math.max(0, 1 - (untilNext - now.getSeconds() / 60) / COVER_TRANSITION_MINUTES);
    return { current, next, progress };
  }

  function projectCoverLight(scene, lightX, lightY) {
    if (!scene) return { x: lightX + '%', y: lightY + '%', matrix: 'none' };

    // Use screen pixels in an orthographic view of upright lettering and a floor.
    // The light's depth behind the letters appears as this vertical distance.
    const depth = scene.height * .4;
    const x = scene.skyWidth * lightX / 100;
    // The light must sit above the entire glyph plane. Reserve room for the
    // setting sun so rays still reach the floor at narrow window sizes.
    const y = Math.min(scene.skyHeight * lightY / 100, scene.top - depth - scene.height * .44);
    const lightHeight = scene.top + scene.height - y - depth;
    const localLightX = x - scene.left;

    // With the origin at the lower-left foot of the type, v is negative above
    // the floor. Intersect the ray with the floor, then project back to screen:
    // (u', v') = ((L*u + Sx*v)/(L+v), -depth*v/(L+v)).
    const matrix = `matrix3d(1,0,0,0,${localLightX / lightHeight},${-depth / lightHeight},0,${1 / lightHeight},0,0,1,0,0,0,0,1)`;
    return { x: x + 'px', y: y + 'px', matrix };
  }

  function coverLightStyles(current, next, blend, scene, clock, classic) {
    const number = (key, fallback = 0) => {
      const start = current[key] ?? fallback;
      return start + ((next[key] ?? fallback) - start) * blend;
    };
    const color = (key, fallback = '#fff') => {
      const start = current[key] ?? fallback;
      const end = next[key] ?? fallback;
      return blend && start !== end ? 'color-mix(in srgb, ' + start + ', ' + end + ' ' + (blend * 100) + '%)' : start;
    };
    if (classic) {
      const night = number('night');
      const minute = clock.getHours() * 60 + clock.getMinutes();
      const moonProgress = PR.util.clamp((minute + (minute < 300 ? 1440 : 0) - 1140) / 600, 0, 1);
      const daylight = current.night ? next : current;
      const sun = projectCoverLight(scene, night ? daylight.x : number('x'), night ? daylight.y + 10 * night : number('y'));
      const moon = projectCoverLight(scene, 71 + 17 * moonProgress, 27 - 12 * Math.sin(Math.PI * moonProgress));
      return {
        '--pr-cover-base': color('base'), '--pr-cover-sky': color('sky'), '--pr-cover-mid': color('mid'),
        '--pr-cover-horizon': color('horizon'), '--pr-cover-light': color('light'), '--pr-cover-glow': color('glow'),
        '--pr-cover-disc': color('core'), '--pr-cover-cloud': color('cloud'),
        '--pr-cover-sun-x': sun.x, '--pr-cover-sun-y': sun.y, '--pr-cover-moon-x': moon.x, '--pr-cover-moon-y': moon.y,
        '--pr-cover-moon-size': '55px', '--pr-cover-disc-size': number('disc') + 'px',
        '--pr-cover-disc-softness': number('softness', 72) + '%', '--pr-cover-cloud-height': number('cloudHeight') + 'px',
        '--pr-cover-cloud-y': number('cloudY') + '%', '--pr-cover-cloud-cast': number('cloudTilt') + 'deg',
        '--pr-cover-cloud-opacity': number('cloudOpacity', .86),
        '--pr-cover-sun': number('sun', 1) * Math.max(0, 1 - night * 1.7),
        '--pr-cover-moon': night * Math.max(0, (night - .32) / .68), '--pr-cover-night': night,
        '--pr-cover-sunset': number('sunset'), '--pr-cover-brilliance': number('brilliance'),
        '--pr-cover-sun-projection': sun.matrix, '--pr-cover-moon-projection': moon.matrix,
      };
    }
    const edge = (key) => number(key) && Boolean(current[key]) !== Boolean(next[key]) ? (current[key] ? current : next) : null;
    const sun = edge('sun');
    const moon = edge('moon');
    const sunLight = projectCoverLight(scene, sun?.x ?? number('x'), sun?.y ?? number('y'));
    const moonLight = projectCoverLight(scene, moon?.x ?? number('x'), moon?.y ?? number('y'));
    return {
      '--pr-cover-base': color('base'),
      '--pr-cover-light': color('light'),
      '--pr-cover-sun-x': sunLight.x,
      '--pr-cover-sun-y': sunLight.y,
      '--pr-cover-moon-x': moonLight.x,
      '--pr-cover-moon-y': moonLight.y,
      '--pr-cover-sun': number('sun'),
      '--pr-cover-moon': number('moon'),
      '--pr-cover-night': number('dim'),
      '--pr-cover-sun-projection': sunLight.matrix,
      '--pr-cover-moon-projection': moonLight.matrix,
    };
  }

  function RecentIcon({read,index}) {
    return h('span',{className:'pr-recent-icon'},
      h(WorkspaceMark,{read,suffix:'-'+index}));
  }

  function WorkspaceMark({ read, suffix='' }) {
    const id = (read ? 'pr-pages' : 'pr-pen') + suffix;
    const fill = 'url(#' + id + ')';
    const path = (d, color, attrs) => h('path', { d, fill: color, ...attrs });
    return h('svg', { viewBox:'0 0 64 64', className:'pr-workspace-mark', 'aria-hidden':true },
      h('defs', null, h('linearGradient', {id, x1:'0%', y1:'0%', x2:'95%', y2:'90%'},
        h('stop', {stopColor:read?'#38dace':'#ba98ff'}),
        h('stop', {offset:'.58',stopColor:read?'#2782ff':'#8b5cf6'}),
        h('stop', {offset:1,stopColor:read?'#3552ea':'#6525cc'}))),
      read ? h('g',null,
        path('M5 18 Q18 15 32 22 Q46 15 59 18 V51 Q45 48 32 55 Q19 48 5 51Z',fill),
        path('M9 13 Q20 11 32 18 Q44 11 55 13 V46 Q43 45 32 51 Q21 45 9 46Z','#f7fcff',{stroke:'#afd4ff'}),
        path('M32 18 Q44 11 55 13 V46 Q43 45 32 51Z','#dceeff'),
        path('M14 22 Q20 22 26 25 M14 29 Q20 29 26 32 M38 30 Q43 27 49 27 M38 37 Q43 34 49 34','none',
          {stroke:'#8eb7ed',strokeWidth:2.4,strokeLinecap:'round'}),
        path('M39 15 L46 13 V26 L42.5 24 39 27Z',fill,{className:'pr-mark-detail'})) :
      h('g',null,
        h('rect',{x:9,y:11,width:36,height:45,rx:7,fill,transform:'rotate(-8 27 33)'}),
        h('rect',{x:12,y:7,width:36,height:46,rx:6,fill:'#faf8ff',stroke:'#d4cafe'}),
        path('M19 18 H37 M19 25 H31 M19 45 H39','none',{stroke:'#aa99ec',strokeWidth:2.6,strokeLinecap:'round'}),
        h('g',{className:'pr-mark-detail'},
          path('M24 40 L27 31 49 9 Q53 5 57 9 Q61 13 57 17 L35 39 25 42 Q23 42 24 40Z',fill),
          path('M46 13 L54 21 M27 32 L34 39','none',{stroke:'#ebe4ff',strokeWidth:2}))));
  }

  PR.Landing = function Landing(props) {
    const state = props.state;
    const actions = props.actions;
    const papers = PR.library.useRecent();
    const historyRef = React.useRef(null);
    React.useEffect(()=>{
      if (historyRef.current) historyRef.current.scrollTop=0;
    },[papers,state.recentProjects]);
    const skin = PR.coverSkin(state.prefs.coverSkin);
    const classic = skin === 'classic';
    const decorated = skin !== 'minimal';
    const periods = classic ? PR.CLASSIC_COVER_PERIODS : COVER_PERIODS;
    const [clock, setClock] = React.useState(() => new Date());
    const { current: scheduled, next, progress } = coverLightAt(clock, periods);
    const coverScene = useCoverScene(scheduled, skin === 'ornate');
    const { current } = coverScene;
    const mix = progress * progress * (3 - 2 * progress);
    const coverPeriod = current.id;
    const [scene, setScene] = React.useState(null);
    const landingRef = React.useRef(null);
    const sceneryRef = React.useRef(null);
    const scriptRef = React.useRef(null);
    const refreshEdgesRef = React.useRef(null);
    const projectUsage = PR.stats.useProjectUsage();
    const coverStyle = decorated ? coverLightStyles(scheduled, next, mix, scene, clock, classic) : undefined;
    const dimCover = decorated && (classic ? Number(coverStyle['--pr-cover-night']) >= .52 : Boolean(current.dim));
    const pathState = React.useState('');
    const manualPath = pathState[0];
    const [writeOpen, setWriteOpen] = React.useState(false);
    const setManualPath = pathState[1];
    const ctxState = React.useState(null); /* { path, x, y } */
    const ctxMenu = ctxState[0];
    const setCtxMenu = ctxState[1];
    const renameState = React.useState(null); /* { path, value } */
    const renameDraft = renameState[0];
    const setRenameDraft = renameState[1];
    const ctxMenuRef = React.useRef(null);
    const renameInputRef = React.useRef(null);

    React.useEffect(function () {
      const scenery = sceneryRef.current;
      const script = scriptRef.current;
      if (!scenery || !script) return undefined;
      const measure = function () {
        const sky = scenery.getBoundingClientRect();
        const type = script.getBoundingClientRect();
        if (!sky.width || !sky.height || !type.height) return;
        const dimensions = {
          skyWidth: sky.width, skyHeight: sky.height,
          left: type.left - sky.left, top: type.top - sky.top, height: type.height,
        };
        setScene((previous) => previous && Object.keys(dimensions).every((key) => previous[key] === dimensions[key]) ? previous : dimensions);
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(scenery);
      observer.observe(script);
      observer.observe(script.closest('.pr-landing-hero'));
      window.addEventListener('resize', measure);
      return function () {
        observer.disconnect();
        window.removeEventListener('resize', measure);
      };
    }, [decorated]);

    React.useLayoutEffect(function () {
      const landing = landingRef.current;
      if (!landing || !decorated) return undefined;
      let frame = 0;
      const refreshEdges = () => {
        if (frame) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          PR.paintCoverEdges(landing);
        });
      };
      refreshEdgesRef.current = refreshEdges;
      const observer = new ResizeObserver(refreshEdges);
      observer.observe(landing);
      observer.observe(sceneryRef.current);
      landing.addEventListener('load', refreshEdges, true);
      document.fonts?.addEventListener('loadingdone', refreshEdges);
      window.addEventListener('resize', refreshEdges);
      return () => {
        observer.disconnect();
        landing.removeEventListener('load', refreshEdges, true);
        document.fonts?.removeEventListener('loadingdone', refreshEdges);
        window.removeEventListener('resize', refreshEdges);
        window.cancelAnimationFrame(frame);
        refreshEdgesRef.current = null;
      };
    }, [decorated]);

    React.useLayoutEffect(function () {
      refreshEdgesRef.current?.();
    }, [skin, current, next, mix, scene, state.theme, state.prefs.uiFontSize, state.recentProjects]);

    React.useEffect(function () {
      if (!decorated) return undefined;
      const refresh = function () {
        if (document.hidden) return;
        const now = new Date();
        const light = coverLightAt(now, periods);
        setClock(previous => {
          const last = coverLightAt(previous, periods);
          const movingMoon = classic && light.current.night && previous.getMinutes() !== now.getMinutes();
          return last.current === light.current && last.progress === light.progress && !movingMoon ? previous : now;
        });
      };
      refresh();
      const timer = window.setInterval(refresh, 1000);
      window.addEventListener('focus', refresh);
      document.addEventListener('visibilitychange', refresh);
      return function () {
        window.clearInterval(timer);
        window.removeEventListener('focus', refresh);
        document.removeEventListener('visibilitychange', refresh);
      };
    }, [periods, decorated, classic]);

    React.useEffect(
      function () {
        if (!ctxMenu) return undefined;
        function closeMenu() {
          setCtxMenu(null);
        }
        function onMouseDown(event) {
          if (ctxMenuRef.current && event.target && ctxMenuRef.current.contains(event.target)) return;
          closeMenu();
        }
        function onKeyDown(event) {
          if (event && event.key === 'Escape') closeMenu();
        }
        document.addEventListener('mousedown', onMouseDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('scroll', closeMenu, true);
        window.addEventListener('blur', closeMenu);
        return function () {
          document.removeEventListener('mousedown', onMouseDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
          window.removeEventListener('scroll', closeMenu, true);
          window.removeEventListener('blur', closeMenu);
        };
      },
      [ctxMenu],
    );

    React.useEffect(
      function () {
        if (renameDraft && renameInputRef.current && typeof renameInputRef.current.focus === 'function') {
          renameInputRef.current.focus();
          if (typeof renameInputRef.current.select === 'function') renameInputRef.current.select();
        }
      },
      [renameDraft && renameDraft.path],
    );

    const aliases = (state.projectAliases && typeof state.projectAliases === 'object') ? state.projectAliases : {};
    const projects = Array.isArray(state.recentProjects) && state.recentProjects.length
      ? state.recentProjects
      : state.lastProject || PR.getLastProject()
        ? [state.lastProject || PR.getLastProject()]
        : [];
    const recentList = PR.recentActivity(projects,papers);
    const loadingLabel = state.loading ? state.loading.label || PR.t('app.loading') : '';
    function openPaper(paper) {
      setCtxMenu(null);
      if (!state.loading) PR.library.resume(paper.id).catch(e=>actions.toast(e.message,'error'));
    }

    function handlePathSubmit(event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      const trimmed = String(manualPath || '').trim().replace(/^["']|["']$/g, '');
      if (!trimmed || state.loading) return;
      setWriteOpen(false);
      actions.openPath(trimmed);
    }

    function openCardContextMenu(event, itemPath, paper) {
      event.preventDefault();
      event.stopPropagation();
      const vw = typeof window !== 'undefined' ? window.innerWidth || 1200 : 1200;
      const vh = typeof window !== 'undefined' ? window.innerHeight || 800 : 800;
      const menuW = 196;
      const menuH = 172;
      const x = Math.min(Math.max(8, event.clientX || 0), Math.max(8, vw - menuW - 8));
      const y = Math.min(Math.max(8, event.clientY || 0), Math.max(8, vh - menuH - 8));
      setCtxMenu({ path: itemPath, paper, x: Math.round(x), y: Math.round(y) });
    }

    function startRenameProject(itemPath) {
      const info = splitProjectPath(itemPath);
      const existingAlias =
        typeof PR.lookupProjectAlias === 'function'
          ? PR.lookupProjectAlias(aliases, itemPath)
          : (aliases[itemPath] && aliases[itemPath].trim()) || '';
      const currentName = existingAlias || info.name || itemPath;
      setCtxMenu(null);
      setRenameDraft({ path: itemPath, value: currentName });
    }

    function commitRenameProject() {
      if (!renameDraft) return;
      const targetPath = renameDraft.path;
      const info = splitProjectPath(targetPath);
      const rawVal = String(renameDraft.value || '').trim();
      const effectiveAlias = rawVal && rawVal !== info.name ? rawVal : '';
      setRenameDraft(null);
      if (typeof actions.renameProject === 'function') {
        actions.renameProject(targetPath, effectiveAlias);
      }
      if (typeof actions.toast === 'function') {
        actions.toast(PR.t('landing.recentRenamed'), 'success');
      }
    }

    function copyProjectPath(itemPath) {
      setCtxMenu(null);
      const text = String(itemPath || '');
      if (!text) return;
      if (PR.fx && typeof PR.fx.copyText === 'function') {
        PR.fx.copyText(text).then(function (ok) {
          if (typeof actions.toast === 'function') {
            actions.toast(ok ? PR.t('landing.recentPathCopied') : text, ok ? 'success' : 'info');
          }
        });
      } else if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(function () {
          if (typeof actions.toast === 'function') actions.toast(PR.t('landing.recentPathCopied'), 'success');
        }).catch(function () {});
      }
    }

    function removeProjectFromRecent(itemPath) {
      setCtxMenu(null);
      if (renameDraft && renameDraft.path === itemPath) setRenameDraft(null);
      if (typeof actions.removeRecentProject === 'function') {
        actions.removeRecentProject(itemPath);
      }
      if (typeof actions.toast === 'function') {
        actions.toast(PR.t('landing.recentRemoved'), 'info');
      }
    }

    return h(
      'div',
      { ref: landingRef, className: 'pr-landing', 'data-cover-period': decorated ? coverPeriod : undefined,
        'data-cover-dim': dimCover ? 'true' : undefined, style: coverStyle, ...(decorated ? coverPointerEvents : {}) },
      decorated ? h('div', { className: PR.util.cls('pr-cover-scenery', classic && 'pr-classic-scenery'), 'aria-hidden': 'true', ref: sceneryRef },
        ...(classic ? [
          Number(coverStyle['--pr-cover-night']) > 0 ? h(CoverNightSky, { key: 'stars' }) : null,
          ...['pr-cover-glow pr-cover-sun-glow', 'pr-cover-glow pr-cover-moon-glow', 'pr-cover-sun', 'pr-cover-moon',
            'pr-cover-clouds-high', 'pr-classic-clouds', 'pr-cover-wisps'].map(layer => h('div', { key: layer, className: layer })),
        ] : [h(CoverScenes, { key: 'scenes', ...coverScene, preload: current === scheduled ? next : scheduled })]),
      ) : null,
      h(
        'div',
        { className: 'pr-landing-card' },
        h(
          'header',
          { className: 'pr-landing-top' },
          h(
            'div',
            { className: 'pr-landing-brand', ...coverPointerEvents },
            h(PR.AppIcon, { className: 'pr-logo', size: 46 }),
            h('span', { className: 'pr-landing-brand-name' }, PR.t('app.name')),
            decorated ? h('span', { className: 'pr-landing-period' },
              h('span', { className: 'pr-landing-period-local' }, PR.t('landing.localLight') + ' · '),
              PR.t('landing.period.' + coverPeriod),
            ) : null,
          ),
          h(
            'div',
            { className: 'pr-landing-top-actions' },
            h(PR.HomeAccount),
            h(PR.TourHelp, { onStart: props.onTour, onManual: props.onManual, disabled: !!state.loading }),
            PR.settingsFeature?.Button ? h(PR.settingsFeature.Button) : null,
            h(PR.IconButton, {
              icon: state.theme !== 'light' ? 'sun' : 'moon',
              title: state.theme !== 'light' ? PR.t('toolbar.themeLight') : PR.t('toolbar.themeDark'),
              onClick: function () {
                if (typeof actions.toggleTheme === 'function') actions.toggleTheme();
              },
            }),
          ),
        ),
        h(
          'div',
          { className: 'pr-landing-hero', lang: 'en' },
          h('span', { className: 'pr-landing-emblem', 'aria-hidden': 'true' },
            h('span', { className: 'pr-landing-emblem-surface', 'data-cover-surface': 'emblem' },
              h('span', { className: 'pr-landing-emblem-art' },
                h(PR.AppIcon, { size: 110 }), decorated ? h(PR.CoverEdge) : null,
              ),
            ),
          ),
          h('div', { className: 'pr-landing-quote' },
            h('div', { className: 'pr-landing-lettering' },
              h('h1', { className: 'pr-landing-greeting' },
                h('span', { className: 'pr-landing-greeting-lead', 'data-cover-surface': 'ink' }, PR.t('landing.greeting'),
                  h('span', { className: 'pr-cover-baseline', 'aria-hidden': 'true' }), decorated ? h(PR.CoverEdge) : null), ' ',
                h('span', { className: 'pr-landing-greeting-script', 'data-cover-surface': 'ink', ref: scriptRef }, PR.t('landing.greetingAccent'),
                  h('span', { className: 'pr-cover-baseline', 'aria-hidden': 'true' }), decorated ? h(PR.CoverEdge) : null),
              ),
              decorated && scene ? h('div', { className: 'pr-landing-ground', 'aria-hidden': 'true' },
                h('span', { className: 'pr-landing-greeting-script pr-landing-projection pr-landing-projection-sun' }, PR.t('landing.greetingAccent')),
                h('span', { className: 'pr-landing-greeting-script pr-landing-projection pr-landing-projection-moon' }, PR.t('landing.greetingAccent')),
              ) : null,
            ),
          ),
        ),
        state.error
          ? h(PR.ErrorBanner, {
              error: state.error,
              onDismiss: actions.clearError,
              onRetry: function () {
                actions.openLastProject();
              },
            })
          : null,
        h('div', {className:'pr-workspaces'}, [true,false].map(read =>
          h('button', {key:String(read),type:'button', 'aria-haspopup':'dialog',
            className:'pr-landing-openbar pr-workspace ' + (read ? 'pr-landing-library' : 'pr-landing-pick'),
            disabled:!!state.loading, 'data-cover-surface':'glass',
            onClick:read ? PR.library?.open : () => setWriteOpen(true)},
            h(WorkspaceMark, {read}),
            h('span', {className:'pr-workspace-label'},
              h('strong',null,read ? 'PaperRead' : 'PaperWrite'),
              h('span',null, read ? (PR.lang==='en'?'Browse library':'阅读文献') :
                state.loading ? loadingLabel : (PR.lang==='en'?'Open a project':'写作工程'))),
            h(PR.Icon, {name:'arrowRight',size:18}),
            decorated ? h(PR.CoverEdge) : null))),
        writeOpen && h(PR.Modal, {open:true, title:'PaperWrite', width:480,
          onClose:()=>setWriteOpen(false), className:'pr-write-dialog'},
        h(
          'form',
          { className: 'pr-write-open', onSubmit: handlePathSubmit },
          h(
            PR.Button,
            {
              variant: 'primary',
              size: 'md',
              icon: 'folder',
              className: 'pr-write-folder',
              'aria-label': state.loading ? loadingLabel : PR.t('landing.pick'),
              disabled: !!state.loading,
              onClick: function () {
                setWriteOpen(false);
                actions.openProjectDialog();
              },
            },
            state.loading ? loadingLabel : PR.t('landing.pick'),
          ),
          h('input', {
            type: 'text',
            className: 'pr-path-input',
            value: manualPath,
            disabled: !!state.loading,
            placeholder: PR.t('landing.pathPlaceholder'),
            'aria-label': PR.t('landing.pathLabel'),
            spellCheck: false,
            onChange: function (event) {
              setManualPath(event.target.value);
            },
          }),
          h(
            PR.Button,
            {
              type: 'submit',
              size: 'md',
              disabled: !!state.loading || !String(manualPath || '').trim(),
            },
            PR.t('landing.openPath'),
          ),
        )),
        recentList.length
          ? h(
              'section',
              { className: 'pr-recent', 'aria-labelledby': 'pr-landing-recent-title' },
              h('h2', { id: 'pr-landing-recent-title', className: 'pr-recent-label' }, PR.t('landing.recent')),
              h(
                'div',
                { className: 'pr-recent-list', 'data-cover-surface': 'glass', 'data-many-projects': recentList.length >= 4 || undefined },
                decorated ? h(PR.CoverEdge) : null,
                h('div',{className:'pr-recent-scroll',ref:historyRef},
                recentList.map(function ({path:itemPath,paper},index) {
                  if (paper) {
                    let page;
                    try { page = Number(window.localStorage.getItem(paper.positionKey)); } catch {}
                    const info = [paper.detail || 'PDF',page>0 && (PR.lang==='en'?'Page '+page:'第 '+page+' 页')].filter(Boolean).join(' · ');
                    return h('div',{key:'pdf:'+paper.id,className:'pr-recent-card', 'data-kind':'read',
                      onContextMenu:event=>openCardContextMenu(event,null,paper)},
                      h('button',{type:'button',className:'pr-recent-open',disabled:!!state.loading,
                        title:paper.title,'aria-label':(PR.lang==='en'?'Continue reading ':'继续阅读 ')+paper.title,onClick:()=>openPaper(paper)},
                        h(RecentIcon,{read:true,index}),
                        h('span',{className:'pr-recent-meta'},
                          h('span',{className:'pr-recent-name'},paper.title),
                          h('span',{className:'pr-recent-dir'},info)),
                        h('span',{className:'pr-recent-cta'},h('span',null,PR.t('landing.openRecent')),
                          h(PR.Icon,{name:'arrowRight',size:14}))),
                      h(PR.stats.ProjectTime,{reading:true,usage:projectUsage.get(PR.projectPathKey('pdf:'+paper.id))}));
                  }
                  const info = splitProjectPath(itemPath);
                  const customName =
                    typeof PR.lookupProjectAlias === 'function'
                      ? PR.lookupProjectAlias(aliases, itemPath)
                      : aliases[itemPath] && aliases[itemPath].trim()
                        ? aliases[itemPath].trim()
                        : '';
                  const displayName = customName || info.name || itemPath;
                  const isRenaming = !!(renameDraft && renameDraft.path === itemPath);
                  return h(
                    'div',
                    {
                      className: PR.util.cls('pr-recent-card', isRenaming && 'pr-recent-card-editing', state.loading && 'pr-recent-card-disabled'),
                      key: itemPath,
                      'data-project-path': itemPath,
                      'data-kind':'write',
                      onClick: function () {
                        if (isRenaming || state.loading) return;
                        actions.openPath(itemPath);
                      },
                      onContextMenu: function (event) {
                        openCardContextMenu(event, itemPath);
                      },
                    },
                    h(isRenaming ? 'div' : 'button', {
                      className: 'pr-recent-open',
                      type: isRenaming ? undefined : 'button',
                      'aria-label': isRenaming ? undefined : PR.t('landing.recentOpen')+' '+displayName,
                      disabled: isRenaming ? undefined : !!state.loading,
                    },
                      h(RecentIcon,{read:false,index}),
                      h('span', { className: 'pr-recent-meta' },
                        isRenaming ? h('input', {
                            ref: renameInputRef,
                            type: 'text',
                            className: 'pr-recent-rename-input',
                            value: renameDraft.value,
                            placeholder: PR.t('landing.recentRenamePh'),
                            onClick: function (event) {
                              event.stopPropagation();
                            },
                            onChange: function (event) {
                              const val = event.target.value;
                              setRenameDraft(function (prev) {
                                return prev ? { path: prev.path, value: val } : null;
                              });
                            },
                            onKeyDown: function (event) {
                              event.stopPropagation();
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                commitRenameProject();
                              } else if (event.key === 'Escape') {
                                event.preventDefault();
                                setRenameDraft(null);
                              }
                            },
                            onBlur: commitRenameProject,
                          })
                          : h('span', { className: 'pr-recent-name' }, displayName),
                        h('span', { className: 'pr-recent-dir' }, customName ? itemPath : info.dir || itemPath),
                      ),
                      !isRenaming ? h('span', { className: 'pr-recent-cta' },
                          h('span', null, PR.t('landing.openRecent')),
                          h(PR.Icon, { name: 'arrowRight', size: 14 }),
                      ) : null,
                    ),
                    !isRenaming ? h(PR.stats.ProjectTime, { usage: projectUsage.get(PR.projectPathKey(itemPath)) }) : null,
                  );
                })),
              ),
            )
          : null,
      ),
      ctxMenu
        ? h(
            'div',
            {
              ref: ctxMenuRef,
              className: 'pr-ctxmenu',
              role: 'menu',
              style: { left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' },
              onContextMenu: function (event) {
                event.preventDefault();
              },
            },
            h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                className: 'pr-ctxmenu-item',
                onClick: function () {
                  if (ctxMenu.paper) return openPaper(ctxMenu.paper);
                  const target = ctxMenu.path;
                  setCtxMenu(null);
                  actions.openPath(target);
                },
              },
              h(PR.Icon, { name: 'bookOpen', size: 15 }),
              h('span', null, ctxMenu.paper ? (PR.lang==='en' ? 'Continue reading' : '继续阅读') : PR.t('landing.recentOpen')),
            ),
            !ctxMenu.paper && h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                className: 'pr-ctxmenu-item',
                onClick: function () {
                  startRenameProject(ctxMenu.path);
                },
              },
              h(PR.Icon, { name: 'annotate', size: 15 }),
              h('span', null, PR.t('landing.recentRename')),
            ),
            !ctxMenu.paper && h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                className: 'pr-ctxmenu-item',
                onClick: function () {
                  copyProjectPath(ctxMenu.path);
                },
              },
              h(PR.Icon, { name: 'copy', size: 15 }),
              h('span', null, PR.t('landing.recentCopyPath')),
            ),
            h('div', { className: 'pr-ctxmenu-sep' }),
            h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                className: 'pr-ctxmenu-item pr-ctxmenu-item-danger',
                onClick: function () {
                  if (!ctxMenu.paper) return removeProjectFromRecent(ctxMenu.path);
                  setCtxMenu(null);
                  PR.library.forget(ctxMenu.paper.id).catch(e=>actions.toast(e.message,'error'));
                },
              },
              h(PR.Icon, { name: 'trash', size: 15 }),
              h('span', null, PR.t('landing.recentRemove')),
            ),
          )
        : null,
    );
  };

  /* ------------------------------------------------------------- page shell -- */

  PR.LayoutApp = function LayoutApp() {
    const store = PR.getStore();
    const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot);
    PR.fx.useSignal("library-ui");
    const reading = PR.library.isOpen();
    const showProject = !!state.project && (!!state.doc || !state.loading);
    const actions = PR.getActions();
    const tour = PR.useGuidedTour(state, actions);
    const [planRoot,setPlanRoot]=React.useState(null);
    const [todoRoot,setTodoRoot]=React.useState(null);
    function showPlan(root,tasks=false){
      setPlanRoot(root);
      setTodoRoot(tasks?root:null);
    }
    React.useEffect(()=>{
      if(!state.project)showPlan(null);
    },[state.project?.root]);
    const planOnly=showProject && !state.doc && !state.project.texFiles?.length && !state.project.mainRelPath && !state.project.demo;
    const planning=showProject && !state.project.demo && (planRoot===state.project.root || planOnly);
    const tasksOpen=planning&&todoRoot===state.project.root;
    React.useEffect(()=>PR.fx.on('outline-show',root=>{
      if(root===state.project?.root){showPlan(root);actions.setPref('tocCollapsed',false);}
    }),[state.project?.root,actions]);
    React.useEffect(()=>PR.fx.on('annotation-list-show',()=>showPlan(null)),[]);
    const readingRef = React.useRef(null);
    const documentKey = showProject && state.doc ? state.project.root + '\n' + state.doc.relPath : '';
    const findExpandsView = !!state.prefs.focusMode || (state.mode === 'diff' && !!state.prefs.onlyChanges);
    const find = PR.useReaderFind(documentKey, readingRef, findExpandsView);
    const navigation = PR.useReaderNavigation({ documentKey, readerRef: readingRef, state });
    const initRef = React.useRef(false);
    const features = PR.featureList();
    const fctx = {
      state: state,
      actions: actions,
      t: PR.t,
      api: PR.api,
      PR: PR,
      store: store,
      app: PR.appContext || null,
    };

    /* expose imperative helpers used by feature modules / actions */
    React.useEffect(
      function () {
        function readerEl() {
          return readingRef.current;
        }
        function selectorSafe(value) {
          return String(value == null ? '' : value).replace(/(["\\])/g, '\\$1');
        }
        PR.appContext = {
          store: store,
          actions: actions,
          readerEl: readerEl,
          scrollToBlock: function (blockId) {
            const el = readerEl();
            if (!el || !blockId) return false;
            const target = el.querySelector('[data-block-id="' + selectorSafe(blockId) + '"]');
            if (!target) return false;
            PR.revealProof(target);
            try {
              target.scrollIntoView({ block: 'center', behavior: PR.motion.scroll() });
            } catch (error) {
              target.scrollIntoView();
            }
            return true;
          },
          scrollToSection: function (sectionId) {
            const el = readerEl();
            if (!el) return false;
            if (!sectionId || sectionId === '__root') {
              el.scrollTo ? el.scrollTo({ top: 0, behavior: PR.motion.scroll() }) : (el.scrollTop = 0);
              return true;
            }
            const target = el.querySelector('[data-pr-sec="' + selectorSafe(sectionId) + '"]');
            if (!target) return false;
            try {
              target.scrollIntoView({ block: 'start', behavior: PR.motion.scroll() });
            } catch (error) {
              target.scrollIntoView();
            }
            return true;
          },
        };
        return function () {
          PR.appContext = null;
        };
      },
      [store, actions],
    );

    /* run feature init() exactly once */
    React.useEffect(function () {
      if (initRef.current) return undefined;
      initRef.current = true;
      const cleanups = [];
      features.forEach(function (feature) {
        if (!feature || typeof feature.init !== 'function') return;
        try {
          const cleanup = feature.init({
            store: store,
            actions: actions,
            PR: PR,
            h: h,
            api: PR.api,
            getState: function () {
              return store.getSnapshot();
            },
            getFctx: PR.getFctx,
          });
          if (typeof cleanup === 'function') cleanups.push(cleanup);
        } catch (error) {
          PR.warn('feature ' + feature.id + '.init failed', error);
        }
      });
      PR.runHook('onAppMounted', PR.getFctx(), []);
      return function () {
        cleanups.reverse().forEach(function (cleanup) {
          try {
            cleanup();
          } catch (error) {
            PR.warn('feature cleanup failed', error);
          }
        });
      };
    }, []);

    /* Auto-open the host-configured default project once when this is a fresh
     * session (no lastProject in localStorage). The reader never auto-opens
     * lastProject — that stays behind the explicit "open recent" action. */
    const autoOpenRef = React.useRef(false);
    React.useEffect(function () {
      if (autoOpenRef.current) return undefined;
      autoOpenRef.current = true;
      PR.bootstrapDefaultProject().catch(PR.util.noop);
      return undefined;
    }, []);

    /* ---- round 2: resizable layout + right-panel extension point ---------- */
    const rootElRef = React.useRef(null);
    const outlinePanelRef = React.useRef(null);
    const rightPanelRef = React.useRef(null);
    const rightPanelNodes = renderFeatureSlots(features, 'rightPanel', fctx);
    const hasRightPanel = rightPanelNodes.length > 0;
    const rightVisible = hasRightPanel && !state.rightFolded;
    const rightPresent = PR.useMotionPresence(hasRightPanel);
    const lastRightNodes = React.useRef([]);
    const lastRightWasPdf = React.useRef(false);
    if (hasRightPanel) {
      lastRightNodes.current = rightPanelNodes;
      lastRightWasPdf.current = state.pdfPreviewOpen;
    }
    else if (!rightPresent) lastRightNodes.current = [];
    const featureRightWidth = featureRightPanelWidth(features);
    const leftPref = planning ? 'planWidth' : 'tocWidth';
    const tocWidth = PR.clampPref(leftPref, state.prefs[leftPref]);
    const pdfPanel = state.pdfPreviewOpen || (rightPresent && !hasRightPanel && lastRightWasPdf.current);
    const rightPref = pdfPanel ? 'pdfPreviewWidth' : 'rightWidth';
    const rightWidth = PR.clampPref(rightPref, state.prefs[rightPref]);
    const readerFontSize = PR.clampPref('readerFontSize', state.prefs.readerFontSize);
    const leftMargin = PR.clampPref('readerMarginLeft', state.prefs.readerMarginLeft);
    const rightMargin = PR.clampPref('readerMarginRight', state.prefs.readerMarginRight);
    const marginTotal = leftMargin + rightMargin || 1;
    /* round 3: second font tier — UI chrome / outline / panels / chat */
    const uiFontSize = PR.util.clamp(state.prefs.uiFontSize || 14, 12, 18);

    /* Round 3: Esc clears the persistent reader selection (the feature layer may
     * also clear it for its popup; both are idempotent). */
    React.useEffect(
      function () {
        function handleKey(event) {
          if (event.key !== 'Escape') return;
          const snapshot = store.getSnapshot();
          if (!snapshot.selection) return;
          if (typeof actions.clearSelection === 'function') actions.clearSelection();
        }
        if (typeof document !== 'undefined' && document.addEventListener) {
          document.addEventListener('keydown', handleKey);
        }
        return function () {
          if (typeof document !== 'undefined' && document.removeEventListener) {
            document.removeEventListener('keydown', handleKey);
          }
        };
      },
      [store, actions],
    );

    /* A feature-provided rightPanelWidth is the initial width only when the user
     * has no stored preference yet. */
    const rightDefaultApplied = React.useRef(false);
    React.useEffect(
      function () {
        if (state.pdfPreviewOpen || rightDefaultApplied.current || !hasRightPanel || !featureRightWidth) return undefined;
        rightDefaultApplied.current = true;
        const pref = store.getSnapshot().prefs;
        if (pref.rightWidth === PR.DEFAULT_PREFS.rightWidth && typeof actions.setRightWidth === 'function') {
          actions.setRightWidth(featureRightWidth);
        }
        return undefined;
      },
      [hasRightPanel, featureRightWidth, state.pdfPreviewOpen],
    );

    const toastEl = h(PR.ToastHost, { toast: state.toast, onDismiss: actions.dismissToast });
    const overlayNodes = renderFeatureSlots(features, 'overlays', fctx);
    const styleEl = h('style', null, PR.cssText());
    /* vendored KaTeX stylesheet (served by the host plugin; no CDN) */
    const katexEl = h('link', { key: 'katex-css', rel: 'stylesheet', href: PR.katexCssHref ? PR.katexCssHref() : '/paperread/assets/katex/katex.min.css' });

    /* One stable root keeps feature overlays (controllers/dialogs) mounted while
     * switching between the onboarding page and the reader. */
    let content;
    if (!showProject) {
      content = h(PR.Landing, { state: state, actions: actions, onTour: tour.start, onManual: tour.openManual });
    } else {
      const belowNodes = renderFeatureSlots(features, 'belowToolbar', fctx);
      const sidebarTopNodes = renderFeatureSlots(features, 'sidebarTop', fctx);
      const sidebarNodes = renderFeatureSlots(features, 'sidebarPanel', fctx);
      const tocCollapsed = !!state.prefs.tocCollapsed;
      const showProgress = !!state.loading && state.loading.kind !== 'project';
      content = h(
        React.Fragment,
        null,
        h(PR.Toolbar, { reading, state: state, actions: actions, features: features, fctx: fctx, onManual: tour.openManual }),
        belowNodes,
        h(
          'div',
          { className: 'pr-main', 'data-outline-open': !tocCollapsed, 'data-chat-open': rightVisible },
          h('aside', { className: 'pr-sidebar', ref: outlinePanelRef, 'aria-label': PR.t('toc.title') },
            h('div', { className: 'pr-sidebar-head' },
              h(PR.IconButton, {
                icon: tocCollapsed ? 'panelOpen' : 'panelClose',
                title: PR.t(tocCollapsed ? 'toc.expand' : 'toc.collapse'),
                className: PR.util.cls('pr-sidebar-toggle', tocCollapsed && 'pr-toc-reopen'),
                'aria-expanded': !tocCollapsed,
                'aria-controls': 'pr-outline-content',
                onClick: () => actions.setPref('tocCollapsed', !tocCollapsed),
              }),
              state.project.demo ? h('div',{className:'pr-sidebar-title'},PR.t('toc.title')) :
              h('div',{className:'pr-sidebar-title wp-tabs','aria-hidden':tocCollapsed,inert:tocCollapsed?'':undefined},
                h('button',{'aria-pressed':!planning,disabled:planOnly,onClick:()=>showPlan(null)},PR.t('toc.title')),
                h('button',{'aria-pressed':planning&&!tasksOpen,onClick:()=>showPlan(state.project.root)},PR.lang==='en'?'Outline':'写作大纲'),
                h('button',{'aria-pressed':!!tasksOpen,onClick:()=>showPlan(state.project.root,true)},PR.lang==='en'?'Tasks':'待办事项')),
            ),
            h('div', {
                className: 'pr-sidebar-body', id: 'pr-outline-content',
                'aria-hidden': tocCollapsed, inert: tocCollapsed ? '' : undefined,
              },
                !state.project.demo && h(PR.WritingPlan,{key:state.project.root,state,actions,active:planning,tasksOpen,showOutline:(tasks=false)=>showPlan(state.project.root,tasks)}),
                sidebarTopNodes.length ? h('div', { className: 'pr-sidebar-top' }, sidebarTopNodes) : null,
                sidebarNodes.length ? h('div', { className: 'pr-sidebar-extra' }, sidebarNodes) : null,
                h(PR.Toc, { state: state, actions: actions, fctx: fctx, scrollRef: readingRef }),
            ),
          ),
          h(PRDivider, {
                key: 'div-toc',
                value: tocWidth, folded: tocCollapsed,
                minimum: () => parseFloat(getComputedStyle(rootElRef.current).getPropertyValue('--wp-min')) || 220,
                onFold: folded => actions.setPref('tocCollapsed', folded),
                maximum: w => planning ? Math.min(4096,w-(pdfPanel && rightVisible ? Math.min(220,Math.max(128,w*.16)) : Math.min(420,Math.max(210,w*.23)))-(rightVisible?226:0)-6) : Math.min(520,w*.36),
                measure: () => outlinePanelRef.current?.offsetWidth || tocWidth,
                title: PR.t('toolbar.toggleToc') + ' / ' + PR.t('toolbar.dragHint'),
                onCommit: function (px) {
                  if (planning) actions.setPref(leftPref, PR.clampPref(leftPref, px));
                  else actions.setTocWidth?.(px);
                },
                onReset: function () {
                  if (planning) actions.setPref(leftPref, 360);
                  else actions.setTocWidth?.(300);
                },
              }),
          h(
            'div',
            { className: 'pr-readerpane', tabIndex: -1, ref: readingRef, onClick: navigation.followReference },
            showProgress ? h('div', { className: 'pr-progress' }, h('div', { className: 'pr-progress-bar' })) : null,
            planOnly ? h('div',{className:'wp-start'},
              h('h2',null,PR.lang==='en'?'Start with an outline':'从写作大纲开始'),
              h('p',null,PR.lang==='en'?'No .tex file yet. Plan your paper before creating one.':'当前文件夹还没有 .tex 文件。可以先整理大纲，添加正文后再重新打开工程。'),
              h(PR.Button,{onClick:()=>{actions.setPref('tocCollapsed',false);showPlan(state.project.root);window.dispatchEvent(new Event('wp-edit'));}},PR.lang==='en'?'Edit outline':'编辑大纲')) :
            state.error
              ? h(PR.ErrorBanner, {
                  error: state.error,
                  onDismiss: actions.clearError,
                  onRetry: function () {
                    actions.reload();
                  },
                })
              : null,
            !planOnly && h(PR.DocView, { state: state, actions: actions, fctx: { ...fctx, readerReferenceLinks: true },
              finding: find.open || navigation.expanded }),
          ),
          navigation.canReturn ? h('div', { className: 'pr-reference-return' },
            h(PR.Button, { size: 'sm', onClick: navigation.returnToReference }, PR.t('reader.returnReference'))) : null,
          find.open ? h(PR.ReaderFind, { key: documentKey, readerRef: readingRef, inputRef: find.inputRef,
            onClose: find.close, expandsView: findExpandsView }) : null,
          (hasRightPanel || state.doc)
            ? h(PRDivider, {
                key: 'div-right',
                value: rightWidth, invert: true, folded: !rightVisible,
                minimum: () => 220,
                maximum: w => Math.min(2400,w-(tocCollapsed?44:(outlinePanelRef.current?.offsetWidth||0)+6)-6-
                  (pdfPanel?Math.min(220,Math.max(128,w*.16)):Math.min(420,Math.max(210,w*.23)))),
                onFold: folded => {
                  // Keep the mounted PDF, active stream and unsent chat draft intact.
                  if (hasRightPanel) actions.setRightFolded(folded);
                  else if (folded) actions.setRightFolded(true);
                  else if (lastRightWasPdf.current) actions.setPdfPreviewOpen(true);
                  else PR.chat.open(fctx);
                },
                measure: () => rightPanelRef.current?.offsetWidth || rightWidth,
                title: PR.t('toolbar.rightPanel') + ' / ' + PR.t('toolbar.dragHint'),
                onCommit: px => actions.setPref(rightPref, PR.clampPref(rightPref, px)),
                onReset: function () {
                  if (state.pdfPreviewOpen) {
                    actions.setPref('pdfPreviewWidth', PR.DEFAULT_PREFS.pdfPreviewWidth);
                    return;
                  }
                  const reset =
                    featureRightWidth || (PR.DEFAULT_PREFS && PR.DEFAULT_PREFS.rightWidth) || 360;
                  if (typeof actions.setRightWidth === 'function') actions.setRightWidth(reset);
                },
              })
            : null,
          rightPresent
            ? h(
                'aside',
                { className: 'pr-rightpanel', ref: rightPanelRef, id: pdfPanel ? 'pr-pdf-panel' : 'pr-chat-panel',
                  'aria-label': PR.t(pdfPanel ? 'pdf.preview' : 'toolbar.rightPanel'),
                  'aria-hidden': !rightVisible, inert: rightVisible ? undefined : '' },
                h('div', { className: 'pr-rightpanel-body' }, lastRightNodes.current),
              )
            : null,
        ),
      );
    }

    return h(
      'div',
      {
        className: PR.util.cls('pr-root', !showProject && !reading && 'pr-onboarding', showProject && state.project.demo && 'pr-demo-project'),
        ref: rootElRef,
        'data-outline-open': !state.prefs.tocCollapsed,
        'data-writing-plan': !!planning,
        'data-pdf-preview': pdfPanel && !state.rightFolded,
        'data-comfort': state.theme === 'comfort' ? PR.comfortPalette(state.prefs.comfortPalette) : undefined,
        'data-cover-skin': PR.coverSkin(state.prefs.coverSkin),
        style: {
          '--pr-comfort-warmth': PR.clampPref('comfortWarmth', state.prefs.comfortWarmth) / 100,
          '--pr-font-size': readerFontSize + 'px',
          '--pr-reader-margin-left': leftMargin + 'px',
          '--pr-reader-margin-right': rightMargin + 'px',
          '--pr-reader-margin-left-share': leftMargin / marginTotal,
          '--pr-reader-margin-right-share': rightMargin / marginTotal,
          '--pr-ui-font-size': uiFontSize + 'px',
          '--pr-toc-width': tocWidth + 'px',
          '--pr-right-width': rightWidth + 'px',
        },
      },
      styleEl,
      katexEl,
      (!reading || showProject) && h('div', {
        inert: reading ? '' : undefined, 'aria-hidden':reading || undefined,
        style: reading ? {opacity:0,pointerEvents:'none',position:'absolute',inset:0,zIndex:-1} : undefined,
        key: showProject ? 'project' : 'home',
        className: PR.util.cls('pr-app-screen', showProject ? 'pr-app-screen-project' : 'pr-app-screen-home'),
      }, content),
      reading && h(PR.library.Workspace,{key:state.project?.root||'read',project:state.project,close:PR.library.close}),
      overlayNodes,
      h(PR.GlassOptics, { settingsOnly: PR.coverSkin(state.prefs.coverSkin) !== 'ornate' }),
      tour.overlay,
      toastEl,
      h(PR.TooltipLayer, { rootRef: rootElRef, documentKey,
        referenceGlass: state.prefs.annotationGlass === true && PR.coverSkin(state.prefs.coverSkin) === 'ornate' }),
    );
  };
})();
