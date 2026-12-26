/**
 * PaperThink feature — clean, minimalist settings dialog.
 *
 * Registers PR.features.settings (order 40):
 *   toolbarRight(fctx)  gear icon button that opens the modal
 *   overlays(fctx)      settings modal with:
 *                       - two font-size steppers (正文 / 界面)
 *                       - 4 reading & translation switches (中英对照 / 逐句对照 / 划词翻译 / 自动翻译)
 *                       - model / apiBase / concurrency (faded placeholders for defaults)
 *                       - password-masked API Key input with eye toggle + env fallback
 *                       - glossary
 */
(function () {
  'use strict';

  var fx = PR.fx;
  PR.hooks = PR.hooks || {};
  PR.features = PR.features || {};

  var DEFAULT_MODEL = 'deepseek-flash';
  var DEFAULT_API_BASE = 'https://api.deepseek.com';
  var DEFAULT_CONCURRENCY = 3;
  const DMX_MODEL_EXAMPLE = 'deepseek-v4.1-flash-1017';
  const CONNECTION_PRESETS = [
    { value: DEFAULT_API_BASE, label: 'DeepSeek' },
    { value: 'https://www.dmxapi.cn/v1', label: 'fx.settingsDmxCn' },
    { value: 'https://www.dmxapi.com/v1', label: 'fx.settingsDmxCom' },
    { value: 'https://ssvip.dmxapi.com/v1', label: 'DMXAPI · SSVIP' },
  ];
  const SETTINGS_TABS = [
    ['account','fx.account','account'],
    ['appearance', 'fx.settingsAppearance', 'sun'],
    ['reading', 'fx.settingsReadingSwitches', 'bookOpen'],
    ['keys', 'fx.settingsKeys', 'keyboard'],
    ['models', 'fx.settingsModels', 'settings'],
    ['library', 'fx.settingsLibrary', 'book'],
    ['plugins', 'fx.settingsPlugins', 'plugins'],
    ['updates', 'updates.title', 'reload'],
  ];

  function presetFor(apiBase) {
    try {
      const url = new URL(apiBase || DEFAULT_API_BASE);
      const host = url.hostname.replace(/^www\./, '');
      return CONNECTION_PRESETS.find((item) => new URL(item.value).hostname.replace(/^www\./, '') === host)?.value || '';
    } catch {
      return '';
    }
  }

  function isDmxConnection(apiBase) {
    return presetFor(apiBase).includes('dmxapi.');
  }

  var settingsUi = {
    open: false,
    initialTab: 'account',
    session: 0,
    loading: false,
    saving: false,
    data: null,
    error: '',
    notice: '',
  };

  function emitUi() {
    fx.emit('settings-ui', null);
  }

  function openSettings(tab) {
    settingsUi.session += 1;
    settingsUi.open = true;
    const target = { checkModel:'checkModel', dictionary:'dictionary', chat:'chat', insightModel:'insightModel', connection: 'connection', 'model-usage': 'model-usage', preview: 'auto', auto: 'auto', think: 'think' };
    settingsUi.modelTarget = Object.hasOwn(target, tab) ? target[tab] : '';
    if (settingsUi.modelTarget) tab = 'models';
    settingsUi.initialTab = SETTINGS_TABS.some(([id]) => id === tab) ? tab : 'account';
    settingsUi.loading = false;
    settingsUi.error = '';
    settingsUi.notice = '';
    settingsUi.data = null;
    emitUi();
  }

  function closeSettings() {
    if (settingsUi.saving) return;
    settingsUi.open = false;
    settingsUi.error = '';
    settingsUi.notice = '';
    emitUi();
  }

  function defaultForm() {
    return {
      model: '',
      apiBase: '',
      concurrency: '',
      glossary: '',
      hasApiKey: false,
      hasStoredApiKey: false,
      keySource: '',
      savedBase: DEFAULT_API_BASE,
      savedModel: DEFAULT_MODEL,
      preset: DEFAULT_API_BASE,
    };
  }

  function normalizeData(raw) {
    var src = raw || {};
    var model = typeof src.model === 'string' ? src.model.trim() : '';
    var apiBase = typeof src.apiBase === 'string' ? src.apiBase.trim() : '';
    var concNum = Number(src.concurrency);
    var concStr = '';
    if (Number.isInteger(concNum) && concNum >= 1 && concNum <= 8 && concNum !== DEFAULT_CONCURRENCY) {
      concStr = String(concNum);
    }
    return {
      model: model && (model !== DEFAULT_MODEL || isDmxConnection(apiBase)) ? model : '',
      apiBase: apiBase && apiBase !== DEFAULT_API_BASE ? apiBase : '',
      concurrency: concStr,
      glossary: src.glossary == null ? '' : String(src.glossary),
      hasApiKey: !!src.hasApiKey,
      hasStoredApiKey: !!src.hasStoredApiKey,
      keySource: src.keySource || '',
      savedBase: apiBase || DEFAULT_API_BASE,
      savedModel: model || DEFAULT_MODEL,
      preset: presetFor(apiBase),
    };
  }

  function SettingsField(props) {
    return h('div', { className: 'pr-settings-field' },
      h('label', { htmlFor: props.id, 'data-pr-hint': props.label, 'data-pr-hint-detail': props.help }, props.label),
      props.children,
    );
  }

  /* ------------------------------------------------------------------ */
  /* toolbar                                                             */
  /* ------------------------------------------------------------------ */

  function SettingsToolbarButton() {
    fx.useSignal('settings-ui');
    return fx.ui.iconButton({
      icon: 'settings',
      className: 'pr-tour-settings-target',
      title: PR.tf('fx.settings'),
      active: settingsUi.open,
      onClick: openSettings,
    });
  }

  function AppearanceSettings({ theme, prefs, fctx }) {
    const palette = PR.comfortPalette(prefs.comfortPalette);
    return h('div', { className: 'pr-settings-section' },
      h('div', { className: 'pr-settings-theme-options pr-segments', role: 'group', 'aria-label': PR.tf('fx.settingsTheme') },
        [['light', 'sun'], ['dark', 'moon'], ['comfort', 'bookOpen']].map(([value, icon]) =>
          h(PR.Button, {
            key: value, size: 'sm', icon, variant: 'ghost', 'aria-pressed': theme === value,
            onClick: () => PR.theme.set(value),
          }, PR.tf('fx.settingsTheme.' + value)),
        ),
      ),
      theme === 'comfort' && h('div', { className: 'pr-settings-comfort' },
        h('div', { className: 'pr-settings-palette', role: 'group', 'aria-label': PR.tf('fx.settingsPalette') },
          PR.COMFORT_PALETTES.map((value) => h(PR.Button, {
            key: value, size: 'sm', 'aria-pressed': palette === value,
            className: palette === value ? 'pr-btn-active' : undefined,
            icon: h('span', { className: 'pr-settings-swatch', 'data-swatch': value, 'aria-hidden': true }),
            onClick: () => {
              fx.setPref(fctx, 'comfortPalette', value);
            },
          }, PR.tf('fx.settingsPalette.' + value))),
        ),
        h('label', { className: 'pr-settings-warmth' },
          h('span', null, PR.tf('fx.settingsWarmth')),
          h('input', { type: 'range', min: 0, max: 100, step: 5, value: prefs.comfortWarmth,
            onChange: (event) => fx.setPref(fctx, 'comfortWarmth', Number(event.target.value)) }),
          h('output', null, prefs.comfortWarmth + '%'),
        ),
      ),
    );
  }

  function CoverSkinSettings({ prefs, fctx }) {
    const selected = PR.coverSkin(prefs.coverSkin);
    return h('div', { className: 'pr-settings-skins', role: 'group', 'aria-label': PR.tf('fx.settingsCoverSkin') },
        PR.COVER_SKINS.map(skin => h('button', {
          key: skin, type: 'button', className: 'pr-settings-skin-card', 'data-skin': skin,
          'aria-pressed': skin === selected, onClick: () => fx.setPref(fctx, 'coverSkin', skin),
        },
          h('span', { className: 'pr-settings-skin-preview', 'aria-hidden': 'true' },
            h(PR.AppIcon, { size: 17 }),
            h('span', { className: 'pr-settings-skin-writing' }, PR.t('landing.greetingAccent')),
            h('span', { className: 'pr-settings-skin-panels' }),
          ),
          h('span', { className: 'pr-settings-skin-label' },
            PR.tf('fx.settingsCoverSkin.' + skin),
            skin === selected ? h(PR.Icon, { name: 'check', size: 13 }) : null,
          ),
        )),
    );
  }

  function WindowMaterials({ prefs, fctx }) {
    function row(pref, id, label, glass) {
      return h('div', { className: 'pr-material-row' },
        h('span', { id }, PR.tf(label)),
        h('div', { className: 'pr-settings-theme-options pr-segments', role: 'group',
          'aria-labelledby': id, 'aria-describedby': 'pr-settings-annotation-dialog-help' },
          [[false, 'fx.settingsAnnotationSolid'], [true, 'fx.settingsAnnotationGlass']].map(([value, key]) =>
            h(PR.Button, { key, size: 'sm', variant: 'ghost', 'aria-pressed': glass === value,
              onClick: () => fx.setPref(fctx, pref, value) }, PR.tf(key)))));
    }
    return h('div', { className: 'pr-settings-section' },
      row('settingsGlass', 'pr-settings-window-title', 'fx.settingsWindow', prefs.settingsGlass !== false),
      row('annotationGlass', 'pr-settings-annotation-dialog-title', 'fx.settingsAnnotationDialog', prefs.annotationGlass === true),
      h('div', { id: 'pr-settings-annotation-dialog-help', className: 'pr-settings-section-help' }, PR.tf('fx.settingsAnnotationDialogHelp')));
  }

  function PreviewModeSettings({ enabled, fctx, ready }) {
    const [confirming, setConfirming] = React.useState(false);
    const toggleRow = React.useRef(null);
    const notice = React.useRef(null);
    const label = PR.tf('fx.settingsPreviewMode');

    React.useEffect(() => {
      if (confirming) notice.current?.querySelector('button')?.focus();
    }, [confirming]);

    function finishConfirmation(enable) {
      if (enable) fx.setPref(fctx, 'previewMode', true);
      setConfirming(false);
      toggleRow.current?.querySelector('button')?.focus();
    }

    return h(React.Fragment, null,
      h('div', { className: 'pr-settings-preview-row', ref: toggleRow },
        h('div', null,
          h('h2', null, label),
          h('p', { id: 'pr-settings-preview-description' }, enabled ? PR.tf('fx.settingsPreviewMode.description') : locale('开启后可单独设置「帮我想」和「自动审改」。', 'Enable to set up Think with me and Auto revision.')),
        ),
        h(PR.Toggle, {
          checked: enabled, disabled: !enabled && !ready, title: label, 'aria-describedby': 'pr-settings-preview-description',
          onChange: async next => {
            if (next) return setConfirming(true);
            if (fx.prefs(fctx).thinkGrant) {
              try { await PR.disableThink(fctx); }
              catch (error) { return fx.toastFor(fctx, fx.errorText(error), 'error'); }
            }
            fx.setPref(fctx, 'previewMode', false);
          },
        }),
      ),
      confirming ? h('div', { className: 'pr-settings-preview-notice', ref: notice, role: 'group',
        'aria-labelledby': 'pr-settings-preview-warning' },
        h(PR.Icon, { name: 'warn', size: 17 }),
        h('div', null,
          h('p', { id: 'pr-settings-preview-warning', role: 'status' }, PR.tf('fx.settingsPreviewMode.warning')),
          h('div', { className: 'pr-settings-preview-actions' },
            h(PR.Button, { size: 'sm', onClick: () => finishConfirmation(false) }, PR.t('app.cancel')),
            h(PR.Button, { size: 'sm', variant: 'primary', onClick: () => finishConfirmation(true) }, PR.tf('fx.settingsPreviewMode.enable')),
          ),
        ),
      ) : null,
    );
  }

  /* ------------------------------------------------------------------ */
  /* ROUND3 A: two font-size tiers (reader / UI)                         */
  /* ------------------------------------------------------------------ */

  function setFontPref(fctx, key, value) {
    var clamped = PR.clampPref(key, value);
    var actionName = key === 'uiFontSize' ? 'setUiFontSize' : 'setReaderFontSize';
    if (fx.has(fctx, actionName)) fx.act(fctx, actionName, clamped);
    else fx.setPref(fctx, key, clamped);
    emitUi();
    return clamped;
  }

  function FontStepper(props) {
    var value = PR.clampPref(props.prefKey, props.value);
    var range = PR.PREF_RANGES[props.prefKey];
    var dec = function () {
      props.onChange(PR.clampPref(props.prefKey, value - 1));
    };
    var inc = function () {
      props.onChange(PR.clampPref(props.prefKey, value + 1));
    };
    var reset = function () {
      props.onChange(PR.DEFAULT_PREFS[props.prefKey]);
    };
    return h(
      'div',
      { className: 'prfx-fontctl' },
      h('div', { className: 'pr-settings-stepper', role: 'group', 'aria-label': props.label },
        fx.ui.button({ size: 'sm', disabled: value <= range[0], title: PR.tf('fx.fontDecrease'), onClick: dec }, '−'),
        h('output', { className: 'prfx-fontctl-value' }, PR.tf('fx.fontPx', { n: value })),
        fx.ui.button({ size: 'sm', disabled: value >= range[1], title: PR.tf('fx.fontIncrease'), onClick: inc }, '+'),
      ),
      fx.ui.iconButton({ size: 'sm', icon: 'reload', title: PR.tf('fx.fontReset'), onClick: reset }),
    );
  }

  /* ------------------------------------------------------------------ */
  /* settings modal                                                      */
  /* ------------------------------------------------------------------ */

  function ModelResponseTest({ active, connection, model, fctx }) {
    const [run, setRun] = React.useState({ busy: false, rows: [], error: '' });
    const controller = React.useRef(null);
    const apiBase = connection.apiBase;
    const apiKey = connection.apiKey;
    React.useEffect(() => {
      setRun({ busy: false, rows: [], error: '' });
      return () => {
        controller.current?.abort();
        controller.current = null;
      };
    }, [active, apiBase, apiKey, model]);

    async function test(all) {
      if (controller.current) return;
      const request = new AbortController();
      controller.current = request;
      const signal = request.signal;
      setRun({ busy: true, rows: [], error: '' });
      try {
        const config = await PR.api.call('chatTestModels', connection, { signal, timeout: 18000 });
        if (!config.hasApiKey) throw new Error(PR.tf('fx.settingsModelTestKey'));
        const preferred = PR.chat?.connectionModels(config, fctx) || [];
        const configured = model || config.defaultModel;
        const catalogEntry = config.models?.find((option) => option.id === configured);
        const current = preferred.find((option) => option.value === configured) ||
          { value: configured, label: catalogEntry?.label || configured, efforts: catalogEntry?.efforts || [] };
        if (all && config.discoveryFailed) throw new Error(PR.tf('fx.settingsModelTestCatalog'));
        const options = all ? [...new Map([...preferred, current].map((option) => [option.value, option])).values()] : [current];
        const savedEfforts = fx.prefs(fctx).chatEffort || {};
        const rows = options.filter((option) => option.value).map((option) => ({
          ...option, effort: option.efforts.includes(savedEfforts[option.value]) ? savedEfforts[option.value] : 'auto',
        }));
        if (signal.aborted) return;
        setRun({ busy: true, rows, error: '' });
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(rows.length, 2) }, async () => {
          while (!signal.aborted && next < rows.length) {
            const row = rows[next++];
            let result;
            try {
              result = await PR.api.call('testModelResponse', { ...connection, model: row.value, effort: row.effort },
                { signal, timeout: 56000 });
            } catch (error) {
              result = { responded: false, writing: false, code: error.code || 'CHAT_TEST_FAILED' };
            }
            if (!signal.aborted) setRun((previous) => ({
              ...previous, rows: previous.rows.map((item) => item.value === row.value ? { ...item, result } : item),
            }));
          }
        }));
      } catch (error) {
        if (!signal.aborted) setRun((previous) => ({ ...previous, error: fx.errorText(error) }));
      } finally {
        if (controller.current === request) {
          controller.current = null;
          setRun((previous) => ({ ...previous, busy: false }));
        }
      }
    }

    const errorText = (code) => {
      if (['CHAT_HTTP_401', 'CHAT_HTTP_403', 'CHAT_NO_KEY'].includes(code)) return PR.tf('fx.settingsModelTestAccess');
      if (['CHAT_HTTP_429', 'CHAT_HTTP_402'].includes(code)) return PR.tf('fx.settingsModelTestLimit');
      if (code === 'WRITING_TRUNCATED') return PR.tf('fx.settingsModelTestTruncated');
      if (code === 'CHAT_TIMEOUT' || code === 'TIMEOUT') return PR.tf('fx.settingsModelTestTimeout');
      return code?.replace(/^CHAT_HTTP_/, 'HTTP ') || '';
    };

    return h('div', { className: 'pr-settings-model-test' },
      h('div', { className: 'pr-settings-model-test-head' },
        h('div', null,
          h('h3', null, PR.tf('fx.settingsModelTestTitle')),
          h('p', null, PR.tf('fx.settingsModelTestHint')),
        ),
        h('div', { className: 'pr-settings-model-test-actions' },
          fx.ui.button({ size: 'sm', disabled: !active || run.busy, onClick: () => test(false) }, PR.tf('fx.settingsModelTestOne')),
          fx.ui.button({ size: 'sm', disabled: !active || run.busy, onClick: () => test(true) }, PR.tf('fx.settingsModelTestAll')),
        ),
      ),
      run.busy ? h('span', { className: 'prfx-hint', role: 'status' }, run.rows.length
        ? PR.tf('fx.settingsModelTestRunning', { done: run.rows.filter((row) => row.result).length, total: run.rows.length })
        : PR.tf('fx.settingsModelTestStarting')) : null,
      run.error ? h('p', { role: 'alert', className: 'prfx-err' }, run.error) : null,
      run.rows.length ? h('ul', { className: 'pr-settings-model-test-results', 'aria-label': PR.tf('fx.settingsModelTestTitle') },
        run.rows.map(({ value, label, effort, result }) => h('li', { key: value },
          h('div', null, h('strong', null, label), h('span', { className: 'prfx-hint' }, ' · ' + PR.tf('fx.chatEffort.' + effort))),
          h('span', { className: 'pr-settings-model-test-status', 'data-ok': result?.writing }, result ?
            PR.tf(result.writing ? 'fx.settingsModelTestPassed' : result.responded ? 'fx.settingsModelTestFormat' : 'fx.settingsModelTestFailed') :
            PR.tf('fx.settingsModelTestWaiting')),
          result ? h('span', { className: 'prfx-hint', 'aria-label': PR.tf('fx.settingsModelTestTime') },
            [errorText(result.code), typeof result.ms === 'number' ? (result.ms / 1000).toFixed(1) + ' s' : ''].filter(Boolean).join(' · ')) : null,
        )),
      ) : null,
    );
  }

  const locale = (zh, en) => PR.lang === 'en' ? en : zh;

  function RowLabel({ title, detail }) {
    return h('span', { className: 'pr-model-label' }, h('strong', null, title), detail && h('span', null, detail));
  }

  function SettingsLine({ title, detail, children, className = '' }) {
    return h('div', { className: 'pr-model-row ' + className },
      h('div', { className: 'pr-setting-static' }, h(RowLabel, { title, detail }), children));
  }

  const settingHelp = {
    outlineStyle:'outline.views',
    connection:'models.connect', chat:'models.pick', test:'models.test',
    'model-usage':'models.usage', accounts:'models.usage', dictionary:'dictionary.query',
    'outline-agents':'outline.agents', think:'review.think', checkModel:'review.check', auto:'writing.autonomous',
    insightModel:'expressions.model', insights:'expressions.schedule',
    zotero:'library.zotero', folders:'library.folders', sources:'library.sources',
    projectSync:'account.bind', projectList:'account.restore',
    terminology:'reading.discipline', translate:'reading.bilingual',
  };

  function SettingsRow({ id, title, detail, status, disabled, expanded, onPick, children, prefix = 'pr-setting-' }) {
    const button = React.useRef(null);
    const open = expanded === id && !disabled;
    React.useLayoutEffect(() => {
      if (!open) return;
      // Closing the preceding section can move the new heading out of view.
      const container = button.current.closest('.pr-settings-content');
      const offset = button.current.getBoundingClientRect().top - container.getBoundingClientRect().top;
      if (offset < 0 || offset + button.current.parentElement.offsetHeight > container.clientHeight) {
        container.scrollTop += offset - 12;
      }
    }, [open]);
    return h('div', { className: 'pr-model-row' },
      h('div',{className:'pr-setting-head'},
      h('button', { ref: button, type: 'button', id: prefix + id, className: 'pr-model-trigger',
        'aria-expanded': open, 'aria-controls': prefix + 'panel-' + id, disabled,
        onClick: () => onPick(open ? '' : id) },
        h(RowLabel, { title, detail }),
        status ? h('span', { className: 'pr-model-status' }, status) : null,
        h(PR.Icon, { name: 'chevronDown', size: 17 })),
      settingHelp[id] && h(PR.GuideLink,{to:settingHelp[id]})),
      h('div', { className: 'pr-model-body', hidden: !open, id: prefix + 'panel-' + id,
        role: 'region', 'aria-labelledby': prefix + id }, open ? children : null));
  }

  function ConversationModels({ fctx, prefs }) {
    const [config, setConfig] = React.useState(null);
    const [error, setError] = React.useState('');
    const [attempt, refresh] = React.useState(0);
    const [saving, setSaving] = React.useState(false);
    React.useEffect(() => {
      const controller = new AbortController();
      setError('');
      PR.api.call('chatConfig', {}, { signal: controller.signal }).then(
        value => { if (!controller.signal.aborted) setConfig(value); },
        err => { if (!controller.signal.aborted) setError(fx.errorText(err)); });
      return () => controller.abort();
    }, [attempt]);
    const options = config ? PR.chat.connectionModels(config, fctx) : [];
    const current = options.find(item => item.value === config.defaultModel) || options[0];
    if (!current) return error ? h('div', { role: 'alert' }, error,
      h(PR.Button, { size: 'sm', onClick: () => refresh(attempt + 1) }, locale('重试', 'Retry'))) : fx.ui.spinner();
    async function change(event) {
      const chatModel = event.target.value;
      setSaving(true);
      setError('');
      try {
        const saved = await PR.api.call('saveSettings', { patch: { chatModel } });
        fx.act(fctx, 'setSettings', saved);
        fx.emit('model-connection', null);
        setConfig({ ...config, defaultModel: chatModel });
      } catch (err) { setError(fx.errorText(err)); }
      finally { setSaving(false); }
    }
    const level = prefs.chatEffort?.[current.value];
    return h(React.Fragment, null,
      h('div', { className: 'pr-think-models' },
        h('label', null, PR.tf('fx.chatModel'),
          h('select', { value: current.value, onChange: change, disabled: saving, className: 'pr-select' },
            options.map(item => h('option', { key: item.value, value: item.value }, item.label)))),
        current.efforts.length ? h('label', null, PR.tf('fx.chatEffort'),
          h('select', { className: 'pr-select', value: current.efforts.includes(level) ? level : 'auto', disabled: saving,
            onChange: event => fx.setPref(fctx, 'chatEffort', { ...prefs.chatEffort, [current.value]: event.target.value }) },
            ['auto', ...current.efforts].map(id => h('option', { key: id, value: id },
              id === 'auto' ? locale('自动', 'Auto') : PR.tf('fx.chatEffort.' + id))))) : null),
      error ? h('div', { className: 'prfx-err', role: 'alert' }, error) : null);
  }

  function ModelSections({ fctx, prefs, ready, status, expanded, pick, go, provider, children }) {
    const preview = !!prefs.previewMode;
    const row = (id, title, detail, content, summary, experimental = false) =>
      h(SettingsRow, { id, title, detail, status: summary, expanded, onPick: pick, prefix: 'pr-model-',
        disabled: id !== 'connection' && (!ready || (experimental && !preview)) }, content);
    return h(React.Fragment, null,
      h('div', { className: 'pr-model-group', 'data-ready': ready },
        h('h2', { className: 'pr-settings-group-title' }, locale('模型与服务', 'Models and services')),
        row('connection', PR.tf('fx.settingsConnection'),
          locale('设置服务、API 密钥和翻译模型', 'Provider, API key and translation model'), children, status),
        row('chat', locale('问答与论文写作', 'Chat and writing'),
          locale('选择右侧工作区共用的模型与思考强度', 'Choose a model and reasoning effort for both modes'),
          h(ConversationModels, { fctx, prefs })),
        row('insightModel',locale('AI 阅读整理','Reading insights'),locale('选择归纳批注、笔记和摘录的模型','Choose a model to summarize notes and excerpts'),
          h(PR.InsightModel,{fctx,back:()=>go('library','insights')})),
        row('dictionary',locale('智能词典','AI dictionary'),locale('设置查词模型与专业方向','Model and research field'),
          h('div',{className:'pt-dict-pref'},
            h('label',null,locale('词典模型','Model'),
              h('select',{className:'pr-select',value:prefs.dictionaryChat?'chat':'translate',
                onChange:e=>fx.setPref(fctx,'dictionaryChat',e.target.value==='chat')},
                h('option',{value:'translate'},locale('跟随翻译模型','Translation model')),
                h('option',{value:'chat'},locale('跟随问答模型','Chat model')))),
            h('label',null,locale('专业方向','Field'),h('input',{className:'pr-input',maxLength:200,
              value:prefs.dictionaryField||'',placeholder:prefs.translationResearchField||locale('默认沿用翻译研究方向','Use translation field'),
              onChange:e=>fx.setPref(fctx,'dictionaryField',e.target.value)})),
            h('label',null,locale('默认仅统计期刊论文','Journal articles only'),
              h(PR.Toggle,{title:locale('默认仅统计期刊论文','Journal articles only'),checked:prefs.dictionaryJournals!==false,onChange:v=>fx.setPref(fctx,'dictionaryJournals',v)})))),
        row('test', PR.tf('fx.settingsModelTestTitle'),
          locale('检查模型能否回复并按要求返回改稿', 'Check replies and revision format'),
          h(ModelResponseTest, { active: true, fctx, model: settingsUi.data?.savedModel,
            connection: { apiBase: settingsUi.data?.savedBase } }))),
      h('div', { className: 'pr-model-group' },
        h('h2', { className: 'pr-settings-group-title' }, locale('用量与费用', 'Usage and billing')),
        row('model-usage', PR.t('modelUsage.title'),
          locale('查看余额、Token 用量和费用趋势', 'Balance, tokens and spending trends'),
          h(React.Fragment, null, h(PR.CheckUsage, {fctx, model:prefs.checkModel}),
          h(PR.ModelUsageSettings, { combined: prefs.modelUsageCombined,
            onCombinedChange: value => fx.setPref(fctx, 'modelUsageCombined', value),
            onConfigure: id => pick('accounts', id) }))),
        row('accounts', PR.t('modelUsage.connections'),
          locale('连接或管理服务商的用量查询账户', 'Manage accounts used for billing reports'),
          h(PR.ModelUsageConnections, { initialProvider: provider }))),
      h('div', { className: 'pr-model-group' },
        h('h2', { className: 'pr-settings-group-title' }, locale('写作辅助', 'Writing tools')),
        row('checkModel',locale('帮我查','Check draft'),locale('检查模型、自动检查与 TeX 文件变更','Review model, automatic checks and TeX file changes'),
          h(PR.CheckSettings,{fctx,prefs}), prefs.checkModel || ''),
        fx.projectRoot(fctx)&&!fx.project(fctx)?.demo&&h(SettingsRow,{id:'outline-agents',expanded,onPick:pick,prefix:'pr-model-',
          title:locale('外部 AI 协作','External agents'),detail:locale('为当前写作工程设置 PA 指令','PA instructions for this writing project')},
          h(PR.OutlineRules,{key:fx.projectRoot(fctx),projectRoot:fx.projectRoot(fctx)})),
        h(PreviewModeSettings, { enabled: preview, fctx, ready }),
        row('think', locale('帮我想', 'Think with me'),
          locale('结合审阅习惯，起草单句批注', 'Draft feedback using your past reviews'),
          h(PR.ThinkSettings, { fctx, prefs }), prefs.thinkGrant ? locale('已开启', 'On') : '', true),
        row('auto', PR.tf('fx.auto.title'),
          locale('分配写作与审阅模型，设定审改轮次', 'Assign models and set the review limit'),
          h(PR.AutonomousWritingSettings, { fctx, prefs }), '', true)));
  }

  // Search only the static settings vocabulary, never values such as API keys or paths.
  const settingsKeywords = {
    appearance: {
      theme: '配色 主题 界面模式 浅色 深色 护眼 色温 theme dark light comfort',
      cover: '封面皮肤 首页 cover',
      outlineStyle: '写作大纲 大纲样式 简洁 彩色分支 导图 outline branches map',
      material: '窗口材质 液态玻璃 纯色背景 批注弹窗 glass backgrounds',
      fonts: '字体 正文字号 界面字号 font size',
      margins: '正文留白 边距 margins',
    },
    reading: {
      reading: '阅读偏好 单句 逐句对照 中英对照 自动翻译 划词翻译 bilingual selection',
      terminology: '研究方向 术语表 glossary field',
      translate: '翻译任务 全文翻译 translate section',
      '': '恢复 继续上次位置 阅读位置 resume',
    },
    keys: { '': '键盘快捷键 改键 按键 热键 组合键 keyboard shortcuts hotkey ctrl alt' },
    models: {
      connection: '模型配置 服务商 密钥 并发数 翻译模型 api key dmxapi deepseek provider configuration',
      chat: '问答与论文写作 思考强度 chat writing reasoning',
      insightModel:'AI 阅读整理 定期整理模型 reading insights',
      checkModel:'帮我查 检查模型 规则核查 check draft',
      dictionary: '智能词典 查词 专业方向 dictionary',
      test: '模型响应测试 test',
      'model-usage': '模型用量 账户余额 费用 token usage billing',
      accounts: '用量账户 accounts',
      '': '体验官模式 帮我想 自动审改 外部 ai 协作 preview auto revision',
    },
    library: {
      insights:'阅读整理 学习 偏好 阅读笔记 insights',
      zotero: '分类 zotero',
      folders: '本地文件夹 工程目录 pdf folders',
      sources: '已连接来源 索引 同步 写回 新增 PDF 查重 DOI 关联 Zotero connected link duplicate',
      '': '文献管理 文献库 文献来源 library sources',
    },
    plugins: { '': '插件 双语精读 校对 pdf markdown install' },
    account:{'':'我的论文 已绑定 待绑定 绑定 下载 仓库 账户 登录 同步 备份 恢复 头像 昵称 活动 统计 读写时长 时段 网络 代理 端口 github account profile proxy network'},
    updates: { '': '软件更新 下载 检查更新 自动更新 版本 更新说明 version download' },
  };

  function SettingsNav({ activeTab, selectTab, canTranslate }) {
    fx.useSignal('account-profile');
    const profile=PR.accountProfile;
    const [query, setQuery] = React.useState('');
    const needle = query.trim().toLowerCase();
    const input = React.useRef(null);
    const hits = id => Object.entries(settingsKeywords[id]).filter(([row, words]) =>
      (canTranslate || !['translate', 'terminology'].includes(row)) && words.includes(needle));
    const visible = SETTINGS_TABS.filter(([id, label]) =>
      !needle || PR.tf(label).toLowerCase().includes(needle) || hits(id).length);
    function choose(id) {
      const matches = needle ? hits(id) : [];
      setQuery('');
      selectTab(id, matches.length === 1 ? matches[0][0] : '');
      if (document.activeElement === input.current) document.getElementById('pr-settings-tab-' + id)?.focus();
    }
    const prompt = locale('搜索设置', 'Search settings');
    const current = visible.findIndex(([id]) => id === activeTab);
    return h('div', { className: 'pr-settings-nav' },
      h('div', { className: 'pr-nav-search' },
        h(PR.Icon, { name: 'search', size: 16 }),
        h('input', { ref: input, 'aria-label': prompt, placeholder: prompt, value: query,
          onChange: event => setQuery(event.target.value),
          onKeyDown: event => {
            if (event.nativeEvent.isComposing || !visible.length) return;
            if (event.key === 'Enter') choose(visible[0][0]);
            else if (event.key === 'ArrowDown') {
              event.preventDefault();
              document.getElementById('pr-settings-tab-' + visible[0][0])?.focus();
            }
          } }),
        query && h('button', { type: 'button', 'aria-label': locale('清空搜索', 'Clear search'),
          onClick: () => { setQuery(''); input.current.focus(); } }, h(PR.Icon, { name: 'close', size: 14 }))),
      !visible.length ? h('p', { className: 'pr-nav-empty', role: 'status' }, locale('没有匹配的设置', 'No matching settings')) :
      h('div', { className: 'pr-nav-tabs', role: 'tablist', 'aria-label': PR.tf('fx.settings'),
        onKeyDown: event => {
          const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
          if (!step && event.key !== 'Home' && event.key !== 'End') return;
          event.preventDefault();
          const index = visible.findIndex(([id]) => 'pr-settings-tab-' + id === event.target.id);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? visible.length - 1 :
            (index + step + visible.length) % visible.length;
          const id = visible[next][0];
          selectTab(id);
          document.getElementById('pr-settings-tab-' + id)?.focus();
        },
      }, visible.map(([id, label, icon], index) => h(React.Fragment, { key: id },
        !needle && (id === 'appearance' || id === 'models') &&
          h('div', { className: 'pr-nav-section', 'aria-hidden': true },
            id === 'appearance' ? locale('个人偏好', 'Preferences') : locale('服务与应用', 'Services and app')),
        h(PR.Button, {
          id: 'pr-settings-tab-' + id, size: 'sm', variant: 'ghost', role: 'tab',
          icon:id==='account'&&profile?h(PR.ProfileFace,{profile,small:true}):icon,
          'aria-selected': activeTab === id, 'aria-controls': 'pr-settings-pane-' + id,
          tabIndex: index === Math.max(0, current) ? 0 : -1, onClick: () => choose(id),
        }, id==='account'&&profile?h(React.Fragment,null,h('strong',null,profile.name),h('small',null,PR.tf(label))):PR.tf(label))))));
  }

  function PaneHeading({ tab, ready, loaded }) {
    if (tab === 'account' || tab === 'updates' || tab === 'keys') return null;
    const descriptions = {
      account:locale('管理 GitHub 私有仓库、论文备份和网络连接','Manage private repositories, project backups and network access'),
      plugins: locale('按需安装和管理本机插件','Install and manage optional tools on this device'),
      library: locale('选择文献来源，管理本机索引与同步', 'Choose sources and manage your local catalog.'),
      appearance: locale('调整配色、窗口背景和文字排版', 'Customize colors, backgrounds and text size.'),
      reading: locale('设置对照阅读、翻译和术语偏好', 'Manage reading, translation and glossary preferences.'),
      models: !loaded ? PR.tf('fx.loading') : ready ?
        locale('配置模型、查看用量和管理写作辅助功能', 'Choose models, check usage and try new writing tools.') :
        locale('请先完成并保存模型配置，再使用下方功能。', 'Save a model configuration with an API key to unlock the other options.'),
    };
    return h('header', { className: 'pr-settings-heading' },
      h('h1', null, PR.tf(SETTINGS_TABS.find(([id]) => id === tab)[1])),
      h('p', null, descriptions[tab]));
  }

  function SettingsModal(props) {
    var fctx = props.fctx;
    fx.useSignal('settings-ui');
    var prefs = fx.usePrefs(fctx);
    const outlineStyle=PR.useOutlineStyle();
    const canTranslate = PR.canTranslateDocument(fx.doc(fctx));
    const [activeTab, setActiveTab] = React.useState(settingsUi.initialTab);
    const [researchField, setResearchField] = React.useState(prefs.translationResearchField || '');
    const [billingProvider, setBillingProvider] = React.useState(null);
    const [expanded, setExpanded] = React.useState('');
    function pick(id, provider = null) {
      setNotice('');
      setShowKey(false);
      setBillingProvider(provider);
      setExpanded(id);
    }
    const row = (id, title, detail, content, status) =>
      h(SettingsRow, { id, title, detail, status, expanded, onPick: pick }, content);
    function selectTab(id, target = '') {
      pick(target);
      setActiveTab(id);
    }
    const panelsRef = React.useRef(null);
    React.useLayoutEffect(() => {
      const panel = panelsRef.current;
      if (!settingsUi.open || !panel) return;
      panel.scrollTop = 0;
      // A search can open a row at the bottom of a newly mounted pane.
      panel.querySelector('.pr-model-trigger[aria-expanded=true]')?.scrollIntoView?.({ block: 'nearest' });
    }, [activeTab, settingsUi.open]);
    var formPair = React.useState(null);
    var form = formPair[0];
    var setForm = formPair[1];
    var noticePair = React.useState('');
    var notice = noticePair[0];
    var setNotice = noticePair[1];
    var apiKeyPair = React.useState('');
    var apiKeyInput = apiKeyPair[0];
    var setApiKeyInput = apiKeyPair[1];
    var apiKeyDirtyPair = React.useState(false);
    var apiKeyDirty = apiKeyDirtyPair[0];
    var setApiKeyDirty = apiKeyDirtyPair[1];
    var showKeyPair = React.useState(false);
    var showKey = showKeyPair[0];
    var setShowKey = showKeyPair[1];
    const [requestedSession, setRequestedSession] = React.useState(0);
    const session = settingsUi.session;
    const shouldLoadConnection = settingsUi.open && (activeTab === 'models' || (activeTab === 'reading' && canTranslate) || requestedSession === session);

    React.useEffect(() => {
      setActiveTab(settingsUi.initialTab);
      pick(settingsUi.modelTarget || '');
      setResearchField(fx.prefs(fctx).translationResearchField || '');
    }, [session]);

    React.useEffect(() => {
      if (!settingsUi.open) {
        setApiKeyInput('');
        setApiKeyDirty(false);
        setShowKey(false);
        setNotice('');
      }
    }, [settingsUi.open]);

    React.useEffect(
      function () {
        if (!shouldLoadConnection) return undefined;
        setRequestedSession(session);
        var cancelled = false;
        settingsUi.loading = true;
        settingsUi.error = '';
        setApiKeyInput('');
        setApiKeyDirty(false);
        setShowKey(false);
        var state = fx.state(fctx);
        if (state && state.settings) setForm(normalizeData(state.settings));
        emitUi();
        PR.api
          .call('getSettings', {})
          .then(function (data) {
            if (cancelled) return;
            var normalized = normalizeData(data);
            settingsUi.loading = false;
            settingsUi.data = normalized;
            setForm(normalized);
            fx.act(fctx, 'setSettings', data || normalized);
            emitUi();
          })
          .catch(function (error) {
            if (cancelled) return;
            settingsUi.loading = false;
            settingsUi.error = PR.tf('fx.settingsLoadFailed', { message: fx.errorText(error) });
            var fallback = fx.state(fctx).settings;
            setForm(normalizeData(fallback));
            emitUi();
          });
        return function () {
          cancelled = true;
        };
      },
      [shouldLoadConnection, session],
    );


    var data = form || normalizeData(settingsUi.data || fx.state(fctx).settings);
    const dmx = isDmxConnection(data.apiBase);
    const endpointChanged = (data.apiBase.trim() || DEFAULT_API_BASE) !== data.savedBase;
    const pending = endpointChanged || apiKeyDirty || data.model !== settingsUi.data?.model ||
      data.concurrency !== settingsUi.data?.concurrency;
    const loaded = settingsUi.data && requestedSession === session && !settingsUi.loading;
    const ready = !!(loaded && !pending && data.hasApiKey && (!dmx || data.model.trim()));
    const configStatus = !loaded ? (settingsUi.error ? locale('读取失败', 'Unavailable') : PR.tf('fx.loading')) :
      pending ? locale('未保存', 'Unsaved') : ready ? locale('已配置', 'Configured') : locale('待配置', 'Set up');
    // A direct link opens the prerequisite first. Regular visits start collapsed.
    const openRow = !loaded ? '' : !ready && expanded ? 'connection' :
      !prefs.previewMode && ['auto', 'think'].includes(expanded) ? '' : expanded;
    const onModels = activeTab === 'models';
    const saveConnection = !!(loaded && pending);
    const showSave = !['library','updates','keys','plugins','account'].includes(activeTab) && (!onModels || saveConnection);

    var setField = function (key, value) {
      var next = Object.assign({}, data);
      next[key] = value;
      setForm(next);
    };

    function selectPreset(event) {
      const preset = event.target.value;
      if (!preset) {
        setForm({ ...data, preset });
        document.getElementById('pr-settings-api-base')?.focus();
        return;
      }
      const sameService = presetFor(data.apiBase) === preset;
      setForm({ ...data, preset, apiBase: preset === DEFAULT_API_BASE ? '' : preset,
        model: sameService ? data.model : '' });
      if (!sameService) {
        setApiKeyInput('');
        setApiKeyDirty(false);
        setShowKey(false);
      }
      if (isDmxConnection(preset) && !sameService) document.getElementById('pr-settings-model')?.focus();
    }

    function saveResearchField() {
      const value = researchField.trim();
      if (value === (fx.prefs(fctx).translationResearchField || '')) return false;
      fx.setPref(fctx, 'translationResearchField', value);
      return true;
    }

    var save = function () {
      // Reading edits only the glossary. Never overwrite the connection from a translation-only visit.
      const connection = saveConnection;
      const glossary = String(data.glossary || '');
      if (!shouldLoadConnection || (!connection && glossary === (fx.state(fctx)?.settings?.glossary || ''))) {
        if (saveResearchField()) PR.translation?.clearProfileCache(fctx);
        if (!onModels) closeSettings();
        else pick('');
        return;
      }
      var model = String(data.model || '').trim();
      if (connection && dmx && !model) {
        selectTab('models');
        pick('connection');
        settingsUi.error = PR.tf('fx.settingsDmxModelRequired');
        emitUi();
        requestAnimationFrame(() => document.getElementById('pr-settings-model')?.focus());
        return;
      }
      var apiBase = String(data.apiBase || '').trim() || DEFAULT_API_BASE;
      var rawConc = String(data.concurrency == null ? '' : data.concurrency).trim();
      var concurrency = rawConc ? Math.round(Number(rawConc)) : DEFAULT_CONCURRENCY;
      if (!isFinite(concurrency) || concurrency < 1) concurrency = 1;
      if (concurrency > 8) concurrency = 8;

      settingsUi.saving = true;
      settingsUi.error = '';
      settingsUi.notice = '';
      emitUi();

      var patch = connection ? {
        model: model || DEFAULT_MODEL,
        apiBase: apiBase,
        concurrency: concurrency,
        glossary,
      } : { glossary };
      if (connection && apiKeyDirty) {
        patch.apiKey = String(apiKeyInput || '').trim();
      }

      PR.api.call('saveSettings', { patch: patch }).then(
        function (saved) {
          settingsUi.saving = false;
          var normalized = normalizeData(saved || Object.assign({}, data, patch));
          settingsUi.data = normalized;
          setForm(normalized);
          setApiKeyInput('');
          setApiKeyDirty(false);
          setShowKey(false);
          const fieldChanged = saveResearchField();
          if (fieldChanged || patch.glossary !== (fx.state(fctx)?.settings?.glossary || '')) {
            PR.translation?.clearProfileCache(fctx);
          }
          fx.act(fctx, 'setSettings', saved || normalized);
          if (connection && (endpointChanged || apiKeyDirty || (model || DEFAULT_MODEL) !== data.savedModel)) {
            fx.emit('model-connection', null);
          }
          if (onModels) {
            pick(normalized.hasApiKey ? '' : 'connection');
            setNotice(normalized.hasApiKey ? PR.tf('fx.settingsSaved') : PR.tf('fx.settingsModelTestKey'));
            if (panelsRef.current) panelsRef.current.scrollTop = 0;
            emitUi();
          } else {
            closeSettings();
            fx.toastFor(fctx, PR.tf('fx.settingsSaved'), 'success');
          }
        },
        function (error) {
          settingsUi.saving = false;
          settingsUi.error = PR.tf('fx.settingsSaveFailed', { message: fx.errorText(error) });
          emitUi();
        },
      );
    };

    var clearManualKey = function () {
      if (settingsUi.saving) return;
      settingsUi.saving = true;
      settingsUi.error = '';
      emitUi();
      PR.api.call('saveSettings', { patch: { apiKey: '' } }).then(
        function (saved) {
          settingsUi.saving = false;
          var normalized = normalizeData(saved || data);
          settingsUi.data = normalized;
          setForm({ ...normalized, glossary: data.glossary });
          setApiKeyInput('');
          setApiKeyDirty(false);
          setShowKey(false);
          fx.act(fctx, 'setSettings', saved || normalized);
          fx.emit('model-connection', null);
          if (settingsUi.open) setNotice(PR.tf('fx.settingsSaved'));
          else fx.toastFor(fctx, PR.tf('fx.settingsSaved'), 'success');
          emitUi();
        },
        function (error) {
          settingsUi.saving = false;
          settingsUi.error = PR.tf('fx.settingsSaveFailed', { message: fx.errorText(error) });
          emitUi();
        },
      );
    };

    const dmxKeyHelp = PR.tf(data.preset === CONNECTION_PRESETS[1].value ? 'fx.settingsDmxCnKey' : 'fx.settingsDmxKey');
    const keyHelp = dmx ? dmxKeyHelp : PR.tf('fx.settingsApiKeyNote');
    var sourceLabel =
      endpointChanged || apiKeyDirty ? '' : data.keySource === 'settings'
        ? PR.tf('fx.settingsKeySourceSettings')
        : data.keySource === 'env' || data.keySource === 'windows-user-env'
          ? PR.tf('fx.settingsKeySourceEnv')
          : '';
    var keyStatus = PR.tf(endpointChanged || apiKeyDirty ? 'fx.settingsKeyPending' :
      data.hasApiKey ? 'fx.settingsKeyPresent' : 'fx.settingsKeyMissing');

    var footer = h(
      'div',
      { className: 'pr-settings-footer' },
      h('div', { className: 'pr-settings-footer-note', role: 'status' }, ['library', 'updates','plugins','keys','account'].includes(activeTab) ? null :
        onModels ? (pending && loaded ? locale('保存模型配置后可继续设置。', 'Save your configuration to continue.') :
          notice || (ready ? locale('模型偏好更改后自动保存。', 'Model preferences save automatically.') : '')) : PR.tf('fx.settingsSaveHint')),
      h('nav', { className: 'pr-settings-legal', 'aria-label': PR.tf('fx.settingsLegal') },
        h('a', { href: '/paperread/legal/terms', target: '_blank', rel: 'noopener' }, PR.tf('fx.settingsTerms')),
        h('a', { href: '/paperread/legal/privacy', target: '_blank', rel: 'noopener' }, PR.tf('fx.settingsPrivacy')),
      ),
      h('div', { className: 'pr-settings-actions' },
        !showSave ? null : fx.ui.button(
          { variant: 'primary', disabled: settingsUi.saving || settingsUi.loading, onClick: save },
          settingsUi.saving ? PR.tf('fx.settingsSaving') : onModels ? locale('保存配置', 'Save configuration') : PR.tf('fx.settingsSave'),
        ),
      ),
    );

    return h(
      fx.Modal,
      { open: settingsUi.open, title: PR.tf('fx.settingsTitle'), className: prefs.settingsGlass === false ? 'pr-settings-dialog pr-settings-solid' : 'pr-settings-dialog', onClose: closeSettings, footer: footer, width: 950 },
      h(
        'div',
        { className: 'pr-settings-shell', 'data-prfx-ignore-selection': '1' },
        h(SettingsNav, { key: session, activeTab, selectTab, canTranslate }),
        h('div', { className: 'pr-settings-content', ref: panelsRef },
        h(PaneHeading, { tab: activeTab, ready, loaded }),
        settingsUi.error ? h('div', { className: 'prfx-err', role: 'alert' }, settingsUi.error,
          !loaded ? h(PR.Button, { onClick: () => openSettings(activeTab) }, locale('重试', 'Retry')) : null) : null,
        settingsUi.loading && !onModels
          ? h('div', { className: 'prfx-row' }, fx.ui.spinner(), h('span', { className: 'prfx-muted' }, PR.tf('fx.loading')))
          : null,
        h('div', { className: 'pr-settings-pane', id: 'pr-settings-pane-appearance', role: 'tabpanel',
            'aria-labelledby': 'pr-settings-tab-appearance', hidden: activeTab !== 'appearance' },
          h('div', { className: 'pr-model-group' },
            h('h2', { className: 'pr-settings-group-title' }, locale('界面外观', 'Appearance')),
            row('theme', PR.tf('fx.settingsTheme'), locale('切换浅色、深色或护眼模式', 'Choose light, dark or eye comfort mode'),
              h(AppearanceSettings, { theme: fx.state(fctx).theme, prefs, fctx }), PR.tf('fx.settingsTheme.' + fx.state(fctx).theme)),
            row('cover', PR.tf('fx.settingsCoverSkin'), locale('选择首页的背景和风格', 'Choose the look of the home screen'),
              h(CoverSkinSettings, { prefs, fctx }), PR.tf('fx.settingsCoverSkin.' + PR.coverSkin(prefs.coverSkin))),
            row('material', PR.tf('fx.settingsMaterial'), locale('分别设置此窗口和批注弹窗的背景', 'Choose backgrounds for settings and annotations'),
              h(WindowMaterials, { prefs, fctx }),
              (prefs.settingsGlass !== false) === (prefs.annotationGlass === true)
                ? PR.tf(prefs.settingsGlass === false ? 'fx.settingsAnnotationSolid' : 'fx.settingsAnnotationGlass')
                : locale('自定义', 'Custom'))),
          h('div', { className: 'pr-model-group' },
            h('h2', { className: 'pr-settings-group-title' }, locale('文字与版面', 'Typography and layout')),
            row('outlineStyle',locale('写作大纲样式','Writing outline style'),locale('切换简洁列表与彩色分支','Choose a simple list or colored branches'),
              h('div',{className:'pr-outline-styles'},[['plain',locale('简洁','Simple')],['map',locale('彩色分支','Branches')]].map(([id,name])=>
                h('button',{key:id,type:'button','aria-pressed':outlineStyle===id,onClick:()=>PR.setOutlineStyle(id)},
                  id==='map'?h('svg',{width:18,height:18,viewBox:'0 0 20 20',fill:'none','aria-hidden':true},
                    h('path',{d:'M4 3v10q0 3 3 3h8M4 5q0 4 4 4h7',stroke:'currentColor',strokeWidth:1.5}),
                    [4,9,16].map((cy,i)=>h('circle',{key:cy,cx:i?15:4,cy,r:2.6,fill:['#4888ff','#9274ed','#19aca5'][i]}))):
                    h(PR.Icon,{name:'toc',size:17}),name))),
              outlineStyle==='map'?locale('彩色分支','Branches'):locale('简洁','Simple')),
            row('fonts', PR.tf('fx.settingsFonts'), locale('正文字号与界面字号', 'Paper and interface text sizes'),
              h('div', { className: 'pr-settings-fonts' }, [
                ['readerFontSize', 'fx.settingsReaderFont', 'fx.settingsReaderFontHint'],
                ['uiFontSize', 'fx.settingsUiFont', 'fx.settingsUiFontHint'],
              ].map(function ([key, labelKey, hintKey]) {
                const label = PR.tf(labelKey);
                return h('div', { key: key, className: 'pr-settings-font-card' },
                  h('span', { className: 'pr-settings-font-label', 'data-pr-hint': label, 'data-pr-hint-detail': PR.tf(hintKey) }, label),
                  h(FontStepper, { label, prefKey: key, value: prefs[key], onChange: function (value) { setFontPref(fctx, key, value); } }),
                );
              })),
              prefs.readerFontSize + ' / ' + prefs.uiFontSize + ' px'),
            row('margins', PR.tf('fx.settingsReaderMargins'), locale('正文左侧与右侧的边距', 'Left and right reading margins'),
              h('div', { className: 'pr-settings-section' },
                h('div', { className: 'pr-settings-margins' }, [
                  ['readerMarginLeft', 'fx.settingsMarginLeft'],
                  ['readerMarginRight', 'fx.settingsMarginRight'],
                ].map(function ([key, label]) {
                  const range = PR.PREF_RANGES[key];
                  const value = PR.clampPref(key, prefs[key]);
                  const id = 'pr-settings-' + key;
                  return h('div', { key, className: 'pr-settings-margin-card' },
                    h('label', { htmlFor: id }, PR.tf(label)),
                    h('input', { id, type: 'range', min: range[0], max: range[1], value,
                      'aria-describedby': 'pr-settings-margins-help',
                      style: { '--pr-range-progress': (100 * (value - range[0]) / (range[1] - range[0])) + '%' },
                      onChange: function (event) { fx.setPref(fctx, key, Number(event.target.value)); },
                    }),
                    h('output', { htmlFor: id }, PR.tf('fx.fontPx', { n: value })),
                  );
                })),
                h('div', { className: 'pr-settings-section-head' },
                  h('div', { id: 'pr-settings-margins-help', className: 'pr-settings-section-help' }, PR.tf('fx.settingsMarginsHelp')),
                  fx.ui.button({ icon: 'reload', size: 'sm', variant: 'ghost', onClick: () => fx.act(fctx, 'setPref', {
                    readerMarginLeft: PR.DEFAULT_PREFS.readerMarginLeft, readerMarginRight: PR.DEFAULT_PREFS.readerMarginRight,
                  }) }, PR.tf('fx.settingsResetMargins'))),
              ), prefs.readerMarginLeft + ' / ' + prefs.readerMarginRight + ' px')),
        ),
        h(
          'section',
          { className: 'pr-settings-pane', role: 'tabpanel', id: 'pr-settings-pane-reading',
            'aria-labelledby': 'pr-settings-tab-reading', hidden: activeTab !== 'reading' },
          activeTab === 'reading' ? h('div', { className: 'pr-model-group' },
          h('h2', { className: 'pr-settings-group-title' }, locale('阅读', 'Reading')),
          canTranslate ? null : h('p', { className: 'prfx-hint', role: 'status' }, PR.tf('fx.chineseTranslationOff')),
          row('reading', locale('阅读偏好', 'Reading preferences'),
            canTranslate ? locale('设置中英对照、划词翻译和自动翻译', 'Bilingual view, selection and automatic translation') : PR.tf('fx.chineseSentenceDisplayTip'),
            h('div', { className: 'prfx-settings-switches' },
              canTranslate ? fx.ui.toggle({
                checked: !!prefs.showZh,
                label: PR.tf('fx.showZh'),
                title: PR.tf('fx.showZhTip'),
                onChange: function (value) {
                  fx.setPref(fctx, 'showZh', !!value);
                  if (value && PR.translation && typeof PR.translation.start === 'function') {
                    var snap = typeof PR.translation.snapshot === 'function' ? PR.translation.snapshot() : null;
                    if (!snap || snap.state === 'cached') PR.translation.start(fctx, 'all');
                  }
                },
              }) : null,
              fx.ui.toggle({
                checked: prefs.showSentences !== false,
                label: PR.tf(canTranslate ? 'fx.sentenceHover' : 'fx.chineseSentenceDisplay'),
                title: PR.tf(canTranslate ? 'fx.sentenceHoverTip' : 'fx.chineseSentenceDisplayTip'),
                onChange: function (value) {
                  fx.setPref(fctx, 'showSentences', !!value);
                },
              }),
              canTranslate ? fx.ui.toggle({
                checked: prefs.selectionTranslate !== false,
                label: PR.tf('fx.selectionTranslate'),
                title: PR.tf('fx.selectionTranslateTip'),
                onChange: function (value) {
                  fx.setPref(fctx, 'selectionTranslate', !!value);
                },
              }) : null,
              canTranslate ? fx.ui.toggle({
                checked: prefs.autoTranslate !== false,
                label: PR.tf('fx.autoTranslate'),
                title: PR.tf('fx.autoTranslateTip'),
                onChange: function (value) {
                  fx.setPref(fctx, 'autoTranslate', !!value);
                },
              }) : null,
            )),
          h(SettingsLine, { className: 'pr-settings-reader-resume', title: PR.t('reader.resume'), detail: PR.t('reader.resumeHelp') },
            h(PR.Toggle, { checked: prefs.resumeReading, title: PR.t('reader.resume'),
              onChange: (value) => fx.setPref(fctx, 'resumeReading', value) })),
          canTranslate && h('h2', { className: 'pr-settings-group-title' }, locale('翻译', 'Translation')),
          canTranslate ? row('terminology', locale('研究方向与术语表', 'Research field and glossary'),
            locale('指定研究领域和专业术语的译法', 'Guide translations with your field and preferred terms'),
            h('div', { className: 'pr-settings-section' },
              h(SettingsField, { id: 'pr-settings-research-field', label: PR.tf('fx.settingsResearchField'),
                help: PR.tf('fx.settingsResearchFieldHelp') },
                h('input', { type: 'text', id: 'pr-settings-research-field', className: 'prfx-input', maxLength: 200,
                  value: researchField, placeholder: PR.tf('fx.settingsResearchFieldPlaceholder'), onChange: event => setResearchField(event.target.value) })),
              h(SettingsField, { id: 'pr-settings-glossary', label: PR.tf('fx.settingsGlossary'), help: PR.tf('fx.settingsGlossaryNote') },
                h('textarea', {
                  id: 'pr-settings-glossary', disabled: settingsUi.loading,
                  className: 'prfx-textarea',
                  value: data.glossary || '',
                  placeholder: PR.tf('fx.settingsGlossaryPh'),
                  onChange: function (event) {
                    setField('glossary', event.target.value);
                  },
                }),
              ))) : null,
          canTranslate && PR.translation?.Actions ? row('translate', locale('翻译任务', 'Translation tasks'),
            locale('翻译全文或当前章节', 'Translate the whole paper or the current section'),
            h('div', { className: 'pr-settings-translate-actions' },
              h(PR.translation.Actions, { fctx }),
              h(PR.Button,{size:'sm',variant:'ghost',onClick:()=>selectTab('models','connection')},locale('翻译模型设置 ↗','Translation model ↗')),
            )) : null,
          ) : null,
        ),
        h('section', { className: 'pr-settings-pane', role: 'tabpanel', id: 'pr-settings-pane-models',
          'aria-labelledby': 'pr-settings-tab-models', hidden: !onModels },
          onModels && settingsUi.open && loaded ? h(ModelSections, { key: session, fctx, prefs, ready, status: configStatus,
            expanded: openRow, pick, go:selectTab, provider: billingProvider },
          h('fieldset', { className: 'pr-settings-connection pr-settings-section', disabled: settingsUi.saving },
          h('div', { className: 'pr-settings-section-head' },
            h('label', { className: 'pr-settings-provider' },
              h('span', null, PR.tf('fx.settingsProvider')),
              h('select', { className: 'pr-select pr-select-sm', value: data.preset, onChange: selectPreset },
                CONNECTION_PRESETS.map(({ value, label }) => h('option', {
                  key: value, value,
                }, label.startsWith('fx.') ? PR.tf(label) : label)),
                h('option', { value: '' }, PR.tf('fx.settingsProviderCustom')),
              ),
            ),
          ),
          h('div', { className: 'pr-settings-endpoint' },
            h(SettingsField, { id: 'pr-settings-model', label: locale('翻译模型', 'Translation model'),
                help: PR.tf(dmx ? 'fx.settingsDmxModelNote' : 'fx.settingsModelNote') },
              h('input', {
                id: 'pr-settings-model',
                className: 'prfx-input',
                type: 'text',
                value: data.model,
                placeholder: dmx ? DMX_MODEL_EXAMPLE : DEFAULT_MODEL,
                required: dmx,
                onChange: function (event) {
                  setField('model', event.target.value);
                },
              }),
            ),
            h(SettingsField, { id: 'pr-settings-api-base', label: PR.tf('fx.settingsApiBase'), help: PR.tf('fx.settingsApiBaseNote') },
              h('input', {
                id: 'pr-settings-api-base',
                className: 'prfx-input',
                type: 'text',
                inputMode: 'url',
                value: data.apiBase,
                placeholder: DEFAULT_API_BASE,
                onChange: function (event) {
                  const apiBase = event.target.value;
                  setForm({ ...data, apiBase, preset: presetFor(apiBase) });
                },
              }),
            ),
            h(SettingsField, { id: 'pr-settings-concurrency', label: PR.tf('fx.settingsConcurrency'), help: PR.tf('fx.settingsConcurrencyNote') },
              h('input', {
                id: 'pr-settings-concurrency',
                className: 'prfx-input',
                type: 'number',
                min: 1,
                max: 8,
                step: 1,
                value: data.concurrency,
                placeholder: String(DEFAULT_CONCURRENCY),
                onChange: function (event) {
                  setField('concurrency', event.target.value);
                },
              }),
            ),
          ),
          h(SettingsField, { id: 'pr-settings-api-key', label: PR.tf('fx.settingsApiKey'), help: keyHelp },
            h(
              'div',
              { className: 'prfx-key-row' },
              h('input', {
                id: 'pr-settings-api-key',
                className: 'prfx-input prfx-key-input',
                type: showKey ? 'text' : 'password',
                autoComplete: 'off',
                spellCheck: false,
                'aria-describedby': 'pr-settings-api-key-help',
                value: apiKeyInput,
                placeholder: !endpointChanged && data.hasStoredApiKey ? PR.tf('fx.settingsApiKeyStoredPh') :
                  PR.tf(dmx ? 'fx.settingsDmxKeyPlaceholder' : 'fx.settingsApiKeyPh'),
                onChange: function (event) {
                  setApiKeyInput(event.target.value);
                  setApiKeyDirty(true);
                },
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'prfx-key-eye',
                  'data-pr-hint': showKey ? PR.tf('fx.settingsApiKeyHide') : PR.tf('fx.settingsApiKeyShow'),
                  'aria-label': showKey ? PR.tf('fx.settingsApiKeyHide') : PR.tf('fx.settingsApiKeyShow'),
                  'aria-controls': 'pr-settings-api-key',
                  onClick: function () {
                    setShowKey(function (prev) {
                      return !prev;
                    });
                  },
                },
                fx.ui.icon(showKey ? 'eyeOff' : 'eye', showKey ? '🙈' : '👁'),
              ),
              h('span', { className: 'pr-settings-key-status', 'data-configured': !endpointChanged && !apiKeyDirty && data.hasApiKey,
                'data-pr-hint': keyStatus, 'data-pr-hint-detail': sourceLabel ? PR.tf('fx.settingsKeySource', { source: sourceLabel }) : undefined,
              },
                h('span', { className: 'pr-settings-key-dot', 'aria-hidden': 'true' }),
                h('span', { className: sourceLabel ? 'pr-settings-key-state' : undefined }, keyStatus),
                sourceLabel ? h('span', { className: 'pr-settings-key-source' }, sourceLabel) : null,
              ),
              !endpointChanged && data.hasStoredApiKey
                ? fx.ui.button({ size: 'sm', variant: 'ghost', className: 'pr-settings-key-clear', disabled: settingsUi.saving, onClick: clearManualKey }, PR.tf('fx.settingsApiKeyClear'))
                : null,
            ),
            h('span', { id: 'pr-settings-api-key-help', className: 'pr-settings-sr' }, keyHelp),
          ),
          )) : null,
        ),
        h('section',{className:'pr-settings-pane',role:'tabpanel',id:'pr-settings-pane-account',
          'aria-labelledby':'pr-settings-tab-account',hidden:activeTab!=='account'},
          activeTab==='account'&&settingsUi.open&&h(PR.AccountSettings,{key:fctx.state.project?.root||'',fctx,prefs,row,go:selectTab})),
        ['keys','plugins'].map(id=>h('section',{key:id,className:'pr-settings-pane',role:'tabpanel',id:'pr-settings-pane-'+id,
          'aria-labelledby':'pr-settings-tab-'+id,hidden:activeTab!==id},
          activeTab===id && settingsUi.open && h(id==='keys'?PR.ShortcutSettings:PR.PluginSettings,{fctx,prefs}))),
        h('section', { className: 'pr-settings-pane', role: 'tabpanel', id: 'pr-settings-pane-library',
          'aria-labelledby': 'pr-settings-tab-library', hidden: activeTab !== 'library' },
          activeTab === 'library' && settingsUi.open ? h(PR.LibrarySettings, { fctx, row,go:selectTab }) : null),
        h('section', { className: 'pr-settings-pane', role: 'tabpanel',
          id: 'pr-settings-pane-updates', 'aria-labelledby': 'pr-settings-tab-updates', hidden: activeTab !== 'updates' },
          activeTab === 'updates' && settingsUi.open ? h(PR.DesktopUpdateSettings, { fctx, prefs }) : null,
        ),
        ),
      ),
    );
  }

  /* ------------------------------------------------------------------ */
  /* registration                                                        */
  /* ------------------------------------------------------------------ */

  PR.settingsFeature = {
    Button: SettingsToolbarButton,
    open: openSettings,
    close: closeSettings,
    isOpen: function () { return settingsUi.open; },
  };

  PR.cssParts.push(`
.pr-outline-styles{display:flex;gap:6px;flex-wrap:wrap}
.pr-outline-styles button{display:flex;align-items:center;gap:7px;cursor:pointer;font:inherit;border:none;border-radius:9px;padding:8px 14px;background:transparent;color:inherit}
.pr-outline-styles button[aria-pressed=true]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary)}
.pr-settings-dialog{
  --pr-setting-input-height:36px;container:pr-settings / inline-size;
  --ps-ink:var(--dsw-alias-label-primary);
  --ps-muted:color-mix(in srgb,var(--ps-ink) 65%,transparent);
  --ps-line:color-mix(in srgb,var(--ps-ink) 9%,transparent);
  --ps-fill:color-mix(in srgb,var(--ps-ink) 6%,transparent);
  --ps-focus:var(--dsw-alias-brand-primary);
  max-width:calc(100vw - 28px);max-height:calc(100vh - 46px);border-radius:16px;
}
.pr-settings-dialog .pr-modal-head{background:var(--dsw-alias-bg-overlay);border-color:var(--ps-line)}
.pr-settings-dialog .pr-modal-title{font-size:1.12em;font-weight:620;letter-spacing:-.02em}
.pr-settings-dialog .pr-modal-head{padding:14px 22px}
.pr-settings-dialog .pr-modal-head .pr-ibtn{border-radius:50%}
.pr-settings-dialog :is(.pr-settings-content,.pr-settings-nav){scrollbar-color:color-mix(in srgb,var(--ps-ink) 19%,transparent) transparent}
.pr-settings-dialog .pr-settings-content{scrollbar-gutter:stable}
.pr-settings-dialog:not(.pr-settings-solid) .pr-settings-content:not(:has(.pr-update-actions)){
  background:color-mix(in srgb,var(--dsw-alias-bg-overlay) 32%,transparent)}
.pr-settings-dialog .pr-settings-content,.pr-settings-dialog .pr-settings-nav{line-height:1.45}
.pr-settings-dialog .pr-settings-nav .pr-nav-section{font-size:.81em;font-weight:550}
.pr-settings-dialog .pr-settings-nav .pr-nav-tabs .pr-btn{border:none;box-shadow:none;min-height:40px;border-radius:12px;gap:11px}
.pr-settings-dialog .pr-settings-nav .pr-nav-tabs .pr-btn[aria-selected=true]{background:color-mix(in srgb,var(--ps-ink) 8%,transparent);color:var(--ps-ink)}
.pr-settings-dialog .pr-nav-search{box-shadow:none;min-height:38px;background:var(--ps-fill);border:1px solid transparent}
.pr-settings-dialog .pr-nav-search:focus-within{border-color:var(--ps-focus)}
.pr-settings-dialog .pr-nav-search input::placeholder{color:var(--ps-muted)}
.pr-settings-dialog .pr-setting-head>.pr-guide-link{opacity:.58}
.pr-settings-dialog .pr-setting-head:hover>.pr-guide-link,.pr-settings-dialog .pr-guide-link:focus-visible{opacity:1}
@container pr-settings (min-width:780px){
  .pr-settings-dialog .pr-settings-shell{grid-template-columns:24% minmax(0,1fr)}
  .pr-settings-dialog .pr-settings-nav{padding:19px 13px}
  .pr-settings-dialog .pr-settings-nav .pr-nav-tabs{gap:3px}
  .pr-settings-dialog .pr-settings-nav .pr-nav-tabs .pr-btn+.pr-nav-section{margin-top:22px}
}
.pr-settings-dialog .pr-modal-body{padding:0;font-size:max(15px,1em);display:flex;overflow:hidden;min-height:0}
.pr-settings-dialog .pr-modal-foot{padding:10px 19px;border-color:var(--ps-line)}
.pr-settings-shell{
  display:grid;grid-template-columns:minmax(177px,22%) minmax(0,1fr);
  height:min(670px,calc(100dvh - 152px));min-height:0;width:100%;color:var(--ps-ink)
}
.pr-settings-nav{
  padding:20px 10px;overflow:auto;min-height:0;scrollbar-width:thin;
  background:var(--dsw-alias-bg-layer-1);border-inline-end:1px solid var(--ps-line)
}
.pr-nav-search{
  display:flex;align-items:center;gap:7px;padding:0 10px;min-height:34px;border-radius:999px;
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ps-ink) 14%,transparent);color:var(--ps-muted)
}
.pr-nav-search:focus-within{box-shadow:inset 0 0 0 1.5px var(--ps-focus)}
.pr-nav-search input,.pr-nav-search button{background:transparent;padding:0;border:none;color:inherit;font:inherit}
.pr-nav-search input{min-width:0;flex:1;font-size:.92em;line-height:2;color:var(--ps-ink);outline:none}
.pr-settings-dialog .pr-nav-search input::placeholder{color:var(--ps-muted)}
.pr-nav-search button{cursor:pointer;display:grid;place-items:center;width:21px;height:21px;border-radius:50%}
.pr-nav-search button:hover{background:var(--ps-fill)}
.pr-nav-empty,.pr-nav-section{font-size:.86em;font-weight:500;color:var(--ps-muted);margin:0 10px 4px}
.pr-nav-tabs,.pr-nav-empty{margin-top:19px}
.pr-nav-tabs{display:grid;gap:2px;grid-template-columns:minmax(0,1fr)}
.pr-nav-tabs .pr-btn+.pr-nav-section{margin-top:20px}
.pr-settings-nav .pr-btn{
  justify-content:flex-start;gap:.66em;min-height:36px;padding:5px 10px;white-space:normal;
  border-radius:10px;font-size:.95em;text-align:start;font-weight:450;line-height:1.4;color:var(--ps-ink)
}
.pr-settings-nav .pr-btn svg{flex:none;width:17px;height:17px}
.pr-settings-nav .pr-btn[aria-selected="true"],.pr-settings-nav .pr-btn[aria-selected="true"]:hover{
  background:color-mix(in srgb,var(--ps-ink) 8%,transparent);color:var(--ps-ink);border-color:transparent;font-weight:550
}
.pr-settings-nav .pr-btn:not([aria-selected=true]):hover:not(:disabled){background:var(--ps-fill)}
.pr-settings-content{min-height:0;min-width:0;overflow:auto;padding:25px clamp(17px,3.5cqi,36px) 28px;scrollbar-width:thin}
.pr-settings-heading,.pr-settings-dialog .pk-head{margin-bottom:clamp(24px,4.3cqi,42px)}
.pr-settings-heading h1,.pk-head h1{margin:0;font-size:1.63em;line-height:1.25;letter-spacing:-.025em;font-weight:500}
.pr-settings-heading p,.pk-head p{line-height:1.5;margin:6px 0 0;font-size:.95em;color:var(--ps-muted)}
.pr-settings-group-title,.pk-group h2{
  margin:0;font-size:1em;line-height:1.4;font-weight:580;padding:0 0 13px
}
.pr-settings-group-title{border-bottom:1px solid var(--ps-line)}
.pr-settings-content .pr-model-group+.pr-model-group,.pr-model-row+.pr-settings-group-title{margin-top:clamp(23px,3.6cqi,34px)}
.pr-settings-dialog .pr-settings-nav .pr-btn:focus:not(:focus-visible),
.pr-settings-dialog .pr-model-trigger:focus:not(:focus-visible){outline:none;box-shadow:none}
.pr-settings-dialog .pr-billing-connections{border:0;padding:0}
.pr-settings-dialog .pr-settings-provider .pr-select{min-height:34px;padding-inline:10px}
.pr-settings-dialog .pr-settings-section-head{flex-wrap:wrap}
.pr-settings-dialog .pr-settings-provider{font-size:.92em;flex-wrap:wrap}
.pr-settings-dialog .pr-settings-model-test-head>div:first-child{flex:1 1 16em}
.pr-settings-dialog .pr-settings-model-test-head p{text-wrap:pretty}
.pr-settings-dialog .pr-settings-model-test-actions{gap:8px}
.pr-settings-dialog .pr-settings-model-test-actions .pr-btn{min-height:34px}
.pr-settings-dialog .pr-settings-footer-note,.pr-settings-dialog .pr-settings-legal{font-size:.84em;color:var(--ps-muted)}
.pr-settings-dialog .pr-settings-section-help{font-size:.86em;line-height:1.6}
.pr-settings-pane[hidden]{display:none}
.pr-settings-pane:not([hidden]){animation:pr-motion-in .18s var(--pr-ease-out)}
.pr-settings-pane>.pr-settings-section+.pr-settings-section{margin-top:23px}
.pr-settings-content>.pr-settings-section{gap:17px;align-content:start}
.pr-settings-content .pr-settings-section h2{font-size:1.02em;letter-spacing:-.01em}
.pr-settings-dialog .pr-settings-preview-row{padding:0;border:none;background:transparent;align-items:center}
.pr-settings-dialog .pr-auto-settings{margin:0;padding:0;border:0}
.pr-settings-dialog .pr-auto-settings select{height:var(--pr-setting-input-height);padding-inline:10px;
  background:color-mix(in srgb,var(--dsw-alias-bg-overlay) 62%,transparent);
  color:var(--dsw-alias-label-primary);font-size:.96em;border:1px solid var(--dsw-alias-border-l2);border-radius:10px}
.pr-settings-dialog .pr-auto-settings option{background:var(--dsw-alias-bg-overlay)}
.pr-material-row{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:.93em}
.pr-settings-dialog .pr-segments{display:flex;align-items:stretch;padding:4px;gap:3px;border-radius:14px;
  background:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);flex-wrap:wrap}
.pr-settings-dialog .pr-segments .pr-btn{flex:1;justify-content:center;padding-inline:1em;min-height:32px;border:0}
.pr-settings-dialog .pr-segments .pr-btn[aria-pressed="true"]{
  color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-overlay);font-weight:650;
  box-shadow:0 1px 4px #08264b18,0 2px 10px #08264b09}
.pr-settings-content .pr-model-group .pr-settings-preview-row{padding:14px 0;align-items:center;border-radius:0}
.pr-settings-content .pr-model-row+.pr-settings-preview-row{border-top:1px solid var(--ps-line)}
.pr-settings-preview-row h2,.pr-model-label strong,.pk-copy strong{font-weight:540;font-size:.97em;line-height:1.45;margin:0}
.pr-settings-content .pr-settings-preview-row p,.pr-model-label>span,.pk-copy p{
  font-size:.89em;line-height:1.5;color:var(--ps-muted);margin:4px 0 0
}
.pr-settings-content .pr-model-group .pr-settings-preview-row:has(button:disabled){opacity:.62}
.pr-settings-content .pr-model-group .pr-settings-preview-row:has(button:disabled) button{opacity:1}
.pr-model-group .pr-settings-preview-row>div:first-child{min-width:0}
.pr-model-body .pr-think-settings>.pr-think-line{margin-bottom:12px}
.pr-settings-dialog .pr-model-body .pr-think-settings .pr-think-line h2{font-size:.95em}
.pr-model-label strong,.pr-model-label>span{text-wrap:pretty}
.pr-model-group .pr-model-row+.pr-model-row,.pr-model-group .pr-settings-preview-row+.pr-model-row{
  border-top:1px solid var(--ps-line)
}
.pr-model-trigger,.pr-setting-static{
  display:flex;align-items:center;gap:12px;text-align:start;min-width:0;width:100%;font:inherit;
  background:transparent;color:inherit;border:0;padding:14px 0;position:relative;isolation:isolate
}
.pr-model-trigger{cursor:pointer}
.pr-setting-head{position:relative}
.pr-setting-head:has(>.pr-guide-link) .pr-model-trigger>svg{margin-inline-start:28px}
.pr-setting-head>.pr-guide-link{position:absolute;inset-inline-end:24px;top:calc(50% - 13px)}
.pr-model-trigger::before{content:"";position:absolute;inset:3px -10px;z-index:-1;border-radius:11px;transition:background .15s}
.pr-setting-static>.pr-toggle-wrap,.pr-model-trigger>svg{flex:none}
.pr-model-trigger:focus-visible{outline:2px solid var(--ps-focus);outline-offset:2px;border-radius:8px}
.pr-model-trigger:not(:disabled):hover::before{background:color-mix(in srgb,var(--ps-ink) 4%,transparent)}
.pr-model-trigger:disabled{cursor:default;opacity:.58}
.pr-model-trigger>svg{transition:transform .18s;color:var(--ps-muted);margin-inline-end:3px}
.pr-model-trigger[aria-expanded=true]>svg{transform:rotate(180deg)}
.pr-model-label{display:grid;flex:1;min-width:0;overflow-wrap:anywhere}
.pr-model-status{font-size:.92em;color:var(--ps-muted);max-width:42%;font-variant-numeric:tabular-nums;text-align:end}
.pr-model-group[data-ready=true] .pr-model-status::before{
  content:'';display:inline-block;vertical-align:.1em;width:7px;height:7px;background:var(--dsw-alias-state-success-primary);
  border-radius:50%;margin-inline-end:7px
}
.pr-model-body{padding:3px 0 20px;min-width:0}
.pr-settings-dialog :is(.pr-model-body,.pr-settings-actions,.pe-settings) .pr-btn{border-radius:10px;min-height:32px}
.pr-settings-dialog .pr-settings-actions .pr-btn,.pr-settings-dialog .pt-account .pr-model-row .pr-btn{
  border:0;border-radius:999px;corner-shape:round;padding:7px 16px;font-size:.91em;min-height:36px;font-weight:530;box-shadow:none;
  transition:background .15s,color .15s,transform .15s}
.pr-settings-dialog :is(.pr-settings-actions,.pt-account .pr-model-row) .pr-btn:not(.pr-btn-primary,.pr-btn-ghost){
  border:1px solid color-mix(in srgb,var(--ps-ink) 16%,transparent);background:transparent;color:var(--ps-ink)}
.pr-settings-dialog :is(.pr-settings-actions,.pt-account .pr-model-row) .pr-btn:not(.pr-btn-primary):hover:not(:disabled){background:var(--ps-fill)}
.pr-settings-dialog :is(.pr-settings-actions,.pt-account .pr-model-row) .pr-btn-primary{
  background:color-mix(in srgb,var(--ps-ink) 92%,var(--dsw-alias-bg-base));color:var(--dsw-alias-bg-base)}
.pr-settings-dialog :is(.pr-settings-actions,.pt-account .pr-model-row) .pr-btn:active:not(:disabled){transform:scale(.98)}
.pr-settings-dialog :is(.pr-settings-actions,.pt-account .pr-model-row) .pr-btn-primary:hover:not(:disabled){
  background:color-mix(in srgb,var(--ps-ink) 80%,var(--dsw-alias-bg-base))}
.pr-settings-dialog .pr-model-body :is(.pr-select,.pr-input,.prfx-input,.prfx-textarea,select,.prfx-key-row,.pr-settings-stepper){
  border-radius:10px;max-width:100%;min-width:0
}
.pr-settings-dialog .pr-model-body :is(.pr-settings-font-card,.pr-toggle-wrap,.pr-material-row,.pr-settings-margin-card){
  font-size:.92em
}
.pr-settings-dialog .pr-model-body :is(.pr-settings-font-label,.pr-toggle-label){font-size:1em;font-weight:450}
.pr-settings-dialog .pr-model-body .pr-settings-model-test{padding:0}
.pr-settings-dialog .pr-settings-legal a{color:inherit;text-decoration:none}
.pr-settings-dialog .pr-settings-legal a:hover{color:var(--ps-ink);text-decoration:underline}
.pr-model-body[hidden]{display:none}
.pr-model-body h2{margin:0;font-size:1em;font-weight:580;line-height:1.4}
.pr-settings-dialog .pr-model-body :is(.pr-think-models label,.pr-settings-field>label,.pr-settings-provider){font-weight:500}
.pr-settings-dialog .pt-dict-pref :is(select,input){
  flex:none;width:min(280px,100%);height:var(--pr-setting-input-height);font-size:1em;padding-inline:10px
}
.pr-settings-dialog .pt-dict-pref label{font-size:.92em}
.pr-settings-dialog .pr-model-body .pr-usage-balance-head .pr-btn{min-height:24px}
.pr-model-body .pr-settings-connection{padding:0;border:none;margin:0}
.pr-model-body .pr-settings-provider{width:100%;justify-content:space-between;color:inherit;font-weight:550}
.pr-model-body .pr-settings-provider .pr-select{width:min(280px,100%);font-weight:400}
.pr-model-body .pr-think-models{margin:6px 0}
.pr-model-body .pr-think-models select{height:38px}
.pr-model-body .pr-think-settings .pr-think-line h2{font-size:1em}

.pr-model-group .pr-settings-preview-notice{margin-bottom:12px}
.pr-settings-dialog .pr-model-body .pr-auto-settings{padding:10px 0}
.pr-settings-dialog .pr-model-body .pr-auto-settings>p{margin-bottom:16px}
.pr-settings-dialog .pr-settings-footer-note{overflow-wrap:anywhere}

@container pr-settings (max-width:740px){
  .pr-model-trigger,.pr-setting-static{gap:8px}
  .pr-settings-dialog .pr-settings-endpoint{grid-template-columns:minmax(0,1fr)}
  .pr-settings-heading h1,.pk-head h1{font-size:1.38em}
}

.pr-settings-dialog .pr-auto-role-settings,.pr-settings-dialog .pr-auto-policy-settings{
  padding:0;border:none;background:none;gap:12px}
.pr-settings-dialog .pr-auto-policy-settings{margin-top:20px}
.pr-settings-dialog .pr-auto-role-row{gap:12px}
.pr-settings-dialog .pr-auto-columns{color:var(--dsw-alias-label-secondary);margin-bottom:-6px}
.pr-settings-dialog .pr-auto-columns span{font-size:.86em;font-weight:550}
.pr-settings-dialog .pr-auto-role-row select:only-of-type{grid-column:2/-1}
.pr-settings-dialog .pr-auto-judge-model{grid-column:2/-1}
.pr-settings-dialog .pr-auto-settings>p{line-height:1.6;font-size:.92em}
.pr-settings-dialog .pr-auto-settings .pr-toggle-wrap{justify-self:end}
.pr-settings-dialog .pr-think-notice .pr-think-body p{font-size:1em;line-height:1.7}
.pr-settings-dialog .pr-think-notice{font-size:max(16px,1em)}
.pr-settings-dialog .pr-think-notice header{font-size:1.17em}
.pr-settings-dialog .pr-think-notice .pr-think-body{padding-block:10px 16px;font-size:.95em}
.pr-settings-dialog .pr-think-settings .pr-think-models select{font-size:1.05em;font-weight:400}
.pr-settings-dialog .pr-think-scope,.pr-settings-dialog .pr-think-history summary{font-size:.97em}
@container pr-settings (max-width:510px){
  .pr-settings-dialog .pr-auto-columns{display:none}
  .pr-settings-dialog .pr-auto-role-row select:only-of-type{grid-column:1/-1}
  .pr-settings-dialog .pr-auto-role-row{grid-template-columns:minmax(0,1fr) minmax(72px,.5fr)}
  .pr-settings-dialog .pr-auto-policy-settings{grid-template-columns:minmax(0,1fr) minmax(78px,.65fr)}
  .pr-settings-dialog .pr-segments .pr-btn{padding-inline:.6em;white-space:normal}
}
.pr-settings-theme-options,.pr-settings-palette{display:flex;gap:7px;flex-wrap:wrap}
.pr-settings-theme-options .pr-btn,.pr-settings-palette .pr-btn{justify-content:flex-start}
.pr-settings-skins{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.pr-settings-skin-card{
  display:grid;grid-template-columns:minmax(0,1fr);min-width:0;gap:2px;overflow:hidden;padding:4px;border-radius:15px;
  border:1px solid var(--dsw-alias-border-l2);background:transparent;color:inherit;
  font:inherit;cursor:pointer;text-align:start;
}
.pr-settings-skin-card:is(:hover,:focus-visible){border-color:var(--dsw-alias-brand-primary)}
.pr-settings-skin-card:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.pr-settings-skin-card[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}
.pr-settings-skin-preview{
  width:100%;min-width:0;height:clamp(64px,11cqi,90px);display:grid;align-content:center;justify-items:center;gap:2px;
  padding:4px;border-radius:7px;overflow:hidden;color:#174289;
  border:1px solid #53718b26;background:#fff;
}
.pr-settings-skin-card[data-skin="classic"] .pr-settings-skin-preview{
  background:
    radial-gradient(ellipse 45% 10% at 76% 57%,#ffffff9e,transparent),
    radial-gradient(ellipse 49% 15% at 21% 39%,#ffffffa1,transparent),
    linear-gradient(#97c9ee,#c8e6f9 52%,#f5f9fc 89%);
}
.pr-settings-skin-card[data-skin="ornate"] .pr-settings-skin-preview{
  background:#b7def3 url('/paperread/assets/cover/morning.webp') center 49%/cover no-repeat;color:#173e75;
}
.pr-settings-skin-writing{font:600 clamp(10px,1.24vw,15px)/1 "Allura",cursive;white-space:nowrap}
.pr-settings-skin-panels{
  width:58%;height:3px;border-radius:8px;background:#527ab154;
  box-shadow:0 5px 0 -1px #436c995c;margin:1px 0 5px;
}
.pr-settings-skin-label{
  display:flex;align-items:center;justify-content:space-between;gap:2px;padding:4px 5px 2px;
  font-size:.84em;font-weight:610;
}
.pr-settings-skin-label .pr-icon{color:var(--dsw-alias-brand-primary)}
.pr-settings-comfort{
  display:grid;gap:10px;background:var(--dsw-alias-bg-layer-1);
  border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px;
}
.pr-settings-swatch{width:17px;height:17px;border-radius:50%;background:#39302b;border:1px solid #9d8771}
.pr-settings-swatch[data-swatch="pine"]{background:#243731;border-color:#709b87}
.pr-settings-swatch[data-swatch="dusk"]{background:#27324a;border-color:#8a9ab9}
.pr-settings-warmth{display:grid;grid-template-columns:max-content minmax(0,1fr) 3em;align-items:center;gap:9px;font-size:.88em}
.pr-settings-warmth input{width:100%;accent-color:var(--dsw-alias-brand-primary)}
.pr-settings-warmth output{text-align:end;font-variant-numeric:tabular-nums}
.pr-settings-dialog :is(.pr-settings-comfort,.pr-settings-preview-row,.pr-settings-model-test,.pr-settings-preview-notice,.pr-auto-role-settings,.pr-auto-policy-settings,.lib-scope){
  background:transparent;border:0;box-shadow:none;padding-inline:0;
}
.pr-settings-section{display:grid;gap:10px;min-width:0}

.pr-settings-section h2{margin:0;font-size:.91em;font-weight:650;color:var(--dsw-alias-label-primary);line-height:1.35}
.pr-settings-section-head{display:flex;justify-content:space-between;align-items:center;gap:8px}
.pr-settings-preview-row,.pr-settings-preview-notice{
  display:flex;align-items:flex-start;gap:12px;padding:13px 14px;border:1px solid var(--dsw-alias-border-l1);
  border-radius:12px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 42%,transparent);
}
.pr-settings-preview-row{justify-content:space-between}
.pr-settings-preview-row>.pr-toggle-wrap{flex:none;margin-top:1px}
.pr-settings-preview-row p,.pr-settings-preview-notice p{
  margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:.85em;line-height:1.55;
}
.pr-settings-preview-notice{
  border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 37%,transparent);
  background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 9%,transparent);
}
.pr-settings-preview-notice>.pr-icon{flex:none;color:var(--dsw-alias-state-warn-primary);margin-top:2px}
.pr-settings-preview-notice>div{flex:1;min-width:0}
.pr-settings-preview-notice p{margin-top:0;color:var(--dsw-alias-label-primary)}
.pr-settings-preview-actions{display:flex;justify-content:flex-end;gap:7px;flex-wrap:wrap;margin-top:12px}
.pr-settings-translate-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
.pr-settings-translate-card.pr-btn{font-size:inherit;text-align:start}
.pr-settings-translate-card.pr-btn>svg{color:var(--dsw-alias-brand-primary);flex:none}
.pr-settings-translate-card.pr-btn:hover:not(:disabled){
  border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 43%,transparent);
  background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,var(--dsw-alias-bg-layer-1));
}
.pr-settings-translate-cancel{grid-column:1/-1;justify-self:end}
.pr-settings-provider{display:inline-flex;align-items:center;gap:.55em;color:var(--dsw-alias-label-secondary);font-size:.84em}
.pr-settings-provider .pr-select{font-size:1em}
.pr-settings-model-test{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:.8em .9em;
  background:var(--dsw-alias-bg-layer-1);display:grid;gap:.55em}
.pr-settings-model-test-head,.pr-settings-model-test-actions{display:flex;align-items:center;gap:.5em;flex-wrap:wrap}
.pr-settings-model-test-head{justify-content:space-between;gap:.7em 1em}
.pr-settings-model-test h3{margin:0;font:inherit;font-weight:650}
.pr-settings-model-test p{margin:.3em 0 0;font-size:.82em;color:var(--dsw-alias-label-secondary)}
.pr-settings-model-test-results{list-style:none;margin:0;padding:0;display:grid}
.pr-settings-model-test-results li{display:grid;grid-template-columns:minmax(145px,1fr) auto auto;align-items:center;gap:.55em .75em;
  padding:.5em 0;border-top:1px solid var(--dsw-alias-border-l1);font-size:.82em;overflow-wrap:anywhere}
.pr-settings-model-test-status{color:var(--dsw-alias-label-secondary)}
.pr-settings-model-test-status[data-ok="true"]{color:var(--pr-ai-applied,var(--dsw-alias-brand-primary))}
@media(max-width:680px){.pr-settings-model-test-results li{grid-template-columns:1fr;gap:.12em}}
.pr-settings-margins{display:grid;gap:7px}
.pr-settings-margin-card{
  display:grid;grid-template-columns:3em minmax(0,1fr) 5em;align-items:center;gap:10px;
  padding-block:8px;font-size:.92em;
}
.pr-settings-margin-card output{text-align:right;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.pr-settings-section-help{padding-inline:2px;color:var(--dsw-alias-label-secondary);font-size:.79em}
.pr-settings-margin-card input{
  appearance:none;width:100%;height:21px;margin:0;background:transparent;cursor:pointer;
  --pr-range-track:linear-gradient(90deg,var(--dsw-alias-brand-primary) var(--pr-range-progress),var(--dsw-alias-border-l2) var(--pr-range-progress));
}
.pr-settings-margin-card input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px;border-radius:4px}
.pr-settings-margin-card input::-webkit-slider-runnable-track{height:4px;border-radius:4px;background:var(--pr-range-track)}
.pr-settings-margin-card input::-moz-range-track{height:4px;border-radius:4px;background:var(--pr-range-track)}
.pr-settings-margin-card input::-webkit-slider-thumb{
  appearance:none;width:14px;height:14px;margin-top:-5px;border:2px solid var(--dsw-alias-bg-overlay);
  border-radius:50%;background:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary);
}
.pr-settings-margin-card input::-moz-range-thumb{
  width:10px;height:10px;border:2px solid var(--dsw-alias-bg-overlay);
  border-radius:50%;background:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary);
}
.pr-settings-fonts,.prfx-settings-switches,.pr-settings-endpoint{display:grid;gap:9px;min-width:0}
.pr-settings-fonts,.prfx-settings-switches{grid-template-columns:minmax(0,1fr);gap:2px}
.pr-settings-endpoint{grid-template-columns:minmax(0,1.15fr) minmax(0,2fr) minmax(5.7em,.6fr);gap:12px}
.pr-settings-font-card,.prfx-settings-switches>.pr-toggle-wrap{
  display:flex;align-items:center;justify-content:space-between;gap:.55em;min-width:0;
  min-height:39px;padding:5px 0;color:var(--dsw-alias-label-primary);flex-wrap:wrap
}
.pr-settings-translate-card.pr-btn{
  display:flex;align-items:center;justify-content:space-between;gap:.55em;min-width:0;min-height:44px;
  padding:5px 9px 5px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)
}
.pr-settings-font-label{font-size:.9em;font-weight:550;line-height:1.3}
.prfx-settings-switches .pr-toggle-label{order:-1;white-space:normal;line-height:1.3}
.pr-settings-dialog .prfx-fontctl{display:flex;flex:none;align-items:center;gap:4px}
.pr-settings-stepper{
  display:grid;grid-template-columns:25px minmax(3.15em,max-content) 25px;align-items:center;
  padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-overlay);
}
.pr-settings-stepper .pr-btn{min-width:0;min-height:24px;padding:0;border:0;background:transparent}
.pr-settings-stepper .pr-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.pr-settings-stepper .prfx-fontctl-value{white-space:nowrap;text-align:center;font-size:.85em;font-variant-numeric:tabular-nums}
.pr-settings-font-card .pr-ibtn{min-width:26px;min-height:26px}
.pr-settings-dialog .pr-settings-connection{gap:18px}
.pr-settings-field{min-width:0;display:grid;gap:5px}
.pr-settings-field>label{justify-self:start;font-size:.86em;font-weight:600;color:var(--dsw-alias-label-primary);line-height:1.32}
.pr-settings-field>.prfx-input,.pr-settings-field>.prfx-textarea,.pr-settings-dialog .prfx-key-row{
  min-width:0;width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);
}
.pr-settings-field>.prfx-input{height:var(--pr-setting-input-height);padding:0 10px}
.pr-settings-field>.prfx-textarea{min-height:70px;padding:8px 10px}
.pr-settings-field>:is(.prfx-input,.prfx-textarea):focus,.pr-settings-dialog .prfx-key-row:focus-within{
  outline:none;border-color:var(--dsw-alias-brand-primary);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent);
}
.pr-settings-dialog .prfx-key-row{
  height:var(--pr-setting-input-height);display:flex;align-items:center;gap:5px;padding-inline:0 5px;
  transition:border-color var(--pr-motion-control) ease-out,box-shadow var(--pr-motion-control) var(--pr-ease-out);
}
.pr-settings-dialog .prfx-key-input{
  align-self:stretch;flex:1 1 0%;min-width:0;width:0;border:0;border-radius:8px;padding:0 10px;
  font-family:var(--pr-mono);background:transparent;
}
.pr-settings-dialog .prfx-key-input::placeholder{font-family:var(--pr-sans)}
.pr-settings-dialog .prfx-key-input:focus{outline:none}
.pr-settings-dialog .prfx-key-eye{
  display:grid;place-items:center;flex:0 0 27px;width:27px;height:27px;padding:0;border:0;border-radius:6px;
  background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;
}
.pr-settings-dialog .prfx-key-eye:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.pr-settings-key-status{
  flex:none;display:inline-flex;align-items:center;gap:5px;min-height:24px;padding:0 7px;border-radius:6px;
  background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:.78em;white-space:nowrap;
}
.pr-settings-key-status[data-configured="true"] .pr-settings-key-dot{background:var(--dsw-alias-state-success-primary)}
.pr-settings-key-dot{width:5px;height:5px;border-radius:50%;background:currentColor}
.pr-settings-key-source{padding-inline-start:5px;border-inline-start:1px solid var(--dsw-alias-border-l2)}
.pr-settings-key-clear.pr-btn{min-height:26px;padding:0 .45em;font-size:.81em}
.pr-settings-footer{display:flex;width:100%;justify-content:space-between;align-items:center;gap:8px}
.pr-settings-footer-note{min-width:0;color:var(--dsw-alias-label-secondary);font-size:.77em;overflow-wrap:anywhere}
.pr-settings-legal{display:flex;gap:.65em;flex-wrap:wrap;font-size:.76em;align-items:center}
.pr-settings-legal a{text-underline-offset:.2em}
.pr-settings-actions{display:flex;gap:7px;flex:none}
.pr-settings-actions .pr-btn{min-width:56px}
.pr-settings-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@container pr-settings (max-width: 620px){
  .pr-settings-footer-note:empty{display:none}
  .pr-settings-dialog .pr-settings-footer{flex-wrap:wrap}
  .pr-settings-dialog .pr-settings-actions{margin-left:auto}
  .pr-settings-shell{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
  .pr-settings-nav{padding:7px 10px;border-inline-end:0;border-bottom:1px solid var(--ps-line);max-height:35dvh}
  .pr-nav-section{display:none}
  .pr-nav-search{margin-bottom:5px;min-height:30px}
  .pr-nav-tabs{grid-template-columns:repeat(4,minmax(0,1fr));margin:0}
  .pr-settings-content{padding-top:18px}
  .pr-settings-dialog .pr-settings-nav .pr-btn{
    justify-content:center;min-width:0;min-height:32px;padding:3px 4px;white-space:normal;
    font-size:.9em;line-height:1.3;overflow-wrap:anywhere
  }
}
@container pr-settings (max-width: 520px){
  .pr-nav-tabs{display:flex;flex-wrap:wrap;justify-content:center}
  .pr-nav-tabs .pr-btn{flex:0 0 calc((100% - 4px) / 3)}
  .pr-settings-nav .pr-btn{gap:5px}
}
@container pr-settings (max-width: 505px){
  .pr-settings-content{padding-inline:15px}
  .pr-settings-fonts,.pr-settings-endpoint,.prfx-settings-switches,.pr-settings-translate-actions{grid-template-columns:minmax(0,1fr)}
}
@container pr-settings (max-width: 370px){
  .pr-settings-nav .pr-btn svg{display:none}
  .pr-settings-key-status{padding:0 5px;gap:4px}
  .pr-settings-key-state{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .pr-settings-key-source{padding:0;border:0}
}
`);

  fx.registerFeature('settings', {
    id: 'settings',
    order: 40,
    toolbarRight: function (fctx) {
      if (fctx) fx._latest = fctx;
      return fx.guard('settings.toolbar', h(SettingsToolbarButton, { fctx: fctx, key: 'prfx-settings-button' }));
    },
    overlays: function (fctx) {
      if (fctx) fx._latest = fctx;
      return fx.guard('settings.overlays', h(SettingsModal, { fctx: fctx, key: 'prfx-settings-modal' }));
    },
  });
})();
