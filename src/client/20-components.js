/*
 * PaperThink generic UI primitives.
 *
 * Feature modules must use these instead of raw styled buttons so the whole
 * plugin shares one compact, theme-token driven look:
 *   PR.Button / PR.IconButton / PR.Spinner / PR.Modal / PR.ToastHost /
 *   PR.Select / PR.Toggle / PR.Checkbox / PR.Field / PR.Pill / PR.Icon /
 *   PR.ErrorBoundary / PR.SidebarIcon
 */
(function () {
  'use strict';

  const ICONS = {
    account: [['circle',{cx:12,cy:12,r:9.5}],['circle',{cx:12,cy:9,r:3}],['path',{d:'M5.5 19a7 7 0 0 1 13 0'}]],
    keyboard: [
      ['rect',{x:2,y:5,width:20,height:14,rx:3}],
      ['path',{d:'M6 9h.2M10 9h.2M14 9h.2M18 9h.2M6 12h.2M10 12h.2M14 12h.2M18 12h.2M8 15h8'}],
    ],
    plugins: [['path',{d:'M4 4h6a2.5 2.5 0 1 1 5 0h5v6a2.5 2.5 0 1 0 0 5v5h-6a2.5 2.5 0 1 0-5 0H4v-6a2.5 2.5 0 1 0 0-5Z'}]],
    dictionary: [
      ['path',{d:'M12 6Q8 3 2 4v14q6-1 10 2 4-3 10-2V4q-6-1-10 2v14'}],
      ['path',{d:'M4.8 14l2-6 2.1 6M5.5 12h2.7M15 9h4M15 12h3'}],
    ],
    book: [
      ['path', { d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' }],
      ['path', { d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' }],
    ],
    star: [['path',{d:'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3L7.5 14 3 9.6l6.2-.9Z'}]],
    quotes: [['path',{d:'M4 13h5v5H3v-6c0-3 1.5-5 5-6M15 13h5v5h-6v-6c0-3 1.5-5 5-6'}]],
    compactRows: [['path',{d:'M4 5h16M4 10h16M4 15h16M4 20h16'}]],
    bookOpen: [
      ['path', { d: 'M12 6C10.5 4.8 8 4 5 4v14c3 0 5.5.8 7 2 1.5-1.2 4-2 7-2V4c-3 0-5.5.8-7 2z' }],
      ['path', { d: 'M12 6v14' }],
    ],
    folder: [['path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z' }]],
    statistics: [['path', { d: 'M4.5 4.5v15h15M9 15v-4M13 15V7M17 15v-6' }]],
    clock: [
      ['circle', { cx: 12, cy: 12, r: 8.5 }],
      ['path', { d: 'M12 7.5V12l2.8 1.8' }],
    ],
    reload: [
      ['path', { d: 'M20.5 11a8.5 8.5 0 1 0-2.6 6.1' }],
      ['path', { d: 'M20.5 4.5V11H14' }],
    ],
    compare: [
      ['rect', { x: 3, y: 4, width: 7.5, height: 16, rx: 1.5 }],
      ['rect', { x: 13.5, y: 4, width: 7.5, height: 16, rx: 1.5 }],
    ],
    settings: [
      ['circle', { cx: 12, cy: 12, r: 3 }],
      ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }],
    ],
    home: [
      ['path', { d: 'M3 10.5L12 3l9 7.5' }],
      ['path', { d: 'M5 9.5V20a1 1 0 0 0 1 1h4.5v-5.5h3V21H18a1 1 0 0 0 1-1V9.5' }],
    ],
    copy: [
      ['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }],
      ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }],
    ],
    eye: [
      ['path', { d: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z' }],
      ['circle', { cx: 12, cy: 12, r: 3 }],
    ],
    eyeOff: [
      ['path', { d: 'M17.94 17.94A10.94 10.94 0 0 1 12 19c-6.5 0-10-7-10-7a18.45 18.45 0 0 1 5.06-5.94' }],
      ['path', { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19' }],
      ['path', { d: 'M14.12 14.12a3 3 0 1 1-4.24-4.24' }],
      ['path', { d: 'M2 2l20 20' }],
    ],
    export: [
      ['path', { d: 'M12 3v12' }],
      ['path', { d: 'M8 11l4 4 4-4' }],
      ['path', { d: 'M4 21h16' }],
    ],
    close: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
    chevronRight: [['path', { d: 'M9.5 6l5.5 6-5.5 6' }]],
    chevronLeft: [['path', { d: 'M14.5 6L9 12l5.5 6' }]],
    chevronDown: [['path', { d: 'M6 9.5l6 5.5 6-5.5' }]],
    translate: [
      ['path', { d: 'M3.5 5.5h9' }],
      ['path', { d: 'M8 5.5v2c0 3.8-2 6.7-4.5 8.5' }],
      ['path', { d: 'M5.5 9.5c1 2.8 3.4 5.1 6.5 6' }],
      ['path', { d: 'M12.5 20l4.2-9.5 4.3 9.5' }],
      ['path', { d: 'M14.2 16.2h5.2' }],
    ],
    annotate: [
      ['path', { d: 'M4 20l4.4-1.1L19 8.2a2.1 2.1 0 0 0-3-3L5.4 15.8 4 20z' }],
      ['path', { d: 'M14.6 6.6l2.9 2.9' }],
    ],
    review: [
      ['path', { d: 'M7 3h7l4 4v7M14 3v4h4M7 3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4M8 10h6M8 14h4' }],
      ['circle', { cx: 16.5, cy: 17, r: 3 }],
      ['path', { d: 'M18.7 19.2l2 2' }],
    ],
    info: [
      ['circle', { cx: 12, cy: 12, r: 9 }],
      ['path', { d: 'M12 11v6M12 7.8h.01' }],
    ],
    pin: [
      ['path', { d: 'M16 3l5 5-2 1-3 3v3l-2 2-3-3-6 6 6-6-3-3 2-2h3l3-3z' }],
    ],
    help: [
      ['circle', { cx: 12, cy: 12, r: 9 }],
      ['path', { d: 'M9.2 9.2a2.8 2.8 0 0 1 5.4 1c0 1.8-2.6 2.2-2.6 3.8' }],
      ['path', { d: 'M12 17.2h.01' }],
    ],
    arrowRight: [
      ['path', { d: 'M5 12h14M13 6l6 6-6 6' }],
    ],
    send: [
      ['path', { d: 'M20.5 3.5 15.2 21l-3.5-7.9L3 9.7l17.5-6.2Z' }],
      ['path', { d: 'm11.7 13.1 8.8-9.6' }],
    ],
    manuscript: [
      ['path', { d: 'M13 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8l4 4v3M14 3v5h4M8 8h2m-2 4h4m-4 4h2' }],
      ['path', { d: 'm14 18-.8 3 3-.8 5.1-5.1-2.2-2.2L14 18Z' }],
    ],
    message: [['path', { d: 'M20 11.5a7.5 7.5 0 0 1-7.5 7.5h-2l-4.5 2v-3.4A7.5 7.5 0 1 1 20 11.5Z' }]],
    warn: [
      ['path', { d: 'M12 3.2l9.3 16.6H2.7L12 3.2z' }],
      ['path', { d: 'M12 9.5v4.6M12 17.2h.01' }],
    ],
    flask: [
      ['path', { d: 'M9 3h6m-5 0v6l-5.4 8.5A2.2 2.2 0 0 0 6.5 21h11a2.2 2.2 0 0 0 1.9-3.5L14 9V3M7 14h10' }],
    ],
    check: [['path', { d: 'M4.5 12.5l4.7 4.7L19.5 6.8' }]],
    volume: [['path', { d: 'M11 5L6 9H3v6h3l5 4V5zM15 9a4 4 0 010 6m3-9a8 8 0 010 12' }]],
    volumeOff: [['path', { d: 'M11 5L6 9H3v6h3l5 4V5zm5 5 5 5m0-5-5 5' }]],
    plus: [['path', { d: 'M12 5v14M5 12h14' }]],
    trash: [['path', { d: 'M4 7h16M9.5 7V4.5h5V7M6 7l1 13.5h10L18 7' }]],
    toc: [['path', { d: 'M4 6h16M4 12h16M4 18h10' }]],
    search: [
      ['circle', { cx: 10.5, cy: 10.5, r: 6.5 }],
      ['path', { d: 'M15.5 15.5L21 21' }],
    ],
    panelClose: [
      ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 1.5 }],
      ['path', { d: 'M9 4.5v15M15.5 9.5L13 12l2.5 2.5' }],
    ],
    panelOpen: [
      ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 1.5 }],
      ['path', { d: 'M9 4.5v15M13 9.5l2.5 2.5-2.5 2.5' }],
    ],
    panelRight: [
      ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2 }],
      ['path', { d: 'M14 4.5v15M16.8 9h1M16.8 12h1' }],
    ],
    clean: [
      ['path', { d: 'M4.5 14.7 12.8 6.4a2 2 0 0 1 2.8 0l4 4a2 2 0 0 1 0 2.8l-6.3 6.3H8.5l-4-4a.6.6 0 0 1 0-.8zM9.5 10l7 7M13.3 19.5H21' }],
    ],
    file: [
      ['path', { d: 'M6 3h8l4 4v14H6V3z' }],
      ['path', { d: 'M14 3v4h4' }],
    ],
    pdfPreview: [
      ['rect', { x: 4, y: 3.5, width: 16, height: 17, rx: 2 }],
      ['path', { d: 'M8 8h8M8 12h8M8 16h5' }],
    ],
    focus: [
      ['path', { d: 'M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15' }],
      ['circle', { cx: 12, cy: 12, r: 3.2 }],
    ],
    expand: [
      ['path', { d: 'M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15' }],
    ],
    sun: [
      ['circle', { cx: 12, cy: 12, r: 4 }],
      ['path', { d: 'M12 2.5v2.5M12 19v2.5M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2.5 12H5M19 12h2.5M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8' }],
    ],
    moon: [
      ['path', { d: 'M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z' }],
    ],
    dot: [['circle', { cx: 12, cy: 12, r: 3.2, fill: 'currentColor', stroke: 'none' }]],
  };

  /**
   * Inline SVG icon. `name` from ICONS above; unknown names render a dot so a
   * typo in a feature module cannot crash the toolbar.
   */
  PR.Icon = function Icon(props) {
    const opts = props || {};
    const size = opts.size || 16;
    const glyph = ICONS[opts.name] || ICONS.dot;
    const children = glyph.map(function (entry, index) {
      const attrs = Object.assign({ key: 'g' + index }, entry[1]);
      return h(entry[0], attrs);
    });
    return h(
      'svg',
      {
        className: PR.util.cls('pr-icon', opts.className),
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': opts.title ? undefined : 'true',
        role: opts.title ? 'img' : undefined,
        'aria-label': opts.title || undefined,
        style: opts.style,
      },
      children,
    );
  };

  PR.AppIcon = function AppIcon({ size = 36, className }) {
    const url = (typeof window !== 'undefined' && window.__PAPERREAD_ICON_URL__) || '/paperread/assets/icon-192.png';
    return h('img', {
      className: PR.util.cls('pr-app-icon', className),
      src: url,
      width: size,
      height: size,
      alt: '',
      draggable: false,
    });
  };

  PR.Spinner = function Spinner(props) {
    const opts = props || {};
    const size = opts.size || 16;
    return h('span', {
      className: PR.util.cls('pr-spinner', opts.className),
      style: { width: size + 'px', height: size + 'px' },
      role: 'status',
      'aria-label': opts.label || PR.t('ui.loading'),
      'data-pr-hint': opts.label || PR.t('ui.loading'),
    });
  };

  PR.Button = function Button(props) {
    const opts = props || {};
    const variant = opts.variant || 'default';
    const size = opts.size || 'md';
    let icon = null;
    if (opts.icon) {
      icon = typeof opts.icon === 'string' ? h(PR.Icon, { name: opts.icon, size: size === 'sm' ? 17 : 18 }) : opts.icon;
    }
    const rest = {};
    Object.keys(opts).forEach(function (key) {
      if (
        ['variant', 'size', 'icon', 'iconRight', 'children', 'className', 'title', 'hintDetail', 'onClick', 'type', 'disabled'].indexOf(
          key,
        ) < 0
      ) {
        rest[key] = opts[key];
      }
    });
    if (opts.title) rest['data-pr-hint'] = opts.title;
    if (opts.hintDetail) rest['data-pr-hint-detail'] = opts.hintDetail;
    return h(
      'button',
      Object.assign(
        {
          type: opts.type || 'button',
          className: PR.util.cls('pr-btn', 'pr-btn-' + variant, 'pr-btn-' + size, opts.className),
          disabled: !!opts.disabled,
          onClick: opts.onClick,
          'aria-label': opts.title || undefined,
        },
        rest,
      ),
      icon,
      opts.children !== undefined && opts.children !== null && opts.children !== false
        ? h('span', { className: 'pr-btn-label' }, opts.children)
        : null,
      opts.iconRight
        ? typeof opts.iconRight === 'string'
          ? h(PR.Icon, { name: opts.iconRight, size: size === 'sm' ? 17 : 18 })
          : opts.iconRight
        : null,
    );
  };

  PR.IconButton = function IconButton(props) {
    const opts = props || {};
    const size = opts.size || 'md';
    const iconSize = size === 'sm' ? 16 : size === 'lg' ? 20 : 18;
    return h(
      'button',
      {
        type: 'button',
        className: PR.util.cls('pr-ibtn', 'pr-ibtn-' + (opts.variant || 'ghost'), opts.active && 'pr-active', opts.className),
        'data-pr-hint': opts.title || undefined,
        'data-pr-hint-detail': opts.hintDetail || undefined,
        'aria-label': opts.title || opts.label || undefined,
        'aria-pressed': opts.active,
        'aria-expanded': opts['aria-expanded'],
        'aria-controls': opts['aria-controls'],
        disabled: !!opts.disabled,
        onClick: opts.onClick,
      },
      typeof opts.icon === 'string' ? h(PR.Icon, { name: opts.icon, size: iconSize }) : opts.icon,
      opts.badge !== undefined && opts.badge !== null ? h('span', { className: 'pr-ibtn-badge' }, opts.badge) : null,
    );
  };

  PR.Select = function Select(props) {
    const opts = props || {};
    return h(
      'select',
      {
        className: PR.util.cls('pr-select', 'pr-select-' + (opts.size || 'sm'), opts.className),
        value: opts.value === undefined || opts.value === null ? '' : String(opts.value),
        'data-pr-hint': opts.title || undefined,
        'aria-label': opts.title || undefined,
        disabled: !!opts.disabled,
        onChange: function (event) {
          if (opts.onChange) opts.onChange(event.target.value, event);
        },
      },
      (opts.options || []).map(function (option) {
        return h('option', { key: String(option.value), value: String(option.value) }, option.label);
      }),
    );
  };

  PR.Toggle = function Toggle(props) {
    const opts = props || {};
    return h(
      'span',
      { className: PR.util.cls('pr-toggle-wrap', opts.className),
        'data-pr-hint': opts.title ? opts.label || opts.title : undefined,
        'data-pr-hint-detail': opts.label && opts.label !== opts.title ? opts.title : undefined,
      },
      h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-label': opts.label || opts.title || undefined,
          'aria-describedby': opts['aria-describedby'],
          'aria-checked': !!opts.checked,
          className: PR.util.cls('pr-toggle', opts.checked && 'pr-toggle-on'),
          disabled: !!opts.disabled,
          onClick: function () {
            if (opts.onChange) opts.onChange(!opts.checked);
          },
        },
        h('span', { className: 'pr-toggle-knob' }),
      ),
      opts.label ? h('span', { className: 'pr-toggle-label' }, opts.label) : null,
    );
  };

  PR.Checkbox = function Checkbox(props) {
    const opts = props || {};
    return h(
      'label',
      { className: PR.util.cls('pr-checkbox', opts.className), 'data-pr-hint': opts.title || undefined },
      h('input', {
        type: 'checkbox',
        checked: !!opts.checked,
        disabled: !!opts.disabled,
        onChange: function (event) {
          if (opts.onChange) opts.onChange(event.target.checked);
        },
      }),
      opts.label ? h('span', null, opts.label) : null,
    );
  };

  /**
   * Font-size stepper (round 2/3): A− / current px / A+. Clicking the value resets
   * to the default. Works for both tiers — the reader control in the toolbar and
   * the "正文字号 / 界面字号" rows in 84-settings (pass `label` there).
   */
  PR.FontSizeControl = function FontSizeControl(props) {
    const opts = props || {};
    const [readerMin, readerMax] = PR.PREF_RANGES.readerFontSize;
    const min = opts.min ?? readerMin;
    const max = opts.max ?? readerMax;
    const fallback = opts.defaultValue ?? PR.DEFAULT_PREFS.readerFontSize;
    const value = Math.round(Math.min(max, Math.max(min, Number(opts.value) || fallback)));
    const groupLabel = opts.label || opts.title || PR.t('toolbar.fontSize');
    function commit(next) {
      const clamped = Math.round(Math.min(max, Math.max(min, next)));
      if (clamped !== value && typeof opts.onChange === 'function') opts.onChange(clamped);
    }
    return h(
      'span',
      { className: PR.util.cls('pr-fontctl-wrap', opts.className) },
      opts.label ? h('span', { className: 'pr-fontctl-label' }, opts.label) : null,
      h(
        'span',
        { className: 'pr-fontctl', role: 'group', 'aria-label': groupLabel, 'data-pr-hint': groupLabel },
        h(
          'button',
          {
            type: 'button',
            className: 'pr-fontctl-btn',
            'data-pr-hint': PR.t('toolbar.fontSmaller'),
            'aria-label': PR.t('toolbar.fontSmaller'),
            disabled: value <= min,
            onClick: function () {
              commit(value - 1);
            },
          },
          'A−',
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'pr-fontctl-value',
            'data-pr-hint': PR.t('toolbar.fontReset'),
            'aria-label': PR.t('toolbar.fontReset'),
            onClick: function () {
              commit(fallback);
            },
          },
          PR.t('toolbar.fontValue', { n: value }),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'pr-fontctl-btn',
            'data-pr-hint': PR.t('toolbar.fontLarger'),
            'aria-label': PR.t('toolbar.fontLarger'),
            disabled: value >= max,
            onClick: function () {
              commit(value + 1);
            },
          },
          'A+',
        ),
      ),
    );
  };

  PR.Field = function Field(props) {
    const opts = props || {};
    return h(
      'div',
      { className: PR.util.cls('pr-field', opts.inline && 'pr-field-inline', opts.className) },
      opts.label ? h('span', { className: 'pr-field-label' }, opts.label) : null,
      h('span', { className: 'pr-field-control' }, opts.children),
      opts.hint ? h('span', { className: 'pr-field-hint' }, opts.hint) : null,
    );
  };

  /** Small status badge used by the outline / document header. */
  PR.Pill = function Pill(props) {
    const opts = props || {};
    return h(
      'span',
      { className: PR.util.cls('pr-pill', 'pr-pill-' + (opts.tone || 'muted'), opts.className), 'data-pr-hint': opts.title || undefined },
      opts.children,
    );
  };

  /** Modal dialog rendered inline (no portals); Escape and mask click close it. */
  PR.Modal = function Modal(props) {
    const opts = props || {};
    const open = !!opts.open;
    const modalRef = React.useRef(null);
    React.useEffect(
      function () {
        if (!open) return undefined;
        function handleKey(event) {
          if (event.key === 'Escape') {
            // Only the top dialog handles Escape when a settings sheet opens another dialog.
            const stack = document.querySelectorAll('.pr-modal-mask:not([data-leaving]) > .pr-modal');
            if (stack.length && stack[stack.length - 1] !== modalRef.current) return;
            event.stopPropagation();
            if (opts.onClose) opts.onClose();
          }
        }
        document.addEventListener('keydown', handleKey, true);
        return function () {
          document.removeEventListener('keydown', handleKey, true);
        };
      },
      [open, opts.onClose],
    );
    const width = opts.width || 540;
    const layer = open ? h(
      'div',
      {
        className: 'pr-modal-mask',
        onMouseDown: function (event) {
          if (opts.closeOnMask !== false && event.target === event.currentTarget && opts.onClose) opts.onClose();
        },
      },
      h(
        'div',
        {
          className: PR.util.cls('pr-modal', opts.className),
          ref: modalRef,
          style: { width: typeof width === 'number' ? width + 'px' : width },
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': opts.title || '',
          onKeyDown: opts.onKeyDown,
        },
        h('div', { className: 'pr-dialog-content' }, h(
          'div',
          { className: 'pr-modal-head' },
          h('div', { className: 'pr-modal-title' }, opts.titleIcon, opts.title || '', opts.guide && h(PR.GuideLink,{to:opts.guide})),
          opts.onClose ? h(PR.IconButton, { icon: 'close', title: PR.t('app.close'), onClick: opts.onClose }) : null,
        ),
        h('div', { className: 'pr-modal-body' }, opts.children),
        opts.footer ? h('div', { className: 'pr-modal-foot' }, opts.footer) : null),
      ),
    ) : null;
    return h(PR.DialogPresence, { layer });
  };

  PR.ToastHost = function ToastHost(props) {
    const opts = props || {};
    const toast = opts.toast;
    if (!toast) return null;
    const type = toast.type || 'info';
    const icon = type === 'error' ? 'warn' : type === 'success' ? 'check' : 'info';
    return h(
      'div',
      { className: PR.util.cls('pr-toast', 'pr-toast-' + type), role: 'status', 'aria-live': 'polite' },
      h(PR.Icon, { name: icon, size: 15 }),
      h('span', { className: 'pr-toast-msg' }, toast.message),
      h(
        'button',
        { type: 'button', className: 'pr-toast-close', 'data-pr-hint': PR.t('app.dismiss'), 'aria-label': PR.t('app.dismiss'), onClick: opts.onDismiss },
        h(PR.Icon, { name: 'close', size: 12 }),
      ),
    );
  };

  /** Zero-dependency error boundary wrapping the whole page. */
  PR.ErrorBoundary = class ErrorBoundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { error: null };
      this.handleReload = this.handleReload.bind(this);
    }
    static getDerivedStateFromError(error) {
      return { error: error || new Error('unknown render error') };
    }
    componentDidCatch(error, info) {
      PR.reportClient('render-error', 'paperread-ui-crash', {
        message: String((error && error.message) || error),
        stack: String((error && error.stack) || '').slice(0, 2400),
        componentStack: String((info && info.componentStack) || '').slice(0, 2400),
      });
    }
    handleReload() {
      try {
        window.location.reload();
      } catch (error) {
        /* ignore */
      }
    }
    render() {
      const error = this.state.error;
      if (!error) return this.props.children;
      const cssText = typeof PR.cssText === 'function' ? PR.cssText() : '';
      return h(
        'div',
        { className: 'pr-root pr-crash' },
        h('style', null, cssText),
        h(
          'div',
          { className: 'pr-crash-card' },
          h(PR.Icon, { name: 'warn', size: 30 }),
          h('h2', { className: 'pr-crash-title' }, PR.t('error.crash')),
          h('p', { className: 'pr-muted' }, PR.t('error.crashHint')),
          h('pre', { className: 'pr-crash-msg' }, String((error && error.message) || error)),
          h(PR.Button, { variant: 'primary', onClick: this.handleReload }, PR.t('error.reloadPage')),
        ),
      );
    }
  };

  /** Sidebar panel-list icon (receives { size, active } from the sidebar slot). */
  PR.SidebarIcon = function SidebarIcon(props) {
    const opts = props || {};
    const size = opts.size || 20;
    return h(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M6.5 2.5H20v19H6.5A2.5 2.5 0 0 1 4 19V5a2.5 2.5 0 0 1 2.5-2.5z' }),
      h('path', { d: 'M4 18.5A2.5 2.5 0 0 1 6.5 16H20' }),
      h('path', { d: 'M9 7.5h6M9 11h4.5' }),
    );
  };
})();
