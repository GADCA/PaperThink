/**
 * PaperThink feature — 划词翻译 (minimal popup) + 单词词典 + 常驻选中高亮.
 *
 * Registers PR.features.selection (order 0). Its overlays render the shared feature <style>,
 * toast host and the floating selection popup.
 *
 * ROUND3 E — behaviour:
 *   - On a reader selection the covered [data-sid] sentence spans are mapped to the document
 *     model; the range is written to the App store as
 *       state.selection = { blockId, sectionId, sentenceKeys:[data-sid], text, quote,
 *                           sectionPath, line }
 *     via actions.setSelection(), so 60-docview keeps a persistent blue `pr-selected`
 *     highlight (new selection replaces it; document/mode switches clear it in the shell).
 *   - Sentence/phrase popup shows ONLY the Chinese translation (KaTeX for ⟦M0⟧ placeholders),
 *     a small 复制 button and a tiny ×. No quote box and no labels such as
 *     “整句译文 / 共N句 / 第N句 / 公式已按原文重建 / 缓存命中 / 领域术语优先”.
 *   - A single English word ( /^[A-Za-z][A-Za-z'’-]{1,40}$/ ) opens a dictionary-style popup:
 *     word + IPA phonetic + part of speech + 1–3 Chinese meanings + optional domain note,
 *     fetched through the new `lookupWord` RPC. On failure it falls back to a plain
 *     translation, still minimal.
 *   - Esc clears both the popup and state.selection (actions.clearSelection()); clicking
 *     outside or scrolling only closes the popup — the highlight stays.
 *
 * Note: the R1/R2 “标注选中” popup button was removed because ROUND3 E2 allows only the copy
 * button in the minimal popup; annotations stay reachable through the paragraph gutter button
 * (60-docview → actions.openAnnotationEditor → PR.hooks.openAnnotationEditor).
 */
(function () {
  'use strict';

  var fx = PR.fx;
  PR.hooks = PR.hooks || {};
  PR.features = PR.features || {};

  var MIN_TEXT_LENGTH = 2;
  var LATIN_RE = /[A-Za-z]/;
  var WORD_RE = /^[A-Za-z][A-Za-z'’\-]{1,40}$/;
  var POPUP_WIDTH = 340;
  var EDGE = 8;
  /** max sentences translated per selection */
  var MAX_SENTENCES = 3;
  var MAX_CONTEXT_CHARS = 1500;
  var MAX_SELECTION_CONTEXT = 3000;

  /* ================================================================== */
  /* generic helpers                                                     */
  /* ================================================================== */

  function isEditableNode(node) {
    if (!node) return false;
    var el = node.nodeType === 1 ? node : node.parentElement;
    while (el && el !== document.body && el.nodeType === 1) {
      var tag = el.tagName ? el.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (el.isContentEditable) return true;
      if (el.getAttribute && el.getAttribute('data-prfx-ignore-selection') != null) return true;
      el = el.parentElement;
    }
    return false;
  }

  function normalizeSelectionText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function clampText(text, limit) {
    var value = String(text == null ? '' : text);
    if (!limit || value.length <= limit) return value;
    return value.slice(0, Math.max(0, limit - 1)) + '…';
  }

  function normalizeForCompare(value) {
    return String(value || '')
      .replace(/⟦[A-Z]\d+⟧/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function closestAttrNode(node, attr) {
    var el = node && node.nodeType === 1 ? node : node && node.parentElement;
    while (el && el !== document.body && el.nodeType === 1) {
      if (el.getAttribute && el.getAttribute(attr)) return el;
      el = el.parentElement;
    }
    return null;
  }

  /** Inline[] -> readable text: math becomes $tex$ for copying / chat context. */
  function runsReadableText(runs) {
    if (!Array.isArray(runs)) return '';
    var out = [];
    for (var i = 0; i < runs.length; i++) {
      var node = runs[i];
      if (!node || typeof node !== 'object') continue;
      switch (node.k) {
        case 'text':
        case 'raw':
          out.push(node.v || '');
          break;
        case 'math':
          if (node.display) out.push('\n$$' + (node.tex || '') + '$$\n');
          else if (node.tex) out.push('$' + node.tex + '$');
          break;
        case 'ref':
        case 'cite':
          out.push(node.text || '');
          break;
        case 'img':
          out.push(node.alt || '');
          break;
        case 'br':
          out.push(' ');
          break;
        case 'footnote':
          break;
        default:
          if (Array.isArray(node.children)) out.push(runsReadableText(node.children));
          break;
      }
    }
    return out.join('');
  }

  function sentenceReadableText(sentence, runs) {
    if (!sentence || !Array.isArray(runs)) return '';
    var from = typeof sentence.r0 === 'number' ? sentence.r0 : 0;
    var to = typeof sentence.r1 === 'number' ? sentence.r1 : runs.length - 1;
    return runsReadableText(runs.slice(Math.max(0, from), Math.min(runs.length - 1, to) + 1)).replace(/\s+/g, ' ').trim();
  }

  /* ================================================================== */
  /* selection inspection                                                */
  /* ================================================================== */

  /** Returns { text, rect, blockId, context, range, anchorNode, focusNode } or null. */
  function readSelection() {
    if (typeof window === 'undefined') return null;
    var selection = null;
    try {
      selection = window.getSelection ? window.getSelection() : null;
    } catch (error) {
      return null;
    }
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    var text = normalizeSelectionText(selection.toString());
    if (text.length < MIN_TEXT_LENGTH) return null;
    var anchor = selection.anchorNode;
    var focus = selection.focusNode;
    if (!anchor || !focus) return null;
    if (isEditableNode(anchor) || isEditableNode(focus)) return null;
    if (!fx.dom.isInReader(anchor) || !fx.dom.isInReader(focus)) return null;
    const surface = closestAttrNode(anchor, 'data-pr-selection-scope');
    if (surface !== closestAttrNode(focus, 'data-pr-selection-scope')) return null;

    var range = null;
    var rect = null;
    try {
      range = selection.getRangeAt(0);
      var clientRect = range.getBoundingClientRect();
      if (clientRect && (clientRect.width > 0 || clientRect.height > 0)) {
        rect = { left: clientRect.left, top: clientRect.top, right: clientRect.right, bottom: clientRect.bottom, width: clientRect.width, height: clientRect.height };
      }
    } catch (error) {
      return null;
    }
    if (!range || !rect) return null;

    var blockId = fx.dom.closestBlockId(anchor) || fx.dom.closestBlockId(focus) || null;
    var context = fx.dom.blockTextFromNode(anchor) || '';
    if (context.length > MAX_CONTEXT_CHARS) context = context.slice(0, MAX_CONTEXT_CHARS);
    return {
      text: clampText(text, 1200),
      rect: rect,
      blockId: blockId,
      context: context,
      range: range,
      anchorNode: anchor,
      focusNode: focus,
      surface: surface,
    };
  }

  function popupPositionStyle(rect, width) {
    var viewportWidth = window.innerWidth || 1024;
    var viewportHeight = window.innerHeight || 768;
    var popupWidth = Math.min(width || POPUP_WIDTH, viewportWidth - EDGE * 2);
    var left = rect.left + rect.width / 2 - popupWidth / 2;
    if (left < EDGE) left = EDGE;
    if (left + popupWidth > viewportWidth - EDGE) left = Math.max(EDGE, viewportWidth - popupWidth - EDGE);
    var roomBelow = viewportHeight - rect.bottom;
    var style = { left: Math.round(left) + 'px', width: Math.round(popupWidth) + 'px' };
    if (roomBelow < 200 && rect.top > 240) {
      style.top = Math.round(Math.max(EDGE, rect.top - 8)) + 'px';
      style.transform = 'translateY(-100%)';
    } else {
      style.top = Math.round(rect.bottom + 8) + 'px';
    }
    return style;
  }

  /* ================================================================== */
  /* document-model mapping                                              */
  /* ================================================================== */

  function joinSentenceTexts(sentences) {
    if (!Array.isArray(sentences)) return '';
    var parts = [];
    for (var i = 0; i < sentences.length; i++) {
      if (sentences[i] && sentences[i].text) parts.push(String(sentences[i].text));
    }
    return parts.join(' ');
  }

  function findSentence(list, index) {
    if (!Array.isArray(list)) return null;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].i === index) return list[i];
    }
    return null;
  }

  /** Resolve one [data-sid] span to { block, sentence, containerRuns, ... } or null. */
  function resolveSpan(span, doc) {
    if (!span || !doc) return null;
    var sid = span.getAttribute && span.getAttribute('data-sid');
    if (!sid) return null;
    var index = PR.util && PR.util.docIndex ? PR.util.docIndex(doc) : null;
    var blockSection = (index && index.blockSection) || {};
    var parts = String(sid).split(':');
    var blockId = '';
    var rest = null;
    for (var cut = parts.length - 1; cut >= 1; cut--) {
      var candidate = parts.slice(0, cut).join(':');
      if (blockSection[candidate] !== undefined || fx.model.findBlock(doc, candidate)) {
        blockId = candidate;
        rest = parts.slice(cut);
        break;
      }
    }
    if (!blockId || !rest || !rest.length) return null;
    var entry = fx.model.findEntry(doc, blockId);
    if (!entry || !entry.block) return null;
    var block = entry.block;
    var target = null;
    if (block.t === 'list') {
      var itemIndex = parseInt(rest[0], 10);
      var item = Array.isArray(block.items) ? block.items[itemIndex] : null;
      var listSentence = findSentence(item && item.sentences, parseInt(rest[1], 10));
      if (!listSentence) return null;
      target = {
        kind: 'list', blockId: blockId, block: block, itemIndex: itemIndex,
        sentence: listSentence,
        containerRuns: (item && item.runs) || [],
        paragraphText: joinSentenceTexts(item && item.sentences),
      };
    } else if (block.t === 'figure' || block.t === 'table') {
      var capSentence = findSentence(block.captionSentences, parseInt(rest[1], 10));
      if (!capSentence) return null;
      target = {
        kind: 'cap', blockId: blockId, block: block, itemIndex: null,
        sentence: capSentence,
        containerRuns: block.captionRuns || [],
        paragraphText: joinSentenceTexts(block.captionSentences),
      };
    } else {
      var plainSentence = findSentence(block.sentences, parseInt(rest[0], 10));
      if (!plainSentence) return null;
      target = {
        kind: 'p', blockId: blockId, block: block, itemIndex: null,
        sentence: plainSentence,
        containerRuns: block.runs || [],
        paragraphText: runsReadableText(block.runs || []).replace(/\s+/g, ' ').trim(),
      };
    }
    target.sid = sid;
    target.sectionId = (entry.section && entry.section.id) || block.sectionId || '';
    target.sectionPath = (entry.sectionPath || []).slice();
    target.line = block.line || 0;
    target.readableText = sentenceReadableText(target.sentence, target.containerRuns);
    if (target.paragraphText.length > MAX_CONTEXT_CHARS) target.paragraphText = target.paragraphText.slice(0, MAX_CONTEXT_CHARS);
    return target;
  }

  function mapSelection(info, doc) {
    if (!info || !doc || !info.anchorNode || !info.focusNode) return null;
    var anchorSpan = closestAttrNode(info.anchorNode, 'data-sid');
    var focusSpan = closestAttrNode(info.focusNode, 'data-sid');
    if (!anchorSpan || !focusSpan) return null;
    var selectableScope = closestAttrNode(info.anchorNode, 'data-pr-selectable');
    var root = selectableScope || fx.dom.queryReader() || document;
    var spans;
    try {
      spans = Array.prototype.slice.call(root.querySelectorAll('[data-sid]'));
    } catch (error) {
      return null;
    }
    var ia = spans.indexOf(anchorSpan);
    var ib = spans.indexOf(focusSpan);
    if (ia < 0 || ib < 0) return null;
    if (ia > ib) {
      var swap = ia;
      ia = ib;
      ib = swap;
    }
    var seen = new Set();
    var targets = [];
    var total = 0;
    for (var i = ia; i <= ib && i < spans.length; i++) {
      // A selection spanning a folded proof must not include its hidden sentences.
      if (spans[i].closest?.('details.pr-thm-proof:not([open])')) continue;
      var sid = spans[i].getAttribute && spans[i].getAttribute('data-sid');
      if (!sid || seen.has(sid)) continue;
      seen.add(sid);
      total += 1;
      if (targets.length >= MAX_SENTENCES) continue;
      var target = resolveSpan(spans[i], doc);
      if (target) targets.push(target);
    }
    if (!targets.length) return null;
    var targetText = normalizeForCompare(
      targets
        .map(function (entry) {
          return entry.sentence.text;
        })
        .join(' '),
    );
    var selectionText = normalizeForCompare(info.text);
    var partial = !!targetText && selectionText.indexOf(targetText) < 0;
    return { targets: targets, sentenceKeys: Array.from(seen), total: total, truncated: total > MAX_SENTENCES, partial: partial };
  }

  /**
   * True when the range intersects rendered math (KaTeX). Those selections fall
   * back to whole-sentence model translation so formulas keep rendering; text-only
   * partial selections are translated verbatim instead.
   */
  function rangeContainsMath(range) {
    if (!range) return false;
    try {
      var fragment = range.cloneContents();
      if (!fragment || !fragment.querySelector) return false;
      fragment.querySelectorAll?.('details.pr-thm-proof:not([open])').forEach(proof => proof.remove());
      return !!fragment.querySelector('.pr-math, .katex, [data-pr-math]');
    } catch (error) {
      return false;
    }
  }

  /** True when the user selected part of a sentence/phrase (not the whole sentence
   *  and not a single word): such a selection is translated verbatim. */
  function isPartialTextSelection(info, mapping) {
    if (!info || !mapping || !mapping.targets || !mapping.targets.length) return false;
    if (rangeContainsMath(info.range)) return false;
    var selected = normalizeForCompare(info.text);
    if (!selected) return false;
    var target = normalizeForCompare(
      mapping.targets
        .map(function (entry) {
          return entry.sentence.text;
        })
        .join(' '),
    );
    if (!target) return false;
    return selected !== target;
  }

  /* ================================================================== */
  /* app selection (persistent highlight) + chat fallback                */
  /* ================================================================== */

  PR.fx.lastSelection = PR.fx.lastSelection || null;

  PR.fx.setLastSelection = function (selection) {
    PR.fx.lastSelection = selection || null;
    fx.emit('selection-context', PR.fx.lastSelection);
  };

  PR.fx.clearLastSelection = function () {
    PR.fx.lastSelection = null;
    fx.emit('selection-context', null);
  };

  function buildSelectionState(info, mapping, exactText) {
    if (info.surface) {
      const sentenceKeys = Array.from(info.surface.querySelectorAll('[data-pr-quote-key]'))
        .filter((span) => info.range.intersectsNode(span))
        .map((span) => span.dataset.prQuoteKey);
      return {
        blockId: info.blockId,
        scope: info.surface.dataset.prSelectionScope,
        sentenceKeys: sentenceKeys,
        text: clampText(info.text, MAX_SELECTION_CONTEXT),
        quote: clampText(info.text, MAX_SELECTION_CONTEXT),
      };
    }
    if (mapping && mapping.targets.length) {
      var first = mapping.targets[0];
      var readable = mapping.targets
        .map(function (target) {
          return target.readableText || normalizeSelectionText(target.sentence.text);
        })
        .join(' ');
      var preferred = exactText || mapping.truncated ? info.text : readable || info.text;
      return {
        blockId: first.blockId,
        sectionId: first.sectionId || '',
        sentenceKeys: mapping.sentenceKeys,
        text: clampText(preferred, MAX_SELECTION_CONTEXT),
        quote: clampText(info.text, MAX_SELECTION_CONTEXT),
        sectionPath: Array.isArray(first.sectionPath) ? first.sectionPath.slice() : [],
        line: first.line || 0,
      };
    }
    /* Unmapped passages can still be quoted without a sentence underline. */
    if (info.blockId) {
      return {
        blockId: info.blockId,
        sectionId: '',
        sentenceKeys: [],
        text: clampText(info.text, MAX_SELECTION_CONTEXT),
        quote: clampText(info.text, MAX_SELECTION_CONTEXT),
        sectionPath: [],
        line: 0,
      };
    }
    return null;
  }

  function publishAppSelection(fctx, info, mapping) {
    var exact = isPartialTextSelection(info, mapping);
    var selected = buildSelectionState(info, mapping, exact);
    if (selected) {
      if (fx.has(fctx, 'setSelection')) fx.act(fctx, 'setSelection', selected);
      if (PR.fx.setLastSelection) PR.fx.setLastSelection(selected);
    }
    return selected;
  }

  fx.readContextSelection = function (fctx, within) {
    const info = readSelection();
    if (!info || (within && !within.contains(info.range.commonAncestorContainer))) return null;
    return buildSelectionState(info, mapSelection(info, fx.doc(fctx)), true);
  };

  function clearAppSelection(fctx) {
    if (fctx && fx.has(fctx, 'clearSelection')) fx.act(fctx, 'clearSelection');
    if (PR.fx.clearLastSelection) PR.fx.clearLastSelection();
  }

  /* ================================================================== */
  /* translation / dictionary helpers                                    */
  /* ================================================================== */

  function buildRunsForTarget(target, zh, fctx) {
    if (!target || zh == null) return null;
    var blockLike = { runs: target.containerRuns || [] };
    try {
      if (typeof PR.hooks.buildZhRuns === 'function') {
        var hooked = PR.hooks.buildZhRuns(blockLike, target.sentence, String(zh), fctx);
        if (Array.isArray(hooked)) return hooked;
      }
    } catch (error) {
      /* fall through */
    }
    try {
      if (typeof PR.buildZhRuns === 'function') return PR.buildZhRuns(blockLike, target.sentence, String(zh));
    } catch (error) {
      /* fall through */
    }
    return null;
  }

  function zhTextWithLatexFromRuns(runs, fallback) {
    if (Array.isArray(runs) && runs.length) {
      var text = runsReadableText(runs).replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
    return String(fallback == null ? '' : fallback);
  }

  function translateTarget(target, fctx) {
    var request = {
      text: String(target.sentence.text || ''),
      context: clampText(target.paragraphText || '', MAX_CONTEXT_CHARS),
      ...PR.translation?.context(fctx),
    };
    var promise;
    try {
      promise = PR.api && typeof PR.api.fast === 'function' ? PR.api.fast('translateSelection', request) : PR.api.call('translateSelection', request);
    } catch (error) {
      promise = Promise.reject(error);
    }
    return Promise.resolve(promise).then(
      function (data) {
        var zh = (data && data.zh) || '';
        return { ok: true, zh: zh, runs: buildRunsForTarget(target, zh, fctx), target: target };
      },
      function (error) {
        return { ok: false, error: error && error.message ? String(error.message) : String(error), target: target };
      },
    );
  }

  function translatePlainText(text, context, fctx) {
    var request = { text: String(text || ''), context: clampText(context || '', MAX_CONTEXT_CHARS), ...PR.translation?.context(fctx) };
    var promise;
    try {
      promise = PR.api && typeof PR.api.fast === 'function' ? PR.api.fast('translateSelection', request) : PR.api.call('translateSelection', request);
    } catch (error) {
      promise = Promise.reject(error);
    }
    return Promise.resolve(promise).then(
      function (data) {
        return { ok: true, zh: (data && data.zh) || '' };
      },
      function (error) {
        return { ok: false, error: error && error.message ? String(error.message) : String(error) };
      },
    );
  }

  /** Normalize lookupWord result into {word, phonetic, partOfSpeech, meanings[], domainNote}. */
  function normalizeDictionary(data, fallbackWord) {
    if (!data || typeof data !== 'object') return null;
    var meanings = [];
    var rawMeanings = Array.isArray(data.meanings) ? data.meanings : [];
    for (var i = 0; i < rawMeanings.length && meanings.length < 3; i++) {
      var entry = rawMeanings[i];
      if (entry == null) continue;
      if (typeof entry === 'string') {
        meanings.push({ pos: '', zh: entry });
      } else if (typeof entry === 'object') {
        var zh = entry.zh != null ? String(entry.zh) : entry.meaning != null ? String(entry.meaning) : '';
        if (!zh) continue;
        meanings.push({ pos: entry.pos != null ? String(entry.pos) : '', zh: zh });
      }
    }
    var partOfSpeech = data.partOfSpeech != null ? String(data.partOfSpeech) : meanings[0] ? meanings[0].pos : '';
    return {
      word: data.word ? String(data.word) : fallbackWord,
      phonetic: data.phonetic ? String(data.phonetic) : '',
      partOfSpeech: partOfSpeech || '',
      meanings: meanings,
      domainNote: data.domainNote ? String(data.domainNote) : '',
    };
  }

  function dictionaryCopyText(dict) {
    if (!dict) return '';
    var lines = [];
    var head = dict.word || '';
    if (dict.phonetic) head += ' ' + dict.phonetic;
    if (dict.partOfSpeech) head += ' ' + dict.partOfSpeech;
    if (head) lines.push(head);
    (dict.meanings || []).forEach(function (meaning) {
      lines.push((meaning.pos ? meaning.pos + '. ' : '') + meaning.zh);
    });
    if (dict.domainNote) lines.push(dict.domainNote);
    return lines.join('\n');
  }

  function lookupWord(word, context, fctx) {
    var promise;
    try {
      promise = PR.api.call('lookupWord', { word: word, context: clampText(context || '', 600), ...PR.translation?.context(fctx) }, { timeout: 20000 });
    } catch (error) {
      promise = Promise.reject(error);
    }
    return Promise.resolve(promise).then(
      function (data) {
        var dict = normalizeDictionary(data, word);
        if (!dict || !dict.meanings.length) return { ok: false, error: 'EMPTY_DICTIONARY' };
        return { ok: true, dict: dict };
      },
      function (error) {
        return { ok: false, error: error && error.message ? String(error.message) : String(error) };
      },
    );
  }

  /* ================================================================== */
  /* selection popup component                                           */
  /* ================================================================== */

  function renderRuns(runs, fctx, fallbackText) {
    if (Array.isArray(runs) && runs.length && typeof PR.renderInline === 'function') {
      try {
        return PR.renderInline(runs, fctx);
      } catch (error) {
        /* fall through */
      }
    }
    return fallbackText == null ? '' : String(fallbackText);
  }

  function SelectionLayer(props) {
    var fctx = (props && props.fctx) || null;
    var ctxRef = fx.useLatest(fctx);
    var popupRef = React.useRef(null);
    var seqRef = React.useRef(0);
    var checkTimerRef = React.useRef(0);
    var pair = React.useState(null);
    var popup = pair[0];
    var setPopup = pair[1];
    var popupStateRef = fx.useLatest(popup);
    var copiedPair = React.useState(false);
    var copied = copiedPair[0];
    var setCopied = copiedPair[1];

    var mode = fx.mode(fctx);
    var docKey = (fx.projectRoot(fctx) || '') + '|' + (fx.relPath(fctx) || '');
    var canTranslate = PR.canTranslateDocument(fx.doc(fctx));

    /* ---- sentence/phrase translation (translation only) ---- */
    var translateMapped = React.useCallback(function (info, mapping, currentFctx) {
      seqRef.current += 1;
      var token = seqRef.current;
      setCopied(false);
      setPopup({ token: token, mode: 'sentence', phase: 'loading', rect: info.rect, text: info.text, items: [], error: '' });
      var tasks = mapping.targets.map(function (target) {
        return translateTarget(target, currentFctx);
      });
      Promise.all(tasks).then(function (items) {
        setPopup(function (previous) {
          if (!previous || previous.token !== token) return previous;
          var okItems = items.filter(function (item) {
            return item && item.ok;
          });
          if (!okItems.length) return Object.assign({}, previous, { phase: 'error', error: PR.tf('fx.translateFailed') });
          return Object.assign({}, previous, { phase: 'done', items: items });
        });
      });
    }, []);

    /* ---- legacy DOM-text translation (unmapped selection) ---- */
    var translateDomText = React.useCallback(function (info, currentFctx) {
      seqRef.current += 1;
      var token = seqRef.current;
      setCopied(false);
      setPopup({ token: token, mode: 'sentence', phase: 'loading', rect: info.rect, text: info.text, items: [], error: '' });
      translatePlainText(info.text, info.context, currentFctx).then(function (result) {
        setPopup(function (previous) {
          if (!previous || previous.token !== token) return previous;
          if (!result.ok) return Object.assign({}, previous, { phase: 'error', error: PR.tf('fx.translateFailed') });
          return Object.assign({}, previous, {
            phase: 'done',
            items: [{ ok: true, zh: result.zh, runs: null }],
          });
        });
      });
    }, []);

    /* ---- single-word dictionary lookup, fallback to plain translation ---- */
    var lookupDictionary = React.useCallback(function (info, currentFctx, contextText) {
      seqRef.current += 1;
      var token = seqRef.current;
      var word = normalizeSelectionText(info.text);
      setCopied(false);
      setPopup({ token: token, mode: 'dict', phase: 'loading', rect: info.rect, text: word, dictionary: null, error: '' });
      lookupWord(word, contextText, currentFctx).then(function (result) {
        if (result.ok) {
          setPopup(function (previous) {
            if (!previous || previous.token !== token) return previous;
            return Object.assign({}, previous, { phase: 'done', dictionary: result.dict });
          });
          return;
        }
        /* fallback: plain translation, still minimal */
        translatePlainText(word, contextText, currentFctx).then(function (translated) {
          setPopup(function (previous) {
            if (!previous || previous.token !== token) return previous;
            if (!translated.ok) return Object.assign({}, previous, { phase: 'error', error: PR.tf('fx.translateFailed') });
            return Object.assign({}, previous, {
              mode: 'sentence',
              phase: 'done',
              items: [{ ok: true, zh: translated.zh, runs: null }],
            });
          });
        });
      });
    }, []);

    /* ---- lifecycle: document-level selection listener ---- */
    React.useEffect(
      function () {
        function dismissForDictionary() {
          if (checkTimerRef.current) window.clearTimeout(checkTimerRef.current);
          checkTimerRef.current=0;
          seqRef.current++;
          setPopup(null);
        }
        function scheduleCheck() {
          if (document.querySelector('.pt-terms')) return;
          if (checkTimerRef.current) window.clearTimeout(checkTimerRef.current);
          checkTimerRef.current = window.setTimeout(function () {
            checkTimerRef.current = 0;
            var currentFctx = ctxRef.current;
            var state = fx.state(currentFctx);
            if (state && state.loading) return;
            var info = readSelection();
            if (!info) return;
            var doc = fx.doc(currentFctx);
            var mapping = null;
            try {
              mapping = doc ? mapSelection(info, doc) : null;
            } catch (error) {
              mapping = null;
            }
            /* persistent highlight + chat context: page-level selection state */
            try {
              publishAppSelection(currentFctx, info, mapping);
            } catch (error) {
              /* never break the popup */
            }
            var prefs = fx.prefs(currentFctx);
            if (!prefs.selectionTranslate || !PR.canTranslateDocument(doc)) return;
            if (!LATIN_RE.test(info.text)) return; /* English -> Chinese popup only */
            var contextText = mapping && mapping.targets.length ? mapping.targets[0].paragraphText || info.context : info.context;
            if (WORD_RE.test(normalizeSelectionText(info.text))) {
              lookupDictionary(info, currentFctx, contextText);
              return;
            }
            /* 部分选中（词/短语，不是整句）：按选中的文字原样翻译，不扩成整句。
             * 选中范围含公式时仍走整句模型翻译，保证公式能正确渲染。 */
            if (isPartialTextSelection(info, mapping)) {
              translateDomText(info, currentFctx);
              return;
            }
            if (mapping) translateMapped(info, mapping, currentFctx);
            else translateDomText(info, currentFctx);
          }, 10);
        }

        function onMouseUp(event) {
          if (event && event.button !== 0) return;
          if (popupRef.current && event && event.target && popupRef.current.contains(event.target)) return;
          scheduleCheck();
        }

        function onKeyUp(event) {
          if (!event) return;
          if (event.key !== 'Shift' && !event.shiftKey) return;
          scheduleCheck();
        }

        window.addEventListener('pt-terms', dismissForDictionary);
        document.addEventListener('mouseup', onMouseUp);
        document.addEventListener('keyup', onKeyUp);
        return function () {
          window.removeEventListener('pt-terms', dismissForDictionary);
          document.removeEventListener('mouseup', onMouseUp);
          document.removeEventListener('keyup', onKeyUp);
          if (checkTimerRef.current) window.clearTimeout(checkTimerRef.current);
          checkTimerRef.current = 0;
        };
      },
      [translateMapped, translateDomText, lookupDictionary],
    );

    /* ---- Esc clears both popup and the persistent selection ---- */
    React.useEffect(
      function () {
        function onKeyDown(event) {
          if (!event || event.key !== 'Escape') return;
          var currentFctx = ctxRef.current;
          var state = fx.state(currentFctx);
          var hasSelection = !!(state && state.selection);
          if (!popupStateRef.current && !hasSelection && !PR.fx.lastSelection) return;
          setPopup(null);
          clearAppSelection(currentFctx);
        }
        document.addEventListener('keydown', onKeyDown, true);
        return function () {
          document.removeEventListener('keydown', onKeyDown, true);
        };
      },
      [],
    );

    /* ---- document / mode switch: close popup (selection is cleared by the shell) ---- */
    React.useEffect(
      function () {
        seqRef.current += 1;
        setPopup(null);
        PR.fx.clearLastSelection();
        return undefined;
      },
      [docKey, mode, canTranslate],
    );

    /* ---- dismiss: click outside / page scroll (highlight stays) ---- */
    React.useEffect(
      function () {
        if (!popup) return undefined;
        function close() {
          setPopup(null);
        }
        function onMouseDown(event) {
          if (popupRef.current && event.target && popupRef.current.contains(event.target)) return;
          close();
        }
        function onScroll(event) {
          if (popupRef.current && event && event.target && popupRef.current.contains(event.target)) return;
          close();
        }
        document.addEventListener('mousedown', onMouseDown, true);
        window.addEventListener('scroll', onScroll, true);
        return function () {
          document.removeEventListener('mousedown', onMouseDown, true);
          window.removeEventListener('scroll', onScroll, true);
        };
      },
      [popup],
    );

    if (!popup || !canTranslate) return null;

    var currentCtx = ctxRef.current || fctx;

    var popupCopyText = function () {
      if (popup.mode === 'dict' && popup.dictionary) return dictionaryCopyText(popup.dictionary);
      var lines = (popup.items || [])
        .filter(function (item) {
          return item && item.ok;
        })
        .map(function (item) {
          return zhTextWithLatexFromRuns(item.runs, item.zh);
        })
        .filter(Boolean);
      return lines.join('\n');
    };

    var copy = function () {
      fx.copyText(popupCopyText(), popupRef.current).then(function (ok) {
        if (ok) {
          setCopied(true);
          window.setTimeout(function () {
            setCopied(false);
          }, 1500);
        } else if (currentCtx) {
          fx.toastFor(currentCtx, PR.tf('fx.copyFailed'), 'error');
        }
      });
    };

    var content = null;
    if (popup.phase === 'loading') {
      content = h(
        'div',
        { className: 'prfx-selpop-loading' },
        fx.ui.spinner(),
        popup.mode === 'dict' ? h('span', { className: 'prfx-muted' }, PR.tf('fx.dictLoading')) : null,
      );
    } else if (popup.phase === 'error') {
      content = h('div', { className: 'prfx-selpop-err' }, popup.error || PR.tf('fx.translateFailed'));
    } else if (popup.mode === 'dict' && popup.dictionary) {
      var dict = popup.dictionary;
      content = h(
        'div',
        { className: 'prfx-dict' },
        h(
          'div',
          { className: 'prfx-dict-head' },
          h('span', { className: 'prfx-dict-word' }, dict.word),
          dict.phonetic ? h('span', { className: 'prfx-dict-phonetic' }, dict.phonetic) : null,
        ),
        dict.partOfSpeech ? h('div', { className: 'prfx-dict-pos' }, dict.partOfSpeech) : null,
        (dict.meanings || []).length
          ? h(
              'ul',
              { className: 'prfx-dict-meanings' },
              dict.meanings.map(function (meaning, index) {
                return h(
                  'li',
                  { key: 'meaning-' + index, className: 'prfx-dict-meaning' },
                  meaning.pos ? h('span', { className: 'prfx-dict-meaning-pos' }, meaning.pos + '. ') : null,
                  h('span', null, meaning.zh),
                );
              }),
            )
          : null,
        dict.domainNote ? h('p', { className: 'prfx-dict-domain' }, dict.domainNote) : null,
      );
    } else {
      content = h(
        'div',
        { className: 'prfx-selpop-text' },
        (popup.items || []).map(function (item, index) {
          if (!item || !item.ok) return null;
          return h('div', { key: 't-' + index, className: 'prfx-selpop-zh' }, renderRuns(item.runs, currentCtx, item.zh));
        }),
      );
    }

    return h(
      'div',
      {
        ref: popupRef,
        className: 'prfx-selpop',
        style: popupPositionStyle(popup.rect, popup.mode === 'dict' ? 300 : POPUP_WIDTH),
        'data-prfx-ignore-selection': '1',
        role: 'dialog',
        'aria-label': PR.tf('fx.selectionTitle'),
        onMouseDown: function (event) {
          event.stopPropagation();
        },
      },
      h(
        'button',
        {
          type: 'button',
          className: 'prfx-selpop-close',
          'data-pr-hint': PR.tf('fx.close'),
          'aria-label': PR.tf('fx.close'),
          onClick: function () {
            setPopup(null);
          },
        },
        '×',
      ),
      content,
      popup.phase === 'done'
        ? h(
            'div',
            { className: 'prfx-selpop-actions' },
            fx.ui.button({ size: 'sm', onClick: copy }, copied ? PR.tf('fx.copied') : PR.tf('fx.copy')),
          )
        : null,
    );
  }

  /* ================================================================== */
  /* subtle bottom-corner live word count pill                           */
  /* ================================================================== */

  function countSelectionWords(raw) {
    var text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    var enMatches = text.match(/[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g);
    var zhMatches = text.match(/[\u3400-\u9FFF\uF900-\uFAFF]/g);
    var words = enMatches ? enMatches.length : 0;
    var zh = zhMatches ? zhMatches.length : 0;
    return {
      words: words,
      zh: zh,
      total: words + zh,
      chars: text.length,
    };
  }

  function isNodeInCountableArea(node) {
    if (!node) return false;
    var reader = fx.dom.queryReader();
    if (reader && reader.contains(node)) return true;
    var el = node.nodeType === 1 ? node : node.parentElement;
    while (el && el !== document.body && el.nodeType === 1) {
      if (el.classList && el.classList.contains('prfx-anno-dialog')) return true;
      el = el.parentElement;
    }
    return false;
  }

  function readActiveCountableSelection() {
    // 1. Check textarea / input selection inside annotation modal
    try {
      var active = document.activeElement;
      if (
        active &&
        (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') &&
        typeof active.selectionStart === 'number' &&
        typeof active.selectionEnd === 'number' &&
        active.selectionEnd > active.selectionStart &&
        isNodeInCountableArea(active)
      ) {
        return String(active.value || '').slice(active.selectionStart, active.selectionEnd);
      }
    } catch (error) {
      /* ignore */
    }
    // 2. Check DOM text selection in reader or annotation modal
    try {
      var sel = window.getSelection ? window.getSelection() : null;
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return '';
      var range = sel.getRangeAt(0);
      if (!range || !isNodeInCountableArea(range.commonAncestorContainer)) return '';
      return String(sel.toString() || '');
    } catch (error) {
      return '';
    }
  }

  function SelectionWordCountPill(props) {
    var fctx = props.fctx;
    var prefs = fx.usePrefs(fctx);
    var statsPair = React.useState(null);
    var stats = statsPair[0];
    var setStats = statsPair[1];

    React.useEffect(function () {
      function update() {
        var raw = readActiveCountableSelection();
        var next = countSelectionWords(raw);
        setStats(function (prev) {
          if (!prev && !next) return prev;
          if (
            prev &&
            next &&
            prev.words === next.words &&
            prev.zh === next.zh &&
            prev.chars === next.chars
          ) {
            return prev;
          }
          return next;
        });
      }
      document.addEventListener('selectionchange', update);
      document.addEventListener('mouseup', update);
      document.addEventListener('keyup', update);
      return function () {
        document.removeEventListener('selectionchange', update);
        document.removeEventListener('mouseup', update);
        document.removeEventListener('keyup', update);
      };
    }, []);

    if (!stats) return null;

    var label;
    if (stats.words > 0 && stats.zh === 0) {
      label = PR.tf('fx.wordCountEn', { words: stats.words, chars: stats.chars });
    } else if (stats.zh > 0 && stats.words === 0) {
      label = PR.tf('fx.wordCountZh', { zh: stats.zh, chars: stats.chars });
    } else if (stats.words > 0 && stats.zh > 0) {
      label = PR.tf('fx.wordCountMix', { total: stats.total, words: stats.words, zh: stats.zh });
    } else {
      label = PR.tf('fx.wordCountChars', { chars: stats.chars });
    }

    return h(
      'div',
      {
        className: fx.cls('prfx-wordcount', prefs && prefs.chatOpen && !fctx?.state?.rightFolded ? 'prfx-wordcount-with-chat' : ''),
        'data-prfx-ignore-selection': '1',
        'aria-live': 'polite',
      },
      label,
    );
  }

  /* ================================================================== */
  /* feature registration                                                */
  /* ================================================================== */

  fx.registerFeature('selection', {
    id: 'selection',
    order: 0,
    overlays: function (fctx) {
      return fx.guard(
        'selection',
        h(
          React.Fragment,
          null,
          fx.styleNode(),
          h(fx.ToastHost, { key: 'prfx-toast-host' }),
          h(SelectionLayer, { fctx: fctx, key: 'prfx-selection-layer' }),
          h(SelectionWordCountPill, { fctx: fctx, key: 'prfx-wordcount-pill' }),
        ),
      );
    },
  });
})();
