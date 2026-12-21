/* The guided tour uses the same reader and editing actions as a real paper. */
(function () {
  'use strict';

  const steps = [
    { id: 'outline', selector: '[data-tour-section="s1"], .pr-toc-reopen' },
    { id: 'bilingual', selector: '.pr-readerpane .pr-block[data-block-id="p2"]', reveal: true },
    { id: 'annotation', selector: '.pr-readerpane .pr-sent[data-sid="p2:0"]:not(.pr-zh-sent)', reveal: true },
    { id: 'review', selector: '.pr-readerpane .pr-sent[data-ai-review][data-block="p6"]:not(.pr-zh-sent), .pr-readerpane .pr-block[data-block-id="p6"]', reveal: true },
    { id: 'compare', selector: '[data-tour-compare]' },
    { id: 'writing', selector: '.pr-tour-chat-target' },
    { id: 'settings', selector: '.pr-tour-settings-target' },
    { id: 'autonomous', selector: '.pr-tour-settings-target', information: true },
  ];
  const finishIndex = steps.length;
  const soundKey = 'paperread.tourMuted';

  function useTourSound() {
    const [muted, setMuted] = React.useState(function () {
      try { return window.localStorage.getItem(soundKey) === '1'; } catch (error) { return false; }
    });
    const audio = React.useRef(null);
    const mutedRef = React.useRef(muted);

    function prepare() {
      if (mutedRef.current || !window.AudioContext) return;
      try {
        if (!audio.current) audio.current = new window.AudioContext();
        if (audio.current.state === 'suspended') audio.current.resume().catch(PR.util.noop);
      } catch (error) { /* The visual tour also works without audio. */ }
    }

    function toggle() {
      const next = !mutedRef.current;
      mutedRef.current = next;
      setMuted(next);
      try { window.localStorage.setItem(soundKey, next ? '1' : '0'); } catch (error) { /* optional preference */ }
      if (next && audio.current && audio.current.state === 'running') audio.current.suspend().catch(PR.util.noop);
      if (!next) prepare();
    }

    const play = React.useCallback(function (finished) {
      const context = audio.current;
      if (mutedRef.current || !context || context.state !== 'running') return;
      const notes = finished ? [523.25, 659.25, 783.99, 1046.5] : [783.99];
      const now = context.currentTime;
      notes.forEach(function (frequency, index) {
        const start = now + index * 0.115;
        const length = finished ? 0.46 : 0.20;
        const tone = context.createOscillator();
        const envelope = context.createGain();
        tone.type = 'sine';
        tone.frequency.value = frequency;
        envelope.gain.setValueAtTime(0.0001, start);
        envelope.gain.exponentialRampToValueAtTime(finished ? 0.045 : 0.020, start + 0.028);
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
        tone.connect(envelope).connect(context.destination);
        tone.start(start);
        tone.stop(start + length);
      });
    }, []);

    React.useEffect(function () {
      return function () {
        if (audio.current) audio.current.close().catch(PR.util.noop);
      };
    }, []);
    return { muted, prepare, toggle, play };
  }

  function useStepCompletion(stepIndex, completed, diffReady, state, onComplete) {
    const step = steps[stepIndex];
    const id = step && step.id;
    PR.fx.useSignal('annotations-ui');

    React.useLayoutEffect(function () {
      if (completed) return undefined;
      if (id === 'outline') {
        return PR.fx.on('tour-outline', function (section) {
          if (section === 's1') onComplete(stepIndex);
        });
      }
      if (id === 'bilingual') {
        let timer;
        const unsubscribe = PR.fx.on('tour-alignment', function (event) {
          if (!event.sid.startsWith('p2:')) return;
          window.clearTimeout(timer);
          if (event.highlighted) timer = window.setTimeout(function () { onComplete(stepIndex); }, 560);
        });
        return function () { unsubscribe(); window.clearTimeout(timer); };
      }
      if (id === 'settings') {
        let opened = PR.settingsFeature.isOpen();
        return PR.fx.on('settings-ui', function () {
          if (PR.settingsFeature.isOpen()) opened = true;
          else if (opened) onComplete(stepIndex);
        });
      }
      return undefined;
    }, [id, stepIndex, completed, onComplete]);

    React.useEffect(function () {
      if (completed || state.loading) return;
      if (id === 'compare' && diffReady) onComplete(stepIndex);
      if (!['annotation', 'review', 'writing'].includes(id) || PR.annotations.isEditorOpen()) return;
      const annotations = state.annotations || [];
      const achieved = id === 'annotation'
        ? annotations.some(function (entry) { return entry.blockId === 'p2' && entry.sentenceId && (entry.note || '').trim(); })
        : annotations.some(function (entry) {
          return entry.id === state.project.demo[id === 'writing' ? 'writingId' : 'reviewId'] && entry.status === 'applied';
        });
      if (achieved) onComplete(stepIndex);
    });
  }

  function CompletionMark() {
    return h('div', { className: 'pr-tour-award', 'aria-hidden': true },
      h('div', { className: 'pr-tour-proof-mat' }),
      h('div', { className: 'pr-tour-proof-back' }),
      h('div', { className: 'pr-tour-proof-sheet' },
        h('span', { className: 'pr-tour-proof-heading' }),
        h('span', { className: 'pr-tour-proof-lines' }),
        h('span', { className: 'pr-tour-proof-table' }),
        h('span', { className: 'pr-tour-proof-fold' }),
      ),
      h('div', { className: 'pr-tour-proof-seal' }, h(PR.Icon, { name: 'check', size: 23 })),
    );
  }

  PR.TourHelp = function TourHelp(props) {
    const [open, setOpen] = React.useState(false);
    const menuRef = React.useRef(null);
    React.useEffect(function () {
      if (!open) return undefined;
      function closeOutside(event) {
        if (!menuRef.current || !menuRef.current.contains(event.target)) setOpen(false);
      }
      document.addEventListener('pointerdown', closeOutside);
      document.addEventListener('focusin', closeOutside);
      return function () {
        document.removeEventListener('pointerdown', closeOutside);
        document.removeEventListener('focusin', closeOutside);
      };
    }, [open]);
    return h('div', {
      className: 'pr-help-menu',
      ref: menuRef,
      onKeyDown: function (event) {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
          menuRef.current.querySelector('.pr-guide-btn').focus();
        }
      },
    },
    h(PR.Button, {
      variant: 'ghost', size: 'sm', icon: 'help', className: 'pr-guide-btn',
      'aria-label': PR.t('tour.help'), 'aria-expanded': open, 'aria-controls': 'pr-help-options',
      onClick: function () { setOpen(!open); },
    }, PR.t('tour.help')),
    open ? h('div', { className: 'pr-help-options', id: 'pr-help-options' },
      h(PR.Button, { variant: 'ghost', icon: 'play', disabled: props.disabled, onClick: function () {
        setOpen(false);
        props.onStart();
      } }, PR.t('tour.title')),
      h(PR.Button, { variant: 'ghost', icon: 'bookOpen', onClick: function () {
        setOpen(false);
        props.onManual();
      } }, PR.t('landing.guideBtn')),
    ) : null);
  };

  function TourInvitation(props) {
    const busy = props.phase === 'loading';
    const focusRef = React.useRef(null);
    React.useEffect(function () {
      if (focusRef.current) focusRef.current.focus();
    }, [props.phase]);
    function handleKeys(event) {
      if (event.key !== 'Tab') return;
      const dialog = event.currentTarget.closest('[role="dialog"]');
      const buttons = Array.from(dialog.querySelectorAll('button:not(:disabled)'));
      if (!buttons.length) {
        event.preventDefault();
      } else if (event.shiftKey && (document.activeElement === buttons[0] || document.activeElement === focusRef.current)) {
        event.preventDefault();
        buttons[buttons.length - 1].focus();
      } else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) {
        event.preventDefault();
        buttons[0].focus();
      }
    }
    return h(PR.Modal, {
      open: true, width: 490, className: 'pr-tour-invitation', title: PR.t('tour.title'),
      onClose: busy ? null : props.onDismiss, closeOnMask: false, onKeyDown: handleKeys,
      footer: busy ? null : h(React.Fragment, null,
        h(PR.Button, { variant: 'ghost', onClick: props.onDismiss }, PR.t('tour.later')),
        h(PR.Button, { variant: 'primary', icon: 'arrowRight', onClick: props.onStart },
          PR.t(props.phase === 'error' ? 'tour.retry' : 'tour.start')),
      ),
    }, h('div', { className: 'pr-tour-welcome-copy', ref: focusRef, tabIndex: -1 },
      h(PR.AppIcon, { className: 'pr-tour-emblem', size: 53 }),
      h('h2', null, PR.t(busy ? 'tour.loading' : 'tour.welcome')),
      h('p', null, PR.t('tour.intro')),
      busy ? h(PR.Spinner, { label: PR.t('tour.loading') }) : null,
      props.phase === 'error' ? h('p', { className: 'pr-tour-error', role: 'alert' }, PR.t('tour.loadError')) : null,
    ));
  }

  function targetNodes(selector) {
    return (selector || '').split(',').flatMap((part) => part.trim() ? [...document.querySelectorAll(part.trim())] : []);
  }

  function measureTarget(selector, width, height) {
    for (const node of targetNodes(selector)) {
      if (node.closest('[hidden], [inert], [aria-hidden="true"]') || getComputedStyle(node).visibility !== 'visible') continue;
      const { left, top, right, bottom } = node.getBoundingClientRect();
      const clip = { left: 3, top: 3, right: width - 3, bottom: height - 3 };
      for (let parent = node.parentElement; parent && !parent.classList.contains('pr-root'); parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        const box = parent.getBoundingClientRect();
        if (style.overflowX !== 'visible') {
          clip.left = Math.max(clip.left, box.left + parent.clientLeft);
          clip.right = Math.min(clip.right, box.left + parent.clientLeft + parent.clientWidth);
        }
        if (style.overflowY !== 'visible') {
          clip.top = Math.max(clip.top, box.top + parent.clientTop);
          clip.bottom = Math.min(clip.bottom, box.top + parent.clientTop + parent.clientHeight);
        }
      }
      if (Math.min(right, clip.right) - Math.max(left, clip.left) < 9 ||
          Math.min(bottom, clip.bottom) - Math.max(top, clip.top) < 6) continue;
      return {
        left: Math.round(Math.max(clip.left, left - 5)), top: Math.round(Math.max(clip.top, top - 5)),
        right: Math.round(Math.min(clip.right, right + 5)), bottom: Math.round(Math.min(clip.bottom, bottom + 5)),
      };
    }
    return null;
  }

  function positionCard(width, height, cardWidth, contentHeight, target, last) {
    const edge = 14, gap = 13;
    const maxWidth = width - cardWidth - edge;
    const maxHeight = height - edge * 2;
    const fittedHeight = Math.min(contentHeight, maxHeight);
    const clampX = (x) => PR.util.clamp(x, edge, Math.max(edge, maxWidth));
    const clampY = (y) => PR.util.clamp(y, edge, Math.max(edge, height - edge - fittedHeight));
    if (last) return { left: clampX((width - cardWidth) / 2), top: clampY((height - fittedHeight) / 2), maxHeight };
    if (!target) return { left: clampX(maxWidth), top: clampY(height - fittedHeight - edge), maxHeight };
    const candidates = [];
    const nextTo = (left) => candidates.push({ left, top: clampY(target.top), maxHeight });
    if (target.right + gap <= maxWidth) nextTo(target.right + gap);
    if (target.left - gap - cardWidth >= edge) nextTo(target.left - gap - cardWidth);
    const below = height - edge - target.bottom - gap;
    const above = target.top - gap - edge;
    const left = clampX((target.left + target.right - cardWidth) / 2);
    if (below >= 112) candidates.push({ left, top: target.bottom + gap, maxHeight: below });
    if (above >= 112) candidates.push({ left, top: Math.max(edge, target.top - gap - fittedHeight), maxHeight: above });
    if (candidates.length) return candidates.reduce((best, item) =>
      Math.min(fittedHeight, item.maxHeight) > Math.min(fittedHeight, best.maxHeight) ? item : best);
    // A wide target or a short viewport can leave no space beside the card.
    // Keep the controls reachable and reveal as much of the target as possible.
    return { left: clampX(maxWidth), top: above > below ? edge : clampY(height - fittedHeight - edge),
      maxHeight: Math.min(maxHeight, Math.max(112, above, below)) };
  }

  function TourCard(props) {
    const { stepIndex, state, actions } = props;
    const step = steps[stepIndex];
    const last = stepIndex === finishIndex;
    const cardRef = React.useRef(null);
    const titleRef = React.useRef(null);
    const copyRef = React.useRef(null);
    const lesson = step && step.id;
    const [writingStage, setWritingStage] = React.useState('select');
    React.useEffect(() => PR.fx.on('tour-writing-ui', setWritingStage), []);
    PR.fx.useSignal('settings-ui');
    const suspended = PR.settingsFeature.isOpen() || PR.annotations.isEditorOpen();
    React.useEffect(() => {
      if (lesson === 'writing' && state.mode !== 'read') actions.setMode('read');
    }, [lesson, state.mode, actions]);
    const comparing = lesson === 'compare' && state.mode === 'diff';
    const diff = comparing && state.diff;
    const diffReady = !!(diff && diff.original && diff.original.kind === 'file' && diff.original.relPath === state.project.demo.baseline &&
      diff.summary && (diff.summary.mod || diff.summary.add || diff.summary.del));
    const controls = '.pr-diff-tray[data-open="true"] .pr-diff-controls';
    const writingAnnotation = lesson === 'writing' && (state.annotations || []).find((entry) => entry.id === state.project.demo.writingId);
    const writingPhase = props.completed ? 'done' : !state.prefs.chatOpen ? 'open' :
      writingAnnotation?.status === 'replied' ? 'preview' : writingStage;
    const writtenPassage = writingAnnotation?.sentenceId ? '.pr-readerpane .pr-sent[data-sid="' +
      CSS.escape(writingAnnotation.sentenceId) + '"]:not(.pr-zh-sent)' : '';
    const inWritingPane = lesson === 'writing' && ['select', 'request', 'loading'].includes(writingPhase);
    const writingTarget = writingPhase === 'open' ? '.pr-tour-chat-target' :
      writingPhase === 'select' ? '.pr-rightpanel [data-chat-mode="writing"]' :
      inWritingPane ? '.pr-rightpanel .pr-chat-writing-workspace' : writtenPassage;
    const diffResult = '.pr-readerpane .pr-block[data-block-id="p7"] .pr-sent[data-diff="mod"]:not(.pr-zh-sent), ' +
      '.pr-readerpane .pr-block[data-block-id="p7"]';
    const selector = comparing ? (diffReady ? diffResult : controls) :
      lesson === 'writing' ? writingTarget : step?.selector;
    const stage = lesson === 'writing' ? writingPhase : lesson === 'compare' && diffReady ? 'result' : '';
    const [layout, setLayout] = React.useState(null);
    useStepCompletion(stepIndex, props.completed, diffReady, state, props.onComplete);

    React.useLayoutEffect(function () {
      if (suspended || !(step?.reveal || diffReady || lesson === 'writing' && writingPhase === 'preview')) return;
      const node = targetNodes(selector).find((candidate) => !candidate.closest('[hidden], [inert]'));
      if (!node && state.prefs.focusMode && state.focusSectionId) {
        actions.showFullDocument();
        return;
      }
      node?.scrollIntoView({ block: 'center', behavior: PR.motion.scroll() });
    }, [stepIndex, selector, diffReady, state.doc, state.prefs.focusMode, state.focusSectionId, lesson, writingPhase, suspended, actions]);

    React.useLayoutEffect(function () {
      if (!suspended) titleRef.current?.focus({ preventScroll: true });
    }, [stepIndex, suspended]);

    React.useLayoutEffect(function () {
      if (suspended) return undefined;
      let frame = 0;
      let settleUntil = 0;
      function measure(now) {
        frame = 0;
        const card = cardRef.current;
        if (!card) return;
        const width = window.innerWidth;
        const height = window.innerHeight;
        const copy = copyRef.current;
        const contentHeight = card.offsetHeight + Math.max(0, copy.scrollHeight - copy.clientHeight);
        const target = measureTarget(selector, width, height);
        const position = positionCard(width, height, card.offsetWidth, contentHeight, target, last);
        if (!target && inWritingPane) position.left = 14;
        const next = { key: selector, left: Math.round(position.left), top: Math.round(position.top),
          maxHeight: Math.floor(position.maxHeight), target };
        setLayout(function (current) {
          return JSON.stringify(current) === JSON.stringify(next) ? current : next;
        });
        if (now < settleUntil) frame = window.requestAnimationFrame(measure);
      }
      function queueMeasure() {
        if (!frame) frame = window.requestAnimationFrame(measure);
      }
      function followMotion() {
        settleUntil = performance.now() + 360;
        queueMeasure();
      }
      measure(performance.now());
      followMotion();
      const screen = cardRef.current.closest('.pr-root')?.querySelector('.pr-app-screen-project');
      const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(queueMeasure) : null;
      if (observer) {
        observer.observe(cardRef.current);
        for (const node of targetNodes(selector)) observer.observe(node);
      }
      const mutations = screen && typeof MutationObserver === 'function' ? new MutationObserver(queueMeasure) : null;
      mutations?.observe(screen, { childList: true, subtree: true });
      screen?.addEventListener('transitionrun', followMotion);
      screen?.addEventListener('transitionend', queueMeasure);
      window.addEventListener('resize', followMotion);
      window.addEventListener('scroll', queueMeasure, true);
      return function () {
        observer?.disconnect();
        mutations?.disconnect();
        window.cancelAnimationFrame(frame);
        screen?.removeEventListener('transitionrun', followMotion);
        screen?.removeEventListener('transitionend', queueMeasure);
        window.removeEventListener('resize', followMotion);
        window.removeEventListener('scroll', queueMeasure, true);
      };
    }, [selector, stage, suspended, last, inWritingPane, state.doc, state.prefs, state.localeRevision]);

    let demoAction = null;
    let actionLabel = 'tour.step.' + lesson + '.action';
    if (lesson === 'outline') {
      demoAction = function () {
        const node = document.querySelector(state.prefs.tocCollapsed ? '.pr-toc-reopen' : '[data-tour-section="s1"]');
        node?.click();
      };
    } else if (lesson === 'bilingual') {
      if (!state.prefs.showZh || !state.prefs.showSentences) {
        demoAction = function () { actions.setPref({ showZh: true, showSentences: true }); };
      } else {
        actionLabel = 'tour.step.bilingual.preview';
        demoAction = function () { document.querySelector('.pr-readerpane .pr-sent[data-sid="p2:0"]:not(.pr-zh-sent)')?.focus(); };
      }
    } else if (lesson === 'annotation') {
      demoAction = function () { PR.annotations.openSentenceEditor('p2', 'p2:0', { fctx: PR.getFctx() }); };
    } else if (lesson === 'review') {
      const review = (state.annotations || []).find(function (entry) { return entry.id === state.project.demo.reviewId; });
      if (review) demoAction = function () {
        PR.annotations.openEditor(review.blockId, review.quote, {
          fctx: PR.getFctx(), annotationId: review.id, sentenceId: review.sentenceId,
        });
      };
    } else if (lesson === 'compare' && !diffReady) {
      demoAction = function () {
        actions.setMode('diff');
        PR.diffFeature.start(PR.getFctx(), 'file:' + state.project.demo.baseline);
      };
    } else if (lesson === 'writing') {
      if (writingPhase === 'open') demoAction = function () { PR.chat.open(PR.getFctx()); };
      else if (writingPhase === 'select') {
        actionLabel = 'fx.chatMode.writing';
        demoAction = function () { document.querySelector('[data-chat-mode="writing"]')?.click(); };
      } else if (writingPhase === 'request') {
        actionLabel = 'fx.writingPracticeAction';
        demoAction = function () { document.querySelector('.pr-chat-demo-request')?.click(); };
      } else if (writingPhase === 'preview' && writingAnnotation) {
        actionLabel = 'tour.step.writing.openReview';
        demoAction = function () {
          PR.annotations.openEditor(writingAnnotation.blockId, writingAnnotation.quote, { fctx: PR.getFctx(),
            annotationId: writingAnnotation.id, sentenceId: writingAnnotation.sentenceId });
        };
      }
    } else if (lesson === 'settings') {
      demoAction = function () { PR.settingsFeature.open(); };
    } else if (lesson === 'autonomous') {
      demoAction = function () { PR.settingsFeature.open('preview'); };
    }

    const target = layout?.key === selector ? layout.target : null;
    const ready = props.completed || step?.information;
    const prefix = 'tour.step.' + (lesson || (props.fullyPracticed ? 'finish' : 'wrap'));
    return h('div', { className: 'pr-tour-layer', 'data-suspended': suspended || undefined, 'data-lesson': lesson,
      'data-stage': stage || undefined, 'aria-hidden': suspended || undefined, inert: suspended ? '' : undefined },
      h('div', {
        className: PR.util.cls('pr-tour-spotlight', target && 'pr-tour-spotlight-visible', props.completed && 'pr-tour-spotlight-done'),
        'aria-hidden': true,
        style: target ? { left: target.left, top: target.top, width: target.right - target.left, height: target.bottom - target.top } : undefined,
      }),
      last ? h('div', { className: 'pr-tour-scrim', 'aria-hidden': true }) : null,
      h('section', {
        className: PR.util.cls('pr-tour-card', last && 'pr-tour-finish', props.completed && 'pr-tour-confirming'),
        ref: cardRef, 'aria-labelledby': 'pr-tour-step-title',
        'data-positioned': Boolean(layout),
        style: layout ? { translate: layout.left + 'px ' + layout.top + 'px', maxHeight: layout.maxHeight } : undefined,
        onKeyDown: function (event) {
          if (event.key === 'Escape') {
            event.stopPropagation();
            props.onExit();
          }
        },
      },
      h('div', { className: 'pr-tour-card-head' },
        h('span', null, last ? PR.t('tour.title') : PR.t('tour.progress', { current: stepIndex + 1, total: finishIndex })),
        h('div', { className: 'pr-tour-card-controls' },
          h(PR.IconButton, {
            size: 'sm', icon: props.sound.muted ? 'volumeOff' : 'volume',
            title: PR.t(props.sound.muted ? 'tour.unmute' : 'tour.mute'), onClick: props.sound.toggle,
          }),
          h(PR.IconButton, { size: 'sm', icon: 'close', title: PR.t('tour.exit'), onClick: props.onExit }),
        ),
      ),
      h('div', { className: 'pr-tour-progress', 'aria-hidden': true },
        h('span', { style: { width: (last ? 100 : (stepIndex + Number(props.completed)) / finishIndex * 100) + '%' } }),
      ),
      h('div', { className: 'pr-tour-step-copy', key: stepIndex + ':' + stage, ref: copyRef },
        last && props.fullyPracticed ? h(CompletionMark) : null,
        h('h2', { id: 'pr-tour-step-title', ref: titleRef, tabIndex: -1 }, PR.t(prefix + '.title')),
        h('p', null, PR.t(prefix + (stage ? '.' + stage : '') + '.body')),
        last ? h('button', { type: 'button', className: 'pr-tour-explore', onClick: props.onManual, 'data-pr-hint': PR.t('landing.guideBtn') },
          PR.t('tour.explore'), h(PR.Icon, { name: 'arrowRight', size: 15 }),
        ) : null,
        demoAction && !props.completed ? h(PR.Button, { icon: 'arrowRight', size: 'sm', variant: 'ghost', className: 'pr-tour-try', onClick: demoAction }, PR.tf(actionLabel)) : null,
        last ? null : h('div', { className: 'pr-tour-feedback', role: 'status' },
          props.completed ? h(PR.Icon, { name: 'check', size: 15 }) : null,
          PR.t(props.completed ? 'tour.completed' : step.information ? 'tour.readAtYourPace' : 'tour.awaitAction'),
        ),
      ),
      h('div', { className: 'pr-tour-card-foot' },
        last ? null : h(PR.Button, { size: 'sm', variant: 'ghost', disabled: stepIndex === 0, onClick: function () { props.onStep(stepIndex - 1); } }, PR.t('tour.previous')),
        last ? h(PR.Button, { size: 'sm', variant: 'ghost', onClick: props.onExit }, PR.t('tour.continue')) : null,
        h(PR.Button, { size: 'sm', variant: last || ready ? 'primary' : 'default',
          onClick: last ? props.onHome : function () { props.onStep(stepIndex + 1); },
        }, PR.t(last ? 'tour.home' : ready ? 'tour.next' : 'tour.skip')),
      )),
    );
  }

  PR.useGuidedTour = function useGuidedTour(state, actions) {
    const [phase, setPhase] = React.useState('');
    const [session, setSession] = React.useState(null);
    const [manual, setManual] = React.useState('');
    const guideOrigin=React.useRef(null);
    React.useEffect(()=>PR.fx.on('guide-open',({to,origin})=>{
      guideOrigin.current=origin;
      setManual(to);
    }),[]);
    function closeManual(){
      setManual('');
      guideOrigin.current?.focus({preventScroll:true});
      guideOrigin.current=null;
    }
    const checked = React.useRef(false);
    const starting = React.useRef(false);
    const interacted = React.useRef(false);
    const celebrated = React.useRef('');
    const sound = useTourSound();
    const play = sound.play;
    const step = session && session.step;
    const latestCompletion = session?.latestCompletion;
    const fullyPracticed = !!(session && session.done.length === finishIndex);
    const demoRoot = state.project && state.project.demo && state.project.root;

    const completeStep = React.useCallback(function (index) {
      setSession(function (current) {
        if (!current || current.step !== index || current.done.includes(index)) return current;
        return { ...current, done: current.done.concat(index), latestCompletion: index };
      });
    }, []);

    function changeStep(index) {
      setSession(function (current) {
        if (!current) return current;
        const readInformation = index > current.step && steps[current.step]?.information && !current.done.includes(current.step);
        return { ...current, step: index, done: readInformation ? current.done.concat(current.step) : current.done };
      });
    }

    React.useEffect(function () {
      if (demoRoot && latestCompletion !== undefined) play(false);
    }, [latestCompletion, demoRoot, play]);

    React.useEffect(function () {
      if (demoRoot && step === finishIndex && fullyPracticed && celebrated.current !== demoRoot) {
        celebrated.current = demoRoot;
        play(true);
      }
    }, [demoRoot, step, fullyPracticed, play]);

    React.useEffect(function () {
      if (checked.current || state.project || state.loading || state.lastProject || (state.recentProjects || []).length) return;
      checked.current = true;
      PR.api.fast('getOnboardingStatus').then(function (result) {
        const current = PR.getStore().getSnapshot();
        if (!interacted.current && result && result.shouldInvite === true && !current.project && !current.loading) setPhase('invite');
      }).catch(PR.util.noop);
    }, [state.project, state.loading, state.lastProject]);

    React.useEffect(function () {
      if (step !== null && !demoRoot) setSession(null);
    }, [demoRoot, step]);

    function dismiss() {
      if (starting.current) return;
      interacted.current = true;
      setPhase('');
      PR.api.fast('acknowledgeOnboarding').catch(PR.util.noop);
    }

    async function start() {
      if (starting.current || PR.getStore().getSnapshot().loading) return;
      sound.prepare();
      interacted.current = true;
      starting.current = true;
      setManual('');
      setPhase('loading');
      PR.api.fast('acknowledgeOnboarding').catch(PR.util.noop);
      try {
        const result = await actions.openDemoProject();
        if (!result || !result.ok || !result.doc) throw new Error('Unable to open the guided tour sample');
        setPhase('');
        setSession({ step: 0, done: [] });
      } catch (error) {
        const project = PR.getStore().getSnapshot().project;
        if (project && project.demo) actions.goHome();
        setPhase('error');
      } finally {
        starting.current = false;
      }
    }

    function openManual(section) {
      interacted.current = true;
      setPhase('');
      setSession(null);
      setManual(typeof section === 'string' ? section : 'projects');
    }

    const overlay = h(React.Fragment, null,
      phase && (!state.project || phase === 'loading') ? h(TourInvitation, { phase, onStart: start, onDismiss: dismiss }) : null,
      session && demoRoot && state.doc ? h(TourCard, {
        stepIndex: step, state, actions, sound, fullyPracticed,
        completed: session.done.includes(step), onComplete: completeStep,
        onStep: changeStep, onExit: function () { setSession(null); }, onManual: openManual,
        onHome: function () { setSession(null); actions.goHome(); },
      }) : null,
      h(PR.UserGuideModal, { open: !!manual, initialSection: manual, onClose: closeManual }),
    );
    return { overlay, start, openManual };
  };
})();
