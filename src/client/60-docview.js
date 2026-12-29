/*
 * PaperThink document renderer.
 *
 * Renders the whole Doc (CONTRACT.md §3 + ROUND2 A3 additions) inside the
 * reading pane:
 *   meta header (title/author/affiliations/journal/abstract/keywords) /
 *   root blocks / section tree (pre-order)
 *   blocks: p, eq, list, figure, table, theorem, algorithm, heading, code,
 *   bibliography, raw
 *   inline runs: text/math/ref/cite/emph/strong/code/sup/sub/link/footnote/br/
 *   img (PDF figures fall back to a clickable card) /raw
 *
 * Sentence alignment:
 *   - EN sentences are <span data-sid="blockId:i">; ZH translations render below
 *     with the same data-sid, so hovering either side highlights both.
 *   - hover is implemented with delegated mouseover/mouseout on the document
 *     root and DOM class toggling — no React re-render per hover.
 *   - ZH runs are ALWAYS rebuilt from the zh string with the owning container's
 *     runs (block/caption/item/step) — prebuilt unit.zhRuns are not trusted
 *     (round 2 fix for ⟦M0⟧ leaking into captions).
 *
 * Diff mode (CONTRACT.md §3 diff augmentation + ROUND2 E):
 *   - sentence.diff.words -> <ins> (green) / <del> (red strike) spans
 *   - modified sentences get an amber background; prefs.hideDeleted renders the
 *     accepted text only (no del words/sentences/panels) while prefs.onlyChanges
 *     collapses unchanged blocks (both stack)
 *   - section.diff.delSentences -> feature hook or small built-in panel
 *
 * Round 2 layout: prefs.readerFontSize drives --pr-font-size (EN+ZH unified),
 * prefs.focusMode + state.focusSectionId render only the focused section.
 *
 * Feature hooks consulted (see 40-layout.js header): renderBlockAfter,
 * renderSentenceExtra, renderDeletedSentences, renderMetaExtra, buildZhRuns.
 */
(function () {
  'use strict';

  const GUTTER_BLOCKS = ['p', 'list', 'theorem', 'figure', 'table', 'heading', 'algorithm'];
  const REVIEW_MARKS = {
    open: { icon: 'annotate', label: 'doc.annotationAwaitingAI', priority: 2 },
    followup: { icon: 'reload', label: 'doc.annotationRevision', priority: 5 },
    replied: { icon: 'review', label: 'doc.annotationReview', priority: 4 },
    declined: { priority: 3 },
    applied: { icon: 'check', label: 'doc.annotationMerged', priority: 1 },
  };

  function annotationStage(annotation) {
    if (annotation.status === 'applied') return 'applied';
    if (annotation.status === 'replied') return annotation.aiResponse?.decision === 'modified' ? 'replied' : 'declined';
    if (annotation.needsRevision || annotation.aiHistory?.length) return 'followup';
    return 'open';
  }

  function visibleReviewStage(stage) {
    return stage === 'declined' ? 'replied' : stage;
  }

  /** Algorithm step keywords that have a localized label (round 2). */
  const ALG_KEYWORD_KEYS = {
    input: 'alg.input',
    output: 'alg.output',
    require: 'alg.require',
    ensure: 'alg.ensure',
    if: 'alg.if',
    then: 'alg.then',
    else: 'alg.else',
    elseif: 'alg.elseif',
    'else if': 'alg.elseif',
    elif: 'alg.elseif',
    endif: 'alg.endif',
    'end if': 'alg.endif',
    for: 'alg.for',
    endfor: 'alg.endfor',
    'end for': 'alg.endfor',
    while: 'alg.while',
    endwhile: 'alg.endwhile',
    'end while': 'alg.endwhile',
    repeat: 'alg.repeat',
    until: 'alg.until',
    return: 'alg.return',
    procedure: 'alg.procedure',
    function: 'alg.function',
    state: 'alg.state',
    comment: 'alg.comment',
  };

  function algorithmKeywordLabel(keyword) {
    const raw = keyword === null || keyword === undefined ? '' : String(keyword).trim();
    if (!raw) return '';
    const key = ALG_KEYWORD_KEYS[raw.toLowerCase()];
    if (key) return PR.t(key);
    return raw;
  }

  /* ------------------------------------------------------------- small helpers */

  function sentenceSid(block, sentence, options) {
    const opts = options || {};
    if (opts.kind === 'list') return block.id + ':' + opts.itemIndex + ':' + sentence.i;
    if (opts.kind === 'alg') return block.id + ':' + opts.stepIndex + ':' + sentence.i;
    if (opts.kind === 'cap') return block.id + ':cap:' + sentence.i;
    return block.id + ':' + sentence.i;
  }

  function runsSlice(runs, sentence) {
    if (!Array.isArray(runs) || !sentence) return [];
    const from = Math.max(0, PR.util.toInt(sentence.r0, 0));
    const to = sentence.r1 === undefined || sentence.r1 === null ? from : PR.util.toInt(sentence.r1, from);
    return runs.slice(from, to + 1);
  }

  function nonTextNodes(runs, sentence) {
    const out = [];
    runsSlice(runs, sentence).forEach(function (node) {
      if (node && node.k !== 'text' && node.k !== 'raw') out.push(node);
    });
    return out;
  }

  function zhUnitText(unit) {
    if (unit === null || unit === undefined) return '';
    if (typeof unit === 'string') return unit;
    return unit.zh === undefined || unit.zh === null ? '' : String(unit.zh);
  }

  function lookupTranslationUnit(units, block, sentence, options) {
    if (!units) return null;
    const opts = options || {};
    const keys = [];
    if (opts.kind === 'list') keys.push(block.id + ':' + opts.itemIndex + ':' + sentence.i);
    if (opts.kind === 'alg') keys.push(block.id + ':' + opts.stepIndex + ':' + sentence.i);
    if (opts.kind === 'cap') keys.push(block.id + ':cap:' + sentence.i);
    keys.push(block.id + ':' + sentence.i);
    for (let i = 0; i < keys.length; i++) {
      const unit = units[keys[i]];
      if (unit !== undefined && unit !== null) return unit;
    }
    return null;
  }

  /**
   * Rebuild ZH runs from a translation string: split on ⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧ and
   * map the k-th placeholder onto the k-th non-text run of the source sentence.
   */
  PR.buildZhRuns = function (blockLike, sentence, zh) {
    const text = zh === null || zh === undefined ? '' : String(zh);
    if (!text) return [];
    const runs = (blockLike && blockLike.runs) || [];
    const nodes = nonTextNodes(runs, sentence);
    const parts = PR.util.splitPlaceholders(text);
    const out = [];
    let nodeIndex = 0;
    parts.forEach(function (part) {
      if (part.type === 'text') {
        if (part.value) out.push({ k: 'text', v: part.value });
        return;
      }
      const node = nodes[nodeIndex];
      nodeIndex += 1;
      if (node) out.push(node);
    });
    return out;
  };

  function zhRunsFor(block, sentence, runs, unit, fctx) {
    const zh = zhUnitText(unit);
    /* Round 2: NEVER trust unit.zhRuns for non-paragraph containers — the
     * translation feature may have built them from the wrong run array
     * (captions/list items/headings showed literal ⟦M0⟧). Always rebuild from
     * the zh string against the container's actual runs; the prebuilt runs are
     * only a last-resort fallback when there is no zh text at all. */
    if (!zh) {
      if (unit && typeof unit === 'object' && Array.isArray(unit.zhRuns)) return unit.zhRuns;
      return [];
    }
    const blockLike =
      Array.isArray(runs) && runs !== block.runs ? Object.assign({}, block, { runs: runs }) : block;
    const hooked = PR.callHook('buildZhRuns', fctx, [blockLike, sentence, zh]);
    if (hooked !== undefined && Array.isArray(hooked) && hooked.length) return hooked;
    const built = PR.buildZhRuns(blockLike, sentence, zh);
    if (built && built.length) return built;
    if (unit && typeof unit === 'object' && Array.isArray(unit.zhRuns)) return unit.zhRuns;
    return [];
  }

  /* ---------------------------------------------------------------- inline runs */

  PR.renderInlineNode = function renderInlineNode(node, index, fctx) {
    if (node === null || node === undefined) return null;
    if (typeof node === 'string') return node;
    const key = 'rn' + index;
    switch (node.k) {
      case 'text':
        return node.v === undefined || node.v === null ? '' : String(node.v);
      case 'raw':
        /* escaped fallback text; muted in algorithm comments and anywhere a
         * parser emits raw runs (e.g. `// comment` inside pseudocode) */
        return h('span', { key: key, className: 'pr-raw-run' }, node.v === undefined || node.v === null ? '' : String(node.v));
      case 'math':
        return h('span', {
          key: key,
          className: PR.util.cls('pr-math', node.display && 'pr-math-display'),
          dangerouslySetInnerHTML: { __html: node.html || '' },
        });
      case 'ref': {
        const label = node.label;
        const target = fctx?.readerReferenceLinks && fctx.state?.doc?.labels?.[label];
        const linked = Boolean(target?.targetId);
        return h(
          linked ? 'button' : 'span',
          { key: key, className: 'pr-ref', 'data-pr-find': label,
            'data-pr-hint': !fctx?.readerReferenceLinks && label ? '\\ref{' + label + '}' : undefined,
            ...(linked ? { type: 'button', 'data-pr-follow-reference': label,
              'data-pr-reference-preview': ['equation', 'theorem'].includes(target.kind) ? label : undefined,
              'aria-label': PR.t('reader.referenceTarget', { n: node.text || label }) } : {}) },
          node.text || '??',
        );
      }
      case 'cite':
        return h(
          'span',
          { key: key, className: 'pr-cite', 'data-pr-hint': node.keys?.length ? PR.t('doc.bibliography') + ' ' + (node.text || '') : undefined,
            'data-pr-hint-detail': node.keys?.join(', '),
            'data-pr-find': node.keys?.join('\n'),
          },
          node.text || '',
        );
      case 'emph':
        return h('em', { key: key }, PR.renderInline(node.children, fctx));
      case 'strong':
        return h('strong', { key: key }, PR.renderInline(node.children, fctx));
      case 'code':
        return h('code', { key: key, className: 'pr-inline-code' }, PR.renderInline(node.children, fctx));
      case 'sup':
        return h('sup', { key: key }, PR.renderInline(node.children, fctx));
      case 'sub':
        return h('sub', { key: key }, PR.renderInline(node.children, fctx));
      case 'link':
        return h(
          'a',
          { key: key, className: 'pr-link', href: node.href || '#', target: '_blank', rel: 'noreferrer noopener' },
          PR.renderInline(node.children, fctx),
        );
      case 'footnote':
        return h(
          'sup',
          {
            key: key,
            className: 'pr-footnote',
            tabIndex: 0,
            'data-pr-hint': PR.t('doc.footnote', { n: node.n }),
            'data-pr-hint-detail': PR.util.plainText(node.children) || undefined,
          },
          '[' + (node.n === undefined || node.n === null ? '?' : node.n) + ']',
        );
      case 'br':
        return h('br', { key: key });
      case 'img':
        /* Round 2: un-materialized PDF figures render as a clickable card
         * instead of a broken image. */
        if (looksLikePdfImage(node) && !node.converted) return renderPdfCard(node, key, true);
        return h('img', {
          key: key,
          className: 'pr-inline-img',
          src: node.src,
          alt: node.alt || '',
          loading: 'lazy',
          style: node.width ? { width: node.width } : undefined,
        });
      default:
        if (node.children) return h('span', { key: key }, PR.renderInline(node.children, fctx));
        if (node.v !== undefined) return node.v;
        if (node.text !== undefined) return node.text;
        return null;
    }
  };

  PR.renderInline = function renderInline(runs, fctx) {
    if (runs === null || runs === undefined) return null;
    if (typeof runs === 'string') return runs;
    if (!Array.isArray(runs)) return PR.renderInlineNode(runs, 0, fctx);
    return runs.map(function (node, index) {
      return PR.renderInlineNode(node, index, fctx);
    });
  };

  /* ------------------------------------------------------------------ captions */

  function captionLabel(kindKey, numberText) {
    const text = numberText === null || numberText === undefined ? '' : String(numberText).trim();
    if (!text) return '';
    if (/^(图|表|figure|table)/i.test(text)) return text + (/[：:]$/.test(text) ? '' : '：');
    return PR.t(kindKey) + ' ' + text + '：';
  }

  /* ------------------------------------------------------------ sentence spans */

  function renderDiffWords(diff, runs, sentence, fctx, hideDeleted) {
    /* Word fragments carry ⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧ placeholders for non-text inline
     * nodes; map them back onto the sentence's own runs so formulas and
     * references stay rendered inside modified sentences.
     *
     * Round 2, prefs.hideDeleted ("仅看改后内容"): removed words are dropped and
     * the sentence renders as the accepted text; inserted words stay green. */
    const nodes = nonTextNodes(runs, sentence);
    const words = (diff.words || []).filter(function (word) {
      return !(hideDeleted && word && word.op === 'del');
    });
    let nodeIndex = 0;
    const out = [];
    words.forEach(function (word, wi) {
      const raw = word && word.text !== undefined && word.text !== null ? String(word.text) : '';
      const op = word && word.op;
      const parts = raw.split(/(⟦[MRCI]\d+⟧)/g);
      parts.forEach(function (part, pi) {
        if (!part) return;
        const key = 'dw' + wi + '_' + pi;
        let child = part;
        if (/^⟦[MRCI]\d+⟧$/.test(part)) {
          const node = nodes[nodeIndex];
          nodeIndex += 1;
          if (!node) return;
          child = PR.renderInlineNode(node, nodeIndex, fctx);
        }
        if (op === 'ins') out.push(h('ins', { key: key, className: 'pr-ins' }, child));
        else if (op === 'del') out.push(h('del', { key: key, className: 'pr-del' }, child));
        else out.push(h('span', { key: key }, child));
      });
    });
    if (!out.length) return PR.renderInline(runsSlice(runs, sentence), fctx);
    if (hideDeleted) {
      /* drop boundary whitespace so hidden deletions do not leave double spaces */
      function trimBoundary(node, side) {
        const pattern = side === 'left' ? /^\s+/ : /\s+$/;
        if (typeof node === 'string') return node.replace(pattern, '');
        if (node && React.isValidElement && React.isValidElement(node) && typeof node.children === 'string') {
          const text = node.children.replace(pattern, '');
          if (text !== node.children) return React.cloneElement(node, { children: text });
        }
        return node;
      }
      if (out.length) {
        out[0] = trimBoundary(out[0], 'left');
        out[out.length - 1] = trimBoundary(out[out.length - 1], 'right');
      }
    }
    return out;
  }

  function renderSentenceSpan(runs, sentence, options) {
    const block = options.block;
    const state = options.state;
    const fctx = options.fctx;
    const sid = sentenceSid(block, sentence, options);
    const diff = sentence.diff;
    const hideDeleted = !!(state.mode === 'diff' && state.prefs.hideDeleted);
    const diffActive = !!(state.mode === 'diff' && diff);
    let children;
    if (diffActive && diff.words && diff.words.length) {
      children = renderDiffWords(diff, runs, sentence, fctx, hideDeleted);
    } else {
      children = PR.renderInline(runsSlice(runs, sentence), fctx);
    }
    const extra = PR.renderHookNodes('renderSentenceExtra', fctx, [sentence, block]);
    const selected = !!(options.selectedKeys && options.selectedKeys.has(sid));
    const sentenceReview = options.sentenceReviews && options.sentenceReviews[sid];
    const reviewInfo = sentenceReview && sentenceReview.kind !== 'open' ? sentenceReview : null;
    const annotated = !!(options.annotatedSids && options.annotatedSids.has(sid));
    return h(
      'span',
      {
        key: sid,
        className: PR.util.cls(
          'pr-sent',
          diffActive && 'pr-sent-' + diff.status,
          diffActive && hideDeleted && 'pr-sent-accepted',
          selected && 'pr-selected',
          reviewInfo ? 'pr-sent-ai-' + reviewInfo.kind : annotated && 'pr-sent-annotated',
        ),
        'data-sid': sid,
        'data-block': block.id,
        tabIndex: block.id === 'p2' && fctx && fctx.state && fctx.state.project && fctx.state.project.demo ? 0 : undefined,
        'data-diff': diffActive ? diff.status : undefined,
        'data-selected': selected ? '1' : undefined,
        'data-ai-ann-id': reviewInfo ? reviewInfo.id : undefined,
        'data-ai-review': reviewInfo ? reviewInfo.kind : undefined,
        'data-pr-hint': diffActive && !hideDeleted && diff.oldText ? PR.t('diff.old').trim().replace(/[：:]$/, '') : undefined,
        'data-pr-hint-detail': diffActive && !hideDeleted && diff.oldText ? diff.oldText : undefined,
      },
      children,
      extra.length ? extra : null,
    );
  }

  function renderSentenceSet(runs, sentences, options) {
    if (options.state.referencePreview || !sentences || !sentences.length) return PR.renderInline(runs, options.fctx);
    return sentences.map(function (sentence, index) {
      const span = renderSentenceSpan(runs, sentence, options);
      return index && sentence.breakBefore ? h(React.Fragment, { key: 'break:' + sentence.i }, h('br'), span) : span;
    });
  }

  function renderZhBlock(block, options) {
    const state = options.state;
    if (!state || state.prefs.showZh === false || !PR.canTranslateDocument(PR.fx.doc(options.fctx))) return null;
    const units = PR.translationUnits(state.translation);
    if (!units) return null;
    const sentences = options.sentences || [];
    if (!sentences.length) return null;
    const sentenceMode = state.prefs.showSentences !== false;
    const spans = [];
    sentences.forEach(function (sentence) {
      const unit = lookupTranslationUnit(units, block, sentence, options);
      if (!unit) return;
      const zh = zhUnitText(unit);
      if (!zh) return;
      const sid = sentenceSid(block, sentence, options);
      const runs = zhRunsFor(block, sentence, options.runs, unit, options.fctx);
      const rendered = runs && runs.length ? PR.renderInline(runs, options.fctx) : zh;
      const selected = !!(options.selectedKeys && options.selectedKeys.has(sid));
      if (sentence.breakBefore && spans.length) spans.push(h('br', { key: 'break:' + sid }));
      spans.push(
        h(
          'span',
          {
            key: 'zh:' + sid,
            className: PR.util.cls('pr-zh-sent pr-sent', selected && 'pr-selected'),
            'data-sid': sid,
            'data-block': block.id,
            'data-selected': selected ? '1' : undefined,
          },
          rendered,
        ),
      );
    });
    if (!spans.length) return null;
    if (!sentenceMode) return h('p', { className: 'pr-zh pr-zh-flat' }, spans);
    return h('p', { className: 'pr-zh' }, spans);
  }

  /* -------------------------------------------------------------- block render */

  function renderBlocks(blocks, ctx, opts) {
    const options = opts || {};
    const list = blocks || [];
    const only =
      !options.noCollapse &&
      !ctx.finding &&
      ctx.state.mode === 'diff' &&
      ctx.state.prefs.onlyChanges === true;
    if (!only) {
      return list.map(function (block, index) {
        return h(BlockShell, { key: block.id, block: block, ctx: ctx, leadingHeading: index === 0 ? options.leadingHeading : null });
      });
    }
    const out = [];
    let group = [];
    function flush() {
      if (!group.length) return;
      const groupKey = 'g:' + group.map(function (item) { return item.id; }).join('|');
      if (ctx.expanded[groupKey]) {
        group.forEach(function (block) {
          out.push(h(BlockShell, { key: block.id, block: block, ctx: ctx }));
        });
        out.push(
          h(
            'button',
            {
              key: 'c:' + groupKey,
              type: 'button',
              className: 'pr-collapsed pr-collapsed-open',
              onClick: function () {
                ctx.toggleGroup(groupKey, false);
              },
            },
            PR.t('doc.collapseUnchanged'),
          ),
        );
      } else {
        const count = group.length;
        out.push(
          h(
            'button',
            {
              key: 'u:' + groupKey,
              type: 'button',
              className: 'pr-collapsed',
              onClick: function () {
                ctx.toggleGroup(groupKey, true);
              },
            },
            h(PR.Icon, { name: 'chevronRight', size: 12 }),
            h('span', null, PR.t('doc.unchanged', { n: count })),
          ),
        );
      }
      group = [];
    }
    list.forEach(function (block) {
      const changed = !(block && block.diffStatus === 'unchanged');
      if (changed) {
        flush();
        out.push(h(BlockShell, { key: block.id, block: block, ctx: ctx }));
      } else {
        group.push(block);
      }
    });
    flush();
    return out;
  }

  function BlockShell(props) {
    const block = props.block;
    const ctx = props.ctx;
    const state = ctx.state;
    const fctx = ctx.fctx;
    const annotations = ctx.annotationsByBlock[block.id] || [];
    const annotationCount = annotations.length;
    const counts = {};
    let paragraphStage;
    for (const annotation of annotations) {
      const stage = visibleReviewStage(annotationStage(annotation));
      counts[stage] = (counts[stage] || 0) + 1;
      if (!annotation.sentenceId && (!paragraphStage || REVIEW_MARKS[stage].priority > REVIEW_MARKS[paragraphStage].priority)) {
        paragraphStage = stage;
      }
    }
    const diffChanged = !!(state.mode === 'diff' && block.diffStatus && block.diffStatus !== 'unchanged');
    let inner = renderBlockInner(block, ctx, props.leadingHeading);
    const compiled = block.drawn || block.needsCompiledView || block.unsupportedAlgorithm ||
      block.t === 'raw' || (block.t === 'figure' && !block.images?.length) ||
      (block.t === 'table' && !block.body?.length && !block.head);
    if (compiled && block.endLine && state.project?.root && !state.project.demo &&
        !ctx.referencePreview && state.mode !== 'diff' && PR.CompiledBlock) {
      inner = h(PR.CompiledBlock, {block, state, actions:ctx.actions}, inner);
    }
    const after = ctx.referencePreview ? [] : PR.renderHookNodes('renderBlockAfter', fctx, [block]);
    const equationNote = block.t === 'eq' && !!block.sourceLatex && block.diffStatus !== 'del';
    const showGutter = state.prefs.gutter !== false && !ctx.referencePreview &&
      (equationNote || GUTTER_BLOCKS.includes(block.t));
    const annotateLabel = PR.t(equationNote ? 'doc.annotateEquation' : 'doc.annotate');
    const stages = Object.keys(REVIEW_MARKS).filter((stage) => counts[stage]);
    const countDetails = stages.map((stage) => PR.t(REVIEW_MARKS[stage].label, { n: counts[stage] }));
    const gutter = showGutter
      ? h(
          'div',
          { className: 'pr-gutter' },
          h(
            'button',
            {
              type: 'button',
              className: PR.util.cls('pr-gutter-btn', annotationCount && 'pr-gutter-has'),
              'data-block-id': block.id,
              'data-pr-hint': annotationCount ? PR.t('doc.annotatedTitle', { n: annotationCount }) : annotateLabel,
              'data-pr-hint-detail': countDetails.length ? countDetails.join('\n') : undefined,
              'aria-label': [annotateLabel, ...countDetails].join(' · '),
              onClick: function (event) {
                event.stopPropagation();
                const actions = PR.actions || ctx.actions;
                if (actions && typeof actions.openAnnotationEditor === 'function') actions.openAnnotationEditor(block.id);
              },
            },
            annotationCount ? stages.map((stage) => h(
              'span', { key: stage, className: 'pr-gutter-mark', 'data-review-stage': stage },
              h(PR.Icon, { name: REVIEW_MARKS[stage].icon, size: 12 }),
              h('span', { className: 'pr-gutter-count' }, String(counts[stage])),
            )) : h(PR.Icon, { name: 'plus', size: 12 }),
          ),
        )
      : null;
    return h(
      'div',
      {
        className: PR.util.cls(
          'pr-block',
          'pr-block-' + block.t,
          showGutter && 'pr-block-with-gutter',
          diffChanged && 'pr-block-changed',
          annotationCount && 'pr-has-annotations',
          paragraphStage && 'pr-annotated',
        ),
        'data-block-id': ctx.referencePreview ? undefined : block.id,
        'data-pr-block-file': ctx.referencePreview ? undefined : block.file || undefined,
        'data-review-stage': paragraphStage,
      },
      h('div', { className: 'pr-block-body' }, inner),
      gutter,
      after.length ? after : null,
    );
  }

  function renderParagraph(block, ctx, leadingHeading) {
    const state = ctx.state;
    const runs = block.runs || [];
    const sentences = block.sentences || [];
    const options = { block: block, state: state, fctx: ctx.fctx, kind: 'p', selectedKeys: ctx.selectedKeys, annotatedSids: ctx.annotatedSids, sentenceReviews: ctx.sentenceReviews };
    // Keep source IDs and run offsets stable. A hard break starts a new bilingual pair.
    const groups = [[]];
    if (!state.referencePreview) for (const sentence of sentences) {
      if (sentence.breakBefore && groups.at(-1).length) groups.push([]);
      groups.at(-1).push(sentence);
    }
    return groups.map((group,index) => h(React.Fragment, { key: 'line:' + index },
      h('p', { className: PR.util.cls('pr-p', (index > 0 || block.noIndent) && 'pr-noindent', block.align === 'center' && 'pr-center') },
        index ? null : leadingHeading,
        !index && leadingHeading ? ' ' : null,
        renderSentenceSet(runs, group, options)),
      renderZhBlock(block, { ...options, runs, sentences:group })));
  }

  function equationNumber(item) {
    if (!item || item.numberText === null || item.numberText === undefined || item.numberText === '') return '';
    const text = String(item.numberText);
    if (text.charAt(0) === '(' && text.charAt(text.length - 1) === ')') return text;
    return '(' + text + ')';
  }

  PR.equationNumber = equationNumber;

  function equationBody(item) {
    return h('div', { className: 'pr-eq-body', dangerouslySetInnerHTML: { __html: (item && item.html) || '' } });
  }

  /**
   * Round 2: every equation line is a `position:relative` row that contains the
   * centered formula plus an absolutely right-positioned number cell. This fixes
   * single equations (`\begin{equation}`) where the number previously dropped
   * below the formula because `.pr-eq-single` inherited `flex-direction:column`.
   */
  function renderEquation(block, ctx) {
    const items = block.items || [];
    if (!items.length) return null;
    const anchor = (item) => ctx.referencePreview ? {} : { 'data-pr-find': item.label, 'data-pr-equation': item.label };
    if (block.single) {
      const item = items[0];
      return h(
        'div',
        { className: 'pr-eq' },
        h(
          'div',
          { className: 'pr-eq-row pr-eq-single', ...anchor(item) },
          equationBody(item),
          item.numberText ? h('span', { className: 'pr-eq-num' }, equationNumber(item)) : null,
        ),
      );
    }
    return h(
      'div',
      { className: 'pr-eq' },
      items.map(function (item, index) {
        return h(
          'div',
          { className: 'pr-eq-row', key: 'eq' + index, ...anchor(item) },
          equationBody(item),
          item.numberText ? h('span', { className: 'pr-eq-num' }, equationNumber(item)) : null,
        );
      }),
    );
  }
  PR.renderEquationPreview = (block) => renderEquation(block, { referencePreview: true });

  function renderList(block, ctx) {
    const tag = block.ordered ? 'ol' : 'ul';
    return h(
      tag,
      { className: PR.util.cls('pr-list', block.ordered ? 'pr-list-ordered' : 'pr-list-bullet') },
      (block.items || []).map(function (item, itemIndex) {
        const runs = item.runs || [];
        const sentences = item.sentences || [];
        const state = ctx.state;
        const options = { block: block, state: state, fctx: ctx.fctx, kind: 'list', itemIndex: itemIndex, selectedKeys: ctx.selectedKeys, annotatedSids: ctx.annotatedSids, sentenceReviews: ctx.sentenceReviews };
        const en = renderSentenceSet(runs, sentences, options);
        const zh = renderZhBlock(block, { state: state, fctx: ctx.fctx, runs: runs, sentences: sentences, kind: 'list', itemIndex: itemIndex, selectedKeys: ctx.selectedKeys });
        const nested = item.blocks && item.blocks.length ? renderBlocks(item.blocks, ctx, { noCollapse: true }) : null;
        return h('li', { className: 'pr-li', key: 'li' + itemIndex }, en, zh, nested);
      }),
    );
  }

  function renderCaption(block, ctx, kindKey, kind) {
    const captionRuns = block.captionRuns || [];
    const captionSentences = block.captionSentences || [];
    const state = ctx.state;
    const options = { block: block, state: state, fctx: ctx.fctx, kind: kind, selectedKeys: ctx.selectedKeys, annotatedSids: ctx.annotatedSids, sentenceReviews: ctx.sentenceReviews };
    const body = renderSentenceSet(captionRuns, captionSentences, options);
    const zh = renderZhBlock(block, { state: state, fctx: ctx.fctx, runs: captionRuns, sentences: captionSentences, kind: kind, selectedKeys: ctx.selectedKeys });
    const label = captionLabel(kindKey, block.numberText);
    return h(
      React.Fragment,
      null,
      h(
        'div',
        { className: 'pr-caption' },
        label ? h('span', { className: 'pr-caption-label' }, label) : null,
        h('span', { className: 'pr-caption-text' }, body),
      ),
      zh,
    );
  }

  function compiledView(block, ctx) {
    if (!ctx.actions?.setPdfPreviewOpen || !ctx.state?.project || ctx.state.project.demo) return null;
    const page = block.pdfPageLabel;
    const title = PR.lang==='en' ? 'View compiled PDF' : '查看编译版 PDF';
    return h(PR.Button,{size:'sm',icon:'pdfPreview',className:'pr-compiled-view',
      onClick:e=>{e.stopPropagation();ctx.actions.setPdfPreviewOpen(true,page);}},
      title+(page ? (PR.lang==='en'?' · p. '+page:' · 第 '+page+' 页') : ''));
  }

  function renderFigure(block, ctx) {
    const images = block.images || [];
    const hasCaption = (block.captionRuns && block.captionRuns.length) || (block.captionSentences && block.captionSentences.length) || block.numberText;
    return h(
      'figure',
      { className: 'pr-figure', 'data-multiple': images.length > 1 || undefined },
      images.length
        ? h(
            'div',
            { className: 'pr-figure-images' },
            images.map(function (image, index) {
              return figureImageNode(image, index);
            }),
          )
        : null,
      (block.drawn || !images.length) && compiledView(block,ctx),
      hasCaption
        ? h('figcaption', { className: 'pr-figure-caption' }, renderCaption(block, ctx, 'doc.figure', 'cap'))
        : null,
    );
  }

  function renderTable(block, ctx) {
    const head = block.head || null;
    const body = block.body || [];
    const aligns = block.align || [];
    function cell(runs, tag, key, columnIndex) {
      return h(
        tag,
        { key: key, className: 'pr-td pr-align-' + (aligns[columnIndex] || 'l') },
        PR.renderInline(runs, ctx.fctx),
      );
    }
    const hasCaption = (block.captionRuns && block.captionRuns.length) || (block.captionSentences && block.captionSentences.length) || block.numberText;
    return h(
      'div',
      { className: 'pr-table-wrap' },
      ((!body.length && !head) || block.needsCompiledView) && compiledView(block,ctx),
      hasCaption
        ? h('div', { className: 'pr-table-caption' }, renderCaption(block, ctx, 'doc.table', 'cap'))
        : null,
      h(
        'table',
        { className: PR.util.cls('pr-table', block.hasRules && 'pr-table-rules') },
        head
          ? h(
              'thead',
              null,
              (Array.isArray(head[0]?.[0]) ? head : [head]).map((row, index) =>
                h('tr', {key:index}, row.map((runs, col) => cell(runs, 'th', 'h' + col, col))),
              ),
            )
          : null,
        h(
          'tbody',
          null,
          body.map(function (row, rowIndex) {
            return h(
              'tr',
              { key: 'row' + rowIndex },
              row.map(function (rowRuns, columnIndex) {
                return cell(rowRuns, 'td', 'c' + rowIndex + '_' + columnIndex, columnIndex);
              }),
            );
          }),
        ),
      ),
    );
  }

  /** Localized theorem-like env name with an English fallback for unknown envs. */
  function theoremEnvLabel(env) {
    const key = 'thm.' + env;
    const label = PR.t(key);
    return label === key ? env.charAt(0).toUpperCase() + env.slice(1) : label;
  }

  /**
   * Round 2: `\begin{theorem}[Theorem]` / parser-injected default titles used to
   * render as `定理 5.1 (Theorem)`. A title is only shown when it is a real
   * custom title, not the environment's default English/Chinese name.
   */
  function isDefaultEnvTitle(title, env) {
    if (title === null || title === undefined) return true;
    const normalized = String(title).trim().toLowerCase();
    if (!normalized) return true;
    const envKey = String(env || '').toLowerCase();
    if (normalized === envKey) return true;
    const english = (PR.dict.en || {})['thm.' + envKey];
    if (english && normalized === String(english).toLowerCase()) return true;
    const chinese = (PR.dict.zh || {})['thm.' + envKey];
    if (chinese && normalized === String(chinese).toLowerCase()) return true;
    return false;
  }

  // Keep the native disclosure local to each parsed proof. Changing focus can
  // remount a section, while a different manuscript may reuse the same IDs.
  const foldedProofs = new WeakSet();
  function ProofView({ block, heading, inline, children }) {
    const mount = React.useCallback(element => {
      if (element) element.open = !foldedProofs.has(block);
    }, [block]);
    return h('details', {
      className: PR.util.cls('pr-theorem pr-thm-proof', inline && 'pr-proof-inline'),
      ref: mount,
      onToggle(event) {
        if (event.target !== event.currentTarget) return;
        if (event.currentTarget.open) foldedProofs.delete(block);
        else foldedProofs.add(block);
      },
    },
    h('summary', { className: 'pr-thm-head pr-proof-summary' },
      heading,
      h('span', { className: 'pr-proof-action' },
        h('span', { className: 'pr-proof-collapse' }, PR.t('doc.collapseProof')),
        h('span', { className: 'pr-proof-expand' }, PR.t('doc.expandProof')),
        h(PR.Icon, { name: 'chevronRight', size: 15 }))),
    children);
  }

  // Navigation needs the actual bounds of the target before measuring/scrolling.
  PR.revealProof = function (target) {
    for (let proof = target?.closest?.('details.pr-thm-proof:not([open])'); proof;
      proof = proof.parentElement?.closest('details.pr-thm-proof:not([open])')) {
      proof.open = true;
    }
  };

  function renderTheorem(block, ctx) {
    const env = String(block.env || 'theorem');
    const proof = env === 'proof';
    const label = block.headingName || (proof && block.title) || theoremEnvLabel(env);
    const numberText =
      block.numberText !== null && block.numberText !== undefined && block.numberText !== ''
        ? String(block.numberText)
        : block.number !== null && block.number !== undefined
          ? String(block.number)
          : '';
    const customTitle = block.headingNote ?? (isDefaultEnvTitle(block.title, env) ? '' : String(block.title).trim());
    const note = !proof && customTitle ? block.headingName ? ' (' + customTitle + ')' : '（' + customTitle + '）' : '';
    const first = block.blocks?.[0];
    const inline = first?.t === 'p';
    const heading = h('span', {
      className: PR.util.cls('pr-thm-label', block.headingPunctuation === ':' && 'pr-thm-label-ieee'),
      lang: block.headingName ? 'en' : undefined,
    }, proof && block.titleRuns?.length ? PR.renderInline(block.titleRuns) : label,
    (numberText ? ' ' + numberText : '') + note + (proof && /[.:：。]$/.test(label) ? '' : block.headingPunctuation || ''));
    if (proof && block.blocks?.length && !block.unclosed && !ctx.referencePreview) {
      // A plain Proof. stays in the opening paragraph. The disclosure arrow
      // occupies the paragraph indent, leaving the original line breaks intact.
      const runIn = inline && !first.noIndent && first.align !== 'center' && !customTitle;
      const leadingHeading = runIn ? h('span', {
        className: 'pr-proof-leading', title: PR.t('doc.collapseProof'),
        onClick(event) {
          const details = event.currentTarget.closest('details.pr-thm-proof');
          details.open = false;
          details.firstElementChild.focus({ preventScroll: true });
        },
      }, heading) : null;
      return h(ProofView, { block, heading, inline: runIn },
        h('div', { className: 'pr-thm-body' }, renderBlocks(block.blocks, ctx, { noCollapse: true, leadingHeading })),
        block.qed ? h('div', { className: 'pr-thm-qed' }, '∎') : null);
    }
    const body = renderBlocks(block.blocks, ctx, { noCollapse: true, leadingHeading: inline ? heading : null });
    return h(
      'div',
      { className: PR.util.cls('pr-theorem', 'pr-thm-' + env) },
      inline ? null : h('div', { className: 'pr-thm-head' }, heading),
      h('div', { className: 'pr-thm-body' }, body),
      block.qed ? h('div', { className: 'pr-thm-qed' }, '∎') : null,
    );
  }

  PR.renderReferenceStatement = (block) => renderTheorem(block, {
    referencePreview: true,
    state: { mode: 'read', referencePreview: true, prefs: { gutter: false, showZh: false } },
    annotationsByBlock: {},
  });

  /* -------------------------------------------------- algorithm + pdf figures */

  function renderAlgorithm(block, ctx) {
    const steps = block.steps || [];
    const captionRuns = block.captionRuns || [];
    const captionSentences = block.captionSentences || [];
    const state = ctx.state;
    const capOptions = { block: block, state: state, fctx: ctx.fctx, kind: 'cap', selectedKeys: ctx.selectedKeys };
    const capBody = renderSentenceSet(captionRuns, captionSentences, capOptions);
    const capZh = renderZhBlock(block, {
      state: state,
      fctx: ctx.fctx,
      runs: captionRuns,
      sentences: captionSentences,
      kind: 'cap',
      selectedKeys: ctx.selectedKeys,
    });
    const numberText =
      block.numberText !== null && block.numberText !== undefined && block.numberText !== ''
        ? String(block.numberText)
        : block.number !== null && block.number !== undefined
          ? String(block.number)
          : '';
    const label = PR.t('doc.algorithm') + (numberText ? ' ' + numberText : '') + '：';
    const numbered = steps.some(step => step?.lineNumber);
    const stepNodes = steps.map(function (step, stepIndex) {
      const indent = PR.util.clamp(step && step.indent ? step.indent : 0, 0, 12);
      const suffix = block.classicAlgorithmic && step?.keyword &&
        ({'if':'then','else if':'then','for':'do','for all':'do','while':'do'})[step.keyword];
      const runs = (step && step.runs) || [];
      const sentences = (step && step.sentences) || [];
      const stepOptions = { block: block, state: state, fctx: ctx.fctx, kind: 'alg', stepIndex: stepIndex, selectedKeys: ctx.selectedKeys };
      const body = renderSentenceSet(runs, sentences, stepOptions);
      const stepZh = renderZhBlock(block, {
        state: state,
        fctx: ctx.fctx,
        runs: runs,
        sentences: sentences,
        kind: 'alg',
        stepIndex: stepIndex,
        selectedKeys: ctx.selectedKeys,
      });
      return h(
        'div',
        { className: 'pr-alg-step-wrap', key: 'algstep' + stepIndex },
        h(
          'div',
          { className: 'pr-alg-step', style: { paddingLeft: (0.8 + indent * 1.35).toFixed(2) + 'em' } },
          numbered ? h('span', { className: 'pr-alg-num', 'aria-hidden': true,
            style: { marginLeft: -indent * 1.5 + 'em', marginRight: indent * 1.5 + 'em', userSelect:'none' }
          }, step.lineNumber ? step.lineNumber + ':' : '') : null,
          step && step.keyword
            ? h('span', { className: 'pr-alg-keyword' }, block.classicAlgorithmic ? step.keyword : algorithmKeywordLabel(step.keyword))
            : null,
          h('span', { className: 'pr-alg-runs' }, body, suffix ? h('strong', {className:'pr-alg-suffix'}, ' ' + suffix) : null),
        ),
        stepZh ? h('div', { className: 'pr-alg-zh' }, stepZh) : null,
      );
    });
    return h(
      'div',
      { className: 'pr-algorithm' },
      !block.standalone && h(
        'div',
        { className: 'pr-alg-head' },
        h('span', { className: 'pr-alg-label' }, label),
        h('span', { className: 'pr-alg-caption' }, capBody),
      ),
      capZh ? h('div', { className: 'pr-alg-caption-zh' }, capZh) : null,
      (!steps.length || block.unsupportedAlgorithm) && compiledView(block,ctx),
      h('div', { className: 'pr-alg-body' }, stepNodes),
    );
  }

  /** File name for a PDF figure placeholder card. */
  function pdfFigureName(image) {
    if (image && image.pdfRel) return PR.util.baseName(String(image.pdfRel)) || PR.t('doc.pdfFigure');
    if (image && image.pdfHref) {
      try {
        const url = new URL(String(image.pdfHref), 'http://paperread.local/');
        const rel = url.searchParams.get('path');
        if (rel) return PR.util.baseName(rel) || PR.t('doc.pdfFigure');
      } catch (error) {
        /* keep the localized fallback */
      }
    }
    return PR.t('doc.pdfFigure');
  }

  /** Does this image node point at a PDF (and therefore need a card fallback)? */
  function looksLikePdfImage(image) {
    if (!image || typeof image !== 'object') return false;
    if (image.pdfRel || image.pdfHref) return true;
    const src = String(image.src || '');
    if (!src) return false;
    if (/\.pdf(?:$|[?&#])/i.test(src)) return true;
    try {
      const url = new URL(src, 'http://paperread.local/');
      const rel = url.searchParams.get('path');
      if (rel && /\.pdf$/i.test(rel)) return true;
    } catch (error) {
      /* not a URL: fall through */
    }
    return false;
  }

  /** Round 2: pdf figures that could not be materialized render as a card. */
  function renderPdfCard(image, key, inline) {
    const name = pdfFigureName(image);
    const href = (image && (image.pdfHref || image.src)) || '';
    if (inline) {
      return h(
        'a',
        {
          key: key,
          className: 'pr-inline-pdfcard',
          href: href,
          target: '_blank',
          rel: 'noreferrer noopener',
          'data-pr-hint': PR.t('doc.pdfHint'),
        },
        h(PR.Icon, { name: 'file', size: 12 }),
        h('span', null, name),
      );
    }
    return h(
      'a',
      {
        key: key,
        className: 'pr-pdfcard',
        href: href,
        target: '_blank',
        rel: 'noreferrer noopener',
        'data-pr-hint': PR.t('doc.pdfHint'),
      },
      h(PR.Icon, { name: 'file', size: 22 }),
      h(
        'span',
        { className: 'pr-pdfcard-body' },
        h('span', { className: 'pr-pdfcard-name' }, name),
        h('span', { className: 'pr-pdfcard-hint' }, PR.t('doc.openPdf')),
      ),
    );
  }

  function figureImageNode(image, index) {
    if (looksLikePdfImage(image) && !image.converted) {
      return renderPdfCard(image, 'fig' + index, false);
    }
    return h('img', {
      key: 'fig' + index,
      className: 'pr-figure-img',
      src: image.src,
      alt: image.alt || '',
      loading: 'lazy',
      decoding: 'async',
      style: image.width ? { '--pr-figure-source-width': image.width } : undefined,
    });
  }

  function renderHeading(block, ctx) {
    const level = PR.util.clamp(block.level || 1, 1, 5);
    const tag = 'h' + Math.min(3 + level, 6);
    const runs = block.runs || [];
    const sentences = block.sentences || [];
    const state = ctx.state;
    const body = renderSentenceSet(runs, sentences, { block: block, state: state, fctx: ctx.fctx, kind: 'p', selectedKeys: ctx.selectedKeys });
    return h(
      tag,
      { className: 'pr-heading pr-heading-' + level },
      block.number ? h('span', { className: 'pr-heading-num' }, String(block.number)) : null,
      body,
    );
  }

  function renderCode(block, ctx) {
    return h(
      'div',
      { className: 'pr-codeblock' },
      block.lang ? h('div', { className: 'pr-code-lang' }, String(block.lang)) : null,
      h('pre', { className: 'pr-pre' }, h('code', null, block.text || '')),
    );
  }

  function renderBibliography(block, ctx) {
    return h(
      'div',
      { className: 'pr-bib' },
      h('h3', { className: 'pr-bib-title' }, PR.t('doc.bibliography')),
      h(
        'ol',
        { className: 'pr-bib-list' },
        (block.items || []).map(function (item, index) {
          const number = item.number === null || item.number === undefined ? index + 1 : item.number;
          return h(
            'li',
            { className: 'pr-bib-item', key: 'bib' + (item.key || index), id: item.key ? 'bib:' + item.key : undefined,
              'data-pr-find': item.key },
            h('span', { className: 'pr-bib-num' }, '[' + number + ']'),
            h('span', { className: 'pr-bib-text' }, PR.renderInline(item.runs || [], ctx.fctx)),
          );
        }),
      ),
    );
  }

  function renderRaw(block, ctx) {
    return h(
      'details',
      { className: 'pr-raw' },
      h('summary', { className: 'pr-raw-summary' }, PR.t('doc.rawEnv', { env: block.env || '?' })),
      h('pre', { className: 'pr-raw-pre' }, block.text || ''),
    );
  }

  function renderBlockInner(block, ctx, leadingHeading) {
    if (!block || typeof block !== 'object') return null;
    switch (block.t) {
      case 'p':
        return renderParagraph(block, ctx, leadingHeading);
      case 'eq':
        return block.needsCompiledView
          ? h(React.Fragment, null, renderEquation(block, ctx), compiledView(block, ctx))
          : renderEquation(block, ctx);
      case 'list':
        return renderList(block, ctx);
      case 'figure':
        return renderFigure(block, ctx);
      case 'table':
        return renderTable(block, ctx);
      case 'theorem':
        return renderTheorem(block, ctx);
      case 'algorithm':
        return renderAlgorithm(block, ctx);
      case 'heading':
        return renderHeading(block, ctx);
      case 'code':
        return renderCode(block, ctx);
      case 'bibliography':
        return renderBibliography(block, ctx);
      case 'raw':
        return h(React.Fragment,null,compiledView(block,ctx),renderRaw(block,ctx));
      default:
        return h('div', { className: 'pr-raw' }, h('pre', { className: 'pr-raw-pre' }, JSON.stringify(block).slice(0, 4000)));
    }
  }

  /** Render one block (exported for feature modules / smoke tests). */
  PR.renderBlock = function (block, ctx) {
    return h(BlockShell, { key: block && block.id, block: block, ctx: ctx });
  };

  /* ------------------------------------------------------------------- sections */

  function renderDeletedFallback(section, ctx) {
    const deleted = (section.diff && section.diff.delSentences) || [];
    if (!deleted.length) return null;
    return h(
      'details',
      { className: 'pr-deleted' },
      h('summary', { className: 'pr-deleted-summary' }, PR.t('doc.deleted', { n: deleted.length })),
      h(
        'ul',
        { className: 'pr-deleted-list' },
        deleted.map(function (sentence, index) {
          const where = (sentence.file || '') + (sentence.line ? ':' + sentence.line : '');
          return h(
            'li',
            { key: 'del' + index, className: 'pr-deleted-item' },
            where ? h('span', { className: 'pr-deleted-file' }, where + ' ') : null,
            h('span', { className: 'pr-deleted-text' }, sentence.text || ''),
          );
        }),
      ),
    );
  }

  function SectionView(props) {
    const section = props.section;
    const ctx = props.ctx;
    const level = PR.util.clamp(section.level || 1, 1, 6);
    const tag = 'h' + Math.min(2 + level, 6);
    const titleRuns =
      section.titleRuns && section.titleRuns.length ? section.titleRuns : [{ k: 'text', v: section.title || '' }];
    const title = PR.renderInline(titleRuns, ctx.fctx);
    const inline = section.runIn && !section.number && section.blocks?.[0]?.t === 'p' &&
      (ctx.finding || ctx.state.mode !== 'diff' || ctx.state.prefs.onlyChanges !== true);
    const punctuation = ctx.state.doc?.class === 'elsarticle' && !/[.!?。！？]$/.test(section.title || '') ? '.' : null;
    const leadingHeading = inline
      ? h('span', { className: 'pr-sec-run-in', role: 'heading', 'aria-level': Math.min(2 + level, 6) }, title, punctuation)
      : null;
    const hideDeleted = ctx.state.mode === 'diff' && !!ctx.state.prefs.hideDeleted;
    const deletedNodes =
      ctx.state.mode === 'diff' && !hideDeleted ? PR.renderHookNodes('renderDeletedSentences', ctx.fctx, [section]) : [];
    const fallbackDeleted =
      ctx.state.mode === 'diff' && !hideDeleted && !deletedNodes.length ? renderDeletedFallback(section, ctx) : null;
    const afterNodes = PR.renderHookNodes('renderSectionAfter', ctx.fctx, [section]);
    return h(
      'section',
      { className: 'pr-section pr-section-l' + level },
      h('div', { className: 'pr-sec-anchor', id: 'sec:' + section.id, 'data-pr-sec': section.id,
        'data-pr-section-title': section.title }),
      inline ? null : h(
        tag,
        { className: 'pr-sec-title' },
        section.number
          ? h('span', { className: 'pr-sec-num' }, String(section.number))
          : null,
        h('span', { className: 'pr-sec-text' }, title, section.runIn ? punctuation : null),
      ),
      renderBlocks(section.blocks || [], ctx, { leadingHeading }),
      deletedNodes.length ? deletedNodes : fallbackDeleted,
      renderSectionTree(section.children || [], ctx),
      afterNodes.length ? afterNodes : null,
    );
  }

  function renderSectionTree(sections, ctx) {
    return (sections || []).map(function (section) {
      return h(SectionView, { key: section.id, section: section, ctx: ctx });
    });
  }

  /* ------------------------------------------------------------------- meta view */

  /** Round 2: explicit title > main.tex filename fallback (never "未命名文档"). */
  function metaTitleRuns(doc, ctx) {
    const meta = doc.meta || {};
    if (meta.title && meta.title.length) return { runs: meta.title };
    if (typeof meta.title === 'string' && meta.title.trim()) return { text: meta.title.trim() };
    const state = ctx.state || {};
    const project = state.project || {};
    const rel = project.mainRelPath || (doc && doc.relPath) || '';
    const file = rel ? PR.util.baseName(rel) : '';
    return { fallbackFile: file || PR.util.stripExt(PR.util.baseName(doc && doc.relPath ? doc.relPath : '')) };
  }

  /** Normalize one author entry to Inline[] (new parser: {name,affiliations}; legacy: Inline[]). */
  function authorEntryRuns(entry) {
    if (!entry) return [];
    if (Array.isArray(entry)) return entry;
    if (typeof entry === 'string') return [{ k: 'text', v: entry }];
    if (Array.isArray(entry.name)) return entry.name;
    if (Array.isArray(entry.runs)) return entry.runs;
    return [];
  }

  /** 1-based de-duplicated affiliation row numbers for one author entry. */
  function authorAffiliationMarkers(entry, affiliations) {
    if (!entry || Array.isArray(entry) || typeof entry !== 'object') return [];
    const rows = Array.isArray(affiliations) ? affiliations : [];
    if (!rows.length) return [];
    const own = Array.isArray(entry.affiliations) ? entry.affiliations : [];
    const normalize = function (value) {
      return PR.util.plainText(value).replace(/\s+/g, ' ').trim();
    };
    const markers = [];
    own.forEach(function (affiliation) {
      const text = normalize(affiliation);
      if (!text) return;
      for (let i = 0; i < rows.length; i++) {
        if (normalize(rows[i]) === text) {
          if (markers.indexOf(i + 1) < 0) markers.push(i + 1);
          return;
        }
      }
    });
    return markers;
  }

  /**
   * Comma-joined author runs. Tolerates both meta.authors/meta.author object
   * entries ({name: Inline[], affiliationKeys, affiliations}) and the legacy
   * shape where meta.author is already a bare Inline[] list.
   */
  function metaAuthorRuns(meta) {
    const hasAuthorObjects = Array.isArray(meta.authors) && meta.authors.length > 0;
    const source = hasAuthorObjects
      ? meta.authors
      : Array.isArray(meta.author)
        ? meta.author
        : [];
    if (!source.length) return [];
    if (!hasAuthorObjects && (typeof source[0] === 'string' || (source[0] && source[0].k))) {
      /* legacy: meta.author is already Inline[] */
      return source;
    }
    const rows = Array.isArray(meta.affiliations) ? meta.affiliations : [];
    const runs = [];
    source.forEach(function (entry) {
      const nameRuns = authorEntryRuns(entry);
      if (!nameRuns.length) return;
      if (runs.length) runs.push({ k: 'text', v: ', ' });
      nameRuns.forEach(function (run) {
        runs.push(run);
      });
      const markers = authorAffiliationMarkers(entry, rows);
      if (markers.length) runs.push({ k: 'sup', children: [{ k: 'text', v: markers.join(',') }] });
    });
    return runs;
  }

  function renderAffiliationLines(meta, fctx) {
    const raw = meta.affiliations || meta.affiliation || null;
    if (!raw) return null;
    const items = Array.isArray(raw) ? raw : [raw];
    const lines = [];
    const showNumbers = items.filter(function (item) { return item !== null && item !== undefined && item !== ''; }).length > 1;
    items.forEach(function (item, index) {
      if (item === null || item === undefined || item === '') return;
      let node;
      if (typeof item === 'string') node = item;
      else if (Array.isArray(item)) node = PR.renderInline(item, fctx);
      else if (item && Array.isArray(item.runs)) node = PR.renderInline(item.runs, fctx);
      else if (item && Array.isArray(item.children)) node = PR.renderInline(item.children, fctx);
      else node = PR.util.plainText(item);
      lines.push(
        h(
          'div',
          { className: 'pr-meta-affiliation', key: 'aff' + index },
          showNumbers ? h('sup', { className: 'pr-meta-aff-num' }, String(index + 1)) : null,
          node,
        ),
      );
    });
    if (!lines.length) return null;
    return h(
      'div',
      { className: 'pr-meta-affiliations' },
      h('span', { className: 'pr-meta-label' }, PR.t('meta.affiliationsLabel')),
      lines,
    );
  }

  function renderJournalLine(meta, fctx) {
    const journal = meta.journal;
    if (!journal || (Array.isArray(journal) && !journal.length)) return null;
    const body = Array.isArray(journal) ? PR.renderInline(journal, fctx) : String(journal);
    return h(
      'div',
      { className: 'pr-meta-journal' },
      h('span', { className: 'pr-meta-label' }, PR.t('meta.journalLabel')),
      body,
    );
  }

  function renderKeywordLine(meta, fctx) {
    const keywords = meta.keywords;
    if (!keywords || (Array.isArray(keywords) && !keywords.length)) return null;
    const body = Array.isArray(keywords) ? PR.renderInline(keywords, fctx) : String(keywords);
    return h(
      'div',
      { className: 'pr-meta-keywords' },
      h('span', { className: 'pr-meta-label' }, PR.t('doc.keywords') + '：'),
      body,
    );
  }

  function renderMeta(doc, ctx) {
    const meta = doc.meta || {};
    const title = metaTitleRuns(doc, ctx);
    const authorRuns = metaAuthorRuns(meta);
    const dateRuns = meta.date && meta.date.length ? meta.date : null;
    const extra = PR.renderHookNodes('renderMetaExtra', ctx.fctx, []);
    let titleNode;
    if (title.runs) titleNode = PR.renderInline(title.runs, ctx.fctx);
    else if (title.text) titleNode = title.text;
    else titleNode = PR.t('doc.titleFallback', { file: title.fallbackFile || 'main.tex' });
    return h(
      'header',
      { className: 'pr-meta' },
      h('h1', { className: 'pr-meta-title', 'data-pr-doc-title': '' }, titleNode),
      authorRuns.length ? h('div', { className: 'pr-meta-authors' }, PR.renderInline(authorRuns, ctx.fctx)) : null,
      renderAffiliationLines(meta, ctx.fctx),
      renderJournalLine(meta, ctx.fctx),
      dateRuns ? h('div', { className: 'pr-meta-date' }, PR.renderInline(dateRuns, ctx.fctx)) : null,
      renderKeywordLine(meta, ctx.fctx),
      extra.length ? h('div', { className: 'pr-meta-extra' }, extra) : null,
    );
  }

  function renderAbstract(abstract, ctx) {
    if (!abstract) return null;
    const titleRuns = abstract.titleRuns && abstract.titleRuns.length ? abstract.titleRuns : [{ k: 'text', v: PR.t('doc.abstract') }];
    return h(
      'section',
      { className: 'pr-abstract' },
      h('h2', { className: 'pr-abstract-title' }, PR.renderInline(titleRuns, ctx.fctx)),
      renderBlocks(abstract.blocks || [], ctx, { noCollapse: true }),
    );
  }

  function renderDiffStrip(state, doc, actions, ctx) {
    if (state.mode !== 'diff') return null;
    /* When the diff feature is loaded it owns its summary strip (belowToolbar). */
    if (PR.hasFeature('diff')) return null;
    const summary = (doc && doc.diffSummary) || (state.diff && state.diff.summary) || null;
    if (!summary) return null;
    return h(
      'div',
      { className: 'pr-diffbar' },
      h(
        'span',
        { className: 'pr-diffbar-text' },
        PR.t('diff.summary', {
          mod: PR.util.toInt(summary.mod, 0),
          add: PR.util.toInt(summary.add, 0),
          del: PR.util.toInt(summary.del, 0),
        }),
      ),
      h(PR.Toggle, {
        checked: state.prefs.onlyChanges === true,
        onChange: function (next) {
          actions.setPref('onlyChanges', next);
        },
        label: PR.t('diff.onlyChangesLong'),
      }),
      h(PR.Toggle, {
        checked: state.prefs.hideDeleted === true,
        onChange: function (next) {
          actions.setPref('hideDeleted', next);
        },
        label: PR.t('diff.hideDeleted'),
      }),
    );
  }

  /** Find a section (and its subtree) by id anywhere in the section tree. */
  function findSectionById(sections, id) {
    const list = sections || [];
    for (let i = 0; i < list.length; i++) {
      if (!list[i]) continue;
      if (list[i].id === id) return list[i];
      const found = findSectionById(list[i].children, id);
      if (found) return found;
    }
    return null;
  }

  /** Round 2: focus-mode banner + "show full document". */
  function renderFocusBar(state, actions, focusSection, focusId) {
    if (!state.prefs.focusMode) return null;
    const missing = !!focusId && focusId !== '__root' && !focusSection;
    let titleText;
    if (focusSection) {
      titleText = PR.t('doc.focusBar', {
        title: (focusSection.number ? focusSection.number + ' ' : '') + (focusSection.title || ''),
      });
    } else if (focusId === '__root') {
      titleText = PR.t('doc.focusBarRoot');
    } else if (!focusId) {
      titleText = PR.t('doc.focusChoose');
    } else {
      titleText = PR.t('doc.focusSectionMissing');
    }
    const hostActions = actions || PR.actions || {};
    return h(
      'div',
      { className: 'pr-focusbar', role: 'status' },
      h(PR.Icon, { name: 'focus', size: 14, className: 'pr-focusbar-icon' }),
      h('span', { className: 'pr-focusbar-title' }, titleText),
      missing ? null : h('span', { className: 'pr-focusbar-hint' }, PR.t('doc.focusHint')),
      h(
        PR.Button,
        {
          size: 'sm',
          variant: 'ghost',
          icon: 'expand',
          onClick: function () {
            if (typeof hostActions.toggleFocusMode === 'function') hostActions.toggleFocusMode(false);
            else if (typeof hostActions.showFullDocument === 'function') hostActions.showFullDocument();
          },
        },
        PR.t('doc.showFull'),
      ),
    );
  }

  function renderWarnings(doc) {
    const warnings = doc.warnings || [];
    if (!warnings.length) return null;
    return h(
      'details',
      { className: 'pr-doc-warnings' },
      h('summary', null, PR.t('doc.warnings', { n: warnings.length })),
      h(
        'ul',
        null,
        warnings.slice(0, 80).map(function (warning, index) {
          return h('li', { key: index }, warning);
        }),
      ),
    );
  }

  /* --------------------------------------------------------------------- root */

  function DocView(props) {
    const state = props.state;
    const actions = props.actions;
    const fctx = props.fctx;
    const doc = state.doc;
    const docRef = React.useRef(null);
    const hoverRef = React.useRef('');
    const expandState = React.useState({});
    const expanded = expandState[0];
    const setExpanded = expandState[1];

    React.useEffect(
      function () {
        setExpanded({});
      },
      [doc],
    );

    const annotationsByBlock = React.useMemo(
      function () {
        const map = {};
        (state.annotations || []).forEach(function (annotation) {
          if (!annotation || annotation.anchorState === 'unresolved' || annotation.status === 'rejected') return;
          const ids = annotation.anchorBlockIds || (annotation.blockId ? [annotation.blockId] : []);
          ids.forEach(function (id) {
            if (!map[id]) map[id] = [];
            map[id].push(annotation);
          });
        });
        return map;
      },
      [state.annotations],
    );

    const annotatedSids = React.useMemo(
      function () {
        const set = new Set();
        (state.annotations || []).forEach(function (annotation) {
          PR.annotationSentenceIds(annotation).forEach((sid) => set.add(sid));
        });
        return set;
      },
      [state.annotations],
    );

    const sentenceReviews = React.useMemo(
      function () {
        const map = {};
        (state.annotations || []).forEach(function (annotation) {
          const sids = PR.annotationSentenceIds(annotation);
          if (!sids.length) return;
          const kind = annotationStage(annotation);
          const at = annotation.updatedAt || annotation.createdAt || '';
          sids.forEach(function (sid) {
            const current = map[sid];
            if (!current || REVIEW_MARKS[kind].priority > REVIEW_MARKS[current.kind].priority || (kind === current.kind && at > current.at)) {
              map[sid] = { id: annotation.id, kind: kind, at };
            }
          });
        });
        return map;
      },
      [state.annotations],
    );

    /* Round 3: persistent selection → Set of data-sid keys rendered as pr-selected.
     * Selection lives in the store, so it survives clicks/scroll/chat focus and is
     * only cleared by a new selection, Esc, clearSelection() or doc/mode switch. */
    const selection = state.selection?.scope ? null : state.selection;
    const selectedKeys = React.useMemo(
      function () {
        const set = new Set();
        if (selection && Array.isArray(selection.sentenceKeys)) {
          selection.sentenceKeys.forEach(function (key) {
            if (typeof key === 'string' && key) set.add(key);
          });
        }
        return set;
      },
      [selection],
    );

    /* delegated sentence hover: DOM class only, no React state */
    const isDemo = !!(state.project && state.project.demo);
    function findSidTarget(node) {
      const root = docRef.current;
      let current = node;
      while (current && current !== root) {
        if (current.getAttribute) {
          const sid = current.getAttribute('data-sid');
          if (sid) return sid;
        }
        current = current.parentNode;
      }
      return '';
    }
    function sidSelector(sid) {
      return '[data-sid="' + String(sid).replace(/(["\\])/g, '\\$1') + '"]';
    }
    function clearHover(sid) {
      const root = docRef.current;
      if (!root) return;
      const id = sid || hoverRef.current;
      if (!id) return;
      const nodes = root.querySelectorAll(sidSelector(id));
      for (let i = 0; i < nodes.length; i++) nodes[i].classList.remove('pr-hl');
      if (isDemo) PR.fx.emit('tour-alignment', { sid: id, highlighted: false });
    }
    function applyHover(sid) {
      const root = docRef.current;
      if (!root) return;
      const nodes = root.querySelectorAll(sidSelector(sid));
      for (let i = 0; i < nodes.length; i++) nodes[i].classList.add('pr-hl');
      if (isDemo && root.querySelector('.pr-zh-sent' + sidSelector(sid))) {
        PR.fx.emit('tour-alignment', { sid: sid, highlighted: true });
      }
    }
    function sentenceModeOn() {
      try {
        const store = PR.getStore && PR.getStore();
        const snapshot = store && store.getSnapshot ? store.getSnapshot() : null;
        return !snapshot || snapshot.prefs.showSentences !== false;
      } catch (error) {
        return true;
      }
    }
    function highlightSentence(event) {
      if (!sentenceModeOn()) return;
      if (event.target.closest?.('[data-pr-reference-preview]')) {
        clearHover();
        hoverRef.current = '';
        return;
      }
      const sid = findSidTarget(event.target);
      if (!sid || sid === hoverRef.current) return;
      clearHover();
      hoverRef.current = sid;
      applyHover(sid);
    }
    React.useEffect(function () {
      if (state.prefs.showSentences !== false) return;
      clearHover();
      hoverRef.current = '';
    }, [state.prefs.showSentences]);
    const hoverHandlers = {
      onMouseOver: highlightSentence,
      onFocus: isDemo ? highlightSentence : undefined,
      onBlur: isDemo ? function () {
        clearHover();
        hoverRef.current = '';
      } : undefined,
      onMouseOut: function (event) {
        if (!sentenceModeOn()) return;
        const next = findSidTarget(event.relatedTarget);
        if (next === hoverRef.current) return;
        clearHover();
        hoverRef.current = '';
      },
      onMouseLeave: function () {
        clearHover();
        hoverRef.current = '';
      },
    };

    if (!doc) {
      return h(
        'div',
        { className: 'pr-doc pr-doc-empty' },
        state.loading
          ? h(
              'div',
              { className: 'pr-doc-loading' },
              h(PR.Spinner, { size: 22 }),
              h('div', { className: 'pr-doc-loading-label' }, state.loading.label || PR.t('app.loading')),
              state.loading.kind === 'document' ? h('div', { className: 'pr-muted' }, PR.t('loading.slow')) : null,
            )
          : h('div', { className: 'pr-doc-loading pr-muted' }, PR.t('doc.empty')),
      );
    }

    const ctx = {
      state: state,
      actions: actions,
      fctx: fctx,
      doc: doc,
      finding: props.finding,
      expanded: expanded,
      annotationsByBlock: annotationsByBlock,
      annotatedSids: annotatedSids,
      sentenceReviews: sentenceReviews,
      selection: selection,
      selectedKeys: selectedKeys,
      toggleGroup: function (groupKey, open) {
        setExpanded(function (previous) {
          const next = Object.assign({}, previous);
          if (open) next[groupKey] = true;
          else delete next[groupKey];
          return next;
        });
      },
    };

    const abstract = doc.meta && doc.meta.abstract && doc.meta.abstract.blocks && doc.meta.abstract.blocks.length
      ? doc.meta.abstract
      : null;
    const rootBlocks = doc.rootBlocks || [];

    /* Round 2 focus mode: render only the focused section subtree (or only the
     * front matter for '__root'); the outline/ toolbar carry the exit action. */
    const focusMode = !props.finding && !!state.prefs.focusMode;
    const focusId = focusMode ? state.focusSectionId || '' : '';
    const focusSection = focusId && focusId !== '__root' ? findSectionById(doc.sections || [], focusId) : null;
    const focusMissing = !!focusId && focusId !== '__root' && !focusSection;
    const hideDeletedClass = state.mode === 'diff' && state.prefs.hideDeleted ? 'pr-hide-deleted' : '';
    const showFrontMatter = !focusMode || !focusId || focusId === '__root' || focusMissing;

    let sectionNodes;
    if (focusMode && focusSection) {
      sectionNodes = h(SectionView, { key: 'focus:' + focusSection.id, section: focusSection, ctx: ctx });
    } else if (focusMode && focusId === '__root') {
      /* focusing the front matter hides the sections entirely */
      sectionNodes = null;
    } else if (focusMode && focusId && !focusSection) {
      /* focused id no longer exists (document reloaded): fall back to full doc */
      sectionNodes = renderSectionTree(doc.sections || [], ctx);
    } else {
      sectionNodes = renderSectionTree(doc.sections || [], ctx);
    }

    return h(
      'div',
      Object.assign(
        {
          className: PR.util.cls(
            'pr-doc',
            state.prefs.serif === false && 'pr-sans',
            hideDeletedClass,
            selection && 'pr-has-selection',
          ),
          ref: docRef,
          'data-pr-sec': '__root',
          'data-pr-focus': focusMode ? focusId || '1' : undefined,
          'data-pr-selection': selection
            ? String((selection.sentenceKeys && selection.sentenceKeys.length) || 1)
            : undefined,
        },
        hoverHandlers,
      ),
      focusMode ? renderFocusBar(state, actions, focusSection, focusId) : null,
      showFrontMatter ? renderMeta(doc, ctx) : null,
      showFrontMatter ? renderDiffStrip(state, doc, actions, ctx) : null,
      showFrontMatter && abstract ? renderAbstract(abstract, ctx) : null,
      showFrontMatter && rootBlocks.length ? h('div', { className: 'pr-rootblocks' }, renderBlocks(rootBlocks, ctx)) : null,
      sectionNodes,
      showFrontMatter && !rootBlocks.length && !(doc.sections || []).length
        ? h('div', { className: 'pr-doc-loading pr-muted' }, PR.t('doc.empty'))
        : null,
      renderWarnings(doc),
    );
  }

  const readerInputs = ['doc', 'project', 'loading', 'translation', 'diff', 'mode', 'annotations', 'selection', 'focusSectionId', 'localeRevision'];
  const readerPrefs = ['showZh', 'showSentences', 'focusMode', 'serif', 'hideDeleted', 'onlyChanges', 'gutter'];
  PR.DocView = React.memo(DocView, (previous, next) => previous.actions === next.actions &&
    previous.finding === next.finding &&
    readerInputs.every((key) => previous.state[key] === next.state[key]) &&
    readerPrefs.every((key) => previous.state.prefs[key] === next.state.prefs[key]));
})();
