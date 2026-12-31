/**
 * PaperThink feature — annotations (标注) + AI review collaboration & approval UX.
 *
 * Registers PR.features.annotations (order 10):
 *   toolbar(fctx)       annotation total and shortcuts by pending action
 *   sidebarPanel(fctx)  collapsible annotation list with AI status badges, reply preview,
 *                       one-click ✓ approve / ↩ revert / edit / delete / export
 *   overlays(fctx)      right-click sentence context menu, hover floating “点击审批” pill
 *                       above blue-framed sentences, clean 3-box annotation workspace
 *                       (Box 1: modified EN+ZH with Diff/Original toggles; Box 2: user note;
 *                       Box 3: AI reply + ✓ Approve / ↩ Revert), floating stash tab,
 *                       export modal, and live file-sync controller (no restart needed)
 *   hooks.openAnnotationEditor(blockId, fctx)  paragraph gutter button
 *   hooks.renderBlockAfter(block, fctx)        in-document badges for stashed drafts &
 *                                              paragraph-level AI replies only (single-
 *                                              sentence replies use clean blue frames!)
 */
(function () {
  'use strict';

  var fx = PR.fx;
  PR.hooks = PR.hooks || {};
  PR.features = PR.features || {};

  /* ------------------------------------------------------------------ */
  /* module ui state (shared by toolbar / sidebar / overlays / docview)  */
  /* ------------------------------------------------------------------ */

  var ui = {
    panelOpen: false,
    editor: null,
    stashed: null, /* at most 1 stashed annotation draft */
    exportOpen: false,
    finalizeOpen: false,
    selfWriteAt: 0, /* suppresses self-triggered live-reload toasts */
  };
  var editorSeq = 0;
  var proposedZhCache = {}; /* proposal and translation context -> zh string */

  function emitUi() {
    fx.emit('annotations-ui', null);
  }

  function markSelfWrite() {
    ui.selfWriteAt = Date.now();
  }

  function docKeyOf(fctx) {
    var root = fx.projectRoot(fctx);
    var rel = fx.relPath(fctx);
    return root && rel ? root + '|' + rel : '';
  }

  function findAnnotationById(fctx, annotationId) {
    if (!annotationId) return null;
    var list = fx.annotationsOf(fctx);
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === annotationId) return list[i];
    }
    return null;
  }

  function findSentenceAnnotation(fctx, blockId, sentenceId) {
    if (!sentenceId) return null;
    return fx.annotationsOf(fctx).filter(function (item) {
      const anchors = PR.annotationSentenceIds(item);
      return anchors.length === 1 && anchors[0] === sentenceId &&
        (!blockId || (item.anchorBlockIds || [item.blockId]).includes(blockId));
    }).sort(function (left, right) {
      const byStatus = Number(left.status === 'applied') - Number(right.status === 'applied');
      return byStatus || String(right.updatedAt || '').localeCompare(String(left.updatedAt || ''));
    })[0] || null;
  }

  function findBlockAnnotations(fctx, blockId) {
    if (!blockId) return [];
    var list = fx.annotationsOf(fctx);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      const item = list[i];
      if (item && item.anchorState !== 'unresolved' && item.status !== 'rejected' &&
        (item.anchorBlockIds || [item.blockId]).includes(blockId)) out.push(item);
    }
    return out;
  }

  function annotationKey(annotation) {
    if (!annotation) return 'ann';
    return 'ann-' + (annotation.id || annotation.blockId + ':' + (annotation.sentenceId || '') + ':' + (annotation.createdAt || ''));
  }

  function quoteExcerpt(quote, limit) {
    var text = String(quote || '').replace(/\s+/g, ' ').trim();
    var max = limit || 140;
    return text.length > max ? text.slice(0, max) + '…' : text;
  }

  function sectionPathText(path) {
    if (!Array.isArray(path) || path.length === 0) return PR.tf('fx.annotationGroupUntitled');
    return path.join(' / ');
  }

  function formatLocationLabel(draft) {
    if (!draft) return '';
    var sec = sectionPathText(draft.sectionPath);
    var suffix = draft.sentenceId ? ' · ' + PR.tf('fx.annotationSentenceBadge') : '';
    return (draft.line ? sec + ' · L' + draft.line : sec) + suffix;
  }

  function isDraftDirty(draft, form) {
    if (!draft || !form) return false;
    return (
      String(form.note || '') !== String(draft.initNote || '') ||
      String(form.quote || '') !== String(draft.initQuote || '')
    );
  }

  function isSameTarget(a, b) {
    if (!a || !b) return false;
    if (a.annotationId && b.annotationId) return a.annotationId === b.annotationId;
    return (
      a.blockId === b.blockId &&
      String(a.sentenceId || '') === String(b.sentenceId || '') &&
      !a.annotationId &&
      !b.annotationId
    );
  }

  function hasApplicablePatch(annotation) {
    return !!(
      annotation &&
      annotation.aiResponse &&
      annotation.aiResponse.originalLatex &&
      annotation.aiResponse.proposedLatex &&
      annotation.aiResponse.originalLatex !== annotation.aiResponse.proposedLatex
    );
  }

  function isFollowUpAnnotation(annotation) {
    return !!(
      annotation &&
      annotation.status === 'open' &&
      (annotation.needsRevision || (Array.isArray(annotation.aiHistory) && annotation.aiHistory.length > 0))
    );
  }

  function canRestorePreviousProposal(annotation) {
    if (!isFollowUpAnnotation(annotation)) return false;
    const archived = annotation.aiHistory?.at(-1);
    return archived?.decision === 'modified' && hasApplicablePatch({ aiResponse: archived });
  }

  function canSaveEmptyNote(annotation) {
    return annotation?.status === 'replied' || annotation?.status === 'applied' || canRestorePreviousProposal(annotation);
  }

  function statusBadgeSpec(annotation) {
    var status = (annotation && annotation.status) || 'open';
    var ai = annotation && annotation.aiResponse;
    if (status === 'applied') return { cls: 'prfx-ai-status-applied', label: PR.tf(annotation.coveredBy ? 'fx.aiCoveredByMerge' : 'fx.aiStatusApplied') };
    if (status === 'rejected') return { cls: 'prfx-ai-status-rejected', label: PR.tf('fx.aiStatusRejected') };
    if (status === 'replied' || ai) {
      if (annotation.patchIssue) return { cls: 'prfx-ai-status-followup', label: PR.tf('fx.aiSourceConflict') };
      if (ai && ai.decision === 'modified') return { cls: 'prfx-ai-status-replied', label: PR.tf('fx.aiStatusRepliedMod') };
      return { cls: 'prfx-ai-status-declined', label: PR.tf('fx.aiStatusRepliedDec') };
    }
    if (isFollowUpAnnotation(annotation)) {
      var round = annotation.revisionRound || (annotation.aiHistory ? annotation.aiHistory.length + 1 : 2);
      return { cls: 'prfx-ai-status-followup', label: PR.tf('fx.aiStatusFollowUp', { n: round }) };
    }
    return { cls: 'prfx-ai-status-open', label: PR.tf('fx.aiStatusOpen') };
  }

  function buildCopyableAiPrompt(fctx) {
    var root = fx.projectRoot(fctx) || '<论文工程目录>';
    var sep = root.indexOf('\\') >= 0 ? '\\' : '/';
    var guide = root.replace(/[\\/]+$/, '') + sep + '.paperthink' + sep + 'AI_REVIEW_GUIDE.md';
    return '按 PA 审稿。读「'+guide+'」，仅回复同目录 annotations.json 的 open 批注，不改 .tex。'+
      '有对应工具就用 pa_prepare 取规则，pa_search 查搭配，pa_read 核对原句，写回新改稿后用 pa_check 提示检查。';
  }

  /* ------------------------------------------------------------------ */
  /* lightweight client-side word-level LCS diff for LaTeX proposals     */
  /* ------------------------------------------------------------------ */

  function tokenizeDiff(text) {
    var str = String(text == null ? '' : text);
    if (!str) return [];
    return str.match(/(\\[A-Za-z]+|[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_\\])/g) || [str];
  }

  function computeWordDiff(oldText, newText) {
    var a = tokenizeDiff(oldText);
    var b = tokenizeDiff(newText);
    if (a.length * b.length > 60000) {
      return [
        { op: 'del', text: String(oldText || '') },
        { op: 'ins', text: String(newText || '') },
      ];
    }
    var m = a.length;
    var n = b.length;
    var dp = new Array(m + 1);
    for (var i = 0; i <= m; i++) dp[i] = new Uint16Array(n + 1);
    for (var r = m - 1; r >= 0; r--) {
      for (var c = n - 1; c >= 0; c--) {
        if (a[r] === b[c]) dp[r][c] = dp[r + 1][c + 1] + 1;
        else dp[r][c] = dp[r + 1][c] >= dp[r][c + 1] ? dp[r + 1][c] : dp[r][c + 1];
      }
    }
    var raw = [];
    var x = 0;
    var y = 0;
    while (x < m && y < n) {
      if (a[x] === b[y]) {
        raw.push({ op: 'eq', text: a[x] });
        x += 1;
        y += 1;
      } else if (dp[x + 1][y] >= dp[x][y + 1]) {
        raw.push({ op: 'del', text: a[x] });
        x += 1;
      } else {
        raw.push({ op: 'ins', text: b[y] });
        y += 1;
      }
    }
    while (x < m) raw.push({ op: 'del', text: a[x++] });
    while (y < n) raw.push({ op: 'ins', text: b[y++] });

    var merged = [];
    for (var k = 0; k < raw.length; k++) {
      if (merged.length && merged[merged.length - 1].op === raw[k].op) {
        merged[merged.length - 1].text += raw[k].text;
      } else {
        merged.push({ op: raw[k].op, text: raw[k].text });
      }
    }
    return merged;
  }

  /* ------------------------------------------------------------------ */
  /* RPC helpers                                                         */
  /* ------------------------------------------------------------------ */

  async function readAnnotations(projectRoot, relPath) {
    const result = await PR.api.call('listAnnotations', { projectRoot, relPath });
    return result?.annotations || [];
  }

  function refreshAnnotations(fctx, silent) {
    const projectRoot = fx.projectRoot(fctx);
    const relPath = fx.relPath(fctx);
    if (!projectRoot || !relPath) return Promise.resolve([]);
    const docKey = docKeyOf(fctx);
    return readAnnotations(projectRoot, relPath)
      .then(function (list) {
        const current = PR.getFctx();
        if (docKeyOf(current) !== docKey) return fx.annotationsOf(fctx);
        fx.setAnnotations(current, list);
        if (silent && PR.stats && typeof PR.stats.refresh === 'function') PR.stats.refresh();
        return list;
      })
      .catch(function (error) {
        if (!silent) {
          fx.toastFor(fctx, PR.tf('fx.annotationLoadFailed', { message: fx.errorText(error) }), 'error');
        }
        return fx.annotationsOf(fctx);
      });
  }

  function resolveDraftTarget(fctx, draft) {
    if (draft.anchorMissing || (draft.docKey && draft.docKey !== docKeyOf(fctx))) return null;
    const doc = fx.doc(fctx);
    if (!doc || !draft.docHash || draft.docHash === doc.hash) return draft;
    const saved = draft.annotationId && findAnnotationById(fctx, draft.annotationId);
    const target = saved || PR.reanchorAnnotations(doc, [{ ...draft, quote: draft.initQuote || draft.quote }])[0];
    return target && target.anchorState !== 'unresolved' ? target : null;
  }

  function persistAnnotationDraft(fctx, draft, values) {
    var quote = String(values.quote || '').trim();
    var note = String(values.note || '').trim();
    var projectRoot = fx.projectRoot(fctx);
    var relPath = fx.relPath(fctx);
    if (!projectRoot || !relPath) {
      return Promise.reject(new Error(PR.tf('fx.annotationNoProject')));
    }
    const currentFctx = PR.getFctx();
    const doc = fx.doc(currentFctx) || fx.doc(fctx);
    const target = resolveDraftTarget(currentFctx, draft);
    if (!target) return Promise.reject(new Error(PR.tf('fx.annotationUnlocatedHelp')));
    const existing = findAnnotationById(currentFctx, draft.annotationId);
    var annotation = {
      blockId: target.blockId,
      file: target.file || relPath,
      sectionPath: Array.isArray(target.sectionPath) ? target.sectionPath : [],
      line: Number(target.line) || 0,
      quote: quote,
      note: note,
      suggestion: values.retryProposal ? values.suggestion || '' :
        existing?.status === 'applied' ? existing.revisionFeedback?.suggestion ?? existing.suggestion ?? '' : '',
    };
    if (target.sentenceId) {
      annotation.sentenceId = target.sentenceId;
      annotation.sourceAnchor = PR.annotationSourceAnchor(doc, target.sentenceId);
    }
    if (target.kind === 'equation') annotation.kind = target.kind;
    if (draft.annotationId) annotation.id = draft.annotationId;
    markSelfWrite();
    return PR.api
      .call('saveAnnotation', { projectRoot, relPath, annotation, retryProposal: values.retryProposal, think: values.think || draft.think })
      .then(function (result) {
        markSelfWrite();
        return refreshAnnotations(fctx, true).then(function () { return result; });
      });
  }

  function approveAndApplyPatch(fctx, annotationId, customProposedLatex, proposalVersion) {
    var projectRoot = fx.projectRoot(fctx);
    var relPath = fx.relPath(fctx);
    if (!projectRoot || !relPath || !annotationId) {
      return Promise.reject(new Error(PR.tf('fx.annotationNoProject')));
    }
    markSelfWrite();
    var params = { projectRoot: projectRoot, relPath: relPath, id: annotationId, proposalVersion: proposalVersion };
    if (typeof customProposedLatex === 'string' && customProposedLatex.length > 0) {
      params.proposedLatex = customProposedLatex;
    }
    return PR.api
      .call('applyAnnotationPatch', params)
      .then(function (result) {
        markSelfWrite();
        const current = PR.getFctx();
        if (docKeyOf(current) !== docKeyOf(fctx)) return result;
        const position = PR.captureReviewPosition(findAnnotationById(current, annotationId));
        return refreshAnnotations(fctx, true).then(function () {
          if (docKeyOf(PR.getFctx()) !== docKeyOf(fctx)) return result;
          var actions = fx.actions(fctx);
          if (actions && typeof actions.reload === 'function') {
            return Promise.resolve(actions.reload({ reviewPosition: position })).then(function () {
              markSelfWrite();
              return result;
            });
          }
          return result;
        });
      });
  }

  function revertAppliedPatch(fctx, annotationId, revisionNote, think) {
    var projectRoot = fx.projectRoot(fctx);
    var relPath = fx.relPath(fctx);
    if (!projectRoot || !relPath || !annotationId) {
      return Promise.reject(new Error(PR.tf('fx.annotationNoProject')));
    }
    markSelfWrite();
    return PR.api
      .call('revertAnnotationPatch', { projectRoot, relPath, id: annotationId, revisionNote, think })
      .then(function (result) {
        markSelfWrite();
        return refreshAnnotations(fctx, true).then(function () {
          var actions = fx.actions(fctx);
          if (actions && typeof actions.reload === 'function') {
            return Promise.resolve(actions.reload()).then(function () {
              markSelfWrite();
              return result;
            });
          }
          return result;
        });
      });
  }

  function acknowledgeDecline(fctx, annotationId, unlocated, keepCurrentVersion) {
    var projectRoot = fx.projectRoot(fctx);
    var relPath = fx.relPath(fctx);
    if (!projectRoot || !relPath || !annotationId) {
      return Promise.reject(new Error(PR.tf('fx.annotationNoProject')));
    }
    markSelfWrite();
    return PR.api
      .call('rejectAnnotationProposal', { projectRoot: projectRoot, relPath: relPath, id: annotationId, reopen: false,
        unlocated: unlocated, keepCurrentVersion: keepCurrentVersion })
      .then(function (result) {
        markSelfWrite();
        return refreshAnnotations(fctx, true).then(function () {
          return result;
        });
      });
  }

  /* ------------------------------------------------------------------ */
  /* block & sentence bilingual extraction helpers                       */
  /* ------------------------------------------------------------------ */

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
          if (node.display) out.push('$$' + (node.tex || '') + '$$');
          else if (node.tex) out.push('$' + node.tex + '$');
          break;
        case 'ref':
          out.push(node.label ? '\\' + (node.kind === 'eqref' ? 'eqref' : 'ref') + '{' + node.label + '}' : node.text || '');
          break;
        case 'cite':
          out.push(node.text || '');
          break;
        case 'img':
          out.push(node.alt || '');
          break;
        case 'br':
          out.push(' ');
          break;
        default:
          if (Array.isArray(node.children)) out.push(runsReadableText(node.children));
          break;
      }
    }
    return out.join('').replace(/\s+/g, ' ').trim();
  }

  function getBlockSentenceGroups(block) {
    if (!block) return [];
    if (block.t === 'p' || block.t === 'heading') {
      return [{ kind: 'p', runs: block.runs || [], sentences: block.sentences || [], itemIndex: null }];
    }
    if (block.t === 'figure' || block.t === 'table') {
      return [{ kind: 'cap', runs: block.captionRuns || [], sentences: block.captionSentences || [], itemIndex: null }];
    }
    if (block.t === 'list' && Array.isArray(block.items)) {
      return block.items.map(function (item, idx) {
        return { kind: 'list', runs: (item && item.runs) || [], sentences: (item && item.sentences) || [], itemIndex: idx };
      });
    }
    if (block.t === 'theorem' && Array.isArray(block.blocks)) {
      var out = [];
      for (var i = 0; i < block.blocks.length; i++) {
        var child = block.blocks[i];
        if (child && (child.runs || child.sentences)) {
          out.push({ kind: 'p', runs: child.runs || [], sentences: child.sentences || [], itemIndex: null, ownerBlock: child });
        }
      }
      return out;
    }
    if (block.t === 'algorithm' && Array.isArray(block.steps)) {
      return block.steps.map(function (step, idx) {
        return { kind: 'alg', runs: (step && step.runs) || [], sentences: (step && step.sentences) || [], itemIndex: idx };
      });
    }
    return [];
  }

  function annotationBlockQuote(block) {
    if (!block) return '';
    if (block.t === 'eq') return block.sourceLatex || '';
    if (block.t === 'theorem') return (block.blocks || []).map(annotationBlockQuote).filter(Boolean).join(' ');
    const text = getBlockSentenceGroups(block).map(group => runsReadableText(group.runs)).filter(Boolean).join(' ');
    return text || fx.model.blockPlainText(block).replace(/\s+/g, ' ').trim();
  }

  function unitSid(blockId, group, sentence) {
    if (group.kind === 'list') return blockId + ':' + group.itemIndex + ':' + sentence.i;
    if (group.kind === 'alg') return blockId + ':' + group.itemIndex + ':' + sentence.i;
    if (group.kind === 'cap') return blockId + ':cap:' + sentence.i;
    return blockId + ':' + sentence.i;
  }

  function lookupZhUnit(zhMap, blockId, group, sentence) {
    if (!zhMap) return null;
    var sid = unitSid(blockId, group, sentence);
    if (zhMap[sid] !== undefined && zhMap[sid] !== null) return zhMap[sid];
    var fallbackKey = blockId + ':' + sentence.i;
    if (zhMap[fallbackKey] !== undefined && zhMap[fallbackKey] !== null) return zhMap[fallbackKey];
    return null;
  }

  function zhTextOf(unit) {
    if (unit === null || unit === undefined) return '';
    if (typeof unit === 'string') return unit;
    return unit.zh == null ? '' : String(unit.zh);
  }

  function resolveSentenceBySid(doc, blockId, sid) {
    if (!doc || !sid) return null;
    var resolvedBlockId = blockId || '';
    if (!resolvedBlockId) {
      var parts = String(sid).split(':');
      for (var cut = parts.length - 1; cut >= 1; cut--) {
        var cand = parts.slice(0, cut).join(':');
        if (fx.model.findBlock(doc, cand)) {
          resolvedBlockId = cand;
          break;
        }
      }
    }
    if (!resolvedBlockId) return null;
    var entry = fx.model.findEntry(doc, resolvedBlockId);
    if (!entry || !entry.block) return null;
    var groups = getBlockSentenceGroups(entry.block);
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];
      var owner = group.ownerBlock || entry.block;
      var ownerId = owner.id || resolvedBlockId;
      var sentences = group.sentences || [];
      for (var s = 0; s < sentences.length; s++) {
        var sent = sentences[s];
        var candidateSid = unitSid(ownerId, group, sent);
        if (candidateSid === sid) {
          var from = Math.max(0, Number(sent.r0) || 0);
          var to = sent.r1 == null ? from : Number(sent.r1);
          var slice = (group.runs || []).slice(from, to + 1);
          return {
            blockId: ownerId,
            ownerId: ownerId,
            sid: sid,
            entry: entry,
            block: entry.block,
            ownerBlock: owner,
            group: group,
            sentence: sent,
            slice: slice,
            readableText: runsReadableText(slice) || String(sent.text || '').trim(),
            sectionPath: entry.sectionPath || [],
            sectionId: (entry.section && entry.section.id) || entry.block.sectionId || '',
            line: owner.line || entry.block.line || 0,
            file: owner.file || entry.block.file || '',
          };
        }
      }
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* editor open / close / stash API                                     */
  /* ------------------------------------------------------------------ */

  function openEditor(blockId, quote, options) {
    var opts = options || {};
    var fctx = opts.fctx || fx._latest || null;
    var currentDocKey = docKeyOf(fctx);
    var existing = opts.annotationId ? findAnnotationById(fctx, opts.annotationId) : null;
    var sentenceId = String(existing?.sentenceId || opts.sentenceId || '').trim();
    if (!existing && sentenceId) {
      existing = findSentenceAnnotation(fctx, blockId, sentenceId);
    }
    if (!existing && !sentenceId && blockId && !opts.forceNew) {
      var blockAnns = findBlockAnnotations(fctx, blockId);
      for (var i = 0; i < blockAnns.length; i++) {
        if (!blockAnns[i].sentenceId) {
          existing = blockAnns[i];
          break;
        }
      }
    }

    var doc = fctx ? fx.doc(fctx) : null;
    const stashTarget = ui.stashed && resolveDraftTarget(fctx, ui.stashed);
    if (
      stashTarget &&
      stashTarget.blockId === blockId &&
      String(stashTarget.sentenceId || '') === sentenceId &&
      (!opts.annotationId || opts.annotationId === ui.stashed.annotationId)
    ) {
      reopenStashed(fctx);
      return;
    }

    var anchorMissing = !!(existing && existing.anchorState === 'unresolved');
    var resolvedSentence = !anchorMissing && doc && sentenceId ? resolveSentenceBySid(doc, blockId, sentenceId) : null;
    var resolvedBlockId = resolvedSentence?.ownerId || blockId || (existing && existing.blockId) || '';
    var entry = (resolvedSentence && resolvedSentence.entry) || (!anchorMissing && doc && resolvedBlockId ? fx.model.findEntry(doc, resolvedBlockId) : null);

    var seedQuote = quote || '';
    if (!seedQuote && resolvedSentence) seedQuote = resolvedSentence.readableText;
    if (!seedQuote && entry && entry.block) {
      seedQuote = annotationBlockQuote(entry.block);
    }
    var initQuote = existing ? existing.quote || '' : seedQuote;
    var initNote = existing?.revisionFeedback?.note ?? existing?.note ?? '';
    var sourceFile =
      (existing && existing.file) ||
      (resolvedSentence && resolvedSentence.file) ||
      (entry && entry.block && entry.block.file) ||
      fx.relPath(fctx) ||
      '';

    editorSeq += 1;
    ui.editor = {
      seq: editorSeq,
      docKey: currentDocKey,
      docHash: doc && doc.hash,
      blockId: resolvedBlockId,
      sentenceId: sentenceId,
      kind: existing?.kind || (entry?.block?.t === 'eq' ? 'equation' : undefined),
      file: sourceFile,
      quote: initQuote,
      note: initNote,
      initQuote: initQuote,
      initNote: initNote,
      annotationId: existing ? existing.id : opts.annotationId || null,
      sectionPath: existing && Array.isArray(existing.sectionPath) ? existing.sectionPath : entry ? entry.sectionPath : [],
      line: existing && existing.line ? existing.line : entry && entry.block ? entry.block.line : 0,
      fromStash: false,
      anchorMissing: anchorMissing,
      sourceAnchor: existing?.anchorSentenceIds?.length > 1 ? existing.sourceAnchor : PR.annotationSourceAnchor(doc, anchorMissing ? '' : sentenceId),
      fctx: fctx,
    };
    emitUi();
  }

  function openSentenceEditor(blockId, sentenceId, options) {
    var opts = Object.assign({}, options || {}, { sentenceId: sentenceId });
    openEditor(blockId, opts.quote || '', opts);
  }

  function reopenStashed(fctx) {
    if (!ui.stashed) return;
    var s = ui.stashed;
    const context = fctx || fx._latest;
    const target = resolveDraftTarget(context, s);
    if (!target) {
      fx.toastFor(context, PR.tf('fx.annotationUnlocatedHelp'), 'error');
      return;
    }
    const doc = fx.doc(context);
    editorSeq += 1;
    ui.editor = {
      seq: editorSeq,
      docKey: s.docKey || docKeyOf(fctx || fx._latest),
      docHash: doc && doc.hash,
      blockId: target.blockId,
      sentenceId: target.sentenceId || '',
      kind: target.kind,
      file: target.file || fx.relPath(context) || '',
      quote: s.quote,
      note: s.note,
      think: s.think,
      initQuote: s.initQuote,
      initNote: s.initNote,
      annotationId: s.annotationId,
      sectionPath: Array.isArray(target.sectionPath) ? target.sectionPath.slice() : [],
      line: target.line || 0,
      sourceAnchor: PR.annotationSourceAnchor(doc, target.sentenceId),
      fromStash: true,
      fctx: fctx || fx._latest || null,
    };
    ui.stashed = null;
    emitUi();
  }

  function closeEditor() {
    ui.editor = null;
    emitUi();
  }

  function openPanel() {
    const fctx = PR.getFctx();
    fx.emit('annotation-list-show');
    if (fx.state(fctx).prefs?.tocCollapsed) fx.actions(fctx).setPref('tocCollapsed', false);
    ui.panelOpen = true;
    emitUi();
  }

  function togglePanel() {
    ui.panelOpen = !ui.panelOpen;
    emitUi();
  }

  function openExport() {
    ui.exportOpen = true;
    emitUi();
  }

  function closeExport() {
    ui.exportOpen = false;
    emitUi();
  }

  function openFinalize() {
    ui.finalizeOpen = true;
    emitUi();
  }

  function closeFinalize() {
    ui.finalizeOpen = false;
    emitUi();
  }

  function prOpenEditorHook(blockId, fctx) {
    openEditor(blockId, '', { fctx: fctx || fx._latest || null });
  }

  PR.annotations = {
    openEditor: openEditor,
    isEditorOpen: function () { return !!ui.editor; },
    openSentenceEditor: openSentenceEditor,
    closeEditor: closeEditor,
    reopenStashed: reopenStashed,
    getStashed: function () {
      return ui.stashed;
    },
    openPanel: openPanel,
    togglePanel: togglePanel,
    openExport: openExport,
    openFinalize: openFinalize,
    approvePatch: approveAndApplyPatch,
    revertPatch: revertAppliedPatch,
    jumpToReview: function (fctx, id, sourceQuote) {
      const annotation = findAnnotationById(fctx, id);
      if (annotation) jumpToReview(fctx, annotation, sourceQuote);
    },
    openReview: function (fctx, id) {
      const annotation = findAnnotationById(fctx, id);
      if (annotation?.status === 'replied') openEditor(annotation.blockId, annotation.quote, {
        fctx, annotationId: id, sentenceId: annotation.sentenceId || '',
      });
    },
    refresh: function (fctx) {
      return refreshAnnotations(fctx || fx._latest, false);
    },
    isPanelOpen: function () {
      return ui.panelOpen;
    },
  };

  PR.hooks.openAnnotationEditor = prOpenEditorHook;

  /* ------------------------------------------------------------------ */
  /* toolbar                                                             */
  /* ------------------------------------------------------------------ */

  function reviewKind(item) {
    if (item.status === 'open') return 'waiting';
    if (item.status !== 'replied') return null;
    return item.aiResponse?.decision === 'modified' ? 'draft' : 'reply';
  }

  function summarizeAnnotationCounts(list, confirmed = []) {
    const protectedGroups = new Set();
    const followups = [];
    const counts = { draft: 0, reply: 0, waiting: 0 };
    let followup = 0, applied = 0;
    for (const item of list) {
      const kind = reviewKind(item);
      if (kind) counts[kind]++;
      if (isFollowUpAnnotation(item)) followup++;
      const feedback = item.revisionFeedback;
      if (item.status !== 'applied') continue;
      applied++;
      const stashed = ui.stashed?.annotationId === item.id && isDraftDirty(ui.stashed, ui.stashed);
      if (stashed || feedback?.note?.trim() || feedback?.suggestion?.trim()) {
        const checked = !stashed && !!item.feedbackVersion && confirmed.includes(item.feedbackVersion);
        followups.push({ item, stashed, checked });
        if (!checked) protectedGroups.add(item.coveredBy || item.id);
      }
    }
    const ids = list.filter(item => item.status === 'applied' && !protectedGroups.has(item.coveredBy || item.id))
      .map(item => item.id);
    return {
      total: list.length, counts, replied: counts.draft + counts.reply,
      open: counts.waiting - followup, followup, ids, followups,
      retained: list.length - ids.length,
      protectedCount: applied - ids.length,
      readyToFinalize: ids.length > 0,
    };
  }

  function showReviewTarget(annotation, sourceQuote) {
    const reader = PR.appContext?.readerEl();
    const block = fx.dom.findBlockEl(annotation.blockId);
    if (!reader || !block || !reader.contains(block)) return false;
    const sid = PR.annotationSentenceIds(annotation)[0];
    const sentences = Array.from(block.querySelectorAll('.pr-sent[data-sid]'));
    const matching = sourceQuote ? sentences.filter((node) => node.textContent.replace(/\s+/g, ' ').includes(sourceQuote)) : [];
    const sentence = sid && sentences.find(node => node.getAttribute('data-sid') === sid);
    const target = (matching.length === 1 && matching[0]) || sentence || block.querySelector('.pr-block-body > .pr-p') || block;
    PR.revealProof(target);
    target.scrollIntoView({ behavior: PR.motion.scroll(), block: 'center', inline: 'nearest' });
    fx.dom.flash(target, 'prfx-review-pulse');
    return true;
  }

  function jumpToReview(fctx, annotation, sourceQuote) {
    const showEditor = () => openEditor(annotation.blockId, annotation.quote, {
      fctx: PR.getFctx(), annotationId: annotation.id, sentenceId: annotation.sentenceId || '',
    });
    if (annotation.anchorState === 'unresolved') return showEditor();
    if (showReviewTarget(annotation, sourceQuote)) return;
    const state = fx.state(fctx);
    const actions = fx.actions(fctx);
    if (state.focusSectionId) actions.showFullDocument();
    if (state.mode === 'diff' && state.prefs.onlyChanges) actions.setPref('onlyChanges', false);
    window.requestAnimationFrame(() => {
      if (docKeyOf(PR.getFctx()) !== docKeyOf(fctx)) return;
      if (!showReviewTarget(annotation, sourceQuote)) showEditor();
    });
  }

  function jumpToLatestReview(fctx, kind) {
    const receivedAt = item => (kind !== 'waiting' && Date.parse(item.aiResponse?.repliedAt)) ||
      Date.parse(item.updatedAt) || Date.parse(item.createdAt) || 0;
    const latest = fx.annotationsOf(fctx).filter(item => kind ? reviewKind(item) === kind : item.status === 'replied').sort((a, b) =>
      receivedAt(b) - receivedAt(a) ||
      String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || b.id.localeCompare(a.id))[0];
    if (latest) jumpToReview(fctx, latest);
    else fx.toastFor(fctx, PR.tf('fx.aiNoPendingReview'), 'info');
  }

  function AnnotationsToolbar(props) {
    var fctx = props.fctx;
    fx.useSignal('annotations');
    fx.useSignal('annotations-ui');
    const { total, replied, counts } = summarizeAnnotationCounts(fx.annotationsOf(fctx));
    const label = PR.tf('fx.annotationBadge', { n: total });
    const summary = PR.tf('fx.aiReplySummary', { n: replied, ...counts });
    const badges = [
      ['draft', 'fx.aiPendingBadge'],
      ['reply', 'fx.aiReplyOnlyBadge'],
      ['waiting', 'fx.aiWaitingBadge'],
    ];
    return h('span', { className: 'prfx-toolbar-review', role: 'group', 'aria-label': label + ' · ' + summary },
      h(PR.Button, {
        size: 'sm', variant: 'ghost', className: 'pr-review-total',
        title: replied ? PR.tf('fx.aiJumpLatestReview') : PR.tf('fx.annotationPanelTitle'),
        hintDetail: summary, 'aria-label': label + ' · ' + summary,
        onClick: () => replied ? jumpToLatestReview(PR.getFctx()) : openPanel(),
      }, label),
      badges.map(([kind, key]) => {
        if (!counts[kind]) return null;
        const text = PR.tf(key, { n: counts[kind] });
        return h(PR.Button, {
          key: kind, size: 'sm', className: 'pr-review-count', 'data-review-kind': kind,
          title: PR.tf('fx.aiJumpCategory', { category: text }), 'aria-label': text, hintDetail: summary,
          onClick: () => jumpToLatestReview(PR.getFctx(), kind),
        }, text);
      }));
  }

  function ReviewCommands({ fctx }) {
    fx.useSignal('annotations');
    fx.useSignal('annotations-ui');
    const [copied, setCopied] = React.useState(0);
    React.useEffect(function () {
      if (!copied) return undefined;
      const timer = window.setTimeout(function () { setCopied(0); }, 1450);
      return function () { window.clearTimeout(timer); };
    }, [copied]);
    const stats = summarizeAnnotationCounts(fx.annotationsOf(fctx));

    var copyAiPrompt = function () {
      var text = buildCopyableAiPrompt(fctx);
      fx.copyText(text).then(function (ok) {
        if (ok) setCopied(Date.now());
        fx.toastFor(fctx, ok ? PR.tf('fx.aiPromptCopied') : PR.tf('fx.copyFailed'), ok ? 'success' : 'error');
      });
    };

    return h(
      React.Fragment,
      null,
      h('span',{className:'pe-review-actions'},fx.ui.button({
        size: 'sm',
        variant: 'ghost',
        icon: copied ? 'check' : 'copy',
        className: copied ? 'pr-copy-confirmed' : undefined,
        title: PR.tf('fx.aiCopyPrompt'),
        hintDetail: PR.tf('fx.aiCopyPromptTip'),
        disabled: stats.total === 0,
        onClick: copyAiPrompt,
      }, PR.tf('fx.aiPromptShort')),
      !fx.state(fctx).project?.demo&&fx.ui.button({
        size:'sm',variant:'ghost',icon:'chevronDown',className:'pe-review-open',
        title:PR.lang==='en'?'External review examples':'为外部 AI 附上逐句范例',
        disabled:!docKeyOf(fctx),
        onClick:()=>window.dispatchEvent(new window.CustomEvent('pt-review-examples',{detail:{
          projectRoot:fx.projectRoot(fctx),relPath:fx.relPath(fctx),prompt:buildCopyableAiPrompt(fctx),
        }})),
      },null)),
      fx.ui.button({
        size: 'sm',
        variant: 'ghost',
        icon: 'clean',
        className: stats.readyToFinalize || stats.protectedCount ? 'prfx-btn-finalize-ready' : undefined,
        title: PR.tf('fx.finalizeBtn'),
        hintDetail: PR.tf('fx.finalizeBtnTip'),
        disabled: stats.total === 0,
        onClick: openFinalize,
      }, PR.tf('fx.finalizeBtn')),
    );
  }

  /* ------------------------------------------------------------------ */
  /* sidebar panel                                                       */
  /* ------------------------------------------------------------------ */

  function groupAnnotations(list) {
    var groups = [];
    var index = {};
    for (var i = 0; i < list.length; i++) {
      var annotation = list[i];
      if (!annotation) continue;
      var key = sectionPathText(annotation.sectionPath);
      if (!index[key]) {
        index[key] = { key: key, title: key, items: [] };
        groups.push(index[key]);
      }
      index[key].items.push(annotation);
    }
    return groups;
  }

  function AnnotationsPanel(props) {
    var fctx = props.fctx;
    fx.useSignal('annotations');
    fx.useSignal('annotations-ui');
    var confirmPair = React.useState('');
    var confirmId = confirmPair[0];
    var setConfirmId = confirmPair[1];
    var busyPair = React.useState('');
    var busyId = busyPair[0];
    var setBusyId = busyPair[1];
    var all = fx.annotationsOf(fctx);
    // The toolbar and sidebar use the same active reviews.
    var list = all;
    var groups = groupAnnotations(list);
    var open = ui.panelOpen;

    var jump = function (annotation) {
      if (!annotation) return;
      jumpToReview(fctx, annotation);
    };

    var edit = function (annotation) {
      openEditor(annotation.blockId, annotation.quote, {
        fctx: fctx,
        annotationId: annotation.id,
        sentenceId: annotation.sentenceId || '',
      });
    };

    var quickApprove = function (annotation) {
      if (!annotation || busyId) return;
      setBusyId(annotation.id);
      approveAndApplyPatch(fctx, annotation.id, undefined, annotation.proposalVersion)
        .then(function () {
          setBusyId('');
          fx.toastFor(fctx, PR.tf('fx.aiAppliedToast'), 'success');
        })
        .catch(function (error) {
          setBusyId('');
          if (['PATCH_NOT_FOUND', 'AMBIGUOUS_PATCH', 'REVIEW_CHANGED'].includes(error.code)) {
            void refreshAnnotations(fctx, true).then(() => edit(findAnnotationById(fctx, annotation.id) || annotation));
            return;
          }
          fx.toastFor(fctx, PR.tf('fx.aiApplyFailed', { message: fx.errorText(error) }), 'error');
        });
    };

    var remove = function (annotation) {
      var projectRoot = fx.projectRoot(fctx);
      var relPath = fx.relPath(fctx);
      if (!projectRoot || !relPath) return;
      setConfirmId('');
      markSelfWrite();
      PR.api
        .call('deleteAnnotation', { projectRoot: projectRoot, relPath: relPath, id: annotation.id })
        .then(function () {
          markSelfWrite();
          return refreshAnnotations(fctx, true);
        })
        .then(function () {
          fx.toastFor(fctx, PR.tf('fx.annotationDeleted'), 'success');
        })
        .catch(function (error) {
          fx.toastFor(fctx, PR.tf('fx.annotationDeleteFailed', { message: fx.errorText(error) }), 'error');
        });
    };

    var header = h(
      'div',
      { className: 'prfx-anno-head' },
      h(
        'button',
        {
          type: 'button',
          className: 'prfx-row prfx-btn',
          style: { border: 'none', background: 'transparent', padding: '2px 0', fontWeight: 600 },
          'data-pr-hint': open ? PR.tf('fx.diffCollapse') : PR.tf('fx.diffExpand'),
          'aria-expanded': open,
          onClick: togglePanel,
        },
        fx.ui.icon(open ? 'chevronDown' : 'chevronRight', open ? '▾' : '▸'),
        h('span', null, PR.tf('fx.annotationPanelTitle')),
        h('span', { className: 'prfx-badge' }, PR.tf('fx.annotationPanelCount', { n: list.length })),
      ),
      h(
        'span',
        { className: 'prfx-row', style: { gap: '4px' } },
        fx.ui.iconButton({
          icon: 'reload',
          title: PR.tf('fx.retry'),
          onClick: function () {
            refreshAnnotations(fctx, false);
          },
        }),
        fx.ui.iconButton({
          icon: 'export',
          title: PR.tf('fx.annotationExportTitle'),
          disabled: all.length === 0,
          onClick: openExport,
        }),
      ),
    );

    var body = null;
    if (open) {
      body = h(
        'div',
        { className: 'prfx-col', style: { gap: '6px', marginTop: '6px' } },
        list.length === 0
          ? h('div', { className: 'prfx-anno-empty' }, PR.tf('fx.annotationNoActive'))
          : groups.map(function (group) {
              return h(
                'div',
                { key: group.key },
                h('div', { className: 'prfx-anno-group-title' }, group.title),
                group.items.map(function (annotation) {
                  var badge = statusBadgeSpec(annotation);
                  var located = annotation.anchorState !== 'unresolved';
                  var canApprove = located && annotation.status === 'replied' && !annotation.patchIssue && hasApplicablePatch(annotation);
                  var isBusy = busyId === annotation.id;
                  return h(
                    'div',
                    { key: annotationKey(annotation), className: 'prfx-anno-item' },
                    h(
                      'div',
                      { className: 'prfx-anno-meta' },
                      h('span', { className: fx.cls('prfx-ai-status', badge.cls) }, badge.label),
                      annotation.sentenceId ? h('span', { className: 'prfx-anno-sent-badge' }, PR.tf('fx.annotationSentenceBadge')) : null,
                      !located ? h('span', { className: 'prfx-anno-sent-badge' }, PR.tf(annotation.targetDeleted ? 'fx.annotationTargetDeleted' : 'fx.annotationUnlocated'))
                        : annotation.line ? h('span', null, PR.tf('fx.annotationLine') + ' ' + annotation.line) : null,
                    ),
                    h(AnnotationMathText, { className: 'prfx-anno-quote', text: annotation.quote || PR.tf('fx.none'), fctx: fctx }),
                    annotation.note ? h('div', { className: 'prfx-anno-note' }, annotation.note) : null,
                    annotation.aiResponse && annotation.aiResponse.reply
                      ? h(AnnotationMathText, { className: 'prfx-anno-panel-ai', markdown:true, text: 'AI: ' + annotation.aiResponse.reply, fctx: fctx })
                      : null,
                    h(
                      'div',
                      { className: 'prfx-anno-actions' },
                      canApprove
                        ? fx.ui.button(
                            {
                              size: 'sm',
                              className: 'prfx-btn-approve',
                              disabled: isBusy,
                              onClick: function () {
                                quickApprove(annotation);
                              },
                            },
                            isBusy ? PR.tf('fx.aiApproving') : PR.tf('fx.aiQuickApproveBtn'),
                          )
                        : null,
                      located ? fx.ui.button({ size: 'sm', onClick: function () { jump(annotation); } }, PR.tf('fx.annotationJump')) : null,
                      fx.ui.button(
                        { size: 'sm', onClick: function () { edit(annotation); } },
                        annotation.aiResponse ? PR.tf('fx.aiReviewViewBtn') : PR.tf('fx.annotationEdit'),
                      ),
                      confirmId === annotation.id
                        ? fx.ui.button({ size: 'sm', danger: true, onClick: function () { remove(annotation); } }, PR.tf('fx.annotationDelete') + '?')
                        : fx.ui.button(
                            {
                              size: 'sm',
                              danger: true,
                              onClick: function () {
                                setConfirmId(annotation.id);
                                window.setTimeout(function () {
                                  setConfirmId(function (current) {
                                    return current === annotation.id ? '' : current;
                                  });
                                }, 4000);
                              },
                            },
                            PR.tf('fx.annotationDelete'),
                          ),
                    ),
                  );
                }),
              );
            }),
        h('div', { className: 'prfx-hint' }, PR.tf('fx.annotationHint')),
      );
    }

    return h('div', { className: 'prfx-anno-panel' }, header, h(PR.CheckListLink,{fctx}), h(PR.FileCheckLink,{fctx}), body);
  }

  /* ------------------------------------------------------------------ */
  /* hover floating approval pill + click-to-open on blue-framed sents   */
  /* ------------------------------------------------------------------ */

  function closestAttr(node, attr) {
    var el = node && node.nodeType === 1 ? node : node && node.parentElement;
    while (el && el !== document.body && el.nodeType === 1) {
      if (el.getAttribute && el.getAttribute(attr)) return el;
      el = el.parentElement;
    }
    return null;
  }

  function pickSentenceLineRect(span, clientX, clientY) {
    if (!span) return null;
    var hasCoords = typeof clientX === 'number' && typeof clientY === 'number' && (clientX !== 0 || clientY !== 0);
    var rects = [];
    try {
      if (typeof span.getClientRects === 'function') {
        var raw = span.getClientRects();
        for (var i = 0; i < raw.length; i++) {
          var r = raw[i];
          if (r && r.width > 0 && r.height > 0) rects.push(r);
        }
      }
    } catch (error) {
      rects = [];
    }
    if (rects.length === 0) {
      try {
        var single = span.getBoundingClientRect();
        if (single && (single.width > 0 || single.height > 0)) rects.push(single);
      } catch (error) {
        return null;
      }
    }
    if (rects.length === 0) return null;
    if (!hasCoords) return rects[0];

    var best = rects[0];
    var bestScore = Infinity;
    for (var j = 0; j < rects.length; j++) {
      var rect = rects[j];
      var dy = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
      var dx = clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
      var score = dy * 1000 + dx;
      if (score < bestScore) {
        bestScore = score;
        best = rect;
      }
    }
    return best;
  }

  function computeHoverTipPos(span, clientX, clientY) {
    var lineRect = pickSentenceLineRect(span, clientX, clientY);
    if (!lineRect) return null;
    var vw = window.innerWidth || 1024;
    var tipW = 196;
    var tipH = 30;
    var hasCoords = typeof clientX === 'number' && typeof clientY === 'number' && (clientX !== 0 || clientY !== 0);
    var rawLeft;
    if (hasCoords) {
      var targetLeft = clientX - 78;
      var lineMin = Math.max(12, lineRect.left - 6);
      var lineMax = Math.max(lineMin, lineRect.right - 72);
      rawLeft = Math.max(lineMin, Math.min(lineMax, targetLeft));
    } else {
      rawLeft = lineRect.left;
    }
    var left = Math.max(12, Math.min(vw - tipW - 12, rawLeft));
    var placement = lineRect.top > tipH + 12 ? 'above' : 'below';
    var top = placement === 'above' ? lineRect.top - tipH - 2 : lineRect.bottom + 2;
    return {
      left: Math.round(left),
      top: Math.round(top),
      placement: placement,
      lineTop: Math.round(lineRect.top),
    };
  }

  function SentenceReviewHoverTip(props) {
    var fctx = props.fctx;
    fx.useSignal('annotations');
    fx.useSignal('annotations-ui');
    var fctxRef = fx.useLatest(fctx);
    var tipRef = React.useRef(null);
    var hideTimerRef = React.useRef(0);
    var hoverPair = React.useState(null);
    var hover = hoverPair[0];
    var setHover = hoverPair[1];
    var hoverRef = React.useRef(null);
    hoverRef.current = hover;

    React.useEffect(function () {
      function clearHideTimer() {
        if (hideTimerRef.current) {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = 0;
        }
      }
      function scheduleHide() {
        clearHideTimer();
        hideTimerRef.current = window.setTimeout(function () {
          hideTimerRef.current = 0;
          setHover(null);
        }, 360);
      }

      function anchorForSpan(span, clientX, clientY, force) {
        var annId = span.getAttribute('data-ai-ann-id');
        var sentenceId = span.getAttribute('data-sid');
        var kind = span.getAttribute('data-ai-review') || 'replied';
        if (!annId) return;
        var pos = computeHoverTipPos(span, clientX, clientY);
        if (!pos) return;
        var cur = hoverRef.current;
        if (!force && cur && cur.annId === annId && cur.sentenceId === sentenceId) {
          var sameLine = Math.abs(pos.lineTop - cur.lineTop) <= 6;
          var nearPillX = typeof clientX === 'number' && clientX >= cur.left - 24 && clientX <= cur.left + 216;
          if (sameLine && nearPillX) return;
        }
        setHover({
          annId: annId,
          sentenceId: sentenceId,
          blockId: span.getAttribute('data-block'),
          kind: kind,
          left: pos.left,
          top: pos.top,
          placement: pos.placement,
          lineTop: pos.lineTop,
        });
      }

      function onMouseOver(event) {
        if (ui.editor) return;
        var target = event && event.target;
        if (!target) return;
        if (tipRef.current && tipRef.current.contains(target)) {
          clearHideTimer();
          return;
        }
        var reader = fx.dom.queryReader();
        if (!reader || !reader.contains(target)) return;
        var span = closestAttr(target, 'data-ai-ann-id');
        if (!span) return;
        clearHideTimer();
        var annId = span.getAttribute('data-ai-ann-id');
        var isNew = !hoverRef.current || hoverRef.current.annId !== annId;
        anchorForSpan(span, event.clientX, event.clientY, isNew);
      }

      function onMouseMove(event) {
        if (ui.editor) return;
        var target = event && event.target;
        if (!target) return;
        if (tipRef.current && tipRef.current.contains(target)) {
          clearHideTimer();
          return;
        }
        var cur = hoverRef.current;
        if (!cur) return;
        var reader = fx.dom.queryReader();
        if (!reader || !reader.contains(target)) return;
        var span = closestAttr(target, 'data-ai-ann-id');
        if (!span || span.getAttribute('data-ai-ann-id') !== cur.annId) return;
        clearHideTimer();
        anchorForSpan(span, event.clientX, event.clientY, false);
      }

      function onMouseOut(event) {
        var target = event && event.target;
        var related = event && event.relatedTarget;
        if (!target) return;
        var leavingSpan = closestAttr(target, 'data-ai-ann-id');
        var leavingTip = tipRef.current && tipRef.current.contains(target);
        if (!leavingSpan && !leavingTip) return;
        if (related) {
          if (tipRef.current && tipRef.current.contains(related)) return;
          if (closestAttr(related, 'data-ai-ann-id') === leavingSpan && leavingSpan) return;
        }
        scheduleHide();
      }

      function onClick(event) {
        if (ui.editor) return;
        if (!event || event.button !== 0) return;
        var target = event.target;
        if (!target) return;
        var reader = fx.dom.queryReader();
        if (!reader || !reader.contains(target)) return;
        var span = closestAttr(target, 'data-ai-ann-id');
        if (!span) return;
        // Preserve drag-to-select for 划词翻译: only open modal on a clean click
        try {
          var sel = window.getSelection ? window.getSelection() : null;
          if (sel && !sel.isCollapsed && String(sel.toString() || '').trim().length > 0) return;
        } catch (error) {
          /* ignore */
        }
        var annId = span.getAttribute('data-ai-ann-id');
        var currentFctx = fctxRef.current;
        var ann = findAnnotationById(currentFctx, annId);
        if (!ann) return;
        clearHideTimer();
        setHover(null);
        openEditor(span.getAttribute('data-block') || ann.blockId, ann.quote, {
          fctx: currentFctx,
          annotationId: ann.id,
          sentenceId: span.getAttribute('data-sid') || ann.sentenceId || '',
        });
      }

      function onScroll() {
        clearHideTimer();
        setHover(null);
      }

      document.addEventListener('mouseover', onMouseOver);
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseout', onMouseOut);
      document.addEventListener('click', onClick);
      window.addEventListener('scroll', onScroll, true);
      return function () {
        clearHideTimer();
        document.removeEventListener('mouseover', onMouseOver);
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseout', onMouseOut);
        document.removeEventListener('click', onClick);
        window.removeEventListener('scroll', onScroll, true);
      };
    }, []);

    if (!hover || ui.editor) return null;
    var ann = findAnnotationById(fctx, hover.annId);
    if (!ann) return null;

    var isApplied = hover.kind === 'applied';
    var isFollowUp = hover.kind === 'followup';
    var isMod = hover.kind === 'replied';
    var label = isApplied
      ? PR.tf('fx.aiStatusApplied')
      : isFollowUp
        ? PR.tf('fx.aiStatusFollowUp', { n: ann.revisionRound || 2 })
        : isMod
          ? PR.tf('fx.aiDecisionModified')
          : PR.tf('fx.aiDecisionDeclined');
    var btnLabel = isApplied
      ? PR.tf('fx.aiHoverAppliedBtn')
      : isFollowUp
        ? PR.tf('fx.aiHoverFollowUpBtn')
        : isMod
          ? PR.tf('fx.aiHoverApproveBtn')
          : PR.tf('fx.aiHoverViewBtn');

    function openTargetEditor(event) {
      if (event) event.stopPropagation();
      setHover(null);
      openEditor(hover.blockId || ann.blockId, ann.quote, {
        fctx: fctx,
        annotationId: ann.id,
        sentenceId: hover.sentenceId || ann.sentenceId || '',
      });
    }

    return h(
      'div',
      {
        ref: tipRef,
        className: fx.cls(
          'prfx-sent-review-tip',
          hover.placement === 'below' ? 'prfx-sent-review-tip-below' : 'prfx-sent-review-tip-above',
        ),
        'data-prfx-ignore-selection': '1',
        style: { left: hover.left + 'px', top: hover.top + 'px' },
        onMouseEnter: function () {
          if (hideTimerRef.current) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = 0;
          }
        },
        onMouseLeave: function () {
          setHover(null);
        },
        onClick: openTargetEditor,
      },
      h('span', {
        className: fx.cls(
          'prfx-sent-review-tip-dot',
          isApplied ? 'prfx-sent-review-tip-dot-ok' : isFollowUp ? 'prfx-sent-review-tip-dot-fu' : '',
        ),
      }),
      h('span', { className: 'prfx-sent-review-tip-text' }, label),
      h(
        'button',
        {
          type: 'button',
          className: fx.cls('prfx-sent-review-tip-btn', isApplied ? 'prfx-sent-review-tip-btn-ok' : ''),
          onClick: openTargetEditor,
        },
        btnLabel,
      ),
    );
  }

  /* ------------------------------------------------------------------ */
  /* right-click context menu on sentences / paragraphs                  */
  /* ------------------------------------------------------------------ */

  function isInsideIgnoredArea(node) {
    var el = node && node.nodeType === 1 ? node : node && node.parentElement;
    while (el && el !== document.body && el.nodeType === 1) {
      var tag = el.tagName ? el.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (el.isContentEditable) return true;
      if (el.classList && (el.classList.contains('prfx-anno-dialog') || el.classList.contains('prfx-selpop') || el.classList.contains('prfx-ctxmenu'))) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  function SentenceContextMenu(props) {
    var fctx = props.fctx;
    var fctxRef = fx.useLatest(fctx);
    var menuRef = React.useRef(null);
    var menuPair = React.useState(null);
    var menu = menuPair[0];
    var setMenu = menuPair[1];

    React.useEffect(function () {
      function onContextMenu(event) {
        if (!event || !event.target) return;
        if (isInsideIgnoredArea(event.target)) return;
        var currentFctx = fctxRef.current;
        var doc = currentFctx ? fx.doc(currentFctx) : null;
        if (!doc) return;
        var reader = fx.dom.queryReader();
        if (!reader || !reader.contains(event.target)) return;

        var sidEl = closestAttr(event.target, 'data-sid');
        var blockEl = closestAttr(event.target, 'data-block-id');
        var sid = sidEl ? sidEl.getAttribute('data-sid') : '';
        var blockId = (blockEl && blockEl.getAttribute('data-block-id')) || (sidEl && sidEl.getAttribute('data-block')) || '';
        if (!sid && !blockId) return;

        var resolved = sid ? resolveSentenceBySid(doc, blockId, sid) : null;
        if (resolved && !blockId) blockId = resolved.blockId;
        if (!blockId) return;

        var selectedText = '';
        try {
          var sel = window.getSelection ? window.getSelection() : null;
          if (sel && !sel.isCollapsed) {
            selectedText = String(sel.toString() || '').replace(/\s+/g, ' ').trim();
          }
        } catch (error) {
          selectedText = '';
        }

        event.preventDefault();
        var vw = window.innerWidth || 1024;
        var vh = window.innerHeight || 768;
        var menuW = 236;
        var menuH = sid ? 210 : 120;
        var x = Math.min(Math.max(8, event.clientX), Math.max(8, vw - menuW - 8));
        var y = Math.min(Math.max(8, event.clientY), Math.max(8, vh - menuH - 8));

        var existingSentenceAnn = sid ? findSentenceAnnotation(currentFctx, blockId, sid) : null;
        const selection = selectedText && fx.readContextSelection(currentFctx, reader);
        const selectedContext = selection && (sid ? selection.sentenceKeys.includes(sid) : selection.blockId === blockId)
          ? selection : null;
        setMenu({
          x: Math.round(x),
          y: Math.round(y),
          blockId: blockId,
          sid: sid,
          resolved: resolved,
          existingSentenceAnn: existingSentenceAnn,
          selectedText: selectedContext ? selectedContext.quote : '',
          selection: selectedContext,
        });
      }

      document.addEventListener('contextmenu', onContextMenu);
      return function () {
        document.removeEventListener('contextmenu', onContextMenu);
      };
    }, []);

    React.useEffect(
      function () {
        if (!menu) return undefined;
        function close() {
          setMenu(null);
        }
        function onMouseDown(event) {
          if (menuRef.current && event.target && menuRef.current.contains(event.target)) return;
          close();
        }
        function onKeyDown(event) {
          if (event && event.key === 'Escape') close();
        }
        document.addEventListener('mousedown', onMouseDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('scroll', close, true);
        window.addEventListener('blur', close);
        return function () {
          document.removeEventListener('mousedown', onMouseDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
          window.removeEventListener('scroll', close, true);
          window.removeEventListener('blur', close);
        };
      },
      [menu],
    );

    if (!menu) return null;

    var currentFctx = fctxRef.current;
    var previewText = menu.resolved
      ? quoteExcerpt(menu.resolved.readableText, 96)
      : menu.selectedText
        ? quoteExcerpt(menu.selectedText, 96)
        : '';

    var doSentenceAnnotate = function () {
      var m = menu;
      setMenu(null);
      if (m.sid) {
        openSentenceEditor(m.blockId, m.sid, {
          fctx: currentFctx,
          annotationId: m.existingSentenceAnn ? m.existingSentenceAnn.id : null,
        });
      } else {
        openEditor(m.blockId, m.selectedText || '', { fctx: currentFctx });
      }
    };

    var doParagraphAnnotate = function () {
      var m = menu;
      setMenu(null);
      openEditor(m.blockId, '', { fctx: currentFctx });
    };

    var doAskAi = function () {
      var m = menu;
      setMenu(null);
      var text = m.selectedText || (m.resolved && m.resolved.readableText) || '';
      if (text && fx.has(currentFctx, 'setSelection')) {
        fx.act(currentFctx, 'setSelection', m.selection || {
          blockId: m.blockId,
          sectionId: (m.resolved && m.resolved.sectionId) || '',
          sentenceKeys: m.sid ? [m.sid] : [],
          text: text.slice(0, 3000),
          quote: text.slice(0, 300),
          sectionPath: (m.resolved && m.resolved.sectionPath) || [],
          line: (m.resolved && m.resolved.line) || 0,
        });
      }
      if (PR.chat && typeof PR.chat.open === 'function') PR.chat.open(currentFctx);
    };

    var doCopy = function () {
      var m = menu;
      setMenu(null);
      var text = m.selectedText || (m.resolved && m.resolved.readableText) || '';
      if (!text) return;
      fx.copyText(text).then(function (ok) {
        fx.toastFor(currentFctx, ok ? PR.tf('fx.copied') : PR.tf('fx.copyFailed'), ok ? 'success' : 'error');
      });
    };

    return h(
      'div',
      {
        ref: menuRef,
        className: 'prfx-ctxmenu',
        role: 'menu',
        'data-prfx-ignore-selection': '1',
        style: { left: menu.x + 'px', top: menu.y + 'px' },
        onContextMenu: function (event) {
          event.preventDefault();
        },
      },
      previewText ? h('div', { className: 'prfx-ctxmenu-preview', 'data-pr-hint': previewText }, previewText) : null,
      menu.sid
        ? h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              className: 'prfx-ctxmenu-item prfx-ctxmenu-item-primary',
              onClick: doSentenceAnnotate,
            },
            fx.ui.icon('annotate', '✎'),
            h('span', null, menu.existingSentenceAnn ? PR.tf('fx.ctxSentenceEditAnnotate') : PR.tf('fx.ctxSentenceAnnotate')),
          )
        : menu.selectedText
          ? h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                className: 'prfx-ctxmenu-item prfx-ctxmenu-item-primary',
                onClick: doSentenceAnnotate,
              },
              fx.ui.icon('annotate', '✎'),
              h('span', null, PR.tf('fx.ctxSelectionAnnotate')),
            )
          : null,
      h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          className: 'prfx-ctxmenu-item',
          onClick: doParagraphAnnotate,
        },
        fx.ui.icon('plus', '+'),
        h('span', null, PR.tf('fx.ctxParagraphAnnotate')),
      ),
      menu.sid || menu.selectedText ? h('div', { className: 'prfx-ctxmenu-sep' }) : null,
      menu.sid || menu.selectedText
        ? h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              className: 'prfx-ctxmenu-item',
              onClick: doAskAi,
            },
            fx.ui.icon('info', '✦'),
            h('span', null, PR.tf('fx.ctxAskAiSentence')),
          )
        : null,
      menu.sid || menu.selectedText
        ? h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              className: 'prfx-ctxmenu-item',
              onClick: doCopy,
            },
            fx.ui.icon('file', '⎘'),
            h('span', null, menu.selectedText ? PR.tf('fx.ctxCopySelection') : PR.tf('fx.ctxCopySentence')),
          )
        : null,
    );
  }

  /* ------------------------------------------------------------------ */
  /* in-document markers: stashed draft + paragraph-level replies ONLY   */
  /* (single-sentence AI replies are highlighted inline with blue frame) */
  /* ------------------------------------------------------------------ */

  function BlockReviewIndicators(props) {
    fx.useSignal('annotations-ui');
    fx.useSignal('annotations');
    var blockId = props.blockId;
    var fctx = props.fctx;
    var currentDocKey = docKeyOf(fctx);

    var stashed = ui.stashed;
    var showStashed = !!(
      stashed &&
      stashed.blockId === blockId &&
      (!stashed.docKey || !currentDocKey || stashed.docKey === currentDocKey)
    );

    // Only paragraph-level (non-sentence) replies show a compact pill below the block;
    // single-sentence replies highlight the exact sentence in-place with a blue frame!
    var blockAnns = findBlockAnnotations(fctx, blockId);
    var paraReplied = [];
    for (var i = 0; i < blockAnns.length; i++) {
      var item = blockAnns[i];
      if (item && !item.sentenceId && item.status === 'replied') paraReplied.push(item);
    }

    if (!showStashed && !paraReplied.length) return null;

    return h(
      'div',
      { className: 'prfx-anno-block-marks', 'data-prfx-ignore-selection': '1' },
      showStashed
        ? h(
            'button',
            {
              type: 'button',
              className: 'prfx-anno-stashed-mark',
              'data-pr-hint': PR.tf('fx.annotationStashTabTip'),
              onClick: function (event) {
                event.stopPropagation();
                reopenStashed(fctx);
              },
            },
            fx.ui.icon('annotate', '✎'),
            h('span', null, PR.tf('fx.annotationInDocStashed')),
          )
        : null,
      paraReplied.map(function (ann) {
        var isMod = ann.aiResponse && ann.aiResponse.decision === 'modified';
        return h(
          'button',
          {
            key: 'rep-' + ann.id,
            type: 'button',
            className: fx.cls('prfx-anno-replied-mark', isMod ? '' : 'prfx-anno-replied-mark-dec'),
            onClick: function (event) {
              event.stopPropagation();
              openEditor(ann.blockId, ann.quote, { fctx: fctx, annotationId: ann.id });
            },
          },
          h('span', null, isMod ? PR.tf('fx.aiInDocRepliedMod') : PR.tf('fx.aiInDocRepliedDec')),
        );
      }),
    );
  }

  /* ------------------------------------------------------------------ */
  /* floating side tab when a draft is stashed                           */
  /* ------------------------------------------------------------------ */

  function StashedDockTab(props) {
    var fctx = props.fctx;
    fx.useSignal('annotations-ui');
    var prefs = fx.usePrefs(fctx);
    var stashed = ui.stashed;
    if (!stashed) return null;
    var currentDocKey = docKeyOf(fctx);
    if (stashed.docKey && currentDocKey && stashed.docKey !== currentDocKey) return null;

    var chatOpen = !!prefs.chatOpen && !fctx?.state?.rightFolded;
    var loc = formatLocationLabel(stashed);
    var hasDirty = isDraftDirty(stashed, stashed);

    return h(
      'div',
      {
        className: fx.cls('prfx-anno-stash-tab', chatOpen ? 'prfx-anno-stash-tab-with-chat' : ''),
        'data-prfx-ignore-selection': '1',
      },
      h(
        'button',
        {
          type: 'button',
          className: 'prfx-anno-stash-main',
          'data-pr-hint': PR.tf('fx.annotationStashTabTip'),
          onClick: function () {
            reopenStashed(fctx);
          },
        },
        h(
          'span',
          { className: 'prfx-anno-stash-head' },
          hasDirty ? h('span', { className: 'prfx-anno-stash-dot', 'aria-hidden': 'true' }) : null,
          fx.ui.icon('annotate', '✎'),
          h('span', null, PR.tf('fx.annotationStashTabLabel')),
        ),
        h('span', { className: 'prfx-anno-stash-loc', 'data-pr-hint': loc }, loc),
      ),
      h(
        'div',
        { className: 'prfx-anno-stash-foot' },
        h(
          'button',
          {
            type: 'button',
            className: 'prfx-anno-stash-subbtn',
            'data-pr-hint': PR.tf('fx.annotationStashJumpTip'),
            onClick: function () {
              if (!fx.dom.jumpToBlock(stashed.blockId)) {
                fx.toastFor(fctx, PR.tf('fx.annotationJumpMissing'), 'error');
              }
            },
          },
          PR.tf('fx.annotationJump'),
        ),
      ),
    );
  }

  /* ------------------------------------------------------------------ */
  /* LaTeX display formatter for Box 1 (resolve \cite & \ref to [n])    */
  /* ------------------------------------------------------------------ */

  var cachedSymbolDoc = null;
  var cachedSymbolMaps = null;

  function expandCiteNumbersFromText(text, keyCount) {
    var s = String(text || '').trim();
    if (!s || !keyCount) return null;
    if (s.charAt(0) === '[' && s.charAt(s.length - 1) === ']') s = s.slice(1, -1).trim();
    if (!s) return null;
    var rawParts = s.split(/\s*,\s*/);
    var out = [];
    for (var i = 0; i < rawParts.length; i++) {
      var part = rawParts[i].replace(/^\[|\]$/g, '').trim();
      if (!part) continue;
      var rangeMatch = part.match(/^(\d+)\s*(?:\]?\s*[-–—]\s*\[?)\s*(\d+)$/);
      if (rangeMatch) {
        var a = parseInt(rangeMatch[1], 10);
        var b = parseInt(rangeMatch[2], 10);
        if (b >= a && b - a <= 30) {
          for (var n = a; n <= b; n++) out.push(String(n));
          continue;
        }
      }
      out.push(part);
    }
    return out.length === keyCount ? out : null;
  }

  function buildDocSymbolMaps(doc) {
    if (!doc || typeof doc !== 'object') {
      return { citeNum: {}, citeNumLower: {}, extraCiteNum: {}, extraCiteNumLower: {}, citeGroup: {}, refText: {} };
    }
    if (cachedSymbolDoc === doc && cachedSymbolMaps) return cachedSymbolMaps;

    var maps = { citeNum: {}, citeNumLower: {}, extraCiteNum: {}, extraCiteNumLower: {}, citeGroup: {}, refText: {}, mathHtml: {}, macros:doc.mathMacros };

    function isValidNum(val) {
      var s = String(val == null ? '' : val).trim();
      return Boolean(s && s !== '?' && s !== '??');
    }

    // 1. Read authoritative document-level bibliography & labels directly (works even in focus mode or without a bibliography block)
    if (doc.bib && typeof doc.bib === 'object') {
      if (Array.isArray(doc.bib.items)) {
        for (var di = 0; di < doc.bib.items.length; di++) {
          var ditem = doc.bib.items[di];
          if (!ditem) continue;
          var dk = String(ditem.key || '').trim();
          var dnum = isValidNum(ditem.number) ? String(ditem.number).trim() : String(di + 1);
          if (dk) {
            maps.citeNum[dk] = dnum;
            maps.citeNumLower[dk.toLowerCase()] = dnum;
          }
        }
      }
      if (doc.bib.extraNumbers && typeof doc.bib.extraNumbers === 'object') {
        var extraKeys = Object.keys(doc.bib.extraNumbers);
        for (var ei = 0; ei < extraKeys.length; ei++) {
          var ek = String(extraKeys[ei] || '').trim();
          var ev = doc.bib.extraNumbers[ek];
          if (ek && isValidNum(ev)) {
            maps.extraCiteNum[ek] = String(ev).trim();
            maps.extraCiteNumLower[ek.toLowerCase()] = String(ev).trim();
          }
        }
      }
    }
    if (doc.labels && typeof doc.labels === 'object') {
      var labelKeys = Object.keys(doc.labels);
      for (var li0 = 0; li0 < labelKeys.length; li0++) {
        var lk0 = String(labelKeys[li0] || '').trim();
        var lentry = doc.labels[lk0];
        if (lk0 && lentry && lentry.number !== undefined && lentry.number !== null && String(lentry.number).trim()) {
          maps.refText[lk0] = String(lentry.number).trim();
        }
      }
    }

    function walkRuns(runs) {
      if (!Array.isArray(runs)) return;
      for (var i = 0; i < runs.length; i++) {
        var node = runs[i];
        if (!node || typeof node !== 'object') continue;
        if (node.k === 'cite') {
          var keys = Array.isArray(node.keys)
            ? node.keys
                .map(function (k) {
                  return String(k || '').trim();
                })
                .filter(Boolean)
            : [];
          var txt = node.text ? String(node.text).trim() : '';
          if (keys.length && txt && txt.indexOf('?') < 0) {
            var gkey = keys.join(',');
            if (!maps.citeGroup[gkey]) maps.citeGroup[gkey] = txt;
            var nums = expandCiteNumbersFromText(txt, keys.length);
            if (nums) {
              for (var j = 0; j < keys.length; j++) {
                if (!isValidNum(nums[j])) continue;
                if (!maps.citeNum[keys[j]]) maps.citeNum[keys[j]] = nums[j];
                var lk = keys[j].toLowerCase();
                if (!maps.citeNumLower[lk]) maps.citeNumLower[lk] = nums[j];
              }
            }
          }
        } else if (node.k === 'ref') {
          var lbl = node.label ? String(node.label).trim() : '';
          var rtxt = node.text ? String(node.text).trim() : '';
          if (lbl && rtxt && rtxt !== '??' && !maps.refText[lbl]) maps.refText[lbl] = rtxt;
        } else if (node.k === 'math') {
          var mtex = node.tex ? String(node.tex).trim() : '';
          var mhtml = node.html ? String(node.html) : '';
          if (mtex && mhtml && !node.display && !maps.mathHtml[mtex]) maps.mathHtml[mtex] = mhtml;
        }
        if (Array.isArray(node.children)) walkRuns(node.children);
      }
    }

    function walkBlocks(blocks) {
      if (!Array.isArray(blocks)) return;
      for (var i = 0; i < blocks.length; i++) {
        var b = blocks[i];
        if (!b || typeof b !== 'object') continue;
        if (b.label && b.number !== undefined && b.number !== null) {
          var bl = String(b.label).trim();
          if (bl && !maps.refText[bl]) maps.refText[bl] = String(b.number).trim();
        }
        if (b.t === 'bibliography' && Array.isArray(b.items)) {
          for (var bi = 0; bi < b.items.length; bi++) {
            var bitem = b.items[bi];
            if (!bitem) continue;
            var bk = String(bitem.key || '').trim();
            var bnum =
              bitem.number !== undefined && bitem.number !== null && String(bitem.number).trim()
                ? String(bitem.number).trim()
                : String(bi + 1);
            if (bk) {
              maps.citeNum[bk] = bnum;
              maps.citeNumLower[bk.toLowerCase()] = bnum;
            }
            if (Array.isArray(bitem.runs)) walkRuns(bitem.runs);
          }
          continue;
        }
        if (Array.isArray(b.runs)) walkRuns(b.runs);
        if (Array.isArray(b.captionRuns)) walkRuns(b.captionRuns);
        if (Array.isArray(b.items)) {
          for (var li = 0; li < b.items.length; li++) {
            var it = b.items[li];
            if (it && Array.isArray(it.runs)) walkRuns(it.runs);
          }
        }
        if (Array.isArray(b.steps)) {
          for (var si = 0; si < b.steps.length; si++) {
            var st = b.steps[si];
            if (st && Array.isArray(st.runs)) walkRuns(st.runs);
          }
        }
        if (Array.isArray(b.rows)) {
          for (var ri = 0; ri < b.rows.length; ri++) {
            var row = b.rows[ri];
            if (!Array.isArray(row)) continue;
            for (var ci = 0; ci < row.length; ci++) {
              var cell = row[ci];
              if (cell && Array.isArray(cell.runs)) walkRuns(cell.runs);
            }
          }
        }
        if (Array.isArray(b.blocks)) walkBlocks(b.blocks);
      }
    }

    function walkSections(sections) {
      if (!Array.isArray(sections)) return;
      for (var i = 0; i < sections.length; i++) {
        var sec = sections[i];
        if (!sec || typeof sec !== 'object') continue;
        if (sec.label && sec.number !== undefined && sec.number !== null) {
          var sl = String(sec.label).trim();
          if (sl && !maps.refText[sl]) maps.refText[sl] = String(sec.number).trim();
        }
        walkBlocks(sec.blocks);
        walkSections(sec.children);
      }
    }

    if (doc.meta && doc.meta.abstract && Array.isArray(doc.meta.abstract.blocks)) {
      walkBlocks(doc.meta.abstract.blocks);
    }
    if (doc.abstract && Array.isArray(doc.abstract.blocks)) {
      walkBlocks(doc.abstract.blocks);
    }
    walkBlocks(doc.rootBlocks);
    walkSections(doc.sections);

    cachedSymbolDoc = doc;
    cachedSymbolMaps = maps;
    return maps;
  }

  function resolveCiteBracket(rawKeys, optArg, maps) {
    var keys = String(rawKeys || '')
      .split(',')
      .map(function (k) {
        return k.trim();
      })
      .filter(Boolean);
    var suffix = optArg && String(optArg).trim() ? ', ' + String(optArg).trim() : '';
    if (!keys.length) return { text: '[?]', keys: [] };
    var gkey = keys.join(',');
    if (!suffix && maps && maps.citeGroup && maps.citeGroup[gkey]) {
      return { text: maps.citeGroup[gkey], keys: keys };
    }
    var nums = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var lk = k.toLowerCase();
      var found =
        (maps && maps.citeNum && maps.citeNum[k]) ||
        (maps && maps.citeNumLower && maps.citeNumLower[lk]) ||
        (maps && maps.extraCiteNum && maps.extraCiteNum[k]) ||
        (maps && maps.extraCiteNumLower && maps.extraCiteNumLower[lk]) ||
        '';
      nums.push(found || '?');
    }
    return { text: '[' + nums.join(', ') + suffix + ']', keys: keys };
  }

  function normalizePlainLatex(text) {
    return String(text || '')
      .replace(/\\([%&_$#{}])/g, '$1')
      .replace(/\\[,;: ]/g, ' ')
      .replace(/~/g, ' ')
      .replace(/``/g, '“')
      .replace(/''/g, '”')
      .replace(/---/g, '—')
      .replace(/--/g, '–');
  }

  // Identical TeX may expand differently in another paper. Keep rendered
  // results with the current document and batch sibling review cards together.
  const emptyMaps = {};
  const mathQueues = new WeakMap();
  function mathQueue(maps) {
    const key=maps || emptyMaps;
    if(!mathQueues.has(key))mathQueues.set(key,{cache:new Map(),requested:new Set(),todo:[]});
    return mathQueues.get(key);
  }

  PR.reviewReference = function(fctx,kind,key) {
    const doc=fx.doc(fctx);
    if(!doc || kind==='labels')return '';
    const maps=buildDocSymbolMaps(doc);
    if(kind==='citations'){
      const cite=resolveCiteBracket(key,'',maps).text;
      return cite.includes('?')?'':cite;
    }
    if(!Object.hasOwn(maps.refText,key))return '';
    const value=maps.refText[key];
    const equation=doc.labels?.[key]?.kind==='equation' || /^eq[:._-]/i.test(key);
    return equation && !value.startsWith('(')?'('+value+')':value;
  };

  function annoMathKey(tex, display) {
    return (display ? 'd|' : 'i|') + String(tex || '').trim();
  }

  function extractMathFromTexts(texts) {
    var out = [];
    var seen = {};
    function pushExpr(tex, display) {
      var clean = String(tex || '').trim();
      if (!clean) return;
      var k = annoMathKey(clean, display);
      if (seen[k]) return;
      seen[k] = true;
      out.push({ tex: clean, display: !!display, key: k });
    }
    for (var i = 0; i < texts.length; i++) {
      var src = String(texts[i] || '');
      if (!src) continue;
      var tokens = tokenizeLatexForDisplay(src, null);
      for (var t = 0; t < tokens.length; t++) {
        if (tokens[t].k === 'math') pushExpr(tokens[t].tex, tokens[t].display);
      }
    }
    return out;
  }

  function ensureAnnoMathRendered(texts, docMaps) {
    if (!PR.api || typeof PR.api.call !== 'function') return;
    var exprs = extractMathFromTexts(texts);
    const queue=mathQueue(docMaps);
    const waiting=queue.todo.length;
    for (var i = 0; i < exprs.length; i++) {
      var ex = exprs[i];
      if (queue.cache.has(ex.key) || queue.requested.has(ex.key)) continue;
      if (!ex.display && docMaps && docMaps.mathHtml && docMaps.mathHtml[ex.tex]) continue;
      queue.requested.add(ex.key);
      queue.todo.push(ex);
    }
    if (!waiting && queue.todo.length)Promise.resolve().then(()=>flushAnnoMath(queue,docMaps));
  }

  function flushAnnoMath(queue,docMaps) {
    const todo=queue.todo.splice(0);
    for (let start = 0; start < todo.length; start += 48) {
      const batch = todo.slice(start, start + 48);
      PR.api
      .call(
        'renderMath',
        {
          macros:docMaps?.macros, untrusted:true,
          items: batch.map(function (ex) {
            return { tex: ex.tex, display: ex.display };
          }),
        },
        { timeout: 6000 },
      )
      .then(function (res) {
        var items = res && Array.isArray(res.items) ? res.items : [];
        var changed = false;
        for (var j = 0; j < batch.length; j++) {
          var item = items[j];
          queue.requested.delete(batch[j].key);
          if (item && item.html) {
            queue.cache.set(batch[j].key,String(item.html));
            changed = true;
          }
        }
        if (changed) fx.emit('anno-math', null);
      })
      .catch(function () {
        for (const ex of batch)queue.requested.delete(ex.key);
      });
    }
  }

  var ZH_CITE_GROUP_RE =
    /\[(?:\d+(?:\s*[-–—]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-–—]\s*\d+)?)*)\](?:\s*[-–—]\s*\[\d+\]|\s*,\s*\[\d+(?:\s*[-–—]\s*\d+)?\])*/g;

  function extractCiteTokens(rawLatex, maps) {
    var tokens = tokenizeLatexForDisplay(rawLatex, maps);
    var cites = [];
    for (var i = 0; i < tokens.length; i++) {
      if (tokens[i].k === 'cite' && tokens[i].keys && tokens[i].keys.length) cites.push(tokens[i]);
    }
    return cites;
  }

  function replaceZhCiteGroups(zhStr, citeTokens) {
    if (!zhStr || !citeTokens.length || /\\(?:[cC]ite|parencite|textcite|footcite|autocite)/.test(zhStr)) {
      return zhStr;
    }
    var matches = zhStr.match(ZH_CITE_GROUP_RE);
    if (!matches || matches.length !== citeTokens.length) return zhStr;
    var idx = 0;
    return zhStr.replace(ZH_CITE_GROUP_RE, function () {
      var tok = citeTokens[idx++];
      return tok && tok.keys && tok.keys.length ? '\\cite{' + tok.keys.join(',') + '}' : '';
    });
  }

  function syncZhCitationsWithEn(zhText, enLatex, maps) {
    var zh = String(zhText || '');
    var en = String(enLatex || '');
    if (!zh || !en) return zh;
    if (/\\(?:[cC]ite|parencite|textcite|footcite|autocite)/.test(zh)) return zh;
    // Try per-sentence sync first when sentence counts match
    var enSents = splitEnLatexSentences(en);
    var zhSents = splitZhSentences(zh);
    if (enSents.length > 0 && enSents.length === zhSents.length) {
      var anyReplaced = false;
      var rebuilt = [];
      for (var i = 0; i < enSents.length; i++) {
        var sCites = extractCiteTokens(enSents[i], maps);
        var nextZh = replaceZhCiteGroups(zhSents[i], sCites);
        if (nextZh !== zhSents[i]) anyReplaced = true;
        rebuilt.push(nextZh);
      }
      if (anyReplaced) return rebuilt.join('');
    }
    // Fallback: whole-passage 1-to-1 citation group sync
    var allCites = extractCiteTokens(en, maps);
    return replaceZhCiteGroups(zh, allCites);
  }

  function tokenizeLatexForDisplay(rawLatex, maps) {
    var src = String(rawLatex || '');
    if (!src) return [];
    var tokens = [];
    var re =
      /([~\s]*)\\((?:[cC]ite[a-zA-Z*]*|parencite|textcite|footcite|autocite)(?:\[[^\]]*\]){0,2}\{[^}]*\}|(?:eqref|ref|autoref|cref|Cref|pageref)\{[^}]*\}|(?:emph|textit|textbf|texttt|textrm|mathrm|text)\{[^{}]*\})|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|((?:^|[^\\])\$(?!\$)([^$\n]+?)\$)/g;
    var last = 0;
    var m;
    while ((m = re.exec(src)) !== null) {
      var matchStart = m.index;
      if (m[3] !== undefined || m[4] !== undefined) {
        if (matchStart > last) tokens.push({ k: 'text', text: normalizePlainLatex(src.slice(last, matchStart)) });
        var dTex = m[3] !== undefined ? m[3] : m[4];
        tokens.push({ k: 'math', tex: dTex, display: true, text: '$$' + dTex + '$$' });
        last = re.lastIndex;
        continue;
      }
      if (m[5] !== undefined) {
        if (matchStart > last) tokens.push({ k: 'text', text: normalizePlainLatex(src.slice(last, matchStart)) });
        tokens.push({ k: 'math', tex: m[5], display: false, text: '$' + m[5] + '$' });
        last = re.lastIndex;
        continue;
      }
      if (m[6] !== undefined) {
        // Inline math match: m[6] may include 1 leading non-backslash character before '$'
        var lead = m[6].charAt(0) === '$' ? '' : m[6].charAt(0);
        var beforeEnd = matchStart + lead.length;
        if (beforeEnd > last) {
          tokens.push({ k: 'text', text: normalizePlainLatex(src.slice(last, beforeEnd)) });
        }
        tokens.push({ k: 'math', tex: m[7], display: false, text: '$' + m[7] + '$' });
        last = re.lastIndex;
        continue;
      }
      if (matchStart > last) {
        tokens.push({ k: 'text', text: normalizePlainLatex(src.slice(last, matchStart)) });
      }
      var leadWs = m[1] || '';
      var cmdBody = m[2] || '';
      var citeM = cmdBody.match(
        /^(?:[cC]ite[a-zA-Z*]*|parencite|textcite|footcite|autocite)(?:\[([^\]]*)\])?(?:\[([^\]]*)\])?\{([^}]*)\}$/,
      );
      if (citeM) {
        if (leadWs) tokens.push({ k: 'text', text: ' ' });
        var opt = citeM[2] !== undefined ? citeM[2] : citeM[1];
        var resolved = resolveCiteBracket(citeM[3], opt, maps);
        tokens.push({ k: 'cite', text: resolved.text, keys: resolved.keys });
        last = re.lastIndex;
        continue;
      }
      var refM = cmdBody.match(/^(eqref|ref|autoref|cref|Cref|pageref)\{([^}]*)\}$/);
      if (refM) {
        if (leadWs) tokens.push({ k: 'text', text: normalizePlainLatex(leadWs) });
        var refCmd = refM[1];
        var label = String(refM[2] || '').trim();
        var refVal = (maps && maps.refText && maps.refText[label]) || '??';
        if (refCmd === 'eqref' && refVal.charAt(0) !== '(') refVal = '(' + refVal + ')';
        tokens.push({ k: 'ref', label: label, text: refVal });
        last = re.lastIndex;
        continue;
      }
      var fmtM = cmdBody.match(/^(emph|textit|textbf|texttt|textrm|mathrm|text)\{([^{}]*)\}$/);
      if (fmtM) {
        if (leadWs) tokens.push({ k: 'text', text: normalizePlainLatex(leadWs) });
        var fmtCmd = fmtM[1];
        var inner = normalizePlainLatex(fmtM[2]);
        var kind =
          fmtCmd === 'emph' || fmtCmd === 'textit'
            ? 'emph'
            : fmtCmd === 'textbf'
              ? 'strong'
              : fmtCmd === 'texttt'
                ? 'code'
                : 'text';
        tokens.push({ k: kind, text: inner });
        last = re.lastIndex;
        continue;
      }
      tokens.push({ k: 'text', text: normalizePlainLatex(m[0]) });
      last = re.lastIndex;
    }
    if (last < src.length) {
      tokens.push({ k: 'text', text: normalizePlainLatex(src.slice(last)) });
    }
    return tokens;
  }

  function formatLatexForDisplay(rawLatex, maps) {
    var tokens = tokenizeLatexForDisplay(rawLatex, maps);
    var out = '';
    for (var i = 0; i < tokens.length; i++) out += tokens[i].text;
    return out;
  }

  function renderFormattedLatexNodes(rawLatex, maps, keyPrefix, compactMath = false) {
    var tokens = tokenizeLatexForDisplay(rawLatex, maps);
    var prefix = keyPrefix || 'fl';
    var hasKatex = typeof window !== 'undefined' && window.katex && typeof window.katex.renderToString === 'function';
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      var key = prefix + '-' + i;
      if (tok.k === 'cite') {
        out.push(
          h(
            'span',
            { key: key, className: 'pr-cite', 'data-pr-hint': tok.keys && tok.keys.length ? '[' + tok.keys.join(', ') + ']' : undefined },
            tok.text,
          ),
        );
      } else if (tok.k === 'ref') {
        out.push(
          h(
            'span',
            { key: key, className: 'pr-ref', 'data-pr-hint': tok.label ? '\\ref{' + tok.label + '}' : undefined },
            tok.text,
          ),
        );
      } else if (tok.k === 'emph') {
        out.push(h('em', { key: key }, tok.text));
      } else if (tok.k === 'strong') {
        out.push(h('strong', { key: key }, tok.text));
      } else if (tok.k === 'code') {
        out.push(h('code', { key: key, className: 'pr-inline-code' }, tok.text));
      } else if (tok.k === 'math') {
        var mClean = String(tok.tex || '').trim();
        var cachedHtml =
          mathQueue(maps).cache.get(annoMathKey(mClean, tok.display)) ||
          (!tok.display && maps && maps.mathHtml && maps.mathHtml[mClean]) ||
          '';
        if (cachedHtml) {
          out.push(
            h('span', {
              key: key,
              className: fx.cls('pr-math', tok.display ? 'pr-math-display' : ''),
              dangerouslySetInnerHTML: { __html: cachedHtml },
            }),
          );
          continue;
        }
        if (hasKatex) {
          try {
            var html = window.katex.renderToString(mClean, { throwOnError: false, displayMode: !!tok.display });
            out.push(
              h('span', {
                key: key,
                className: fx.cls('pr-math', tok.display ? 'pr-math-display' : ''),
                dangerouslySetInnerHTML: { __html: html },
              }),
            );
            continue;
          } catch (error) {
            /* fall through to plain text */
          }
        }
        out.push(tok.text);
      } else {
        let text = tok.text;
        if (compactMath && tokens[i - 1]?.display) text = text.replace(/^[ \t]*\r?\n/, '');
        if (compactMath && tokens[i + 1]?.display) text = text.replace(/\r?\n[ \t]*$/, '');
        out.push(text);
      }
    }
    return out;
  }

  var EN_ABBREV_RE =
    /(?:^|[\s([{"'“‘])(?:e\.g|i\.e|et\s+al|etc|vs|cf|Fig|Figs|Eq|Eqs|Sec|Secs|Thm|Lem|Prop|Cor|Def|Rem|Assump|Ref|Refs|No|Vol|pp|Dr|Prof|Mr|Ms|Mrs|St|Jr|Sr|al|[A-Z])$/;

  function splitEnLatexSentences(rawText) {
    var src = String(rawText || '');
    if (!src.trim()) return [];
    var out = [];
    var start = 0;
    var braceDepth = 0;
    var inMath = false;
    var n = src.length;
    for (var i = 0; i < n; i++) {
      var ch = src.charAt(i);
      if (ch === '\\' && i + 1 < n) {
        i += 1;
        continue;
      }
      if (ch === '$') {
        inMath = !inMath;
        continue;
      }
      if (!inMath) {
        if (ch === '{') {
          braceDepth += 1;
          continue;
        }
        if (ch === '}' && braceDepth > 0) {
          braceDepth -= 1;
          continue;
        }
      }
      if (inMath || braceDepth > 0) continue;
      var chineseEnd = /[。！？…]/.test(ch);
      if (chineseEnd && /[。！？…]/.test(src.charAt(i + 1))) continue;
      if (chineseEnd || ch === '.' || ch === '!' || ch === '?') {
        if (ch === '.') {
          var prevCh = i > 0 ? src.charAt(i - 1) : '';
          var nextCh = i + 1 < n ? src.charAt(i + 1) : '';
          if (prevCh >= '0' && prevCh <= '9' && nextCh >= '0' && nextCh <= '9') continue;
          if (nextCh === '.' || prevCh === '.') continue;
          var beforeDot = src.slice(start, i);
          if (EN_ABBREV_RE.test(beforeDot)) continue;
        }
        var end = i + 1;
        while (end < n && /[)\]'"”’）】」』》〉]/.test(src.charAt(end))) end += 1;
        if (end < n && (chineseEnd ? /[，、；：,:;]/.test(src.charAt(end)) : !/\s/.test(src.charAt(end)))) continue;
        while (end < n && /\s/.test(src.charAt(end))) end += 1;
        var seg = src.slice(start, end);
        if (seg.trim()) out.push(seg);
        start = end;
        i = end - 1;
      }
    }
    if (start < n) {
      var tail = src.slice(start);
      if (tail.trim()) out.push(tail);
      else if (out.length) out[out.length - 1] += tail;
    }
    return out.length ? out : [src];
  }

  function splitZhSentences(rawText) {
    var src = String(rawText || '');
    if (!src.trim()) return [];
    var out = [];
    var start = 0;
    var braceDepth = 0;
    var inMath = false;
    var n = src.length;
    for (var i = 0; i < n; i++) {
      var ch = src.charAt(i);
      if (ch === '\\' && i + 1 < n) {
        i += 1;
        continue;
      }
      if (ch === '$') {
        inMath = !inMath;
        continue;
      }
      if (!inMath) {
        if (ch === '{') {
          braceDepth += 1;
          continue;
        }
        if (ch === '}' && braceDepth > 0) {
          braceDepth -= 1;
          continue;
        }
      }
      if (inMath || braceDepth > 0) continue;
      if (ch === '。' || ch === '！' || ch === '？') {
        var end = i + 1;
        while (end < n && /[”’」』）)\s]/.test(src.charAt(end))) end += 1;
        var seg = src.slice(start, end);
        if (seg.trim()) out.push(seg);
        start = end;
        i = end - 1;
      }
    }
    if (start < n) {
      var tail = src.slice(start);
      if (tail.trim()) out.push(tail);
      else if (out.length) out[out.length - 1] += tail;
    }
    return out.length ? out : [src];
  }

  function buildAlignedBilingualNodes(rawEn, rawZh, docMaps, keyPrefix, selectedKeys) {
    var enSents = splitEnLatexSentences(rawEn);
    var zhSents = splitZhSentences(rawZh);
    var prefix = keyPrefix || 'mod';
    var enLen = enSents.length;
    var zhLen = zhSents.length;
    var groups = Math.max(1, zhLen > 0 && enLen > 0 ? Math.min(enLen, zhLen) : Math.max(enLen, zhLen, 1));

    function sidFor(idx, len) {
      var bucket = len === groups ? idx : Math.min(groups - 1, Math.floor((idx * groups) / Math.max(1, len)));
      return prefix + ':' + bucket;
    }

    var enNodes = enSents.map(function (seg, i) {
      var sid = sidFor(i, enLen);
      return h(
        'span',
        quoteSentenceProps(prefix + '-en-' + i, sid, selectedKeys),
        renderFormattedLatexNodes(seg, docMaps, prefix + '-e' + i),
      );
    });
    var zhNodes = zhSents.map(function (seg, j) {
      var sid = sidFor(j, zhLen);
      return h(
        'span',
        quoteSentenceProps(prefix + '-zh-' + j, sid, selectedKeys),
        renderFormattedLatexNodes(seg, docMaps, prefix + '-z' + j),
      );
    });
    return { enNodes: enNodes, zhNodes: zhNodes };
  }

  function quoteSentenceProps(key, sid, selectedKeys) {
    return {
      key: key,
      className: fx.cls('pr-sent', selectedKeys?.has(key) && 'pr-selected'),
      'data-sid': sid,
      'data-pr-quote-key': key,
    };
  }

  function renderPassagePanes(enContent, zhContent, isChinese) {
    return h(
      'div',
      { className: 'prfx-anno-dual' },
      h(
        'div',
        { className: 'prfx-anno-pane' },
        h('div', { className: 'prfx-anno-pane-tag', 'data-prfx-ignore-selection': '1' }, PR.tf(isChinese ? 'fx.manuscriptOriginal' : 'fx.annotationPaneEn')),
        enContent,
      ),
      zhContent ? h(
        'div',
        { className: 'prfx-anno-pane' },
        h('div', { className: 'prfx-anno-pane-tag', 'data-prfx-ignore-selection': '1' }, PR.tf('fx.annotationPaneZh')),
        zhContent,
      ) : null,
    );
  }

  /* ------------------------------------------------------------------ */
  /* Box 1: Unified Passage Display (Modified EN+ZH / Diff / Original)   */
  /* ------------------------------------------------------------------ */

  function OriginalBilingualContent(props) {
    var block = props.block;
    var blockId = props.blockId;
    var sentenceId = props.sentenceId || '';
    var fallbackQuote = props.fallbackQuote;
    const sentenceIds = props.sentenceIds;
    var fctx = props.fctx;
    const showZh = props.showZh;
    fx.useSignal('translation');
    fx.useSignal('anno-math');
    var zhPair = React.useState({ busy: false, localZh: '' });
    var zhState = zhPair[0];
    var setZhState = zhPair[1];

    React.useEffect(
      function () {
        setZhState({ busy: false, localZh: '' });
      },
      [blockId, sentenceId],
    );

    var zhMap = showZh ? fx.zhMapOf(fctx) || {} : null;
    var docMaps = buildDocSymbolMaps(fx.doc(fctx));

    React.useEffect(
      function () {
        if (showZh && zhState.localZh) ensureAnnoMathRendered([zhState.localZh], docMaps);
      },
      [showZh, zhState.localZh, docMaps],
    );
    var groups = getBlockSentenceGroups(block);
    var enNodes = [];
    var zhNodes = [];
    var enSids = [];
    var hasAnyZh = false;
    var targetPlainForTranslate = '';

    if (block && groups.length > 0 && typeof PR.renderInline === 'function') {
      for (var g = 0; g < groups.length; g++) {
        var group = groups[g];
        var owner = group.ownerBlock || block;
        var ownerId = owner.id || blockId;
        var runs = group.runs || [];
        var sentences = group.sentences || [];
        var groupEn = [];
        var groupZh = [];
        if (sentences.length > 0) {
          for (var s = 0; s < sentences.length; s++) {
            var sent = sentences[s];
            var sid = unitSid(ownerId, group, sent);
            if (sentenceId && !(sentenceIds?.length ? sentenceIds.includes(sid) : sid === sentenceId)) continue;
            var from = Math.max(0, Number(sent.r0) || 0);
            var to = sent.r1 == null ? from : Number(sent.r1);
            var slice = runs.slice(from, to + 1);
            if (sentenceId) targetPlainForTranslate = runsReadableText(slice);
            enSids.push(sid);
            groupEn.push(
              h('span', quoteSentenceProps('en-' + sid, sid, props.selectedKeys), PR.renderInline(slice, fctx)),
            );
            if (!showZh) continue;
            var unit = lookupZhUnit(zhMap, ownerId, group, sent);
            var zhText = zhTextOf(unit);
            if (zhText) {
              hasAnyZh = true;
              var blockLike = runs !== owner.runs ? Object.assign({}, owner, { runs: runs }) : owner;
              var zhRuns = typeof PR.buildZhRuns === 'function' ? PR.buildZhRuns(blockLike, sent, zhText) : [{ k: 'text', v: zhText }];
              groupZh.push(
                h('span', quoteSentenceProps('zh-' + sid, sid, props.selectedKeys), PR.renderInline(zhRuns, fctx)),
              );
            }
          }
        } else if (!sentenceId) {
          groupEn.push(h(React.Fragment, { key: 'en-raw-' + g }, PR.renderInline(runs, fctx)));
        }
        if (groupEn.length) enNodes.push(h('div', { key: 'g-en-' + g, style: enNodes.length > 0 ? { marginTop: '.35em' } : undefined }, groupEn));
        if (groupZh.length) zhNodes.push(h('div', { key: 'g-zh-' + g, style: zhNodes.length > 0 ? { marginTop: '.35em' } : undefined }, groupZh));
      }
    }

    var translateOriginal = function () {
      if (zhState.busy) return;
      var text = targetPlainForTranslate || (block ? fx.model.blockPlainText(block).replace(/\s+/g, ' ').trim() : String(fallbackQuote || '').trim());
      if (!text) return;
      var contextText = block ? fx.model.blockPlainText(block).replace(/\s+/g, ' ').trim().slice(0, 2400) : text.slice(0, 2400);
      setZhState({ busy: true, localZh: '' });
      PR.api
        .call('translateSelection', { text: text.slice(0, 2400), context: contextText, ...PR.translation?.context(fctx) })
        .then(function (res) {
          var zh = res && res.zh ? String(res.zh).trim() : '';
          setZhState({ busy: false, localZh: zh || '' });
          if (!zh) fx.toastFor(fctx, PR.tf('fx.translateFailed'), 'error');
        })
        .catch(function (error) {
          setZhState({ busy: false, localZh: '' });
          fx.toastFor(fctx, PR.tf('fx.translateHttp', { message: fx.errorText(error) }), 'error');
        });
    };

    var localZhNodes = null;
    if (showZh && !hasAnyZh && zhState.localZh) {
      var localSents = splitZhSentences(zhState.localZh);
      localZhNodes = localSents.map(function (seg, idx) {
        var sid = enSids.length
          ? enSids[Math.min(enSids.length - 1, Math.floor((idx * enSids.length) / Math.max(1, localSents.length)))]
          : 'orig:' + idx;
        return h('span', quoteSentenceProps('lzh-' + idx, sid, props.selectedKeys), renderFormattedLatexNodes(seg, docMaps, 'lzh-' + idx));
      });
    }

    return renderPassagePanes(
      h('div', { className: 'prfx-anno-en' }, enNodes.length ? enNodes : String(fallbackQuote || '')),
      !showZh ? null : hasAnyZh
        ? h('div', { className: 'prfx-anno-zh' }, zhNodes)
        : localZhNodes
          ? h('div', { className: 'prfx-anno-zh' }, localZhNodes)
          : h(
              'div',
              { className: 'prfx-anno-zh-empty', 'data-prfx-ignore-selection': '1' },
              h('span', null, PR.tf('fx.annotationNoZhYet')),
              fx.ui.button(
                { size: 'sm', icon: 'translate', disabled: zhState.busy, onClick: translateOriginal },
                zhState.busy ? PR.tf('fx.annotationTranslatingBlock') : PR.tf('fx.annotationTranslateBlock'),
              ),
            ),
      fx.doc(fctx)?.language === 'zh',
    );
  }

  function EquationDraftPreview({ latex, macros }) {
    const [rendered, setRendered] = React.useState(null);
    React.useEffect(() => {
      const content = latex.trim();
      const tex = content.startsWith('\\[') && content.endsWith('\\]') ||
        content.startsWith('$$') && content.endsWith('$$') ? content.slice(2, -2) : content;
      let active = true;
      const timer = window.setTimeout(() => {
        PR.api.call('renderMath', { items: [{ tex, display: true }], macros })
          .then((reply) => { if (active) setRendered({ latex, html: reply.items?.[0]?.html }); })
          .catch(() => { if (active) setRendered({ latex }); });
      }, 120);
      return () => { active = false; window.clearTimeout(timer); };
    }, [latex, macros]);
    if (rendered?.latex !== latex || !rendered.html) return h('code', { className: 'prfx-anno-equation-source' }, latex);
    return h('div', { dangerouslySetInnerHTML: { __html: rendered.html } });
  }

  function PassageBox(props) {
    var block = props.block;
    var blockId = props.blockId;
    var sentenceId = props.sentenceId || '';
    var fallbackQuote = props.fallbackQuote;
    var draft = props.draft;
    var noteText = props.noteText || '';
    var liveAnnotation = props.liveAnnotation;
    var editedProposed = props.editedProposed;
    var setEditedProposed = props.setEditedProposed;
    var onManualApplied = props.onManualApplied;
    var fctx = props.fctx;
    const isEquation = block?.t === 'eq';
    const isChinese = fx.doc(fctx)?.language === 'zh';
    const showZh = props.showZh && !isEquation;
    fx.useSignal('anno-math');

    const staleProposal = !!liveAnnotation?.patchIssue;
    const revisionBase = !staleProposal && liveAnnotation?.revisionBase;
    var hasAiPatch = !staleProposal && hasApplicablePatch(liveAnnotation);
    var ai = liveAnnotation && liveAnnotation.aiResponse;
    var isApplied = !!(liveAnnotation && liveAnnotation.status === 'applied');
    var aiProvidedZh = revisionBase?.zh || (ai && ai.proposedZh) || '';

    var modePair = React.useState(hasAiPatch || revisionBase ? 'modified' : 'original');
    var viewMode = modePair[0];
    var setViewMode = modePair[1];
    var tweakPair = React.useState(false);
    var tweakOpen = tweakPair[0];
    var setTweakOpen = tweakPair[1];
    var manualPair = React.useState({
      loaded: false,
      loading: false,
      originalLatex: '',
      draftLatex: '',
      applying: false,
      error: '',
    });
    var manual = manualPair[0];
    var setManual = manualPair[1];
    var ctxParaPair = React.useState(false);
    var showParaCtx = ctxParaPair[0];
    var setShowParaCtx = ctxParaPair[1];
    var propZhPair = React.useState({ busy: false, zh: '', failed: false });
    var propZh = propZhPair[0];
    var setPropZh = propZhPair[1];
    var boxRef = React.useRef(null);
    var manualLoadKeyRef = React.useRef('');

    var manualChanged = !hasAiPatch && !isApplied && !!manual.originalLatex && manual.draftLatex !== manual.originalLatex;
    var hasPatch = hasAiPatch || !!revisionBase || manualChanged;
    var activeOriginal = hasAiPatch ? ai.originalLatex : revisionBase
      ? (revisionBase.latex && liveAnnotation.aiHistory?.at(-1)?.originalLatex) || fallbackQuote || ''
      : manual.originalLatex || '';
    var activeProposed = hasAiPatch ? editedProposed || ai.proposedLatex : revisionBase?.latex ?? manual.draftLatex ?? '';
    const storedProposed = revisionBase?.latex ?? ai?.proposedLatex;
    var docMaps = buildDocSymbolMaps(fx.doc(fctx));
    var formattedOriginal = activeOriginal && !isEquation ? formatLatexForDisplay(activeOriginal, docMaps) : activeOriginal;
    var formattedProposed = activeProposed && !isEquation ? formatLatexForDisplay(activeProposed, docMaps) : activeProposed;
    const translationDomain = PR.translation?.context(fctx);
    const proposedKey = JSON.stringify([formattedProposed, translationDomain, fx.state(fctx)?.settings?.glossary || '']);
    var syncedProposedZh = showZh && propZh.zh ? syncZhCitationsWithEn(propZh.zh, activeProposed, docMaps) : '';

    React.useEffect(
      function () {
        if (!hasPatch || isEquation) return undefined;
        ensureAnnoMathRendered([activeProposed, syncedProposedZh], docMaps);
        return undefined;
      },
      [hasPatch, isEquation, activeProposed, syncedProposedZh, docMaps],
    );

    // Use the same current sentence as the bilingual preview, even when a
    // saved annotation still carries a quote from an earlier document.
    const currentSentence = sentenceId && !hasAiPatch && !revisionBase && !isApplied &&
      !(liveAnnotation?.anchorSentenceIds?.length > 1)
      ? resolveSentenceBySid(fx.doc(fctx), blockId, sentenceId) : null;
    const manualQuote = String(currentSentence?.readableText || fallbackQuote || '').trim();
    // Reset default tab & manual tweak state whenever target annotation changes
    var targetKey = blockId + '|' + sentenceId + '|' + (liveAnnotation ? liveAnnotation.id : '') + '|' +
      (hasAiPatch ? 'review' : revisionBase ? 'followup' : 'original|' + manualQuote);
    React.useEffect(
      function () {
        manualLoadKeyRef.current = '';
        setViewMode(hasAiPatch || revisionBase ? 'modified' : 'original');
        setTweakOpen(false);
        setShowParaCtx(false);
        setManual({
          loaded: false,
          loading: false,
          originalLatex: '',
          draftLatex: '',
          applying: false,
          error: '',
        });
      },
      [targetKey],
    );

    // Load exact raw .tex source when opening manual tweak on a sentence/paragraph without an AI proposal
    React.useEffect(
      function () {
        if (!tweakOpen || hasAiPatch || revisionBase || isApplied) return undefined;
        if (manualLoadKeyRef.current === targetKey) return undefined;
        manualLoadKeyRef.current = targetKey;
        if (isEquation) {
          const original = block.sourceLatex;
          setManual({ loaded: true, loading: false, originalLatex: original, draftLatex: original, applying: false, error: '' });
          return undefined;
        }
        var projectRoot = fx.projectRoot(fctx);
        var relPath = fx.relPath(fctx);
        var seed = manualQuote;
        function unavailable() {
          manualLoadKeyRef.current = '';
          setManual({ loaded: false, loading: false, originalLatex: '', draftLatex: '', applying: false,
            error: PR.tf('fx.manualSentenceUnavailable') });
        }
        if (!projectRoot || !relPath) {
          if (sentenceId) return unavailable();
          setManual({ loaded: true, loading: false, originalLatex: seed, draftLatex: seed, applying: false, error: '' });
          return undefined;
        }
        var cancelled = false;
        var finished = false;
        setManual(function (prev) {
          return Object.assign({}, prev, { loading: true, error: '' });
        });
        PR.api
          .call(
            'locateAnnotationLatex',
            {
              projectRoot: projectRoot,
              relPath: relPath,
              file: (draft && draft.file) || relPath,
              line: (draft && draft.line) || 0,
              sentenceId: sentenceId,
              quote: seed,
            },
            { timeout: 6000 },
          )
          .then(function (res) {
            finished = true;
            if (cancelled) return;
            if (sentenceId && (!res?.matchedExact || !res.originalLatex?.trim())) return unavailable();
            var orig = res && typeof res.originalLatex === 'string' && res.originalLatex.trim() ? res.originalLatex : seed;
            setManual({ loaded: true, loading: false, originalLatex: orig, draftLatex: orig, applying: false, error: '' });
          })
          .catch(function () {
            finished = true;
            if (cancelled) return;
            if (sentenceId) return unavailable();
            setManual({ loaded: true, loading: false, originalLatex: seed, draftLatex: seed, applying: false, error: '' });
          });
        return function () {
          cancelled = true;
          if (!finished && manualLoadKeyRef.current === targetKey) {
            manualLoadKeyRef.current = '';
          }
        };
      },
      [tweakOpen, hasAiPatch, revisionBase, isApplied, targetKey, block, isEquation],
    );

    // Auto-translate the modified English into Chinese (debounced while typing in tweak box)
    React.useEffect(
      function () {
        if (!showZh) return undefined;
        if (!hasPatch || !formattedProposed) {
          setPropZh({ busy: false, zh: '', failed: false });
          return undefined;
        }
        if (aiProvidedZh && activeProposed === storedProposed) {
          setPropZh({ busy: false, zh: aiProvidedZh, failed: false });
          return undefined;
        }
        if (proposedZhCache[proposedKey]) {
          setPropZh({ busy: false, zh: proposedZhCache[proposedKey], failed: false });
          return undefined;
        }
        var cancelled = false;
        var timer = 0;
        function runTranslate() {
          if (cancelled) return;
          setPropZh({ busy: true, zh: '', failed: false });
          var contextText = block ? fx.model.blockPlainText(block).replace(/\s+/g, ' ').trim().slice(0, 2000) : formattedProposed.slice(0, 2000);
          PR.api
            .call('translateSelection', { text: formattedProposed.slice(0, 2400), context: contextText, ...translationDomain })
            .then(function (res) {
              if (cancelled) return;
              var zh = res && res.zh ? String(res.zh).trim() : '';
              if (zh) {
                proposedZhCache[proposedKey] = zh;
                setPropZh({ busy: false, zh: zh, failed: false });
              } else {
                setPropZh({ busy: false, zh: '', failed: true });
              }
            })
            .catch(function () {
              if (!cancelled) setPropZh({ busy: false, zh: '', failed: true });
            });
        }
        if (tweakOpen) {
          timer = window.setTimeout(runTranslate, 600);
        } else {
          runTranslate();
        }
        return function () {
          cancelled = true;
          if (timer) window.clearTimeout(timer);
        };
      },
      [showZh, hasPatch, activeProposed, storedProposed, proposedKey, aiProvidedZh, tweakOpen],
    );

    // Hover sentence alignment inside Box 1
    React.useEffect(function () {
      var el = boxRef.current;
      if (!el || !el.addEventListener) return undefined;
      var activeSid = '';
      function toggle(sid, on) {
        if (!sid) return;
        try {
          var esc = sid.replace(/(["\\])/g, '\\$1');
          var nodes = el.querySelectorAll('[data-sid="' + esc + '"]');
          for (var i = 0; i < nodes.length; i++) {
            if (on) nodes[i].classList.add('pr-hl');
            else nodes[i].classList.remove('pr-hl');
          }
        } catch (error) {
          /* ignore */
        }
      }
      function onOver(event) {
        var span = closestAttr(event.target, 'data-sid');
        var sid = span && el.contains(span) ? span.getAttribute('data-sid') : '';
        if (sid === activeSid) return;
        toggle(activeSid, false);
        activeSid = sid;
        toggle(activeSid, true);
      }
      function onLeave() {
        toggle(activeSid, false);
        activeSid = '';
      }
      el.addEventListener('mouseover', onOver);
      el.addEventListener('mouseleave', onLeave);
      return function () {
        el.removeEventListener('mouseover', onOver);
        el.removeEventListener('mouseleave', onLeave);
      };
    }, []);

    // Build optional surrounding paragraph context for single-sentence mode
    var paraContextNodes = [];
    if (sentenceId && block && typeof PR.renderInline === 'function') {
      var groups = getBlockSentenceGroups(block);
      for (var g = 0; g < groups.length; g++) {
        var group = groups[g];
        var owner = group.ownerBlock || block;
        var ownerId = owner.id || blockId;
        var runs = group.runs || [];
        var sentences = group.sentences || [];
        var groupCtx = [];
        for (var s = 0; s < sentences.length; s++) {
          var sent = sentences[s];
          var sid = unitSid(ownerId, group, sent);
          var from = Math.max(0, Number(sent.r0) || 0);
          var to = sent.r1 == null ? from : Number(sent.r1);
          groupCtx.push(
            h('span', { key: 'ctx-' + g + '-' + s, className: sid === sentenceId ? 'prfx-anno-ctxpara-hi' : undefined }, PR.renderInline(runs.slice(from, to + 1), fctx)),
          );
        }
        if (groupCtx.length) paraContextNodes.push(h('div', { key: 'g-ctx-' + g, style: paraContextNodes.length > 0 ? { marginTop: '.3em' } : undefined }, groupCtx));
      }
    }

    var effectiveMode = hasPatch ? viewMode : 'original';
    var headerLabel = revisionBase && effectiveMode === 'modified'
      ? PR.tf('fx.aiPreviousDraftHeader')
      : isEquation && effectiveMode !== 'diff'
      ? PR.tf(effectiveMode === 'modified' ? 'fx.annotationEquationProposed' : 'fx.annotationEquationOriginal')
      : isChinese
        ? PR.tf(effectiveMode === 'modified' ? 'fx.manuscriptRevised' : effectiveMode === 'diff' ? 'fx.manuscriptCompare' : 'fx.manuscriptTarget')
      : !hasPatch
      ? sentenceId
        ? PR.tf('fx.annotationSentenceLabel')
        : PR.tf('fx.annotationBilingualLabel')
      : effectiveMode === 'modified'
        ? manualChanged
          ? PR.tf('fx.manualEditHeader')
          : PR.tf('fx.aiModifiedHeader')
        : effectiveMode === 'diff'
          ? PR.tf('fx.aiDiffHeader')
          : PR.tf('fx.aiOriginalHeader');

    var diffParts =
      hasPatch && formattedOriginal && (formattedProposed || revisionBase)
        ? computeWordDiff(formattedOriginal, formattedProposed)
        : null;

    var applyManualDirect = function () {
      if (manual.applying || !manualChanged) return;
      var projectRoot = fx.projectRoot(fctx);
      var relPath = fx.relPath(fctx);
      if (!projectRoot || !relPath) return;
      setManual(function (prev) {
        return Object.assign({}, prev, { applying: true, error: '' });
      });
      markSelfWrite();
      var annPayload = {
        blockId: blockId,
        file: (draft && draft.file) || relPath,
        sectionPath: (draft && draft.sectionPath) || [],
        line: (draft && draft.line) || 0,
        quote: manualQuote || manual.originalLatex.trim(),
        note: String(noteText || '').trim(),
      };
      if (sentenceId) annPayload.sentenceId = sentenceId;
      if (isEquation) annPayload.kind = 'equation';
      if (draft && draft.annotationId) annPayload.id = draft.annotationId;
      else if (liveAnnotation && liveAnnotation.id) annPayload.id = liveAnnotation.id;

      PR.api
        .call('applyDirectManualEdit', {
          projectRoot: projectRoot,
          relPath: relPath,
          annotation: annPayload,
          think: props.think,
          originalLatex: manual.originalLatex,
          proposedLatex: manual.draftLatex,
        })
        .then(function () {
          markSelfWrite();
          return refreshAnnotations(fctx, true);
        })
        .then(function () {
          var actions = fx.actions(fctx);
          if (actions && typeof actions.reload === 'function') {
            return Promise.resolve(actions.reload());
          }
          return undefined;
        })
        .then(function () {
          markSelfWrite();
          fx.toastFor(fctx, PR.tf('fx.manualEditAppliedToast'), 'success');
          if (typeof onManualApplied === 'function') onManualApplied();
        })
        .catch(function (error) {
          setManual(function (prev) {
            return Object.assign({}, prev, {
              applying: false,
              error: PR.tf('fx.aiApplyFailed', { message: fx.errorText(error) }),
            });
          });
        });
    };

    const selectionScope = 'annotation:' + draft.seq + ':' + effectiveMode;
    const selection = fx.state(fctx)?.selection;
    const selectedKeys = selection?.scope === selectionScope ? new Set(selection.sentenceKeys) : null;
    var alignedMod = hasPatch && !isEquation ? buildAlignedBilingualNodes(activeProposed, syncedProposedZh, docMaps, 'mod', selectedKeys) : null;

    var proposedZhNode = !showZh || (revisionBase && !activeProposed) ? null : syncedProposedZh
      ? h('div', { className: 'prfx-anno-zh' }, alignedMod && alignedMod.zhNodes.length ? alignedMod.zhNodes : renderFormattedLatexNodes(syncedProposedZh, docMaps, 'mzh'))
      : propZh.busy
        ? h('div', { className: 'prfx-anno-zh-empty', 'data-prfx-ignore-selection': '1' }, h('span', null, PR.tf('fx.aiTranslatingProposed')))
        : h(
            'div',
            { className: 'prfx-anno-zh-empty', 'data-prfx-ignore-selection': '1' },
            h('span', null, PR.tf('fx.annotationNoZhYet')),
            fx.ui.button(
              {
                size: 'sm',
                icon: 'translate',
                onClick: function () {
                  delete proposedZhCache[proposedKey];
                  setPropZh({ busy: true, zh: '', failed: false });
                  PR.api
                    .call('translateSelection', { text: formattedProposed.slice(0, 2400), context: formattedProposed.slice(0, 2400), ...translationDomain })
                    .then(function (res) {
                      var zh = res && res.zh ? String(res.zh).trim() : '';
                      if (zh) proposedZhCache[proposedKey] = zh;
                      setPropZh({ busy: false, zh: zh, failed: !zh });
                    })
                    .catch(function () {
                      setPropZh({ busy: false, zh: '', failed: true });
                    });
                },
              },
              PR.tf('fx.annotationTranslateBlock'),
            ),
          );

    var innerContent;
    if (revisionBase && effectiveMode === 'modified' && !activeProposed) {
      innerContent = h('p', { className: 'prfx-hint' }, PR.tf('fx.aiPreviousDraftDeleted'));
    } else if (isEquation && effectiveMode !== 'diff') {
      innerContent = h('div', { className: 'prfx-anno-pane prfx-anno-equation' },
        effectiveMode === 'modified'
          ? h(EquationDraftPreview, { latex: activeProposed, macros: fx.doc(fctx)?.mathMacros })
          : PR.renderEquationPreview(block),
      );
    } else if (effectiveMode === 'modified' && hasPatch) {
      innerContent = renderPassagePanes(
        h('div', { className: 'prfx-anno-en' }, alignedMod && alignedMod.enNodes.length ? alignedMod.enNodes : renderFormattedLatexNodes(activeProposed, docMaps, 'men')),
        proposedZhNode,
        isChinese,
      );
    } else if (effectiveMode === 'diff' && diffParts) {
      innerContent = renderPassagePanes(
        h(
          'div',
          { className: fx.cls('prfx-patch-diff-reading', isEquation && 'prfx-anno-equation-source') },
          diffParts.map(function (part, idx) {
            if (part.op === 'del') return h('del', { key: 'd' + idx, className: 'prfx-patch-del' }, part.text);
            if (part.op === 'ins') return h('ins', { key: 'i' + idx, className: 'prfx-patch-ins' }, part.text);
            return h('span', { key: 'e' + idx }, part.text);
          }),
        ),
        proposedZhNode,
        isChinese,
      );
    } else {
      innerContent = h(OriginalBilingualContent, {
        block: block,
        blockId: blockId,
        sentenceId: sentenceId,
        sentenceIds: liveAnnotation?.anchorSentenceIds,
        fallbackQuote: fallbackQuote,
        selectedKeys: selectedKeys,
        showZh: showZh,
        fctx: fctx,
      });
    }

    return h(
      'div',
      null,
      h(
        'div',
        { className: 'prfx-anno-bilingual-head', 'data-prfx-ignore-selection': '1' },
        h('div', { className: 'prfx-label', style: { marginBottom: 0 } }, headerLabel),
        h(
          'div',
          { className: 'prfx-row', style: { gap: '.45em', flexWrap: 'wrap' } },
          hasPatch
            ? h(
                'div',
                { className: 'prfx-view-tabs', role: 'tablist' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: fx.cls('prfx-view-tab', effectiveMode === 'modified' ? 'prfx-view-tab-on' : ''),
                    onClick: function () { setViewMode('modified'); },
                  },
                  PR.tf(revisionBase ? 'fx.aiViewPreviousDraft' : 'fx.aiViewModified'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: fx.cls('prfx-view-tab', effectiveMode === 'diff' ? 'prfx-view-tab-on' : ''),
                    onClick: function () { setViewMode('diff'); },
                  },
                  PR.tf('fx.aiViewDiff'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: fx.cls('prfx-view-tab', effectiveMode === 'original' ? 'prfx-view-tab-on' : ''),
                    onClick: function () { setViewMode('original'); },
                  },
                  PR.tf('fx.aiViewOriginal'),
                ),
              )
            : null,
          !isApplied && !staleProposal && !revisionBase
            ? h(
                'button',
                {
                  type: 'button',
                  className: fx.cls('prfx-tweak-btn', tweakOpen ? 'prfx-tweak-btn-on' : ''),
                  onClick: function () {
                    setTweakOpen(function (prev) {
                      var next = !prev;
                      if (next && hasAiPatch && viewMode === 'original') setViewMode('modified');
                      return next;
                    });
                  },
                },
                tweakOpen ? PR.tf('fx.manualEditClose') + ' ▴' : PR.tf('fx.manualEditBtn'),
              )
            : null,
        ),
      ),
      h(
        'div',
        {
          ref: boxRef,
          className: 'prfx-anno-bilingual',
          'data-pr-selectable': 'true',
          'data-pr-selection-scope': selectionScope,
          'data-block-id': blockId || undefined,
        },
        innerContent,
        tweakOpen && !isApplied && !revisionBase
          ? h(
              'div',
              { className: 'prfx-manual-edit-box', 'data-prfx-ignore-selection': '1' },
              !hasAiPatch && !manual.loaded && manual.error
                ? h('div', { className: 'prfx-err', role: 'alert' }, manual.error)
                : !hasAiPatch && !manual.loaded
                ? h('div', { className: 'prfx-hint' }, PR.tf('fx.manualEditLoading'))
                : h(
                    React.Fragment,
                    null,
                    h('textarea', {
                      className: 'prfx-textarea prfx-anno-textarea-md prfx-tweak-textarea',
                      style: { fontFamily: 'var(--pr-mono, monospace)', fontSize: '.86em' },
                      placeholder: PR.tf('fx.manualEditPlaceholder'),
                      value: hasAiPatch ? activeProposed : manual.draftLatex,
                      onChange: function (event) {
                        var val = event.target.value;
                        if (hasAiPatch) {
                          setEditedProposed(val);
                        } else {
                          var wasChanged = manual.draftLatex !== manual.originalLatex;
                          var nowChanged = val !== manual.originalLatex;
                          setManual(function (prev) {
                            return Object.assign({}, prev, { draftLatex: val, error: '' });
                          });
                          if (!wasChanged && nowChanged) setViewMode('diff');
                        }
                      },
                    }),
                    !hasAiPatch
                      ? h(
                          'div',
                          { className: 'prfx-manual-edit-bar' },
                          h('span', { className: 'prfx-hint' }, PR.tf('fx.manualEditHint')),
                          h(
                            'div',
                            { className: 'prfx-row', style: { gap: '.45em' } },
                            manualChanged
                              ? fx.ui.button(
                                  {
                                    size: 'sm',
                                    disabled: manual.applying,
                                    onClick: function () {
                                      setManual(function (prev) {
                                        return Object.assign({}, prev, { draftLatex: prev.originalLatex, error: '' });
                                      });
                                      setViewMode('original');
                                    },
                                  },
                                  PR.tf('fx.manualEditResetBtn'),
                                )
                              : null,
                            fx.ui.button(
                              {
                                size: 'sm',
                                className: 'prfx-btn-approve',
                                disabled: !manualChanged || manual.applying,
                                onClick: applyManualDirect,
                              },
                              manual.applying ? PR.tf('fx.aiApproving') : PR.tf('fx.manualEditApplyBtn'),
                            ),
                          ),
                        )
                      : null,
                    manual.error ? h('div', { className: 'prfx-err' }, manual.error) : null,
                  ),
            )
          : null,
        sentenceId && paraContextNodes.length
          ? h(
              'div',
              { 'data-prfx-ignore-selection': '1', style: { marginTop: '.45em' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'prfx-anno-quote-toggle',
                  onClick: function () {
                    setShowParaCtx(function (prev) { return !prev; });
                  },
                },
                showParaCtx ? PR.tf('fx.annotationHideParagraphCtx') + ' ▴' : PR.tf('fx.annotationShowParagraphCtx') + ' ▾',
              ),
              showParaCtx ? h('div', { className: 'prfx-anno-ctxpara' }, paraContextNodes) : null,
            )
          : null,
      ),
    );
  }

  /* ------------------------------------------------------------------ */
  /* Box 3: AI Review Reply & Approval Card (placed BELOW user's note)   */
  /* ------------------------------------------------------------------ */

  // Plain AI explanations sometimes omit the math delimiters. Recognize a
  // small notation vocabulary, not arbitrary identifiers, paths or commands.
  const bareReviewMath = (()=>{
    const group=/\{(?:[^{}\n]|\{[^{}\n]*\})*\}/.source;
    const greek=/\\(?:alpha|beta|[gG]amma|[dD]elta|varepsilon|epsilon|zeta|eta|[tT]heta|vartheta|iota|kappa|[lL]ambda|mu|nu|[xX]i|[pP]i|rho|[sS]igma|tau|[uU]psilon|[pP]hi|varphi|chi|[pP]si|[oO]mega|infty)(?![a-zA-Z])/.source;
    const decorated=/\\(?:hat|bar|tilde|dot|ddot|widehat|widetilde|vec|mathcal|mathbb|mathbf|boldsymbol|mathrm|sqrt)/.source+group;
    const symbol='(?:'+greek+'|'+decorated+'|'+/\\frac/.source+group+group+'|[a-zA-Z](?=[_^]))';
    const index='(?:[_^](?:'+group+'|'+greek+'|[a-zA-Z0-9]))';
    const atom=symbol+index+'{0,2}'+/(?:\([a-zA-Z0-9, ]{1,16}\))?/.source;
    const op=/[ \t]*(?:[=<>+−-]|\\(?:leq?|geq?|neq|approx|equiv)\b)[ \t]*/.source;
    const literal=/```[\s\S]*?```|`[^`\n]*`|(?:https?:\/\/|[a-zA-Z]:[\\/])\S+|\\(?:[a-zA-Z]*[cC]ite\w*|\w*ref|label|url|path|texttt)\*?(?:\[[^\]]*\]){0,2}\{[^}]*\}/.source;
    return new RegExp(literal+'|(?<![a-zA-Z0-9_:/\\\\])('+atom+'(?:'+op+'(?:'+atom+'|[0-9]+(?:[.][0-9]+)?|[a-zA-Z]))*)(?![a-zA-Z0-9_]|[.][a-zA-Z])','g');
  })();

  // Keep TeX out of the Markdown parser (notably *, pipes and alignment breaks).
  // Feed the exact same expressions to the asynchronous KaTeX renderer.
  function prepareReviewMarkdown(text) {
    const fragments = [];
    const input = String(text).replace(/\uE000/g, '\uFFFD').replace(
      /```[\s\S]*?```|`[^`\n]*`|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(?<!\\)\$[^$\n]+\$|\\begin\{(equation\*?|align\*?|gather\*?)\}[\s\S]*?\\end\{\1\}/g,
      (raw,env) => {
        if (raw.startsWith('`')) return raw;
        if (env) {
          const body = raw.slice(raw.indexOf('}')+1,raw.lastIndexOf('\\end'));
          const inner = env.startsWith('align')?'aligned':env.startsWith('gather')?'gathered':'';
          raw = '$$' + (inner ? '\\begin{'+inner+'}'+body+'\\end{'+inner+'}' : body) + '$$';
        }
        return '\uE000'+(fragments.push(raw)-1)+'\uE001';
      });
    const prepared=input.replace(bareReviewMath,(raw,tex)=>tex?
      '\uE000'+(fragments.push('\\('+tex+'\\)')-1)+'\uE001':raw);
    return { input:prepared, fragments };
  }

  function reviewMarkdown({ input, fragments }, maps, inline) {
    const render=value=>renderFormattedLatexNodes(
      value.replace(/\uE000(\d+)\uE001/g,(_,i)=>fragments[i]), maps,'review',true);
    return inline?render(input):PR.chat.renderAnswerBlocks(input,render);
  }

  function AnnotationMathText(props) {
    fx.useSignal('anno-math');
    const doc = fx.doc(props.fctx);
    const docMaps = doc ? buildDocSymbolMaps(doc) : null;
    const review = React.useMemo(() => props.inline || (props.markdown && PR.chat?.renderAnswerBlocks)
      ? prepareReviewMarkdown(props.text) : null, [props.markdown, props.inline, props.text]);
    React.useEffect(function () {
      ensureAnnoMathRendered(review ? review.fragments : [props.text], docMaps);
    }, [review, props.text, docMaps]);
    return h(props.inline?'span':'div', { className: props.className }, review
      ? reviewMarkdown(review, docMaps, props.inline) : renderFormattedLatexNodes(props.text, docMaps, 'review', true));
  }

  PR.AnnotationMathText=AnnotationMathText;

  function AiReplyBox(props) {
    var annotation = props.annotation;
    var editedProposed = props.editedProposed;
    var fctx = props.fctx;
    var onDone = props.onDone;
    var busyPair = React.useState('');
    var busyAction = busyPair[0];
    var setBusyAction = busyPair[1];
    var errPair = React.useState('');
    var errMsg = errPair[0];
    var setErrMsg = errPair[1];

    var annId = (annotation && annotation.id) || '';
    React.useEffect(
      function () {
        setErrMsg('');
        setBusyAction('');
      },
      [annId],
    );

    if (!annotation) return null;
    var ai = annotation.aiResponse;
    var prevHistory = !ai && Array.isArray(annotation.aiHistory) && annotation.aiHistory.length
      ? annotation.aiHistory[annotation.aiHistory.length - 1]
      : null;

    if (!ai && !prevHistory) return null;

    if (!ai && prevHistory) {
      return h(
        'div',
        { className: 'prfx-ai-card prfx-ai-card-followup', 'data-prfx-ignore-selection': '1' },
        h(
          'div',
          { className: 'prfx-ai-card-head' },
          h(
            'div',
            { className: 'prfx-ai-card-title' },
            h('span', null, PR.tf('fx.aiHistoryLabel')),
            h(
              'span',
              { className: 'prfx-ai-status prfx-ai-status-followup' },
              PR.tf('fx.aiStatusFollowUp', { n: annotation.revisionRound || 2 }),
            ),
          ),
        ),
        prevHistory.reply ? h(AnnotationMathText, { className: 'prfx-ai-reply', markdown:true, text: prevHistory.reply, fctx: fctx }) : null,
      );
    }

    var isApplied = annotation.status === 'applied';
    var hasPatch = hasApplicablePatch(annotation);
    var isDeclined = ai.decision === 'declined' || !hasPatch;
    var decisionLabel = isApplied
      ? PR.tf(annotation.coveredBy ? 'fx.aiCoveredByMerge' : 'fx.aiStatusApplied')
      : annotation.status === 'rejected' ? PR.tf('fx.aiStatusRejected')
      : annotation.patchIssue ? PR.tf('fx.aiSourceConflict')
      : ai.decision === 'modified'
        ? PR.tf('fx.aiDecisionModified')
        : ai.decision === 'clarify'
          ? PR.tf('fx.aiDecisionClarify')
          : PR.tf('fx.aiDecisionDeclined');

    var handleApprove = function () {
      if (busyAction) return;
      setBusyAction('apply');
      setErrMsg('');
      var custom = editedProposed && editedProposed !== ai.proposedLatex ? editedProposed : undefined;
      approveAndApplyPatch(fctx, annotation.id, custom, annotation.proposalVersion)
        .then(function () {
          setBusyAction('');
          fx.toastFor(fctx, PR.tf('fx.aiAppliedToast'), 'success');
          if (typeof onDone === 'function') onDone('applied');
        })
        .catch(function (error) {
          setBusyAction('');
          if (['PATCH_NOT_FOUND', 'AMBIGUOUS_PATCH', 'REVIEW_CHANGED'].includes(error.code)) void refreshAnnotations(fctx, true);
          setErrMsg(PR.tf('fx.aiApplyFailed', { message: fx.errorText(error) }));
        });
    };

    var handleRevert = function () {
      if (busyAction) return;
      setBusyAction('revert');
      setErrMsg('');
      revertAppliedPatch(fctx, annotation.id, props.revisionNote, props.think)
        .then(function (result) {
          setBusyAction('');
          const revised = result?.revisionRequested;
          fx.toastFor(fctx, PR.tf(revised ? 'fx.aiRevertedWithRevision' : 'fx.aiRevertedToast'), 'info');
          if (typeof onDone === 'function') onDone(revised ? 'revisionRequested' : 'reverted');
        })
        .catch(function (error) {
          setBusyAction('');
          setErrMsg(PR.tf('fx.aiRevertFailed', { message: fx.errorText(error) }));
        });
    };

    var handleAckDecline = function () {
      if (busyAction) return;
      setBusyAction('ack');
      setErrMsg('');
      const keepCurrent = annotation.patchIssue && !props.anchorMissing;
      acknowledgeDecline(fctx, annotation.id, props.anchorMissing, keepCurrent ? annotation.proposalVersion : undefined)
        .then(function () {
          setBusyAction('');
          if (keepCurrent) fx.toastFor(fctx, PR.tf('fx.aiSourceKeptToast'), 'info');
          if (typeof onDone === 'function') onDone('acked');
        })
        .catch(function (error) {
          setBusyAction('');
          setErrMsg(fx.errorText(error));
        });
    };

    var handleRetry = function () {
      if (busyAction || !props.onRetry) return;
      setBusyAction('retry');
      setErrMsg('');
      props.onRetry()
        .then(() => {
          setBusyAction('');
          fx.toastFor(fctx, PR.tf('fx.aiSourceRetryQueued'), 'info');
          onDone?.('revisionRequested');
        })
        .catch((error) => {
          setBusyAction('');
          setErrMsg(fx.errorText(error));
        });
    };

    return h(
      'div',
      {
        className: fx.cls(
          'prfx-ai-card',
          isApplied ? 'prfx-ai-card-applied' : isDeclined ? 'prfx-ai-card-declined' : '',
        ),
        'data-prfx-ignore-selection': '1',
      },
      h(
        'div',
        { className: 'prfx-ai-card-head' },
        h(
          'div',
          { className: 'prfx-ai-card-title' },
          h('span', null, PR.tf('fx.aiCardTitle')),
          h(
            'span',
            {
              className: fx.cls(
                'prfx-ai-status',
                isApplied ? 'prfx-ai-status-applied' : annotation.patchIssue ? 'prfx-ai-status-followup' :
                  isDeclined ? 'prfx-ai-status-declined' : 'prfx-ai-status-replied',
              ),
            },
            decisionLabel,
          ),
        ),
        annotation.file ? h('span', { className: 'prfx-code' }, annotation.file) : null,
      ),
      ai.reply ? h(AnnotationMathText, { className: 'prfx-ai-reply', markdown:true, text: ai.reply, fctx: fctx }) : null,
      annotation.status === 'replied' && hasPatch && annotation.proposalVersion && !props.anchorMissing && !annotation.patchIssue &&
        h(PR.WritingCheck, {
          key:JSON.stringify([annotation.id,annotation.proposalVersion,editedProposed,props.checkModel,PR.lang]),
          annotation, fctx, draft:editedProposed || undefined, model:props.checkModel,
          disabled:!!busyAction, dirty:props.dirty,
          onDeliver:async send => {
            setBusyAction('deliver');
            try {
              await send();
              await refreshAnnotations(fctx,true);
              fx.toastFor(fctx, PR.lang==='en'?'Feedback queued for revision':'已交付，待下一轮重改', 'info');
              onDone?.('revisionRequested');
            } finally { setBusyAction(''); }
          },
        }),
      isApplied && annotation.approval && annotation.approval.originalBackupPath
        ? h(
            'div',
            { className: 'prfx-ai-backup-note' },
            PR.tf('fx.aiBackupNotice', { path: annotation.approval.originalBackupPath }),
          )
        : null,
      annotation.patchIssue ? h('div', { className: 'prfx-hint', role: 'status' },
        PR.tf(props.anchorMissing ? 'fx.aiSourceUnlocated' :
          annotation.patchIssue === 'WRITING_ANCHOR' ? 'fx.aiEquationScopeHint' : 'fx.aiSourceConflictHint')) : null,
      errMsg ? h('div', { className: 'prfx-err' }, errMsg) : null,
      h(
        'div',
        { className: 'prfx-ai-card-actions' },
        annotation.status === 'replied' && hasPatch && !props.anchorMissing && !annotation.patchIssue
          ? fx.ui.button(
              {
                size: 'sm',
                className: 'prfx-btn-approve',
                disabled: !!busyAction,
                onClick: handleApprove,
              },
              busyAction === 'apply' ? PR.tf('fx.aiApproving') : PR.tf('fx.aiApproveBtn'),
            )
          : null,
        annotation.status === 'replied' && annotation.patchIssue && !props.anchorMissing && props.onRetry
          ? fx.ui.button({ size: 'sm', variant: 'primary', disabled: !!busyAction, onClick: handleRetry },
              PR.tf(busyAction === 'retry' ? 'fx.annotationSaving' : 'fx.aiSourceRetry'))
          : null,
        annotation.status === 'replied' && annotation.patchIssue && !props.anchorMissing && props.canKeepCurrent
          ? fx.ui.button({ size: 'sm', disabled: !!busyAction, onClick: handleAckDecline }, PR.tf('fx.aiSourceKeep'))
          : null,
        annotation.status === 'replied' && (!hasPatch || props.anchorMissing)
          ? fx.ui.button(
              {
                size: 'sm',
                variant: 'primary',
                disabled: !!busyAction,
                onClick: handleAckDecline,
              },
              PR.tf(props.anchorMissing ? 'fx.aiCloseUnlocatedReview' : 'fx.aiAcceptDeclineBtn'),
            )
          : null,
        isApplied && annotation.approval?.appliedProposed
          ? fx.ui.button(
              {
                size: 'sm',
                disabled: !!busyAction,
                onClick: handleRevert,
              },
              PR.tf(busyAction === 'revert' ? 'fx.aiReverting' : props.hasRevisionNote ? 'fx.aiRevertRequestRevision' : 'fx.aiRevertBtn'),
            )
          : null,
      ),
    );
  }

  /* ------------------------------------------------------------------ */
  /* clean 3-box annotation workspace overlay                            */
  /* ------------------------------------------------------------------ */

  function AnnotationEditor(props) {
    var fctx = props.fctx;
    fx.useSignal('annotations-ui');
    fx.useSignal('annotations');
    var prefs = fx.usePrefs(fctx);
    var request = ui.editor;
    var formPair = React.useState(null);
    var form = formPair[0];
    var setForm = formPair[1];
    var statusPair = React.useState({ saving: false, error: '' });
    var status = statusPair[0];
    var setStatus = statusPair[1];
    var conflictPair = React.useState(false);
    var showConflict = conflictPair[0];
    var setShowConflict = conflictPair[1];
    var editedPropPair = React.useState('');
    var editedProposed = editedPropPair[0];
    var setEditedProposed = editedPropPair[1];

    var formRef = fx.useLatest(form);
    var requestRef = fx.useLatest(request);
    var statusRef = fx.useLatest(status);
    var fctxRef = fx.useLatest(fctx);
    var noteTextareaRef = React.useRef(null);

    React.useEffect(
      function () {
        if (!request) {
          setForm(null);
          setShowConflict(false);
          setEditedProposed('');
          return;
        }
        setForm({ quote: request.quote || '', note: request.note || '', think: request.think });
        setStatus({ saving: false, error: '' });
        setShowConflict(false);
        setEditedProposed('');
      },
      [request && request.seq],
    );

    var closeWithAutoSave = React.useCallback(function () {
      var req = requestRef.current;
      var curForm = formRef.current;
      var curStatus = statusRef.current;
      if (!req || (curStatus && curStatus.saving)) return;
      var activeFctx = fctxRef.current || req.fctx;
      var dirty = isDraftDirty(req, curForm);
      var quote = curForm ? String(curForm.quote || '').trim() : '';
      var note = curForm ? String(curForm.note || '').trim() : '';
      var currentAnnotation = req.annotationId && findAnnotationById(activeFctx, req.annotationId);

      if (dirty && quote && (note || canSaveEmptyNote(currentAnnotation))) {
        setStatus({ saving: true, error: '' });
        persistAnnotationDraft(activeFctx, req, { quote, note, think: curForm.think })
          .then(function () {
            fx.toastFor(activeFctx, PR.tf('fx.annotationAutoSavedToast'), 'success');
            closeEditor();
          })
          .catch(function (error) {
            setStatus({ saving: false, error: PR.tf('fx.annotationSaveFailed', { message: fx.errorText(error) }) });
          });
        return;
      }
      closeEditor();
    }, []);

    React.useEffect(
      function () {
        if (!request) return undefined;
        function onKeyDown(event) {
          if (!event || event.key !== 'Escape') return;
          if (typeof document !== 'undefined' && document.querySelector && document.querySelector('.prfx-selpop')) {
            return;
          }
          event.stopPropagation();
          closeWithAutoSave();
        }
        document.addEventListener('keydown', onKeyDown);
        return function () {
          document.removeEventListener('keydown', onKeyDown);
        };
      },
      [request && request.seq, closeWithAutoSave],
    );

    if (!request || !form) return h(PR.DialogPresence, { layer: null });

    var currentFctx = fctx || request.fctx;
    var doc = currentFctx ? fx.doc(currentFctx) : null;
    const liveTarget = resolveDraftTarget(currentFctx, request);
    const anchorMissing = !liveTarget;
    const passageDraft = liveTarget && liveTarget !== request ? {
      ...request, blockId: liveTarget.blockId, sentenceId: liveTarget.sentenceId,
      file: liveTarget.file, line: liveTarget.line, sectionPath: liveTarget.sectionPath,
    } : request;
    var entry = liveTarget && doc && passageDraft.blockId ? fx.model.findEntry(doc, passageDraft.blockId) : null;
    var chatOpen = !!prefs.chatOpen && !currentFctx?.state?.rightFolded;
    var dirty = isDraftDirty(request, form);
    var isSentenceMode = !!request.sentenceId;
    var isEquationMode = request.kind === 'equation';

    var liveAnnotation = request.annotationId
      ? findAnnotationById(currentFctx, request.annotationId)
      : liveTarget && passageDraft.sentenceId
        ? findSentenceAnnotation(currentFctx, passageDraft.blockId, passageDraft.sentenceId)
        : null;
    const restoringProposal = !form.note.trim() && canRestorePreviousProposal(liveAnnotation);
    const revisionNote = liveAnnotation?.status === 'applied' && form.note !== request.initNote ? form.note : undefined;
    const hasRevisionNote = !!(liveAnnotation?.status === 'applied' && form.note.trim() &&
      form.note.trim() !== String(liveAnnotation.note || '').trim());

    async function requestCurrentSourceReview() {
      const result = await fx.actions(currentFctx).reload();
      const latest = PR.getFctx();
      if (!result?.ok || docKeyOf(latest) !== docKeyOf(currentFctx)) {
        throw new Error(PR.tf('fx.aiSourceUnlocated'));
      }
      const target = result.annotations.find((item) => item.id === liveAnnotation.id);
      if (!target || target.anchorState === 'unresolved') throw new Error(PR.tf('fx.aiSourceUnlocated'));
      const sentence = target.sentenceId && resolveSentenceBySid(result.doc, target.blockId, target.sentenceId);
      const block = !target.sentenceId && fx.model.findEntry(result.doc, target.blockId)?.block;
      const quote = sentence?.readableText || annotationBlockQuote(block);
      if (!quote) throw new Error(PR.tf('fx.aiSourceUnlocated'));
      return persistAnnotationDraft(latest, { ...target, docKey: docKeyOf(latest), docHash: result.doc.hash, annotationId: target.id }, {
        quote, note: form.note.trim() || liveAnnotation.note, suggestion: liveAnnotation.suggestion, think: form.think,
        retryProposal: liveAnnotation.proposalVersion,
      });
    }

    var setField = function (key, value) {
      if (key === 'note' && prefs.thinkGrant && liveAnnotation && !form.editReported) {
        const round = liveAnnotation.revisionRound || 1;
        PR.api.call('markThinkEdit', { projectRoot: fx.projectRoot(currentFctx), relPath: fx.relPath(currentFctx),
          id: liveAnnotation.id, round: liveAnnotation.status === 'applied' ? round + 1 : round }).catch(() => {});
      }
      setForm(function (previous) {
        if (!previous) return previous;
        var next = Object.assign({}, previous);
        if (key === 'note') {
          next.editReported = true;
          if (previous.think) next.think = { ...previous.think, edited: true };
        }
        next[key] = value;
        return next;
      });
    };

    var buildDraftSnapshot = function () {
      return {
        docKey: request.docKey || docKeyOf(currentFctx),
        docHash: request.docHash,
        blockId: request.blockId,
        sentenceId: request.sentenceId || '',
        kind: request.kind,
        file: request.file || fx.relPath(currentFctx) || '',
        quote: form.quote || '',
        note: form.note || '',
        think: form.think,
        initQuote: request.initQuote || '',
        initNote: request.initNote || '',
        annotationId: request.annotationId || null,
        sectionPath: Array.isArray(request.sectionPath) ? request.sectionPath.slice() : [],
        line: Number(request.line) || 0,
        sourceAnchor: request.sourceAnchor,
        stashedAt: Date.now(),
      };
    };

    var commitStashNow = function () {
      ui.stashed = buildDraftSnapshot();
      ui.editor = null;
      setShowConflict(false);
      emitUi();
      fx.toastFor(currentFctx, PR.tf('fx.annotationStashedToast'), 'info');
    };

    var requestStash = function () {
      if (status.saving) return;
      var existingStash = ui.stashed;
      if (existingStash && !isSameTarget(existingStash, request)) {
        setShowConflict(true);
        fx.toastFor(
          currentFctx,
          PR.tf('fx.annotationStashConflictTitle') + '（' + formatLocationLabel(existingStash) + '）',
          'error',
        );
        return;
      }
      commitStashNow();
    };

    var saveOldStashAndStashCurrent = function () {
      var oldStash = ui.stashed;
      if (!oldStash) {
        commitStashNow();
        return;
      }
      var oldQuote = String(oldStash.quote || '').trim();
      var oldNote = String(oldStash.note || '').trim();
      if (!oldQuote || !oldNote) {
        commitStashNow();
        return;
      }
      setStatus({ saving: true, error: '' });
      persistAnnotationDraft(currentFctx, oldStash, { quote: oldQuote, note: oldNote })
        .then(function () {
          setStatus({ saving: false, error: '' });
          fx.toastFor(currentFctx, PR.tf('fx.annotationAutoSavedToast'), 'success');
          commitStashNow();
        })
        .catch(function (error) {
          setStatus({ saving: false, error: PR.tf('fx.annotationSaveFailed', { message: fx.errorText(error) }) });
        });
    };

    var openAiChatWithTarget = function () {
      if (!PR.chat || typeof PR.chat.toggle !== 'function') return;
      if (!chatOpen) {
        var st = fx.state(currentFctx);
        var sel = st && st.selection;
        var seedText =
          (liveAnnotation && liveAnnotation.aiResponse && liveAnnotation.aiResponse.proposedLatex) ||
          (liveAnnotation?.revisionBase ? liveAnnotation.revisionBase.latex || PR.tf('fx.aiPreviousDraftDeleted') : '') ||
          (isSentenceMode
            ? String(form.quote || '').trim()
            : entry && entry.block
              ? fx.model.blockPlainText(entry.block).replace(/\s+/g, ' ').trim()
              : String(form.quote || '').trim());
        const scope = 'annotation:' + request.seq + ':';
        const selection = fx.readContextSelection(currentFctx);
        const selectedQuote = [selection, sel].find((item) => item?.scope?.startsWith(scope));
        if (selectedQuote) {
          fx.act(currentFctx, 'setSelection', {
            ...selectedQuote,
            sectionId: entry?.section?.id || '',
            sectionPath: request.sectionPath || [],
            line: Number(request.line) || 0,
          });
        } else if (seedText && fx.has(currentFctx, 'setSelection')) {
          fx.act(currentFctx, 'setSelection', {
            blockId: request.blockId,
            sectionId: (entry && entry.section && entry.section.id) || '',
            scope: scope,
            sentenceKeys: [],
            text: seedText.slice(0, 3000),
            quote: seedText.slice(0, 300),
            sectionPath: Array.isArray(request.sectionPath) ? request.sectionPath.slice() : [],
            line: Number(request.line) || 0,
          });
        }
        PR.chat.open(currentFctx);
      } else {
        PR.chat.close(currentFctx);
      }
    };

    var save = function () {
      var quote = String(form.quote || '').trim();
      var note = String(form.note || '').trim();
      if (!quote) {
        setStatus({ saving: false, error: PR.tf('fx.annotationNoQuote') });
        return;
      }
      if (!note && !canSaveEmptyNote(liveAnnotation)) {
        setStatus({ saving: false, error: PR.tf('fx.annotationNoteRequired') });
        return;
      }
      setStatus({ saving: true, error: '' });
      persistAnnotationDraft(currentFctx, request, { quote, note, think: form.think })
        .then(function (result) {
          if (result?.revisionCancelled) {
            ui.editor = { ...request, quote, initQuote: quote, note, initNote: note };
            setForm({ quote, note });
            setEditedProposed('');
            setStatus({ saving: false, error: '' });
            fx.toastFor(currentFctx, PR.tf('fx.aiRevisionCancelled'), 'success');
            return;
          }
          fx.toastFor(currentFctx, PR.tf('fx.annotationSavedToast'), 'success');
          closeEditor();
        })
        .catch(function (error) {
          setStatus({ saving: false, error: PR.tf('fx.annotationSaveFailed', { message: fx.errorText(error) }) });
        });
    };

    var removeExisting = function () {
      if (!request.annotationId) return;
      var projectRoot = fx.projectRoot(currentFctx);
      var relPath = fx.relPath(currentFctx);
      if (!projectRoot || !relPath) return;
      setStatus({ saving: true, error: '' });
      markSelfWrite();
      PR.api
        .call('deleteAnnotation', { projectRoot: projectRoot, relPath: relPath, id: request.annotationId })
        .then(function () {
          markSelfWrite();
          return refreshAnnotations(currentFctx, true);
        })
        .then(function () {
          fx.toastFor(currentFctx, PR.tf('fx.annotationDeleted'), 'success');
          closeEditor();
        })
        .catch(function (error) {
          setStatus({ saving: false, error: PR.tf('fx.annotationDeleteFailed', { message: fx.errorText(error) }) });
        });
    };

    var metaLine = h(
      'div',
      { className: 'prfx-anno-meta', 'data-prfx-ignore-selection': '1' },
      h('span', null, PR.tf('fx.annotationSection') + ': ' + sectionPathText(request.sectionPath)),
      request.line ? h('span', null, '· ' + PR.tf('fx.annotationLine') + ': ' + request.line) : null,
    );

    var conflictBanner =
      showConflict && ui.stashed
        ? h(
            'div',
            { className: 'prfx-anno-conflict', role: 'alert', 'data-prfx-ignore-selection': '1' },
            h('div', { className: 'prfx-anno-conflict-title' }, PR.tf('fx.annotationStashConflictTitle')),
            h(
              'div',
              { className: 'prfx-anno-conflict-msg' },
              PR.tf('fx.annotationStashConflictMsg', { loc: formatLocationLabel(ui.stashed) }),
            ),
            h(
              'div',
              { className: 'prfx-anno-conflict-actions' },
              fx.ui.button({ size: 'sm', variant: 'primary', disabled: status.saving, onClick: saveOldStashAndStashCurrent }, PR.tf('fx.annotationStashSaveOldAndStash')),
              fx.ui.button({ size: 'sm', danger: true, disabled: status.saving, onClick: commitStashNow }, PR.tf('fx.annotationStashDiscardOldAndStash')),
              fx.ui.button({ size: 'sm', disabled: status.saving, onClick: function () { setShowConflict(false); } }, PR.tf('fx.annotationStashKeepEditing')),
            ),
          )
        : null;

    var editorTitle = isEquationMode
      ? PR.tf(request.annotationId ? 'fx.annotationEquationEditTitle' : 'fx.annotationEquationTitle')
      : isSentenceMode
      ? request.annotationId
        ? PR.tf('fx.annotationSentenceEditTitle')
        : PR.tf('fx.annotationSentenceTitle')
      : request.annotationId
        ? PR.tf('fx.annotationEditTitle')
        : PR.tf('fx.annotationEditorTitle');

    const useGlass = prefs.annotationGlass === true && PR.coverSkin(prefs.coverSkin) === 'ornate';
    const editorLayer = h(
      'div',
      {
        className: fx.cls('prfx-anno-overlay', chatOpen ? 'prfx-anno-overlay-with-chat' : ''),
        onMouseDown: function (event) {
          if (event.target === event.currentTarget) {
            if (typeof document !== 'undefined' && document.querySelector && document.querySelector('.prfx-selpop')) {
              return;
            }
            event.preventDefault();
            requestStash();
          }
        },
      },
      h(
        'div',
        { key: useGlass ? 'glass' : 'solid', className: 'prfx-anno-dialog', role: 'dialog', 'aria-modal': 'false',
          'data-annotation-glass': useGlass || undefined },
        h('div', { className: 'pr-dialog-content' }, h(
          'div',
          { className: 'prfx-anno-dialog-head', 'data-prfx-ignore-selection': '1' },
          h(
            'div',
            { className: 'prfx-anno-dialog-titlewrap' },
            h('div', { className: 'prfx-anno-dialog-title' }, editorTitle),
            h(PR.GuideLink,{to:liveAnnotation?.approval?'review.approve':'review.note'}),
            isSentenceMode ? h('span', { className: 'prfx-anno-sent-badge' }, PR.tf('fx.annotationSentenceBadge')) : null,
            liveAnnotation && isFollowUpAnnotation(liveAnnotation)
              ? h('span', { className: 'prfx-ai-status prfx-ai-status-followup' }, PR.tf('fx.aiStatusFollowUp', { n: liveAnnotation.revisionRound || 2 }))
              : null,
            dirty ? h('span', { className: 'prfx-anno-dirty-badge' }, PR.tf('fx.annotationUnsavedBadge')) : null,
            metaLine,
          ),
          h(
            'div',
            { className: 'prfx-anno-dialog-head-actions' },
            fx.ui.button(
              {
                size: 'sm',
                variant: chatOpen ? 'primary' : 'default',
                disabled: anchorMissing,
                title: PR.tf('fx.annotationOpenChatTip'),
                onClick: openAiChatWithTarget,
              },
              PR.tf('fx.annotationOpenChat'),
            ),
            fx.ui.button(
              {
                size: 'sm',
                title: PR.tf('fx.annotationStashTip'),
                disabled: status.saving || anchorMissing,
                onClick: requestStash,
              },
              PR.tf('fx.annotationStash'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'prfx-iconbtn',
                'data-pr-hint': PR.tf('fx.annotationCloseAutoSaveTip'),
                'aria-label': PR.tf('fx.annotationClose'),
                disabled: status.saving,
                onClick: closeWithAutoSave,
              },
              '×',
            ),
          ),
        ),
        /* Clean 3-Box Body: [1] Passage (Modified EN+ZH / Diff / Original) -> [2] My Note -> [3] AI Reply */
        h(
          'div',
          { className: 'prfx-anno-dialog-body' },
          conflictBanner,
          anchorMissing ? h('div', { className: 'prfx-field' },
            h('div', { className: 'prfx-label' }, PR.tf(liveAnnotation?.targetDeleted ? 'fx.annotationTargetDeleted' :
              liveAnnotation?.coveredBy ? 'fx.aiCoveredByMerge' : 'fx.annotationUnlocated')),
            h('p', { className: 'prfx-hint' }, PR.tf(liveAnnotation?.targetDeleted ? 'fx.annotationTargetDeletedHelp' :
              liveAnnotation?.coveredBy ? 'fx.aiCoveredByMergeHint' : 'fx.annotationUnlocatedHelp')),
            h(AnnotationMathText, { className: 'prfx-anno-quote', text: form.quote, fctx: currentFctx }),
          ) : h(PassageBox, {
            block: entry && entry.block,
            blockId: passageDraft.blockId,
            sentenceId: passageDraft.sentenceId || '',
            fallbackQuote: form.quote,
            draft: passageDraft,
            noteText: form.note,
            think: form.think,
            liveAnnotation: liveAnnotation,
            editedProposed: editedProposed,
            setEditedProposed: setEditedProposed,
            onManualApplied: closeEditor,
            showZh: PR.canTranslateDocument(fx.doc(currentFctx)) && (!isSentenceMode || prefs.showZh !== false),
            fctx: currentFctx,
          }),
          h(
            'div',
            { className: 'prfx-field', 'data-prfx-ignore-selection': '1' },
            h(
              'div',
              { className: 'prfx-anno-note-head' },
              h('label', { className: 'prfx-label', style: { marginBottom: 0 } }, PR.tf('fx.annotationNote')),
              prefs.previewMode && prefs.thinkGrant && isSentenceMode && !anchorMissing && !fx.state(currentFctx).project?.demo
                ? h(PR.ThinkButton, { key: request.seq, fctx: currentFctx, prefs, entry, doc, draft: passageDraft, form,
                    live: liveAnnotation, editedProposed, busy: status.saving,
                    insert: result => {
                      setForm(prev => {
                        if (!prev) return prev;
                        const keep = prev.note.trim() && (!prev.think || prev.think.edited);
                        return { ...prev, note: keep ? prev.note + '\n' + result.note : result.note,
                          think: { id: result.id, edited: !!keep }, editReported: false };
                      });
                    } }) : null,
              fx.ui.iconButton({
                icon: 'trash',
                title: PR.tf('fx.annotationClearNote'),
                hintDetail: PR.tf('fx.annotationClearNoteTip'),
                className: 'prfx-anno-clear-note-btn',
                disabled: anchorMissing || !form.note,
                onClick: function () {
                  setField('note', '');
                  if (noteTextareaRef.current && typeof noteTextareaRef.current.focus === 'function') {
                    noteTextareaRef.current.focus();
                  }
                },
              }),
            ),
            h('textarea', {
              ref: noteTextareaRef,
              className: 'prfx-textarea prfx-anno-textarea-lg',
              value: form.note,
              readOnly: anchorMissing,
              placeholder: PR.tf('fx.annotationNotePh'),
              onChange: function (event) {
                setField('note', event.target.value);
              },
            }),
            !anchorMissing && liveAnnotation?.status === 'applied'
              ? h('div', { className: 'prfx-hint' }, PR.tf('fx.aiRevertFeedbackHint'))
              : !anchorMissing && (restoringProposal || liveAnnotation?.status === 'replied')
              ? h('div', { className: 'prfx-hint' }, PR.tf(restoringProposal ? 'fx.aiRestorePreviousHint' : 'fx.aiFollowUpHint'))
              : null,
            status.error ? h('div', { className: 'prfx-err' }, status.error) : null,
          ),
          h(AiReplyBox, {
            annotation: liveAnnotation,
            dirty:dirty || status.saving,
            checkModel:prefs.checkModel,
            editedProposed: editedProposed,
            fctx: currentFctx,
            anchorMissing: anchorMissing,
            revisionNote: revisionNote,
            think: form.think,
            hasRevisionNote: hasRevisionNote,
            onRetry: liveAnnotation?.proposalVersion && (form.note.trim() || liveAnnotation.note || liveAnnotation.suggestion) ?
              requestCurrentSourceReview : null,
            canKeepCurrent: !dirty && !!liveAnnotation?.proposalVersion,
            onDone: function (outcome) {
              if (outcome === 'applied' || outcome === 'acked' || outcome === 'revisionRequested') closeEditor();
            },
          }),
        ),
        h(
          'div',
          { className: 'prfx-anno-dialog-foot', 'data-prfx-ignore-selection': '1' },
          h('div', { className: 'prfx-anno-foot-left' }, PR.tf('fx.annotationCloseAutoSaveTip')),
          h(
            'div',
            { className: 'prfx-anno-foot-right' },
            request.annotationId
              ? fx.ui.button({ danger: true, disabled: status.saving, onClick: removeExisting }, PR.tf('fx.annotationDelete'))
              : null,
            fx.ui.button({ disabled: status.saving, onClick: closeEditor }, PR.tf('fx.annotationCancel')),
            anchorMissing ? null : fx.ui.button(
              { variant: 'primary', disabled: status.saving, onClick: save },
              PR.tf(status.saving ? 'fx.annotationSaving' : restoringProposal ? 'fx.aiRestorePrevious' : 'fx.annotationSave'),
            ),
          ),
        )),
      ),
    );
    return h(PR.DialogPresence, { layer: editorLayer });
  }

  /* ------------------------------------------------------------------ */
  /* export modal (still accessible from sidebar panel icon)             */
  /* ------------------------------------------------------------------ */

  function ExportModal(props) {
    var fctx = props.fctx;
    fx.useSignal('annotations-ui');
    var open = ui.exportOpen;
    var formatPair = React.useState('md');
    var format = formatPair[0];
    var setFormat = formatPair[1];
    var resultPair = React.useState(null);
    var result = resultPair[0];
    var setResult = resultPair[1];
    var statusPair = React.useState({ busy: false, error: '' });
    var status = statusPair[0];
    var setStatus = statusPair[1];

    React.useEffect(
      function () {
        if (!open) return;
        setResult(null);
        setStatus({ busy: false, error: '' });
      },
      [open],
    );

    if (!open) return h(fx.Modal, { open: false });

    var runExport = function () {
      var projectRoot = fx.projectRoot(fctx);
      var relPath = fx.relPath(fctx);
      if (!projectRoot || !relPath) {
        setStatus({ busy: false, error: PR.tf('fx.annotationNoProject') });
        return;
      }
      setStatus({ busy: true, error: '' });
      PR.api
        .call('exportAnnotations', { projectRoot: projectRoot, relPath: relPath, format: format })
        .then(function (data) {
          setStatus({ busy: false, error: '' });
          setResult(data || null);
        })
        .catch(function (error) {
          setStatus({ busy: false, error: PR.tf('fx.annotationExportFailed', { message: fx.errorText(error) }) });
        });
    };

    var copyPath = function () {
      if (!result || !result.path) return;
      fx.copyText(result.path).then(function (ok) {
        fx.toastFor(fctx, ok ? PR.tf('fx.copiedPath') : PR.tf('fx.copyFailed'), ok ? 'success' : 'error');
      });
    };

    var contentPreview = '';
    if (result && result.content) {
      contentPreview = String(result.content);
      if (contentPreview.length > 2400) contentPreview = contentPreview.slice(0, 2400) + '\n…';
    }

    var footer = h(
      React.Fragment,
      null,
      fx.ui.button({ onClick: closeExport }, PR.tf('fx.close')),
      result
        ? fx.ui.button({ variant: 'primary', onClick: copyPath }, PR.tf('fx.annotationCopyPath'))
        : fx.ui.button({ variant: 'primary', disabled: status.busy, onClick: runExport }, status.busy ? PR.tf('fx.annotationExporting') : PR.tf('fx.annotationExportDo')),
    );

    return h(
      fx.Modal,
      { open: true, title: PR.tf('fx.annotationExportTitle'), onClose: closeExport, footer: footer },
      h(
        'div',
        { 'data-prfx-ignore-selection': '1' },
        h(
          'div',
          { className: 'prfx-row' },
          fx.ui.field({
            label: PR.tf('fx.annotationExportFormat'),
            children: fx.ui.select({
              value: format,
              onChange: function (value) {
                setFormat(value);
                setResult(null);
              },
              options: [
                { value: 'md', label: PR.tf('fx.annotationExportMd') },
                { value: 'txt', label: PR.tf('fx.annotationExportTxt') },
              ],
            }),
          }),
        ),
        status.error ? h('div', { className: 'prfx-err' }, status.error) : null,
        result
          ? h(
              'div',
              { className: 'prfx-col' },
              h(
                'div',
                { className: 'prfx-kv' },
                h('b', null, PR.tf('fx.annotationExportPath') + ': '),
                h('span', { className: 'prfx-code' }, result.path || ''),
                h('span', { className: 'prfx-badge' }, PR.tf('fx.annotationExportCount', { n: result.count || 0 })),
              ),
              h('div', { className: 'prfx-label' }, PR.tf('fx.annotationExportPreview')),
              h('pre', { className: 'prfx-pre' }, contentPreview || PR.tf('fx.none')),
            )
          : h('div', { className: 'prfx-hint' }, PR.tf('fx.annotationHint')),
      ),
    );
  }

  /* ------------------------------------------------------------------ */
  /* finalize & clean reading view modal                                 */
  /* ------------------------------------------------------------------ */

  function FinalizeModal(props) {
    var fctx = props.fctx;
    fx.useSignal('annotations');
    fx.useSignal('annotations-ui');
    const [confirmed,setConfirmed] = React.useState([]);
    var statusPair = React.useState({ busy: false, error: '' });
    var status = statusPair[0];
    var setStatus = statusPair[1];

    React.useEffect(
      function () {
        if (!ui.finalizeOpen) {
          setConfirmed([]);
          setStatus({ busy: false, error: '' });
        }
      },
      [ui.finalizeOpen],
    );

    if (!ui.finalizeOpen) return h(fx.Modal, { open: false });

    var list = fx.annotationsOf(fctx);
    var stats = summarizeAnnotationCounts(list, confirmed);
    const retained = stats.retained;
    var blocked = !stats.readyToFinalize;
    const feedbackVersions = stats.followups.filter(row => row.checked).map(row => row.item.feedbackVersion);

    function inspect(item, stashed) {
      closeFinalize();
      if (stashed) return reopenStashed(fctx);
      openEditor(item.blockId, item.quote, { fctx, annotationId: item.id, sentenceId: item.sentenceId });
    }

    var runFinalize = function () {
      if (status.busy || blocked) return;
      var projectRoot = fx.projectRoot(fctx);
      var relPath = fx.relPath(fctx);
      if (!projectRoot || !relPath) return;
      setStatus({ busy: true, error: '' });
      markSelfWrite();
      PR.api
        .call('finalizeAnnotations', { projectRoot, relPath, ids: stats.ids, feedbackVersions })
        .then(function (data) {
          markSelfWrite();
          if (docKeyOf(PR.getFctx()) !== docKeyOf(fctx)) return;
          if (data.blocked) {
            setStatus({ busy: false, error: '' });
            return refreshAnnotations(fctx, true);
          }
          const archived = new Set(data.archivedIds);
          if (archived.has(ui.stashed?.annotationId)) ui.stashed = null;
          closeFinalize();
          // The .tex file hasn't changed. Preserve scroll position and pending drafts.
          const current = PR.getFctx();
          const records = fx.state(current).annotationRecords || fx.annotationsOf(current);
          fx.setAnnotations(current, records.filter(item => !archived.has(item.id)));
          fx.toastFor(current, data.archivedCount
            ? PR.tf('fx.finalizeDoneToast', { n: data.appliedCount ?? data.archivedCount })
            : PR.tf('fx.finalizeCleanToast'), 'success');
          return refreshAnnotations(current, true);
        })
        .catch(function (error) {
          setConfirmed([]);
          if (docKeyOf(PR.getFctx()) === docKeyOf(fctx)) refreshAnnotations(fctx, true);
          setStatus({ busy: false, error: PR.tf('fx.finalizeFailed', { message: fx.errorText(error) }) });
        });
    };

    function statRow(label, count, stage) {
      return count > 0 ? h('div', { className: 'prfx-finalize-stat' },
        h('span', null, PR.tf(label)),
        h('span', { className: 'prfx-ai-status prfx-ai-status-' + stage }, String(count)),
      ) : null;
    }

    var footer = h(
      React.Fragment,
      null,
      fx.ui.button({ disabled: status.busy, onClick: closeFinalize }, blocked ? PR.tf('fx.close') : PR.tf('fx.annotationCancel')),
      blocked && !stats.followups.length
        ? fx.ui.button(
            {
              variant: 'primary',
              onClick: function () {
                closeFinalize();
                if (stats.replied) jumpToLatestReview(PR.getFctx());
                else openPanel();
              },
            },
            PR.tf('fx.finalizeGoReview'),
          )
        : fx.ui.button(
            {
              className: 'prfx-btn-approve',
              disabled: status.busy || blocked,
              onClick: runFinalize,
            },
            status.busy ? PR.tf('fx.finalizeWorking') : PR.tf('fx.finalizeConfirmBtn'),
          ),
    );

    return h(
      fx.Modal,
      { open: true, title: PR.tf('fx.finalizeTitle'), onClose: closeFinalize, footer: footer },
      h(
        'div',
        { className: 'prfx-col', style: { gap: '10px' }, 'data-prfx-ignore-selection': '1' },
        h('div', { className: 'prfx-finalize-box prfx-finalize-box-' + (blocked ? 'blocked' : 'ready') },
          h('div', { className: 'prfx-finalize-title' }, blocked
            ? stats.protectedCount ? PR.tf('fx.finalizeProtectedTitle', { n:stats.protectedCount }) : PR.tf('fx.finalizeBlockedTitle')
            : PR.tf('fx.finalizeReadyTitle', { n: stats.ids.length })),
          h('div', { className: 'prfx-hint' }, PR.tf(blocked
            ? stats.protectedCount ? 'fx.finalizeProtectedDesc' : 'fx.finalizeBlockedDesc' : 'fx.finalizeReadyDesc')),
        ),
        stats.followups.map(({item, stashed, checked}) => {
          const version = item.feedbackVersion;
          const text = item.approval?.appliedProposed || item.quote || item.blockId;
          return h('div', { key:item.id, className:'prfx-finalize-feedback' },
            h('button', { type:'button', disabled:status.busy, onClick:()=>inspect(item, stashed),
              title:PR.tf('fx.finalizeGoReview') },
              h('b', null, [item.file || fx.relPath(fctx),item.line && 'L'+item.line].filter(Boolean).join(' · ')),
              h('span', null, text), '›'),
            h('div', { className:'prfx-hint' }, stashed ? PR.tf('fx.finalizeStashed') :
              [item.revisionFeedback.note, item.revisionFeedback.suggestion].filter(Boolean).join('\n')),
            !stashed && version && h('label', { className:'pr-checkbox' },
              h('input',{type:'checkbox',className:'pr-archive-feedback',checked,disabled:status.busy,
                onChange:e=>setConfirmed(e.target.checked ? [...confirmed, version] : confirmed.filter(v=>v!==version))}),
              PR.tf('fx.finalizeIncludeFeedback')));
        }),
        retained > 0 ? h('div', { className: 'prfx-finalize-stats' },
          h('div', { className: 'prfx-finalize-title' }, PR.tf('fx.finalizeRetained', { n: retained })),
          statRow('fx.finalizeStatOpen', stats.open, 'open'),
          statRow('fx.finalizeStatReplied', stats.replied, 'replied'),
          statRow('fx.finalizeStatFollowup', stats.followup, 'followup'),
          statRow('fx.finalizeStatDraft', stats.protectedCount, 'applied'),
        ) : null,
        status.error ? h('div', { className: 'prfx-err' }, status.error) : null,
      ),
    );
  }

  /* ------------------------------------------------------------------ */
  /* controller: initial load + live hot-sync polling (no restart!)      */
  /* ------------------------------------------------------------------ */

  function AnnotationsController(props) {
    var fctx = props.fctx;
    var ctxRef = fx.useLatest(fctx);
    var projectRoot = fx.projectRoot(fctx);
    var relPath = fx.relPath(fctx);
    var doc = fx.doc(fctx);
    var currentDocKey = projectRoot && relPath ? projectRoot + '|' + relPath : '';

    PR.useAutoObserver(fctx);
    React.useEffect(() => () => PR.clearWritingCheck(projectRoot), [projectRoot,relPath]);

    React.useEffect(
      function () {
        if (ui.stashed && ui.stashed.docKey && currentDocKey && ui.stashed.docKey !== currentDocKey) {
          ui.stashed = null;
          emitUi();
        }
        if (ui.editor && ui.editor.docKey && currentDocKey && ui.editor.docKey !== currentDocKey) {
          ui.editor = null;
          emitUi();
        }
      },
      [currentDocKey],
    );

    React.useEffect(
      function () {
        if (!projectRoot || !relPath || !doc) return undefined;
        let disposed = false;
        let inFlight = false;
        let loadedAnnotationsVersion;
        let lastTexMtime = 0;
        let refreshRequested = true;
        const isCurrent = () => !disposed && docKeyOf(ctxRef.current) === currentDocKey && fx.doc(ctxRef.current) === doc;

        async function checkNow() {
          if (!isCurrent() || inFlight || document.visibilityState === 'hidden' || fx.state(ctxRef.current).loading) return;
          inFlight = true;
          void PR.pollFileChecks(ctxRef.current);
          const force = refreshRequested;
          refreshRequested = false;
          try {
            const files = (fx.state(ctxRef.current).project?.texFiles || []).slice(0, 40).map((file) => file.rel).filter(Boolean);
            const probe = await PR.api.call('pollProjectUpdates', { projectRoot, relPath, files }, { timeout: 6000 });
            if (!isCurrent() || typeof probe?.annotationsMtime !== 'number') return;
            const version = probe.annotationsMtime + ':' + (probe.annotationsSize || 0);
            const texChanged = probe.texMtime > 0 && lastTexMtime > 0 && probe.texMtime !== lastTexMtime;
            if (force || version !== loadedAnnotationsVersion || texChanged) {
              const list = await readAnnotations(projectRoot, relPath);
              if (!isCurrent() || fx.state(ctxRef.current).loading) return;
              const current = ctxRef.current;
              const previous = new Map(fx.annotationsOf(current).map((item) => [item.id, item.aiResponse]));
              const newReplyCount = list.filter((item) => item.status === 'replied' && item.aiResponse &&
                JSON.stringify(item.aiResponse) !== JSON.stringify(previous.get(item.id))).length;
              fx.setAnnotations(current, list);
              // A stamp is only current after its annotations have actually been loaded.
              loadedAnnotationsVersion = version;
              if (newReplyCount) fx.toastFor(current, PR.tf('fx.aiLiveNewReplies', { n: newReplyCount }), 'success');
              if (PR.stats && typeof PR.stats.refresh === 'function') PR.stats.refresh();
            }

            if (probe.texMtime > 0) lastTexMtime = probe.texMtime;
            if (texChanged && Date.now() - ui.selfWriteAt >= 3500 && !ui.editor) {
              const actions = fx.actions(ctxRef.current);
              const result = await actions.reload?.();
              if (!disposed && result?.ok) fx.toastFor(ctxRef.current, PR.tf('fx.aiLiveTexReloaded'), 'info');
            }
          } catch (error) {
            // Keep the current review list and retry when the external write is readable.
            if (force) refreshRequested = true;
          } finally {
            inFlight = false;
          }
        }

        function onWake() {
          refreshRequested = true;
          void checkNow();
        }
        const timer = window.setInterval(checkNow, 2500);
        void checkNow();
        window.addEventListener('focus', onWake);
        document.addEventListener('visibilitychange', onWake);
        return function () {
          disposed = true;
          window.clearInterval(timer);
          window.removeEventListener('focus', onWake);
          document.removeEventListener('visibilitychange', onWake);
        };
      },
      [projectRoot, relPath, currentDocKey, doc],
    );

    return null;
  }

  /* ------------------------------------------------------------------ */
  /* registration                                                        */
  /* ------------------------------------------------------------------ */

  fx.registerFeature('annotations', {
    id: 'annotations',
    order: 10,
    toolbar: function (fctx) {
      if (fctx) fx._latest = fctx;
      return fx.guard('annotations.toolbar', h(AnnotationsToolbar, { fctx: fctx, key: 'prfx-anno-toolbar' }));
    },
    workflowTools: function (fctx) {
      return fx.guard('annotations.reviewCommands', h(ReviewCommands, { fctx }));
    },
    sidebarPanel: function (fctx) {
      if (fctx) fx._latest = fctx;
      return fx.guard('annotations.panel', h(AnnotationsPanel, { fctx: fctx, key: 'prfx-anno-panel' }));
    },
    overlays: function (fctx) {
      if (fctx) fx._latest = fctx;
      return fx.guard(
        'annotations.overlays',
        h(
          React.Fragment,
          null,
          h(SentenceReviewHoverTip, { fctx: fctx, key: 'prfx-anno-hovertip' }),
          h(SentenceContextMenu, { fctx: fctx, key: 'prfx-anno-ctxmenu' }),
          h(StashedDockTab, { fctx: fctx, key: 'prfx-anno-stash-tab' }),
          h(AnnotationEditor, { fctx: fctx, key: 'prfx-anno-editor' }),
          h(PR.FileChecks,{fctx,key:'files:'+docKeyOf(fctx),refresh:refreshAnnotations}),
          h(PR.CheckList, { fctx, key:'check-list:'+docKeyOf(fctx),refresh:refreshAnnotations,prompt:buildCopyableAiPrompt }),
          h(ExportModal, { fctx: fctx, key: 'prfx-anno-export' }),
          h(FinalizeModal, { fctx: fctx, key: 'prfx-anno-finalize' }),
          h(AnnotationsController, { fctx: fctx, key: 'prfx-anno-controller' }),
        ),
      );
    },
    hooks: {
      openAnnotationEditor: prOpenEditorHook,
      renderBlockAfter: function (block, fctx) {
        if (!block || !block.id) return null;
        return h(BlockReviewIndicators, { key: 'prfx-marks-' + block.id, blockId: block.id, fctx: fctx });
      },
    },
  });
})();
