(function () {
  'use strict';
  const fx = PR.fx;
  const SIX_HOURS = 6 * 60 * 60 * 1000;
  const RESTART_IDLE_MS = 3000;
  let state = { phase: 'idle' };
  let checking = null;
  let startingDownload = null;
  let announcedVersion = '';
  let announcedReady = '';
  let dismissedNotice = '';
  let replay = null;
  let replayTrigger = null;
  let automaticRestartAttempted = false;

  function receive(next) {
    state = { upgradeNotice: state.upgradeNotice, ...(next?.phase ? next : { phase: 'unsupported' }) };
    if (state.upgradeNotice?.id === dismissedNotice) state.upgradeNotice = null;
    fx.emit('desktop-updates', state);
    return state;
  }

  function displayVersion(version) {
    return version ? 'V' + version.replace(/^(\d+\.\d+)\.0$/, '$1') : '';
  }

  function routeFor(prefs) {
    if (prefs.updateRoute === 'direct') return 'direct';
    if (prefs.updateRoute !== 'manual') return 'system';
    const port = String(prefs.updatePort || '');
    return /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535 ? port : null;
  }

  function check(route) {
    if (checking) return checking;
    state = { ...state, phase: 'checking' };
    fx.emit('desktop-updates', state);
    checking = PR.api.call('checkDesktopUpdate', { route }, { timeout: 80000 })
      .then(receive)
      .catch(() => receive({ ...state, phase: 'error', failure: 'check' }))
      .finally(() => { checking = null; });
    return checking;
  }

  function refresh() {
    return PR.api.call('desktopUpdateStatus', {}).then((next) => {
      if (!checking && !startingDownload && state.phase !== 'restarting') receive(next);
    }).catch(() => {});
  }

  function download() {
    if (startingDownload || state.phase === 'downloading') return startingDownload;
    receive({ ...state, phase: 'downloading', received: 0, bytesPerSecond: 0 });
    startingDownload = PR.api.call('downloadDesktopUpdate', {}).then(receive)
      .catch(() => receive({ ...state, phase: 'error', failure: 'download' }))
      .finally(() => { startingDownload = null; });
    return startingDownload;
  }

  function restart() {
    const webview = window.chrome?.webview;
    if (!webview?.postMessage || state.phase !== 'ready') return;
    receive({ ...state, phase: 'restarting' });
    try { webview.postMessage('paperthink-restart-update'); }
    catch { restartUnavailable(); }
  }

  function restartUnavailable() {
    receive({ ...state, phase: 'ready' });
    fx.toastFor(PR.getFctx(), PR.tf('updates.restartUnavailable'), 'info');
  }

  function dismissNotice() {
    if (replay) {
      replay = null;
      fx.emit('desktop-updates', state);
      replayTrigger?.focus();
      replayTrigger = null;
      return;
    }
    const notice = state.upgradeNotice;
    if (!notice) return;
    dismissedNotice = notice.id;
    receive({ ...state, upgradeNotice: null });
    void PR.api.call('acknowledgeDesktopUpdate', { id: notice.id }).catch(() => {});
  }

  function PaperNib() {
    return h('svg', { className:'pr-upgrade-art', viewBox:'0 0 284 98', 'aria-hidden':true, fill:'none' },
      h('defs', null,
        h('linearGradient', { id:'pt-nib', x1:'0%', y1:'100%', x2:'90%', y2:'0%' },
          h('stop', { stopColor:'#265afa' }), h('stop', { offset:'.52', stopColor:'#54acff' }),
          h('stop', { offset:'1', stopColor:'#70e8e2' })),
        h('linearGradient', { id:'pt-ink' },
          h('stop', { stopColor:'#5a93fe', stopOpacity:0 }), h('stop', { offset:'1', stopColor:'#3074f5' }))),
      h('path', { d:'M0 69 Q95 102 121 69 C142 41 89 35 96 60 C104 90 160 78 175 72',
        stroke:'url(#pt-ink)', strokeWidth:2, strokeLinecap:'round' }),
      h('path', { d:'M174 73 Q182 40 213 26 Q234 16 264 14 L248 34 L230 40 L243 40 Q222 63 196 63 Z', fill:'url(#pt-nib)' }),
      h('path', { d:'M174 73 Q210 42 264 14 Q220 51 196 63 Z', fill:'#2759da', opacity:.55 }),
      h('path', { d:'M174 73 Q209 42 257 18', stroke:'#f2fcff', strokeWidth:1.5 }),
      h('path', { d:'M164 14 Q165 26 176 27 Q165 28 164 40 Q163 28 152 27 Q163 26 164 14', fill:'#72caff' }),
      h('path', { d:'M247 59 Q248 67 255 68 Q248 69 247 77 Q246 69 239 68 Q246 67 247 59', fill:'#4d96fc' }));
  }

  function UpgradeNotice({ notice, reviewing }) {
    function keepFocus(event) {
      if (event.key !== 'Tab') return;
      const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
      const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
      if (event.target !== edge) return;
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }

    const groups = ['features','fixes','improvements','whatsNew'].map(group => {
      const rows = notice.changes.filter(item => (item.group || 'whatsNew') === group);
      return rows.length ? h('section', { key: group, className: 'pr-upgrade-section pr-upgrade-' + group },
        h('h3', null, PR.tf('updates.' + group)),
        h('ul', { className: 'pr-upgrade-list' }, rows.map(({title,detail}, i) =>
          h('li', { key: i }, h('strong', null, title), h('p', null, detail))))) : null;
    }).filter(Boolean);
    return h(PR.Modal, {
      open: true, title: PR.tf(reviewing ? 'updates.whatsNew' : 'updates.installed'), className: 'pr-upgrade-dialog', width: 856,
      closeOnMask: false, onClose: dismissNotice, onKeyDown: keepFocus,
      footer: h(PR.Button, { variant: 'primary', iconRight: reviewing ? undefined : 'arrowRight', autoFocus: true, onClick: dismissNotice },
        reviewing ? PR.t('app.close') : PR.tf('updates.welcome')),
    },
    h('div', { className: 'pr-upgrade-intro' },
      h(PR.AppIcon, { size: 72 }),
      h('h2', null, 'PaperThink ', h('span', { className: 'pr-upgrade-version' }, displayVersion(notice.version))),
      h(PaperNib),
    ),
    notice.changes.length ? h('div', { className:'pr-upgrade-columns' }, groups) :
      h('p', { className:'pr-upgrade-section' }, PR.tf('updates.notesMissing')));
  }

  function UpdateController({ fctx }) {
    const prefs = fx.usePrefs(fctx);
    fx.useSignal('desktop-updates');
    const { phase, upgradeNotice } = state;
    const routeRef = React.useRef(null);
    routeRef.current = routeFor(prefs);
    React.useEffect(() => {
      void refresh();
      const webview = window.chrome?.webview;
      function onMessage(event) {
        if (event.data === 'paperthink-restart-unavailable' && state.phase === 'restarting') restartUnavailable();
      }
      webview?.addEventListener('message', onMessage);
      return () => webview?.removeEventListener('message', onMessage);
    }, []);
    React.useEffect(() => {
      if (prefs.autoCheckUpdates === false) return undefined;
      let active = true;
      function poll() {
        if (['downloading', 'ready', 'restarting'].includes(state.phase)) return;
        if (!routeRef.current) return;
        void check(routeRef.current).then((result) => {
          if (!active || result.phase !== 'available') return;
          if (result.canInstall) { void download(); return; }
          if (announcedVersion === result.availableVersion) return;
          announcedVersion = result.availableVersion;
          fx.toastFor(PR.getFctx(), PR.tf('updates.notice', { version: displayVersion(announcedVersion) }), 'info');
        });
      }
      const first = window.setTimeout(poll, 4000);
      const timer = window.setInterval(poll, SIX_HOURS);
      return () => {
        active = false;
        window.clearTimeout(first);
        window.clearInterval(timer);
      };
    }, [prefs.autoCheckUpdates]);

    React.useEffect(() => {
      if (phase !== 'downloading') return undefined;
      const timer = window.setInterval(refresh, 800);
      return () => window.clearInterval(timer);
    }, [phase]);

    React.useEffect(() => {
      if (phase !== 'ready') return undefined;
      if (announcedReady !== state.availableVersion) {
        announcedReady = state.availableVersion;
        fx.toastFor(PR.getFctx(), PR.tf('updates.ready', { version: displayVersion(announcedReady) }), 'success');
      }
      if (prefs.autoCheckUpdates === false || !window.chrome?.webview?.postMessage) return undefined;
      let activityAt = Date.now();
      const markActive = () => { activityAt = Date.now(); };
      const timer = window.setInterval(() => {
        const app = fx.state(PR.getFctx());
        if (automaticRestartAttempted || PR.library?.isOpen() || app?.project || app?.loading || document.visibilityState !== 'visible' ||
            document.querySelector('[aria-modal="true"], .pr-tour-layer') || Date.now() - activityAt < RESTART_IDLE_MS) return;
        automaticRestartAttempted = true;
        restart();
      }, 700);
      window.addEventListener('pointerdown', markActive);
      window.addEventListener('keydown', markActive);
      return () => {
        window.clearInterval(timer);
        window.removeEventListener('pointerdown', markActive);
        window.removeEventListener('keydown', markActive);
      };
    }, [phase, prefs.autoCheckUpdates]);

    const notice = replay || upgradeNotice;
    return notice ? h(UpgradeNotice, { key: notice.id || 'replay', notice, reviewing: !!replay }) : null;
  }

  function readableBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  PR.DesktopUpdateSettings = function DesktopUpdateSettings({ fctx, prefs }) {
    fx.useSignal('desktop-updates');
    const [reading, setReading] = React.useState(false);
    async function review(event) {
      const trigger = event.currentTarget;
      setReading(true);
      try {
        const notes = await PR.api.call('desktopReleaseNotes', {});
        if (!trigger.isConnected) return;
        if (!notes?.changes?.length) throw new Error('Missing notes');
        replayTrigger = trigger;
        replay = notes;
        fx.emit('desktop-updates', state);
      } catch {
        fx.toastFor(fctx, PR.tf('updates.notesMissing'), 'error');
      } finally { setReading(false); }
    }
    const { phase, version, availableVersion, bytes, received, bytesPerSecond, failure, canInstall, releaseUrl } = state;
    const available = phase === 'available';
    const downloading = phase === 'downloading';
    const downloaded = Math.min(bytes, Math.max(0, received || 0));
    const verifying = downloading && downloaded === bytes;
    const ready = phase === 'ready';
    const failedDownload = phase === 'error' && failure === 'download';
    const supported = !['unsupported', 'unconfigured'].includes(phase);
    const busy = phase === 'checking' || downloading || phase === 'restarting';
    const autoLabel = PR.tf(canInstall === false ? 'updates.auto' : 'updates.autoDownload');
    const autoId = 'pr-update-policy';
    const route = routeFor(prefs);
    const mode = prefs.updateRoute || 'system';
    function changeRoute(key, value) {
      fx.setPref(fctx, key, value);
      if (!busy && !ready) receive({ phase:'idle', version, canInstall });
    }
    return h('div', { className: 'pr-update-page' },
      h('div', { className:'pr-update-brand' },
        h('div', { className:'pr-update-emblem' }, h(PR.AppIcon, { size: 118 })),
        h('h2', null, 'PaperThink ', h('span', { className:'pr-upgrade-version' }, displayVersion(version || PR.version))),
        h('button', { type:'button', className:'pr-update-notes', disabled:reading, onClick:review },
          PR.tf('updates.review'), h(PR.Icon, { name:'chevronRight', size:16 }))),
      h('div', { className:'pr-update-check' },
        h('div', { className:'pr-update-status' },
          h('strong', { role:'status' }, PR.tf('updates.' + (verifying ? 'verifying' : phase === 'error' && !failedDownload ? 'checkFailed' : phase), { version: displayVersion(availableVersion || version) })),
          phase === 'error' && state.reason && h('small', null, PR.tf('updates.reason.' + state.reason)),
          (available || failedDownload) && Number.isFinite(bytes) &&
            h('small', null, PR.tf('updates.transfer', { bytes: readableBytes(bytes) })),
          downloading && bytes > 0 && h('div', { className:'pr-update-progress' },
            h('div', { className:'pr-update-track', role:'progressbar', 'aria-label': PR.tf('updates.downloading'),
              'aria-valuemin':0, 'aria-valuemax':bytes, 'aria-valuenow':downloaded,
              'aria-valuetext':readableBytes(downloaded) + ' / ' + readableBytes(bytes) },
              h('div', { className:'pr-update-fill', 'data-moving':!verifying && bytesPerSecond > 0,
                style:{ width: (downloaded / bytes * 100) + '%' } })),
            h('span', null, readableBytes(downloaded) + ' / ' + readableBytes(bytes)),
            !verifying && h('span', { title: PR.tf('updates.speed') }, readableBytes(bytesPerSecond || 0) + '/s'))),
        h('div', { className:'pr-update-actions' },
          !ready && !downloading && !failedDownload && !available && h(PR.Button, { variant:'primary', icon:'reload',
            disabled: !supported || busy || !route, onClick: () => { void check(route); } }, PR.tf('updates.check')),
          ready && window.chrome?.webview?.postMessage && h(PR.Button, { variant:'primary', onClick:restart }, PR.tf('updates.restart')),
          canInstall !== false && (available || failedDownload) && h(PR.Button, { variant:'primary', onClick: () => { void download(); } },
            PR.tf(failedDownload ? 'fx.retry' : 'updates.download')),
          available && releaseUrl && h('a', { href:releaseUrl, target:'_blank', rel:'noopener noreferrer' }, PR.tf('updates.viewRelease')))),
      h('div', { className:'pr-update-options' },
      h('div', { className:'pr-update-policy' },
        h('div', null, h('strong', null, autoLabel), h('small', { id:autoId },
          PR.tf(canInstall === false ? 'updates.manualInstall' : 'updates.autoDetail'))),
        h(PR.Toggle, { checked:prefs.autoCheckUpdates !== false, disabled:!supported, title:autoLabel, 'aria-describedby':autoId,
          onChange: value => fx.setPref(fctx, 'autoCheckUpdates', value) })),
      supported && h('div', { className:'pr-update-network' },
        h('div', { className:'pr-update-policy' },
          h('label', { htmlFor:'pr-update-route' }, h('strong', null, PR.tf('updates.proxy'))),
          h('select', { id:'pr-update-route', value:mode, disabled:busy,
            onChange:e => changeRoute('updateRoute', e.target.value) },
            ['system','direct','manual'].map(key => h('option', {key, value:key}, PR.tf('updates.route.' + key))))),
        mode === 'manual' && h('label', { className:'pr-update-port' },
          h('span', null, 'http://127.0.0.1 :'),
          h('input', { inputMode:'numeric', maxLength:5, disabled:busy, value:prefs.updatePort || '',
            placeholder:PR.tf('updates.port'), 'aria-label':PR.tf('updates.port'), 'aria-invalid':!route,
            onChange:e => changeRoute('updatePort', e.target.value.replace(/\D/g,'').slice(0,5)) })),
        !route && h('small', {role:'status'}, PR.tf('updates.invalidPort')))));

  };

  PR.cssParts.push(`
.pr-update-page,.pr-root .pr-upgrade-dialog{
  --pt-brand:var(--dsw-alias-brand-primary,#3074f5);--pt-tint:#edf4ff;--pt-subtle:#f5f7fa;
  --pt-ink:#101828;--pt-detail:#38475b;--pt-paper:#fff;--pt-button-fg:#fff;
}
body[data-ds-dark-theme] .pr-root :is(.pr-update-page,.pr-upgrade-dialog),
.pr-root:has(.pr-landing[data-cover-dim]) :is(.pr-update-page,.pr-upgrade-dialog){
  --pt-brand:#96c3ff;--pt-tint:#213858;--pt-subtle:#202f45;--pt-paper:#152136;
  --pt-ink:#f5f9ff;--pt-detail:#d3def2;--pt-button-fg:#102742;
}
#pr-settings-pane-updates:not([hidden]){display:grid;min-height:100%;align-items:center}
.pr-update-page{display:grid;grid-template-columns:minmax(0,1fr);justify-items:center;gap:clamp(22px,4vh,36px);
  width:100%;padding:20px 0;color:var(--pt-ink);--pt-link:#1156ce;--pt-light:#ffffff82}
.pr-update-brand{display:flex;flex-direction:column;align-items:center;text-align:center;position:relative;isolation:isolate;width:100%}
.pr-update-brand::before{content:"";position:absolute;inset:-20px 0 15%;z-index:-1;pointer-events:none;
  background:radial-gradient(ellipse 48% 48% at 50% 49%,var(--pt-light),transparent),
    radial-gradient(ellipse 34% 39% at 42% 41%,#4fdafe29,transparent),
    radial-gradient(ellipse 31% 45% at 59% 47%,#6984ff24,transparent)}
.pr-update-emblem{position:relative;display:grid;place-items:center;margin:4px 0 15px}
.pr-update-emblem::before{content:'';position:absolute;inset:-4px;border-radius:50%;z-index:-1;
  background:linear-gradient(155deg,var(--pt-light),transparent 68%);
  box-shadow:inset 0 1px 1px var(--pt-light),0 10px 24px #2777e410}
.pr-root .pr-update-notes{display:inline-flex;align-items:center;gap:3px;background:none;border:0;border-radius:12px;
  color:var(--pt-link);font:inherit;font-weight:600;cursor:pointer;padding:5px 9px;margin-top:9px}
.pr-root .pr-update-notes:hover{background:var(--pt-light)}
.pr-update-notes svg{transition:transform .18s}
.pr-update-notes:hover svg{transform:translateX(2px)}
.pr-root .pr-update-brand h2,.pr-upgrade-intro h2{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;
  gap:4px .3em;margin:0;color:var(--pt-ink);font-size:clamp(30px,2.35em,40px);line-height:1.18;letter-spacing:-.04em;font-weight:740}
.pr-root .pr-upgrade-version{color:var(--pt-brand);white-space:nowrap;letter-spacing:-.03em}
.pr-update-brand .pr-upgrade-version{text-shadow:0 1px 8px var(--pt-light)}
.pr-update-check{display:grid;justify-items:center;gap:14px;text-align:center;width:100%}
.pr-update-status{width:100%;min-width:0}
.pr-update-status strong{font-size:1.08em;font-weight:520}
.pr-update-page small{display:block;margin-top:5px;font-size:.93em;line-height:1.5;opacity:.8}
.pr-update-progress{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:9px 12px;
  width:min(100%,390px);margin:16px auto 0;color:var(--pt-detail);font-size:.93em;font-variant-numeric:tabular-nums;text-align:left}
.pr-update-progress span[title]{color:var(--pt-link);font-weight:600}
.pr-update-track{width:100%;height:9px;border-radius:12px;background:color-mix(in srgb,var(--pt-brand) 13%,transparent);
  box-shadow:inset 0 1px 2px #0c40821a,0 1px 0 #ffffff40}
.pr-update-fill{height:100%;position:relative;overflow:hidden;border-radius:inherit;
  background:linear-gradient(95deg,#385ff7,#278aff 68%,#37c6f6);transition:width .62s cubic-bezier(.25,.65,.4,1);
  box-shadow:inset 0 1px 1px #ffffff50,0 2px 7px #1689ff38}
.pr-update-fill[data-moving=true]::after{content:'';position:absolute;inset:0;width:55%;
  background:linear-gradient(105deg,transparent,#fff7,transparent);animation:pr-download-flow 1.9s ease-in-out infinite}
@keyframes pr-download-flow{from{transform:translateX(-105%)}to{transform:translateX(190%)}}
@media(prefers-reduced-motion:reduce){
  .pr-update-fill{transition:none}
  .pr-update-fill[data-moving=true]::after{animation:none;display:none}
}
@media(forced-colors:active){.pr-update-track{outline:1px solid CanvasText}.pr-update-fill{background:Highlight;forced-color-adjust:none}}
.pr-update-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:14px}
.pr-update-actions:empty{display:none}
.pr-update-options{width:min(100%,390px);text-align:start}
.pr-update-network{margin-top:16px}
.pr-update-network .pr-update-policy{margin-top:0}
.pr-update-network :is(input,select){border:1px solid color-mix(in srgb,currentColor 16%,transparent);
  background:color-mix(in srgb,var(--pt-subtle) 65%,transparent);color:var(--pt-ink);font:inherit;border-radius:10px;padding:6px 10px}
.pr-update-network option{background:var(--pt-subtle);color:var(--pt-ink)}
.pr-update-port{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:10px;font-variant-numeric:tabular-nums}
.pr-update-port input{width:6em}
.pr-update-policy{display:flex;align-items:center;justify-content:space-between;gap:20px;width:min(100%,390px);
  margin-top:clamp(8px,2vh,20px);text-align:start}
.pr-update-policy strong{font-weight:620;font-size:1.06em}
.pr-update-policy .pr-toggle-wrap{flex:none}
.pr-update-policy small{color:var(--pt-detail);opacity:1;text-wrap:pretty}
.pr-root .pr-upgrade-dialog{--pr-dialog-ink:var(--pt-ink);--pt-inset:clamp(20px,4vw,40px);border-radius:26px;
  --pt-accent:#0b887c;--pt-wave:#459dff26}
body[data-ds-dark-theme] .pr-root .pr-update-page,.pr-root:has(.pr-landing[data-cover-dim]) .pr-update-page{
  --pt-light:#85bdff27;--pt-link:#b6d9ff}
body[data-ds-dark-theme] .pr-root .pr-upgrade-dialog,.pr-root:has(.pr-landing[data-cover-dim]) .pr-upgrade-dialog{
  --pt-accent:#65deca;--pt-wave:#579eff38}
.pr-root .pr-upgrade-dialog .pr-dialog-content{
  background:radial-gradient(ellipse 75% 50% at 90% -8%,var(--pt-wave),transparent),var(--pt-paper);color:var(--pt-ink)}
.pr-root .pr-upgrade-dialog :is(.pr-modal-head,.pr-modal-foot){padding-inline:var(--pt-inset);border:0;background:none}
.pr-root .pr-upgrade-dialog .pr-modal-head{padding-block:16px 0}
.pr-upgrade-dialog .pr-modal-title{color:var(--pt-detail);font-size:1.04em}
.pr-root .pr-upgrade-dialog .pr-modal-body{padding:0 var(--pt-inset);font-size:max(15px,1em)}
.pr-upgrade-intro{display:flex;align-items:center;gap:12px;padding:6px 0 23px;position:relative;isolation:isolate}
.pr-upgrade-intro h2{justify-content:flex-start;font-size:clamp(31px,2.45em,42px)}
.pr-upgrade-art{width:32%;max-width:268px;margin-left:auto;flex:none}
.pr-upgrade-columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:32px 6%;padding:0 0 18px}
.pr-upgrade-section{min-width:0;--section-color:var(--pt-brand)}
.pr-upgrade-fixes{--section-color:var(--pt-accent)}
.pr-root .pr-upgrade-section h3{color:var(--section-color);font-size:1.55em;line-height:1.32;margin:0 0 21px;letter-spacing:.015em;font-weight:720}
.pr-upgrade-list{list-style:none;margin:0;padding:0;display:grid;gap:20px}
.pr-upgrade-list strong{display:block;font-size:1.12em;font-weight:670;line-height:1.42;letter-spacing:.005em}
.pr-upgrade-list p{margin:5px 0 0;color:var(--pt-detail);line-height:1.63;overflow-wrap:anywhere;font-size:1em;text-wrap:pretty}
.pr-root .pr-upgrade-dialog .pr-modal-foot{padding-block:10px 24px}
.pr-root :is(.pr-upgrade-dialog .pr-modal-foot,.pr-settings-dialog .pr-update-page) .pr-btn-primary{
  border-radius:14px;padding:0 24px;min-height:40px;font-size:max(15px,1em);font-weight:580;
  color:var(--pt-button-fg);background:var(--pt-brand);border-color:var(--pt-brand);box-shadow:0 4px 12px #2573ef21}
.pr-root :is(.pr-upgrade-dialog .pr-modal-foot,.pr-update-page) .pr-btn-primary:hover:not(:disabled){opacity:1;box-shadow:0 5px 15px #2573ef48}
.pr-root .pr-settings-dialog .pr-update-actions .pr-btn-primary{min-width:10em;min-height:43px;border-radius:30px}
@media(max-width:760px){
  .pr-upgrade-art{display:none}
  .pr-upgrade-intro h2{font-size:clamp(23px,5vw,31px)}
  .pr-upgrade-intro{gap:6px;padding-bottom:18px}
  .pr-update-page{gap:17px;padding-block:4px}
  .pr-update-brand::before{inset:-10px 0}
  .pr-upgrade-list{gap:14px}
  .pr-root .pr-upgrade-section h3{margin-bottom:14px}
}
`);

  fx.registerFeature('desktop-updates', {
    id: 'desktop-updates', order: 41,
    overlays: (fctx) => h(UpdateController, { fctx, key: 'desktop-update-controller' }),
  });
})();
