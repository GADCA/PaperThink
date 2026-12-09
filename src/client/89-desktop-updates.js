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

  function check() {
    if (checking) return checking;
    state = { ...state, phase: 'checking' };
    fx.emit('desktop-updates', state);
    checking = PR.api.call('checkDesktopUpdate', {}, { timeout: 40000 })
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
    receive({ ...state, phase: 'downloading', received: 0 });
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
    const notice = state.upgradeNotice;
    if (!notice) return;
    dismissedNotice = notice.id;
    receive({ ...state, upgradeNotice: null });
    void PR.api.call('acknowledgeDesktopUpdate', { id: notice.id }).catch(() => {});
  }

  function UpgradeNotice({ notice }) {
    function keepFocus(event) {
      if (event.key !== 'Tab') return;
      const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
      const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
      if (event.target !== edge) return;
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }

    return h(PR.Modal, {
      open: true, title: PR.tf('updates.installed'), className: 'pr-upgrade-dialog', width: 590,
      closeOnMask: false, onClose: dismissNotice, onKeyDown: keepFocus,
      footer: h(PR.Button, { variant: 'primary', iconRight: 'arrowRight', autoFocus: true, onClick: dismissNotice },
        PR.tf('updates.welcome')),
    },
    h('div', { className: 'pr-upgrade-intro' },
      h(PR.AppIcon, { size: 54 }),
      h('h2', null, 'PaperThink ', h('span', null, displayVersion(notice.version))),
    ),
    notice.changes.length ? h('ul', { className: 'pr-upgrade-list', 'aria-label': PR.tf('updates.whatsNew') },
      notice.changes.map(({ title, detail }, index) => h('li', { key: index },
        h(PR.Icon, { name: 'check', size: 15 }),
        h('div', null, h('h3', null, title), h('p', null, detail)),
      )),
    ) : null);
  }

  function UpdateController({ fctx }) {
    const prefs = fx.usePrefs(fctx);
    fx.useSignal('desktop-updates');
    const { phase, upgradeNotice } = state;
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
        void check().then((result) => {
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
        if (automaticRestartAttempted || app?.project || app?.loading || document.visibilityState !== 'visible' ||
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

    return upgradeNotice ? h(UpgradeNotice, { key: upgradeNotice.id, notice: upgradeNotice }) : null;
  }

  function readableBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  PR.DesktopUpdateSettings = function DesktopUpdateSettings({ fctx, prefs }) {
    fx.useSignal('desktop-updates');
    const { phase, version, availableVersion, bytes, received, reusedFiles, failure, canInstall, releaseUrl } = state;
    const available = phase === 'available';
    const downloading = phase === 'downloading';
    const ready = phase === 'ready';
    const failedDownload = phase === 'error' && failure === 'download';
    const supported = !['unsupported', 'unconfigured'].includes(phase);
    const busy = phase === 'checking' || downloading || phase === 'restarting';
    return h(React.Fragment, null,
      h('div', { className: 'pr-settings-section-head' },
        h('h2', null, PR.tf('updates.title')),
        h('span', { className: 'prfx-muted' }, PR.tf('updates.version', { version: displayVersion(version || PR.version) })),
      ),
      h('label', { className: 'prfx-row' },
        h('input', { type: 'checkbox', checked: prefs.autoCheckUpdates !== false, disabled: !supported,
          onChange: (event) => fx.setPref(fctx, 'autoCheckUpdates', event.target.checked) }),
        PR.tf(canInstall === false ? 'updates.auto' : 'updates.autoDownload'),
      ),
      h('p', { className: 'pr-settings-section-help', role: 'status' },
        PR.tf('updates.' + phase, { version: displayVersion(availableVersion || version) }),
      ),
      canInstall === false ? h('p', { className: 'pr-settings-section-help' }, PR.tf('updates.manualInstall')) : null,
      (available || downloading || failedDownload) && typeof bytes === 'number' ? h('div', { className: 'pr-settings-section-help' },
        PR.tf('updates.transfer', { bytes: readableBytes(bytes), n: reusedFiles }),
      ) : null,
      downloading ? h('progress', {
        max: Math.max(1, bytes || 0), value: received || 0, 'aria-label': PR.tf('updates.downloading'),
      }) : null,
      h('div', { className: 'prfx-row' },
        h(PR.Button, { size: 'sm', icon: 'reload', disabled: !supported || busy || ready,
          onClick: () => { void check(); } }, PR.tf('updates.check')),
        ready && window.chrome?.webview?.postMessage ? h(PR.Button, { size: 'sm', variant: 'primary',
          onClick: restart }, PR.tf('updates.restart')) : null,
        canInstall !== false && (available || failedDownload) ? h(PR.Button, { size: 'sm', variant: 'primary', onClick: () => { void download(); } },
          PR.tf(failedDownload ? 'fx.retry' : 'updates.download')) : null,
        available && releaseUrl ? h('a', { href: releaseUrl, target: '_blank', rel: 'noopener noreferrer' },
          PR.tf('updates.viewRelease')) : null,
      ),
    );
  };

  PR.cssParts.push(`
.pr-root .pr-upgrade-dialog{border-radius:24px}
.pr-root .pr-upgrade-dialog .pr-modal-head,.pr-root .pr-upgrade-dialog .pr-modal-foot{padding-inline:26px}
.pr-root .pr-upgrade-dialog .pr-modal-body{padding:0}
.pr-upgrade-intro{display:flex;align-items:center;gap:16px;padding:24px 26px 22px;
  background:radial-gradient(ellipse at 9% 0%,color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent),transparent 73%)}
.pr-upgrade-intro h2{font-size:clamp(24px,2.05em,36px);line-height:1.15;letter-spacing:-.025em;margin:0;font-weight:710}
.pr-upgrade-intro h2 span{color:var(--dsw-alias-brand-primary);white-space:nowrap}
.pr-upgrade-list{list-style:none;margin:0;padding:0 26px 10px;font-size:1.08em}
.pr-upgrade-list li{display:grid;grid-template-columns:1.7em minmax(0,1fr);align-items:start;gap:12px;padding:14px 0}
.pr-upgrade-list li+li{border-top:1px solid var(--dsw-alias-border-l1)}
.pr-upgrade-list li>.pr-icon{width:1.65em;height:1.65em;padding:.28em;border-radius:50%;color:var(--dsw-alias-brand-primary);
  background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent)}
.pr-upgrade-list h3{margin:0 0 .25em;font-size:1em;line-height:1.35;font-weight:690}
.pr-upgrade-list p{margin:0;line-height:1.55;overflow-wrap:anywhere}
.pr-upgrade-dialog .pr-modal-foot .pr-btn-primary{border-radius:10px;padding-inline:16px}
`);

  fx.registerFeature('desktop-updates', {
    id: 'desktop-updates', order: 41,
    overlays: (fctx) => h(UpdateController, { fctx, key: 'desktop-update-controller' }),
  });
})();
