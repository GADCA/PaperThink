/**
 * PaperThink feature — 右侧 AI 对话面板 (VS Code Codex/Copilot style, ROUND4).
 *
 * Registers PR.features.chat (order 60):
 *   toolbarRight(fctx)  “对话” toggle button (open/close)
 *   rightPanel(fctx)    the chat column content when prefs.chatOpen is true, else null.
 *                       LayoutApp renders it inside the resizable right column added by
 *                       client-reader (prefs.rightWidth); rightPanelWidth = 380 is the
 *                       initial width suggestion (contract unchanged).
 *
 * ROUND4 visual structure (DOM mapping):
 *   .prfx-chat
 *     .prfx-chat-head (sticky 44px: .prfx-chat-head-title “论文对话”; .prfx-chat-head-actions
 *        = 新对话 icon (reload glyph) + 关闭 icon (×), 26px compact icon buttons)
 *     .prfx-chat-scroll (flex:1 scroll; empty state OR message list)
 *       .prfx-chat-empty (centered glyph + title + one subtitle + suggestion pills
 *          that fill the composer; one tiny memory-only line)
 *       .prfx-chat-timediv  “今天 HH:MM” (first message / gap > 5 min, before a user msg)
 *       .prfx-chat-msg-user → .prfx-chat-bubble (right-aligned soft bubble)
 *       .prfx-chat-msg-assistant → .prfx-chat-md (article-style markdown, no bubble)
 *          + .prfx-chat-status (elapsed time while streaming, or
 *            “已处理 N 秒” after completion, or compact error + retry)
 *     .prfx-chat-composer
 *       optional .prfx-chat-ctxrow chip “上下文：选中片段 · …” ×  (clears state.selection)
 *       .prfx-chat-inputwrap (rounded, focus ring)
 *         textarea.prfx-chat-textarea (auto-grow 56–160px)
 *         .prfx-chat-composerbar: .prfx-chat-modelbtn (name + chevron, opens
 *            .prfx-chat-modelmenu) and circular .prfx-chat-send (arrow / stop square)
 *
 * Behaviour kept from R2/R3: streaming /paperread/chat NDJSON, stop, clear, model from
 * chatConfig persisted via saveSettings({chatModel}), context from state.selection (chip remove
 * → clearSelection), markdown-lite + renderMath with display-math auto-fit (no scrollbars),
 * inline math baseline aligned, chat text em-sized under --pr-ui-font-size, conversation in
 * page memory only (no localStorage/sessionStorage/.paperthink writes; chatModel is the only
 * persisted setting).
 */
(function () {
  'use strict';

  var fx = PR.fx;
  PR.hooks = PR.hooks || {};
  PR.features = PR.features || {};

  var MAX_HISTORY_MESSAGES = 12;
  var MAX_CONTENT_CHARS = 4000;
  var MAX_SECTION_TEXT = 6000;
  var MAX_OUTLINE = 1500;
  var MAX_MATH_ITEMS = 200;
  var EMIT_THROTTLE_MS = 70;

  /* ================================================================== */
  /* module state                                                        */
  /* ================================================================== */

  var chat = {
    config: null,
    configVersion: 0,
    configLoading: false,
    configError: '',
    model: '',
    /** ROUND3 G: the ONLY conversation storage — page memory, never persisted. */
    messages: [],
    currentKey: '',
    streaming: false,
    abort: null,
    error: '',
    notice: '',
    mathCache: {}, /* "display|tex" -> {html, ok} */
    mathRequested: {},
    mathPending: false,
    mathVersion: 0, /* bumped when new KaTeX HTML arrives (triggers display-math fit) */
    emitTimer: 0,
    seq: 0,
  };

  function emit() {
    if (chat.emitTimer) {
      window.clearTimeout(chat.emitTimer);
      chat.emitTimer = 0;
    }
    fx.emit('chat-ui', null);
  }

  function scheduleEmit() {
    if (chat.emitTimer) return;
    chat.emitTimer = window.setTimeout(function () {
      chat.emitTimer = 0;
      fx.emit('chat-ui', null);
    }, EMIT_THROTTLE_MS);
  }

  function docKeyOf(fctx) {
    var projectRoot = fx.projectRoot(fctx);
    var relPath = fx.relPath(fctx);
    if (projectRoot && !relPath && !fx.doc(fctx)) return projectRoot+'|outline';
    if (!projectRoot || !relPath) return '';
    return projectRoot + '|' + relPath;
  }

  function newMessageId() {
    chat.seq += 1;
    return 'chat-' + Date.now().toString(36) + '-' + chat.seq;
  }

  function clampText(text, limit) {
    var value = String(text == null ? '' : text);
    if (!value) return '';
    if (!limit || value.length <= limit) return value;
    return value.slice(0, Math.max(0, limit - 1)) + '…';
  }

  /* ================================================================== */
  /* open / close                                                        */
  /* ================================================================== */

  function isOpen(fctx) {
    return !!fx.prefs(fctx).chatOpen && !fx.state(fctx).rightFolded;
  }

  function openChat(fctx) {
    if (fx.state(fctx).pdfPreviewOpen) fx.actions(fctx).setPdfPreviewOpen(false);
    ensureConfig(fctx, false);
    chat.currentKey = docKeyOf(fctx);
    fx.setPref(fctx, 'chatOpen', true);
  }

  /**
   * ROUND3 G: closing the panel drops the in-memory conversation and the chat context
   * (state.selection / its copy) — nothing was persisted, so there is nothing else to clear.
   */
  function closeChat(fctx) {
    chat.outline=null;
    abortStreaming();
    chat.messages = [];
    chat.error = '';
    chat.notice = '';
    chat.currentKey = '';
    clearChatSelection(fctx);
    fx.setPref(fctx, 'chatOpen', false);
    emit();
  }

  function clearChatSelection(fctx) {
    if (fctx && fx.has(fctx, 'clearSelection')) fx.act(fctx, 'clearSelection');
    if (PR.fx && typeof PR.fx.clearLastSelection === 'function') PR.fx.clearLastSelection();
  }

  function toggleChat(fctx) {
    if (isOpen(fctx)) closeChat(fctx);
    else openChat(fctx);
  }

  /* ================================================================== */
  /* models                                                              */
  /* ================================================================== */

  function ensureConfig(fctx, force) {
    if (fx.state(fctx).project?.demo) return;
    if (chat.configLoading) return;
    if (chat.config && !force) return;
    chat.configLoading = true;
    const version = ++chat.configVersion;
    chat.configError = '';
    emit();
    PR.api
      .call('chatConfig', {}, { timeout: 20000 })
      .then(
        function (data) {
          if (version !== chat.configVersion) return;
          chat.configLoading = false;
          chat.config = data || { models: [], defaultModel: 'deepseek-v4-pro', hasApiKey: false };
          chat.configError = '';
          pickDefaultModel();
          emit();
        },
        function (error) {
          if (version !== chat.configVersion) return;
          chat.configLoading = false;
          chat.configError = friendlyChatError(error);
          chat.config = chat.config || { models: [], defaultModel: '', hasApiKey: true };
          emit();
        },
      );
  }

  fx.on('model-connection', function () {
    chat.configVersion += 1;
    chat.config = null;
    chat.configLoading = false;
    chat.model = '';
    const fctx = PR.getFctx();
    if (fctx && isOpen(fctx)) ensureConfig(fctx, true);
  });

  function pickDefaultModel() {
    var config = chat.config;
    if (!config) return;
    var models = Array.isArray(config.models) ? config.models : [];
    var ids = models.map(function (model) { return model && model.id; }).filter(Boolean);
    if (chat.model && ids.indexOf(chat.model) >= 0) return;
    if (config.defaultModel && (!ids.length || ids.indexOf(config.defaultModel) >= 0)) {
      chat.model = config.defaultModel;
      return;
    }
    if (ids.length) {
      chat.model = ids.indexOf('deepseek-v4-pro') >= 0 ? 'deepseek-v4-pro' : ids[0];
      return;
    }
    chat.model = config.defaultModel || chat.model || '';
  }

  function selectModel(fctx, modelId) {
    if (!modelId || chat.model === modelId) return;
    chat.model = modelId;
    emit();
    PR.api
      .call('saveSettings', { patch: { chatModel: modelId } })
      .then(function (settings) {
        if (settings) fx.act(fctx, 'setSettings', settings);
      })
      .catch(function (error) {
        fx.toastFor(fctx, PR.tf('fx.chatModelSaveFailed', { message: fx.errorText(error) }), 'error');
      });
  }

  function modelOptions(fctx, config = chat.config) {
    var models = config && Array.isArray(config.models) ? config.models : [];
    var options = models
      .filter(function (model) { return model && model.id; })
      .map(function (model) {
        const comparable = (text) => String(text || '').toLowerCase().replace(/[-_\s]/g, '');
        const label = model.label && comparable(model.label) !== comparable(model.id) ? model.label : modelDisplayName(model.id);
        return { value: model.id, label,
          provider: model.provider || modelProvider(model.id), efforts: Array.isArray(model.efforts) ? model.efforts : [] };
      });
    if (!options.length) {
      var fallback = (config && config.defaultModel) || chat.model || fx.state(fctx).settings?.chatModel || 'deepseek-v4-pro';
      options.push({ value: fallback, label: modelDisplayName(fallback), provider: modelProvider(fallback), efforts: [] });
    }
    return options;
  }

  const FEATURED_CHAT_MODELS = [
    ['deepseek', [/^deepseek-(?:flash|v4(?:\.\d+)?-flash)/i, /^deepseek-v4(?:\.\d+)?-pro/i]],
    ['openai', ['astra', 'sol', 'terra', 'luna'].map((tier) => new RegExp('^gpt-\\d+(?:\\.\\d+)?-' + tier + '(?:-|$)', 'i'))],
    ['anthropic', [/^claude-(?:fable|mythos)-5/i, /^claude-opus-/i, /^claude-sonnet-/i, /^claude-haiku-/i]],
    ['gemini', ['neon', 'carbon', 'argon', 'hydrogen'].map((tier) => new RegExp('^gemini-4-' + tier + '(?:-|$)', 'i'))],
  ];

  function modelProvider(id) {
    return /^deepseek/i.test(id) ? 'deepseek' : /^gpt-/i.test(id) ? 'openai' :
      /^claude-/i.test(id) ? 'anthropic' : /^gemini-/i.test(id) ? 'gemini' : 'other';
  }

  function orderedModelGroups(models, currentModel) {
    const newest = [...models].sort((a, b) => {
      const version = (id) => Number((id.match(/(?:gpt-|v|opus-|sonnet-|haiku-|fable-|mythos-)(\d+(?:[.-]\d+)?)/i)?.[1] || '0').replace('-', '.'));
      return version(b.value) - version(a.value) || a.value.length - b.value.length ||
        b.value.localeCompare(a.value, undefined, { numeric: true });
    });
    const grouped = FEATURED_CHAT_MODELS.map(([provider, patterns]) => ({
      provider, models: patterns.map((pattern) => newest.find(({ value }) => pattern.test(value))).filter(Boolean),
    })).filter((group) => group.models.length);
    const current = models.find(({ value }) => value === currentModel);
    if (!grouped.length) {
      const fallback = [...new Set([current, ...models].filter(Boolean))].slice(0, 4);
      return fallback.map((option) => option.provider).filter((provider, index, values) => values.indexOf(provider) === index)
        .map((provider) => ({ provider, models: fallback.filter((option) => option.provider === provider) }));
    }
    if (current && !grouped.some((group) => group.models.includes(current))) {
      grouped.push({ provider: 'current', models: [current] });
    }
    return grouped;
  }

  function modelEffort(fctx, model, advertised) {
    const saved = fx.prefs(fctx).chatEffort?.[model];
    return advertised?.includes(saved) ? saved : 'auto';
  }

  /* ================================================================== */
  /* context building                                                    */
  /* ================================================================== */

  function sectionLabel(section) {
    if (!section) return '';
    return fx.model.sectionLabel(section) || [section.number, section.title].filter(Boolean).join(' ');
  }

  function pathToSection(doc, sectionId) {
    var path = [];
    var found = false;
    function walk(sections, trail) {
      if (!Array.isArray(sections) || found) return;
      for (var i = 0; i < sections.length; i++) {
        var section = sections[i];
        if (!section) continue;
        var label = sectionLabel(section);
        var nextTrail = trail.concat([label]);
        if (section.id === sectionId) {
          path = nextTrail;
          found = true;
          return;
        }
        walk(section.children, nextTrail);
      }
    }
    walk(doc && doc.sections, []);
    return path;
  }

  function currentSectionInfo(fctx) {
    var state = fx.state(fctx);
    var doc = fx.doc(fctx);
    var sectionId = state.focusSectionId || state.activeSection || '';
    var section = doc && sectionId ? fx.model.findSection(doc, sectionId) : null;
    return {
      sectionId: sectionId,
      section: section,
      path: doc && sectionId ? pathToSection(doc, sectionId) : [],
      text: section ? sectionExcerpt(section, MAX_SECTION_TEXT) : '',
    };
  }

  /** Section excerpt: own blocks + descendant blocks until the char limit. */
  function sectionExcerpt(section, limit) {
    var parts = [];
    var size = 0;
    function addText(text) {
      var value = String(text || '').replace(/\s+/g, ' ').trim();
      if (!value || size >= limit) return;
      var room = limit - size;
      if (value.length > room) value = value.slice(0, Math.max(0, room - 1)) + '…';
      parts.push(value);
      size += value.length + 1;
    }
    function walkBlocks(blocks) {
      for (var i = 0; i < (blocks || []).length && size < limit; i++) {
        var block = blocks[i];
        if (!block) continue;
        addText(fx.model.blockPlainText(block));
        if (block.t === 'theorem' && Array.isArray(block.blocks)) walkBlocks(block.blocks);
      }
    }
    function walkSection(current) {
      if (!current || size >= limit) return;
      walkBlocks(current.blocks);
      var children = Array.isArray(current.children) ? current.children : [];
      for (var i = 0; i < children.length && size < limit; i++) walkSection(children[i]);
    }
    walkSection(section);
    return parts.join('\n');
  }

  function buildOutline(doc, limit) {
    var lines = [];
    var size = 0;
    function walk(sections, depth) {
      for (var i = 0; i < (sections || []).length && size < limit; i++) {
        var section = sections[i];
        if (!section) continue;
        var label = (section.number ? section.number + ' ' : '') + (section.title || '');
        var line = new Array(depth + 1).join('  ') + label;
        lines.push(line);
        size += line.length + 1;
        walk(section.children, depth + 1);
      }
    }
    walk(doc && doc.sections, 0);
    return lines.join('\n');
  }

  function docTitle(doc) {
    if (!doc) return '';
    var runs = doc.meta && doc.meta.title;
    if (runs && PR.util && typeof PR.util.plainText === 'function') {
      var title = PR.util.plainText(runs).replace(/\s+/g, ' ').trim();
      if (title) return title;
    }
    return doc.relPath || '';
  }

  /**
   * ROUND3 G: the chat context chip is the same selection as the persistent reader
   * highlight — state.selection (client-reader store, written by 80-selection.js).
   * PR.fx.lastSelection is only a transitional fallback for selections that could not be
   * represented in state.selection.
   */
  function activeSelectionFor(fctx) {
    var state = fx.state(fctx);
    var selected = state && state.selection ? state.selection : null;
    if (selected) {
      return {
        text: selected.text || selected.quote || '',
        raw: selected.quote || selected.text || '',
        file: selected.file || '',
        sectionPath: Array.isArray(selected.sectionPath) ? selected.sectionPath : [],
        line: selected.line || 0,
        blockIds: selected.blockId ? [selected.blockId] : [],
        sentenceKeys: Array.isArray(selected.sentenceKeys) ? selected.sentenceKeys : [],
        fromState: true,
      };
    }
    var legacy = PR.fx && PR.fx.lastSelection ? PR.fx.lastSelection : null;
    if (!legacy) return null;
    var key = docKeyOf(fctx);
    if (legacy.docKey && key && legacy.docKey !== key) return null;
    return legacy;
  }

  function buildChatContext(fctx) {
    var doc = fx.doc(fctx);
    var sectionInfo = currentSectionInfo(fctx);
    var selection = activeSelectionFor(fctx);
    var context = {
      projectRoot: fx.projectRoot(fctx),
      relPath: fx.relPath(fctx),
      title: docTitle(doc),
      outline: buildOutline(doc, MAX_OUTLINE),
      sectionPath: sectionInfo.path,
      sectionText: sectionInfo.text,
    };
    if (selection) {
      const block = selection.blockIds?.length && fx.model.iterBlocks(doc).find(({ block }) => block?.id === selection.blockIds[0])?.block;
      context.selection = clampText(selection.text || selection.raw || '', 3000);
      context.selectionMeta = {
        sectionPath: Array.isArray(selection.sectionPath) ? selection.sectionPath : [],
        file: selection.file || block?.file || '',
        line: selection.line || 0,
        blockIds: Array.isArray(selection.blockIds) ? selection.blockIds.slice(0, 8) : [],
      };
    }
    return context;
  }

  function buildHistoryPayload(messages) {
    var done = (messages || []).filter(function (message) {
      return message && !message.streaming && message.content && (message.role === 'user' || message.role === 'assistant');
    });
    return done.slice(-MAX_HISTORY_MESSAGES).map(function (message) {
      return { role: message.role, content: clampText(message.content, MAX_CONTENT_CHARS) };
    });
  }

  /* ================================================================== */
  /* errors                                                              */
  /* ================================================================== */

  function friendlyChatError(error) {
    var message = fx.errorText(error);
    var code = String((error && error.code) || '');
    if (code === 'CHAT_NO_KEY' || /NO_API_KEY|DEEPSEEK_API_KEY|未检测到|未配置.*[Kk]ey/i.test(message)) {
      return PR.tf('fx.chatErrorNoKey');
    }
    if (code.indexOf('CHAT_HTTP') === 0 || /^HTTP\s+\d{3}/i.test(message) || /\b(429|500|502|503|504)\b/.test(message)) {
      return PR.tf('fx.chatErrorHttp', { message: message });
    }
    if (/abort/i.test(message)) return PR.tf('fx.chatStopped');
    if (!message) return PR.tf('fx.chatError', { message: PR.tf('fx.unknown') });
    return PR.tf('fx.chatError', { message: message });
  }

  /* ================================================================== */
  /* streaming request                                                   */
  /* ================================================================== */

  /**
   * POST /paperread/chat and feed NDJSON frames to onFrame.
   * Resolves after the stream ends; rejects on transport/HTTP errors.
   */
  function streamChatRequest(body, onFrame, signal) {
    var headers = { 'content-type': 'application/json' };
    try {
      var token = PR.api && typeof PR.api.token === 'function' ? PR.api.token() : '';
      if (token) headers['x-paperread-token'] = token;
    } catch (error) {
      /* token is optional for same-origin requests */
    }
    return fetch('/paperread/chat', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body),
      signal: signal,
    }).then(function (response) {
      if (!response || !response.ok) {
        var status = response ? response.status : 0;
        return response.text().then(
          function (text) {
            throw Object.assign(new Error('HTTP ' + status + (text ? ' ' + clampText(text, 240) : '')), { code: 'HTTP_' + status });
          },
          function () {
            throw Object.assign(new Error('HTTP ' + status), { code: 'HTTP_' + status });
          },
        );
      }
      var contentType = '';
      try {
        contentType = response.headers && typeof response.headers.get === 'function' ? String(response.headers.get('content-type') || '') : '';
      } catch (error) {
        contentType = '';
      }
      var reader = null;
      try {
        reader = response.body && typeof response.body.getReader === 'function' ? response.body.getReader() : null;
      } catch (error) {
        reader = null;
      }
      var decoder = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;
      function handleLine(line) {
        var text = String(line || '').trim();
        if (!text) return;
        var frame = null;
        try {
          frame = JSON.parse(text);
        } catch (error) {
          return; /* ignore malformed keep-alive lines */
        }
        if (frame && typeof frame === 'object') onFrame(frame);
      }
      function parseWholeText(text) {
        String(text || '')
          .split('\n')
          .forEach(handleLine);
      }
      if (contentType && contentType.indexOf('ndjson') < 0) {
        return response.text().then(function (text) {
          var payload = null;
          try {
            payload = JSON.parse(text);
          } catch (error) {
            payload = null;
          }
          if (payload && payload.ok === false && payload.error) {
            throw Object.assign(new Error(payload.error.message || 'chat failed'), { code: payload.error.code });
          }
          if (payload && typeof payload.content === 'string') onFrame({ type: 'content', text: payload.content });
          if (payload && payload.model) onFrame({ type: 'done', model: payload.model, usage: payload.usage || null });
          else if (!payload) parseWholeText(text);
        });
      }
      if (!reader || !decoder) {
        return response.text().then(parseWholeText);
      }
      var buffer = '';
      function pump() {
        return reader.read().then(function (next) {
          if (!next || next.done) {
            try {
              buffer += decoder.decode();
            } catch (error) {
              /* ignore */
            }
            if (buffer) parseWholeText(buffer);
            return undefined;
          }
          buffer += decoder.decode(next.value, { stream: true });
          var lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (var i = 0; i < lines.length; i++) handleLine(lines[i]);
          return pump();
        });
      }
      return pump();
    });
  }

  /* ================================================================== */
  /* math cache (renderMath RPC)                                         */
  /* ================================================================== */

  function mathKey(tex, display) {
    return (display ? 'd' : 'i') + '|' + String(tex == null ? '' : tex);
  }

  /** Extract math expressions from an assistant answer (code fences excluded). */
  function extractMathExpressions(content) {
    var text = String(content == null ? '' : content).replace(/```[\s\S]*?```/g, ' ');
    var out = [];
    var seen = {};
    function add(tex, display) {
      var value = String(tex || '').trim();
      if (!value) return;
      var key = mathKey(value, display);
      if (seen[key]) return;
      seen[key] = true;
      out.push({ tex: value, display: !!display, key: key });
    }
    var rest = text;
    var displayRe = /\$\$([\s\S]+?)\$\$/g;
    var match;
    while ((match = displayRe.exec(rest)) !== null) add(match[1], true);
    rest = rest.replace(displayRe, ' ');
    var bracketRe = /\\\[([\s\S]+?)\\\]/g;
    while ((match = bracketRe.exec(rest)) !== null) add(match[1], true);
    rest = rest.replace(bracketRe, ' ');
    var parenRe = /\\\(([\s\S]+?)\\\)/g;
    while ((match = parenRe.exec(rest)) !== null) add(match[1], false);
    rest = rest.replace(parenRe, ' ');
    var inlineRe = /\$([^$\n]+?)\$/g;
    while ((match = inlineRe.exec(rest)) !== null) add(match[1], false);
    return out;
  }

  /** Batch-render all not-yet-cached formulas of the given answers. */
  function ensureMathRendered(messages) {
    if (chat.mathPending) return;
    var todo = [];
    (messages || []).forEach(function (message) {
      if (!message || message.role !== 'assistant' || !message.content) return;
      extractMathExpressions(message.content).forEach(function (expression) {
        if (chat.mathCache[expression.key] || chat.mathRequested[expression.key]) return;
        chat.mathRequested[expression.key] = true;
        todo.push(expression);
      });
    });
    if (!todo.length) return;
    var batch = todo.slice(0, MAX_MATH_ITEMS);
    chat.mathPending = true;
    PR.api.call('renderMath', { items: batch.map(function (expression) { return { tex: expression.tex, display: expression.display }; }) }).then(
      function (result) {
        chat.mathPending = false;
        var items = (result && Array.isArray(result.items) && result.items) || [];
        for (var i = 0; i < batch.length; i++) {
          var rendered = items[i] || { html: '', ok: false };
          chat.mathCache[batch[i].key] = { html: rendered.html || '', ok: rendered.ok !== false };
        }
        chat.mathVersion += 1;
        emit();
        if (todo.length > batch.length) ensureMathRendered(messages);
      },
      function () {
        chat.mathPending = false;
        /* leave the fallback rendering; retry on a later answer */
        batch.forEach(function (expression) {
          delete chat.mathRequested[expression.key];
        });
      },
    );
  }

  /* ================================================================== */
  /* send / stop / clear                                                 */
  /* ================================================================== */

  /** Fresh assistant placeholder (timing fields drive the “已处理 N 秒” status line). */
  function createAssistantMessage() {
    var now = Date.now();
    return {
      id: newMessageId(),
      role: 'assistant',
      content: '',
      streaming: true,
      model: chat.model || (chat.config && chat.config.defaultModel) || '',
      at: now,
      startedAt: now,
      endedAt: 0,
      elapsedMs: 0,
    };
  }

  /** Run the streaming request for one assistant placeholder (also used by retry). */
  function startStream(fctx, assistantMessage) {
    var key = docKeyOf(fctx);
    if (key) chat.currentKey = key;
    chat.streaming = true;
    chat.error = '';
    chat.notice = '';
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    chat.abort = controller;
    emit();

    var priorMessages = buildHistoryPayload(
      chat.messages.filter(function (message) {
        return message !== assistantMessage && (assistantMessage.plan || !message.plan);
      }),
    );
    const plan=assistantMessage.plan;
    var body = {
      stream: true,
      messages: plan?priorMessages.slice(-1):priorMessages,
      context: plan?undefined:buildChatContext(fctx),
      writingOutline:plan?{text:plan.text,headings:plan.headings}:undefined,
    };
    if (chat.model) body.model = chat.model;
    const picked = chat.config?.models?.find((model) => model.id === chat.model);
    const effort = modelEffort(fctx, chat.model, picked?.efforts);
    if (effort !== 'auto') body.effort = effort;

    var finished = false;
    function finalize(messagePatch) {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      /* the panel may have been closed / the document switched mid-stream: drop orphan updates */
      if (chat.abort !== controller || chat.messages.indexOf(assistantMessage) < 0) return;
      assistantMessage.streaming = false;
      assistantMessage.endedAt = Date.now();
      assistantMessage.elapsedMs = Math.max(0, assistantMessage.endedAt - (assistantMessage.startedAt || assistantMessage.at || assistantMessage.endedAt));
      chat.streaming = false;
      chat.abort = null;
      if (messagePatch) Object.assign(assistantMessage, messagePatch);
      ensureMathRendered([assistantMessage]);
      emit();
    }

    function finishReply(messagePatch) {
      finalize(assistantMessage.content.trim()
        ? messagePatch
        : { ...messagePatch, error: PR.tf('fx.chatEmptyReply') });
    }

    // Allow the server's 180-second limit to report its own error first.
    const timeout = window.setTimeout(() => {
      finalize({ error: PR.tf('fx.chatResponseTimeout') });
      controller?.abort();
    }, 195_000);
    controller?.signal.addEventListener('abort', () => finalize({ stopped: true }), { once: true });
    streamChatRequest(
      body,
      function (frame) {
        if (finished || !frame || !frame.type) return;
        if (frame.type === 'delta' && frame.text != null) {
          assistantMessage.content += String(frame.text);
          scheduleEmit();
          return;
        }
        if (frame.type === 'content' && frame.text != null) {
          assistantMessage.content = String(frame.text);
          scheduleEmit();
          return;
        }
        if (frame.type === 'done') {
          finishReply({ model: frame.model || assistantMessage.model, usage: frame.usage || null, mathReady: true });
          return;
        }
        if (frame.type === 'error') {
          finalize({ error: String(frame.message || PR.tf('fx.chatAssistantError')) });
          return;
        }
      },
      controller ? controller.signal : undefined,
    ).then(
      function () {
        finishReply({ mathReady: true });
      },
      function (error) {
        finalize({ error: friendlyChatError(error) });
      },
    );
  }

  function sendMessage(fctx, text, plan) {
    var value = String(text == null ? '' : text).trim();
    if (!value || chat.streaming) return;
    var key = docKeyOf(fctx);
    if (!key) {
      chat.error = PR.tf('fx.chatNeedProject');
      emit();
      return;
    }
    ensureConfig(fctx, false);
    chat.messages.push({ id: newMessageId(), role: 'user', content: value, at: Date.now(), plan });
    var assistantMessage = createAssistantMessage();
    assistantMessage.plan=plan;
    chat.messages.push(assistantMessage);
    startStream(fctx, assistantMessage);
  }

  /** Compact retry for the newest failed answer — reuses the existing user bubble. */
  function retryLast(fctx) {
    if (chat.streaming) return;
    var messages = chat.messages;
    var last = messages.length ? messages[messages.length - 1] : null;
    if (!last || last.role !== 'assistant' || !last.error) return;
    messages.pop();
    var assistantMessage = createAssistantMessage();
    assistantMessage.plan=last.plan;
    messages.push(assistantMessage);
    startStream(fctx, assistantMessage);
  }

  /** Abort the in-flight stream without touching messages (used by close/clear/switch). */
  function abortStreaming() {
    var controller = chat.abort;
    chat.abort = null;
    chat.streaming = false;
    if (!controller) return;
    try {
      controller.abort();
    } catch (error) {
      /* ignore */
    }
  }

  function stopStreaming() {
    chat.abort?.abort();
  }

  /** “新对话”: drop the in-memory conversation and its context (panel stays open). */
  function newChat(fctx) {
    chat.outline=null;
    abortStreaming();
    chat.messages = [];
    chat.error = '';
    chat.notice = '';
    clearChatSelection(fctx);
    emit();
  }

  function clearConversation(fctx) {
    newChat(fctx);
  }

  /* ================================================================== */
  /* markdown-lite + math rendering                                      */
  /* ================================================================== */

  /**
   * ROUND3 G: display formulas must be fully visible — no scrollbars. Measure each rendered
   * display formula and shrink its wrapper with CSS zoom when it is wider than the column.
   * Runs after every render with new KaTeX HTML, and on panel resize / UI-font changes.
   */
  function applyDisplayMathZoom(rootEl) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return;
    var wrappers = rootEl.querySelectorAll('.prfx-chat-math-display');
    if (!wrappers.length) return;
    var available = (rootEl.clientWidth || 0) - 4;
    if (!available || available <= 0) return;
    // Batch writes, reads and final writes. Alternating them forces layout
    // once per formula in a long conversation.
    var formulas = [];
    for (var i = 0; i < wrappers.length; i++) {
      var wrapper = wrappers[i];
      if (!wrapper || !wrapper.style) continue;
      /* skip nested display wrappers (only the outer block wrapper gets the zoom) */
      try {
        if (wrapper.parentElement && wrapper.parentElement.classList && wrapper.parentElement.classList.contains('prfx-chat-math-display')) continue;
      } catch (error) {
        /* ignore */
      }
      var formula = null;
      try {
        formula = wrapper.querySelector('.katex-display') || wrapper.firstElementChild;
      } catch (error) {
        formula = null;
      }
      if (!formula) continue;
      wrapper.style.zoom = '';
      formulas.push({wrapper, formula});
    }
    var changes = [];
    for (const {wrapper, formula} of formulas) {
      var width = 0;
      try {
        width = formula.scrollWidth || (formula.getBoundingClientRect && formula.getBoundingClientRect().width) || 0;
      } catch (error) {
        width = 0;
      }
      if (!width) continue;
      if (width > available) {
        /* shrink enough to fit fully (very long formulas become small but never clipped) */
        var zoom = Math.max(0.2, Math.min(1, available / width));
        changes.push({wrapper, zoom: String(Math.round(zoom * 1000) / 1000)});
      }
    }
    for (const change of changes) change.wrapper.style.zoom = change.zoom;
  }

  function mathNode(expression, key, cache) {
    var cached = (cache || chat.mathCache)[expression.key];
    var className = 'prfx-chat-math prfx-chat-math-' + (expression.display ? 'display' : 'inline');
    if (cached && cached.html) {
      return h('span', { key: key, className: className, dangerouslySetInnerHTML: { __html: cached.html } });
    }
    var fallbackClass = 'prfx-chat-math-fallback' + (expression.display ? ' prfx-chat-math-display' : '');
    return h('span', { key: key, className: fallbackClass }, (expression.display ? '$$' : '$') + expression.tex + (expression.display ? '$$' : '$'));
  }

  /** Split one text line into text / emphasis / code / link / math parts. */
  function parseInlineParts(text) {
    var value = String(text == null ? '' : text);
    var parts = [];
    var re = /(\$[^$\n]+?\$)|(\\\([\s\S]+?\\\))|(\*\*[^*]+\*\*)|(`[^`\n]+`)|(\[[^\]]+\]\([^)]+\))|(\*[^*\n]+\*)/g;
    var lastIndex = 0;
    var match;
    while ((match = re.exec(value)) !== null) {
      if (match.index > lastIndex) parts.push({ type: 'text', text: value.slice(lastIndex, match.index) });
      if (match[1]) {
        parts.push({ type: 'math', tex: match[1].slice(1, -1), display: false, key: mathKey(match[1].slice(1, -1), false) });
      } else if (match[2]) {
        var tex = match[2].slice(2, -2);
        parts.push({ type: 'math', tex: tex, display: false, key: mathKey(tex, false) });
      } else if (match[3]) {
        parts.push({ type: 'strong', children: parseInlineParts(match[3].slice(2, -2)) });
      } else if (match[4]) {
        parts.push({ type: 'code', text: match[4].slice(1, -1) });
      } else if (match[5]) {
        var linkMatch = match[5].match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (linkMatch) parts.push({ type: 'link', text: linkMatch[1], href: linkMatch[2] });
      } else if (match[6]) {
        parts.push({ type: 'emphasis', children: parseInlineParts(match[6].slice(1, -1)) });
      }
      lastIndex = re.lastIndex;
    }
    if (lastIndex < value.length) parts.push({ type: 'text', text: value.slice(lastIndex) });
    return parts;
  }

  function renderInlineParts(parts, renderText, cache) {
    return (parts || []).map(function (part, index) {
      if (!part) return null;
      if (part.type === 'text') return renderText ? h(React.Fragment, {key:'t'+index}, renderText(part.text)) : part.text;
      if (part.type === 'math') return mathNode(part, 'im' + index, cache);
      if (part.type === 'strong') return h('strong', { key: 'is' + index }, renderInlineParts(part.children, renderText, cache));
      if (part.type === 'emphasis') return h('em', { key: 'ie' + index }, renderInlineParts(part.children, renderText, cache));
      if (part.type === 'code') return h('code', { key: 'ic' + index }, part.text);
      if (part.type === 'link') {
        return h('a', { key: 'ia' + index, href: /^https?:\/\//i.test(part.href) ? part.href : undefined, target: '_blank', rel: 'noreferrer noopener' }, part.text);
      }
      return null;
    });
  }

  function splitTableRow(line) {
    const row = line.trim().replace(/^\||(?<!\\)\|$/g, '');
    const cells = [];
    const cellText = value => value.trim().replace(/\$[^$]+\$|\\\(.+?\\\)|\\\|/g, part => part === '\\|' ? '|' : part);
    let start = 0;
    for (const part of row.matchAll(/\\\||`[^`]+`|\$[^$]+\$|\\\(.+?\\\)|\|/g)) {
      if (part[0] !== '|') continue;
      cells.push(cellText(row.slice(start, part.index)));
      start = part.index + 1;
    }
    cells.push(cellText(row.slice(start)));
    return cells;
  }

  function tableColumns(heading, separator) {
    if (!separator || !separator.includes('-')) return null;
    const header = splitTableRow(heading);
    const rules = splitTableRow(separator);
    if (header.length !== rules.length || !rules.every(cell => /^:?-{3,}:?$/.test(cell))) return null;
    const align = rules.map(cell => cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : 'left');
    return { header, align };
  }

  function tableAt(lines, index) {
    const first = lines[index].trim();
    if (!first.includes('|')) return null;
    const columns = tableColumns(first, lines[index + 1]);
    if (!columns) {
      if (!first.startsWith('|') || !first.endsWith('|')) return null;
      const [heading, separator, ...body] = first.split(/(?<!\\)\|\s+\|/);
      const compact = tableColumns(heading, separator);
      if (!compact || !body.length) return null;
      const rows = body.map(splitTableRow);
      if (rows.some(cells => cells.length !== compact.header.length)) return null;
      return { type: 'table', ...compact, rows, end: index + 1 };
    }
    const rows = [];
    let end = index + 2;
    while (end < lines.length && lines[end].includes('|')) {
      const cells = splitTableRow(lines[end]);
      if (cells.length !== columns.header.length) break;
      rows.push(cells);
      end += 1;
    }
    return { type: 'table', ...columns, rows, end };
  }

  /** Markdown-lite block parser. */
  function parseAnswerBlocks(content, preserveBreaks) {
    var lines = String(content == null ? '' : content).replace(/\r\n/g, '\n').split('\n');
    var blocks = [];
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      var trimmed = line.trim();
      if (!trimmed) {
        i += 1;
        continue;
      }
      var fence = trimmed.match(/^```([\w-]*)\s*$/);
      if (fence) {
        var lang = fence[1] || '';
        var code = [];
        i += 1;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          code.push(lines[i]);
          i += 1;
        }
        i += 1;
        blocks.push({ type: 'pre', lang: lang, text: code.join('\n') });
        continue;
      }
      if (trimmed.indexOf('$$') === 0) {
        var rest = trimmed.slice(2);
        var closing = rest.indexOf('$$');
        if (closing >= 0) {
          blocks.push({ type: 'math', display: true, tex: rest.slice(0, closing).trim() });
          i += 1;
          continue;
        }
        var buffer = [rest];
        i += 1;
        while (i < lines.length && lines[i].indexOf('$$') < 0) {
          buffer.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          var lastLine = lines[i];
          buffer.push(lastLine.slice(0, lastLine.indexOf('$$')));
          i += 1;
        }
        blocks.push({ type: 'math', display: true, tex: buffer.join('\n').trim() });
        continue;
      }
      var heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        blocks.push({ type: 'heading', level: heading[1].length, parts: parseInlineParts(heading[2]) });
        i += 1;
        continue;
      }
      const table = tableAt(lines, i);
      if (table) {
        blocks.push(table);
        i = table.end;
        continue;
      }
      if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
        blocks.push({ type: 'hr' });
        i += 1;
        continue;
      }
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        var ordered = /^\s*\d+[.)]\s+/.test(line);
        var items = [];
        while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
          var itemMatch = lines[i].match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
          items.push(parseInlineParts(itemMatch ? itemMatch[2] : ''));
          i += 1;
        }
        blocks.push({ type: 'list', ordered: ordered, items: items });
        continue;
      }
      if (trimmed.charAt(0) === '>') {
        var quoteLines = [];
        while (i < lines.length && lines[i].trim().charAt(0) === '>') {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        blocks.push({ type: 'quote', parts: parseInlineParts(quoteLines.join(' ')) });
        continue;
      }
      var paragraph = [trimmed];
      i += 1;
      while (i < lines.length) {
        var next = lines[i];
        var nextTrimmed = next.trim();
        if (!nextTrimmed) break;
        if (
          /^\s*```/.test(next) ||
          /^#{1,4}\s+/.test(nextTrimmed) ||
          /^\s*([-*+]|\d+[.)])\s+/.test(next) ||
          nextTrimmed.charAt(0) === '>' ||
          nextTrimmed.indexOf('$$') === 0 ||
          tableAt(lines, i)
        ) {
          break;
        }
        paragraph.push(nextTrimmed);
        i += 1;
      }
      blocks.push({ type: 'p', parts: parseInlineParts(paragraph.join(preserveBreaks ? '\n' : ' ')) });
    }
    return blocks;
  }

  function renderAnswerBlocks(content, renderText, cache) {
    var blocks = parseAnswerBlocks(content, !!renderText);
    return blocks.map(function (block, index) {
      var key = 'cb' + index;
      if (block.type === 'p') return h('p', { key: key }, renderInlineParts(block.parts, renderText, cache));
      if (block.type === 'heading') {
        var tag = block.level <= 2 ? 'h3' : block.level === 3 ? 'h4' : 'h5';
        return h(tag, { key: key }, renderInlineParts(block.parts, renderText, cache));
      }
      if (block.type === 'list') {
        return h(
          block.ordered ? 'ol' : 'ul',
          { key: key },
          (block.items || []).map(function (parts, itemIndex) {
            return h('li', { key: 'li' + itemIndex }, renderInlineParts(parts, renderText, cache));
          }),
        );
      }
      if (block.type === 'pre') {
        return h('pre', { key: key }, h('code', null, block.text));
      }
      if (block.type === 'table') {
        const cells = (row, tag) => row.map((cell, column) => h(tag, {
          key: column, scope: tag === 'th' ? 'col' : undefined, style: { textAlign: block.align[column] },
        }, renderInlineParts(parseInlineParts(cell), renderText, cache)));
        return h('div', { key, className: 'prfx-chat-table-scroll' }, h('table', { className: 'prfx-chat-table' },
          h('thead', null, h('tr', null, cells(block.header, 'th'))),
          h('tbody', null, block.rows.map((row, rowIndex) => h('tr', { key: rowIndex }, cells(row, 'td')))),
        ));
      }
      if (block.type === 'math') {
        /* single display wrapper so the auto-zoom measures exactly one element */
        return mathNode({ tex: block.tex, display: true, key: mathKey(block.tex, true) }, 'dm' + index, cache);
      }
      if (block.type === 'quote') {
        return h('blockquote', { key: key }, renderInlineParts(block.parts, renderText, cache));
      }
      return h('hr', { key: key });
    });
  }

  const answerElements = new WeakMap();
  function renderMessageAnswer(message) {
    const cached = answerElements.get(message);
    if (cached && cached.content === message.content && cached.mathVersion === chat.mathVersion) return cached.nodes;
    const nodes = renderAnswerBlocks(message.content);
    answerElements.set(message, { content: message.content, mathVersion: chat.mathVersion, nodes });
    return nodes;
  }

  /* ================================================================== */
  /* UI components                                                       */
  /* ================================================================== */

  function ChatToggleButton(props) {
    var fctx = props.fctx;
    fx.useSignal('chat-ui');
    var prefs = fx.usePrefs(fctx);
    var open = !!prefs.chatOpen && !fx.state(fctx).pdfPreviewOpen && !fx.state(fctx).rightFolded;
    return h(PR.IconButton, {
      size: 'sm',
      icon: 'panelRight',
      active: open,
      'aria-expanded': open,
      'aria-controls': open ? 'pr-chat-panel' : undefined,
      className: 'pr-tour-chat-target',
      title: open ? PR.tf('fx.chatClose') : PR.tf('fx.chatOpen'),
      hintDetail: PR.tf(open ? 'fx.chatCloseHint' : 'fx.chatOpenHint'),
      onClick: function () {
        if (open) closeChat(fctx);
        else {
          openChat(fctx);
          var key = docKeyOf(fctx);
          if (key) chat.currentKey = key;
          emit();
        }
      },
    });
  }

  /** “DeepSeek V4 Pro”-style label from a model id when the host supplies only ids. */
  function modelDisplayName(id) {
    var text = String(id || '');
    if (!text) return PR.tf('fx.chatModel');
    if (/^deepseek-flash$/i.test(text)) return 'DeepSeek V4 Flash';
    return text
      .replace(/^(claude-[a-z]+-\d+)-(\d+)(?=-|$)/i, '$1.$2')
      .split('-')
      .filter(Boolean)
      .map(function (part) {
        if (/^deepseek$/i.test(part)) return 'DeepSeek';
        if (/^gpt$/i.test(part)) return 'GPT';
        if (/^v\d+$/i.test(part)) return part.toUpperCase();
        return part.charAt(0).toUpperCase() + part.slice(1);
      })
      .join(' ')
      .replace(/^GPT (?=\d)/, 'GPT-');
  }

  /** “今天 HH:MM” time-divider label (local clock). */
  function clockLabel(timestamp) {
    try {
      var date = new Date(timestamp || Date.now());
      var hh = String(date.getHours());
      var mm = String(date.getMinutes());
      if (hh.length < 2) hh = '0' + hh;
      if (mm.length < 2) mm = '0' + mm;
      return PR.tf('fx.chatTodayAt', { time: hh + ':' + mm });
    } catch (error) {
      return PR.tf('fx.chatTodayAt', { time: '' });
    }
  }

  function useWritingChat(fctx, active, pick, annotationIds) {
    const root = fx.projectRoot(fctx);
    const identity=JSON.stringify([active,root,fx.relPath(fctx),annotationIds,pick]);
    const evidence = PR.useTermChoice('writing',identity);
    const expressions = PR.useExpressions(identity);
    const [history, setHistory] = React.useState(null);
    const [pending, setPending] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const [notice, setNotice] = React.useState('');
    const scope = React.useRef(null);
    const request = React.useRef(null);
    const latest = React.useRef(null);
    React.useEffect(() => {
      if (!active || !root) return;
      const current = { root };
      scope.current = current;
      setHistory(null); setPending(null); setBusy(false); setError(''); setNotice('');
      latest.current = null;
      PR.api.call('writingHistory', { projectRoot: root }).then((data) => {
        if (scope.current !== current) return;
        setHistory(data);
        ensureMathRendered(data.messages);
      }).catch((failure) => { if (scope.current === current) setError(fx.errorText(failure)); });
      return () => {
        scope.current = null;
        request.current?.abort();
        request.current = null;
      };
    }, [root, active]);

    async function run(prompt, id = newMessageId()) {
      const current = scope.current;
      if (!history || busy || request.current || !current || current.root !== root) return false;
      const controller = new AbortController();
      request.current = controller;
      latest.current = { prompt, id };
      const user = { id, role: 'user', content: prompt, at: Date.now() };
      const startedAt = performance.now();
      const activity = { lastFrameAt: null };
      setPending({ user, startedAt, phaseStartedAt: startedAt, phase: 'connecting', activity });
      setError(''); setNotice('');
      let arrived = false;
      try {
        const once=expressions.refs;
        expressions.clear();
        await streamChatRequest({ mode: 'writing', projectRoot: root, termChoice: evidence.choice, expressionRefs: once, relPath: fx.relPath(fctx),
          sessionId: history.sessionId, turnId: id, prompt, annotationIds, writingLocale: PR.lang,
          writingStyleProfile: fx.prefs(fctx).autonomousWriting?.styleProfile,
          context: buildChatContext(fctx), ...pick }, (frame) => {
          if (scope.current !== current) return;
          const frameAt = performance.now();
          activity.lastFrameAt = frameAt;
          if (frame.type === 'writingSaved') setHistory((value) => ({
            ...value, sessionId: frame.sessionId,
            messages: value.messages.some(({ id }) => id === user.id) ? value.messages : [...value.messages, user],
          }));
          if (frame.type === 'writingProgress') setPending((previous) => previous && ({
            ...previous, progress: frame.step, phase: frame.phase,
            noteCount: frame.noteCount || previous.noteCount, phaseStartedAt: frameAt,
          }));
          if (frame.type === 'writingResult') {
            arrived = true;
            evidence.clear();
            setHistory(frame);
            ensureMathRendered(frame.messages);
            const currentContext = PR.getFctx();
            if (fx.projectRoot(currentContext) === root && fx.relPath(currentContext) === fx.relPath(fctx)) {
              void fx.act(currentContext, 'refreshAnnotations');
            }
          }
          if (frame.type === 'error') throw Object.assign(new Error(frame.message), { code: frame.code });
        }, controller.signal);
        if (!arrived) throw new Error(PR.tf('fx.writingInterrupted'));
      } catch (failure) {
        if (scope.current !== current) return false;
        setBusy(true);
        setPending(null);
        if (controller.signal.aborted) setNotice(PR.tf('fx.chatStopped'));
        else setError(friendlyChatError(failure));
        const saved = await PR.api.call('writingHistory', { projectRoot: root }, { timeout: 6000 }).catch(() => null);
        if (saved && scope.current === current) setHistory(saved);
      } finally {
        if (request.current === controller) request.current = null;
        if (scope.current === current) {
          setPending(null);
          setBusy(false);
        }
      }
      return arrived;
    }

    async function change(sessionId) {
      const current = scope.current;
      if (!current || pending || busy) return;
      setBusy(true); setError(''); setNotice('');
      try {
        const data = await PR.api.call('writingSession', { projectRoot: root, sessionId });
        if (scope.current !== current) return;
        evidence.clear();expressions.clear();
        setHistory(data);
        ensureMathRendered(data.messages);
        latest.current = null;
      } catch (failure) {
        if (scope.current === current) setError(fx.errorText(failure));
      } finally {
        if (scope.current === current) setBusy(false);
      }
    }

    const messages = history?.messages || [];
    const visible = pending && !messages.some(({ id }) => id === pending.user.id) ? [...messages, pending.user] : messages;
    return { history, evidence, expressions, error, notice, pending, busy, messages: visible, run,
      stop: () => request.current?.abort(),
      retry: latest.current && error ? () => run(latest.current.prompt, latest.current.id) : null,
      select: change,
    };
  }

  const writingPhases = {
    connecting: 'fx.writingConnecting',
    reading: 'fx.writingReading',
    style: 'fx.auto.style',
    context: 'fx.writingReadingContext',
    generating: 'fx.writingGenerating',
    receiving: 'fx.writingReceiving',
    format: 'fx.writingCheckingFormat',
    preparing: 'fx.writingPreparing',
  };

  function WritingProgress({ pending }) {
    const [now, setNow] = React.useState(() => performance.now());
    React.useEffect(() => {
      const tick = () => setNow(performance.now());
      tick();
      const timer = window.setInterval(tick, 1000);
      return () => window.clearInterval(timer);
    }, [pending.startedAt]);

    const seconds = Math.max(0, Math.floor((now - pending.startedAt) / 1000));
    const time = [Math.floor(seconds / 60), seconds % 60].map((value) => String(value).padStart(2, '0')).join(':');
    const phaseSeconds = (now - pending.phaseStartedAt) / 1000;
    const silence = (now - (pending.activity.lastFrameAt ?? pending.startedAt)) / 1000;
    let detail = '';
    if (seconds >= 25 && silence >= 18) detail = PR.tf('fx.writingConnectionQuiet');
    else if (phaseSeconds >= 50) detail = PR.tf('fx.writingLongWait');
    else if (phaseSeconds >= 25) detail = PR.tf(
      pending.phase === 'generating' || pending.phase === 'format' ? 'fx.writingModelWaiting' : 'fx.writingRequestActive');
    else if (pending.noteCount) detail = PR.tf('fx.writingWorkingCount', { n: pending.noteCount });

    return h('div', { className: 'pr-chat-writing-progress', 'data-phase': pending.phase },
      h('span', { className: 'pr-spin', 'aria-hidden': true }),
      h('div', { className: 'pr-chat-writing-progress-copy', role: 'status' },
        h('div', { className: 'pr-chat-writing-progress-phase' }, PR.tf(writingPhases[pending.phase] || 'fx.writingReading')),
        detail ? h('div', { className: 'pr-chat-writing-progress-detail' }, detail) : null,
      ),
      h('span', { className: 'pr-chat-writing-timer', role: 'timer' }, PR.tf('fx.writingElapsed', { time })),
    );
  }

  function ChatProgress({ startedAt, responding }) {
    const [now, setNow] = React.useState(Date.now);
    React.useEffect(() => {
      const tick = () => setNow(Date.now());
      const timer = window.setInterval(tick, 1000);
      document.addEventListener('visibilitychange', tick);
      return () => {
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', tick);
      };
    }, []);
    const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
    const label = responding ? 'fx.chatResponding' : seconds >= 25 ? 'fx.chatStillWaiting' : 'fx.chatWaiting';
    return h('div', { className: 'prfx-chat-status prfx-chat-status-live' },
      h('span', { className: 'pr-spin', 'aria-hidden': true }),
      h('span', { className: 'prfx-chat-status-text', role: 'status' }, PR.tf(label)),
      h('span', { className: 'prfx-chat-timer', role: 'timer' }, PR.tf('fx.chatElapsed', { n: seconds })),
    );
  }

  function WritingHistoryButton({ history, disabled, onSelect }) {
    const [open, setOpen] = React.useState(false);
    const area = React.useRef(null);
    const trigger = React.useRef(null);
    const list = React.useRef(null);
    React.useEffect(() => {
      if (!open) return;
      (list.current?.querySelector('[aria-current="true"]') || list.current?.querySelector('button'))?.focus();
      function outside(event) {
        if (!area.current?.contains(event.target)) setOpen(false);
      }
      function escape(event) {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }
      document.addEventListener('pointerdown', outside);
      document.addEventListener('keydown', escape);
      return () => {
        document.removeEventListener('pointerdown', outside);
        document.removeEventListener('keydown', escape);
      };
    }, [open]);
    const label = PR.tf('fx.writingHistory');
    const sessions = history?.sessions || [];
    return h('div', { className: 'pr-chat-history', ref: area },
      h('button', { ref: trigger, type: 'button', className: 'prfx-chat-iconbtn pr-chat-history-toggle',
        'aria-label': label, 'data-pr-hint': label, 'aria-expanded': open, 'aria-controls': open ? 'pr-chat-history-list' : undefined,
        disabled, onClick: () => setOpen(!open) }, h(PR.Icon, { name: 'clock', size: 17 })),
      open ? h('div', { id: 'pr-chat-history-list', ref: list, className: 'pr-chat-history-list', role: 'group', 'aria-label': label },
        h('div', { className: 'pr-chat-history-heading' }, label),
        sessions.length ? sessions.map(({ id, title }) => {
          const selected = id === history.sessionId;
          return h('button', { key: id, type: 'button', className: 'pr-chat-history-item',
            'aria-current': selected, onClick: () => {
              setOpen(false);
              trigger.current?.focus();
              if (!selected) onSelect(id);
            } }, h('span', null, title), selected ? h(PR.Icon, { name: 'check', size: 15 }) : null);
        }) : h('p', { className: 'pr-chat-history-empty' }, PR.tf('fx.writingHistoryEmpty')),
      ) : null,
    );
  }

  function LegacyWritingProposal({ proposal }) {
    if (proposal.status === 'applied') return h('div', { className: 'pr-chat-writing-applied', 'data-pr-hint': proposal.backup },
      h(PR.Icon, { name: 'check', size: 15 }), PR.tf('fx.writingApplied'));
    const files = new Set(proposal.edits.map(({ file }) => file));
    return h('details', { className: 'pr-chat-writing-proposal' },
      h('summary', null, PR.tf('fx.writingLegacy', { files: files.size, changes: proposal.edits.length })),
      proposal.edits.map(({ file, before, after }, index) => h('div', { className: 'pr-chat-writing-edit', key: file + index },
        h('code', null, file), h('pre', { className: 'pr-chat-writing-before', 'aria-label': PR.tf('fx.writingBefore') }, before),
        h('pre', { className: 'pr-chat-writing-after', 'aria-label': PR.tf('fx.writingAfter') }, after || PR.tf('fx.writingRemoved')),
      )),
      h('p', null, PR.tf('fx.writingLegacyNote')),
    );
  }

  function WritingReviewResult({ review, fctx }) {
    const sameDocument = fx.relPath(fctx) === review.relPath;
    const current = sameDocument ? fx.annotationsOf(fctx) : [];
    return h('section', { className: 'pr-chat-writing-review' },
      h('div', { className: 'pr-chat-writing-review-title' }, h(PR.Icon, { name: 'check', size: 15 }),
        PR.tf('fx.writingSubmitted', { n: review.submitted.length })),
      review.submitted.map(({ id, file, line }) => {
        const annotation = current.find((entry) => entry.id === id);
        return h('div', { className: 'pr-chat-writing-review-row', key: id },
          h('span', null, file + (line ? ' · ' + PR.tf('fx.writingAtLine', { n: line }) : '')),
          annotation?.status === 'replied' ? h(PR.Button, { variant: 'ghost', size: 'sm', icon: 'arrowRight',
            onClick: () => PR.annotations.jumpToReview(fctx, id) }, PR.tf('fx.writingGoReview')) :
            annotation?.status === 'applied' ? h('span', { className: 'pr-chat-writing-applied' }, PR.tf('fx.aiStatusApplied')) : null,
        );
      }),
      review.skipped.map(({ id, file, reason }) => h('div', { className: 'pr-chat-writing-review-skip', key: id }, file + ' · ' + reason)),
      review.remaining ? h('div', { className: 'pr-chat-writing-review-skip' }, PR.tf('fx.writingRemaining', { n: review.remaining })) : null,
    );
  }

  let autonomousDocument = '';

  function ChatPanel(props) {
    var fctx = props.fctx;
    fx.useSignal('chat-ui');
    fx.useSignal('selection-context');
    fx.useSignal('annotations');
    var prefs = fx.usePrefs(fctx); /* subscribes to preference changes (chatOpen / uiFontSize) */
    var inputPair = React.useState('');
    var input = inputPair[0];
    var setInput = inputPair[1];
    var menuPair = React.useState(false);
    var modelMenuOpen = menuPair[0];
    var setModelMenuOpen = menuPair[1];
    var msgsRef = React.useRef(null);
    var textareaRef = React.useRef(null);
    var modelMenuRef = React.useRef(null);
    const modelListRef = React.useRef(null);
    const effortListRef = React.useRef(null);
    const effortTriggerRef = React.useRef(null);
    const modelButtonRef = React.useRef(null);
    var zoomRafRef = React.useRef(0);
    var atBottomRef = React.useRef(true);
    const lastUserRef = React.useRef('');
    var ctxRef = fx.useLatest(fctx);
    var docKey = docKeyOf(fctx);
    var doc = fx.doc(fctx);
    var config = chat.config;
    var selection = activeSelectionFor(fctx);
    var models = modelOptions(fctx);
    const showAutonomous = prefs.previewMode === true && !fx.state(fctx).project?.demo;
    const [mode, setMode] = React.useState(() => showAutonomous && autonomousDocument === docKey ? 'autonomous' : 'chat');
    const attachment=chat.outline?.projectRoot===fx.projectRoot(fctx)?chat.outline:null;
    React.useEffect(()=>{
      if(!attachment)return;
      setMode('chat');
      const timer=setTimeout(()=>textareaRef.current?.focus(),80);
      return ()=>clearTimeout(timer);
    },[attachment?.projectRoot]);
    const isAutonomous = showAutonomous && mode === 'autonomous';
    const modes = showAutonomous ? ['chat', 'writing', 'autonomous'] : ['chat', 'writing'];
    const [pickedModel, setPickedModel] = React.useState('');
    const [pickerAnchor, setPickerAnchor] = React.useState(null);
    const canFloatPicker = typeof window !== 'undefined' && typeof window.HTMLElement?.prototype.showPopover === 'function';
    const currentModel = chat.model || models[0]?.value || '';
    const currentOption = models.find((option) => option.value === currentModel);
    const currentEffort = modelEffort(fctx, currentModel, currentOption?.efforts);
    const isWriting = mode === 'writing';
    const demo = fx.state(fctx).project?.demo;
    const practice = Boolean(demo);
    const notes = isWriting ? fx.annotationsOf(fctx).filter((entry) => entry.status === 'open' && entry.anchorState !== 'unresolved' &&
      (entry.note?.trim() || entry.suggestion?.trim()) && (!practice || entry.id === demo.writingId)) : [];
    const writing = useWritingChat(fctx, isWriting && prefs.chatOpen, { model: currentModel, effort: currentEffort }, notes.map(({ id }) => id));
    const messages = isWriting ? writing.messages : chat.messages;
    const practiceStage = !isWriting ? 'select' : !writing.history || writing.pending ? 'loading' :
      fx.annotationsOf(fctx).some((entry) => entry.id === demo?.writingId && entry.status === 'replied') ? 'preview' : 'request';

    React.useEffect(() => {
      if (!showAutonomous || autonomousDocument !== docKey) {
        setMode((value) => value === 'autonomous' ? 'chat' : value);
      }
    }, [showAutonomous, docKey]);

    React.useEffect(() => {
      if (practice) fx.emit('tour-writing-ui', practiceStage);
    }, [practice, practiceStage]);

    React.useLayoutEffect(() => {
      if (!modelMenuOpen || !canFloatPicker) return;
      const composer = modelButtonRef.current?.closest('.prfx-chat-inputwrap');
      const menu = modelMenuRef.current;
      if (!composer || !menu) return;
      if (!menu.matches(':popover-open')) menu.showPopover();
      const measure = () => {
        const rect = composer.getBoundingClientRect();
        const screenWidth = window.innerWidth;
        const margin = 12;
        const width = Math.min(screenWidth - 2 * margin, Math.max(216, Math.min(rect.width - 24, 294)));
        const extra = 184; // 176px effort pane and an 8px gap
        const side = screenWidth >= width + extra + 2 * margin ? 'right' : 'stack';
        const end = screenWidth - width - margin - (side === 'right' ? extra : 0);
        const left = Math.max(margin, Math.min(rect.left, end));
        setPickerAnchor({ left, width, side, bottom: Math.max(8, window.innerHeight - rect.top + 9), height: Math.max(96, Math.min(400, rect.top - 22)) });
      };
      measure();
      const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
      observer?.observe(composer);
      window.addEventListener('resize', measure);
      return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
    }, [modelMenuOpen, canFloatPicker]);

    /* load chatConfig when the panel is first shown */
    React.useEffect(
      function () {
        ensureConfig(ctxRef.current, false);
        return undefined;
      },
      [],
    );

    /* ROUND3 G: switching documents clears the in-memory conversation (nothing is persisted). */
    React.useEffect(
      function () {
        if (!docKey) {
          chat.currentKey = '';
          if (chat.messages.length) {
            abortStreaming();
            chat.messages = [];
            emit();
          }
          return;
        }
        if (chat.currentKey !== docKey) {
          chat.outline=null;
          var hadConversation = chat.messages.length > 0;
          abortStreaming();
          chat.messages = [];
          chat.error = '';
          chat.notice = hadConversation ? PR.tf('fx.chatClearedOnSwitch') : '';
          chat.currentKey = docKey;
          if (PR.fx && typeof PR.fx.clearLastSelection === 'function') PR.fx.clearLastSelection();
          setInput('');
          setModelMenuOpen(false);
          emit();
        }
        ensureMathRendered(chat.messages);
      },
      [docKey],
    );

    /* A new user turn returns to the bottom. During the reply only follow if still nearby. */
    var last = messages.length ? messages[messages.length - 1] : null;
    const lastUserId = messages.findLast(message => message.role === 'user')?.id;
    var signature =
      messages.length + ':' + (last?.id || '') + ':' + (last ? (last.content || '').length : 0) + ':' + (last && last.streaming ? '1' : '0') + ':' +
      chat.mathVersion + ':' + mode + ':' + (writing.history?.sessionId || '') + ':' +
      (writing.pending?.phase || '') + ':' + (writing.pending?.progress ?? '');
    React.useLayoutEffect(
      function () {
        if (lastUserId && lastUserId !== lastUserRef.current) atBottomRef.current = true;
        lastUserRef.current = lastUserId;
        var el = msgsRef.current;
        if (el && atBottomRef.current) el.scrollTop = el.scrollHeight;
      },
      [signature, lastUserId],
    );

    /* auto-grow the composer textarea (56–160px) */
    React.useEffect(
      function () {
        var el = textareaRef.current;
        if (!el) return;
        try {
          el.style.height = 'auto';
          var next = Math.max(56, Math.min(160, el.scrollHeight));
          el.style.height = next + 'px';
        } catch (error) {
          /* ignore measurement errors */
        }
      },
      [input],
    );

    /* close the model dropdown on outside click / Escape */
    React.useEffect(
      function () {
        if (!modelMenuOpen) return undefined;
        const list = pickedModel ? effortListRef.current : modelListRef.current;
        const trigger = !pickedModel && effortTriggerRef.current;
        const selected = trigger || list?.querySelector('[aria-checked="true"]') || list?.querySelector('button');
        selected?.focus({ preventScroll: true });
        function reveal(option, owner) {
          if (!option || !owner.clientHeight || owner.scrollHeight <= owner.clientHeight) return;
          const within = option.getBoundingClientRect();
          const viewport = owner.getBoundingClientRect();
          if (within.bottom > viewport.bottom) owner.scrollTop += within.bottom - viewport.bottom + 6;
          if (within.top < viewport.top) owner.scrollTop -= viewport.top - within.top + 6;
        }
        reveal(selected, list);
        if (pickedModel) reveal(modelListRef.current?.querySelector('[data-preview="true"]'), modelListRef.current);
        function onMouseDown(event) {
          var menu = modelMenuRef.current;
          if (event?.target && (menu?.contains(event.target) || modelButtonRef.current?.contains(event.target))) return;
          setModelMenuOpen(false);
        }
        function onKeyDown(event) {
          if (event && event.key === 'Escape') {
            event.preventDefault();
            if (pickedModel) { setPickedModel(''); return; }
            setModelMenuOpen(false);
            modelButtonRef.current?.focus();
          }
        }
        document.addEventListener('mousedown', onMouseDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        return function () {
          document.removeEventListener('mousedown', onMouseDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
        };
      },
      [modelMenuOpen, pickedModel, !!pickerAnchor],
    );

    /* ROUND3 G: display formulas must fit the column without scrollbars — measure and zoom. */
    React.useEffect(
      function () {
        var el = msgsRef.current;
        if (!el) return undefined;
        const layout = el.closest('.pr-main');
        var schedule = function () {
          if (zoomRafRef.current || layout?.dataset.sizing) return;
          if (typeof requestAnimationFrame === 'function') {
            zoomRafRef.current = requestAnimationFrame(function () {
              zoomRafRef.current = 0;
              applyDisplayMathZoom(msgsRef.current);
            });
          } else {
            zoomRafRef.current = window.setTimeout(function () {
              zoomRafRef.current = 0;
              applyDisplayMathZoom(msgsRef.current);
            }, 60);
          }
        };
        schedule();
        layout?.addEventListener('pr-panels-resized', schedule);
        window.addEventListener('resize', schedule);
        var observer = null;
        try {
          if (typeof ResizeObserver === 'function') {
            observer = new ResizeObserver(schedule);
            observer.observe(el);
          }
        } catch (error) {
          observer = null;
        }
        return function () {
          layout?.removeEventListener('pr-panels-resized', schedule);
          window.removeEventListener('resize', schedule);
          if (observer) observer.disconnect();
          if (zoomRafRef.current) {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(zoomRafRef.current);
            else window.clearTimeout(zoomRafRef.current);
            zoomRafRef.current = 0;
          }
        };
      },
      [signature, prefs.uiFontSize],
    );

    var focusComposer = function () {
      window.setTimeout(function () {
        if (textareaRef.current && typeof textareaRef.current.focus === 'function') textareaRef.current.focus();
      }, 0);
    };

    var useSuggestion = function (text) {
      setInput(text);
      focusComposer();
    };

    var send = function () {
      var value = input;
      if (!canSend) return;
      setInput('');
      if (isWriting) void writing.run(value.trim());
      else {chat.outline=null;sendMessage(ctxRef.current || fctx,value,attachment);}
    };

    var onInputKeyDown = function (event) {
      if (!event) return;
      if (event.key !== 'Enter') return;
      if (event.shiftKey) return;
      if (event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      send();
    };

    var onMessagesScroll = function (event) {
      var el = event && event.target;
      if (!el) return;
      var distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      atBottomRef.current = distance < 70;
    };

    var removeSelection = function () {
      clearChatSelection(ctxRef.current || fctx);
      emit();
    };

    var onNewChat = function () {
      setInput('');
      setModelMenuOpen(false);
      if (isWriting) void writing.select('');
      else newChat(ctxRef.current || fctx);
    };

    function confirmModel(modelId, level) {
      const ctx = ctxRef.current || fctx;
      if (level) fx.setPref(ctx, 'chatEffort', { ...fx.prefs(ctx).chatEffort, [modelId]: level });
      setModelMenuOpen(false);
      setPickedModel('');
      selectModel(ctx, modelId);
      modelButtonRef.current?.focus();
    }

    const streaming = isWriting ? Boolean(writing.pending) : chat.streaming;
    const stop = isWriting ? writing.stop : stopStreaming;
    var canSend = !!(doc||attachment) && !streaming && (isWriting ? writing.history && !writing.busy && notes.length : !practice) && !!String(input || '').trim();
    var keyMissing = config && config.hasApiKey === false;
    const groups = orderedModelGroups(models, currentModel);
    const candidate = models.find((option) => option.value === pickedModel);
    const workingMode = isAutonomous ? 'autonomous' : isWriting ? 'writing' : 'chat';

    /* ----- header: title + 新对话 + 关闭 (sticky 44px) ----- */
    var head = h(
      'div',
      { className: 'prfx-chat-head' },
      h('div', { className: 'pr-chat-modes', 'data-mode': workingMode, 'data-preview': showAutonomous, role: 'group', 'aria-label': PR.tf('fx.chatMode') },
        h('span', { className: 'pr-chat-mode-thumb', 'aria-hidden': true }),
        modes.map((value) => {
          const label=PR.tf(value === 'autonomous' ? 'fx.auto.title' : 'fx.chatMode.' + value);
          return h('button', { key: value, type: 'button', 'aria-label':label, 'data-pr-hint':label, 'aria-pressed': workingMode === value,
          'data-chat-mode': value, disabled: streaming || writing.busy, onClick: () => {
            if (mode === value) return;
            autonomousDocument = value === 'autonomous' ? docKey : '';
            chat.outline=null;setMode(value); setInput(''); setModelMenuOpen(false);
          } }, h(PR.Icon, { name: value === 'autonomous' ? 'flask' : value === 'writing' ? 'manuscript' : 'message', size: 15 }),
          h('span',{className:'pr-mode-full'},label),
          h('span',{className:'pr-mode-short'},value==='autonomous'?(PR.lang==='en'?'Auto':'审改'):value==='writing'?(PR.lang==='en'?'Write':'写作'):(PR.lang==='en'?'Ask':'问答')));
        }),
      ),
      h(
        'div',
        { className: 'prfx-chat-head-actions' },
        !isAutonomous ? h(
          'button',
          {
            type: 'button',
            className: 'prfx-chat-iconbtn',
            'data-pr-hint': PR.tf('fx.chatNew'),
            'aria-label': PR.tf('fx.chatNew'),
            disabled: streaming || writing.busy,
            onClick: onNewChat,
          },
          fx.ui.icon('plus', '+'),
        ) : null,
        isWriting ? h(WritingHistoryButton, { key: docKey, history: writing.history,
          disabled: streaming || writing.busy, onSelect: (id) => { setInput(''); void writing.select(id); } }) : null,
        h(
          'button',
          {
            type: 'button',
            className: 'prfx-chat-iconbtn',
            'data-pr-hint': PR.tf('fx.chatClose'),
            'aria-label': PR.tf('fx.chatClose'),
            onClick: function () {
              closeChat(ctxRef.current || fctx);
            },
          },
          fx.ui.icon('close', '×'),
        ),
      ),
    );

    /* ----- empty state: compact centered glyph + title + subtitle + suggestion pills ----- */
    const planSuggestions=PR.lang==='en'?['Organize sections','Refine the argument','Update progress and next steps']:['梳理章节结构','补全论证思路','更新写作进度和下一步'];
    var emptyNode = !messages.length
      ? h(
          'div',
          { className: 'prfx-chat-empty' },
          h('div', { className: 'prfx-chat-empty-glyph' }, isWriting ? h(PR.Icon, { name: 'manuscript', size: 35 }) : h(PR.ChatBrand, { provider: currentOption?.provider })),
          h('div', { className: 'prfx-chat-empty-title' }, attachment?(PR.lang==='en'?'Plan your paper':'整理写作大纲'):PR.tf(isWriting ? (practice ? 'fx.writingPracticeTitle' : 'fx.writingTitle') : 'fx.chatTitle'),
            h(PR.GuideLink,{to:attachment?'outline.ai':isWriting?'writing.prepare':'models.ask'})),
          h('div', { className: 'prfx-chat-empty-sub' }, attachment?(PR.lang==='en'?'Describe your goal. Review the draft on the left before saving.':'告诉我你的研究目标或修改思路。新大纲可以在左栏预览，采纳后才会保存。'):PR.tf(isWriting ? (practice ? 'fx.writingPracticeIntro' : 'fx.writingIntro') : 'fx.chatEmptySubtitle')),
          h(
            'div',
            { className: 'prfx-chat-suggestions' },
            (isWriting ? [] : ['fx.chatSuggestion1', 'fx.chatSuggestion2', 'fx.chatSuggestion3']).map(function (key, index) {
              const text = attachment?planSuggestions[index]:PR.tf(key);
              return h(
                'button',
                {
                  key: 'suggestion-' + index,
                  type: 'button',
                  className: 'prfx-chat-suggestion',
                  onClick: function () {
                    useSuggestion(text);
                  },
                },
                text,
              );
            }),
          ),
          !isWriting ? h('div', { className: 'prfx-chat-memory' }, PR.tf('fx.chatNoPersist')) : null,
        )
      : null;

    /* ----- message list: bubbled user turns, article-style assistant turns ----- */
    var messageNodes = [];
    messages.forEach(function (message, index) {
      if (message.role === 'user') {
        var previous = index > 0 ? messages[index - 1] : null;
        var gap = message.at && previous && previous.at ? message.at - previous.at : Infinity;
        if (!previous || !isFinite(gap) || gap > 5 * 60 * 1000) {
          messageNodes.push(h('div', { key: 'time-' + (message.id || index), className: 'prfx-chat-timediv' }, clockLabel(message.at)));
        }
        messageNodes.push(
          h(
            'div',
            { key: message.id || 'user-' + index, className: 'prfx-chat-msg prfx-chat-msg-user' },
            h('div', { className: 'prfx-chat-bubble' }, message.content),
          ),
        );
        return;
      }
      var status = null;
      if (message.streaming) {
        status = h(ChatProgress, { startedAt: message.startedAt, responding: !!message.content });
      } else if (message.error) {
        status = h(
          'div',
          { className: 'prfx-chat-status prfx-chat-status-error' },
          h('span', { className: 'prfx-chat-status-text' }, message.error),
          index === messages.length - 1
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'prfx-chat-retrybtn',
                  onClick: function () {
                    atBottomRef.current = true;
                    retryLast(ctxRef.current || fctx);
                  },
                },
                PR.tf('fx.chatRetry'),
              )
            : null,
        );
      } else if (message.stopped) {
        status = h('div', { className: 'prfx-chat-status' }, PR.tf('fx.chatStopped'));
      } else if (message.elapsedMs) {
        var seconds = Math.max(1, Math.round((message.elapsedMs || 0) / 1000));
        status = h('div', { className: 'prfx-chat-status' }, PR.tf('fx.chatProcessed', { n: seconds }));
      }
      var content = !message.content ? null : message.streaming
        ? h('span', { className: 'prfx-chat-streamtext' }, message.content)
        : h('div', { className: 'prfx-chat-md' }, renderMessageAnswer(message));
      messageNodes.push(h('div', { key: message.id || 'assistant-' + index, className: 'prfx-chat-msg prfx-chat-msg-assistant' },
        h('div', { className: 'prfx-chat-author' },
          isWriting && practice ? h(PR.Icon, { name: 'manuscript', size: 15 }) : h(PR.ChatBrand, { provider: modelProvider(message.model || currentModel) }),
          isWriting && practice ? PR.tf('fx.writingPracticeResponse') : message.model ? modelDisplayName(message.model) : (currentOption?.label || PR.tf('fx.chatTitle')),
        ),
        content, status,
        message.plan && !message.streaming && !message.stopped && !message.error && message.content &&
          h(PR.Button,{size:'sm',onClick:()=>fx.emit('outline-proposal',{...message.plan,content:message.content})},
            PR.lang==='en'?'Preview in outline':'在左栏预览大纲'),
        isWriting && message.expressionSources?.length ? h(PR.ExpressionSources,{rows:message.expressionSources}) : null,
        isWriting && message.termReport ? h(PR.UsageReport, {root: fx.projectRoot(fctx), report: message.termReport}) : null,
        isWriting && message.review ? h(WritingReviewResult, { review: message.review, fctx }) : null,
        isWriting && message.proposal ? h(LegacyWritingProposal, { proposal: message.proposal }) : null,
      ));
    });

    var scrollNode = h(
      'div',
      { className: 'prfx-chat-scroll', ref: msgsRef, onScroll: onMessagesScroll },
      emptyNode,
      messageNodes,
      isWriting && writing.pending ? h(WritingProgress, { key: writing.pending.startedAt, pending: writing.pending }) : null,
    );

    /* ----- composer: context chip, rounded input, model menu, send/stop ----- */
    var contextChip = selection && !isWriting
      ? h(
          'div',
          { className: 'prfx-chat-ctxrow' },
          h(
            'span',
            { className: 'prfx-chat-ctxchip', 'data-pr-hint': selection.text || selection.raw || '' },
            h(
              'span',
              { className: 'prfx-chat-ctxchip-text' },
              PR.tf('fx.chatContextChip', { text: clampText(selection.raw || selection.text || '', 42) }),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'prfx-chat-ctxremove',
                'data-pr-hint': PR.tf('fx.chatContextRemove'),
                'aria-label': PR.tf('fx.chatContextRemove'),
                onClick: removeSelection,
              },
              '×',
            ),
          ),
        )
      : null;

    var errorLine = !practice && (!isWriting && chat.error || chat.configError || keyMissing)
        ? h(
            'div',
            { className: 'prfx-chat-errorline', role: 'alert' },
            keyMissing ? PR.tf('fx.chatKeyMissingBanner') : chat.error || chat.configError,
          )
        : null;
    var noticeLine = chat.notice ? h('div', { className: 'prfx-chat-noticeline' }, chat.notice) : null;

    var modelButton = h(
      'button',
      {
        type: 'button',
        ref: modelButtonRef,
        className: 'prfx-chat-modelbtn',
        'data-pr-hint': PR.tf('fx.chatSelectModel'),
        'data-pr-hint-detail': currentModel,
        'aria-label': PR.tf('fx.chatSelectModel'),
        'aria-expanded': modelMenuOpen ? 'true' : 'false',
        'aria-haspopup': 'menu',
        'aria-controls': modelMenuOpen ? 'pr-chat-model-menu' : undefined,
        onClick: function () {
          effortTriggerRef.current = null;
          setPickedModel('');
          setModelMenuOpen(!modelMenuOpen);
        },
      },
      h(PR.ChatBrand, { provider: currentOption?.provider }),
      h(
        'span',
        { className: 'prfx-chat-modelname' },
        chat.configLoading && !config ? PR.tf('fx.chatModelLoading') : (currentOption?.label || modelDisplayName(currentModel)),
      ),
      currentEffort !== 'auto' ? h('span', { className: 'pr-chat-model-effort-tag' }, PR.tf('fx.chatEffort.' + currentEffort)) : null,
      h(PR.Icon, { name: 'chevronDown', size: 13, className: 'prfx-chat-modeltoggle' }),
    );

    var modelMenu = modelMenuOpen
      ? h(
          'div',
          { className: 'prfx-chat-modelmenu', id: 'pr-chat-model-menu', ref: modelMenuRef,
            popover: canFloatPicker ? 'manual' : undefined,
            'data-effort-open': !!candidate, 'data-float': !!pickerAnchor && canFloatPicker, 'data-side': pickerAnchor?.side || 'stack', role: 'menu',
            style: pickerAnchor ? { left: pickerAnchor.left, width: pickerAnchor.width, bottom: pickerAnchor.bottom,
              '--pr-picker-height': pickerAnchor.height + 'px' } : undefined,
            'aria-label': PR.tf('fx.chatSelectModel'),
            onKeyDown: (event) => {
              if (event.key === 'ArrowLeft' && candidate && effortListRef.current?.contains(event.target)) {
                event.preventDefault(); setPickedModel(''); return;
              }
              if (event.key === 'ArrowRight') {
                const arrow = event.target.closest('.pr-chat-model-row')?.querySelector('.pr-chat-model-arrow');
                if (arrow && arrow !== event.target) { event.preventDefault(); arrow.focus(); return; }
              }
              if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
              const group = effortListRef.current?.contains(event.target) ? effortListRef.current : modelListRef.current;
              const buttons = [...(group?.querySelectorAll('[role="menuitemradio"]') || [])];
              if (!buttons.length) return;
              event.preventDefault();
              const active = document.activeElement?.closest('.pr-chat-model-row')?.querySelector('.pr-chat-model-choice') || document.activeElement;
              const current = buttons.indexOf(active);
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
                (current + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
              buttons[next]?.focus();
            },
          },
          h('div', { className: 'pr-chat-model-list', role: 'group', 'aria-label': PR.tf('fx.chatModel') },
            h('div', { className: 'pr-chat-picker-heading' }, PR.tf('fx.chatModel'),
              h('button',{type:'button',style:{float:'right',cursor:'pointer',background:'none',border:0,color:'var(--dsw-alias-brand-primary)'},
                onClick:()=>{setModelMenuOpen(false);PR.settingsFeature.open('chat');}},PR.lang==='en'?'Model settings ↗':'模型设置 ↗')),
            h('div', { className: 'pr-chat-model-scroll', ref: modelListRef },
            groups.map((group) => h('div', { key: group.provider, className: 'prfx-chat-modelgroup', role: 'group',
              'aria-label': PR.tf('fx.chatProvider.' + group.provider) },
              h('div', { className: 'prfx-chat-modelgroup-title' }, PR.tf('fx.chatProvider.' + group.provider)),
              group.models.map((option) => {
                const level = modelEffort(fctx, option.value, option.efforts);
                return h('div', { key: option.value, className: 'pr-chat-model-row', role: 'presentation',
                  'data-current': option.value === currentModel, 'data-preview': option.value === pickedModel,
                }, h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': option.value === currentModel,
                  className: 'prfx-chat-modelopt pr-chat-model-choice', 'data-model-choice': option.value, 'data-pr-hint': option.value,
                  onClick: () => confirmModel(option.value),
                }, h(PR.ChatBrand, { provider: option.provider }),
                h('span', { className: 'pr-chat-model-option-title' }, option.label,
                  level !== 'auto' ? h('span', { className: 'pr-chat-model-option-effort' }, PR.tf('fx.chatEffort.' + level)) : null)),
                option.efforts.length ? h('button', {
                  type: 'button', role: 'menuitem', className: 'pr-chat-model-arrow',
                  'data-effort-model': option.value, 'aria-haspopup': 'menu', 'aria-expanded': option.value === pickedModel,
                  'aria-controls': option.value === pickedModel ? 'pr-chat-effort-menu' : undefined,
                  'aria-label': PR.tf('fx.chatModelReasoning', { model: option.label }),
                  onClick: (event) => {
                    effortTriggerRef.current = event.currentTarget;
                    setPickedModel(option.value === pickedModel ? '' : option.value);
                  },
                }, h(PR.Icon, { name: 'chevronRight', size: 15 })) :
                  option.value === currentModel ? h(PR.Icon, { name: 'check', size: 14, className: 'pr-chat-model-check' }) : null);
              }),
            ))),
          ),
          candidate ? h('div', { className: 'pr-chat-model-levels', id: 'pr-chat-effort-menu', ref: effortListRef, role: 'menu', 'aria-label': PR.tf('fx.chatEffort') },
            h('button', { type: 'button', role: 'menuitem', className: 'pr-chat-model-back', onClick: () => setPickedModel('') }, PR.tf('fx.chatModelBack')),
            h('div', { className: 'pr-chat-picker-heading' }, PR.tf('fx.chatEffort')),
            h('div', { className: 'pr-chat-model-level-title' }, candidate.label),
            ['auto', ...candidate.efforts].map((level) => {
              const checked = modelEffort(fctx, candidate.value, candidate.efforts) === level;
              return h('button', { key: level, type: 'button', role: 'menuitemradio',
                className: 'prfx-chat-modelopt pr-chat-model-level', 'aria-checked': checked,
                onClick: () => confirmModel(candidate.value, level) }, PR.tf('fx.chatEffort.' + level),
              checked ? h(PR.Icon, { name: 'check', size: 14 }) : null);
            }),
          ) : null,
        )
      : null;

    var sendButton = h(
      'button',
      {
        type: 'button',
        className: 'prfx-chat-send' + (streaming ? ' prfx-chat-send-stop' : ''),
        disabled: !streaming && !canSend,
        'data-pr-hint': streaming ? PR.tf('fx.chatStop') : PR.tf('fx.chatSend'),
        'aria-label': streaming ? PR.tf('fx.chatStop') : PR.tf('fx.chatSend'),
        onClick: streaming ? stop : send,
      },
      streaming ? h('span', { className: 'prfx-chat-stopglyph', 'aria-hidden': 'true' }) :
        h(PR.Icon, { name: 'send', size: 22 }),
    );

    var composer = h(
      'div',
      { className: 'prfx-chat-composer' },
      errorLine,
      noticeLine,
      isWriting && writing.error ? h('div', { className: 'prfx-chat-errorline', role: 'alert' }, writing.error,
        writing.retry ? h('button', { type: 'button', className: 'prfx-chat-retrybtn', onClick: writing.retry }, PR.tf('fx.chatRetry')) : null) : null,
      isWriting && writing.notice ? h('div', { className: 'prfx-chat-noticeline' }, writing.notice) : null,
      h(
        'div',
        { className: 'prfx-chat-inputwrap' },
        isWriting && !practice && h('div',{className:'pe-writing-tools'},
          h(PR.WritingRulesButton,{root:fx.projectRoot(fctx),key:fx.projectRoot(fctx)}),
          writing.evidence.control(writing.busy || !!writing.pending || !writing.history || !notes.length),
          writing.expressions.control(writing.busy || !!writing.pending || !writing.history || !notes.length,
            [input,...notes.slice(0,8).flatMap(n=>[n.quote,n.note,n.suggestion])].join(' '))),
        attachment?h('button',{className:'wp-chip',onClick:()=>{chat.outline=null;emit();}},
          PR.lang==='en'?'Outline + headings · Remove ×':'随本次发送 · 大纲与目录  ×'):contextChip,
        h('textarea', {
          ref: textareaRef,
          className: 'prfx-chat-textarea',
          value: input,
          placeholder: attachment?(PR.lang==='en'?'How should the outline change?':'希望怎样整理大纲？例如，细化第三节的证明思路'):PR.tf(isWriting ? 'fx.writingInput' : 'fx.chatInputPh'),
          rows: 1,
          disabled: (!doc&&!attachment) || (isWriting ? !notes.length : practice),
          onChange: function (event) {
            setInput(event.target.value);
          },
          onKeyDown: onInputKeyDown,
        }),
        h(
          'div',
          { className: 'prfx-chat-composerbar' },
          h('div', { className: 'prfx-chat-modelwrap' }, practice ? h('span', { className: 'pr-chat-practice-label' }, PR.t('tour.sample')) : modelButton),
          h('div', { className: 'prfx-chat-sendwrap' }, sendButton),
        ),
        modelMenu,
      ),
    );

    const writingWorkspace = isWriting ? h('div', { className: 'pr-chat-writing-workspace' },
      h('div', { className: 'pr-chat-writing-workspace-icon' }, h(PR.Icon, { name: 'manuscript', size: 24 })),
      h('div', { className: 'pr-chat-writing-workspace-text' },
        h('strong', null, PR.tf('fx.writingWorkspace')),
        h('span', null, practice ? PR.tf('fx.writingPracticeLocal') : PR.tf('fx.writingWorkspaceLocal'))),
      h('div', { className: 'pr-chat-writing-workspace-flow' }, PR.tf('fx.writingWorkflow')),
      h('div', { className: 'pr-chat-writing-queue' },
        h('span', null, PR.tf('fx.writingQueue', { n: notes.length })),
        notes.length ? h(PR.Button, { size: 'sm', variant: 'ghost', className: 'pr-chat-demo-request', icon: 'arrowRight',
          disabled: !writing.history || !!writing.pending || writing.busy, onClick: () => { void writing.run(input.trim() ||
            PR.tf(practice ? 'fx.writingPracticeRequest' : 'fx.writingDefaultRequest')); setInput(''); } },
        PR.tf(practice ? 'fx.writingPracticeAction' : 'fx.writingRunNotes')) : null,
      ),
    ) : null;

    return h('div', { className: 'prfx-chat', 'data-chat-workspace': workingMode }, head,
      isAutonomous ? h(PR.AutonomousWritingPanel, { key: docKey, fctx, prefs, config }) :
        h(React.Fragment, null, writingWorkspace, scrollNode, composer));
  }

  /* ================================================================== */
  /* public API + registration                                           */
  /* ================================================================== */

  PR.cssParts.push(`
.prfx-chat{
  container:pr-chat / inline-size;
  background:var(--dsw-alias-bg-base);
  --pr-writing-accent:#4658d3;
  --pr-writing-light:#c3cbff;
  --pr-writing-console:#111b3a;
}
body[data-ds-dark-theme] .prfx-chat{--pr-writing-accent:#adbaff;--pr-writing-console:#182144}
.prfx-chat-head{
  min-height:48px;padding-inline:14px;background:var(--dsw-alias-bg-base);
}
.pr-chat-modes{container:mode-strip / inline-size;flex:1;max-width:26em;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));position:relative;isolation:isolate;
  padding:3px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);min-width:0}
.pr-chat-modes button{display:flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap;position:relative;
  border:0;padding:6px 8px;border-radius:7px;font:inherit;font-size:.85em;font-weight:600;cursor:pointer;
  color:var(--dsw-alias-label-secondary);background:transparent;transition:color 180ms,scale 160ms var(--pr-ease-out)}
.pr-chat-modes button:active:not(:disabled){scale:.94}
.pr-chat-modes button[aria-pressed="true"]{color:var(--dsw-alias-label-primary)}
.pr-chat-mode-thumb{position:absolute;inset:3px auto 3px 3px;width:calc(50% - 3px);border-radius:7px;
  background:var(--dsw-alias-bg-overlay);box-shadow:0 1px 5px #16233e20;
  transition:translate 260ms var(--pr-ease-settle),background-color 200ms ease-out}
.pr-chat-modes[data-mode="writing"]{background:color-mix(in srgb,var(--pr-writing-accent) 11%,var(--dsw-alias-bg-layer-1))}
.pr-chat-modes[data-mode="writing"] .pr-chat-mode-thumb{translate:100% 0;
  background:color-mix(in srgb,var(--pr-writing-accent) 9%,var(--dsw-alias-bg-overlay))}
.pr-chat-modes[data-mode="writing"] button[aria-pressed="true"]{color:var(--pr-writing-accent)}
.pr-chat-modes[data-preview="true"]{grid-template-columns:repeat(3,minmax(0,1fr))}
.pr-chat-modes[data-preview="true"] .pr-chat-mode-thumb{width:calc((100% - 6px)/3)}
.pr-chat-modes[data-mode="autonomous"] .pr-chat-mode-thumb{translate:200% 0;background:color-mix(in srgb,var(--pr-writing-accent) 9%,var(--dsw-alias-bg-overlay))}
.pr-chat-modes[data-mode="autonomous"] button[aria-pressed="true"]{color:var(--pr-writing-accent)}
.pr-chat-modes button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}
.pr-chat-writing-workspace{margin:11px 12px 2px;padding:12px;display:grid;grid-template-columns:auto minmax(0,1fr);
  align-items:center;gap:9px 10px;color:#f0f3ff;border:1px solid #6379bf82;border-radius:14px;
  background:radial-gradient(ellipse at 100% 0%,#624baf85,transparent 58%),
    repeating-linear-gradient(90deg,#adbdff0f 0 1px,transparent 1px 22px),
    linear-gradient(120deg,var(--pr-writing-console),#1c2850);
  box-shadow:inset 0 1px 0 #dce6ff26,0 5px 13px #152b6326;
  animation:pr-chat-workspace-in 285ms var(--pr-ease-out) both}
.pr-chat-writing-workspace-icon{display:grid;place-items:center;width:38px;height:38px;border-radius:10px;
  color:#e3e9ff;background:linear-gradient(150deg,#5569b685,#363b8199);border:1px solid #aab9ff70;
  box-shadow:0 0 18px #8f83ff28,inset 0 1px 0 #d3dbff20}
.pr-chat-writing-workspace-text{display:grid;gap:2px;line-height:1.4}
.pr-chat-writing-workspace-text strong{font-size:.98em;letter-spacing:.02em}
.pr-chat-writing-workspace-text span{font-size:.78em;color:#c5d1f0}
.pr-chat-writing-workspace-flow{grid-column:1/-1;font-size:.79em;color:var(--pr-writing-light);font-weight:600;
  border-top:1px solid #acb8eb38;padding-top:7px}
.pr-chat-writing-queue{grid-column:1/-1;display:flex;gap:5px 8px;flex-wrap:wrap;align-items:center;justify-content:space-between;
  font-size:.81em;color:#d9e3fb}
.pr-chat-writing-queue .pr-btn{color:#eef0ff;border:1px solid #a7b6ff60;background:#586cb440;min-height:26px;font-size:inherit}
.pr-chat-writing-queue .pr-btn:hover:not(:disabled){color:white;background:#667acc75;border-color:#b2c1ff}
@keyframes pr-chat-workspace-in{from{opacity:0;translate:0 -5px}to{opacity:1;translate:0}}
.prfx-chat-scroll{
  padding-block:12px;scrollbar-gutter:stable;
  background:linear-gradient(180deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,var(--dsw-alias-bg-base)),var(--dsw-alias-bg-base) min(250px,70%));
}
.prfx-chat[data-chat-workspace="writing"] .prfx-chat-scroll{
  background:radial-gradient(ellipse at 100% 0%,color-mix(in srgb,#8e78ed 9%,transparent),transparent 66%),
    linear-gradient(180deg,color-mix(in srgb,var(--pr-writing-accent) 6%,var(--dsw-alias-bg-base)),var(--dsw-alias-bg-base) 245px);
}
.prfx-chat-empty{gap:.55em;padding-inline:17px}
.prfx-chat-empty-glyph{
  width:70px;height:56px;background:transparent;border:0;color:var(--dsw-alias-brand-primary);
}
.prfx-chat-empty-glyph .pr-chat-brand{width:48px;height:48px;filter:drop-shadow(0 5px 9px color-mix(in srgb,currentColor 20%,transparent))}
.prfx-chat[data-chat-workspace="writing"] .prfx-chat-empty{animation:pr-chat-workspace-in 320ms var(--pr-ease-out) both}
.prfx-chat[data-chat-workspace="writing"] .prfx-chat-empty-glyph{color:var(--pr-writing-accent)}
.prfx-chat-empty-title{font-size:1.13em}
.prfx-chat-suggestion{background:var(--dsw-alias-bg-base);border-radius:8px}
.prfx-chat-msg-user,.prfx-chat-msg-assistant{padding-inline:16px}
.prfx-chat-bubble{
  border-radius:15px 15px 5px 15px;
  border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-border-l1));
  background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-base));
}
.prfx-chat-msg-assistant{margin-top:.6em}
.prfx-chat-table-scroll{
  max-width:100%;overflow-x:auto;margin:.55em 0 .75em;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;
}
.prfx-chat-table{width:100%;border-collapse:collapse;font-size:.91em;line-height:1.55}
.prfx-chat-table :is(th,td){
  min-width:4.75em;padding:.48em .65em;vertical-align:top;border-bottom:1px solid var(--dsw-alias-border-l1);
}
.prfx-chat-table :is(th,td)+:is(th,td){border-inline-start:1px solid var(--dsw-alias-border-l1)}
.prfx-chat-table th{background:var(--dsw-alias-bg-layer-2);font-weight:650}
.prfx-chat-table tbody tr:nth-child(even){background:var(--dsw-alias-bg-layer-1)}
.prfx-chat-table tr:last-child td{border-bottom:0}
.prfx-chat-status-live .pr-spin{
  flex:none;width:13px;height:13px;border:2px solid var(--dsw-alias-border-l2);
  border-top-color:var(--dsw-alias-brand-primary);border-radius:50%;
}
.prfx-chat-timer{white-space:nowrap;font-variant-numeric:tabular-nums}
@media(prefers-reduced-motion:reduce){.prfx-chat-status-live .pr-spin{animation:none}}
.prfx-chat-author{display:flex;align-items:center;gap:6px;font-weight:650;font-size:.84em;margin:0 0 7px;overflow-wrap:anywhere}
.pr-chat-brand{width:16px;height:16px;flex:none;color:var(--dsw-alias-label-primary)}
.pr-chat-brand[data-provider="deepseek"]{color:#557df7}
.pr-chat-brand[data-provider="anthropic"]{color:#cc7961}
.pr-chat-brand[data-provider="gemini"]{color:#527cfa}
.prfx-chat-composer{
  gap:7px;padding:7px 11px 11px;border:0;background:var(--dsw-alias-bg-base);
}
.prfx-chat-inputwrap{
  position:relative;isolation:isolate;border-radius:16px;
  border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,var(--dsw-alias-border-l2));
  background:linear-gradient(145deg,var(--dsw-alias-bg-base) 51%,color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,var(--dsw-alias-bg-base)));
  box-shadow:0 3px 12px #1220440d,0 1px 3px #17284312;
}
.prfx-chat-inputwrap:focus-within{
  border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 68%,var(--dsw-alias-border-l2));
  box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent),0 4px 14px #12204413;
}
.prfx-chat[data-chat-workspace="writing"] .prfx-chat-inputwrap{
  border-color:color-mix(in srgb,var(--pr-writing-accent) 34%,var(--dsw-alias-border-l1));
  background:linear-gradient(145deg,var(--dsw-alias-bg-base) 56%,color-mix(in srgb,var(--pr-writing-accent) 9%,var(--dsw-alias-bg-base)));
}
.prfx-chat[data-chat-workspace="writing"] .prfx-chat-inputwrap:focus-within{
  box-shadow:0 0 0 2px color-mix(in srgb,var(--pr-writing-accent) 17%,transparent);
}
.prfx-chat[data-chat-workspace="writing"] :where(.prfx-chat-send:not(:disabled,.prfx-chat-send-stop)){color:var(--pr-writing-accent)}
.prfx-chat-inputwrap .prfx-chat-ctxrow{margin:9px 10px 0}
.prfx-chat-textarea{min-height:62px;padding:11px 12px 4px}
.prfx-chat-composerbar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px;padding:4px 7px 7px}
.prfx-chat-modelwrap{display:flex;min-width:0;position:static}
.pr-chat-practice-label{padding:5px 8px;color:var(--dsw-alias-label-secondary);font-size:.84em}
.prfx-chat-modelbtn{min-width:0;max-width:100%;gap:6px;padding:5px 8px;font-size:.86em;text-align:left;
  color:var(--dsw-alias-label-primary);min-height:29px}
.prfx-chat-modelname{max-width:none;overflow:visible;white-space:normal;overflow-wrap:anywhere;text-overflow:clip}
.prfx-chat-modeltoggle.pr-icon{flex:none;align-self:center;color:var(--dsw-alias-label-secondary);margin-inline-start:2px;
  vertical-align:middle;transition:rotate 180ms var(--pr-ease-out),color 150ms ease}
.prfx-chat-modelbtn[aria-expanded="true"] .prfx-chat-modeltoggle{rotate:180deg;color:var(--dsw-alias-brand-primary)}
.pr-chat-model-effort-tag{flex:none;font-size:.88em;font-weight:550;color:var(--dsw-alias-brand-primary)}
.prfx-chat-modelmenu{
  position:absolute;z-index:55;left:0;bottom:calc(100% + 8px);width:100%;
  overflow:visible;background:transparent;animation:pr-modal-picker-in .18s var(--pr-ease-out) both;
}
.prfx-chat-modelmenu[data-float="true"]{position:fixed;top:auto;right:auto;margin:0;border:0;padding:0;color:inherit}
@keyframes pr-modal-picker-in{from{opacity:0;translate:0 4px}to{opacity:1;translate:0}}
.pr-chat-model-list,.pr-chat-model-levels{max-height:var(--pr-picker-height,min(375px,52dvh));min-width:0;overflow:hidden;
  border:1px solid color-mix(in srgb,var(--dsw-alias-border-l2) 80%,var(--dsw-alias-brand-primary));
  border-radius:15px;background:var(--dsw-alias-bg-overlay);padding:5px;
  box-shadow:0 16px 36px #101c4833,0 2px 8px #17275919,inset 0 1px 0 #fafaff30}
.pr-chat-model-list{display:flex;flex-direction:column}
.pr-chat-model-scroll{display:grid;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 4px 3px 1px;scrollbar-gutter:stable}
.pr-chat-picker-heading{padding:8px 9px 5px;font-size:.82em;font-weight:660;color:var(--dsw-alias-label-secondary)}
.prfx-chat-modelgroup{display:grid;gap:2px;padding:4px 0}
.prfx-chat-modelgroup+.prfx-chat-modelgroup{border-top:1px solid var(--dsw-alias-border-l1)}
.prfx-chat-modelgroup-title{padding:4px 8px;color:var(--dsw-alias-label-secondary);font-size:.78em;font-weight:650}
.pr-chat-model-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:stretch;border-radius:7px;min-width:0}
.pr-chat-model-row[data-current="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-base))}
.pr-chat-model-row:is(:hover,[data-preview="true"]){background:var(--dsw-alias-bg-layer-2)}
.prfx-chat-modelopt{display:grid;grid-template-columns:17px minmax(0,1fr);align-items:center;gap:7px;padding:7px 8px;white-space:normal;overflow-wrap:anywhere}
.pr-chat-model-choice.prfx-chat-modelopt:hover{background:transparent}
.pr-chat-model-choice[aria-checked="true"],.pr-chat-model-level[aria-checked="true"]{font-weight:630}
.pr-chat-model-level[aria-checked="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-base))}
.prfx-chat-modelopt[aria-checked="true"]>.pr-icon{color:var(--dsw-alias-brand-primary)}
.pr-chat-model-option-title{min-width:0;overflow-wrap:anywhere}
.pr-chat-model-option-effort{color:var(--dsw-alias-label-secondary);font-size:.9em;font-weight:500;margin-inline-start:6px;white-space:nowrap}
.pr-chat-model-arrow{display:grid;place-items:center;width:31px;min-height:30px;padding:0;border:0;border-radius:7px;background:transparent;
  color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background-color 145ms ease,color 145ms ease}
.pr-chat-model-arrow:is(:hover,[aria-expanded="true"]){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent);
  color:var(--dsw-alias-brand-primary)}
.pr-chat-model-check{margin:auto 8px;color:var(--dsw-alias-brand-primary);pointer-events:none}
.pr-chat-model-levels{position:absolute;top:0;left:calc(100% + 8px);width:176px;display:grid;gap:2px;overflow:auto;
  animation:pr-chat-effort-in .19s var(--pr-ease-out) both}
.prfx-chat-modelmenu[data-side="stack"][data-effort-open="true"] .pr-chat-model-list{display:none}
.prfx-chat-modelmenu[data-side="stack"] .pr-chat-model-levels{position:relative;inset:auto;width:100%}
@keyframes pr-chat-effort-in{from{opacity:0;translate:5px 0}to{opacity:1;translate:0}}
.pr-chat-model-back{display:none;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:.83em;
  cursor:pointer;text-align:start;padding:5px 8px}
.prfx-chat-modelmenu[data-side="stack"] .pr-chat-model-back{display:block}
.pr-chat-model-level-title{padding:0 8px 6px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:.75em;
  color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.pr-chat-model-level.prfx-chat-modelopt{display:flex;align-items:center;justify-content:space-between;gap:4px}
.prfx-chat-modelbtn:focus-visible,.prfx-chat-modelmenu :is(.prfx-chat-modelopt,.pr-chat-model-back,.pr-chat-model-arrow):focus-visible{
  outline:2px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 65%,transparent);outline-offset:-2px;
}
.prfx-chat-sendwrap{display:flex;align-items:center;gap:5px}
.prfx-chat-send{display:inline-flex;align-items:center;justify-content:center;width:34px;height:30px;
  padding:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-brand-primary);cursor:pointer}
.prfx-chat-send:disabled{color:var(--dsw-alias-label-secondary);opacity:.45;cursor:not-allowed}
.prfx-chat-send:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.prfx-chat-send-stop{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.prfx-chat-stopglyph{display:block;width:.62em;height:.62em;border-radius:2px;background:currentColor}
.pr-chat-history{position:relative;display:flex}
.pr-chat-history-toggle[aria-expanded="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--pr-writing-accent)}
.pr-chat-history-list{position:absolute;inset:calc(100% + 10px) -26px auto auto;width:min(270px,calc(100vw - 32px));
  max-height:min(370px,60vh);overflow:auto;padding:6px;
  border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-overlay);
  box-shadow:0 12px 32px #10192d26;animation:pr-chat-workspace-in 170ms var(--pr-ease-out) both}
.pr-chat-history-heading,.pr-chat-history-empty{padding:6px 8px;font-size:.8em;color:var(--dsw-alias-label-secondary)}
.pr-chat-history-heading{font-weight:650}
.pr-chat-history-empty{margin:0}
.pr-chat-history-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:7px 8px;
  border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:.82em;
  text-align:start;cursor:pointer}
.pr-chat-history-item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-chat-history-item:is(:hover,[aria-current="true"]){background:var(--dsw-alias-bg-layer-2)}
.pr-chat-history-item[aria-current="true"]>.pr-icon{flex:none;color:var(--pr-writing-accent)}
.pr-chat-history-item:focus-visible{outline:2px solid var(--pr-writing-accent);outline-offset:-2px}
@media(prefers-reduced-motion:reduce){.pr-chat-history-list{animation:none}}
.pr-chat-writing-progress,.pr-chat-writing-applied{display:flex;align-items:center;gap:7px;color:var(--dsw-alias-label-secondary);font-size:.82em;padding:8px 12px}
.pr-chat-writing-progress{margin:4px 12px;align-items:flex-start;gap:9px;border-radius:10px;
  background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1)}
.pr-chat-writing-progress .pr-spin{flex:none;width:13px;height:13px;margin-top:.3em;border:2px solid var(--dsw-alias-border-l2);
  border-top-color:var(--pr-writing-accent);border-radius:50%}
.pr-chat-writing-progress-copy{min-width:0;flex:1}
.pr-chat-writing-progress-phase{color:var(--dsw-alias-label-primary);font-weight:600}
.pr-chat-writing-progress-detail{margin-top:2px;font-size:.92em}
.pr-chat-writing-timer{flex:none;white-space:nowrap;font-variant-numeric:tabular-nums}
@media(prefers-reduced-motion:reduce){.pr-chat-writing-progress .pr-spin{animation:none}}
.pr-chat-writing-applied{color:var(--dsw-alias-state-success-primary);padding-inline:0}
.pr-chat-writing-proposal{margin-top:10px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l1);
  border-radius:10px;background:var(--dsw-alias-bg-layer-1);font-size:.85em}
.pr-chat-writing-proposal summary{color:var(--dsw-alias-brand-primary);font-weight:650;cursor:pointer}
.pr-chat-writing-edit{margin-block:9px;padding-top:7px;border-top:1px solid var(--dsw-alias-border-l1);overflow-wrap:anywhere}
.pr-chat-writing-edit pre{max-height:200px;overflow:auto;white-space:pre-wrap;border-radius:5px;padding:6px 8px;margin-block:5px;
  border-inline-start:2px solid var(--dsw-alias-border-l2);font-family:var(--pr-mono);font-size:.92em}
.pr-chat-writing-edit .pr-chat-writing-before{background:var(--pr-diff-del-bg);border-color:var(--dsw-alias-state-error-primary)}
.pr-chat-writing-edit .pr-chat-writing-after{background:var(--pr-diff-ins-bg);border-color:var(--dsw-alias-state-success-primary)}
.pr-chat-writing-review{margin-top:9px;padding:9px;border:1px solid color-mix(in srgb,var(--pr-writing-accent) 35%,var(--dsw-alias-border-l1));
  border-radius:10px;background:color-mix(in srgb,var(--pr-writing-accent) 6%,var(--dsw-alias-bg-layer-1));font-size:.85em}
.pr-chat-writing-review-title{display:flex;gap:6px;align-items:center;color:var(--pr-writing-accent);font-weight:650}
.pr-chat-writing-review-row{display:flex;align-items:center;justify-content:space-between;gap:5px;overflow-wrap:anywhere;padding-top:4px}
.pr-chat-writing-review-row .pr-btn{width:max-content;flex:none;font-size:.92em;color:var(--pr-writing-accent)}
.pr-chat-writing-review-skip{padding-top:5px;color:var(--dsw-alias-label-secondary)}
@container pr-chat (max-width: 250px){
  .prfx-chat-composerbar{grid-template-columns:minmax(0,1fr)}
  .prfx-chat-sendwrap{justify-content:flex-end}
}
.prfx-chat-head-actions{flex:none}
.pr-chat-modes button{min-width:0;overflow:hidden;padding-inline:2px}
.pr-mode-short{display:none}
@container pr-chat (max-width: 24em){
  .prfx-chat-head{padding-inline:6px;gap:4px}
}
@container mode-strip (max-width: 23em){
  .pr-chat-modes button>.pr-icon{display:none}
}
@container mode-strip (max-width: 18em){
  .pr-mode-full{display:none}
  .pr-mode-short{display:inline}
}
@container mode-strip (max-width: 10em){
  .pr-chat-modes button>.pr-icon{display:inline-flex;flex:none}
  .pr-mode-short{display:none}
}
`);

  PR.chat = {
    // Refresh only an attachment the author has already selected. Never send on save.
    refreshPlan(root,text,revision){
      if(chat.outline?.projectRoot!==root)return;
      chat.outline=text.length<=24000?{...chat.outline,text,revision}:null;
      emit();
    },
    detachPlan(root){
      if(chat.outline?.projectRoot===root){chat.outline=null;emit();}
    },
    plan(data){
      const ctx=fx._latest;
      if(!ctx||fx.projectRoot(ctx)!==data.projectRoot)return;
      if(chat.currentKey!==docKeyOf(ctx)){abortStreaming();chat.messages=[];}
      chat.outline=data;
      openChat(ctx);
      emit();
    },
    connectionModels: (config, fctx) => orderedModelGroups(modelOptions(fctx, config), config.defaultModel)
      .flatMap((group) => group.models),
    toggle: function (fctx) {
      toggleChat(fctx || fx._latest);
    },
    open: function (fctx) {
      openChat(fctx || fx._latest);
    },
    close: function (fctx) {
      closeChat(fctx || fx._latest);
    },
    clear: function (fctx) {
      clearConversation(fctx || fx._latest);
    },
    send: function (fctx, text) {
      sendMessage(fctx || fx._latest, text);
    },
    retry: function (fctx) {
      retryLast(fctx || fx._latest);
    },
    stop: stopStreaming,
    state: function () {
      return chat;
    },
    buildContext: buildChatContext,
    extractMath: extractMathExpressions,
    parseAnswerBlocks: parseAnswerBlocks,
    renderAnswerBlocks: renderAnswerBlocks,
    renderInlineMarkdown: (text,cache)=>renderInlineParts(parseInlineParts(text),null,cache),
    applyDisplayMathZoom: applyDisplayMathZoom,
  };

  fx.registerFeature('chat', {
    id: 'chat',
    order: 60,
    /** initial right-column width suggestion (client-reader falls back to prefs.rightWidth) */
    rightPanelWidth: 380,
    overlays: function(fctx){
      const root=fx.projectRoot(fctx);
      return root&&!fx.state(fctx).project?.demo?h(PR.WritingRulesDialog,{root,key:root,model:fx.prefs(fctx).checkModel}):null;
    },
    toolbarRight: function (fctx) {
      if (fctx) fx._latest = fctx;
      return fx.guard('chat.toggle', h(ChatToggleButton, { fctx: fctx, key: 'prfx-chat-toggle' }));
    },
    rightPanel: function (fctx) {
      if (!fctx) return null;
      fx._latest = fctx;
      if (!fx.prefs(fctx).chatOpen || fx.state(fctx).pdfPreviewOpen) return null;
      return fx.guard('chat.panel', h(ChatPanel, { fctx: fctx, key: 'prfx-chat-panel' }));
    },
  });
})();
