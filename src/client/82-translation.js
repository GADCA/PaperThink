/**
 * PaperThink feature — translation controller + toggle UI.
 *
 * Registers PR.features.translation (order 20):
 *   toolbar(fctx)       翻译全文 / 翻译本节 / 取消 + 中英对照 / 逐句对照 / 划词翻译 toggles
 *   belowToolbar(fctx)  progress strip (done/total, errors, cache hits, state, cancel)
 *   overlays(fctx)      controller component: wires PR.hooks.onDocumentLoaded, owns timers
 *   hooks.buildZhRuns   placeholder (⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧) -> Inline[] reconstruction
 *
 * Job lifecycle (client builds units, host translates; docs/CONTRACT.md §4):
 *   translateStart({projectRoot, relPath, docHash, units, scopeLabel}) -> {jobId,total,cached}
 *   translatePoll({jobId, since}) every 700 ms -> {state,done,total,since,results,errors}
 *   translateCancel({jobId})
 *
 * Store contract (client-reader): actions.setTranslation({ jobId, state, done, total,
 * units: { [unitId]: { zh } }, errors: [{unitId,message}] }).
 * ROUND2 F/D7: ONLY the zh string is stored; 60-docview's zhRunsFor rebuilds Inline runs
 * from the ⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧ placeholders with the correct source runs (captions, list
 * items, theorem children included). Prebuilt zhRuns were removed here.
 * unitId scheme (confirmed with client-reader):
 *   paragraph/heading      block.id + ':' + sentence.i
 *   list item              block.id + ':' + itemIndex + ':' + sentence.i
 *   figure/table caption   block.id + ':cap:' + sentence.i
 *
 * Client cache is keyed by doc.hash so a re-opened document re-uses translations without
 * an API round-trip; the Host also caches, so translateStart reports `cached` hits.
 */
(function () {
  'use strict';

  var fx = PR.fx;
  PR.hooks = PR.hooks || {};
  PR.features = PR.features || {};

  var POLL_INTERVAL_MS = 700;
  var PREF_SHOW_ZH = 'showZh';
  var PREF_SENTENCES = 'showSentences';
  var PREF_SELECTION = 'selectionTranslate';
  var PREF_AUTO = 'autoTranslate';

  /* ------------------------------------------------------------------ */
  /* module state                                                        */
  /* ------------------------------------------------------------------ */

  var tx = {
    /** current job/cache snapshot published to the store */
    job: null,
    /** { units: TranslationUnit[], meta: { [unitId]: {block, sentence, itemIndex, paragraphText, sectionId, sectionLabel} }, docHash } */
    build: null,
    lastDocHash: null,
    /** increments on every new job/document; stale poll callbacks are ignored */
    seq: 0,
    timer: null,
    /** after an auto-start failed because the API key is missing, stop auto-retrying on
     *  every document open until the page is refreshed (the error message says so). */
    autoSuppressed: false,
  };

  function isMissingKeyMessage(text) {
    return /DEEPSEEK_API_KEY|NO_API_KEY|API Key|api key|未配置.*密钥|未检测到/i.test(String(text || ''));
  }

  function stopTimer() {
    if (tx.timer != null) {
      window.clearTimeout(tx.timer);
      tx.timer = null;
    }
  }

  function cancelRemoteJob(job) {
    if (!job || !job.jobId || job.state !== 'running') return;
    try {
      PR.api.call('translateCancel', { jobId: job.jobId }).catch(function () {
        /* best effort */
      });
    } catch (error) {
      /* ignore */
    }
  }

  /** Stop polling and (optionally) cancel the host-side job. Bumps seq so late polls are ignored. */
  function stopJob(options) {
    var opts = options || {};
    stopTimer();
    if (opts.cancel && tx.job) cancelRemoteJob(tx.job);
    tx.seq += 1;
  }

  /* ------------------------------------------------------------------ */
  /* error mapping                                                       */
  /* ------------------------------------------------------------------ */

  function friendlyError(error) {
    var message = fx.errorText(error);
    if (!message) message = PR.tf('fx.unknown');
    if (/DEEPSEEK_API_KEY|api[_ -]?key|NO_API_KEY|未检测到/i.test(message)) return PR.tf('fx.translateNoKey');
    if (/MODULE_LOAD_FAILED|模块\s*translate|模块\s*加载失败/i.test(message)) return PR.tf('fx.translateModuleMissing');
    if (/FORBIDDEN_ORIGIN|token/i.test(message)) return message + ' ' + PR.tf('fx.refreshHint');
    return PR.tf('fx.translateHttp', { message: message });
  }

  /* ------------------------------------------------------------------ */
  /* unit building                                                       */
  /* ------------------------------------------------------------------ */

  function joinSentenceTexts(sentences) {
    if (!Array.isArray(sentences)) return '';
    var parts = [];
    for (var i = 0; i < sentences.length; i++) {
      if (sentences[i] && sentences[i].text) parts.push(String(sentences[i].text));
    }
    return parts.join(' ');
  }

  function hasTranslatableText(text) {
    // ignore pure-placeholder or whitespace-only "sentences"
    var plain = String(text || '').replace(/⟦[MRCI]\d+⟧/g, '');
    const han = (plain.match(/\p{Script=Han}/gu) || []).length;
    const latin = (plain.match(/\p{Script=Latin}+/gu) || []).length;
    return latin > 0 && (han < 4 || han < latin * 1.5);
  }

  const paperContexts = new WeakMap();

  function translationContext(fctx) {
    const researchField = String(fx.prefs(fctx).translationResearchField || '').trim();
    const doc = fx.doc(fctx);
    if (!doc) return { researchField };
    if (!paperContexts.has(doc)) {
      const clean = (value, limit) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
      const meta = doc.meta || {};
      const title = clean(PR.util.plainText(meta.title), 420);
      const keywords = clean(PR.util.plainText(meta.keywords), 480);
      const abstract = clean((meta.abstract?.blocks || []).slice(0, 8).map(fx.model.blockPlainText).join(' '), 1500);
      const headings = clean((doc.sections || []).slice(0, 12).map(({ title }) => title).filter(Boolean).join(' / '), 420);
      const intro = !abstract ? clean((doc.sections?.[0]?.blocks || doc.rootBlocks || [])
        .filter(block => block.t === 'p').slice(0, 2).map(fx.model.blockPlainText).join(' '), 950) : '';
      const context = [['Title', title], ['Keywords', keywords], ['Abstract', abstract], ['Sections', headings], ['Opening', intro]]
        .filter(([, text]) => text).map(([name, text]) => name + ': ' + text).join('\n');
      paperContexts.set(doc, context);
    }
    return { researchField, docContext: paperContexts.get(doc) };
  }

  /**
   * Build translation units + meta from the parsed document model.
   * Meta keeps the block/sentence so poll results can be turned into Inline[] zhRuns.
   */
  function buildUnits(doc) {
    var units = [];
    var meta = {};
    if (!doc || !PR.canTranslateDocument(doc)) return { units: units, meta: meta, docHash: doc?.hash || '', count: 0 };
    var entries = fx.model.iterBlocks(doc);

    function add(unitId, sentence, block, paragraphText, itemIndex, entry) {
      if (!sentence || !sentence.text) return;
      if (!hasTranslatableText(sentence.text)) return;
      if (meta[unitId]) return; // list/caption key collision guard
      meta[unitId] = {
        block: block,
        sentence: sentence,
        itemIndex: typeof itemIndex === 'number' ? itemIndex : null,
        paragraphText: paragraphText,
        sectionId: (entry && entry.section && entry.section.id) || block.sectionId || null,
        sectionLabel: entry && entry.section ? fx.model.sectionLabel(entry.section) : '',
      };
      units.push({ unitId: unitId, text: String(sentence.text), kind: 'sentence', paragraphText: paragraphText });
    }

    for (var e = 0; e < entries.length; e++) {
      var entry = entries[e];
      var block = entry.block;
      if (!block || typeof block !== 'object') continue;
      if (block.t === 'list') {
        var items = Array.isArray(block.items) ? block.items : [];
        for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
          var item = items[itemIndex];
          if (!item || !Array.isArray(item.sentences) || !item.sentences.length) continue;
          var itemParagraph = joinSentenceTexts(item.sentences);
          for (var s = 0; s < item.sentences.length; s++) {
            var itemSentence = item.sentences[s];
            if (!itemSentence) continue;
            add(block.id + ':' + itemIndex + ':' + itemSentence.i, itemSentence, item, itemParagraph, itemIndex, entry);
          }
        }
        continue;
      }
      if (block.t === 'figure' || block.t === 'table') {
        var captionSentences = Array.isArray(block.captionSentences) ? block.captionSentences : [];
        if (!captionSentences.length) continue;
        var captionParagraph = joinSentenceTexts(captionSentences);
        for (var c = 0; c < captionSentences.length; c++) {
          var captionSentence = captionSentences[c];
          if (!captionSentence) continue;
          add(block.id + ':cap:' + captionSentence.i, captionSentence, block, captionParagraph, null, entry);
        }
        continue;
      }
      // paragraph-like: p, heading, and any block carrying `.sentences`
      var sentences = Array.isArray(block.sentences) ? block.sentences : [];
      if (!sentences.length) continue;
      var paragraphText = joinSentenceTexts(sentences);
      for (var i = 0; i < sentences.length; i++) {
        var sentence = sentences[i];
        if (!sentence) continue;
        add(block.id + ':' + sentence.i, sentence, block, paragraphText, null, entry);
      }
    }
    return { units: units, meta: meta, docHash: doc.hash || '', count: units.length };
  }

  function buildUnitsForSection(doc, sectionId) {
    var all = buildUnits(doc);
    if (!sectionId) return { units: [], meta: {}, docHash: all.docHash, count: 0 };
    var section = fx.model.findSection(doc, sectionId);
    var ids = {};
    if (section) {
      (function mark(current) {
        if (!current || !current.id) return;
        ids[current.id] = true;
        var children = Array.isArray(current.children) ? current.children : [];
        for (var i = 0; i < children.length; i++) mark(children[i]);
      })(section);
    }
    var units = [];
    var meta = {};
    for (var i = 0; i < all.units.length; i++) {
      var unit = all.units[i];
      var unitMeta = all.meta[unit.unitId];
      if (!unitMeta) continue;
      if (ids[unitMeta.sectionId]) {
        units.push(unit);
        meta[unit.unitId] = unitMeta;
      }
    }
    return { units: units, meta: meta, docHash: all.docHash, count: units.length };
  }

  /* ------------------------------------------------------------------ */
  /* ZH runs reconstruction (⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧ -> Inline[])             */
  /* ------------------------------------------------------------------ */

  var TEXT_LIKE_KINDS = { text: true, emph: true, strong: true, code: true, sup: true, sub: true, link: true };

  function placeholderKindOf(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.k === 'math') return 'M';
    if (node.k === 'ref') return 'R';
    if (node.k === 'cite') return 'C';
    if (TEXT_LIKE_KINDS[node.k]) return null;
    return 'I';
  }

  function cloneZhInline(node) {
    if (!node || typeof node !== 'object') return { k: 'text', v: '' };
    switch (node.k) {
      case 'math':
        return { k: 'math', html: node.html || '', tex: node.tex || '', display: false };
      case 'ref':
        return { k: 'ref', text: node.text || '', label: node.label || '', kind: node.kind || '' };
      case 'cite':
        return { k: 'cite', text: node.text || '', keys: Array.isArray(node.keys) ? node.keys.slice() : [] };
      case 'img':
        return { k: 'img', src: node.src || '', alt: node.alt || '', width: node.width || null };
      case 'br':
        return { k: 'br' };
      case 'footnote':
        return { k: 'text', v: '[' + (node.n || '') + ']' };
      default:
        return { k: 'text', v: node.v || node.text || '' };
    }
  }

  function runsOfContainer(container) {
    if (Array.isArray(container)) return container;
    if (container && Array.isArray(container.runs)) return container.runs;
    if (container && Array.isArray(container.children)) return container.children;
    return [];
  }

  function pushText(out, value) {
    if (value == null || value === '') return;
    var text = String(value);
    var last = out[out.length - 1];
    if (last && last.k === 'text') {
      last.v += text;
      return;
    }
    out.push({ k: 'text', v: text });
  }

  /**
   * Map placeholders of a translated string back onto the source inline nodes.
   * `container` may be a block (uses .runs), a list item (uses .runs), or Inline[].
   * When `sentence` has r0/r1 the mapping is restricted to that run range.
   */
  function buildZhRuns(container, sentence, zh) {
    var runs = runsOfContainer(container);
    var start = 0;
    var end = runs.length - 1;
    if (sentence && typeof sentence.r0 === 'number' && typeof sentence.r1 === 'number' && sentence.r1 >= sentence.r0) {
      start = Math.max(0, sentence.r0);
      end = Math.min(runs.length - 1, sentence.r1);
    }
    var range = start <= end ? runs.slice(start, end + 1) : [];
    var byKind = { M: [], R: [], C: [], I: [] };
    for (var i = 0; i < range.length; i++) {
      var kind = placeholderKindOf(range[i]);
      if (kind) byKind[kind].push(range[i]);
    }
    var out = [];
    var text = String(zh == null ? '' : zh);
    var regex = /⟦([MRCI])(\d+)⟧/g;
    var lastIndex = 0;
    var match;
    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) pushText(out, text.slice(lastIndex, match.index));
      var placeholderKind = match[1];
      var placeholderIndex = parseInt(match[2], 10) || 0;
      var source = byKind[placeholderKind] ? byKind[placeholderKind][placeholderIndex] : null;
      if (source) {
        var cloned = cloneZhInline(source);
        if (cloned.k === 'text') pushText(out, cloned.v);
        else out.push(cloned);
      } else {
        pushText(out, match[0]);
      }
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < text.length) pushText(out, text.slice(lastIndex));
    if (!out.length) pushText(out, text);
    return out;
  }

  /**
   * Public helper, dual signature:
   *   PR.buildZhRuns(block, sentence, zh)  — client-reader's 60-docview fallback call
   *   PR.buildZhRuns(block, zhText)        — the client-features contract signature
   */
  PR.buildZhRuns = function (a, b, c) {
    if (c !== undefined) return buildZhRuns(a, b, c);
    return buildZhRuns(a, null, b);
  };

  function buildZhRunsHook(block, sentence, zh, fctx) {
    try {
      return buildZhRuns(block, sentence, zh);
    } catch (error) {
      return [{ k: 'text', v: String(zh == null ? '' : zh) }];
    }
  }

  /* ------------------------------------------------------------------ */
  /* publishing to the App store                                         */
  /* ------------------------------------------------------------------ */

  function jobUnitsForStore(job) {
    var units = {};
    if (job && job.units) {
      for (var unitId in job.units) {
        if (!Object.prototype.hasOwnProperty.call(job.units, unitId)) continue;
        var value = job.units[unitId];
        if (value == null) continue;
        /* ROUND2 F/D7: the store keeps ONLY the zh string. Inline reconstruction from
         * ⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧ placeholders is 60-docview's zhRunsFor job (correct runs
         * for captions/list items/theorems); prebuilt zhRuns caused caption placeholders
         * to leak into the ZH text. */
        units[unitId] = { zh: typeof value === 'string' ? value : String(value.zh == null ? '' : value.zh) };
      }
    }
    return units;
  }

  function jobErrorsForStore(job) {
    if (!job || !job.errorMap) return [];
    var list = [];
    for (var unitId in job.errorMap) {
      if (!Object.prototype.hasOwnProperty.call(job.errorMap, unitId)) continue;
      list.push({ unitId: unitId, message: job.errorMap[unitId] });
    }
    return list;
  }

  function publish(fctx) {
    var job = tx.job;
    if (!job) {
      fx.emit('translation-job', null);
      return;
    }
    job.fctx = fctx || job.fctx || null;
    var units = { ...job.retainedUnits, ...jobUnitsForStore(job) };
    var errors = jobErrorsForStore(job);
    var snapshot = {
      jobId: job.jobId || null,
      state: job.state,
      done: job.done || 0,
      total: job.total || 0,
      units: units,
      errors: errors,
      cached: job.cacheCount || 0,
      scopeLabel: job.scopeLabel || '',
      startedAt: job.startedAt || 0,
      docHash: job.docHash || '',
    };
    // store: contract shape (client-reader docview consumes this)
    var acted = fx.actAny(fctx || job.fctx, ['setTranslation', 'setTranslations', 'setZhMap'], [snapshot, job.docHash]);
    if (!acted) {
      job.localOnly = true;
      fx.emit('translation', { docHash: job.docHash, map: units, viaApp: false });
    }
    if (job.docHash && !job.isEmpty) {
      const confirmed = Object.fromEntries(Object.entries(units).filter(([id, result]) => !job.errorMap[id] && result?.zh));
      fx.cachePut(job.docHash, confirmed);
    }
    fx.emit('translation-job', snapshot);
  }

  function makeResult(job, unitId, zh) {
    /* Only the translated string is stored; 60-docview rebuilds Inline runs from the
     * placeholders with the correct runs (see ROUND2 F/D7). */
    return { zh: String(zh == null ? '' : zh) };
  }

  function applyCachedToJob(fctx, doc, cached) {
    var job = {
      jobId: null,
      docHash: doc.hash || '',
      scopeLabel: '',
      total: (tx.build && tx.build.count) || Object.keys(cached).length,
      done: Object.keys(cached).length,
      units: {},
      errorMap: {},
      state: 'cached',
      cacheCount: Object.keys(cached).length,
      startedAt: 0,
      seq: tx.seq,
      fctx: fctx,
      localOnly: false,
      isEmpty: true,
    };
    for (var unitId in cached) {
      if (!Object.prototype.hasOwnProperty.call(cached, unitId)) continue;
      var value = cached[unitId];
      if (!value) continue;
      /* keep only zh; old entries may still carry zhRuns from the previous round */
      job.units[unitId] = { zh: typeof value === 'string' ? value : String(value.zh == null ? '' : value.zh) };
    }
    job.done = Object.keys(job.units).length;
    tx.job = job;
    publish(fctx);
    return job;
  }

  /* ------------------------------------------------------------------ */
  /* job control                                                         */
  /* ------------------------------------------------------------------ */

  function scopeLabelFor(scope, count, doc, sectionId) {
    if (scope === 'section') {
      var section = doc ? fx.model.findSection(doc, sectionId) : null;
      var label = section ? fx.model.sectionLabel(section) : '';
      return PR.tf('fx.scopeSection', { n: count }) + (label ? ' · ' + label : '');
    }
    return PR.tf('fx.scopeAll', { n: count });
  }

  function startJob(fctx, scope, options) {
    var opts = options || {};
    var doc = fx.doc(fctx);
    var projectRoot = fx.projectRoot(fctx);
    var relPath = fx.relPath(fctx);
    if (!PR.canTranslateDocument(doc)) return false;
    if (!doc || !projectRoot || !relPath) {
      fx.toastFor(fctx, PR.tf('fx.translateNeedsDoc'), 'error');
      return false;
    }
    if (tx.job && tx.job.state === 'running' && !opts.restart) {
      return false;
    }
    stopJob({ cancel: true });
    var scopeKind = scope === 'section' ? 'section' : 'all';
    var sectionId = scopeKind === 'section' ? fx.activeSectionId(fctx) : null;
    if (scopeKind === 'section' && !sectionId) {
      fx.toastFor(fctx, PR.tf('fx.noActiveSection'), 'error');
      return false;
    }
    var built = scopeKind === 'section' ? buildUnitsForSection(doc, sectionId) : buildUnits(doc);
    if (!built.count) {
      fx.toastFor(fctx, PR.tf('fx.nothingToTranslate'), 'info');
      return false;
    }
    tx.build = built;

    var cached = fx.cacheGet(doc.hash) || {};
    var units = built.units;
    const scopeIds = scopeKind === 'section' ? new Set(units.map(({ unitId }) => unitId)) : null;
    var job = {
      jobId: null,
      docHash: doc.hash || '',
      scopeLabel: scopeLabelFor(scopeKind, units.length, doc, sectionId),
      total: units.length,
      done: 0,
      units: {},
      retainedUnits: scopeIds ? Object.fromEntries(Object.entries(cached).filter(([id]) => !scopeIds.has(id))) : null,
      errorMap: {},
      errors: [],
      state: 'running',
      cacheCount: 0,
      since: 0,
      startedAt: Date.now(),
      seq: tx.seq,
      fctx: fctx,
      scope: scopeKind,
      sectionId: sectionId,
      auto: !!opts.auto,
      localOnly: false,
      isEmpty: false,
      error: '',
    };
    // pre-fill everything the client cache already knows (zh strings only)
    for (var i = 0; i < units.length; i++) {
      var unit = units[i];
      var hit = cached[unit.unitId];
      if (!hit) continue;
      job.units[unit.unitId] = { zh: typeof hit === 'string' ? hit : String(hit.zh == null ? '' : hit.zh) };
    }
    job.done = Object.keys(job.units).length;
    tx.seq += 1;
    job.seq = tx.seq;
    tx.job = job;
    publish(fctx);

    const missing = units.filter((unit) => !job.units[unit.unitId]);
    job.total = units.length;
    job.cacheCount = job.done;
    job.preloaded = job.done;
    if (!missing.length) {
      job.state = 'cached';
      publish(fctx);
      return true;
    }
    var request = { projectRoot: projectRoot, relPath: relPath, docHash: doc.hash || '', units: missing, scopeLabel: job.scopeLabel, ...translationContext(fctx) };
    PR.api.call('translateStart', request).then(
      function (data) {
        job.jobId = (data && data.jobId) || null;
        if (job.seq !== tx.seq) {
          cancelRemoteJob(job);
          return;
        }
        job.cacheCount = job.preloaded + (Number(data && data.cached) || 0);
        job.state = 'running';
        publish(fctx);
        if (!job.jobId) {
          job.state = 'error';
          job.error = PR.tf('fx.translateUnavailable');
          publish(fctx);
          fx.toastFor(fctx, job.error, 'error');
          return;
        }
        if (opts.auto) fx.toastFor(fctx, PR.tf('fx.autoTranslateRan') + (job.cacheCount ? ' · ' + PR.tf('fx.cacheHits', { n: job.cacheCount }) : ''), 'info');
        schedulePoll(fctx, job);
      },
      function (error) {
        if (job.seq !== tx.seq) return;
        job.state = 'error';
        job.error = friendlyError(error);
        if (opts.auto && isMissingKeyMessage(fx.errorText(error))) tx.autoSuppressed = true;
        publish(fctx);
        fx.toastFor(fctx, job.error, 'error');
      },
    );
    return true;
  }

  function schedulePoll(fctx, job) {
    stopTimer();
    tx.timer = window.setTimeout(function () {
      tx.timer = null;
      pollOnce(fctx, job);
    }, POLL_INTERVAL_MS);
  }

  function retainUnfinishedRetries(job) {
    for (const id of job.retryIds || []) {
      if (!job.units[id] && !job.errorMap[id]) job.errorMap[id] = job.error || PR.tf('fx.translateFailed');
    }
  }

  function pollOnce(fctx, job) {
    if (!job || job.seq !== tx.seq || job.state !== 'running' || !job.jobId) return;
    var currentFctx = job.fctx || fctx;
    PR.api.call('translatePoll', { jobId: job.jobId, since: job.since || 0 }).then(
      function (data) {
        if (job.seq !== tx.seq) return;
        var results = Array.isArray(data && data.results) ? data.results : [];
        for (var i = 0; i < results.length; i++) {
          var item = results[i];
          if (!item || !item.unitId) continue;
          job.units[item.unitId] = makeResult(job, item.unitId, item.zh);
          delete job.errorMap[item.unitId];
        }
        var incomingErrors = Array.isArray(data && data.errors) ? data.errors : [];
        for (var e = 0; e < incomingErrors.length; e++) {
          var failure = incomingErrors[e];
          if (!failure || !failure.unitId) continue;
          job.errorMap[failure.unitId] = String(failure.message || PR.tf('fx.failed'));
        }
        job.since = data && typeof data.since === 'number' ? data.since : (job.since || 0) + results.length;
        job.state = (data && data.state) || 'running';
        job.done = Math.min(job.total, Object.keys(job.units).filter((id) => !job.errorMap[id]).length);

        if (job.state === 'running') {
          publish(currentFctx);
          schedulePoll(currentFctx, job);
          return;
        }
        if (job.state === 'error' && !job.error) job.error = PR.tf('fx.translateFailed');
        if (job.state === 'error' || job.state === 'done') retainUnfinishedRetries(job);
        publish(currentFctx);
        if (job.state === 'done') {
          var failureCount = Object.keys(job.errorMap).length;
          if (failureCount) {
            fx.toastFor(currentFctx, PR.tf('fx.translatePartial', { done: job.done, total: job.total, failed: failureCount }), 'error');
          }
        } else if (job.state === 'error') {
          fx.toastFor(currentFctx, job.error || PR.tf('fx.translateFailed'), 'error');
        }
      },
      function (error) {
        if (job.seq !== tx.seq) return;
        job.state = 'error';
        job.error = friendlyError(error);
        retainUnfinishedRetries(job);
        publish(job.fctx || fctx);
        fx.toastFor(job.fctx || fctx, job.error, 'error');
      },
    );
  }

  function retryFailed(fctx) {
    var activeFctx = fctx || (tx.job && tx.job.fctx) || fx._latest;
    var doc = fx.doc(activeFctx);
    var projectRoot = fx.projectRoot(activeFctx);
    var relPath = fx.relPath(activeFctx);
    if (!doc || !projectRoot || !relPath) {
      fx.toastFor(activeFctx, PR.tf('fx.translateNeedsDoc'), 'error');
      return false;
    }
    var prev = tx.job;
    if (prev && prev.state === 'running') return false;
    var failedIds = prev && prev.errorMap ? Object.keys(prev.errorMap) : [];
    if (!failedIds.length) {
      return startJob(activeFctx, (prev && prev.scope) || 'all', { restart: true });
    }
    var built = tx.build && tx.build.docHash === doc.hash ? tx.build : buildUnits(doc);
    tx.build = built;
    var failedSet = {};
    for (var fi = 0; fi < failedIds.length; fi++) failedSet[failedIds[fi]] = true;
    var retryUnits = [];
    for (var ui = 0; ui < built.units.length; ui++) {
      if (failedSet[built.units[ui].unitId]) retryUnits.push(built.units[ui]);
    }
    if (!retryUnits.length) {
      return startJob(activeFctx, (prev && prev.scope) || 'all', { restart: true });
    }
    stopJob({ cancel: true });
    var preservedUnits = {};
    if (prev && prev.units) {
      for (var k in prev.units) {
        if (Object.prototype.hasOwnProperty.call(prev.units, k) && !failedSet[k]) preservedUnits[k] = prev.units[k];
      }
    }
    tx.seq += 1;
    var job = {
      jobId: null,
      docHash: doc.hash || '',
      scopeLabel: PR.tf('fx.translateRetryingFailed', { n: retryUnits.length }),
      total: (prev && prev.total) || built.count || Object.keys(preservedUnits).length + retryUnits.length,
      done: Object.keys(preservedUnits).length,
      units: preservedUnits,
      retainedUnits: prev?.retainedUnits,
      errorMap: {},
      errors: [],
      state: 'running',
      cacheCount: (prev && prev.cacheCount) || 0,
      since: 0,
      startedAt: Date.now(),
      seq: tx.seq,
      fctx: activeFctx,
      scope: (prev && prev.scope) || 'all',
      sectionId: (prev && prev.sectionId) || null,
      auto: false,
      localOnly: false,
      isEmpty: false,
      partialRetry: true,
      retryIds: retryUnits.map(unit => unit.unitId),
      error: '',
    };
    tx.job = job;
    publish(activeFctx);
    fx.toastFor(activeFctx, PR.tf('fx.translateRetryingFailed', { n: retryUnits.length }), 'info');

    var request = { projectRoot: projectRoot, relPath: relPath, docHash: doc.hash || '', units: retryUnits, retryFailed: true, scopeLabel: job.scopeLabel, ...translationContext(activeFctx) };
    PR.api.call('translateStart', request).then(
      function (data) {
        job.jobId = (data && data.jobId) || null;
        if (job.seq !== tx.seq) {
          cancelRemoteJob(job);
          return;
        }
        job.state = 'running';
        publish(activeFctx);
        if (!job.jobId) {
          job.errorMap = { ...prev.errorMap };
          job.state = 'error';
          job.error = PR.tf('fx.translateUnavailable');
          publish(activeFctx);
          fx.toastFor(activeFctx, job.error, 'error');
          return;
        }
        schedulePoll(activeFctx, job);
      },
      function (error) {
        if (job.seq !== tx.seq) return;
        job.errorMap = { ...prev.errorMap };
        job.state = 'error';
        job.error = friendlyError(error);
        publish(activeFctx);
        fx.toastFor(activeFctx, job.error, 'error');
      },
    );
    return true;
  }

  function cancelJob(fctx) {
    var job = tx.job;
    if (!job || job.state !== 'running') return false;
    var jobId = job.jobId;
    job.state = 'cancelled';
    stopJob({ cancel: false });
    if (jobId) {
      PR.api.call('translateCancel', { jobId: jobId }).catch(function (error) {
        fx.toastFor(job.fctx || fctx, PR.tf('fx.translateCancelFailed', { message: fx.errorText(error) }), 'error');
      });
    }
    publish(job.fctx || fctx);
    fx.toastFor(job.fctx || fctx, PR.tf('fx.translateCancelled'), 'info');
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* document lifecycle                                                  */
  /* ------------------------------------------------------------------ */

  function handleDocumentLoaded(doc, bundle, fctx) {
    if (!doc || !doc.hash) return;
    var currentFctx = fctx || tx.job && tx.job.fctx || null;
    var project = fx.project(currentFctx);
    if (!PR.canTranslateDocument(doc)) {
      stopJob({ cancel: true });
      tx.lastDocHash = doc.hash;
      tx.build = buildUnits(doc);
      tx.job = null;
      return;
    }
    if (project && project.demo) {
      stopJob({ cancel: true });
      tx.lastDocHash = doc.hash;
      tx.build = buildUnits(doc);
      var example = {};
      for (var unit of tx.build.units) {
        var zh = project.demo.translations[unit.text];
        if (typeof zh === 'string') example[unit.unitId] = zh;
      }
      applyCachedToJob(currentFctx, doc, example);
      return;
    }
    if (tx.lastDocHash === doc.hash) {
      // Same document reloaded (reload button / diff→read): the App resets
      // state.translation to null, so re-publish our snapshot + cache from the store.
      if (currentFctx && !fx.state(currentFctx).translation && tx.job) publish(currentFctx);
      return;
    }
    // new document: abandon the previous job/timers
    stopJob({ cancel: true });
    tx.lastDocHash = doc.hash;
    tx.build = buildUnits(doc);
    var cached = fx.cacheGet(doc.hash);
    if (cached && Object.keys(cached).length) applyCachedToJob(currentFctx, doc, cached);
    else tx.job = null;
    if (currentFctx) {
      var prefs = fx.prefs(currentFctx);
      var auto = prefs[PREF_SHOW_ZH] && prefs[PREF_AUTO] !== false && !tx.autoSuppressed;
      if (auto) startJob(currentFctx, 'all', { auto: true });
    }
  }

  /* ------------------------------------------------------------------ */
  /* manual translation actions                                          */
  /* ------------------------------------------------------------------ */

  function TranslationActions(props) {
    var fctx = props.fctx;
    fx.useSignal('translation-job');
    var job = tx.job;
    var doc = fx.doc(fctx);
    if (!PR.canTranslateDocument(doc)) return null;
    var running = !!(job && job.state === 'running');
    var sectionId = fx.activeSectionId(fctx);
    var comparing = fx.mode(fctx) === 'diff';
    var startDisabled = !doc || running || comparing;

    var start = function (scope) {
      startJob(fctx, scope, {});
    };

    return h(
      React.Fragment,
      null,
      h(PR.Button,
        {
          className: 'pr-settings-translate-card',
          iconRight: 'translate',
          title: PR.tf('fx.translateFull'),
          hintDetail: comparing ? PR.tf('fx.translateReturnToReading') : undefined,
          disabled: startDisabled,
          onClick: function () {
            start('all');
          },
        },
        PR.tf('fx.translateFull'),
      ),
      h(PR.Button,
        {
          className: 'pr-settings-translate-card',
          iconRight: 'file',
          title: sectionId ? PR.tf('fx.translateSection') : PR.tf('fx.noActiveSection'),
          hintDetail: comparing ? PR.tf('fx.translateReturnToReading') : undefined,
          disabled: startDisabled || !sectionId,
          onClick: function () {
            start('section');
          },
        },
        PR.tf('fx.translateSection'),
      ),
      running
        ? fx.ui.button(
            {
              size: 'sm',
              variant: 'danger',
              className: 'pr-settings-translate-cancel',
              onClick: function () {
                cancelJob(fctx);
              },
            },
            PR.tf('fx.cancelTranslate'),
          )
        : null,
    );
  }

  /* ------------------------------------------------------------------ */
  /* compact progress strip (top of left sidebar, above TOC)             */
  /* ------------------------------------------------------------------ */

  function TranslationStrip(props) {
    var fctx = props.fctx;
    fx.useSignal('translation-job');
    var job = tx.job;
    if (!job || !PR.canTranslateDocument(fx.doc(fctx))) return null;
    var running = job.state === 'running';
    if (fx.mode(fctx) === 'diff' && !running) return null;
    var failures = Object.keys(job.errorMap || {}).length;
    var pctDone = job.done || 0;
    var total = job.total || 0;
    var stateText;
    if (running) stateText = PR.tf('fx.translating');
    else if (job.state === 'done') stateText = PR.tf(failures ? 'fx.translateIncomplete' : 'fx.translateDone');
    else if (job.state === 'cancelled') stateText = PR.tf('fx.translateCancelled');
    else if (job.state === 'error') stateText = PR.tf('fx.translateFailed');
    else if (job.state === 'cached') stateText = PR.tf('fx.translateDone');
    else stateText = PR.tf('fx.translateJobIdle');

    return h(
      'div',
      { className: 'prfx-side-tx' },
      h(
        'div',
        { className: 'prfx-side-tx-row' },
        h('span', { className: 'prfx-side-tx-label' }, stateText),
        total ? h('span', { className: 'prfx-side-tx-count' }, pctDone + ' / ' + total) : null,
        failures
          ? h(
              'button',
              {
                type: 'button',
                className: 'prfx-badge prfx-badge-err prfx-badge-retry',
                'data-pr-hint': PR.tf('fx.translateRetryFailed', { n: failures }),
                'data-pr-hint-detail': Object.entries(job.errorMap).slice(0, 3).map(([id, reason]) => {
                  const source = tx.build?.meta?.[id]?.sentence?.text || '';
                  return [source.slice(0, 85) + (source.length > 85 ? '…' : ''), reason].filter(Boolean).join('\n');
                }).join('\n\n'),
                disabled: running,
                onClick: function () {
                  retryFailed(fctx);
                },
              },
              PR.tf('fx.translateErrors', { n: failures }) + ' ↻',
            )
          : null,
        running
          ? fx.ui.button(
              {
                size: 'sm',
                variant: 'ghost',
                onClick: function () {
                  cancelJob(fctx);
                },
              },
              PR.tf('fx.cancelTranslate'),
            )
          : null,
      ),
      running || job.state === 'done'
        ? h('div', { className: 'prfx-side-tx-bar' }, fx.ui.progressBar({ done: pctDone, total: total, title: PR.tf('fx.translateProgress') }))
        : null,
      job.state === 'error' && job.error
        ? h(
            'button',
            {
              type: 'button',
              className: 'prfx-err prfx-err-retry',
              style: { fontSize: '.8em' },
              'data-pr-hint': PR.tf('fx.translateClickRetry'),
              onClick: function () {
                retryFailed(fctx);
              },
            },
            job.error + ' · ' + PR.tf('fx.translateClickRetry') + ' ↻',
          )
        : null,
    );
  }

  /* ------------------------------------------------------------------ */
  /* controller overlay: react to document changes when hooks are missed */
  /* ------------------------------------------------------------------ */

  function TranslationController(props) {
    var fctx = props.fctx;
    var ctxRef = fx.useLatest(fctx);
    var doc = fx.doc(fctx);
    var docHash = (doc && doc.hash) || '';

    React.useEffect(
      function () {
        if (!doc || !docHash) return;
        if (tx.lastDocHash === docHash) return;
        handleDocumentLoaded(doc, null, ctxRef.current);
      },
      [docHash],
    );

    React.useEffect(function () {
      return function () {
        stopTimer();
      };
    }, []);

    return null;
  }

  /* ------------------------------------------------------------------ */
  /* public API + registration                                           */
  /* ------------------------------------------------------------------ */

  PR.translation = {
    Actions: TranslationActions,
    start: function (fctx, scope) {
      return startJob(fctx || fx._latest, scope || 'all', {});
    },
    retryFailed: function (fctx) {
      return retryFailed(fctx || fx._latest);
    },
    cancel: function (fctx) {
      return cancelJob(fctx || fx._latest);
    },
    snapshot: function () {
      return tx.job;
    },
    buildUnits: buildUnits,
    context: translationContext,
    clearProfileCache(fctx) {
      fx.translationCache = {};
      if (fx.project(fctx)?.demo) return;
      stopJob({ cancel: true });
      tx.job = null;
      tx.lastDocHash = '';
      fx.act(fctx, 'setTranslation', null);
      fx.emit('translation-job', null);
    },
    friendlyError: friendlyError,
  };

  var buildZhRunsHookRef = buildZhRunsHook;
  PR.hooks.buildZhRuns = buildZhRunsHookRef;

  /** client-reader calls this hook after a document is parsed and stored. */
  PR.hooks.onDocumentLoaded = function (doc, bundle, fctx) {
    handleDocumentLoaded(doc, bundle, fctx || fx._latest);
  };

  fx.registerFeature('translation', {
    id: 'translation',
    order: 20,
    sidebarTop: function (fctx) {
      if (fctx) fx._latest = fctx;
      return fx.guard('translation.strip', h(TranslationStrip, { fctx: fctx, key: 'prfx-trans-strip' }));
    },
    overlays: function (fctx) {
      if (fctx) fx._latest = fctx;
      return fx.guard('translation.overlays', h(TranslationController, { fctx: fctx, key: 'prfx-trans-controller' }));
    },
    hooks: {
      buildZhRuns: buildZhRunsHookRef,
    },
  });
})();
