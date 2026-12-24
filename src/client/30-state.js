/*
 * PaperThink application store + actions + persistence.
 *
 * A tiny external store (subscribe / getSnapshot / setState with shallow merge)
 * consumed through React.useSyncExternalStore. Persisted in localStorage:
 *   paperread.prefs        UI preferences (see DEFAULT_PREFS)
 *   paperread.lastProject  absolute path of the last opened project folder
 *
 * Feature modules may put their own data in `translation`, `diff`, `settings`
 * and `selection`, and may extend the shared `actions` object at init time.
 * The extension contract lives in the header comment of 40-layout.js.
 */
(function () {
  'use strict';

  const PREFS_KEY = 'paperread.prefs';
  const LAST_PROJECT_KEY = 'paperread.lastProject';
  const RECENT_PROJECTS_KEY = 'paperread.recentProjects';
  const RECENT_TIMES_KEY = 'paperthink.recentProjectTimes';
  const PROJECT_ALIASES_KEY = 'paperread.projectAliases';
  const MAX_RECENT_PROJECTS = 6;

  const DEFAULT_PREFS = {
    showZh: true, /* render the translated paragraph under each EN paragraph */
    showSentences: true, /* wrap EN text in sentence spans (hover alignment) */
    onlyChanges: false, /* diff mode: collapse unchanged blocks */
    tocCollapsed: false, /* hide the outline column */
    gutter: true, /* annotation gutter buttons */
    serif: true, /* serif reading font */
    /* round 2: layout / readability */
    readerFontSize: 16, /* px, 10–40 — unified EN+ZH reading size */
    readerMarginLeft: 34,
    readerMarginRight: 34,
    planWidth: 360,
    tocWidth: 300, /* px, 220–520 */
    rightWidth: 360, /* preferred width for the right panel */
    pdfPreviewWidth: 510,
    focusMode: false, /* outline click narrows the reader to that section */
    resumeReading: true,
    translationResearchField: '',
    dictionaryShortcut: 'Ctrl+D',
    dictionaryField: '',
    dictionaryChat: false,
    dictionaryJournals: true,
    modelUsageCombined: true,
    hideDeleted: false, /* diff mode: accepted view (no deleted words/sentences) */
    /* round 3: two font tiers — uiFontSize drives toolbars/outline/panels/chat */
    uiFontSize: 14, /* px, 12–18 */
    comfortPalette: 'ink',
    comfortWarmth: 35,
    coverSkin: 'ornate',
    annotationGlass: false,
    settingsGlass: true,
    previewMode: false,
    autoCheckUpdates: true,
    updateRoute: 'system',
    updatePort: '',
  };

  const PREF_RANGES = {
    readerFontSize: [10, 40],
    readerMarginLeft: [0, 480],
    readerMarginRight: [0, 480],
    uiFontSize: [12, 18],
    planWidth: [220, 4096],
    tocWidth: [220, 520],
    rightWidth: [220, 2400],
    pdfPreviewWidth: [220, 2400],
    comfortWarmth: [0, 100],
  };

  function readJSON(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function writeJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* storage may be unavailable; preferences just do not persist */
    }
  }

  PR.DEFAULT_PREFS = DEFAULT_PREFS;
  PR.COMFORT_PALETTES = ['ink', 'pine', 'dusk'];
  PR.comfortPalette = (value) => PR.COMFORT_PALETTES.includes(value) ? value : DEFAULT_PREFS.comfortPalette;
  PR.COVER_SKINS = ['ornate', 'classic', 'minimal'];
  PR.coverSkin = (value) => PR.COVER_SKINS.includes(value) ? value : DEFAULT_PREFS.coverSkin;
  PR.canTranslateDocument = (doc) => doc?.language !== 'zh' && doc?.projectLanguage !== 'zh';

  PR.PREF_RANGES = PREF_RANGES;

  PR.clampPref = function (key, value) {
    const range = PREF_RANGES[key];
    if (!range) return value;
    const number = Number(value);
    if (!isFinite(number)) return DEFAULT_PREFS[key];
    return Math.round(Math.min(range[1], Math.max(range[0], number)));
  };

  PR.loadPrefs = function () {
    const stored = readJSON(PREFS_KEY);
    const prefs = Object.assign({}, DEFAULT_PREFS);
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      Object.keys(stored).forEach(function (key) {
        if (stored[key] === undefined) return;
        const fallback = DEFAULT_PREFS[key];
        if (typeof fallback === 'boolean') {
          prefs[key] = !!stored[key];
        } else if (typeof fallback === 'number') {
          prefs[key] = PR.clampPref(key, stored[key]);
        } else {
          /* feature-owned keys keep their value */
          prefs[key] = stored[key];
        }
      });
    }
    /* feature-owned defaults (see 05-i18n-features.js fx.prefDefaults) */
    if (prefs.selectionTranslate === undefined) prefs.selectionTranslate = true;
    if (prefs.autoTranslate === undefined) prefs.autoTranslate = true;
    return prefs;
  };

  PR.savePrefs = function (prefs) {
    writeJSON(PREFS_KEY, prefs || {});
  };

  PR.getLastProject = function () {
    try {
      const value = window.localStorage.getItem(LAST_PROJECT_KEY);
      return value == null ? '' : String(value);
    } catch (error) {
      return '';
    }
  };

  PR.getRecentProjects = function () {
    const stored = readJSON(RECENT_PROJECTS_KEY);
    const list = Array.isArray(stored)
      ? stored.filter(function (item) {
          return typeof item === 'string' && item.trim();
        })
      : [];
    const last = PR.getLastProject();
    if (last && list.indexOf(last) < 0) list.unshift(last);
    return list.slice(0, MAX_RECENT_PROJECTS);
  };

  PR.projectPathKey = function (p) {
    return String(p || '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/[\\/]+/g, '/')
      .replace(/\/+$/, '')
      .toLowerCase();
  };

  PR.getProjectAliases = function () {
    const stored = readJSON(PROJECT_ALIASES_KEY);
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    const out = {};
    Object.keys(stored).forEach(function (k) {
      const val = typeof stored[k] === 'string' ? stored[k].trim() : '';
      const nk = PR.projectPathKey(k);
      if (nk && val) out[nk] = val.slice(0, 80);
    });
    return out;
  };

  PR.lookupProjectAlias = function (aliases, path) {
    if (!aliases || !path) return '';
    const direct = aliases[path];
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const nk = PR.projectPathKey(path);
    const byKey = nk ? aliases[nk] : '';
    return typeof byKey === 'string' && byKey.trim() ? byKey.trim() : '';
  };

  PR.setProjectAlias = function (path, alias) {
    const nk = PR.projectPathKey(path);
    if (!nk) return PR.getProjectAliases();
    const map = PR.getProjectAliases();
    const cleanAlias = String(alias == null ? '' : alias).trim().slice(0, 80);
    if (cleanAlias) map[nk] = cleanAlias;
    else delete map[nk];
    writeJSON(PROJECT_ALIASES_KEY, map);
    return map;
  };

  PR.removeRecentProject = function (path) {
    const cleanPath = String(path || '').trim();
    if (!cleanPath) return PR.getRecentProjects();
    const next = PR.getRecentProjects().filter(function (item) {
      return item !== cleanPath;
    });
    writeJSON(RECENT_PROJECTS_KEY, next);
    const times = readJSON(RECENT_TIMES_KEY) || {};
    delete times[PR.projectPathKey(cleanPath)];
    writeJSON(RECENT_TIMES_KEY,times);
    try {
      if (PR.getLastProject() === cleanPath) {
        if (next.length) window.localStorage.setItem(LAST_PROJECT_KEY, next[0]);
        else window.localStorage.removeItem(LAST_PROJECT_KEY);
      }
    } catch (error) {
      /* ignore */
    }
    return next;
  };

  PR.recentActivity = function (projects, papers) {
    const times = readJSON(RECENT_TIMES_KEY) || {};
    // Preserve the original order for projects opened before timestamps existed.
    return projects.map(path=>({path,time: Number(times[PR.projectPathKey(path)]) || 0}))
      .concat(papers.map(paper=>({paper,time:paper.time})))
      .sort((a,b)=>b.time-a.time);
  };

  PR.setLastProject = function (path) {
    try {
      const clean = String(path || '').trim();
      if (!clean) return;
      window.localStorage.setItem(LAST_PROJECT_KEY, clean);
      const next = [clean].concat(
        PR.getRecentProjects().filter(function (item) {
          return PR.projectPathKey(item) !== PR.projectPathKey(clean);
        }),
      );
      const paths = next.slice(0, MAX_RECENT_PROJECTS);
      const times = readJSON(RECENT_TIMES_KEY) || {};
      writeJSON(RECENT_TIMES_KEY,Object.fromEntries(paths.map((item,i)=>{
        const key = PR.projectPathKey(item);
        return [key,i ? times[key] || 0 : Date.now()];
      })));
      writeJSON(RECENT_PROJECTS_KEY, paths);
    } catch (error) {
      /* non-persistent session is still usable */
    }
  };

  /* ---------------------------------------------- content-aware re-anchoring */

  let _anchorCacheDoc = null;
  let _anchorCacheIndex = null;

  function normForAnchor(str) {
    return String(str || '')
      .replace(/\\(?:[cC]ite[a-zA-Z*]*|parencite|textcite|footcite|autocite|eqref|ref|autoref|cref|Cref|label)(?:\[[^\]]*\]){0,2}\{[^}]*\}/g, ' ')
      .replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?/g, ' ')
      .replace(/\\(?:IEEEPARstart|PARstart|lettrine)\{([^{}]*)\}\{([^{}]*)\}/g, '$1$2')
      .replace(/\\(?:emph|textit|textbf|texttt|textrm|mathrm|text|underline)\{([^{}]*)\}/g, '$1')
      .replace(/\$\$[\s\S]*?\$\$/g, ' ')
      .replace(/\$[^$\n]*\$/g, ' ')
      .replace(/\\\([\s\S]*?\\\)/g, ' ')
      .replace(/\\[A-Za-z]+\*?/g, ' ')
      .replace(/⟦[MRCI]\d+⟧/g, ' ')
      .replace(/\[[\d,\s–—-]+\]/g, ' ')
      .replace(/\((?:[A-Za-z]\.)?\d+(?:\.\d+)*[a-z]?\)/g, ' ')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function runsPlainForAnchor(runs) {
    if (!Array.isArray(runs)) return '';
    const out = [];
    for (let i = 0; i < runs.length; i++) {
      const node = runs[i];
      if (!node) continue;
      if (typeof node === 'string') {
        out.push(node);
        continue;
      }
      if (node.k === 'text' || node.k === 'raw') {
        if (node.v != null) out.push(String(node.v));
      } else if (node.k === 'cite' || node.k === 'ref' || node.k === 'math') {
        out.push(' ');
      } else if (Array.isArray(node.children)) {
        out.push(runsPlainForAnchor(node.children));
      }
    }
    return out.join('');
  }

  function indexDocForAnchoring(doc) {
    if (!doc || typeof doc !== 'object') return null;
    if (_anchorCacheDoc === doc && _anchorCacheIndex) return _anchorCacheIndex;

    const blocksById = Object.create(null);
    const allBlocks = [];
    const sentsBySid = Object.create(null);
    const allSents = [];
    const sentencesByFile = new Map();

    function addSentence(blockId, sid, rawText, file, line, sectionPath) {
      if (!sid) return;
      const normText = normForAnchor(rawText);
      const entry = {
        sid: sid,
        blockId: blockId,
        file: file,
        line: Number(line) || 0,
        sectionPath: sectionPath.slice(),
        normText: normText,
      };
      sentsBySid[sid] = entry;
      allSents.push(entry);
      if (!sentencesByFile.has(file)) sentencesByFile.set(file, { entries: [], text: ' ' });
      const group = sentencesByFile.get(file);
      entry.start = group.text.length;
      entry.end = entry.start + normText.length;
      entry.fileIndex = group.entries.length;
      group.entries.push(entry);
      if (normText) group.text += normText + ' ';
    }

    function collectGroupSentences(blockId, runs, sentences, sidFn, file, line, sectionPath, blockTexts) {
      const r = Array.isArray(runs) ? runs : [];
      const s = Array.isArray(sentences) ? sentences : [];
      if (s.length) {
        for (let i = 0; i < s.length; i++) {
          const sent = s[i];
          if (!sent) continue;
          const r0 = Math.max(0, Number(sent.r0) || 0);
          const r1 = sent.r1 == null ? r0 : Number(sent.r1);
          const sliceText = r.length ? runsPlainForAnchor(r.slice(r0, r1 + 1)) : '';
          const text = sliceText.trim() ? sliceText : String(sent.text || '');
          blockTexts.push(text);
          addSentence(blockId, sidFn(sent), text, file, line, sectionPath);
        }
      } else if (r.length) {
        blockTexts.push(runsPlainForAnchor(r));
      }
    }

    function walkBlocks(blocks, sectionPath, theoremId = '') {
      if (!Array.isArray(blocks)) return '';
      const collection = [];
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (!b || typeof b !== 'object') continue;
        const bid = b.id ? String(b.id) : '';
        const file = String(b.file || doc.relPath || '').replace(/\\/g, '/');
        const line = Number(b.line) || 0;
        const blockTexts = [];

        if (b.t === 'theorem' && Array.isArray(b.blocks)) {
          blockTexts.push(walkBlocks(b.blocks, sectionPath, bid || theoremId));
        }
        if (bid) {
          if (b.t === 'list' && Array.isArray(b.items)) {
            for (let li = 0; li < b.items.length; li++) {
              const item = b.items[li];
              if (!item) continue;
              collectGroupSentences(
                bid,
                item.runs,
                item.sentences,
                function (sent) {
                  return bid + ':' + li + ':' + sent.i;
                },
                file, line,
                sectionPath,
                blockTexts,
              );
              if (item.blocks?.length) blockTexts.push(walkBlocks(item.blocks, sectionPath, theoremId));
            }
          } else if (b.t === 'algorithm' && Array.isArray(b.steps)) {
            for (let si = 0; si < b.steps.length; si++) {
              const step = b.steps[si];
              if (!step) continue;
              collectGroupSentences(
                bid,
                step.runs,
                step.sentences,
                function (sent) {
                  return bid + ':' + si + ':' + sent.i;
                },
                file, line,
                sectionPath,
                blockTexts,
              );
            }
          } else if (b.t === 'figure' || b.t === 'table') {
            collectGroupSentences(
              bid,
              b.captionRuns,
              b.captionSentences,
              function (sent) {
                return bid + ':cap:' + sent.i;
              },
              file, line,
              sectionPath,
              blockTexts,
            );
          } else if (Array.isArray(b.runs) || Array.isArray(b.sentences)) {
            collectGroupSentences(
              bid,
              b.runs,
              b.sentences,
              function (sent) {
                return bid + ':' + sent.i;
              },
              file, line,
              sectionPath,
              blockTexts,
            );
          }
          const fullText = blockTexts.join(' ');
          const normText = normForAnchor(fullText);
          const bEntry = {
            id: bid,
            type: b.t,
            theoremId,
            file: file,
            line: line,
            sectionPath: sectionPath.slice(),
            normText: normText,
            legacyText: PR.fx.model.blockPlainText(b).replace(/\s+/g, ' ').trim(),
            sourceLatex: b.t === 'eq' ? b.sourceLatex : undefined,
          };
          blocksById[bid] = bEntry;
          allBlocks.push(bEntry);
          collection.push(normText || normForAnchor(bEntry.legacyText));
        }
      }
      return collection.join(' ');
    }

    function walkSections(sections, parentPath) {
      if (!Array.isArray(sections)) return;
      for (let i = 0; i < sections.length; i++) {
        const sec = sections[i];
        if (!sec || typeof sec !== 'object') continue;
        const label = ((sec.number ? String(sec.number) + ' ' : '') + (sec.title ? String(sec.title) : '')).trim();
        const nextPath = label ? parentPath.concat([label]) : parentPath.slice();
        walkBlocks(sec.blocks, nextPath);
        walkSections(sec.children, nextPath);
      }
    }

    if (doc.meta && doc.meta.abstract && Array.isArray(doc.meta.abstract.blocks)) {
      walkBlocks(doc.meta.abstract.blocks, ['Abstract']);
    }
    if (doc.abstract && Array.isArray(doc.abstract.blocks)) {
      walkBlocks(doc.abstract.blocks, ['Abstract']);
    }
    walkBlocks(doc.rootBlocks, []);
    walkSections(doc.sections, []);

    const index = {
      blocksById: blocksById,
      allBlocks: allBlocks,
      sentsBySid: sentsBySid,
      allSents: allSents,
      sentencesByFile: sentencesByFile,
    };
    _anchorCacheDoc = doc;
    _anchorCacheIndex = index;
    return index;
  }

  function inFile(entry, file) {
    return !file || entry.file === file;
  }

  function sameSection(left, right) {
    const title = (part) => normForAnchor(String(part).replace(/^\s*(?:\d+(?:\.\d+)*\.?\s+)+/, ''));
    return Array.isArray(right) && right.length && left.map(title).join('/') === right.map(title).join('/');
  }

  function neighborText(index, entry, delta) {
    return (index.sentencesByFile.get(entry.file)?.entries[entry.fileIndex + delta]?.normText || '').slice(0, 1500).trimEnd();
  }

  function uniqueAnchor(matches, annotation, index) {
    if (matches.length <= 1) return matches[0] || null;
    const context = annotation.sourceAnchor;
    if (context) {
      const contextual = matches.filter(function (match) {
        if (!match[0].sid) return false;
        return (context.before || context.after) &&
          (!context.before || context.before === neighborText(index, match[0], -1)) &&
          (!context.after || context.after === neighborText(index, match[match.length - 1], 1));
      });
      if (contextual.length === 1) return contextual[0];
      if (contextual.length > 1) matches = contextual;
    }
    const inSection = matches.filter((match) => sameSection(match[0].sectionPath, annotation.sectionPath));
    return inSection.length === 1 ? inSection[0] : null;
  }

  function findSentenceSpan(index, file, text, annotation, exact) {
    if (!text) return null;
    const needle = ' ' + text + ' ';
    const matches = [];
    for (const [path, group] of index.sentencesByFile) {
      if (!inFile({ file: path }, file)) continue;
      let from = 0;
      while ((from = group.text.indexOf(needle, from)) >= 0) {
        const start = from + 1;
        const end = start + text.length;
        const entries = group.entries.filter((entry) => entry.start < end && entry.end > start);
        if (entries.length && (!exact || (entries[0].start === start && entries.at(-1).end === end))) matches.push(entries);
        from += 1;
      }
    }
    return uniqueAnchor(matches, annotation, index);
  }

  function hasText(target, quote) {
    return target === quote || (quote.length >= 28 && (' ' + target + ' ').includes(' ' + quote + ' '));
  }

  PR.annotationSourceAnchor = function (doc, sid) {
    const index = indexDocForAnchoring(doc);
    const entry = index && index.sentsBySid[sid];
    if (!entry) return undefined;
    return { before: neighborText(index, entry, -1), after: neighborText(index, entry, 1) };
  };

  PR.annotationSentenceIds = function (annotation) {
    if (!annotation || annotation.anchorState === 'unresolved' || annotation.status === 'rejected') return [];
    return annotation.anchorSentenceIds || (annotation.sentenceId ? [annotation.sentenceId] : []);
  };

  function findAnnotationAnchor(index, annotation) {
    if (annotation.targetDeleted) return null;
    const applied = annotation.status === 'applied';
    const approval = annotation.approval || {};
    const reply = annotation.aiResponse || {};
    const file = String(applied && approval.appliedFile || annotation.file || '').replace(/\\/g, '/');
    if (annotation.kind === 'equation') {
      const formula = String(applied ? approval.appliedProposed || reply.proposedLatex || '' : annotation.quote || '')
        .replace(/\r\n/g, '\n').trim();
      if (!formula) return null;
      const equations = index.allBlocks.filter((item) => item.type === 'eq' && inFile(item, file) && item.sourceLatex === formula);
      return equations.length === 1 ? equations : null;
    }
    const theoremScope = !annotation.sentenceId && (
      /^(?:thm|pf)\d+$/.test(annotation.blockId) || index.blocksById[annotation.blockId]?.type === 'theorem'
    );
    const text = normForAnchor(applied ? approval.appliedProposed || reply.proposedLatex : annotation.quote);
    if (applied && text) {
      const span = findSentenceSpan(index, file, text, annotation, false);
      if (theoremScope && span) {
        const parent = index.blocksById[span[0].blockId]?.theoremId;
        if (parent && span.every(entry => index.blocksById[entry.blockId]?.theoremId === parent)) {
          return [index.blocksById[parent]];
        }
      } else if (!theoremScope && (span || annotation.sentenceId)) {
        return span;
      }
    }

    if (annotation.sentenceId) {
      // Positions are ephemeral. Only the active quote (or the current reply's
      // source as a legacy fallback) can prove identity.
      const sentence = applied ? '' : text || normForAnchor(reply.originalLatex);
      if (!sentence) return null;
      const matches = index.allSents.filter((item) => inFile(item, file) && item.normText === sentence);
      return matches.length ? uniqueAnchor(matches.map((item) => [item]), annotation, index) :
        findSentenceSpan(index, file, sentence, annotation, true);
    }

    const quote = text || (!applied ? normForAnchor(annotation.latexSnippet) : '');
    const literal = String(applied ? approval.appliedProposed || reply.proposedLatex || '' : annotation.quote || '').replace(/\s+/g, ' ').trim();
    if (!quote && !literal) return null;
    const matches = index.allBlocks.filter((item) => inFile(item, file) && (item.type === 'theorem') === theoremScope &&
      (quote && (hasText(item.normText, quote) || hasText(normForAnchor(item.legacyText), quote)) ||
        literal && item.legacyText === literal));
    const exact = matches.filter((item) => quote && item.normText === quote || literal && item.legacyText === literal);
    return uniqueAnchor((exact.length ? exact : matches).map((item) => [item]), annotation, index);
  }

  PR.reanchorAnnotations = function (doc, annotations) {
    if (!Array.isArray(annotations) || !annotations.length || !doc) return Array.isArray(annotations) ? annotations : [];
    const index = indexDocForAnchoring(doc);
    return annotations.map(function (annotation) {
      if (!annotation || typeof annotation !== 'object') return annotation;
      const match = findAnnotationAnchor(index, annotation);
      if (!match) return { ...annotation, anchorState: 'unresolved', anchorSentenceIds: [], anchorBlockIds: [] };
      const first = match[0];
      const sentenceMode = !!(first.sid && annotation.sentenceId);
      return {
        ...annotation,
        anchorState: 'resolved',
        blockId: first.blockId || first.id,
        sentenceId: sentenceMode ? first.sid : annotation.sentenceId,
        anchorSentenceIds: sentenceMode ? match.map((entry) => entry.sid) : [],
        anchorBlockIds: [...new Set(match.map((entry) => entry.blockId || entry.id))],
        file: first.file || annotation.file,
        line: first.line || annotation.line,
        sectionPath: first.sectionPath.length ? first.sectionPath : annotation.sectionPath,
      };
    });
  };


  /* ------------------------------------------------------------- tiny store -- */

  /**
   * Create an external store. setState shallow-merges a patch (or the result of
   * a patch function) and notifies subscribers only when something changed.
   */
  PR.createStore = function (initial) {
    let state = initial || {};
    const listeners = new Set();
    const store = {
      getSnapshot: function () {
        return state;
      },
      subscribe: function (listener) {
        if (typeof listener !== 'function') return function () {};
        listeners.add(listener);
        return function () {
          listeners.delete(listener);
        };
      },
      setState: function (patch) {
        const partial = typeof patch === 'function' ? patch(state) : patch;
        if (!partial || typeof partial !== 'object') return state;
        let changed = false;
        const keys = Object.keys(partial);
        for (let i = 0; i < keys.length; i++) {
          if (state[keys[i]] !== partial[keys[i]]) {
            changed = true;
            break;
          }
        }
        if (!changed) return state;
        state = Object.assign({}, state, partial);
        const snapshot = listeners.size ? Array.from(listeners) : [];
        for (let i = 0; i < snapshot.length; i++) {
          try {
            snapshot[i]();
          } catch (error) {
            PR.warn('store subscriber failed', error);
          }
        }
        return state;
      },
    };
    return store;
  };

  PR.initialState = function () {
    return {
      /* project + document */
      project: null, /* ProjectInfo from openProject */
      projectLanguage: '', /* language of the main document across file switches */
      doc: null, /* Doc from loadDocument (possibly diff-augmented) */
      annotations: [], /* Annotation[] */
      annotationRecords: null,
      warnings: [], /* host project warnings */
      mode: 'read', /* 'read' | 'diff' */
      prefs: PR.loadPrefs(),
      /* feature-owned slices (documented in 40-layout.js) */
      translation: null,
      diff: null,
      settings: null,
      pdfPreviewOpen: false,
      rightFolded: false,
      /* round 3: persistent reader selection — single source of truth shared by
       * the document highlighter and the chat context chip.
       *   { blockId, sectionId, sentenceKeys:[data-sid strings], text, quote,
       *     sectionPath:[], line } | null */
      selection: null,
      /* request state */
      loading: null, /* { kind:'project'|'document'|'reload', label:string } | null */
      error: null, /* { message, code, detail? } | null */
      toast: null, /* { id, message, type } | null */
      activeSection: '', /* outline scroll-spy result (TOC keeps its own copy too) */
      focusSectionId: '', /* round 2: focused section id when prefs.focusMode is on */
      lastProject: PR.getLastProject(),
      recentProjects: PR.getRecentProjects(),
      projectAliases: PR.getProjectAliases(),
      theme: PR.theme && typeof PR.theme.get === 'function' ? PR.theme.get() : 'light',
      localeRevision: 0,
    };
  };

  /** Lazily create the singleton store; safe to call from any module. */
  PR.getStore = function () {
    if (!PR._store) {
      PR._store = PR.createStore(PR.initialState());
      PR.actions = PR.createActions(PR._store);
    }
    return PR._store;
  };

  PR.getActions = function () {
    PR.getStore();
    return PR.actions;
  };

  /** Shared render context handed to feature render functions (see 40-layout.js). */
  PR.getFctx = function () {
    const store = PR.getStore();
    return {
      state: store.getSnapshot(),
      actions: PR.actions,
      t: PR.t,
      api: PR.api,
      PR: PR,
      store: store,
      app: PR.appContext || null,
    };
  };

  /** React hook: subscribe to the whole snapshot (or a selected slice). */
  PR.useApp = function (selector) {
    const store = PR.getStore();
    React.useSyncExternalStore(store.subscribe, store.getSnapshot);
    const snapshot = store.getSnapshot();
    if (typeof selector === 'function') return selector(snapshot);
    return snapshot;
  };

  /* ---------------------------------------------------------------- actions -- */

  /**
   * Bootstrap the host-configured default project once per fresh session.
   * Priority: an existing lastProject (explicit user history) always wins; the
   * settings `defaultProject` path is only a fallback so the Lead can point a
   * fresh page at a fixture. Never throws; resolves true when a load was started.
   */
  PR.bootstrapDefaultProject = function () {
    const store = PR.getStore();
    const actions = PR.actions;
    const snapshot = store.getSnapshot();
    if (snapshot.project || snapshot.loading) return Promise.resolve(false);
    /* Standalone entry: ?project=... query param or CLI --project takes top priority */
    let explicit = '';
    try {
      if (typeof window !== 'undefined' && window.location && window.location.search) {
        const params = new URLSearchParams(window.location.search);
        explicit = String(params.get('project') || '').trim();
      }
      if (!explicit && typeof window !== 'undefined' && window.__PAPERREAD_INITIAL_PROJECT__) {
        explicit = String(window.__PAPERREAD_INITIAL_PROJECT__).trim();
      }
    } catch (error) {
      /* ignore URL parsing issues */
    }
    if (explicit) {
      actions.openPath(explicit);
      return Promise.resolve(true);
    }
    if (snapshot.lastProject || PR.getLastProject()) return Promise.resolve(false);
    const settingsPromise = snapshot.settings
      ? Promise.resolve(snapshot.settings)
      : PR.api.call('getSettings', {}, { timeout: PR.api.FAST_TIMEOUT }).then(function (settings) {
          if (settings) actions.setSettings(settings);
          return settings;
        });
    return settingsPromise
      .then(function (settings) {
        const current = store.getSnapshot();
        if (current.project || current.loading) return false;
        if (current.lastProject || PR.getLastProject()) return false;
        const candidate =
          settings && typeof settings.defaultProject === 'string' ? settings.defaultProject.trim() : '';
        if (!candidate) return false;
        PR.reportClient('bootstrap-default-project', 'paperread-ui', { path: candidate });
        actions.openPath(candidate);
        return true;
      })
      .catch(function (error) {
        PR.warn('default project bootstrap failed', error);
        return false;
      });
  };

  function findFeatureHook(name) {
    const direct = PR.hooks && PR.hooks[name];
    if (typeof direct === 'function') return direct;
    const list = PR.featureList();
    for (let i = 0; i < list.length; i++) {
      const hook = list[i] && list[i].hooks && list[i].hooks[name];
      if (typeof hook === 'function') return hook;
    }
    return null;
  }

  PR.createActions = function (store) {
    let toastTimer = 0;

    function get() {
      return store.getSnapshot();
    }
    function set(patch) {
      return store.setState(patch);
    }
    function clearToastTimer() {
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = 0;
      }
    }

    function dismissToast() {
      clearToastTimer();
      set({ toast: null });
    }

    function toast(message, type) {
      if (message === undefined || message === null || message === '') return null;
      clearToastTimer();
      const id = Date.now() + ':' + Math.random().toString(36).slice(2, 7);
      set({ toast: { id: id, message: String(message), type: type || 'info' } });
      toastTimer = setTimeout(function () {
        toastTimer = 0;
        set({ toast: null });
      }, type === 'error' ? 6000 : 3600);
      return id;
    }

    function setError(error) {
      if (!error) {
        set({ error: null });
        return;
      }
      if (typeof error === 'string') error = { message: error, code: 'CLIENT_ERROR' };
      set({ error: error });
    }

    function clearError() {
      set({ error: null });
    }

    function setPref(key, value) {
      const state = get();
      const prefs = Object.assign({}, state.prefs);
      if (key && typeof key === 'object') Object.assign(prefs, key);
      else prefs[key] = value;
      PR.savePrefs(prefs);
      set(key === 'chatOpen' ? { prefs, rightFolded:false } : { prefs });
    }

    function setMode(mode) {
      const next = mode === 'diff' ? 'diff' : 'read';
      const state = get();
      if (state.mode === next) return;
      /* round 3: a selection belongs to the document view it was made in */
      set({ mode: next, selection: null });
      PR.runHook('onModeChange', PR.getFctx(), [next]);
      if (next === 'diff' && !PR.hasFeature('diff')) toast(PR.t('diff.needFeature'), 'info');
    }

    function setDoc(doc) {
      const state = get();
      const current = doc && state.projectLanguage ? { ...doc, projectLanguage: state.projectLanguage } : doc;
      const patch = { doc: current };
      const records = state.annotationRecords || state.annotations;
      if (current && Array.isArray(records)) patch.annotations = PR.reanchorAnnotations(current, records);
      set(patch);
    }

    function setAnnotations(list) {
      const next = Array.isArray(list) ? list.filter(item => item.status !== 'rejected') : [];
      const doc = get().doc;
      set({ annotationRecords: next, annotations: doc && next.length ? PR.reanchorAnnotations(doc, next) : next });
    }

    function setTranslation(translation) {
      set({ translation: translation });
    }

    function setDiff(diff) {
      set({ diff: diff });
    }

    function setPdfPreviewOpen(open, pageLabel) {
      const state = get();
      const pdfTarget = open && (typeof pageLabel === 'string' || Number.isInteger(pageLabel))
        ? {pageLabel, root:state.project?.root, file:state.project?.mainRelPath || state.doc?.relPath} : null;
      set({pdfTarget, pdfPreviewOpen: Boolean(open), rightFolded:false });
    }

    function setSettings(settings) {
      set({ settings: settings });
    }

    /**
     * Round 3 persistent selection — the single data source for the reader
     * highlight (60-docview `pr-selected`) and the chat context chip (85-chat).
     * Shape: { blockId, sectionId, scope?, sentenceKeys:[string], text, quote,
     * sectionPath:[], line } | null. It is NOT cleared by clicks, scrolling or
     * focus changes; only by a new selection, clearSelection(), Esc, or a
     * document/mode switch (handled in loadDocumentBundle/setMode).
     */
    function setSelection(selection) {
      if (!selection || typeof selection !== 'object') {
        set({ selection: null });
        return null;
      }
      const sentenceKeys = Array.isArray(selection.sentenceKeys)
        ? selection.sentenceKeys.filter(function (key) {
            return typeof key === 'string' && key;
          })
        : [];
      let blockId = selection.blockId ? String(selection.blockId) : '';
      if (!blockId && sentenceKeys.length) {
        const first = sentenceKeys[0];
        const cut = first.indexOf(':');
        blockId = cut > 0 ? first.slice(0, cut) : first;
      }
      if (!blockId && !sentenceKeys.length) {
        set({ selection: null });
        return null;
      }
      const text = selection.text === null || selection.text === undefined ? '' : String(selection.text);
      const normalized = {
        blockId: blockId,
        sectionId: selection.sectionId ? String(selection.sectionId) : '',
        ...(selection.scope ? { scope: String(selection.scope) } : {}),
        sentenceKeys: sentenceKeys,
        text: text,
        quote: selection.quote === null || selection.quote === undefined ? text : String(selection.quote),
        sectionPath: Array.isArray(selection.sectionPath) ? selection.sectionPath.slice() : [],
        line: typeof selection.line === 'number' ? selection.line : null,
      };
      set({ selection: normalized });
      PR.runHook('onSelectionChange', PR.getFctx(), [normalized]);
      return normalized;
    }

    function clearSelection() {
      if (get().selection) set({ selection: null });
    }

    function setLoading(loading) {
      set({ loading: loading || null });
    }

    function setActiveSection(sectionId) {
      set({ activeSection: sectionId || '' });
    }

    function setProject(project) {
      const state = get();
      set({ project: project || null, projectLanguage: state.project?.root === project?.root ? state.projectLanguage : '' });
    }

    function setWarnings(warnings) {
      set({ warnings: Array.isArray(warnings) ? warnings : [] });
    }

    /* ----- round 2: reading size / focus mode / resizable layout ----------- */

    function setReaderFontSize(px) {
      setPref('readerFontSize', PR.clampPref('readerFontSize', px));
    }

    function toggleFocusMode(next) {
      const enabled = next === undefined ? !get().prefs.focusMode : !!next;
      setPref('focusMode', enabled);
      if (!enabled) set({ focusSectionId: '' });
    }

    function setFocusSection(sectionId) {
      const id = sectionId == null ? '' : String(sectionId);
      if (!get().prefs.focusMode) setPref('focusMode', true);
      set({ focusSectionId: id });
      if (id) {
        PR.runHook('onFocusSection', PR.getFctx(), [id]);
      }
    }

    function showFullDocument() {
      set({ focusSectionId: '' });
    }

    function setTocWidth(px) {
      setPref('tocWidth', PR.clampPref('tocWidth', px));
    }

    function setRightWidth(px) {
      setPref('rightWidth', PR.clampPref('rightWidth', px));
    }

    /** Round 3: UI font tier (toolbars/outline/panels/chat), 12–18px. */
    function setUiFontSize(px) {
      setPref('uiFontSize', PR.clampPref('uiFontSize', px));
    }

    /* ----- project/document loading ---------------------------------------- */

    let projectNavigation = 0;
    let documentSequence = 0;

    function loadDocumentBundle(project, relPath, options) {
      const opts = options || {};
      const sequence = ++documentSequence;
      const navigation = opts.navigation ?? projectNavigation;
      const isCurrent = () => sequence === documentSequence && navigation === projectNavigation &&
        get().project?.root === project.root;
      set({
        loading: { kind: opts.reload ? 'reload' : 'document', label: PR.t(opts.reload ? 'loading.reload' : 'loading.document') },
        error: null,
      });
      return PR.api
        .call('loadDocument', { projectRoot: project.root, relPath: relPath }, { timeout: 180000 })
        .then(async function (bundle) {
          if (!isCurrent()) return { ok: false, cancelled: true };
          const loaded = bundle?.doc;
          const projectLanguage = relPath === project.mainRelPath ? loaded?.language || '' : get().projectLanguage;
          const doc = loaded ? { ...loaded, projectLanguage } : null;
          const rawAnnotations = (bundle?.annotations || []).filter(item => item.status !== 'rejected');
          const annotations = doc && rawAnnotations.length ? PR.reanchorAnnotations(doc, rawAnnotations) : rawAnnotations;
          const documentState = {
            doc: doc,
            reviewPosition: opts.reviewPosition || null,
            projectLanguage: projectLanguage,
            annotations: annotations,
            annotationRecords: rawAnnotations,
            loading: null,
            error: null,
            translation: null,
            diff: null,
            selection: null,
            activeSection: '',
            mode: 'read',
          };
          const commit = () => { if (isCurrent()) set(documentState); };
          if (opts.fromHome && doc) await PR.motion.changeScreen('project', commit);
          else commit();
          if (!isCurrent()) return { ok: false, cancelled: true };
          PR.runHook('onDocumentLoaded', PR.getFctx(), [doc, bundle]);
          const after = get();
          PR.reportClient('doc-rendered', 'paperread-doc', {
            docHash: (doc && doc.hash) || '',
            sections: doc && Array.isArray(doc.sections) ? doc.sections.length : 0,
            blocks: (doc && doc.stats && doc.stats.blocks) || 0,
            rootBlocks: (doc && Array.isArray(doc.rootBlocks) && doc.rootBlocks.length) || 0,
            mode: after.mode,
            showZh: !!(after.prefs && after.prefs.showZh),
          });
          const docWarnings = (doc && doc.warnings) || [];
          if (docWarnings.length) toast(docWarnings[0], 'info');
          return { ok: true, doc: doc, annotations: annotations };
        })
        .catch(function (error) {
          if (!isCurrent()) return { ok: false, cancelled: true };
          const message = PR.api.errText(error);
          set({ loading: null, error: { message: message, code: error && error.code, detail: error && error.detail } });
          PR.reportClient('error', 'load-document', { message: message, code: error && error.code });
          PR.reportClient('doc-render-error', 'paperread-doc', {
            stage: 'load-document',
            message: message,
            code: error && error.code,
            stack: String((error && error.stack) || '').slice(0, 3000),
          });
          toast(message, 'error');
          return { ok: false, error: { message: message, code: error && error.code } };
        });
    }

    function loadPath(path, options) {
      const dir = String(path == null ? '' : path).trim();
      if (!dir) {
        const error = { message: PR.t('error.noTex'), code: 'NO_PATH' };
        set({ error: error });
        return Promise.resolve({ ok: false, error: error });
      }
      return loadProject('openProject', { path: dir }, options);
    }

    function loadProject(method, params, options) {
      const fromHome = !get().project;
      const navigation = ++projectNavigation;
      set({ loading: { kind: 'project', label: PR.t('loading.project') }, error: null });
      return PR.api
        .call(method, params, { timeout: 60000 })
        .then(function (info) {
          if (navigation !== projectNavigation) return { ok: false, cancelled: true };
          PR.runHook('onProjectOpen', PR.getFctx(), [info]);
          if (!info || !info.root) {
            throw Object.assign(new Error(PR.t('error.openProject')), { code: 'BAD_PROJECT' });
          }
          const rel = info.mainRelPath || (info.texFiles && info.texFiles.length ? info.texFiles[0].rel : '');
          if (!info.demo) PR.setLastProject(info.root);
          set({
            project: info,
            reviewPosition: null,
            projectLanguage: '',
            pdfPreviewOpen: false,
            rightFolded: false,
            warnings: (info.warnings || []).slice(),
            lastProject: PR.getLastProject(),
            recentProjects: PR.getRecentProjects(),
          });
          if (info.dataDirectoryWarning) toast(info.dataDirectoryWarning, 'info');
          try {
            if (typeof document !== 'undefined') {
              const titleName = info.demo ? PR.t('tour.sample') : PR.util.baseName(info.root) || info.root;
              document.title = titleName + ' · ' + PR.t('app.name');
            }
          } catch (error) {
            /* ignore */
          }
          if (!rel) {
            const error = { message: PR.t('error.noTex'), code: 'NO_TEX', detail: info.warnings || [] };
            set({ loading: null, error: error, doc: null });
            PR.reportClient('error', 'no-tex', { root: info.root });
            return { ok: false, project: info, error: error };
          }
          return loadDocumentBundle(info, rel, { ...options, fromHome, navigation });
        })
        .catch(function (error) {
          if (navigation !== projectNavigation) return { ok: false, cancelled: true };
          const message = PR.api.errText(error);
          set({ loading: null, error: { message: message, code: error && error.code } });
          PR.reportClient('error', 'open-project', { message: message, code: error && error.code });
          toast(message, 'error');
          return { ok: false, error: { message: message, code: error && error.code } };
        });
    }

    function loadTexFile(relPath) {
      const state = get();
      if (!state.project || !relPath) return Promise.resolve({ ok: false });
      return loadDocumentBundle(state.project, relPath, { reload: true });
    }

    function reload({ reviewPosition } = {}) {
      const state = get();
      if (!state.project) return openProjectDialog();
      const rel =
        (state.doc && state.doc.relPath) ||
        state.project.mainRelPath ||
        (state.project.texFiles && state.project.texFiles.length ? state.project.texFiles[0].rel : '');
      if (!rel) return Promise.resolve({ ok: false });
      return loadDocumentBundle(state.project, rel, { reload: true, reviewPosition });
    }

    function openProjectDialog() {
      const state = get();
      const initialDir = (state.project && state.project.root) || state.lastProject || PR.getLastProject() || '';
      const pickPromise = PR.api
        .call('pickDirectory', { initialDir: initialDir }, { timeout: 0 })
        .then(function (result) {
          if (!result || result.cancelled || !result.path) return null;
          return String(result.path);
        });
      return pickPromise
        .then(function (dir) {
          if (!dir) {
            set({ loading: null });
            return null;
          }
          return loadPath(dir);
        })
        .catch(function (error) {
          const message = PR.api.errText(error);
          set({ loading: null, error: { message: message, code: error && error.code } });
          toast(message, 'error');
          return null;
        });
    }

    function toggleTheme() {
      if (PR.theme && typeof PR.theme.toggle === 'function') {
        const next = PR.theme.toggle();
        set({ theme: next });
        return next;
      }
      const next = get().theme === 'dark' ? 'light' : 'dark';
      set({ theme: next });
      return next;
    }

    function openLastProject() {
      const state = get();
      const path = state.lastProject || PR.getLastProject();
      if (!path) return openProjectDialog();
      return loadPath(path);
    }

    function refreshAnnotations() {
      const state = get();
      if (!state.project || !state.doc) return Promise.resolve([]);
      return PR.api
        .call('listAnnotations', { projectRoot: state.project.root, relPath: state.doc.relPath })
        .then(function (result) {
          const list = (result && result.annotations) || [];
          setAnnotations(list);
          PR.runHook('onAnnotationsChanged', PR.getFctx(), [list]);
          return list;
        })
        .catch(function (error) {
          PR.warn('refreshAnnotations failed', error);
          return get().annotations;
        });
    }

    function openAnnotationEditor(blockId) {
      const fctx = PR.getFctx();
      const hook = findFeatureHook('openAnnotationEditor');
      if (hook) {
        try {
          return hook(blockId, fctx);
        } catch (error) {
          PR.warn('openAnnotationEditor hook failed', error);
        }
      }
      toast(PR.t('error.noFeature'), 'info');
      return undefined;
    }

    /** Scroll the reading pane to a block (used by features, e.g. annotation list). */
    function scrollToBlock(blockId) {
      if (PR.appContext && typeof PR.appContext.scrollToBlock === 'function') {
        return PR.appContext.scrollToBlock(blockId);
      }
      return false;
    }

    /** Scroll the reading pane to a section anchor. */
    function scrollToSection(sectionId) {
      if (PR.appContext && typeof PR.appContext.scrollToSection === 'function') {
        return PR.appContext.scrollToSection(sectionId);
      }
      return false;
    }

    function renameProject(path, alias) {
      const nextAliases = PR.setProjectAlias(path, alias);
      set({ projectAliases: nextAliases });
      return nextAliases;
    }

    function rememberDownload(path, name) {
      const next=[path,...PR.getRecentProjects().filter(p=>PR.projectPathKey(p)!==PR.projectPathKey(path))].slice(0,MAX_RECENT_PROJECTS);
      writeJSON(RECENT_PROJECTS_KEY,next);
      set({recentProjects:next,projectAliases:PR.setProjectAlias(path,name)});
    }

    function removeRecentProject(path) {
      const nextRecent = PR.removeRecentProject(path);
      set({ recentProjects: nextRecent, lastProject: PR.getLastProject() });
      return nextRecent;
    }

    /** Return to the Landing home page (to view stats or switch projects). */
    function goHome() {
      const navigation = ++projectNavigation;
      const commit = function () {
        if (navigation !== projectNavigation) return;
        if (typeof document !== 'undefined') document.title = PR.t('app.name');
        set({
          project: null,
          reviewPosition: null,
          projectLanguage: '',
          pdfPreviewOpen: false,
          rightFolded: false,
          doc: null,
          diff: null,
          translation: null,
          annotations: null,
          annotationRecords: null,
          selection: null,
          loading: null,
          error: null,
          warnings: [],
          activeSectionId: null,
          focusMode: false,
          focusSectionId: null,
          mode: 'read',
        });
      };
      return PR.motion.changeScreen('home', commit);
    }

    return {
      /* state setters */
      setDoc: setDoc,
      setAnnotations: setAnnotations,
      setTranslation: setTranslation,
      setDiff: setDiff,
      setRightFolded: rightFolded => set({ rightFolded }),
      setPdfPreviewOpen: setPdfPreviewOpen,
      setSettings: setSettings,
      setSelection: setSelection,
      setLoading: setLoading,
      setActiveSection: setActiveSection,
      setProject: setProject,
      setWarnings: setWarnings,
      setError: setError,
      clearError: clearError,
      setMode: setMode,
      setPref: setPref,
      /* round 2: reading size + focus mode + resizable layout */
      setReaderFontSize: setReaderFontSize,
      toggleFocusMode: toggleFocusMode,
      setFocusSection: setFocusSection,
      showFullDocument: showFullDocument,
      setTocWidth: setTocWidth,
      setRightWidth: setRightWidth,
      /* round 3: UI font tier + persistent selection */
      setUiFontSize: setUiFontSize,
      setSelection: setSelection,
      clearSelection: clearSelection,
      /* feedback */
      toast: toast,
      dismissToast: dismissToast,
      /* project lifecycle */
      openProjectDialog: openProjectDialog,
      openLastProject: openLastProject,
      goHome: goHome,
      renameProject: renameProject,
      rememberDownload: rememberDownload,
      removeRecentProject: removeRecentProject,
      loadPath: loadPath,
      openPath: loadPath,
      openDemoProject: function () {
        return loadProject('createDemoProject', {});
      },
      loadTexFile: loadTexFile,
      reload: reload,
      refreshAnnotations: refreshAnnotations,
      toggleTheme: toggleTheme,
      /* collaboration with features */
      openAnnotationEditor: openAnnotationEditor,
      scrollToBlock: scrollToBlock,
      scrollToSection: scrollToSection,
    };
  };
})();
