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

function reviewElement(reader, annotation) {
  if (!annotation || annotation.anchorState === 'unresolved') return null;
  const block = byAttribute(reader, 'data-block-id', annotation.blockId, '.pr-block');
  if (!block) return null;
  const sid = PR.annotationSentenceIds(annotation)[0];
  return byAttribute(block, 'data-sid', sid, '.pr-sent:not(.pr-zh-sent)') || block;
}

// Measure the old sentence before the applied annotation is matched against new text.
PR.captureReviewPosition = function (annotation) {
  const reader = PR.appContext?.readerEl?.();
  if (!reader?.clientHeight) return null;
  const target = reviewElement(reader, annotation);
  if (!target) return null;
  const offset = target.getBoundingClientRect().top - reader.getBoundingClientRect().top;
  // A review opened from the sidebar may have no visible sentence yet.
  const visible = offset >= 0 && offset < reader.clientHeight - 16;
  return {
    id: annotation.id, blockId: annotation.blockId, sid: annotation.sentenceId,
    offset: visible ? offset : reader.clientHeight * .35,
  };
};

// The divider only needs a live node. Avoid searching the entire document or
// extracting text for a reading-position bookmark on pointer movement.
PR.visibleReaderBlock = function(reader, bounds, sample = 32) {
  const doc = reader.querySelector('.pr-doc');
  const docRect = doc?.getBoundingClientRect() || bounds;
  const x = Math.min(bounds.right - 8, Math.max(bounds.left + 8, (docRect.left + docRect.right) / 2));
  for (const y of [sample, 8, 72, 140]) {
    const element = document.elementFromPoint?.(x, bounds.top + Math.min(y, bounds.height - 1));
    const block = element?.closest('.pr-block[data-block-id]');
    if (block && reader.contains(block)) return block;
  }
  return null;
};

function capturePosition(reader, block, sample = 32) {
  const bounds = reader.getBoundingClientRect();
  if (!block && reader.scrollTop && bounds.height) {
    block = PR.visibleReaderBlock(reader, bounds, sample);
    if (!block) {
      const blocks = Array.from(reader.querySelectorAll('.pr-block[data-block-id]'))
        .filter(item => !item.closest('details.pr-thm-proof:not([open])'));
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
  PR.revealProof(target);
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
  const reviewLock = React.useRef(null);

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

  React.useLayoutEffect(() => {
    const position = state.reviewPosition;
    const reader = readerRef.current;
    if (!position || !reader || !documentKey) return;
    const annotation = state.annotations?.find(item => item.id === position.id);
    const applied = reviewElement(reader, annotation);
    // A deletion has no new sentence. Retain the surrounding location without
    // highlighting the sentence that inherited the deleted sentence's index.
    const target = applied || byAttribute(reader, 'data-sid', position.sid, '.pr-sent:not(.pr-zh-sent)') ||
      byAttribute(reader, 'data-block-id', position.blockId, '.pr-block');
    if (!target) return;
    PR.revealProof(target);
    stopScrolling();
    let observer, timer;
    const release = () => {
      clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('pointerdown', release, true);
      window.removeEventListener('wheel', release, true);
      window.removeEventListener('touchstart', release, true);
      window.removeEventListener('keydown', onKey, true);
      reviewLock.current = null;
    };
    const onKey = event => {
      if (['ArrowDown','ArrowUp','PageUp','PageDown','Home','End',' ','Tab','Enter'].includes(event.key)) release();
    };
    const align = () => {
      if (!reviewLock.current || !reader.contains(target)) return;
      const delta = target.getBoundingClientRect().top - reader.getBoundingClientRect().top - position.offset;
      if (Math.abs(delta) >= 1) scrollReader(reader, reader.scrollTop + delta);
    };
    reviewLock.current = { align, expire(running) {
      clearTimeout(timer);
      timer = setTimeout(release, running ? 60000 : 4000);
    } };
    if (applied) showHighlight(applied, 'prfx-review-pulse');
    for (const event of ['pointerdown','wheel','touchstart']) window.addEventListener(event, release, { capture:true, passive:true });
    window.addEventListener('keydown', onKey, true);
    const paper = reader.querySelector('.pr-doc');
    if (paper && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(align);
      observer.observe(paper);
    }
    return release;
  }, [state.reviewPosition, documentKey, readerRef]);

  // Translation batches can change line wrapping without changing total document height.
  React.useLayoutEffect(() => {
    reviewLock.current?.align();
    reviewLock.current?.expire(state.translation?.state === 'running');
  }, [state.reviewPosition, state.translation]);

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
    PR.revealProof(target);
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
/* content-visibility on paragraph bodies clips any halo outside the first line. */
.pr-doc .pr-block>.pr-block-body:has(.pr-reference-origin){content-visibility:visible}
button.pr-ref.pr-reference-origin{
  position:relative;z-index:1;outline:none;box-shadow:none;animation:none;
}
button.pr-ref.pr-reference-origin::after{
  content:"";pointer-events:none;position:absolute;inset:50% -.15em auto;
  height:1.36em;transform:translateY(-50%);border-radius:.23em;
  border:2px solid var(--dsw-alias-brand-primary);box-shadow:0 0 0 4px color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,transparent);
  animation:pr-ref-return 3.4s ease-out both;
}
@keyframes pr-ref-return{0%,72%{opacity:1}100%{opacity:0}}
@media(prefers-reduced-motion:reduce){button.pr-ref.pr-reference-origin::after{animation:none}}
@keyframes pr-reference-halo{
  0%,72%{outline-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 8px color-mix(in srgb,var(--dsw-alias-brand-primary) 17%,transparent)}
  100%{outline-color:transparent;box-shadow:0 0 0 8px transparent}
}
@media(prefers-reduced-motion:reduce){.pr-reference-arrival,.pr-reference-origin{animation:none}}
`);
