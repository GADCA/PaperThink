const readingPositionPrefix = 'paperread.readingPosition:';

PR.registerLocaleDict({
  'reader.resume': '继续上次位置',
  'reader.resumeHelp': '重新打开论文时，回到这篇论文上次读到的段落。',
  'reader.returnReference': '↶ 返回引用处',
  'reader.referenceTarget': '跳到 {n} 的定义',
}, {
  'reader.resume': 'Resume reading',
  'reader.resumeHelp': 'Return to the last paragraph you read when reopening a paper.',
  'reader.returnReference': '↶ Back to reference',
  'reader.referenceTarget': 'Go to the definition of {n}',
});

function byAttribute(container, attribute, value, prefix = '') {
  return value ? container.querySelector(`${prefix}[${attribute}="${CSS.escape(value)}"]`) : null;
}

function blockExcerpt(block) {
  const body = block?.querySelector('.pr-block-body');
  const source = body?.querySelector('.pr-sent') || body;
  return (source?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120);
}

function scrollReader(reader, top) {
  if (typeof reader.scrollTo === 'function') reader.scrollTo({ top, behavior: 'instant' });
  else reader.scrollTop = top;
}

function capturePosition(reader, block, sample = 32) {
  const bounds = reader.getBoundingClientRect();
  if (!block && reader.scrollTop && bounds.height) {
    const doc = reader.querySelector('.pr-doc');
    const docRect = doc?.getBoundingClientRect() || bounds;
    const x = Math.min(bounds.right - 8, Math.max(bounds.left + 8, (docRect.left + docRect.right) / 2));
    for (const y of [sample, 8, 72, 140]) {
      const element = document.elementFromPoint?.(x, bounds.top + Math.min(y, bounds.height - 1));
      block = element?.closest('.pr-block[data-block-id]');
      if (block && reader.contains(block)) break;
      block = null;
    }
    if (!block) {
      const blocks = reader.querySelectorAll('.pr-block[data-block-id]');
      const line = bounds.top + sample;
      let start = 0;
      let end = blocks.length;
      while (start < end) {
        const mid = (start + end) >>> 1;
        if (blocks[mid].getBoundingClientRect().top < line) start = mid + 1;
        else end = mid;
      }
      const previous = blocks[start - 1];
      block = previous?.getBoundingClientRect().bottom >= line ? previous : blocks[start] || previous;
    }
  }
  const anchor = block?.closest('section.pr-section')?.firstElementChild;
  return {
    top: reader.scrollTop,
    id: block?.dataset.blockId,
    file: block?.dataset.prBlockFile,
    excerpt: blockExcerpt(block),
    section: anchor?.dataset.prSec,
    sectionTitle: anchor?.dataset.prSectionTitle,
    offset: block ? block.getBoundingClientRect().top - bounds.top : 0,
  };
}

function locatePosition(reader, position) {
  const block = byAttribute(reader, 'data-block-id', position.id, '.pr-block');
  const matches = (candidate) => candidate && candidate.dataset.prBlockFile === position.file &&
    blockExcerpt(candidate) === position.excerpt;
  let target = matches(block) ? block : null;
  let section = byAttribute(reader, 'data-pr-sec', position.section);
  if (position.sectionTitle && section?.dataset.prSectionTitle !== position.sectionTitle) {
    section = byAttribute(reader, 'data-pr-section-title', position.sectionTitle);
  }
  if (!target && position.excerpt) {
    const scope = section?.parentElement || reader;
    let candidates = Array.from(scope.querySelectorAll('.pr-block[data-block-id]')).filter(matches);
    if (!candidates.length && scope !== reader) {
      candidates = Array.from(reader.querySelectorAll('.pr-block[data-block-id]')).filter(matches);
    }
    if (candidates.length === 1) target = candidates[0];
  }
  const relativeTop = (element) => reader.scrollTop + element.getBoundingClientRect().top - reader.getBoundingClientRect().top;
  const top = target ? relativeTop(target) - position.offset : section ? relativeTop(section) : position.top;
  return { target, top };
}

function referenceTarget(reader, label, entry) {
  if (entry.kind === 'section') {
    const anchor = byAttribute(reader, 'data-pr-sec', entry.targetId);
    return anchor?.nextElementSibling || anchor;
  }
  const block = byAttribute(reader, 'data-block-id', entry.targetId, '.pr-block');
  return block && (byAttribute(block, 'data-pr-equation', label) || block);
}

PR.useReaderNavigation = function ({ documentKey, readerRef, state }) {
  const { mode, prefs, focusSectionId } = state;
  const key = state.project?.demo ? '' : documentKey;
  const restoredKey = React.useRef('');
  const [expanded, setExpanded] = React.useState(false);
  const [canReturn, setCanReturn] = React.useState(false);
  const activeJump = React.useRef(null);
  const scrollMotion = React.useRef(null);
  const highlight = React.useRef(null);

  function clearHighlight() {
    if (!highlight.current) return;
    clearTimeout(highlight.current.timer);
    highlight.current.target.classList.remove(highlight.current.className);
    highlight.current = null;
  }

  function showHighlight(target, className) {
    clearHighlight();
    if (!target?.isConnected) return;
    target.classList.add(className);
    highlight.current = { target, className, timer: setTimeout(clearHighlight, 3400) };
  }

  function stopScrolling(interrupted = false) {
    const motion = scrollMotion.current;
    if (!motion) return;
    cancelAnimationFrame(motion.frame);
    scrollMotion.current = null;
    if (interrupted) motion.onInterrupt?.();
  }

  function animateTo(reader, targetTop, onArrival, onInterrupt) {
    stopScrolling();
    const start = reader.scrollTop;
    const top = PR.util.clamp(targetTop, 0, Math.max(0, reader.scrollHeight - reader.clientHeight));
    const distance = top - start;
    if (Math.abs(distance) < 3 || PR.motion.scroll() === 'instant' || typeof requestAnimationFrame !== 'function') {
      scrollReader(reader, top);
      onArrival();
      return;
    }
    const duration = PR.util.clamp(300 + 76 * Math.log2(1 + Math.abs(distance) / Math.max(1, reader.clientHeight)), 300, 680);
    const motion = { frame: 0, onInterrupt };
    let started;
    const step = (now) => {
      if (scrollMotion.current !== motion) return;
      started ??= now;
      const progress = Math.min(1, (now - started) / duration);
      const eased = progress * progress * (3 - 2 * progress);
      scrollReader(reader, start + distance * eased);
      if (progress < 1) motion.frame = requestAnimationFrame(step);
      else {
        scrollMotion.current = null;
        onArrival();
      }
    };
    scrollMotion.current = motion;
    motion.frame = requestAnimationFrame(step);
  }

  React.useLayoutEffect(() => {
    activeJump.current = null;
    setCanReturn(false);
    setExpanded(false);
    return () => { stopScrolling(); clearHighlight(); };
  }, [documentKey, mode, focusSectionId, prefs.focusMode, prefs.onlyChanges]);

  React.useLayoutEffect(() => {
    const reader = readerRef.current;
    if (!reader || !key) {
      restoredKey.current = '';
      return;
    }
    if (restoredKey.current === key) return;
    restoredKey.current = key;
    let saved;
    try {
      if (prefs.resumeReading) saved = JSON.parse(window.localStorage.getItem(readingPositionPrefix + key));
    } catch (_) { /* Local storage may be unavailable. */ }
    scrollReader(reader, locatePosition(reader, saved && Number.isFinite(saved.top) ? saved : { top: 0 }).top);
  }, [key, prefs.resumeReading, readerRef]);

  React.useEffect(() => {
    const reader = readerRef.current;
    if (!reader || !key || !prefs.resumeReading || mode !== 'read') return;
    let timer = 0;
    const save = () => {
      if (activeJump.current || scrollMotion.current || !reader.isConnected || document.documentElement.dataset.prScreenTransition) return;
      try {
        window.localStorage.setItem(readingPositionPrefix + key, JSON.stringify(capturePosition(reader)));
      } catch (_) { /* Local storage may be unavailable. */ }
    };
    const onScroll = () => {
      if (activeJump.current || scrollMotion.current) return;
      if (!timer) save();
      clearTimeout(timer);
      timer = setTimeout(() => { timer = 0; save(); }, 180);
    };
    reader.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(timer);
      reader.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', save);
    };
  }, [key, mode, prefs.resumeReading, readerRef]);

  function completeJump(reader, jump) {
    const target = referenceTarget(reader, jump.label, jump.entry);
    if (!target) return false;
    const top = reader.scrollTop + target.getBoundingClientRect().top - reader.getBoundingClientRect().top;
    const canGoBack = () => {
      jump.arrival = reader.scrollTop;
      setCanReturn(true);
    };
    animateTo(reader, top - Math.min(reader.clientHeight * 0.24, 150), () => {
      showHighlight(target, 'pr-reference-arrival');
      canGoBack();
    }, canGoBack);
    return true;
  }

  React.useLayoutEffect(() => {
    const jump = activeJump.current;
    const reader = readerRef.current;
    if (!expanded || !jump || jump.arrival != null || !reader) return;
    scrollReader(reader, locatePosition(reader, jump.origin).top);
    if (!completeJump(reader, jump)) { activeJump.current = null; setExpanded(false); }
  }, [expanded, readerRef]);

  React.useEffect(() => {
    const reader = readerRef.current;
    if (!reader) return;
    const onScroll = () => {
      const arrival = activeJump.current?.arrival;
      if (arrival == null || Math.abs(reader.scrollTop - arrival) < reader.clientHeight * 0.85) return;
      activeJump.current = null;
      setCanReturn(false);
    };
    const onInterrupt = () => stopScrolling(true);
    const onKeyDown = (event) => {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) onInterrupt();
    };
    reader.addEventListener('scroll', onScroll, { passive: true });
    reader.addEventListener('wheel', onInterrupt, { passive: true });
    reader.addEventListener('touchstart', onInterrupt, { passive: true });
    reader.addEventListener('keydown', onKeyDown);
    return () => {
      reader.removeEventListener('scroll', onScroll);
      reader.removeEventListener('wheel', onInterrupt);
      reader.removeEventListener('touchstart', onInterrupt);
      reader.removeEventListener('keydown', onKeyDown);
    };
  }, [documentKey, readerRef]);

  return {
    expanded, canReturn,
    followReference(event) {
      const link = event.target.closest?.('[data-pr-follow-reference]');
      const label = link?.dataset.prFollowReference;
      const entry = state.doc?.labels?.[label];
      const reader = readerRef.current;
      if (!link || !entry?.targetId || !reader) return;
      stopScrolling();
      clearHighlight();
      setCanReturn(false);
      const jump = { label, entry, link, origin: capturePosition(reader, link.closest('.pr-block')), arrival: null };
      activeJump.current = jump;
      if (!completeJump(reader, jump)) {
        if (!expanded && (prefs.focusMode || (mode === 'diff' && prefs.onlyChanges))) {
          setCanReturn(false);
          setExpanded(true);
        } else activeJump.current = null;
      }
    },
    returnToReference() {
      const jump = activeJump.current;
      const reader = readerRef.current;
      if (!jump || !reader) return;
      activeJump.current = null;
      setCanReturn(false);
      clearHighlight();
      const origin = locatePosition(reader, jump.origin);
      animateTo(reader, origin.top, () => {
        let block = origin.target;
        if (expanded) {
          (PR.motion.flushScreen || ((update) => update()))(() => setExpanded(false));
          const restored = locatePosition(reader, jump.origin);
          scrollReader(reader, restored.top);
          block = restored.target;
        }
        const link = reader.contains(jump.link) ? jump.link : byAttribute(block || reader, 'data-pr-follow-reference', jump.label);
        link?.focus({ preventScroll: true });
        showHighlight(link, 'pr-reference-origin');
      });
    },
  };
};

PR.cssParts.push(`
button.pr-ref{padding:0;border:0;background:none;font:inherit;color:var(--dsw-alias-brand-primary);cursor:pointer}
button.pr-ref:hover,button.pr-ref:focus-visible{text-decoration:underline;text-underline-offset:.15em}
.pr-main>.pr-reference-return{grid-area:1/3;z-index:4;align-self:end;justify-self:end;margin:0 18px 18px 0}
.pr-reference-return .pr-btn{border-radius:999px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-shadow-2,0 4px 16px #0002)}
.pr-reference-arrival,.pr-reference-origin{
  outline:3px solid var(--dsw-alias-brand-primary);outline-offset:-3px;border-radius:7px;
  box-shadow:0 0 0 8px color-mix(in srgb,var(--dsw-alias-brand-primary) 17%,transparent);
  animation:pr-reference-halo 3.4s ease-out both;
}
.pr-reference-origin{outline-width:2px;outline-offset:2px;border-radius:4px}
@keyframes pr-reference-halo{
  0%,72%{outline-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 8px color-mix(in srgb,var(--dsw-alias-brand-primary) 17%,transparent)}
  100%{outline-color:transparent;box-shadow:0 0 0 8px transparent}
}
@media(prefers-reduced-motion:reduce){.pr-reference-arrival,.pr-reference-origin{animation:none}}
`);
