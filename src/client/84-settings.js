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
    ['appearance', 'fx.settingsAppearance', 'sun'],
    ['reading', 'fx.settingsReadingSwitches', 'bookOpen'],
    ['connection', 'fx.settingsConnection', 'settings'],
    ['model-usage', 'modelUsage.title', 'clock'],
    ['preview', 'fx.settingsPreviewMode', 'flask'],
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
    initialTab: 'appearance',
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
    settingsUi.initialTab = SETTINGS_TABS.some(([id]) => id === tab) ? tab : 'appearance';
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
    return h('section', { className: 'pr-settings-section', 'aria-labelledby': 'pr-settings-theme-title' },
      h('h2', { id: 'pr-settings-theme-title' }, PR.tf('fx.settingsTheme')),
      h('div', { className: 'pr-settings-theme-options', role: 'group', 'aria-labelledby': 'pr-settings-theme-title' },
        [['light', 'sun'], ['dark', 'moon'], ['comfort', 'bookOpen']].map(([value, icon]) =>
          h(PR.Button, {
            key: value, size: 'sm', icon, 'aria-pressed': theme === value,
            className: theme === value ? 'pr-btn-active' : undefined, onClick: () => PR.theme.set(value),
          }, PR.tf('fx.settingsTheme.' + value)),
        ),
      ),
      h('div', { className: 'pr-settings-comfort' },
        h('div', { className: 'pr-settings-palette', role: 'group', 'aria-label': PR.tf('fx.settingsPalette') },
          PR.COMFORT_PALETTES.map((value) => h(PR.Button, {
            key: value, size: 'sm', 'aria-pressed': palette === value,
            className: palette === value ? 'pr-btn-active' : undefined,
            icon: h('span', { className: 'pr-settings-swatch', 'data-swatch': value, 'aria-hidden': true }),
            onClick: () => {
              fx.setPref(fctx, 'comfortPalette', value);
              if (theme !== 'comfort') PR.theme.set('comfort');
            },
          }, PR.tf('fx.settingsPalette.' + value))),
        ),
        theme === 'comfort' ? h('label', { className: 'pr-settings-warmth' },
          h('span', null, PR.tf('fx.settingsWarmth')),
          h('input', { type: 'range', min: 0, max: 100, step: 5, value: prefs.comfortWarmth,
            onChange: (event) => fx.setPref(fctx, 'comfortWarmth', Number(event.target.value)) }),
          h('output', null, prefs.comfortWarmth + '%'),
        ) : null,
      ),
    );
  }

  function CoverSkinSettings({ prefs, fctx }) {
    const selected = PR.coverSkin(prefs.coverSkin);
    return h('section', { className: 'pr-settings-section', 'aria-labelledby': 'pr-settings-cover-skin-title' },
      h('h2', { id: 'pr-settings-cover-skin-title' }, PR.tf('fx.settingsCoverSkin')),
      h('div', { className: 'pr-settings-skins', role: 'group', 'aria-labelledby': 'pr-settings-cover-skin-title' },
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
      ),
    );
  }

  function AnnotationDialogSettings({ prefs, fctx }) {
    const glass = prefs.annotationGlass === true;
    return h('section', { className: 'pr-settings-section', 'aria-labelledby': 'pr-settings-annotation-dialog-title' },
      h('h2', { id: 'pr-settings-annotation-dialog-title' }, PR.tf('fx.settingsAnnotationDialog')),
      h('div', { className: 'pr-settings-theme-options', role: 'group',
        'aria-labelledby': 'pr-settings-annotation-dialog-title', 'aria-describedby': 'pr-settings-annotation-dialog-help' },
        [[false, 'fx.settingsAnnotationSolid'], [true, 'fx.settingsAnnotationGlass']].map(([value, label]) => h(PR.Button, {
          key: label, size: 'sm', 'aria-pressed': glass === value,
          className: glass === value ? 'pr-btn-active' : undefined,
          onClick: () => fx.setPref(fctx, 'annotationGlass', value),
        }, PR.tf(label))),
      ),
      h('div', { id: 'pr-settings-annotation-dialog-help', className: 'pr-settings-section-help' }, PR.tf('fx.settingsAnnotationDialogHelp')),
    );
  }

  function PreviewModeSettings({ enabled, fctx }) {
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
          h('p', { id: 'pr-settings-preview-description' }, PR.tf('fx.settingsPreviewMode.description')),
        ),
        h(PR.Toggle, {
          checked: enabled, title: label, 'aria-describedby': 'pr-settings-preview-description',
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

  function SettingsModal(props) {
    var fctx = props.fctx;
    fx.useSignal('settings-ui');
    var prefs = fx.usePrefs(fctx);
    const canTranslate = PR.canTranslateDocument(fx.doc(fctx));
    const [activeTab, setActiveTab] = React.useState(settingsUi.initialTab);
    const [researchField, setResearchField] = React.useState(prefs.translationResearchField || '');
    const [billingProvider, setBillingProvider] = React.useState(null);
    const visitedTabs = React.useRef(new Set([settingsUi.initialTab]));
    function selectTab(id) {
      visitedTabs.current.add(id);
      setBillingProvider(null);
      setActiveTab(id);
    }
    const panelsRef = React.useRef(null);
    React.useLayoutEffect(() => {
      if (settingsUi.open && panelsRef.current) panelsRef.current.scrollTop = 0;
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
    const shouldLoadConnection = settingsUi.open && (activeTab === 'connection' || requestedSession === session);

    React.useEffect(() => {
      visitedTabs.current.add(settingsUi.initialTab);
      setActiveTab(settingsUi.initialTab);
      setBillingProvider(null);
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
      if (!shouldLoadConnection) {
        if (saveResearchField()) PR.translation?.clearProfileCache(fctx);
        closeSettings();
        return;
      }
      var model = String(data.model || '').trim();
      if (dmx && !model) {
        selectTab('connection');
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

      var patch = {
        model: model || DEFAULT_MODEL,
        apiBase: apiBase,
        concurrency: concurrency,
        glossary: String(data.glossary || ''),
      };
      if (apiKeyDirty) {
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
          if (endpointChanged || apiKeyDirty || (model || DEFAULT_MODEL) !== data.savedModel) {
            fx.emit('model-connection', null);
          }
          closeSettings();
          fx.toastFor(fctx, PR.tf('fx.settingsSaved'), 'success');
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
          setForm(normalized);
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
      h('div', { className: 'pr-settings-footer-note', role: 'status' }, activeTab === 'model-usage' || activeTab === 'updates' ? null : notice || PR.tf(
        activeTab === 'preview' ? 'fx.auto.settingsSaved' : 'fx.settingsSaveHint')),
      h('nav', { className: 'pr-settings-legal', 'aria-label': PR.tf('fx.settingsLegal') },
        h('a', { href: '/paperread/legal/terms', target: '_blank', rel: 'noopener' }, PR.tf('fx.settingsTerms')),
        h('a', { href: '/paperread/legal/privacy', target: '_blank', rel: 'noopener' }, PR.tf('fx.settingsPrivacy')),
      ),
      h('div', { className: 'pr-settings-actions' },
        fx.ui.button({ onClick: closeSettings, disabled: settingsUi.saving }, PR.tf('fx.settingsClose')),
        activeTab === 'model-usage' || activeTab === 'updates' ? null : fx.ui.button(
          { variant: 'primary', disabled: settingsUi.saving || settingsUi.loading, onClick: save },
          settingsUi.saving ? PR.tf('fx.settingsSaving') : PR.tf('fx.settingsSave'),
        ),
      ),
    );

    return h(
      fx.Modal,
      { open: settingsUi.open, title: PR.tf('fx.settingsTitle'), className: 'pr-settings-dialog', onClose: closeSettings, footer: footer, width: 950 },
      h(
        'div',
        { className: 'pr-settings-shell', 'data-usage': activeTab === 'model-usage' ? '' : undefined, 'data-prfx-ignore-selection': '1' },
        h('div', { className: 'pr-settings-nav', role: 'tablist', 'aria-label': PR.tf('fx.settings'),
          onKeyDown: (event) => {
            const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
            if (!step && event.key !== 'Home' && event.key !== 'End') return;
            event.preventDefault();
            const current = SETTINGS_TABS.findIndex(([id]) => id === activeTab);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? SETTINGS_TABS.length - 1 :
              (current + step + SETTINGS_TABS.length) % SETTINGS_TABS.length;
            const id = SETTINGS_TABS[next][0];
            selectTab(id);
            document.getElementById('pr-settings-tab-' + id)?.focus();
          },
        }, SETTINGS_TABS.map(([id, label, icon]) => h(PR.Button, {
          key: id, id: 'pr-settings-tab-' + id, size: 'sm', variant: 'ghost', role: 'tab', icon,
          'aria-selected': activeTab === id, 'aria-controls': 'pr-settings-pane-' + id,
          tabIndex: activeTab === id ? 0 : -1, onClick: () => selectTab(id),
        }, PR.tf(label)))),
        h('div', { className: 'pr-settings-content', ref: panelsRef },
        settingsUi.loading
          ? h('div', { className: 'prfx-row' }, fx.ui.spinner(), h('span', { className: 'prfx-muted' }, PR.tf('fx.loading')))
          : null,
        h('div', { className: 'pr-settings-pane', id: 'pr-settings-pane-appearance', role: 'tabpanel',
            'aria-labelledby': 'pr-settings-tab-appearance', hidden: activeTab !== 'appearance' },
          h(AppearanceSettings, { theme: fx.state(fctx).theme, prefs, fctx }),
          h(CoverSkinSettings, { prefs, fctx }),
          h(AnnotationDialogSettings, { prefs, fctx }),
        h('section', { className: 'pr-settings-section', 'aria-labelledby': 'pr-settings-fonts-title' },
          h('h2', { id: 'pr-settings-fonts-title', className: 'prfx-settings-section' }, PR.tf('fx.settingsFonts')),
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
        ),
        h('section', { className: 'pr-settings-section', 'aria-labelledby': 'pr-settings-margins-title' },
          h('div', { className: 'pr-settings-section-head' },
            h('h2', { id: 'pr-settings-margins-title', className: 'prfx-settings-section' }, PR.tf('fx.settingsReaderMargins')),
            fx.ui.button({ icon: 'reload', size: 'sm', variant: 'ghost', onClick: function () {
              fx.act(fctx, 'setPref', {
                readerMarginLeft: PR.DEFAULT_PREFS.readerMarginLeft,
                readerMarginRight: PR.DEFAULT_PREFS.readerMarginRight,
              });
            } }, PR.tf('fx.settingsResetMargins')),
          ),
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
          h('div', { id: 'pr-settings-margins-help', className: 'pr-settings-section-help' }, PR.tf('fx.settingsMarginsHelp')),
        ),
        ),
        h(
          'section',
          { className: 'pr-settings-section pr-settings-pane', role: 'tabpanel', id: 'pr-settings-pane-reading',
            'aria-labelledby': 'pr-settings-tab-reading', hidden: activeTab !== 'reading' },
          visitedTabs.current.has('reading') ? h(React.Fragment, null,
          h('h2', { id: 'pr-settings-reading-title', className: 'prfx-settings-section' }, PR.tf('fx.settingsReadingSwitches')),
          canTranslate ? null : h('p', { className: 'prfx-hint', role: 'status' }, PR.tf('fx.chineseTranslationOff')),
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
          ),
          canTranslate ? h(SettingsField, { id: 'pr-settings-research-field', label: PR.tf('fx.settingsResearchField'),
            help: PR.tf('fx.settingsResearchFieldHelp') },
            h('input', { type: 'text', id: 'pr-settings-research-field', className: 'prfx-input', maxLength: 200,
              value: researchField, placeholder: PR.tf('fx.settingsResearchFieldPlaceholder'), onChange: event => setResearchField(event.target.value) })) : null,
          canTranslate && PR.translation?.Actions ? h('div', { className: 'pr-settings-translate-actions' },
            h(PR.translation.Actions, { fctx }),
          ) : null,
          h('div', { className: 'pr-settings-reader-resume' },
            fx.ui.toggle({ checked: prefs.resumeReading, label: PR.t('reader.resume'), title: PR.t('reader.resumeHelp'),
              onChange: (value) => fx.setPref(fctx, 'resumeReading', value) })),
          ) : null,
        ),
        h('section', { className: 'pr-settings-section pr-settings-connection pr-settings-pane', role: 'tabpanel',
            id: 'pr-settings-pane-connection', 'aria-labelledby': 'pr-settings-tab-connection', hidden: activeTab !== 'connection' },
          visitedTabs.current.has('connection') ? h(React.Fragment, null,
          h('div', { className: 'pr-settings-section-head' },
            h('h2', { id: 'pr-settings-connection-title', className: 'prfx-settings-section' }, PR.tf('fx.settingsConnection')),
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
            h(SettingsField, { id: 'pr-settings-model', label: PR.tf('fx.settingsModel'),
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
          h(ModelResponseTest, { active: settingsUi.open && !settingsUi.loading && activeTab === 'connection', fctx,
            model: data.model.trim() || (dmx ? '' : DEFAULT_MODEL),
            connection: { apiBase: data.apiBase.trim(), ...(apiKeyDirty ? { apiKey: apiKeyInput.trim() } : {}) } }),
          canTranslate ? h(SettingsField, { id: 'pr-settings-glossary', label: PR.tf('fx.settingsGlossary'), help: PR.tf('fx.settingsGlossaryNote') },
            h('textarea', {
              id: 'pr-settings-glossary',
              className: 'prfx-textarea',
              value: data.glossary || '',
              placeholder: PR.tf('fx.settingsGlossaryPh'),
              onChange: function (event) {
                setField('glossary', event.target.value);
              },
            }),
          ) : null,
          activeTab === 'connection' && settingsUi.open ? h(PR.ModelUsageConnections, { initialProvider: billingProvider, key: session }) : null,
          ) : null,
        ),
        h('section', { className: 'pr-settings-section pr-settings-pane', role: 'tabpanel', id: 'pr-settings-pane-model-usage',
          'aria-labelledby': 'pr-settings-tab-model-usage', hidden: activeTab !== 'model-usage' },
          activeTab === 'model-usage' && settingsUi.open ? h(PR.ModelUsageSettings, { key: session,
            combined: prefs.modelUsageCombined, onCombinedChange: (value) => fx.setPref(fctx, 'modelUsageCombined', value), onConfigure: (provider) => {
            selectTab('connection');
            setBillingProvider(provider);
          } }) : null,
        ),
        h('section', { className: 'pr-settings-section pr-settings-pane', role: 'tabpanel',
          id: 'pr-settings-pane-preview', 'aria-labelledby': 'pr-settings-tab-preview', hidden: activeTab !== 'preview' },
          activeTab === 'preview' ? h(PreviewModeSettings, { key: session, enabled: prefs.previewMode === true, fctx }) : null,
          activeTab === 'preview' && settingsUi.open && prefs.previewMode ?
            h(PR.ThinkSettings, { key: 'think-' + session, fctx, prefs }) : null,
          activeTab === 'preview' && settingsUi.open ? prefs.previewMode ?
            h(PR.AutonomousWritingSettings, { key: 'auto-' + session, fctx, prefs }) :
            h('p', { className: 'pr-settings-help' }, PR.tf('fx.auto.previewOnly')) : null,
        ),
        h('section', { className: 'pr-settings-section pr-settings-pane', role: 'tabpanel',
          id: 'pr-settings-pane-updates', 'aria-labelledby': 'pr-settings-tab-updates', hidden: activeTab !== 'updates' },
          activeTab === 'updates' && settingsUi.open ? h(PR.DesktopUpdateSettings, { fctx, prefs }) : null,
        ),
        settingsUi.error ? h('div', { className: 'prfx-err', role: 'alert' }, settingsUi.error) : null,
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
.pr-settings-reader-resume{margin-top:16px}
.pr-settings-dialog{
  --pr-setting-input-height:38px;container:pr-settings / inline-size;
  max-width:calc(100vw - 28px);max-height:calc(100vh - 46px);border-radius:16px;
}
.pr-settings-dialog .pr-modal-head{padding:12px 21px;background:var(--dsw-alias-bg-overlay)}
.pr-settings-dialog .pr-modal-title{font-size:1.12em;font-weight:650;letter-spacing:-.012em}
.pr-settings-dialog .pr-modal-body{
  padding:0;font-size:1em;display:flex;overflow:hidden;min-height:0;
}
.pr-settings-dialog .pr-modal-foot{padding:10px 21px}
.pr-settings-shell{
  display:grid;grid-template-columns:10.6em minmax(0,1fr);
  height:min(520px,calc(100dvh - 166px));min-height:0;width:100%;
}
.pr-settings-shell[data-usage]{height:min(640px,calc(100dvh - 152px))}
.pr-settings-content>#pr-settings-pane-model-usage{padding-top:0;border-top:0}
.pr-settings-nav{
  display:flex;flex-direction:column;gap:5px;padding:14px 9px;
  background:var(--dsw-alias-bg-layer-1);border-inline-end:1px solid var(--dsw-alias-border-l1);
}
.pr-settings-nav .pr-btn{justify-content:flex-start;gap:.55em;min-height:36px;padding-inline:.7em;white-space:nowrap}
.pr-settings-nav .pr-btn[aria-selected="true"]{
  background:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,var(--dsw-alias-bg-layer-1));
  color:var(--dsw-alias-brand-primary);border-color:transparent;font-weight:650;
}
.pr-settings-content{min-height:0;min-width:0;overflow:auto;padding:18px 21px}
.pr-settings-pane[hidden]{display:none}
.pr-settings-pane:not([hidden]){animation:pr-motion-in .18s var(--pr-ease-out)}
.pr-settings-pane>.pr-settings-section+.pr-settings-section{margin-top:15px}
.pr-settings-theme-options,.pr-settings-palette{display:flex;gap:7px;flex-wrap:wrap}
.pr-settings-theme-options .pr-btn,.pr-settings-palette .pr-btn{justify-content:flex-start}
.pr-settings-skins{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.pr-settings-skin-card{
  display:grid;min-width:0;gap:0;overflow:hidden;padding:3px;border-radius:10px;
  border:1px solid var(--dsw-alias-border-l2);background:transparent;color:inherit;
  font:inherit;cursor:pointer;text-align:start;
}
.pr-settings-skin-card:is(:hover,:focus-visible){border-color:var(--dsw-alias-brand-primary)}
.pr-settings-skin-card:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.pr-settings-skin-card[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}
.pr-settings-skin-preview{
  aspect-ratio:2.35;max-height:81px;display:grid;align-content:center;justify-items:center;gap:2px;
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
.pr-settings-section{display:grid;gap:10px;min-width:0}
.pr-settings-section+.pr-settings-section{padding-top:15px;border-top:1px solid var(--dsw-alias-border-l1)}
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
  padding:8px 12px;border:1px solid var(--dsw-alias-border-l1);
  border-radius:9px;background:var(--dsw-alias-bg-layer-1);font-size:.85em;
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
.pr-settings-fonts{grid-template-columns:repeat(2,minmax(0,1fr))}
.prfx-settings-switches{grid-template-columns:repeat(4,minmax(0,1fr))}
.pr-settings-endpoint{grid-template-columns:minmax(0,1.15fr) minmax(0,2fr) minmax(5.7em,.6fr);gap:12px}
.pr-settings-font-card,.prfx-settings-switches>.pr-toggle-wrap,.pr-settings-translate-card.pr-btn{
  display:flex;align-items:center;justify-content:space-between;gap:.55em;min-width:0;
  min-height:44px;padding:5px 9px 5px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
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
.pr-settings-dialog .pr-settings-connection{gap:12px}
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
.pr-settings-legal a{color:var(--dsw-alias-brand-primary);text-underline-offset:.2em}
.pr-settings-actions{display:flex;gap:7px;flex:none}
.pr-settings-actions .pr-btn{min-width:56px}
.pr-settings-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@container pr-settings (max-width: 620px){
  .prfx-settings-switches{grid-template-columns:repeat(2,minmax(0,1fr))}
  .pr-settings-shell{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
  .pr-settings-nav{
    flex-direction:row;overflow:auto;border-inline-end:0;border-bottom:1px solid var(--dsw-alias-border-l1);
    padding:7px 9px;
  }
}
@container pr-settings (max-width: 505px){
  .pr-settings-content{padding-inline:15px}
  .pr-settings-fonts,.pr-settings-endpoint{grid-template-columns:minmax(0,1fr)}
}
@container pr-settings (max-width: 370px){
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
