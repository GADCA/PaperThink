(function () {
  'use strict';
  const fx = PR.fx;
  const SIX_HOURS = 6 * 60 * 60 * 1000;
  let state = { phase: 'idle' };
  let checking = null;
  let announcedVersion = '';

  function receive(next) {
    state = next?.phase ? next : { phase: 'unsupported' };
    fx.emit('desktop-updates', state);
    return state;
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
      if (!checking) receive(next);
    }).catch(() => {});
  }

  function download() {
    receive({ ...state, phase: 'downloading', received: 0 });
    return PR.api.call('downloadDesktopUpdate', {}).then(receive)
      .catch(() => receive({ ...state, phase: 'error', failure: 'download' }));
  }

  function UpdateController({ fctx }) {
    const prefs = fx.usePrefs(fctx);
    React.useEffect(() => {
      if (prefs.autoCheckUpdates === false) return undefined;
      let active = true;
      function poll() {
        if (state.phase === 'downloading') return;
        void check().then((result) => {
          if (!active || result.phase !== 'available' || announcedVersion === result.availableVersion) return;
          announcedVersion = result.availableVersion;
          fx.toastFor(PR.getFctx(), PR.tf('updates.notice', { version: announcedVersion }), 'info');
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
    return null;
  }

  function readableBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  PR.DesktopUpdateSettings = function DesktopUpdateSettings({ fctx, prefs }) {
    fx.useSignal('desktop-updates');
    const { phase, version, availableVersion, bytes, received, reusedFiles, failure, canInstall, releaseUrl } = state;
    React.useEffect(() => { void refresh(); }, []);
    React.useEffect(() => {
      if (phase !== 'downloading') return undefined;
      const timer = window.setInterval(refresh, 800);
      return () => window.clearInterval(timer);
    }, [phase]);

    const available = phase === 'available';
    const downloading = phase === 'downloading';
    const failedDownload = phase === 'error' && failure === 'download';
    const supported = !['unsupported', 'unconfigured'].includes(phase);
    const busy = phase === 'checking' || downloading;
    return h(React.Fragment, null,
      h('div', { className: 'pr-settings-section-head' },
        h('h2', null, PR.tf('updates.title')),
        h('span', { className: 'prfx-muted' }, PR.tf('updates.version', { version: version || PR.version })),
      ),
      h('label', { className: 'prfx-row' },
        h('input', { type: 'checkbox', checked: prefs.autoCheckUpdates !== false, disabled: !supported,
          onChange: (event) => fx.setPref(fctx, 'autoCheckUpdates', event.target.checked) }),
        PR.tf('updates.auto'),
      ),
      h('p', { className: 'pr-settings-section-help', role: 'status' },
        PR.tf('updates.' + phase, { version: availableVersion || version || '' }),
      ),
      canInstall === false ? h('p', { className: 'pr-settings-section-help' }, PR.tf('updates.manualInstall')) : null,
      (available || downloading || failedDownload) && typeof bytes === 'number' ? h('div', { className: 'pr-settings-section-help' },
        PR.tf('updates.transfer', { bytes: readableBytes(bytes), n: reusedFiles }),
      ) : null,
      downloading ? h('progress', {
        max: Math.max(1, bytes || 0), value: received || 0, 'aria-label': PR.tf('updates.downloading'),
      }) : null,
      h('div', { className: 'prfx-row' },
        h(PR.Button, { size: 'sm', icon: 'reload', disabled: !supported || busy || phase === 'ready',
          onClick: () => { void check(); } }, PR.tf('updates.check')),
        canInstall !== false && (available || failedDownload) ? h(PR.Button, { size: 'sm', variant: 'primary', onClick: () => { void download(); } },
          PR.tf(failedDownload ? 'fx.retry' : 'updates.download')) : null,
        available && releaseUrl ? h('a', { href: releaseUrl, target: '_blank', rel: 'noopener noreferrer' },
          PR.tf('updates.viewRelease')) : null,
      ),
    );
  };

  fx.registerFeature('desktop-updates', {
    id: 'desktop-updates', order: 41,
    overlays: (fctx) => h(UpdateController, { fctx, key: 'desktop-update-controller' }),
  });
})();
