/* Shared hover and keyboard hints. The viewport owns their placement. */
(function () {
  'use strict';

  const hintAttribute = 'data-pr-hint';
  const hintSelector = '[' + hintAttribute + '],[data-pr-reference-preview]';
  const hintId = 'paperread-hint';
  const edge = 12;
  const gap = 9;
  const previewDelay = 2000;
  const pinnedAwayDelay = 6000;

  PR.registerLocaleDict({
    'reader.equationPreview': '公式 {number}', 'reader.referencePreview': '引用预览',
    'reader.previewWaiting': '正在准备引用预览', 'reader.previewPin': '固定预览', 'reader.previewUnpin': '取消固定',
  }, {
    'reader.equationPreview': 'Equation {number}', 'reader.referencePreview': 'Reference preview',
    'reader.previewWaiting': 'Preparing reference preview', 'reader.previewPin': 'Pin preview', 'reader.previewUnpin': 'Unpin preview',
  });

  function referencePreview(anchor) {
    const label = anchor.dataset.prReferencePreview;
    if (!label) return null;
    const doc = PR.getStore().getSnapshot().doc;
    const entry = doc?.labels?.[label];
    if (!entry?.targetId) return null;
    const block = PR.fx.model.findBlock(doc, entry.targetId);
    if (block?.t === 'theorem') return { statement: block, title: PR.t('reader.referencePreview') };
    const items = block?.t === 'eq' ? block.items : null;
    if (!items?.length || !items.some((item) => item.html)) return null;
    const target = items.find((item) => item.label === label);
    return { items, title: PR.t('reader.equationPreview', { number: PR.equationNumber(target) || anchor.textContent.trim() }) };
  }

  function nearestRect(anchor, pointer) {
    if (pointer) {
      for (const rect of anchor.getClientRects()) {
        if (pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom) return rect;
      }
    }
    return anchor.getBoundingClientRect();
  }

  PR.TooltipLayer = function TooltipLayer(props) {
    const rootRef = props.rootRef;
    const cardRef = React.useRef(null);
    const togglePin = React.useRef(null);
    const [hint, setHint] = React.useState(null);

    React.useEffect(function () {
      const root = rootRef.current;
      if (!root) return undefined;
      let pending = 0;
      let formulaTimer = 0;
      let leaving = 0;
      let away = 0;
      let pinned = false;
      let offscreen = false;
      let cardHover = false;
      let pinOffset = null;
      let scrollFrame = 0;
      let requested = null;
      let visible = null;
      let pointerAnchor = null;
      let focusAnchor = null;
      const liveLabel = new MutationObserver(function () {
        const label = visible?.getAttribute(hintAttribute)?.trim();
        if (!label) return dismiss();
        const detail = visible.getAttribute('data-pr-hint-detail')?.trim() || '';
        setHint((previous) => previous?.anchor === visible ? { ...previous, label, detail } : previous);
      });

      function findAnchor(node) {
        const anchor = node && node.closest && node.closest(hintSelector);
        return anchor && root.contains(anchor) ? anchor : null;
      }

      function inCard(node) {
        return !!(node && node.nodeType && cardRef.current && cardRef.current.contains(node));
      }

      function dismiss() {
        window.clearTimeout(pending);
        window.clearTimeout(formulaTimer);
        window.clearTimeout(leaving);
        window.clearTimeout(away);
        away = 0;
        pinned = offscreen = cardHover = false;
        window.cancelAnimationFrame(scrollFrame);
        scrollFrame = 0;
        pinOffset = null;
        liveLabel.disconnect();
        visible = requested = null;
        setHint(null);
      }

      function updateAutoClose() {
        if (!pinned || !offscreen || cardHover) {
          window.clearTimeout(away);
          away = 0;
        } else if (!away) away = window.setTimeout(dismiss, pinnedAwayDelay);
      }

      function placePinned() {
        scrollFrame = 0;
        const card = cardRef.current;
        if (!pinned || !pinOffset || !card) return;
        if (!visible?.isConnected) return dismiss();

        const anchor = visible.getBoundingClientRect();
        const pane = visible.closest('.pr-readerpane')?.getBoundingClientRect();
        const paneTop = Math.max(0, pane?.top ?? 0);
        const paneBottom = Math.min(document.documentElement.clientHeight, pane?.bottom ?? Infinity);
        const top = Math.round(anchor.top + pinOffset.y);
        const bottom = top + card.offsetHeight;
        card.style.left = Math.round(anchor.left + pinOffset.x) + 'px';
        card.style.top = top + 'px';
        const hidden = bottom <= paneTop || top >= paneBottom;
        card.style.visibility = hidden ? 'hidden' : '';
        const clippedTop = Math.max(0, paneTop - top);
        const clippedBottom = Math.max(0, bottom - paneBottom);
        card.style.clipPath = !hidden && (clippedTop || clippedBottom)
          ? 'inset(' + clippedTop + 'px -40px ' + clippedBottom + 'px -40px)' : '';
        if (hidden) cardHover = false;
        offscreen = anchor.bottom <= paneTop || anchor.top >= paneBottom;
        updateAutoClose();
      }

      togglePin.current = () => {
        if (!visible?.isConnected) return dismiss();
        pinned = !pinned;
        if (pinned) {
          window.clearTimeout(leaving);
          const card = cardRef.current;
          const rect = visible.getBoundingClientRect();
          if (!card) return dismiss();
          pinOffset = { x: parseFloat(card.style.left) - rect.left, y: parseFloat(card.style.top) - rect.top };
          placePinned();
        } else {
          if (offscreen) return dismiss();
          pinOffset = null;
          if (cardRef.current) cardRef.current.style.clipPath = '';
        }
        setHint((previous) => previous ? { ...previous, pinned } : previous);
        updateAutoClose();
      };

      function show(anchor, pointer, delay, focusedControl) {
        if (pinned) return;
        window.clearTimeout(leaving);
        if (requested === anchor && !focusedControl) return;
        window.clearTimeout(pending);
        window.clearTimeout(formulaTimer);
        requested = anchor;
        pending = window.setTimeout(function () {
          if (anchor.dataset.prReferencePreview) {
            if (!anchor.isConnected) return dismiss();
            visible = anchor;
            liveLabel.disconnect();
            setHint({ anchor, pointer, focusedControl, reference: true });
            formulaTimer = window.setTimeout(() => {
              if (visible !== anchor || !anchor.isConnected) return;
              const preview = referencePreview(anchor);
              if (preview) setHint((previous) => previous?.anchor === anchor ? { ...previous, preview } : previous);
              else dismiss();
            }, previewDelay);
            return;
          }
          const label = anchor.getAttribute(hintAttribute)?.trim();
          if (!label || !anchor.isConnected) return dismiss();
          visible = anchor;
          liveLabel.disconnect();
          liveLabel.observe(anchor, { attributes: true, attributeFilter: [hintAttribute, 'data-pr-hint-detail'] });
          setHint({ anchor, label, pointer, focusedControl, detail: anchor.getAttribute('data-pr-hint-detail')?.trim() || '' });
        }, anchor.dataset.prReferencePreview ? 120 : delay);
      }

      function leave() {
        if (pinned) return;
        window.clearTimeout(pending);
        window.clearTimeout(formulaTimer);
        window.clearTimeout(leaving);
        // A pointer can cross the small gap to read a long card.
        requested = visible;
        leaving = window.setTimeout(dismiss, 145);
      }

      function onPointerOver(event) {
        if (event.pointerType === 'touch') return;
        if (inCard(event.target)) {
          cardHover = true;
          updateAutoClose();
          return window.clearTimeout(leaving);
        }
        if (pinned) return;
        const anchor = findAnchor(event.target);
        if (!anchor || anchor === pointerAnchor) return;
        pointerAnchor = anchor;
        show(anchor, { x: event.clientX, y: event.clientY }, visible ? 65 : 360);
      }

      function onPointerOut(event) {
        if (event.pointerType === 'touch') return;
        if (inCard(event.target)) {
          if (!inCard(event.relatedTarget)) { cardHover = false; updateAutoClose(); }
          if (!inCard(event.relatedTarget) && findAnchor(event.relatedTarget) !== visible && focusAnchor !== visible) leave();
          return;
        }
        const anchor = findAnchor(event.target);
        if (!anchor || anchor === findAnchor(event.relatedTarget)) return;
        if (pointerAnchor === anchor) pointerAnchor = null;
        if (inCard(event.relatedTarget) || focusAnchor === anchor) return;
        if (requested === anchor || visible === anchor) leave();
      }

      function onFocusIn(event) {
        const anchor = findAnchor(event.target);
        if (!anchor || !event.target.matches(':focus-visible')) return;
        focusAnchor = anchor;
        show(anchor, null, visible ? 65 : 150, event.target);
      }

      function onFocusOut(event) {
        if (!focusAnchor || findAnchor(event.target) !== focusAnchor || findAnchor(event.relatedTarget) === focusAnchor) return;
        const previous = focusAnchor;
        focusAnchor = null;
        if (pointerAnchor !== previous && (requested === previous || visible === previous)) leave();
      }

      function onKeyDown(event) {
        if (event.key !== 'Escape') return;
        if (visible) {
          event.preventDefault();
          event.stopPropagation();
        }
        dismiss();
      }

      function onPointerDown(event) {
        if (!pinned && !inCard(event.target)) dismiss();
      }

      function onScroll(event) {
        if (pinned) {
          if (!scrollFrame && !inCard(event.target)) scrollFrame = window.requestAnimationFrame(placePinned);
          return;
        }
        if (!inCard(event.target)) dismiss();
      }

      root.addEventListener('pointerover', onPointerOver, true);
      root.addEventListener('pointerout', onPointerOut, true);
      root.addEventListener('focusin', onFocusIn);
      root.addEventListener('focusout', onFocusOut);
      window.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('pointerdown', onPointerDown, true);
      document.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', dismiss);
      window.addEventListener('blur', dismiss);
      setHint(null);
      return function () {
        window.clearTimeout(pending);
        window.clearTimeout(formulaTimer);
        window.clearTimeout(leaving);
        window.clearTimeout(away);
        window.cancelAnimationFrame(scrollFrame);
        togglePin.current = null;
        liveLabel.disconnect();
        root.removeEventListener('pointerover', onPointerOver, true);
        root.removeEventListener('pointerout', onPointerOut, true);
        root.removeEventListener('focusin', onFocusIn);
        root.removeEventListener('focusout', onFocusOut);
        window.removeEventListener('keydown', onKeyDown, true);
        document.removeEventListener('pointerdown', onPointerDown, true);
        document.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', dismiss);
        window.removeEventListener('blur', dismiss);
      };
    }, [rootRef, props.documentKey]);

    React.useLayoutEffect(function () {
      const card = cardRef.current;
      if (!hint || !card) return undefined;
      if (hint.pinned && card.style.left) return undefined;
      const { anchor, pointer, label, detail } = hint;
      const rect = nearestRect(hint.focusedControl || anchor, pointer);
      const { clientWidth, clientHeight } = document.documentElement;
      const center = pointer && rect.width > 160 ? PR.util.clamp(pointer.x, rect.left + 8, rect.right - 8) : (rect.left + rect.right) / 2;
      const above = rect.top - edge - gap;
      const below = clientHeight - rect.bottom - edge - gap;
      card.style.removeProperty('--pr-formula-preview-size');
      if (hint.preview) {
        card.style.setProperty('--pr-formula-preview-room', Math.max(80, above, below) + 'px');
        const content = card.querySelector('.pr-hint-content');
        const math = card.querySelector('.pr-hint-formula-math');
        if (content && math && content.scrollWidth > content.clientWidth) {
          const size = parseFloat(window.getComputedStyle(math).fontSize);
          const fitted = Math.max(13, size * content.clientWidth / content.scrollWidth);
          if (size - fitted > 0.5) card.style.setProperty('--pr-formula-preview-size', fitted + 'px');
        }
      } else card.style.removeProperty('--pr-formula-preview-room');
      const { offsetWidth: width, offsetHeight: height } = card;
      const topSide = above >= height || above >= below;
      const left = PR.util.clamp(center - width / 2, edge, Math.max(edge, clientWidth - width - edge));
      const top = PR.util.clamp(topSide ? rect.top - height - gap : rect.bottom + gap, edge, Math.max(edge, clientHeight - height - edge));
      card.style.left = Math.round(left) + 'px';
      card.style.top = Math.round(top) + 'px';
      card.style.setProperty('--pr-hint-arrow', Math.round(PR.util.clamp(center - left, 13, Math.max(13, width - 13))) + 'px');
      card.dataset.side = topSide ? 'above' : 'below';
      card.style.visibility = '';

      const control = hint.focusedControl || anchor;
      if (hint.reference) return undefined;
      if (!detail && control.getAttribute('aria-label') === label) return undefined;
      const desc = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
      if (desc.includes(hintId)) return undefined;
      control.setAttribute('aria-describedby', desc.concat(hintId).join(' '));
      return function () {
        const ids = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== hintId);
        if (ids.length) control.setAttribute('aria-describedby', ids.join(' '));
        else control.removeAttribute('aria-describedby');
      };
    }, [hint]);

    if (!hint) return null;
    const preview = hint.preview;
    const pinned = hint.pinned === true;
    return h('div', {
      id: hintId, role: preview ? 'dialog' : 'tooltip', ref: cardRef,
      className: PR.util.cls('pr-hint', hint.detail && 'pr-hint-rich', preview && 'pr-hint-formula', hint.reference && !preview && 'pr-hint-countdown'),
      'aria-label': hint.reference ? preview?.title || PR.t('reader.previewWaiting') : undefined,
      'data-reference-popup': hint.reference ? '' : undefined, 'data-reference-pinned': pinned ? '' : undefined,
      'data-reference-glass': hint.reference && props.referenceGlass ? '' : undefined,
      style: { visibility: 'hidden' }, 'data-prfx-ignore-selection': '1',
    }, preview ? h(React.Fragment, null,
      h('div', { className: 'pr-hint-formula-title' }, preview.title,
        h('button', { type: 'button', className: 'pr-reference-pin', 'aria-label': PR.t(pinned ? 'reader.previewUnpin' : 'reader.previewPin'),
          'aria-pressed': pinned, onClick: () => togglePin.current?.() }, h(PR.Icon, { name: 'pin', size: 15 }))),
      h('div', { className: 'pr-hint-content' }, preview.items ?
        h('div', { className: 'pr-hint-formula-sheet' }, preview.items.map((item, index) => h('div', {
          key: index, className: 'pr-hint-formula-row',
        }, h('div', { className: 'pr-hint-formula-math', dangerouslySetInnerHTML: { __html: item.html || '' } }),
        h('span', { className: 'pr-hint-formula-number' }, PR.equationNumber(item))))) :
        h('div', { className: 'pr-hint-reference-statement' }, PR.renderReferenceStatement(preview.statement))),
    ) : hint.reference ? h('svg', { key: hint.anchor.dataset.prReferencePreview, viewBox: '0 0 24 24', 'aria-hidden': 'true',
      style: { '--pr-preview-duration': previewDelay + 'ms' } },
      h('circle', { cx: 12, cy: 12, r: 9 }), h('circle', { cx: 12, cy: 12, r: 9, pathLength: 1, className: 'pr-hint-countdown-progress' }),
    ) : h('div', { className: 'pr-hint-content' },
      h('div', { className: 'pr-hint-label' }, hint.label),
      hint.detail ? h('div', { className: 'pr-hint-detail' }, hint.detail) : null,
    ));
  };

  PR.cssParts.push(`
.pr-root{
  --pr-hint-surface:#fff;--pr-hint-border:#dce3ec;--pr-hint-ink:#253347;--pr-hint-secondary:#526176;
  --pr-hint-shadow:0 2px 4px #172b4414,0 12px 28px #172b4429;
}
body[data-ds-dark-theme] .pr-root{
  --pr-hint-surface:#272e39;--pr-hint-border:#485368;--pr-hint-ink:#f4f6fb;--pr-hint-secondary:#bec9da;
  --pr-hint-shadow:0 3px 6px #070a1055,0 14px 32px #070a1080;
}
.pr-hint{
  position:fixed;z-index:1900;width:max-content;max-width:min(320px,calc(100vw - 24px));
  border:1px solid var(--pr-hint-border);border-radius:9px;background:var(--pr-hint-surface);
  color:var(--pr-hint-ink);box-shadow:var(--pr-hint-shadow);font:500 12px/1.55 var(--pr-sans);
  animation:pr-hint-in var(--pr-motion-control,175ms) var(--pr-ease-out,ease-out) backwards;
}
.pr-hint-rich{border-radius:12px}
.pr-hint::before{
  content:"";position:absolute;left:calc(var(--pr-hint-arrow) - 4px);width:8px;height:8px;
  border:solid var(--pr-hint-border);background:var(--pr-hint-surface);rotate:45deg;pointer-events:none;
}
.pr-hint[data-side="above"]{--pr-hint-entry:3px;transform-origin:var(--pr-hint-arrow) bottom}
.pr-hint[data-side="below"]{--pr-hint-entry:-3px;transform-origin:var(--pr-hint-arrow) top}
.pr-hint[data-side="above"]::before{bottom:-5px;border-width:0 1px 1px 0}
.pr-hint[data-side="below"]::before{top:-5px;border-width:1px 0 0 1px}
.pr-hint-content{
  position:relative;padding:6px 10px;max-height:min(250px,42vh);overflow:auto;overscroll-behavior:contain;
  overflow-wrap:anywhere;white-space:pre-line;
}
.pr-hint-rich .pr-hint-content{padding:9px 12px 10px}
.pr-hint-rich .pr-hint-label{font-size:13px;font-weight:650}
.pr-hint-detail{margin-top:3px;color:var(--pr-hint-secondary);font-weight:400;white-space:pre-line}
.pr-hint[data-reference-popup]:not([data-reference-glass]){
  --pr-hint-surface:var(--dsw-alias-bg-overlay);--pr-hint-ink:var(--dsw-alias-label-primary);--pr-hint-secondary:var(--dsw-alias-label-secondary);
}
.pr-hint[data-reference-pinned]::before{display:none}
.pr-hint-countdown{border-radius:10px;display:grid;place-items:center;padding:7px;color:var(--dsw-alias-brand-primary)}
.pr-hint-countdown svg{display:block;width:22px;height:22px;transform:rotate(-90deg)}
.pr-hint-countdown circle{fill:none;stroke:currentColor;stroke-width:2.25;opacity:.2}
.pr-hint-countdown .pr-hint-countdown-progress{opacity:1;stroke-dasharray:1;stroke-linecap:round;animation:pr-reference-countdown var(--pr-preview-duration) linear both}
@keyframes pr-reference-countdown{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
@media(prefers-reduced-motion:reduce){.pr-hint-countdown .pr-hint-countdown-progress{animation:none}}
.pr-hint-formula{min-width:min(320px,calc(100vw - 24px));max-width:min(890px,calc(100vw - 24px));border-radius:13px}
.pr-hint-formula .pr-hint-content{padding:7px 12px 12px;max-height:min(470px,calc(var(--pr-formula-preview-room,55vh) - 52px));overflow:auto;white-space:normal}
.pr-hint-formula-title{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 9px 6px 13px;border-bottom:1px solid var(--pr-hint-border);font-size:13px;font-weight:650}
.pr-reference-pin{display:grid;place-items:center;width:28px;height:27px;padding:0;border:1px solid transparent;border-radius:6px;background:none;color:var(--pr-hint-secondary);cursor:pointer}
.pr-reference-pin:hover,.pr-reference-pin[aria-pressed=true]{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}
.pr-reference-pin[aria-pressed=true]{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,transparent)}
.pr-hint-formula-sheet{width:max-content;min-width:100%}
.pr-hint-formula-row{display:grid;grid-template-columns:minmax(max-content,1fr) auto;align-items:center;gap:18px;padding:5px 8px;border-radius:6px}
.pr-hint-formula-math{min-width:max-content;font-size:var(--pr-formula-preview-size,clamp(13px,calc(.78 * var(--pr-font-size)),20px));font-family:var(--pr-serif)}
.pr-hint-formula-math .katex-display{margin:0;text-align:left}
.pr-hint-formula-number{color:var(--pr-hint-secondary);font-family:var(--pr-serif);font-variant-numeric:tabular-nums}
.pr-hint-reference-statement{max-width:min(540px,calc(100vw - 52px));font:400 clamp(14px,var(--pr-font-size),20px)/1.65 var(--pr-serif)}
.pr-hint-reference-statement .pr-theorem{padding:0;margin:0;background:none;border:0}
.pr-hint-reference-statement .pr-block{margin:.35em 0}
.pr-root :is(.prfx-selpop,.prfx-stats-pop,.prfx-sent-review-tip){
  background:var(--pr-hint-surface);border-color:var(--pr-hint-border);box-shadow:var(--pr-hint-shadow);
}
.pr-root .prfx-selpop{border-radius:12px;padding:11px 14px 9px}
.pr-root .prfx-selpop-close{top:5px;right:6px;width:21px;height:21px;font-size:14px}
.pr-root .prfx-selpop-text{padding-right:14px}
.pr-root .prfx-selpop-actions{padding-top:7px;border-top:1px solid var(--pr-hint-border)}
.pr-root .prfx-dict{gap:4px;padding-right:12px}
.pr-root .prfx-dict-word{font-family:var(--pr-serif);font-size:1.24em;color:var(--pr-hint-ink)}
.pr-root .prfx-dict-phonetic,.pr-root .prfx-dict-meaning-pos{color:var(--pr-hint-secondary)}
@keyframes pr-hint-in{from{opacity:0;translate:0 var(--pr-hint-entry,3px);scale:.985}to{opacity:1;translate:0;scale:1}}
`);
})();
