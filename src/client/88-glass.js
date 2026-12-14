/*
 * Atrium's glass shader informs the material: a rounded rim displaces the
 * backdrop more than the face. Here the browser compositor provides whose
 * pixels to sample, and the SVG filter supplies only the optical offset.
 */
(function () {
  const homePanels = '.pr-landing-openbar,.pr-recent-list';
  const annotationDialog = '.prfx-anno-dialog:where([data-annotation-glass])';
  const dialogs = '.pr-modal:where(:not(.pr-settings-solid)),.prfx-modal,' + annotationDialog;
  const coverLayers = '.pr-modal-mask,.prfx-modal-backdrop';
  const modalLayers = coverLayers + ',.prfx-anno-overlay:where(:has(> ' + annotationDialog + '))';
  const coveredLanding = `.pr-root:has(:is(${coverLayers})) .pr-landing`;
  const nightCoverLayers = `.pr-root:has(.pr-landing[data-cover-dim]) :is(${coverLayers})`;
  const scrollPanels = '.pr-chat-model-levels,.pr-chat-history-list';
  const hints = '.pr-hint:where(:not([data-reference-popup]),[data-reference-glass])';
  const floating = [
    '.pr-help-options', '.pr-ctxmenu', '.prfx-ctxmenu', '.prfx-selpop',
    '.pr-chat-model-list', scrollPanels, '.pr-tour-card',
    hints, '.prfx-stats-pop', '.prfx-sent-review-tip',
    '.pr-toast', '.prfx-toast', '.prfx-anno-stash-tab', '.prfx-wordcount',
  ].join(',');
  const surfaces = [homePanels, dialogs, floating].join(',');
  const frames = [surfaces, '.pr-settings-solid,.prfx-anno-dialog,.pr-think-notice,.pr-hint'].join(',');

  PR.cssParts.push(`
.pr-root{
  --pr-glass-surface:color-mix(in srgb,var(--dsw-alias-bg-overlay),#a4c3d3 30%);
  --pr-glass-border:#3c58732e;--pr-glass-specular:#edf7ff86;--pr-glass-return:#486d9020;
  --pr-glass-glow:#e9f8ff44;--pr-glass-under:#7496b521;
  --pr-glass-shadow:#1b344038;--pr-glass-contact:#10193126;
  --pr-glass-scrim:#23394d40;
}
body[data-ds-dark-theme] .pr-root,.pr-landing[data-cover-dim],${nightCoverLayers}{
  --pr-glass-surface:var(--dsw-alias-bg-overlay);
  --pr-glass-border:#7898bd29;--pr-glass-specular:#7ba6cd54;--pr-glass-return:#070f2259;
  --pr-glass-glow:#7db6eb1c;--pr-glass-under:#02091b32;
  --pr-glass-shadow:#030a1a7d;--pr-glass-contact:#01051055;
  --pr-glass-scrim:#040c1952;
}
.pr-landing:not([data-cover-dim]){
  --pr-glass-border:#2c57842b;--pr-glass-specular:#eef6ff87;--pr-glass-return:#5b78aa36;
  --pr-glass-glow:#f4f6f831;--pr-glass-under:#798dbd1b;
  --pr-glass-shadow:#2034723a;--pr-glass-contact:#1a284b21;
}
.pr-root .pr-landing{--pr-glass-surface:var(--dsw-alias-bg-overlay)}
.pr-root:has(.pr-landing[data-cover-dim]):not([data-comfort]) :is(${coverLayers}){
  --dsw-alias-bg-base:#122841;
  --dsw-alias-bg-layer-1:#1a324e;
  --dsw-alias-bg-layer-2:#253e5c;
  --dsw-alias-bg-overlay:#132842;
  --dsw-alias-border-l1:#9cb4d72b;
  --dsw-alias-border-l2:#97afd750;
  --dsw-alias-label-primary:#f0f5ff;
  --dsw-alias-label-secondary:#c4d4e9;
  --dsw-alias-label-primary-foreground:#102236;
  --dsw-alias-brand-primary:#91bdff;
  --dsw-alias-state-error-primary:#ffacac;
  --dsw-alias-state-success-primary:#98dbba;
  color:var(--dsw-alias-label-primary);
  color-scheme:dark;
}
.pr-root :is(${surfaces}){
  --pr-glass-tint:57%;
  --pr-glass-blur:8px;
  --pr-glass-bevel:13;
  --pr-glass-shift:12;
  --pr-glass-warp: ;
  --pr-glass-rim:linear-gradient(145deg,var(--pr-glass-specular),transparent 35%,transparent 71%,var(--pr-glass-return));
  --pr-glass-face:color-mix(in srgb,var(--pr-glass-surface) var(--pr-glass-tint),transparent);
  isolation:isolate;border-color:var(--pr-glass-border);
  border-radius:16px;
  background:var(--pr-glass-surface);
  box-shadow:0 3px 6px -3px var(--pr-glass-contact),0 14px 38px -10px var(--pr-glass-shadow);
}
.pr-root :is(${dialogs},.pr-chat-model-list,.prfx-toast){position:relative}
.pr-root :is(${dialogs}){
  --pr-glass-tint:47%;--pr-glass-blur:10px;
  --pr-glass-bevel:18;--pr-glass-shift:15;
  --pr-dialog-frame-start:1;
  border-radius:23px;
  background:none;box-shadow:none;border-color:transparent;
}
.pr-root :is(${dialogs})::after{
  border-color:var(--pr-glass-border);background:var(--pr-glass-surface);
  box-shadow:0 5px 12px -8px var(--pr-glass-contact),0 17px 42px -14px var(--pr-glass-shadow);
}
.pr-root:has(.pr-landing) :is(.pr-modal,.prfx-modal){--pr-glass-tint:34%;--pr-glass-blur:7px}
${nightCoverLayers} :is(.pr-modal,.prfx-modal){
  --pr-glass-tint:45%;--pr-glass-blur:7px;
  --pr-glass-rim:linear-gradient(213deg,var(--pr-glass-specular),transparent 35%,transparent 74%,var(--pr-glass-return));
}
.pr-root :is(${homePanels}){
  --pr-home-frame-radius:21px;
  border-width:0;box-shadow:0 12px 34px -14px #1a51aa33;
  --pr-glass-tint:13%;--pr-glass-blur:2.6px;
  --pr-glass-bevel:17;--pr-glass-shift:19;
  border-radius:var(--pr-home-frame-radius);
}
.pr-root .pr-landing[data-cover-dim] :is(${homePanels}){
  --pr-glass-tint:26%;
  --pr-glass-rim:linear-gradient(213deg,var(--pr-glass-specular),transparent 35%,transparent 73%,var(--pr-glass-return));
}
.pr-root :is(${hints},.prfx-sent-review-tip,.pr-toast,.prfx-toast){
  --pr-glass-tint:71%;--pr-glass-bevel:8;--pr-glass-shift:8;
  border-radius:12px;
}
.pr-root .prfx-anno-stash-tab{border-radius:16px 0 0 16px}
.pr-root .prfx-wordcount{--pr-glass-tint:78%;--pr-glass-bevel:6;--pr-glass-shift:6;border-radius:999px}
.pr-root :is(.pr-toast-error,.prfx-toast-error){border-color:var(--dsw-alias-state-error-primary)}
.pr-root :is(.pr-toast-ok,.prfx-toast-ok){border-color:var(--dsw-alias-state-success-primary)}
.pr-root .pr-landing-openbar:focus-within{border-color:var(--dsw-alias-brand-primary)}
.pr-root :is(${modalLayers}){--pr-dialog-scrim:var(--pr-glass-scrim)}
.pr-root:has(.pr-landing) :is(${coverLayers}){--pr-dialog-scrim:#0c23382a}
.pr-landing :is(.pr-landing-hero,.pr-landing-openbar,.pr-recent){transition:opacity 155ms ease-out}
${coveredLanding} :is(.pr-landing-hero,.pr-landing-openbar,.pr-recent){opacity:.16;transition:none}
.pr-root :is(${floating},.prfx-chat-modelmenu,.prfx-toast-wrap){
  animation:pr-glass-float-in 155ms var(--pr-ease-out) backwards;
}
@keyframes pr-glass-float-in{from{translate:0 var(--pr-hint-entry,3px)}to{translate:0}}
@supports (backdrop-filter:blur(1px)){
  .pr-root :is(${surfaces}){
    background:transparent;
    background-image:var(--pr-glass-rim);
    background-clip:border-area;
  }
  .pr-root :is(${surfaces})::after{
    content:'';position:absolute;inset:0;z-index:-1;pointer-events:none;border-radius:inherit;
    background:
      radial-gradient(ellipse 86% 73% at 10% -26%,var(--pr-glass-glow),transparent 80%),
      radial-gradient(ellipse 68% 80% at 104% 127%,var(--pr-glass-under),transparent 87%),
      var(--pr-glass-face);
    backdrop-filter:blur(var(--pr-glass-blur)) saturate(1.13) var(--pr-glass-warp,);
    box-shadow:inset 0 4px 8px -8px var(--pr-glass-specular),inset 0 -2px 5px -3px var(--pr-glass-return);
  }
  .pr-root :is(${homePanels})::after{
    border-radius:calc(var(--pr-home-frame-radius) - var(--pr-home-frame-border));
  }
  .pr-root :is(${dialogs}){background-image:none}
  .pr-root :is(${dialogs})::after{
    inset:-1px;box-shadow:0 5px 12px -8px var(--pr-glass-contact),0 17px 42px -14px var(--pr-glass-shadow);
    background-image:var(--pr-glass-rim),radial-gradient(ellipse 78% 67% at 10% -28%,var(--pr-glass-glow),transparent 80%);
    background-color:var(--pr-glass-face);background-clip:border-area,padding-box,padding-box;
  }
  .pr-root :is(${modalLayers}):not([data-leaving]) > :is(${dialogs})::after{animation:none}
  @supports not (background-clip:border-area){
    .pr-root :is(${dialogs})::after{background-image:none;background-clip:padding-box}
  }
  ${coveredLanding} :is(${homePanels})::after{backdrop-filter:none}
  @supports not (background-clip:border-area){
    .pr-root :is(${surfaces}){background-image:none}
    .pr-root :is(${surfaces})::after{box-shadow:inset 0 1px 1px var(--pr-glass-glow)}
  }
  .pr-root :is(${scrollPanels},.prfx-wordcount)::after{display:none}
  .pr-root :is(${scrollPanels},.prfx-wordcount){
    background:linear-gradient(155deg,var(--pr-glass-glow),transparent 56%),var(--pr-glass-face);
    backdrop-filter:blur(var(--pr-glass-blur)) saturate(1.13) var(--pr-glass-warp,);
  }
  .pr-root ${hints}::before{background:var(--pr-glass-face);border-color:var(--pr-glass-border)}
  .pr-root :is(.pr-modal-head,.pr-modal-foot,.prfx-modal-head,.prfx-modal-foot),
  .pr-root ${annotationDialog} :is(.prfx-anno-dialog-head,.prfx-anno-dialog-foot){
    background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 19%,transparent);
  }
  .pr-root :is(.pr-settings-nav,.pr-guide-nav){
    background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 23%,transparent);
  }
  .pr-root .pr-settings-dialog :is(.pr-settings-comfort,.pr-settings-margin-card,.pr-settings-font-card,
    .pr-settings-model-test,.prfx-settings-switches>.pr-toggle-wrap,.pr-settings-translate-card.pr-btn){
    background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 31%,transparent);
  }
  .pr-root ${annotationDialog}{
    --pr-anno-field-fill:var(--pr-glass-control-fill,linear-gradient(143deg,
      color-mix(in srgb,var(--dsw-alias-bg-layer-2) 42%,transparent),
      color-mix(in srgb,var(--dsw-alias-bg-base) 20%,transparent)));
    --pr-anno-field-border:var(--pr-glass-border);
  }
  body:not([data-ds-dark-theme]) .pr-root:not(:has(.pr-landing[data-cover-dim])) :is(${dialogs}){
    --pr-glass-control-fill:linear-gradient(143deg,#f6fcff48,#9abbd922 73%,#91acc327);
    --pr-glass-control-hover:linear-gradient(143deg,#f6fcff71,#83b4e33e);
    --pr-glass-control-selected:linear-gradient(143deg,#e0f0ff8a,#86b4e54f);
  }
  body:not([data-ds-dark-theme]) .pr-root:not(:has(.pr-landing[data-cover-dim])) :is(${dialogs})
    :is(.pr-btn:not(.pr-btn-primary,.pr-btn-ghost),.pr-select,.pr-input,.prfx-input,.prfx-textarea:not(.prfx-anno-dialog *),.prfx-key-row,
      .pr-settings-comfort,.pr-settings-margin-card,.pr-settings-font-card,.pr-settings-stepper,
      .pr-settings-model-test,.prfx-settings-switches>.pr-toggle-wrap,.pr-settings-key-status){
    background:var(--pr-glass-control-fill);border-color:#54749636;
  }
  body:not([data-ds-dark-theme]) .pr-root:not(:has(.pr-landing[data-cover-dim])) :is(${dialogs}) .prfx-key-row>.prfx-key-input{
    background:transparent;border:none;
  }
  body:not([data-ds-dark-theme]) .pr-root:not(:has(.pr-landing[data-cover-dim])) :is(${dialogs})
    :is(.pr-btn,.pr-ibtn,.pr-select):hover:not(:disabled,.pr-btn-primary){
    background:var(--pr-glass-control-hover);
  }
  body:not([data-ds-dark-theme]) .pr-root:not(:has(.pr-landing[data-cover-dim])) :is(${dialogs})
    :is(.pr-btn-active,[aria-selected="true"].pr-btn){
    background:var(--pr-glass-control-selected);border-color:#3777c264;color:#194e99;
  }
  body:not([data-ds-dark-theme]) .pr-root:not(:has(.pr-landing[data-cover-dim])) :is(${dialogs}):not(.pr-upgrade-dialog) .pr-btn-primary:not(.pr-update-actions *){
    background:linear-gradient(150deg,#3877caee,#2056b1f6);border-color:#2c5ba9b0;
  }
  .pr-root .pr-recent-card:not(.pr-recent-card-disabled,.pr-recent-card-editing):is(:hover,:focus-within){
    background-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent);
  }
  .pr-root .pr-recent-list .pr-recent-time{
    background:color-mix(in srgb,var(--dsw-alias-bg-base) 46%,transparent);
  }
}
@media (prefers-contrast:more),(forced-colors:active),(prefers-reduced-transparency:reduce){
  .pr-root :is(${surfaces}){background:var(--pr-glass-surface);backdrop-filter:none}
  .pr-root :is(${surfaces})::after{content:none}
  .pr-root ${annotationDialog}{--pr-anno-field-fill:var(--dsw-alias-bg-layer-1);--pr-anno-field-border:var(--dsw-alias-border-l2)}
}
@media (prefers-reduced-motion:reduce){
  .pr-root :is(${floating},.prfx-chat-modelmenu,.prfx-toast-wrap){animation:none!important}
  .pr-landing :is(.pr-landing-hero,.pr-landing-openbar,.pr-recent){transition:none}
}
`.replaceAll('.pr-root', '.pr-root[data-cover-skin="ornate"]'));

  PR.cssParts.push(`
/* Simple skins can opt into glass for Settings without changing other windows. */
@supports (backdrop-filter:blur(1px)){
  .pr-root:not([data-cover-skin="ornate"]) .pr-settings-dialog:not(.pr-settings-solid){
    --pr-glass-bevel:18;--pr-glass-shift:15;--pr-glass-warp: ;
  }
  .pr-root:not([data-cover-skin="ornate"]) .pr-settings-dialog:not(.pr-settings-solid)::after{
    backdrop-filter:blur(13px) saturate(1.13) var(--pr-glass-warp,);
    background:linear-gradient(145deg,#ffffff12,transparent 60%),color-mix(in srgb,var(--dsw-alias-bg-overlay) 74%,transparent);
  }
}
.pr-root .pr-settings-solid::after{background:var(--dsw-alias-bg-overlay);backdrop-filter:none}
.pr-root .pr-settings-dialog{border-radius:23px}
.pr-root[data-cover-skin="ornate"] .pr-settings-dialog.pr-modal:not(.pr-settings-solid){
  --pr-glass-tint:72%;--pr-glass-blur:16px;
  --pr-glass-surface:var(--dsw-alias-bg-overlay)
}
.pr-root[data-cover-skin="ornate"] .pr-settings-dialog .pr-settings-content{
  --pr-glass-control-fill:color-mix(in srgb,var(--dsw-alias-bg-overlay) 52%,transparent);
}
.pr-root .pr-settings-dialog .pr-dialog-content{
  --dsw-alias-border-l1:color-mix(in srgb,var(--dsw-alias-label-primary) 9%,transparent);
}
/* Match the CSS superellipse to the optical rim. Exclude round indicators,
   switches and capsules from the rectangular surface system. */
@supports (corner-shape:superellipse(1.6)){
  .pr-root :is(${frames}):not(.prfx-wordcount){
    --pr-corner-k:1.6;corner-shape:superellipse(var(--pr-corner-k));
  }
  .pr-root :is(${frames})::after,.pr-root .pr-dialog-content{corner-shape:inherit}
  .pr-root[data-cover-skin] :is(.pr-modal,.prfx-modal,.prfx-anno-dialog,.pr-think-notice){border-radius:31px}
  .pr-root[data-cover-skin] :is(${homePanels}){--pr-home-frame-radius:28px}
  .pr-root :is(.pr-recent-card,.pr-landing-card,.pr-crash-card,.pr-guide-topic-icon,.pr-tour-proof-mat,
    .pr-pdfcard,.pr-inline-pdfcard,.pr-theorem,.pr-algorithm,.pr-abstract,.pr-codeblock,.pr-raw,.pr-errorbanner,
    .prfx-anno-panel,.prfx-ai-card,.prfx-anno-item,.prfx-diffbox,.prfx-finalize-box,.prfx-manual-edit-box,
    .prfx-chat-bubble,.prfx-chat-inputwrap,.prfx-chat-composer,.prfx-stats-card,.pr-chat-history-item,
    .pr-auto-role-settings,.pr-auto-policy-settings,.pr-auto-result,.pr-think-important,.pr-think-result,
    .pr-settings-skin-card,.pr-settings-skin-preview,.pr-settings-preview-notice,.pr-settings-preview-row,
    .pr-settings-font-card,.pr-settings-margin-card,.pr-settings-model-test,.pr-settings-comfort,
    .prfx-settings-switches>.pr-toggle-wrap,.pr-usage-tooltip,.pr-usage-trend,.pr-usage-balance,.pr-upgrade-list,
    .prfx-anno-sugg,.prfx-anno-ctxpara,.prfx-anno-conflict,.prfx-anno-panel-ai,.prfx-ai-reply,.prfx-patch-diff,
    .prfx-finalize-stat,.prfx-delrow,.prfx-code,.prfx-pre,.prfx-chat-suggestion,.prfx-chat-table-scroll,
    .pr-chat-writing-workspace,.pr-chat-writing-workspace-icon,.pr-chat-writing-progress,.pr-chat-writing-proposal,
    .pr-chat-writing-edit,.pr-chat-writing-review,.pr-auto-task,.pr-auto-detail,.pr-auto-guidance,.pr-auto-candidates,
    .pr-usage-details,.pr-usage-plot,.pr-find,.pr-hint-rich,.pr-hint-formula,.pr-hint-formula-row,
    .pr-project-chip,.pr-inline-warn,.pr-focusbar,.pr-diffbar,.pr-deleted,.pr-eq,.pr-crash-msg,.pr-tour-invitation){
    corner-shape:superellipse(1.55);
  }
  .pr-root :is(.pr-btn,.pr-ibtn,.pr-seg,.pr-segments,.pr-settings-stepper,.pr-select,.pr-input,
    .prfx-select,.prfx-key-row,.prfx-textarea,.prfx-input,.pr-auto-settings select,.pr-auto-view select,
    .pr-think-btn,.pr-ctxmenu-item,.prfx-ctxmenu-item,.pr-recent-rename-input,.pr-path-input,
    .prfx-btn,.prfx-iconbtn,.prfx-err-retry,.prfx-view-tabs,.prfx-view-tab,.prfx-tweak-btn,.prfx-chat-iconbtn,
    .prfx-chat-modelbtn,.prfx-chat-modelopt,.pr-chat-modes,.pr-chat-mode,.pr-chat-mode-thumb,.pr-chat-model-row,
    .pr-chat-model-arrow,.prfx-chat-send,.pr-usage-segment,.pr-usage-legend button,.pr-update-notes,.pr-find-input,
    .pr-project-reload,.pr-seg-btn,.pr-seg-indicator,.pr-toc-row,.pr-gutter-btn,.pr-fontctl,.pr-fontctl-btn,
    .pr-reference-pin,.pr-reference-origin,.pr-recent-cta,.pr-think-topics span,.prfx-key-eye){
    corner-shape:superellipse(1.45);
  }
  :where(.pr-root) .pr-btn,:where(.pr-root) .pr-ibtn{border-radius:9px}
}
`);

  const svgNS = 'http://www.w3.org/2000/svg';
  let nextFilterId = 0;
  function svgElement(tag, attributes) {
    const node = document.createElementNS(svgNS, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  function displacementMap(canvas, width, height, radius, bevel, power) {
    const ratio = Math.min(1, 480 / Math.max(width, height));
    const cols = Math.ceil(width * ratio);
    const rows = Math.ceil(height * ratio);
    canvas.width = cols;
    canvas.height = rows;
    const context = canvas.getContext('2d');
    if (!context) return '';
    const raster = context.createImageData(cols, rows);
    const halfW = width / 2;
    const halfH = height / 2;
    const cornerX = halfW - radius;
    const cornerY = halfH - radius;
    let index = 0;
    for (let row = 0; row < rows; row++) {
      const y = (row + .5) * height / rows - halfH;
      const qy = Math.abs(y) - cornerY;
      for (let col = 0; col < cols; col++) {
        const x = (col + .5) * width / cols - halfW;
        const qx = Math.abs(x) - cornerX;
        const px = Math.max(qx, 0);
        const py = Math.max(qy, 0);
        const curved = power !== 2 && px > 0 && py > 0;
        const arc = curved ? (px ** power + py ** power) ** (1 / power) : Math.sqrt(px * px + py * py);
        const depth = radius - (arc + Math.min(Math.max(qx, qy), 0));
        const rim = Math.max(0, 1 - Math.max(depth, 0) / bevel);
        const bend = 120 * rim * rim * (3 - 2 * rim);
        // At a smooth corner the normal follows the gradient, not the radius.
        const gx = curved ? px ** (power - 1) : px;
        const gy = curved ? py ** (power - 1) : py;
        const length = curved ? Math.hypot(gx, gy) : arc;
        const nx = length ? gx / length : Number(qx > qy);
        const ny = length ? gy / length : Number(qy >= qx);
        // Pull samples towards the glass interior to keep its border clear.
        raster.data[index++] = 128 - Math.sign(x) * bend * nx;
        raster.data[index++] = 128 - Math.sign(y) * bend * ny;
        raster.data[index++] = 128;
        raster.data[index++] = 255;
      }
    }
    context.putImageData(raster, 0, 0);
    return canvas.toDataURL();
  }

  PR.GlassOptics = function GlassOptics({ settingsOnly = false }) {
    const watched = settingsOnly ? '.pr-settings-dialog' : surfaces + ',.pr-settings-dialog';
    const defsRef = React.useRef(null);
    React.useEffect(() => {
      if (!window.CSS?.supports('backdrop-filter', 'url("#glass")') ||
        typeof ResizeObserver !== 'function' || typeof MutationObserver !== 'function') return;
      const defs = defsRef.current;
      const container = defs.parentElement.parentElement;
      const canvas = document.createElement('canvas');
      const panels = new Map();
      const pending = new Set();
      const textures = new Map();
      let frame;

      function updateRim(element, panel, geometry, href, shift) {
        if (!href || panels.get(element) !== panel || panel.geometry !== geometry) return;
        if (!panel.filter) {
          const id = 'pr-glass-optic-' + ++nextFilterId;
          panel.filter = svgElement('filter', {
            id, x: 0, y: 0, width: '100%', height: '100%', 'color-interpolation-filters': 'sRGB',
          });
          panel.map = svgElement('feImage', {
            href, width: '100%', height: '100%', preserveAspectRatio: 'none', result: 'rim',
          });
          panel.displace = svgElement('feDisplacementMap', {
            in: 'SourceGraphic', in2: 'rim', scale: 2 * shift, xChannelSelector: 'R', yChannelSelector: 'G',
          });
          panel.filter.append(panel.map, panel.displace);
          defs.append(panel.filter);
          element.style.setProperty('--pr-glass-warp', 'url("#' + id + '")');
          element.dataset.prGlassOptics = id;
        } else {
          panel.map.setAttribute('href', href);
          panel.displace.setAttribute('scale', 2 * shift);
        }
      }

      function update() {
        frame = undefined;
        for (const element of pending) {
          const panel = panels.get(element);
          if (!panel || panel.timer || !container.contains(element) || element.closest('[data-leaving]')) continue;
          const width = element.clientWidth;
          const height = element.clientHeight;
          if (!width || !height) continue;
          const style = window.getComputedStyle(element);
          const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, width / 2, height / 2);
          const bevel = parseFloat(style.getPropertyValue('--pr-glass-bevel'));
          const shift = parseFloat(style.getPropertyValue('--pr-glass-shift'));
          const power = 2 ** (parseFloat(style.getPropertyValue('--pr-corner-k')) || 1);
          const geometry = [width, height, radius, bevel, shift, power].join(':');
          if (panel.geometry === geometry || !bevel || !shift) continue;
          panel.geometry = geometry;
          let texture = textures.get(geometry);
          if (!texture) {
            const href = displacementMap(canvas, width, height, radius, bevel, power);
            if (!href) continue;
            const image = new Image();
            image.src = href;
            texture = image.decode().then(() => href, () => null);
            if (textures.size >= 16) textures.delete(textures.keys().next().value);
            textures.set(geometry, texture);
          }
          texture.then(href => updateRim(element, panel, geometry, href, shift));
        }
        pending.clear();
      }

      function schedule(element) {
        pending.add(element);
        if (frame === undefined) frame = window.requestAnimationFrame(update);
      }
      const resize = new ResizeObserver(entries => {
        for (const entry of entries) schedule(entry.target);
      });
      function observePanel(element) {
        if (panels.has(element)) return;
        const panel = {};
        if (element.matches('.pr-settings-dialog')) {
          panel.material = new MutationObserver(() => {
            if (!element.matches('.pr-settings-solid')) return schedule(element);
            panel.geometry = undefined;
            panel.filter?.remove();
            panel.filter = null;
            element.style.removeProperty('--pr-glass-warp');
            delete element.dataset.prGlassOptics;
          });
          panel.material.observe(element, { attributes: true, attributeFilter: ['class'] });
        }
        if (element.matches(dialogs) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          // Refract the settled rim. Blur is available from the first frame,
          // while encoding and installing the rim can wait until the entry settles.
          panel.timer = window.setTimeout(() => {
            panel.timer = undefined;
            schedule(element);
          }, 235);
        }
        panels.set(element, panel);
        resize.observe(element);
      }
      const mutation = new MutationObserver(records => {
        let removed = false;
        for (const record of records) {
          if (record.type === 'attributes' && !record.target.hasAttribute('data-leaving')) {
            record.target.querySelectorAll(settingsOnly ? watched : dialogs).forEach(schedule);
          }
          removed ||= record.removedNodes.length > 0;
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1 || node.namespaceURI === svgNS) continue;
            if (node.matches(watched)) observePanel(node);
            node.querySelectorAll(watched).forEach(observePanel);
          }
        }
        if (!removed) return;
        for (const [element, panel] of panels) {
          if (container.contains(element)) continue;
          resize.unobserve(element);
          panel.material?.disconnect();
          window.clearTimeout(panel.timer);
          pending.delete(element);
          panel.filter?.remove();
          panels.delete(element);
        }
      });
      mutation.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-leaving'] });
      container.querySelectorAll(watched).forEach(observePanel);
      return () => {
        mutation.disconnect();
        resize.disconnect();
        window.cancelAnimationFrame(frame);
        for (const [element, panel] of panels) {
          panel.material?.disconnect();
          window.clearTimeout(panel.timer);
          element.style.removeProperty('--pr-glass-warp');
          delete element.dataset.prGlassOptics;
          panel.filter?.remove();
        }
        panels.clear();
      };
    }, [watched]);
    return h('svg', { width: 0, height: 0, 'aria-hidden': 'true',
      style: { position: 'absolute', pointerEvents: 'none' } }, h('defs', { ref: defsRef }));
  };
})();
