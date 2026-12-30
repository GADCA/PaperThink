/*
 * PaperThink stylesheet.
 *
 * All UI colors come from the `--dsw-alias-*` theme tokens (plus
 * `--dsw-specific-sidebar-fill` for the side column), so light and dark themes
 * work without extra rules. The only literal colors are:
 *   - diff / annotation / hover custom properties (contract allows literal
 *     fallbacks; they are redefined under body[data-ds-dark-theme]),
 *   - the modal mask and box-shadows (same approach as shipped DSH styles).
 * Rendered as a React <style> element by the page shell, never into document.body.
 */
(function () {
  'use strict';

  PR.cssParts = PR.cssParts || [];
  PR.cssText = function () {
    return (PR.cssParts || []).join('\n');
  };

  /* ---------------------------------------------- standalone theme tokens ---- */
  PR.cssParts.push(`
:root{
  --dsw-alias-bg-base:#ffffff;
  --dsw-alias-bg-layer-1:#f7f8fa;
  --dsw-alias-bg-layer-2:#eef1f6;
  --dsw-alias-bg-overlay:#ffffff;
  --dsw-alias-border-l1:#e5e7eb;
  --dsw-alias-border-l2:#d0d7de;
  --dsw-alias-brand-primary:#2f6feb;
  --dsw-alias-label-primary:#1f2329;
  --dsw-alias-label-primary-foreground:#ffffff;
  --dsw-alias-label-secondary:#5c6573;
  --dsw-alias-state-error-primary:#d93026;
  --dsw-alias-state-success-primary:#1f883d;
  --dsw-alias-state-warn-primary:#b4690e;
  --dsw-specific-sidebar-fill:#f7f8fa;
}
body[data-ds-dark-theme]{
  --dsw-alias-bg-base:#14161a;
  --dsw-alias-bg-layer-1:#1b1e24;
  --dsw-alias-bg-layer-2:#252a33;
  --dsw-alias-bg-overlay:#20242c;
  --dsw-alias-border-l1:#2d333f;
  --dsw-alias-border-l2:#3c4454;
  --dsw-alias-brand-primary:#5b8cff;
  --dsw-alias-label-primary:#e6e8ec;
  --dsw-alias-label-primary-foreground:#ffffff;
  --dsw-alias-label-secondary:#9aa3b2;
  --dsw-alias-state-error-primary:#f87171;
  --dsw-alias-state-success-primary:#4ade80;
  --dsw-alias-state-warn-primary:#fbbf24;
  --dsw-specific-sidebar-fill:#1b1e24;
}
html,body,#root{height:100%;margin:0;padding:0}
`);

  /* ------------------------------------------------------ layout + shell ---- */
  PR.cssParts.push(`
.pr-root{
  --pr-font-size:16px;      /* round 3: reader/document tier */
  --pr-ui-font-size:14px;   /* round 3: UI chrome/outline/panels/chat tier */
  --pr-toc-width:300px;
  --pr-right-width:360px;
  --pr-hl-bg:rgba(64,110,255,.13);
  /* round 3 diff semantics: very light, no amber anywhere */
  --pr-diff-ins-bg:rgba(46,160,67,.12);
  --pr-diff-ins-color:inherit;
  --pr-diff-del-bg:rgba(220,53,69,.09);
  --pr-diff-del-color:#b42318;
  /* round 3 persistent-selection highlight (blue, distinct from diff green/red) */
  --pr-sel-line:rgba(37,99,235,.75);
  --pr-ann-color:#e8a33d;
  --pr-ann-bg:rgba(232,163,61,.10);
  --pr-serif:"Charter","Iowan Old Style","Source Serif Pro",Georgia,"Times New Roman","Songti SC","STSong","SimSun",serif;
  --pr-sans:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Helvetica Neue",Arial,sans-serif;
  --pr-mono:"SF Mono","JetBrains Mono","Fira Code",Consolas,"Liberation Mono",Menlo,monospace;
  height:100%;min-height:0;display:flex;flex-direction:column;
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);
  font-family:var(--pr-sans);font-size:var(--pr-ui-font-size,14px);line-height:1.5;
  box-sizing:border-box;position:relative;overflow:hidden;
}
body[data-ds-dark-theme] .pr-root{
  color-scheme:dark;
  --pr-hl-bg:rgba(110,150,255,.22);
  --pr-diff-ins-bg:rgba(46,160,67,.18);
  --pr-diff-del-bg:rgba(220,53,69,.16);
  --pr-diff-del-color:#ff8b8b;
  --pr-sel-line:rgba(150,180,255,.9);
  --pr-ann-color:#f0b45c;
  --pr-ann-bg:rgba(240,180,92,.12);
}
@media (forced-colors:none){
  .pr-root ::-webkit-scrollbar{width:8px;height:8px;background:transparent}
  .pr-root ::-webkit-scrollbar-track,.pr-root ::-webkit-scrollbar-corner{background:transparent}
  .pr-root ::-webkit-scrollbar-thumb{
    min-width:24px;min-height:24px;border:2px solid transparent;border-radius:999px;
    background:color-mix(in srgb,var(--dsw-alias-label-secondary) 64%,transparent) padding-box;
  }
  .pr-root ::-webkit-scrollbar-thumb:hover,.pr-root ::-webkit-scrollbar-thumb:active{
    background-color:color-mix(in srgb,var(--dsw-alias-label-secondary) 86%,transparent);
  }
  .pr-root ::-webkit-scrollbar-button{display:none;width:0;height:0}
  /* Keep the app's transparent track and rounded thumb in both dialogs. */
  .pr-root :is(.pt-git-dialog,.pr-guide-dialog) ::-webkit-scrollbar-thumb{
    background-color:color-mix(in srgb,var(--pr-dialog-ink) 24%,transparent);
  }
  .pr-root :is(.pt-git-dialog,.pr-guide-dialog) ::-webkit-scrollbar-thumb:hover,
  .pr-root :is(.pt-git-dialog,.pr-guide-dialog) ::-webkit-scrollbar-thumb:active{
    background-color:color-mix(in srgb,var(--pr-dialog-ink) 46%,transparent);
  }
  .pr-root textarea::-webkit-resizer{
    background:linear-gradient(135deg,transparent 0 53%,currentColor 54% 62%,transparent 63% 76%,
      currentColor 77% 85%,transparent 86%) right 2px bottom 2px/8px 8px no-repeat;
    color:color-mix(in srgb,var(--dsw-alias-label-secondary) 64%,transparent);
  }
  @supports not selector(::-webkit-scrollbar){
    .pr-root :where(*){scrollbar-width:thin;
      scrollbar-color:color-mix(in srgb,var(--dsw-alias-label-secondary) 64%,transparent) transparent}
  }
}
.pr-root[data-comfort]{
  --pr-comfort-background:#221d1b;--pr-comfort-accent:#e0b888;
  --pr-comfort-surface:color-mix(in srgb,var(--pr-comfort-background),#382b23 calc(var(--pr-comfort-warmth) * 38%));
  --pr-comfort-ink:color-mix(in srgb,#ebe9e6,#f2d7b1 calc(var(--pr-comfort-warmth) * 74%));
}
.pr-root[data-comfort="pine"]{--pr-comfort-background:#172721;--pr-comfort-accent:#90c6a9}
.pr-root[data-comfort="dusk"]{--pr-comfort-background:#1b2235;--pr-comfort-accent:#a1b4ed}
.pr-root[data-comfort],.pr-root[data-comfort] .pr-landing{
  --dsw-alias-bg-base:var(--pr-comfort-surface);
  --dsw-alias-bg-layer-1:color-mix(in srgb,var(--pr-comfort-surface),var(--pr-comfort-ink) 5%);
  --dsw-alias-bg-layer-2:color-mix(in srgb,var(--pr-comfort-surface),var(--pr-comfort-ink) 10%);
  --dsw-alias-bg-overlay:var(--dsw-alias-bg-layer-1);
  --dsw-alias-border-l1:color-mix(in srgb,var(--pr-comfort-surface),var(--pr-comfort-ink) 14%);
  --dsw-alias-border-l2:color-mix(in srgb,var(--pr-comfort-surface),var(--pr-comfort-ink) 29%);
  --dsw-alias-label-primary:var(--pr-comfort-ink);
  --dsw-alias-label-secondary:color-mix(in srgb,var(--pr-comfort-ink),var(--pr-comfort-surface) 26%);
  --dsw-alias-label-primary-foreground:var(--pr-comfort-surface);
  --dsw-alias-brand-primary:var(--pr-comfort-accent);
}
.pr-root[data-comfort] .pr-landing{--pr-cover-page:var(--pr-comfort-surface)}
.pr-root[data-comfort] .pr-cover-scenery{opacity:.4;filter:brightness(.65) saturate(.7)}
.pr-root *,.pr-root *:before,.pr-root *:after{box-sizing:border-box}
.pr-onboarding{overflow:clip}
.pr-onboarding:has(.pr-landing[data-cover-dim]){color-scheme:dark}
.pr-muted{color:var(--dsw-alias-label-secondary)}
.pr-icon{display:inline-block;flex:none;vertical-align:-2px}
.pr-spin{animation:pr-spin .8s linear infinite}
@keyframes pr-spin{to{transform:rotate(360deg)}}
@keyframes pr-fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes pr-progress{0%{transform:translateX(-100%)}100%{transform:translateX(400%)}}
@media (prefers-reduced-motion:reduce){
  .pr-spin{animation-duration:2.4s}
  .pr-progress-bar{animation-duration:2.4s}
  .pr-root *{scroll-behavior:auto!important}
}

/* ----------------------------------------------------------------- toolbar
 * Follow the UI font and reserve the native caption actions on narrow windows. */
.pr-app-screen{display:flex;flex-direction:column;flex:1;min-height:0}
.pr-app-screen-home{container:pr-home/size}
.pr-app-screen-home>.pr-landing{flex:1;min-height:0}
.pr-app-screen-project{container:workspace/inline-size}
.pr-toolbar{
  flex:none;display:flex;align-items:center;flex-wrap:wrap;gap:.8em;row-gap:4px;
  min-height:50px;padding:7px 14px;
  border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);
  position:relative;z-index:6;user-select:none;
}
.pr-toolbar-group,.pr-toolbar-slot,.pr-project-chip,.pr-workflow-tools,.pr-toolbar-appearance{
  display:flex;align-items:center;gap:.5em;flex:none
}
.pr-toolbar-group-project{gap:.7em}
.pr-toolbar-home.pr-btn{gap:.35em;padding:0 .28em;font-weight:700;letter-spacing:-.025em;
  white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:1em}
.pr-project-chip{padding-left:.85em;border-left:1px solid var(--dsw-alias-border-l1);gap:.45em}
.pr-toolbar .pr-project-name{font-size:1em;max-width:min(13em,13vw);font-weight:650}
.pr-toolbar .pr-project-file{max-width:8em}
.pr-toolbar .pr-git{max-width:8em}
.pr-toolbar .pr-git svg{flex:none}
.pr-branch-name{overflow:hidden;text-overflow:ellipsis}
.pr-project-chip .pr-project-reload{min-width:26px;min-height:28px}
.pr-toolbar-sep{width:1px;height:1.35em;background:var(--dsw-alias-border-l1);flex:none}
.pr-toolbar>.pr-toolbar-sep,.pr-toolbar-group-label,.pr-toolbar-slot:empty{display:none}
.pr-toolbar-center{gap:.65em;flex-wrap:wrap;max-width:100%}
.pr-toolbar-right{margin-left:auto;gap:2px}
.pr-toolbar-right .pr-toolbar-slot{gap:2px}
.pr-toolbar-appearance{margin-right:.4em}
.pr-toolbar .pr-fontctl{background:var(--dsw-alias-bg-layer-1);border-color:transparent;border-radius:8px}
.pr-toolbar .pr-seg{background:var(--dsw-alias-bg-layer-1);border:none;border-radius:9px}
.pr-toolbar .pr-seg-indicator,.pr-toolbar .pr-ibtn.pr-active{
  background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-bg-base));
  box-shadow:none;border-radius:7px
}
.pr-toolbar .pr-seg-btn{height:28px;font-size:.9em;padding-inline:.74em}
.pr-toolbar-slot-annotations{max-width:100%}
.prfx-toolbar-review{display:flex;flex-wrap:wrap;align-items:center;gap:4px;font-variant-numeric:tabular-nums}
.prfx-toolbar-review .pr-review-total{padding:0 .3em;font-size:.9em;color:var(--dsw-alias-label-primary)}
.prfx-toolbar-review .pr-review-count{
  --review-tone:var(--dsw-alias-label-secondary);
  min-height:27px;padding:.18em .62em;line-height:1.35;border-radius:8px;
  font-size:.83em;font-weight:600;border-color:transparent;
  color:color-mix(in srgb,var(--review-tone) 78%,var(--dsw-alias-label-primary));
  background:color-mix(in srgb,var(--review-tone) 11%,var(--dsw-alias-bg-base))
}
.prfx-toolbar-review [data-review-kind="draft"]{--review-tone:#2869e8}
.prfx-toolbar-review [data-review-kind="reply"]{--review-tone:#af6100}
body[data-ds-dark-theme] .prfx-toolbar-review [data-review-kind="draft"]{--review-tone:#82adff}
body[data-ds-dark-theme] .prfx-toolbar-review [data-review-kind="reply"]{--review-tone:#ffc06a}
.prfx-toolbar-review .pr-review-count:hover:not(:disabled){
  background:color-mix(in srgb,var(--review-tone) 17%,var(--dsw-alias-bg-base));
  border-color:color-mix(in srgb,var(--review-tone) 36%,transparent)
}
.prfx-toolbar-review .pr-review-count:focus-visible{outline:2px solid var(--review-tone);outline-offset:1px}
.pr-workflow-tools{gap:2px}
.pr-workflow-tools .pr-btn{min-height:30px;padding-inline:.48em;gap:.35em;font-size:.9em}
.pr-toolbar .pr-toolbar-loading{max-width:7em}
.pr-toolbar:has(.pr-window-controls){padding-right:142px;app-region:drag;-webkit-app-region:drag}
.pr-toolbar :is(button,a,input,select,[role=button],.pr-window-controls,.pr-ctxmenu){
  app-region:no-drag;-webkit-app-region:no-drag
}
.pr-window-controls{position:absolute;right:0;top:0;display:flex;height:min(100%,48px)}
.pr-window-controls button{width:44px;display:grid;place-items:center;background:transparent;
  color:var(--dsw-alias-label-primary);border:none;padding:0;transition:background .12s}
.pr-window-controls button:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-window-controls button:last-child:hover{background:#c42b1c;color:white}
@container workspace (max-width:111em){
  .pr-toolbar .pr-project-file{display:none}
  .pr-toolbar .pr-git{max-width:5em}
  .pr-toolbar-group-project,.pr-toolbar{gap:.45em}
  .pr-toolbar .pr-project-name{max-width:9em}
}
@container workspace (max-width:100em){
  .pr-toolbar-home .pr-btn-label{display:none}
  .pr-workflow-tools .pr-btn-label{display:none}
  .pr-toolbar .pr-toolbar-loading-label{display:none}
  .pr-toolbar .pr-seg-btn{padding-inline:.45em}
}
@container workspace (max-width:78em){
  .pr-toolbar .pr-git{gap:4px;max-width:none}
  .pr-toolbar .pr-branch-name{display:none}
  .pr-toolbar .pr-project-name{max-width:7em}
  .pr-toolbar-sep-inner{display:none}
  .pr-toolbar .pr-ibtn{min-width:28px}
  .pr-toolbar{padding-left:6px}
  .pr-project-chip{padding-left:.45em}
}
@container workspace (max-width:70em){
  .pr-toolbar:has(.pr-window-controls){padding-right:8px}
  .pr-toolbar:has(.pr-window-controls) .pr-toolbar-group-project{width:calc(100% - 138px)}
  .pr-window-controls{height:40px}
  .pr-toolbar .pr-project-name{max-width:min(7em,20vw)}
}
@container workspace (min-width:56em) and (max-width:70em){
  .pr-toolbar:has(.pr-window-controls) .pr-toolbar-home .pr-btn-label,
  .pr-toolbar:has(.pr-window-controls) .pr-project-file,
  .pr-toolbar:has(.pr-window-controls) .pr-branch-name{display:inline}
  .pr-toolbar:has(.pr-window-controls) .pr-git{max-width:7em}
}
@container workspace (max-width:37em){
  .pr-toolbar .pr-seg-btn span{display:none}
  .pr-toolbar .pr-seg-btn{width:32px;padding:0}
  .pr-toolbar-group-project{gap:2px}
  .pr-toolbar .pr-project-chip{gap:2px}
}
.pr-project-name{font-weight:600;font-size:.95em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:16em}
.pr-project-file{font-size:.82em;color:var(--dsw-alias-label-secondary);font-family:var(--pr-mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:14em}
.pr-git{display:inline-flex;align-items:center;gap:.35em;font-size:.78em;color:var(--dsw-alias-label-secondary);white-space:nowrap;max-width:10em;overflow:hidden;text-overflow:ellipsis}
.pr-git-dot{width:.45em;height:.45em;border-radius:50%;background:var(--dsw-alias-state-success-primary);flex:none}
.pr-git-dirty .pr-git-dot{background:var(--dsw-alias-state-warn-primary)}
.pr-toolbar-loading{display:inline-flex;align-items:center;gap:.45em;font-size:.82em;color:var(--dsw-alias-label-secondary);white-space:nowrap;max-width:18em;overflow:hidden}
.pr-toolbar-loading-label{overflow:hidden;text-overflow:ellipsis}
.pr-inline-warn{display:flex;align-items:center;gap:.45em;padding:.35em .7em;border-radius:6px;font-size:.86em;color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-2)}
.pr-inline-warn-toolbar{padding:.2em .55em;font-size:.82em;max-width:22em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr-seg{display:inline-flex;align-items:center;padding:3px;gap:2px;border-radius:7px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1)}
.pr-seg-btn{
  display:inline-flex;align-items:center;gap:.4em;height:26px;padding:0 .7em;border:none;border-radius:5px;
  background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:.95em;cursor:pointer;white-space:nowrap;
}
.pr-seg-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.pr-seg-on,.pr-seg-on:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);font-weight:600}
.pr-featurebar{
  display:flex;align-items:center;gap:.7em;flex-wrap:wrap;
  padding:.45em .9em .5em;border-bottom:1px solid var(--dsw-alias-border-l1);
  background:var(--dsw-alias-bg-layer-1);font-size:inherit;max-height:9.5em;overflow:auto;
}
.pr-diff-source,.pr-diff-options{display:inline-flex;align-items:center;gap:.5em;min-width:0}
.pr-diff-source-label{color:var(--dsw-alias-label-secondary);font-size:.86em;font-weight:580;white-space:nowrap}
.pr-diff-source .pr-select{width:min(31vw,27em);min-width:min(29vw,11em)}
.pr-diff-options{gap:.8em;padding-inline-start:.7em;border-inline-start:1px solid var(--dsw-alias-border-l1)}
.pr-diff-options .pr-toggle{font-size:.86em}

/* -------------------------------------------------------------- main layout */
.pr-main{flex:1 1 auto;min-height:0;display:flex;position:relative;overflow:hidden}
.pr-sidebar{
  flex:0 0 auto;width:var(--pr-toc-width,300px);min-width:0;display:flex;flex-direction:column;min-height:0;
  border-right:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);
}
.pr-sidebar-head{flex:none;display:flex;align-items:center;gap:.45em;min-height:2.7em;padding:0 6px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-sidebar-title{font-size:.82em;font-weight:600;letter-spacing:.06em;color:var(--dsw-alias-label-secondary);text-transform:uppercase;white-space:nowrap}
.pr-sidebar-head .pr-sidebar-toggle{width:31px;height:31px;flex:none}
.pr-sidebar-body{width:calc(var(--pr-outline-space) - 1px);flex:1 1 auto;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.pr-sidebar-top{flex:none;border-bottom:1px solid var(--dsw-alias-border-l1);padding:.45em .8em;background:var(--dsw-alias-bg-layer-1)}
.pr-sidebar-extra{flex:none;border-bottom:1px solid var(--dsw-alias-border-l1);max-height:46%;overflow:auto}
.pr-sidebar-top:empty,.pr-sidebar-extra:empty{display:none}
.pr-readerpane{flex:1 1 480px;min-width:320px;min-height:0;overflow-y:auto;overflow-x:hidden;position:relative;scroll-behavior:smooth}
.pr-divider{
  flex:0 0 6px;width:6px;position:relative;z-index:3;cursor:col-resize;
  background:transparent;touch-action:none;user-select:none;
}
.pr-divider:before{
  content:"";position:absolute;top:0;bottom:0;left:2px;width:2px;border-radius:1px;
  background:var(--dsw-alias-border-l1);transition:background .12s ease;
}
.pr-divider:hover:before,.pr-divider[data-dragging="true"]:before{background:var(--dsw-alias-brand-primary)}
.pr-divider[data-dragging="true"]{background:var(--dsw-alias-bg-layer-2)}
.lib-layout{position:relative}
.pr-divider[data-folded]{
  position:absolute;top:calc(50% - 48px);height:96px;width:12px;z-index:4;
  border-radius:8px;grid-area:auto!important;
}
.pr-divider[data-folded][data-divider-side=outline]{left:0}
.pr-main>.pr-divider[data-folded][data-divider-side=outline]{left:32px}
.pr-divider[data-folded][data-divider-side=chat]{right:0}
.pr-divider[data-folded]::before{top:23px;bottom:23px;left:4px;width:4px!important;border-radius:4px;background:var(--dsw-alias-label-secondary);opacity:.38}
.pr-divider[data-folded]:is(:hover,:focus-visible,[data-dragging])::before{background:var(--dsw-alias-brand-primary);opacity:1}
.pr-divider[data-dragging]{will-change:transform;z-index:8;pointer-events:auto}
.pr-divider[data-dragging]::before{transition:none;box-shadow:0 0 0 1px #ffffff50}
.pr-divider[data-dragging]::after{content:'';position:absolute;top:calc(50% - 26px);left:calc(50% - 3px);width:6px;height:52px;border-radius:6px;background:var(--dsw-alias-brand-primary)}
@media(pointer:coarse){.pr-divider::after{content:'';position:absolute;inset:0 -7px}}
.pr-rightpanel{
  flex:0 0 auto;width:var(--pr-right-width,360px);min-width:0;min-height:0;display:flex;flex-direction:column;
  border-left:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);overflow:hidden;
}
.pr-rightpanel-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.pr-rightpanel-body > *{min-height:0;min-width:0}
.pr-pdf-panel{display:flex;flex:1;flex-direction:column;background:var(--dsw-alias-bg-layer-1)}
.pr-pdf-head{flex:none;padding:10px 12px 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-pdf-heading,.pr-pdf-tools{display:flex;align-items:center;gap:8px}
.pr-pdf-heading h2{font-size:1em;font-weight:650;margin:0}
.pr-pdf-heading>.pr-icon{color:var(--dsw-alias-brand-primary)}
.pr-pdf-heading>.pr-ibtn{margin-inline-start:auto}
.pr-pdf-count,.pr-pdf-status{font-size:.82em;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.pr-pdf-tools{flex-wrap:wrap;margin-top:6px}
.pr-pdf-tools .pr-btn{white-space:nowrap}
.pr-pdf-scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:12px;
  background:var(--dsw-alias-bg-layer-2)}
.pr-pdf-panel .pr-pdf-scroll{position:relative}
.pr-main[data-sizing] .pr-pdf-scroll{overflow-anchor:none}
.pr-pdf-page{position:relative;width:100%;background:white;color:#222;overflow:hidden;margin:0 0 12px;
  box-shadow:0 1px 6px rgba(21,37,63,.15);isolation:isolate}
.pr-pdf-page:last-child{margin-bottom:0}
.pr-pdf-page canvas{position:absolute;inset:0;display:block;width:100%;height:100%}
.pr-preview-text{position:absolute;inset:0;transform-origin:0 0}
.pr-pdf-text{position:absolute;left:0;top:0;line-height:1;overflow:hidden;transform-origin:0 0;
  --scale-round-x:1px;--scale-round-y:1px;user-select:text;cursor:text;text-size-adjust:none}
.pr-pdf-text[data-main-rotation="90"]{transform:rotate(90deg) translateY(-100%)}
.pr-pdf-text[data-main-rotation="180"]{transform:rotate(180deg) translate(-100%,-100%)}
.pr-pdf-text[data-main-rotation="270"]{transform:rotate(270deg) translateX(-100%)}
.pr-pdf-text :is(span,br){position:absolute;color:transparent;white-space:pre;transform-origin:0 0;
  font-size:calc(var(--total-scale-factor) * var(--min-font-size) * var(--font-height,1px));
  transform:rotate(var(--rotate,0deg)) scaleX(var(--scale-x,1)) scale(calc(1 / var(--min-font-size)))}
.pr-pdf-text ::selection{color:transparent;background:rgba(47,112,255,.32)}
.pr-pdf-empty,.pr-pdf-page-error{padding:16px;text-align:center;font-size:.88em}
.pr-pdf-warning{flex:none;padding:8px 12px;color:var(--dsw-alias-label-secondary);font-size:.82em;
  border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.pr-pdf-warning summary{margin-top:3px;cursor:pointer}
.pr-pdf-warning pre{max-height:148px;overflow:auto;margin:6px 0;white-space:pre-wrap;overflow-wrap:anywhere}
.pr-progress{position:sticky;top:0;z-index:4;height:2px;overflow:hidden;background:var(--dsw-alias-bg-layer-2)}
.pr-progress-bar{height:100%;width:30%;background:var(--dsw-alias-brand-primary);animation:pr-progress 1.1s ease-in-out infinite}

/* --------------------------------------------------------------------- toc */
.pr-toc{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;font-size:1em}
/* round 3: one compact diff total line replaces the removed per-section chip strip */
.pr-toc-diffsum{
  flex:none;display:flex;align-items:center;gap:.45em;padding:.45em .8em;
  border-bottom:1px solid var(--dsw-alias-border-l1);
  font-size:.78em;color:var(--dsw-alias-label-secondary);font-family:var(--pr-sans);
  background:var(--dsw-alias-bg-layer-2);
}
.pr-toc-diffsum > .pr-icon{color:var(--dsw-alias-label-secondary)}
.pr-toc-filter{flex:none;display:flex;align-items:center;gap:.4em;padding:.5em .7em;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}
.pr-input{
  flex:1;min-width:0;height:1.85em;border:1px solid var(--dsw-alias-border-l2);border-radius:5px;
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:.86em;padding:0 .5em;outline:none;
}
.pr-input:focus{border-color:var(--dsw-alias-brand-primary)}
.pr-toc-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;padding:.4em .4em .7em}
.pr-toc-row{
  display:flex;align-items:center;gap:.42em;min-height:2.15em;padding:.22em .55em;
  border-radius:5px;cursor:pointer;color:var(--dsw-alias-label-primary);line-height:1.4;user-select:none;
}
.pr-toc-row:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-toc-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.pr-toc-active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);font-weight:600}
.pr-toc-num{flex:none;min-width:1.9em;font-size:.78em;font-family:var(--pr-mono);color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.pr-toc-active .pr-toc-num{color:var(--dsw-alias-brand-primary)}
.pr-toc-title{flex:1 1 auto;min-width:0;font-size:.92em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr-toc-l1 .pr-toc-title{font-size:.96em;font-weight:500}
.pr-toc-l3 .pr-toc-title,.pr-toc-l4 .pr-toc-title,.pr-toc-l5 .pr-toc-title{font-size:.88em}
.pr-toc-badge{
  flex:none;height:1.35em;min-width:1.35em;padding:0 .32em;border-radius:.4em;font-size:.74em;line-height:1.35em;
  text-align:center;font-family:var(--pr-mono);font-weight:600;letter-spacing:.01em;
}
.pr-toc-badge-zh{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-state-success-primary)}
.pr-toc-badge-ann{background:var(--pr-ann-bg);color:var(--pr-ann-color)}
/* round 3: per-section added (+N, green) / deleted (-N, red) sentence counts */
.pr-toc-badge-add{background:var(--pr-diff-ins-bg);color:#2f8f4e;font-weight:700}
.pr-toc-badge-del{background:var(--pr-diff-del-bg);color:var(--pr-diff-del-color);font-weight:700}
body[data-ds-dark-theme] .pr-toc-badge-add{color:#7ee2a8}
.pr-toc-empty{padding:1.2em .8em;font-size:.85em;color:var(--dsw-alias-label-secondary);text-align:center}
.pr-toc-foot{
  flex:none;display:flex;align-items:center;justify-content:space-between;gap:.5em;
  padding:.45em .8em;border-top:1px solid var(--dsw-alias-border-l1);font-size:.76em;color:var(--dsw-alias-label-secondary);
}
.pr-toc-warn{display:inline-flex;align-items:center;gap:.25em;border:none;background:transparent;color:var(--dsw-alias-state-warn-primary);font:inherit;font-size:.95em;cursor:pointer;padding:.15em .3em;border-radius:4px}
.pr-toc-warn:hover{background:var(--dsw-alias-bg-layer-2)}
/* round 2: focus-mode strip in the outline column */
.pr-toc-focus{
  flex:none;display:flex;align-items:center;gap:.4em;padding:.4em .7em;
  border-bottom:1px solid var(--dsw-alias-border-l1);
  font-size:.8em;color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2);
}
.pr-toc-focus-label{flex:1 1 auto;font-weight:600;letter-spacing:.04em;text-transform:uppercase}
.pr-toc-focus-exit{
  border:none;background:transparent;color:var(--dsw-alias-brand-primary);
  font:inherit;font-size:1em;cursor:pointer;padding:.1em .3em;border-radius:4px;text-decoration:underline;
}
.pr-toc-focus-exit:hover{background:var(--dsw-alias-bg-layer-1)}

/* ------------------------------------------------------------ error banner */
.pr-errorbanner{
  display:flex;align-items:flex-start;gap:9px;margin:10px 14px 0;padding:9px 11px;
  border:1px solid var(--dsw-alias-state-error-primary);border-radius:7px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
}
.pr-errorbanner > .pr-icon{color:var(--dsw-alias-state-error-primary);margin-top:1px}
.pr-errorbanner-body{flex:1 1 auto;min-width:0}
.pr-errorbanner-title{font-size:.88em;font-weight:600;color:var(--dsw-alias-state-error-primary)}
.pr-errorbanner-msg{font-size:.9em;margin-top:2px;word-break:break-word}
.pr-errorbanner-details{margin:4px 0 0;padding-left:1.6em;font-size:.82em;color:var(--dsw-alias-label-secondary)}
`);

  /* ------------------------------------------------------------- document --- */
  PR.cssParts.push(`
.pr-doc{
  --pr-space-for-margins:max(20px,calc((100% - 380px) * .7));
  margin:0 auto;padding-block:26px 120px;
  padding-left:min(var(--pr-reader-margin-left,34px),calc(var(--pr-space-for-margins) * var(--pr-reader-margin-left-share,.5)));
  padding-right:min(var(--pr-reader-margin-right,34px),calc(var(--pr-space-for-margins) * var(--pr-reader-margin-right-share,.5)));
  font-family:var(--pr-serif);font-size:var(--pr-font-size,16px);line-height:1.76;
  color:var(--dsw-alias-label-primary);
}
.pr-doc.pr-sans{font-family:var(--pr-sans);line-height:1.72}
.pr-doc-empty{display:flex;align-items:center;justify-content:center;min-height:60vh;font-family:var(--pr-sans);font-size:1em}
.pr-doc-loading{display:flex;flex-direction:column;align-items:center;gap:.7em;font-size:.95em;color:var(--dsw-alias-label-secondary)}
.pr-doc-loading-label{font-size:1em}

/* meta */
.pr-meta{border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:.9em;margin-bottom:.3em}
.pr-meta-title{margin:0 0 .4em;font-size:1.62em;line-height:1.28;font-weight:700;letter-spacing:.005em}
.pr-meta-authors{font-size:.98em;color:var(--dsw-alias-label-secondary);margin-bottom:.2em}
.pr-meta-authors sup,.pr-meta-aff-num{color:var(--dsw-alias-brand-primary);font-weight:600;font-size:.72em;margin-left:.15em}
.pr-meta-aff-num{margin-left:0;margin-right:.3em}
.pr-meta-date{font-size:.8em;color:var(--dsw-alias-label-secondary);margin-bottom:.2em;font-family:var(--pr-sans)}
.pr-meta-affiliations{font-size:.8em;color:var(--dsw-alias-label-secondary);font-family:var(--pr-sans);margin-top:.2em;line-height:1.6}
.pr-meta-journal{font-size:.8em;color:var(--dsw-alias-label-secondary);font-family:var(--pr-sans);margin-top:.2em}
.pr-meta-keywords{font-size:.8em;color:var(--dsw-alias-label-secondary);font-family:var(--pr-sans);margin-top:.35em}
.pr-meta-label{font-weight:600;color:var(--dsw-alias-label-primary)}
.pr-meta-extra{margin-top:.5em;font-family:var(--pr-sans);font-size:.8em}

/* abstract */
.pr-abstract{margin:1em 0 .35em;padding:.85em 1.1em;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.pr-abstract-title{margin:0 0 .5em;font-size:.86em;font-family:var(--pr-sans);letter-spacing:.08em;text-transform:uppercase;color:var(--dsw-alias-label-secondary)}
.pr-abstract .pr-p{font-size:.96em}

/* sections */
.pr-section{margin-top:.35em}
.pr-sec-anchor{display:block;height:0;scroll-margin-top:14px;visibility:hidden}
.pr-sec-title{margin:1.35em 0 .5em;font-family:var(--pr-sans);font-size:1.13em;line-height:1.35;font-weight:600;display:flex;align-items:baseline;gap:.5em}
.pr-section-l1>.pr-sec-title{font-size:1.28em;border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:.4em;margin-top:1.6em}
:is(.pr-section-l3,.pr-section-l4,.pr-section-l5,.pr-section-l6)>.pr-sec-title{font-size:.96em;margin-top:1em}
.pr-sec-num{flex:none;font-family:var(--pr-mono);font-weight:600;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.pr-section-l1>.pr-sec-title>.pr-sec-num{color:var(--dsw-alias-brand-primary)}
.pr-sec-text{min-width:0}
.pr-sec-run-in{font-style:italic;font-weight:600}

/* round 2: focus-mode banner */
.pr-focusbar{
  display:flex;align-items:center;gap:10px;flex-wrap:wrap;
  margin:.8em 0 .1em;padding:.45em .75em;border:1px solid var(--dsw-alias-brand-primary);border-radius:8px;
  background:var(--dsw-alias-bg-layer-1);font-family:var(--pr-sans);font-size:.8em;color:var(--dsw-alias-label-primary);
}
.pr-focusbar-icon{color:var(--dsw-alias-brand-primary);flex:none}
.pr-focusbar-title{flex:1 1 auto;min-width:0;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-focusbar-hint{font-size:.92em;color:var(--dsw-alias-label-secondary)}

/* blocks */
.pr-block{position:relative;border-radius:4px}
.pr-block-with-gutter{
  display:grid;grid-template-columns:minmax(0,1fr) max-content;column-gap:4px;align-items:start;
}
.pr-block-with-gutter.pr-has-annotations{column-gap:9px}
.pr-block-body{min-width:0}
.pr-block-with-gutter>.pr-block-body{grid-column:1;grid-row:1}
.pr-block-with-gutter>:not(.pr-block-body,.pr-gutter){grid-column:1/-1}
.pr-block-changed{border-radius:5px}
.pr-gutter{grid-column:2;grid-row:1;justify-self:end;padding-top:3px;opacity:0;transition:opacity .14s ease}
.pr-block:hover>.pr-gutter,.pr-gutter:focus-within{opacity:1}
.pr-has-annotations>.pr-gutter{opacity:1}
.pr-gutter-btn{
  display:flex;align-items:center;justify-content:center;min-width:22px;min-height:22px;
  padding:0 4px;border:1px solid var(--dsw-alias-border-l2);border-radius:5px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);cursor:pointer;
}
.pr-gutter-btn:hover{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.pr-gutter-has,.pr-gutter-has:hover{flex-direction:column;align-items:stretch;gap:3px;padding:0;border:0;background:none}
.pr-gutter-mark{
  display:flex;align-items:center;justify-content:center;gap:4px;min-width:36px;min-height:20px;padding:0 4px;
  color:var(--pr-review-ink);background:rgba(var(--pr-review-rgb),.10);
  border:1px solid rgba(var(--pr-review-rgb),.29);border-radius:6px;
  transition:background-color .16s ease,border-color .16s ease;
}
.pr-gutter-has:hover .pr-gutter-mark,.pr-gutter-has:focus-visible .pr-gutter-mark{
  background:rgba(var(--pr-review-rgb),.17);border-color:rgba(var(--pr-review-rgb),.52);
}
.pr-gutter-count{font:600 11px/1 var(--pr-sans);font-variant-numeric:tabular-nums}

[data-review-stage="open"]{--pr-review-rgb:217,158,33;--pr-review-ink:#875800}
[data-review-stage="followup"]{--pr-review-rgb:124,58,237;--pr-review-ink:#6a35b3}
[data-review-stage="replied"]{--pr-review-rgb:47,111,235;--pr-review-ink:#235ab7}
[data-review-stage="applied"]{--pr-review-rgb:31,136,61;--pr-review-ink:#216d40}
body[data-ds-dark-theme] [data-review-stage="open"]{--pr-review-rgb:240,180,92;--pr-review-ink:#f7c984}
body[data-ds-dark-theme] [data-review-stage="followup"]{--pr-review-rgb:176,130,255;--pr-review-ink:#d2adff}
body[data-ds-dark-theme] [data-review-stage="replied"]{--pr-review-rgb:96,165,250;--pr-review-ink:#a6cbff}
body[data-ds-dark-theme] [data-review-stage="applied"]{--pr-review-rgb:87,190,119;--pr-review-ink:#99e2ac}

/* paragraphs + sentences */
.pr-p{margin:0 0 .85em;text-indent:1.6em;text-align:justify;text-justify:inter-ideograph;overflow-wrap:break-word}
.pr-annotated>.pr-block-body>:is(.pr-p,.pr-eq){
  background:rgba(var(--pr-review-rgb),.085);box-shadow:0 0 0 1px rgba(var(--pr-review-rgb),.34);
  border-radius:5px;transition:background-color .2s ease,box-shadow .2s ease;
}
.pr-noindent{text-indent:0}
.pr-center{text-align:center;text-indent:0}
.pr-sent{border-radius:2px;transition:background-color .06s linear}
.pr-sent.pr-hl{background:var(--pr-hl-bg);box-shadow:0 0 0 1px var(--pr-hl-bg)}
/* round 3: persistent selection — blue, stays until replaced/cleared; declared
 * after hover/diff rules so it wins visually without hiding diff word colors */
.pr-sent.pr-selected{
  text-decoration:underline var(--pr-sel-line) 1.5px;
  text-underline-offset:.2em;
}
.pr-zh{
  margin:-.2em 0 .9em;padding:2px 0 2px .75em;border-left:2px solid var(--dsw-alias-border-l1);
  font-size:.9em;line-height:1.72;color:var(--dsw-alias-label-secondary);
  text-align:justify;text-indent:0;
}
.pr-zh-sent{border-radius:2px}
/* round 3 diff semantics: insert=very light green, delete=very light red + red
 * strike-through, modified sentences have NO amber/yellow background at all. */
.pr-sent-mod{background:transparent}
.pr-sent-add{background:var(--pr-diff-ins-bg);border-radius:3px}
.pr-ins{background:var(--pr-diff-ins-bg);color:inherit;border-radius:2px;text-decoration:none;padding:0 .04em}
.pr-del{
  color:var(--pr-diff-del-color);background:var(--pr-diff-del-bg);
  text-decoration:line-through;text-decoration-thickness:1px;
  border-radius:2px;padding:0 .04em;
}
/* "仅看改后内容" (prefs.hideDeleted): accepted view — no deleted words/panels */
.pr-hide-deleted .pr-sent-add{background:transparent}
.pr-hide-deleted .pr-del{display:none}
.pr-collapsed{
  display:flex;align-items:center;gap:6px;width:100%;margin:.55em 0;padding:.4em .7em;
  border:1px dashed var(--dsw-alias-border-l2);border-radius:6px;background:transparent;
  color:var(--dsw-alias-label-secondary);font:inherit;font-family:var(--pr-sans);font-size:.78em;
  cursor:pointer;text-align:left;
}
.pr-collapsed:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.pr-collapsed-open{margin-top:.15em;font-size:.75em}

/* equations — round 2: numbers are absolutely positioned at the RIGHT of the
 * formula (single equations previously fell below because .pr-eq-single
 * inherited .pr-eq's flex-direction:column). */
.pr-eq{margin:.8em 0;display:block}
.pr-eq-row{position:relative;display:block;padding:0 4.6em 0 1.5em;margin:.3em 0}
.pr-eq-row.pr-eq-single{padding:0 4.6em;margin:.8em 0}
.pr-eq-body{display:block;text-align:center;overflow-x:auto;overflow-y:hidden;padding:2px 0;font-family:var(--pr-serif)}
.pr-eq-body .katex-display{margin:2px 0}
.pr-eq-num{
  position:absolute;right:0;top:50%;transform:translateY(-50%);
  min-width:3.4em;text-align:right;white-space:nowrap;
  color:var(--dsw-alias-label-secondary);font-family:var(--pr-mono);
  font-size:.8em;font-variant-numeric:tabular-nums;
}
.pr-math{white-space:nowrap}
.pr-math-display{display:block;text-align:center;margin:.5em 0}

/* lists */
.pr-list{margin:.5em 0 .9em;padding-left:1.8em}
.pr-list li{margin:.25em 0}
.pr-list-ordered{list-style:decimal}
.pr-list-bullet{list-style:disc}
.pr-li > .pr-zh{margin-top:-.1em;margin-bottom:.5em}

/* figures + tables */
.pr-figure{margin:1em 0;text-align:center}
.pr-figure-images{display:flex;justify-content:center;align-items:center;gap:clamp(8px,1.6vw,20px);flex-wrap:wrap}
.pr-figure-img{
  width:min(100%,65rem,max(70%,32rem,var(--pr-figure-source-width,0px)));
  max-width:100%;max-height:min(82dvh,55rem);height:auto;object-fit:contain;border-radius:4px;
}
.pr-figure[data-multiple] .pr-figure-img{width:min(100%,max(17rem,var(--pr-figure-source-width,46%)))}
@supports(content-visibility:auto){
  .pr-doc :is(.pr-block-p,.pr-block-eq,.pr-block-figure,.pr-block-table,.pr-block-bib)>.pr-block-body{
    content-visibility:auto;contain-intrinsic-block-size:auto 7rem;
  }
  .pr-doc .pr-block-eq>.pr-block-body{contain-intrinsic-block-size:auto 5rem}
  .pr-doc :is(.pr-block-figure,.pr-block-table)>.pr-block-body{contain-intrinsic-block-size:auto 18rem}
}
.pr-figure-caption,.pr-table-caption{margin-top:.45em;font-family:var(--pr-sans);font-size:.8em;line-height:1.65;color:var(--dsw-alias-label-secondary);text-align:justify}
.pr-caption-label{font-weight:600;color:var(--dsw-alias-label-primary)}
.pr-caption-text{display:inline}
/* round 2: PDF figures that could not be converted to PNG */
.pr-pdfcard{
  display:inline-flex;align-items:center;gap:.6em;margin:.4em auto;padding:.6em .9em;max-width:100%;
  border:1px dashed var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);
  color:var(--dsw-alias-label-primary);text-decoration:none;font-family:var(--pr-sans);font-size:.8em;cursor:pointer;
}
.pr-pdfcard:hover{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
.pr-pdfcard > .pr-icon{color:var(--dsw-alias-brand-primary)}
.pr-pdfcard-body{display:flex;flex-direction:column;gap:2px;min-width:0;text-align:left}
.pr-pdfcard-name{font-family:var(--pr-mono);font-size:.95em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:34em}
.pr-pdfcard-hint{font-size:.95em;color:var(--dsw-alias-label-secondary)}
.pr-inline-pdfcard{
  display:inline-flex;align-items:center;gap:4px;padding:0 .4em;margin:0 .1em;
  border:1px dashed var(--dsw-alias-border-l2);border-radius:4px;
  color:var(--dsw-alias-brand-primary);font-size:.85em;text-decoration:none;
}
.pr-inline-pdfcard:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-table-wrap{margin:1em 0;overflow-x:auto}
.pr-table{border-collapse:collapse;width:100%;font-family:var(--pr-sans);font-size:.84em}
.pr-table th,.pr-table td{padding:.35em .65em;vertical-align:top;line-height:1.55}
.pr-table thead th{border-bottom:1px solid var(--dsw-alias-label-secondary);font-weight:600;text-align:left}
.pr-table tbody tr:last-child td{border-bottom:1px solid var(--dsw-alias-border-l2)}
.pr-table-rules th,.pr-table-rules td{border-top:1px solid var(--dsw-alias-border-l2);border-bottom:1px solid var(--dsw-alias-border-l2)}
.pr-align-l{text-align:left}
.pr-align-c{text-align:center}
.pr-align-r{text-align:right}

/* Theorem headings sit beside the first paragraph, as they do in LaTeX. */
.pr-theorem{margin:1em 0;padding:.65em .9em;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-1)}
.pr-thm-head{margin-bottom:.25em}
.pr-thm-label{font-weight:700}
.pr-thm-label-ieee{font-weight:400;font-style:italic}
.pr-thm-proof{background:transparent;border-style:dashed}
details.pr-thm-proof{padding:0;position:relative}
.pr-proof-summary{
  display:flex;align-items:center;justify-content:space-between;gap:.8em;list-style:none;
  margin:0;padding:.48em .9em;cursor:pointer;user-select:none;border-radius:8px;text-align:start;
}
.pr-proof-summary::-webkit-details-marker{display:none}
.pr-proof-summary>.pr-thm-label{min-width:0;overflow-wrap:anywhere}
.pr-proof-summary:is(:hover,:focus-visible),details.pr-thm-proof:not([open])>.pr-proof-summary{
  background:var(--dsw-alias-bg-layer-1);
}
.pr-proof-summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.pr-proof-action{
  display:inline-flex;align-items:center;gap:4px;flex:none;padding:3px 7px;
  font:500 clamp(12px,.76em,16px)/1.5 var(--pr-sans);color:var(--dsw-alias-label-secondary);
  border-radius:6px;
}
.pr-proof-summary:is(:hover,:focus-visible) .pr-proof-action{color:var(--dsw-alias-brand-primary)}
details.pr-thm-proof[open]>.pr-proof-summary .pr-proof-expand,
details.pr-thm-proof:not([open])>.pr-proof-summary .pr-proof-collapse{display:none}
details.pr-thm-proof[open]>.pr-proof-summary .pr-proof-action svg{transform:rotate(90deg)}
@media(prefers-reduced-motion:no-preference){.pr-proof-action svg{transition:transform .15s ease}}
details.pr-thm-proof[open]{padding:.65em .9em}
details.pr-thm-proof[open]:not(.pr-proof-inline)>.pr-proof-summary{margin:-.38em -.45em .25em;padding:.38em .45em}
.pr-proof-inline[open]>.pr-proof-summary{
  position:absolute;z-index:1;inset-inline-start:.9em;top:.65em;
  width:1.5em;height:1.76em;justify-content:center;padding:0;
}
.pr-proof-inline[open]>.pr-proof-summary>.pr-thm-label{display:none}
.pr-proof-inline[open]>.pr-proof-summary .pr-proof-action{padding:0}
.pr-proof-inline[open]>.pr-proof-summary .pr-proof-collapse{
  position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap;
}
.pr-proof-leading{cursor:pointer}
.pr-proof-leading:hover{color:var(--dsw-alias-brand-primary)}
.pr-thm-qed{text-align:right;font-size:.9em;color:var(--dsw-alias-label-secondary);margin-top:2px}
.pr-theorem .pr-p:last-child{margin-bottom:0}
.pr-block-theorem>.pr-gutter{padding-top:1.6em}
.pr-block-theorem.pr-annotated>.pr-block-body>.pr-theorem>.pr-thm-body>.pr-block:not(.pr-annotated)>.pr-block-body>.pr-p,
.pr-block-theorem.pr-annotated>.pr-block-body>.pr-theorem>.pr-thm-head{
  background:rgba(var(--pr-review-rgb),.085);box-shadow:0 0 0 1px rgba(var(--pr-review-rgb),.34);border-radius:5px;
}

/* round 2: algorithm block */
.pr-algorithm{margin:1em 0;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.pr-alg-head{
  display:flex;align-items:baseline;gap:.55em;padding:.5em .8em;border-bottom:1px solid var(--dsw-alias-border-l1);
  background:var(--dsw-alias-bg-layer-2);font-family:var(--pr-sans);font-size:.85em;font-weight:600;
}
.pr-alg-label{flex:none;color:var(--dsw-alias-label-primary)}
.pr-alg-caption{flex:1 1 auto;min-width:0;font-weight:500;color:var(--dsw-alias-label-secondary);text-align:left}
.pr-alg-body{padding:.35em 0;font-family:var(--pr-mono);font-size:.8em;line-height:1.65}
.pr-alg-step{display:flex;align-items:baseline;gap:.45em;padding:.14em .8em;white-space:pre-wrap;overflow-wrap:break-word}
.pr-alg-step:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-alg-keyword{flex:none;font-weight:700;color:var(--dsw-alias-brand-primary);font-family:var(--pr-sans)}
.pr-alg-suffix{font-family:var(--pr-sans);color:var(--dsw-alias-brand-primary)}
.pr-alg-num{flex:none;min-width:3ch;text-align:right;color:var(--dsw-alias-label-secondary);font-size:.9em}
.pr-alg-runs{min-width:0;font-family:var(--pr-serif);font-size:1.08em}
.pr-alg-zh{margin:0 .8em .3em;padding:0 0 0 .55em;border-left:2px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-family:var(--pr-serif);font-size:.82em;line-height:1.65}
.pr-alg-zh .pr-zh{margin:0;border-left:none;padding-left:0}
.pr-alg-caption-zh .pr-zh{margin:.15em .8em .35em;border-left:none;padding-left:0}

/* headings inside sections */
.pr-heading{font-family:var(--pr-sans);margin:1.1em 0 .5em;font-weight:600;font-size:1em;display:flex;align-items:baseline;gap:.5em}
.pr-heading-2{font-size:.98em}
.pr-heading-3,.pr-heading-4,.pr-heading-5{font-size:.94em;color:var(--dsw-alias-label-secondary)}
.pr-heading-num{font-family:var(--pr-mono);font-size:.82em;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}

/* code + raw + bib */
.pr-codeblock{margin:1em 0;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;overflow:hidden;background:var(--dsw-alias-bg-layer-1)}
.pr-code-lang{padding:.2em .7em;font-size:.68em;font-family:var(--pr-mono);color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l1);text-transform:uppercase;letter-spacing:.06em}
.pr-pre{margin:0;padding:.6em .75em;overflow:auto;font-family:var(--pr-mono);font-size:.78em;line-height:1.6;color:var(--dsw-alias-label-primary)}
.pr-inline-code{font-family:var(--pr-mono);font-size:.9em;padding:1px 4px;border-radius:4px;background:var(--dsw-alias-bg-layer-2)}
.pr-raw{margin:.8em 0;border:1px dashed var(--dsw-alias-border-l2);border-radius:6px;padding:.4em .65em;font-family:var(--pr-sans);font-size:.78em;color:var(--dsw-alias-label-secondary)}
.pr-raw-summary{cursor:pointer;font-weight:500}
.pr-raw-pre{max-height:340px;overflow:auto;margin:.35em 0 0;font-family:var(--pr-mono);font-size:.95em;white-space:pre-wrap;word-break:break-word}
.pr-bib{margin:1.4em 0 0;padding-top:.7em;border-top:1px solid var(--dsw-alias-border-l1)}
.pr-bib-title{font-family:var(--pr-sans);font-size:.95em;font-weight:600;margin:0 0 .45em}
.pr-bib-list{margin:0;padding-left:0;list-style:none;font-size:.84em;line-height:1.6}
.pr-bib-item{display:flex;gap:.5em;margin:.22em 0;text-align:left}
.pr-bib-num{flex:none;min-width:2.1em;font-family:var(--pr-mono);font-size:.9em;color:var(--dsw-alias-label-secondary)}
.pr-bib-text{min-width:0}
.pr-doc-warnings{margin-top:2em;font-family:var(--pr-sans);font-size:.72em;color:var(--dsw-alias-label-secondary)}
.pr-doc-warnings summary{cursor:pointer;margin-bottom:4px}

/* diff strip + deleted sentences */
.pr-diffbar{
  display:flex;align-items:center;justify-content:space-between;gap:.7em;flex-wrap:wrap;
  margin:.9em 0 .2em;padding:.4em .7em;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;
  background:var(--dsw-alias-bg-layer-1);font-family:var(--pr-sans);font-size:.78em;color:var(--dsw-alias-label-secondary);
}
.pr-deleted{margin:.5em 0 .8em;padding:.4em .7em;border:1px dashed var(--dsw-alias-border-l2);border-radius:6px;font-family:var(--pr-sans);font-size:.78em;color:var(--dsw-alias-label-secondary)}
.pr-deleted-summary{cursor:pointer}
.pr-deleted-list{margin:.4em 0 0;padding-left:1.2em}
.pr-deleted-item{margin:.2em 0;line-height:1.5}
.pr-deleted-file{font-family:var(--pr-mono);font-size:.9em;opacity:.8}
.pr-deleted-text{text-decoration:line-through;text-decoration-color:var(--pr-diff-del-color);color:var(--pr-diff-del-color)}

/* misc inline */
.pr-ref,.pr-cite{font-family:var(--pr-sans);font-size:.92em;color:var(--dsw-alias-brand-primary)}
.pr-link{color:var(--dsw-alias-brand-primary);text-decoration:underline;text-underline-offset:2px}
.pr-footnote{font-family:var(--pr-sans);font-size:.75em;color:var(--dsw-alias-brand-primary);cursor:help}
.pr-inline-img{max-width:100%;height:auto;vertical-align:middle}
.pr-raw-run{color:var(--dsw-alias-label-secondary);font-style:italic}
`);

  /* ------------------------------------------------------------ primitives -- */
  PR.cssParts.push(`
.pr-btn{
  display:inline-flex;align-items:center;justify-content:center;gap:.4em;min-height:30px;padding:0 .8em;
  border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary);font:inherit;font-size:.96em;cursor:pointer;white-space:nowrap;
  transition:background .12s ease,border-color .12s ease,color .12s ease;
}
.pr-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.pr-btn:disabled{opacity:.55;cursor:default}
.pr-btn-sm{min-height:30px;padding:0 .7em;font-size:.95em;border-radius:5px}
.pr-btn-lg{min-height:36px;padding:0 1.2em;font-size:1em;border-radius:8px}
.pr-btn-primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff)}
.pr-btn-primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);opacity:.9}
.pr-btn-ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.pr-btn-ghost:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.pr-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.pr-btn-danger:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.pr-btn-label{display:inline-block}
.pr-btn-active,.pr-btn-active:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
/* round 2/3: body-size stepper (em-scaled with the UI tier, right toolbar) */
.pr-fontctl-wrap{display:inline-flex;align-items:center;gap:.4em;min-width:0}
.pr-fontctl{
  display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:7px;
  border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);
}
.pr-fontctl-label{font-size:.82em;color:var(--dsw-alias-label-secondary);white-space:nowrap;margin-right:.15em}
.pr-fontctl-btn{
  width:1.7em;height:1.7em;min-width:22px;min-height:22px;padding:0;border:none;border-radius:5px;background:transparent;
  color:var(--dsw-alias-label-secondary);font:inherit;font-size:.9em;line-height:1;cursor:pointer;
}
.pr-fontctl-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.pr-fontctl-btn:disabled{opacity:.4;cursor:default}
.pr-fontctl-value{
  height:1.7em;min-width:3.2em;padding:0 .3em;border:none;border-radius:5px;background:transparent;
  color:var(--dsw-alias-label-primary);font:inherit;font-family:var(--pr-mono);font-size:.82em;
  font-variant-numeric:tabular-nums;cursor:pointer;
}
.pr-fontctl-value:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-ibtn{
  display:inline-flex;align-items:center;justify-content:center;position:relative;flex:none;
  min-width:32px;min-height:32px;padding:0;border:1px solid transparent;border-radius:6px;
  background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;
}
.pr-ibtn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.pr-ibtn.pr-active{color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
.pr-ibtn:disabled{opacity:.45;cursor:default}
.pr-ibtn-badge{
  position:absolute;top:-3px;right:-3px;min-width:14px;height:14px;padding:0 3px;border-radius:7px;
  background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff);
  font-family:var(--pr-mono);font-size:9.5px;line-height:14px;text-align:center;
}
.pr-spinner{
  display:inline-block;flex:none;border-radius:50%;box-sizing:border-box;
  border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);
  animation:pr-spin .8s linear infinite;
}
.pr-select{
  height:1.9em;min-height:26px;padding:0 .4em;border:1px solid var(--dsw-alias-border-l2);border-radius:5px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:.88em;
}
.pr-select-sm{min-height:24px;font-size:.85em}
.pr-toggle-wrap{display:inline-flex;align-items:center;gap:.4em;font-size:.88em;color:var(--dsw-alias-label-secondary)}
.pr-toggle{
  position:relative;flex:none;width:32px;height:19px;padding:0;border:none;border-radius:10px;
  background:var(--dsw-alias-border-l2);cursor:pointer;transition:background .15s ease;
}
.pr-toggle-on{background:var(--dsw-alias-brand-primary)}
.pr-toggle-knob{
  position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;
  background:var(--dsw-alias-bg-layer-1);transition:transform .15s ease;
}
.pr-toggle-on .pr-toggle-knob{transform:translateX(13px);background:var(--dsw-alias-label-primary-foreground,#fff)}
.pr-toggle-label{white-space:nowrap}
.pr-checkbox{display:inline-flex;align-items:center;gap:.4em;font-size:.88em;color:var(--dsw-alias-label-primary);cursor:pointer}
.pr-checkbox input{accent-color:var(--dsw-alias-brand-primary);margin:0}
.pr-field{display:flex;flex-direction:column;gap:.28em;margin-bottom:.7em}
.pr-field-inline{flex-direction:row;align-items:center;gap:.55em}
.pr-field-label{font-size:.88em;font-weight:600;color:var(--dsw-alias-label-primary)}
.pr-field-control{display:flex;align-items:center;gap:.45em;min-width:0}
.pr-field-hint{font-size:.8em;color:var(--dsw-alias-label-secondary)}
.pr-pill{
  display:inline-flex;align-items:center;gap:.28em;height:1.4em;padding:0 .5em;border-radius:.45em;
  font-family:var(--pr-mono);font-size:.74em;line-height:1.4em;white-space:nowrap;
}
.pr-pill-muted{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.pr-pill-brand{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary)}
.pr-pill-error{background:var(--pr-diff-del-bg);color:var(--dsw-alias-state-error-primary)}
.pr-pill-success{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-state-success-primary)}
.pr-pill-warn{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-state-warn-primary)}

/* modal + toast (font sizes follow the UI tier in em) */
.pr-root{
  --pr-dialog-ink:#000;
  --pr-dialog-placeholder:#70757e;
}
body[data-ds-dark-theme] .pr-root,.pr-root[data-comfort],
.pr-root:has(.pr-landing[data-cover-dim]) :is(.pr-modal-mask,.prfx-modal-backdrop){
  --pr-dialog-ink:#f0f5ff;
  --pr-dialog-placeholder:#a4abb6;
}
.pr-root :is(.pr-modal,.prfx-modal,.prfx-anno-dialog,.pr-hint,.prfx-selpop,.prfx-stats-pop,
  .pr-help-options,.pr-ctxmenu,.prfx-ctxmenu,.pr-tour-card,.prfx-sent-review-tip){
  --dsw-alias-label-primary:var(--pr-dialog-ink);
  --dsw-alias-label-secondary:var(--pr-dialog-ink);
  color:var(--pr-dialog-ink);
}
.pr-root :is(.pr-modal,.prfx-modal,.prfx-anno-dialog) :is(input,textarea)::placeholder{
  color:var(--pr-dialog-placeholder);opacity:1;
}
.pr-modal-mask{
  position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;
  padding:24px;background:rgba(0,0,0,.38);
}
.pr-modal{
  display:flex;flex-direction:column;max-width:calc(100vw - 48px);max-height:calc(100vh - 96px);
  border:1px solid var(--dsw-alias-border-l1);border-radius:10px;overflow:hidden;
  background:var(--dsw-alias-bg-overlay);box-shadow:0 14px 44px rgba(0,0,0,.28);
}
.pr-modal-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:.75em;padding:.75em 1em;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.pr-modal-title{font-size:.98em;font-weight:600}
.pr-modal-body{flex:1 1 auto;min-height:0;overflow:auto;padding:1.1em;font-size:.92em;line-height:1.6}
.pr-modal-foot{flex:none;display:flex;align-items:center;justify-content:flex-end;gap:.55em;padding:.7em 1em;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.pr-toast{
  position:absolute;right:16px;bottom:16px;z-index:90;display:flex;align-items:flex-start;gap:.5em;
  max-width:min(460px,calc(100% - 32px));padding:.6em .75em;border-radius:8px;
  border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay);
  color:var(--dsw-alias-label-primary);box-shadow:0 8px 28px rgba(0,0,0,.2);
  font-size:.88em;line-height:1.5;animation:pr-fade .16s ease;
}
.pr-toast > .pr-icon{margin-top:1px;flex:none}
.pr-toast-msg{flex:1 1 auto;min-width:0;word-break:break-word}
.pr-toast-close{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:1.4em;height:1.4em;min-width:18px;min-height:18px;
  border:none;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0;margin-top:1px;
}
.pr-toast-close:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.pr-toast-error{border-color:var(--dsw-alias-state-error-primary)}
.pr-toast-error > .pr-icon{color:var(--dsw-alias-state-error-primary)}
.pr-toast-success > .pr-icon{color:var(--dsw-alias-state-success-primary)}
.pr-toast-info > .pr-icon{color:var(--dsw-alias-brand-primary)}

/* crash fallback */
.pr-crash{display:flex;align-items:center;justify-content:center;padding:32px;overflow:auto}
.pr-crash-card{
  max-width:620px;width:100%;display:flex;flex-direction:column;align-items:flex-start;gap:10px;
  padding:24px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:10px;
  background:var(--dsw-alias-bg-layer-1);
}
.pr-crash-card > .pr-icon{color:var(--dsw-alias-state-error-primary)}
.pr-crash-title{margin:0;font-size:1.3em}
.pr-crash-msg{width:100%;max-height:160px;overflow:auto;margin:0;padding:8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);font-family:var(--pr-mono);font-size:.82em;white-space:pre-wrap;word-break:break-word}
`);

  /* -------------------------------------------------------------- landing --- */
  PR.cssParts.push(`
@font-face{
  font-family:"Allura";src:url("/paperread/assets/fonts/allura-latin.woff2") format("woff2");
  font-style:normal;font-weight:400;font-display:swap;
}
@property --pr-edge-wave{syntax:"<percentage>";inherits:false;initial-value:-28%}
.pr-landing{
  --pr-cover-stage-height:75cqh;
  --pr-cover-header-height:clamp(44px,8.5cqh,78px);
  --pr-home-row-height:clamp(40px,6.8cqh,63px);
  --pr-home-control-height:clamp(30px,5.2cqh,38px);
  --pr-cover-page:var(--pr-cover-base);
  --dsw-alias-bg-base:color-mix(in srgb,#fff 88%,var(--pr-cover-page));
  --dsw-alias-bg-layer-1:color-mix(in srgb,#fff 76%,var(--pr-cover-page));
  --dsw-alias-bg-layer-2:color-mix(in srgb,#fff 65%,var(--pr-cover-page));
  --dsw-alias-bg-overlay:#fff;--dsw-alias-border-l1:#263c6426;--dsw-alias-border-l2:#233c7137;
  --dsw-alias-label-primary:#142442;--dsw-alias-label-secondary:#384b68;--dsw-alias-label-primary-foreground:#fff;
  --dsw-alias-brand-primary:#2f6feb;
  --pr-cover-ink:#174289;
  --pr-cover-shadow:color-mix(in srgb,rgba(32,47,80,.18),rgba(0,6,20,.72) calc(var(--pr-cover-night) * 100%));
  display:flex;align-items:stretch;justify-content:center;
  padding:0 clamp(13px,4vw,54px) clamp(8px,2.5cqh,50px);position:relative;isolation:isolate;
  overflow:clip;
  background-color:var(--pr-cover-page);
  color:var(--dsw-alias-label-primary);
}
.pr-landing[data-cover-dim]{
  --dsw-alias-bg-base:color-mix(in srgb,#142345 77%,var(--pr-cover-page));
  --dsw-alias-bg-layer-1:color-mix(in srgb,#203457 77%,var(--pr-cover-page));
  --dsw-alias-bg-layer-2:color-mix(in srgb,#294165 73%,var(--pr-cover-page));
  --dsw-alias-bg-overlay:var(--dsw-alias-bg-layer-1);--dsw-alias-border-l1:#bacdff43;--dsw-alias-border-l2:#d2dcff61;
  --dsw-alias-label-primary:#fbf9ff;--dsw-alias-label-secondary:#dae6fc;--dsw-alias-label-primary-foreground:#102342;
  --dsw-alias-brand-primary:#adcaff;--dsw-alias-state-error-primary:#fda6a6;
  --pr-cover-ink:#e5eaff;
  --dsw-alias-state-warn-primary:#fbc87d;--dsw-alias-state-success-primary:#86e5b2;
}
.pr-root[data-cover-skin="minimal"] .pr-landing{
  --pr-cover-page:#fff;--pr-cover-night:0;--pr-cover-ink:#2358aa;
  --dsw-alias-bg-base:#fff;--dsw-alias-bg-layer-1:#fff;--dsw-alias-bg-layer-2:#f2f5f8;
  --dsw-alias-bg-overlay:#fff;--dsw-alias-label-primary:#142338;--dsw-alias-label-secondary:#465c75;
  --dsw-alias-label-primary-foreground:#fff;--dsw-alias-brand-primary:#2a63bd;
  --dsw-alias-border-l1:#dce4ec;--dsw-alias-border-l2:#ced9e5;
  color-scheme:light;
}
.pr-root[data-cover-skin="minimal"] .pr-landing :is(.pr-app-icon,.pr-landing-emblem-art){filter:none;transform:none}
.pr-root[data-cover-skin="minimal"] :is(.pr-landing-openbar,.pr-recent-list){box-shadow:none}
.pr-root:not([data-cover-skin="ornate"]) .prfx-wordcount{backdrop-filter:none}
.pr-cover-scenery{
  position:absolute;inset:0 0 auto;height:calc(var(--pr-cover-stage-height) + 14vh);
  pointer-events:none;z-index:-2;overflow:hidden;
  mask-image:linear-gradient(to bottom,#000 61%,#000e 70%,#0009 81%,#0003 92%,transparent);
}
.pr-cover-scenery::after{
  content:'';position:absolute;inset:0;z-index:2;
  background:
    linear-gradient(180deg,var(--pr-cover-header-shade,transparent) calc(var(--pr-cover-header-height) * .68),transparent 23%),
    radial-gradient(ellipse 61% 34% at 50% 48%,var(--pr-cover-title-shade,transparent),transparent);
}
.pr-root[data-cover-skin="ornate"] .pr-landing[data-cover-period="noon"]{
  --pr-cover-header-ink:#f5faff;
  --pr-cover-header-rule:#d5ebff55;
  --pr-cover-header-shade:#051d4f8f;
  --pr-cover-title-ink:#fff;
  --pr-cover-ink:#fff;
  --dsw-alias-label-secondary:#233d5c;
}
.pr-root[data-cover-skin="ornate"] .pr-landing[data-cover-dim]{
  --pr-cover-header-ink:#f8fbff;
  --pr-cover-header-rule:#d5ebff59;
  --pr-cover-header-shade:#08173886;
  --pr-cover-title-shade:#090f3a53;
  --pr-cover-ink:#f0f3ff;
}
.pr-cover-art{
  --pr-scene-position:50% 50%;
  --pr-air-dx:4%;
  --pr-air-dy:1.5%;
  --pr-air-time:170s;
  position:absolute;inset:0;overflow:hidden;isolation:isolate;
  background:var(--pr-scene-palette);
}
.pr-cover-art[data-cover-layer="preload"]{visibility:hidden}
.pr-cover-sky-transition{
  position:absolute;inset:0;z-index:1;will-change:opacity;
  background:
    radial-gradient(ellipse 66% 42% at 16% 66%,color-mix(in oklab,var(--pr-sky-low),var(--pr-sky-light) 28%),transparent 76%),
    radial-gradient(ellipse 72% 53% at 93% 81%,color-mix(in oklab,var(--pr-sky-low),var(--pr-sky-bottom) 70%),transparent 76%),
    radial-gradient(ellipse 72% 60% at 73% 32%,color-mix(in oklab,var(--pr-sky-high),var(--pr-sky-light) 22%),transparent 79%),
    linear-gradient(180deg,var(--pr-sky-top),var(--pr-sky-high) 36%,var(--pr-sky-low) 68%,var(--pr-sky-bottom));
  animation:pr-cover-sky-veil 1.15s cubic-bezier(.48,0,.44,.86) both;
}
.pr-cover-sky-transition[data-phase="reveal"]{
  animation:pr-cover-sky-reveal 1.4s cubic-bezier(.50,.16,.42,1) both;
}
@keyframes pr-cover-sky-veil{from{opacity:0}to{opacity:1}}
@keyframes pr-cover-sky-reveal{from{opacity:1}to{opacity:0}}
@media(prefers-reduced-motion:reduce){.pr-cover-sky-transition[data-phase]{animation-duration:1ms}}
.pr-cover-art-image,.pr-cover-clouds{
  position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:var(--pr-scene-position);
  opacity:.87;
}
.pr-cover-clouds{visibility:hidden}
@media (prefers-reduced-motion:no-preference){
  .pr-cover-clouds[data-ready]{visibility:visible}
  .pr-cover-art:has(.pr-cover-clouds[data-ready]) .pr-cover-art-image{visibility:hidden}
  .pr-cover-art:has(.pr-cover-clouds[data-ready]) .pr-cover-atmosphere{display:none}
}
.pr-cover-atmosphere{
  position:absolute;inset:0;background:var(--pr-scene-art) var(--pr-scene-position)/cover no-repeat;
  mask-image:var(--pr-air-mask);opacity:0;scale:1.15;
}
.pr-cover-atmosphere-near{
  --pr-air-mask:var(--pr-near-mask);
  --pr-air-dx:var(--pr-near-dx,7%);
  --pr-air-dy:var(--pr-near-dy,-2.5%);
  --pr-air-time:128s;
}
.pr-cover-radiance{
  position:absolute;inset:var(--pr-radiance-inset);background:var(--pr-radiance);
  mix-blend-mode:screen;opacity:0;
}
.pr-cover-art[data-cover-art="dawn"]{
  --pr-scene-position:21% 47%;--pr-air-dx:4.5%;--pr-air-dy:-1.4%;
  --pr-air-mask:radial-gradient(ellipse 51% 23% at 65% 65%,#000 12%,transparent 100%);
  --pr-near-mask:radial-gradient(ellipse 46% 29% at 9% 85%,#000 16%,transparent 100%);
  --pr-near-dx:8%;
  --pr-radiance-inset:22% 51% 16% -5%;
  --pr-radiance:radial-gradient(ellipse 45% 54% at 48% 40%,#fff3bd83, #ffda9b30 40%,transparent 78%),
    radial-gradient(ellipse 40% 10% at 48% 81%,#ffdd9c6b,transparent 100%),
    radial-gradient(ellipse 26% 3% at 46% 90%,#ffdfab54,transparent 100%);
}
.pr-cover-art[data-cover-art="morning"]{
  --pr-scene-position:73% 55%;--pr-air-dx:5.5%;--pr-air-dy:-1.9%;
  --pr-air-mask:radial-gradient(ellipse 32% 48% at 84% 60%,#000 20%,transparent 100%);
  --pr-near-mask:radial-gradient(ellipse 47% 31% at 7% 76%,#000 14%,transparent 100%);
  --pr-radiance-inset:12% -15% 23% 54%;
  --pr-radiance:radial-gradient(ellipse 57% 53% at 48% 53%,#fff8e984,#faefde2b 46%,transparent 85%);
}
.pr-cover-art[data-cover-art="day"]{
  --pr-scene-position:48% 48%;--pr-air-dx:6%;--pr-air-dy:-2.7%;
  --pr-air-mask:radial-gradient(ellipse 51% 39% at 18% 75%,#000 14%,transparent 100%);
  --pr-near-mask:radial-gradient(ellipse 43% 34% at 88% 8%,#000 12%,transparent 97%);
  --pr-near-dx:8.5%;--pr-near-dy:-4%;
  --pr-radiance-inset:-34% -13% 41% 45%;
  --pr-radiance:radial-gradient(ellipse 59% 65% at 65% 42%,#eefbff82,#c1eaff2e 46%,transparent 85%);
}
.pr-cover-art[data-cover-art="dusk"]{
  --pr-scene-position:78% 31%;--pr-air-dx:5%;--pr-air-dy:-1.2%;
  --pr-air-mask:radial-gradient(ellipse 58% 33% at 19% 80%,#000 14%,transparent 100%);
  --pr-near-mask:radial-gradient(ellipse 31% 43% at 102% 29%,#000 24%,transparent 100%);
  --pr-near-dx:6.8%;--pr-near-dy:-2%;
  --pr-radiance-inset:35% -13% 0 63%;
  --pr-radiance:radial-gradient(ellipse 53% 21% at 62% 28%,#ffb5ec83,#eab4ff27 60%,transparent 100%),
    radial-gradient(ellipse 40% 36% at 65% 55%,#bdb8ff53,transparent 100%);
}
.pr-cover-art[data-cover-art="night"]{
  --pr-scene-position:69% 54%;
  --pr-air-mask:radial-gradient(ellipse 43% 37% at 67% 7%,#000 28%,transparent 100%);
  --pr-near-mask:radial-gradient(ellipse 36% 41% at 97% 25%,#000 23%,transparent 100%);
  --pr-radiance-inset:51% -19% 7% -7%;
  --pr-radiance:radial-gradient(ellipse 63% 21% at 35% 46%,#60b8ff77,#2c80ff3b 51%,transparent 100%);
}
.pr-cover-art[data-cover-art="night"] .pr-cover-atmosphere{mix-blend-mode:screen}
.pr-cover-art[data-cover-art="night"] .pr-cover-atmosphere-near{scale:1.09}
.pr-cover-art[data-cover-art="night"] .pr-cover-atmosphere-ground{
  --pr-air-dx:4%;--pr-air-dy:.7%;
  --pr-air-mask:radial-gradient(ellipse 60% 18% at 16% 91%,#000 18%,transparent 100%);
  mix-blend-mode:normal;scale:1.04;
}
.pr-cover-flock{
  position:absolute;top:27%;left:31%;width:110px;height:65px;color:#3e2941;
}
.pr-cover-swallow{position:absolute;left:0;top:29px;width:25px;height:16px;rotate:-9deg}
.pr-cover-swallow:nth-child(2){left:41px;top:0;scale:.84}
.pr-cover-swallow:nth-child(3){left:68px;top:26px;scale:.63}
.pr-cover-swallow::before,.pr-cover-swallow::after{
  content:'';position:absolute;top:0;width:55%;height:100%;background:currentColor;
  clip-path:polygon(100% 58%,71% 46%,34% 30%,0 17%,26% 49%,60% 65%,100% 77%);
  transform-origin:right 62%;
}
.pr-cover-swallow::after{left:44%;scale:-1 1}
.pr-cover-glider{
  position:absolute;top:32%;left:65%;width:clamp(56px,6vw,100px);height:30px;rotate:-16deg;
  filter:drop-shadow(1px 2px 2px #285797b3);color:#f6fcff;
}
.pr-cover-glider i,.pr-cover-glider b{position:absolute;inset:0;background:currentColor}
.pr-cover-glider i{
  background:linear-gradient(170deg,#fff 35%,#cfeeff 51%,#537caa 80%);
  clip-path:polygon(0 9%,48% 42%,95% 18%,100% 19%,58% 52%,49% 58%,44% 56%,6% 15%);
}
.pr-cover-glider b{clip-path:polygon(29% 76%,37% 60%,51% 39%,57% 38%,57% 46%,40% 69%,46% 76%,46% 82%,35% 76%,30% 83%)}
.pr-cover-night-sky{
  position:absolute;inset:3% 4% 24%;
  opacity:.62;
  mask-image:linear-gradient(#000 68%,rgba(0,0,0,.66) 88%,transparent);
}
.pr-cover-stars{position:absolute;inset:0}
.pr-cover-star{
  position:absolute;translate:-50% -50%;aspect-ratio:1;width:var(--pr-star-size);border-radius:50%;
  background:radial-gradient(circle closest-side,var(--pr-star-color) 25%,
    color-mix(in srgb,var(--pr-star-color) 56%,transparent) 56%,transparent 100%);
  opacity:var(--pr-star-rest);
}
.pr-cover-stars-near .pr-cover-star::after{
  content:'';position:absolute;inset:-110%;border-radius:50%;
  background:radial-gradient(circle closest-side,color-mix(in srgb,var(--pr-star-color) 44%,transparent),transparent);
}
.pr-cover-stars-near .pr-cover-star:nth-child(4n+1)::before{
  content:'';position:absolute;inset:-120%;
  background:radial-gradient(ellipse 47% 5%,#e9f3ff94,transparent),radial-gradient(ellipse 6% 47%,#e9f3ff94,transparent);
}
.pr-cover-meteor{
  --pr-meteor-travel:calc(clamp(185px,27vw,580px) * var(--pr-meteor-size));
  --pr-meteor-length:calc(clamp(70px,14vw,234px) * var(--pr-meteor-size));
  position:absolute;width:0;height:0;rotate:var(--pr-meteor-angle);opacity:0;
}
.pr-cover-meteor-tail{
  position:absolute;right:0;top:0;width:var(--pr-meteor-length);height:calc(9px * var(--pr-meteor-size));
  translate:0 -50%;transform-origin:right center;
  background:linear-gradient(90deg,transparent,#7296e233 29%,#9bc6ffad 76%,#daf2ff 100%);
  clip-path:polygon(0 49%,68% 36%,94% 3%,100% 30%,100% 70%,94% 97%,68% 64%,0 51%);
  filter:drop-shadow(0 0 5px #94c7ff9c);
}
.pr-cover-meteor-head{
  position:absolute;width:calc(27px * var(--pr-meteor-size));height:calc(20px * var(--pr-meteor-size));
  translate:-70% -50%;border-radius:50%;
  background:radial-gradient(ellipse 31% 27% at 70% 50%,#fff 7%,#edfcff 29%,#aad7ff9c 58%,transparent 100%),
    radial-gradient(ellipse 50% 47% at 61% 50%,#b7e9ff87,#77b0f13d 50%,transparent 100%);
}
.pr-landing-card{width:100%;max-width:1100px;min-height:0;display:flex;flex-direction:column}
.pr-landing-top{
  flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;
  height:var(--pr-cover-header-height);
  border-bottom:0;
}
.pr-landing-brand{display:inline-flex;align-items:center;gap:6px;min-width:0}
.pr-app-icon{display:block;object-fit:contain;flex:none;user-select:none;pointer-events:none}
.pr-logo{filter:drop-shadow(0 2px 4px rgba(42,87,178,.19))}
.pr-landing-brand-name{font-size:1.21em;font-weight:700;letter-spacing:-.028em;color:var(--pr-cover-header-ink,var(--dsw-alias-label-primary))}
.pr-landing-period{
  margin-inline-start:8px;padding-inline-start:12px;border-inline-start:1px solid currentColor;
  white-space:nowrap;color:var(--pr-cover-header-ink,var(--dsw-alias-label-secondary));font-size:12px;font-weight:600;
}
@media(max-width:600px){
  .pr-landing{--pr-cover-header-height:clamp(44px,8.5cqh,65px)}
  .pr-landing-period{margin-inline-start:4px;padding-inline-start:8px}
  .pr-landing-period-local{display:none}
}
@media(max-width:440px),(max-height:640px){
  .pr-landing{--pr-cover-stage-height:70cqh}
}
@media(max-width:410px){
  .pr-landing-brand{position:relative}
  .pr-landing-period{position:absolute;top:calc(100% - 5px);left:52px;border:0;margin:0;padding:0}
}
.pr-landing-top-actions{display:inline-flex;align-items:center;gap:7px;flex:none}
.pr-landing-top-actions :is(.pr-btn-ghost,.pr-ibtn,.pt-home-account):not(.pr-help-options *){
  color:var(--pr-cover-header-ink,var(--dsw-alias-label-primary));
}
.pr-landing-top-actions :is(.pr-btn-ghost,.pr-ibtn,.pt-home-account):not(.pr-help-options *):is(:hover,:focus-visible){
  background:color-mix(in srgb,currentColor 14%,transparent);
}
.pr-landing-top-actions :is(.pr-btn-ghost,.pr-ibtn,.pt-home-account):not(.pr-help-options *):focus-visible{outline-color:currentColor}
.pr-help-menu{position:relative}
.pr-help-options{
  position:absolute;top:calc(100% + 8px);right:0;z-index:30;min-width:156px;padding:5px;
  display:grid;gap:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;
  background:var(--dsw-alias-bg-layer-1);box-shadow:0 12px 35px rgba(15,23,42,.14);animation:pr-tour-in .18s ease-out;
}
.pr-help-options .pr-btn{justify-content:flex-start;white-space:nowrap}
.pr-tour-invitation{border-radius:18px;animation:pr-tour-in .24s ease-out}
.pr-tour-welcome-copy{outline:none;padding:4px 4px 2px}
.pr-tour-welcome-copy h2{margin:.7em 0 .28em;font-size:1.7em;font-weight:700;letter-spacing:-.025em;line-height:1.25}
.pr-tour-welcome-copy p{margin:.35em 0;line-height:1.65;color:var(--dsw-alias-label-secondary)}
.pr-tour-welcome-copy .pr-tour-error{color:var(--dsw-alias-label-primary);font-weight:600}
.pr-tour-emblem{margin-left:-7px;filter:drop-shadow(0 3px 5px rgba(42,87,178,.17))}
.pr-tour-layer{position:fixed;inset:0;z-index:65;pointer-events:none;overflow:hidden;--pr-tour-success:#197259}
.pr-tour-layer[data-suspended]{visibility:hidden}
body[data-ds-dark-theme] .pr-tour-layer{--pr-tour-success:#70dbb8}
.pr-tour-scrim{position:absolute;inset:0;background:rgba(12,22,43,.34);animation:pr-fade .2s ease-out}
.pr-tour-spotlight{
  position:absolute;opacity:0;border:2px solid #76a8ff;border-radius:10px;
  box-shadow:0 0 0 200vmax rgba(12,22,43,.42),0 0 0 4px rgba(118,168,255,.2);
  transition:opacity .2s ease,border-color .25s ease,box-shadow .25s ease;
}
.pr-tour-spotlight-visible{opacity:1}
.pr-tour-spotlight-done{border-color:#56c4a3;box-shadow:0 0 0 200vmax rgba(12,22,43,.36),0 0 0 4px rgba(86,196,163,.2)}
.pr-tour-card{
  position:absolute;pointer-events:auto;top:0;left:0;width:min(365px,max(252px,45vw),calc(100vw - 28px));
  max-height:calc(100vh - 28px);overflow:hidden;padding:14px 17px 15px;
  display:flex;flex-direction:column;opacity:0;
  border:1px solid var(--dsw-alias-border-l1);border-radius:16px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  font-size:var(--pr-ui-font-size);box-shadow:0 14px 42px rgba(10,20,40,.28);
  transition:translate .3s cubic-bezier(.2,.76,.28,1),opacity .2s ease,border-color .25s ease;
}
.pr-tour-card[data-positioned="true"]{opacity:1}
.pr-tour-confirming{border-color:color-mix(in srgb,var(--pr-tour-success) 48%,var(--dsw-alias-border-l1))}
.pr-tour-card-head,.pr-tour-card-foot{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px}
.pr-tour-card-controls{display:flex;align-items:center;gap:3px}
.pr-tour-card-head>span{color:var(--dsw-alias-label-secondary);font-size:.83em;font-weight:650;font-variant-numeric:tabular-nums}
.pr-tour-progress{flex:none;height:3px;margin:4px 0 13px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.pr-tour-progress>span{display:block;height:100%;background:var(--dsw-alias-brand-primary);border-radius:inherit;transition:width .22s ease}
.pr-tour-step-copy{min-height:0;overflow:auto;
  animation:pr-tour-copy-in .27s cubic-bezier(.2,.76,.28,1)}
.pr-tour-step-copy h2{margin:0 0 .42em;font-size:1.32em;line-height:1.25;letter-spacing:-.018em;outline:none}
.pr-tour-step-copy p{margin:0 0 .8em;color:var(--dsw-alias-label-secondary);line-height:1.6}
.pr-tour-step-copy .pr-tour-try{color:var(--dsw-alias-brand-primary);margin:0 0 .46em}
.pr-tour-feedback{display:flex;align-items:center;gap:6px;min-height:1.45em;margin:0 0 .6em;color:var(--dsw-alias-label-secondary);font-size:.82em;line-height:1.4}
.pr-tour-feedback:has(svg){color:var(--pr-tour-success);font-weight:600}
.pr-tour-confirming .pr-tour-feedback svg{animation:pr-tour-in .26s ease-out}
.pr-tour-card-foot{border-top:1px solid var(--dsw-alias-border-l1);padding-top:11px;margin-top:3px}
.pr-tour-finish{width:min(465px,calc(100vw - 28px));padding:15px 20px 17px}
.pr-tour-finish .pr-tour-step-copy{text-align:center;padding:.85em .65em .55em}
.pr-tour-finish .pr-tour-step-copy h2{font-size:1.52em;line-height:1.3}
.pr-tour-finish .pr-tour-card-foot{flex-wrap:wrap;justify-content:center}
.pr-tour-award{position:relative;isolation:isolate;width:184px;height:128px;margin:0 auto 15px;--pr-proof-ink:#324e72;--pr-proof-rule:#b2becd}
.pr-tour-proof-mat{position:absolute;inset:10px 8px 7px;border-radius:12px;
  background:radial-gradient(circle,#5d75973b .65px,transparent .9px) center/8px 8px,
    linear-gradient(140deg,#dfe7f1ba,#dfe7f11c 78%);mask-image:radial-gradient(ellipse,#000 30%,transparent 76%)}
.pr-tour-proof-back,.pr-tour-proof-sheet{position:absolute;width:68px;height:93px;top:17px;left:57px;border-radius:4px;
  border:1px solid #98aabd;box-shadow:0 6px 12px #233c5c2b}
.pr-tour-proof-back{rotate:-15deg;translate:-9px 5px;
  background:repeating-linear-gradient(180deg,transparent 0 6px,#aab9ca79 7px 8px) 7px 9px/42px 48px no-repeat,#d7e1ed;
  animation:pr-tour-proof-back 440ms var(--pr-ease-out) both}
.pr-tour-proof-sheet{rotate:7deg;translate:5px -1px;
  background:linear-gradient(155deg,#fff,#f1f5fa 94%);animation:pr-tour-proof-front 485ms 50ms var(--pr-ease-out) both}
.pr-tour-proof-sheet::before{content:"";position:absolute;inset:7px;border:1px solid #bdc9d737;border-radius:1px}
.pr-tour-proof-heading,.pr-tour-proof-lines,.pr-tour-proof-table,.pr-tour-proof-fold{position:absolute;display:block}
.pr-tour-proof-heading{top:13px;left:12px;width:27px;height:3px;border-radius:1px;background:var(--pr-proof-ink);
  box-shadow:0 6px 0 -1px #657b9b}
.pr-tour-proof-lines{top:29px;left:12px;width:42px;height:26px;
  background:repeating-linear-gradient(180deg,var(--pr-proof-rule) 0 1px,transparent 1px 5px)}
.pr-tour-proof-table{top:60px;left:12px;width:36px;height:16px;border:1px solid #8da0b7;
  background:linear-gradient(90deg,transparent 43%,#8da0b7 43% 47%,transparent 47%),
    repeating-linear-gradient(180deg,transparent 0 4px,#aab8c8 4px 5px)}
.pr-tour-proof-fold{right:-1px;top:-1px;width:16px;height:16px;
  background:linear-gradient(45deg,#a1b3c8 2%,#e4ebf4 49%,var(--dsw-alias-bg-layer-1) 50%);
  border-radius:0 4px 0 2px}
.pr-tour-proof-seal{position:absolute;display:grid;place-items:center;top:72px;left:108px;width:39px;height:39px;rotate:-10deg;
  border-radius:50%;border:1px solid #426487;color:#385c83;background:#edf3fa;
  box-shadow:0 1px 2px #0b213638,inset 0 0 0 2px #f9fbfe,inset 0 0 0 3px #52729691;
  animation:pr-tour-proof-seal 440ms 260ms cubic-bezier(.23,.81,.35,1) both}
.pr-tour-proof-seal::after{content:"";position:absolute;inset:5px;border-radius:50%;border:1px dotted #52729691}
.pr-tour-proof-seal svg path{stroke-dasharray:22;animation:pr-motion-ink 290ms 420ms var(--pr-ease-out) both}
.pr-tour-explore{display:inline-flex;align-items:center;gap:6px;padding:4px 8px;margin:3px 0 0;border:0;border-radius:5px;
  background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:.88em;font-weight:600;cursor:pointer;
  transition:background-color var(--pr-motion-control) var(--pr-ease-out)}
.pr-tour-explore svg{transition:translate var(--pr-motion-control) var(--pr-ease-settle)}
.pr-tour-explore:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-tour-explore:hover svg{translate:3px 0}
@keyframes pr-tour-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@keyframes pr-tour-copy-in{from{opacity:.2;translate:0 4px}to{opacity:1;translate:none}}
@media(max-height:560px){
  .pr-tour-card{padding:8px 12px}
  .pr-tour-progress{margin:2px 0 6px}
  .pr-tour-card-foot{padding-top:5px}
}
@keyframes pr-tour-proof-back{from{opacity:0;translate:-4px 12px;rotate:-6deg}to{opacity:1;translate:-9px 5px;rotate:-15deg}}
@keyframes pr-tour-proof-front{from{opacity:0;translate:14px 7px;rotate:13deg}to{opacity:1;translate:5px -1px;rotate:7deg}}
@keyframes pr-tour-proof-seal{0%{opacity:0;translate:0 -7px;scale:1.17}52%{opacity:1;translate:0 0;scale:.96}100%{opacity:1;translate:0;scale:1}}
@media(prefers-reduced-motion:reduce){
  .pr-tour-step-copy{animation:none}
  .pr-tour-card,.pr-tour-spotlight,.pr-tour-progress>span{transition:none}
  .pr-tour-explore:hover svg{translate:none}
}
@media(max-width:650px){
  .pr-demo-project .pr-sidebar{width:min(var(--pr-toc-width),32vw)}
  .pr-demo-project .pr-readerpane{min-width:0}
}
.pr-landing-hero{
  /* Keep the project's controls in flow and size the lettering to the height
     that actually remains, including when the recent list grows. */
  flex:1;min-height:0;max-height:calc(var(--pr-cover-stage-height) - var(--pr-cover-header-height));
  container:pr-home-hero/size;
  display:grid;justify-items:center;align-content:center;gap:clamp(4px,5%,32px);
  text-align:center;position:relative;isolation:isolate;
  padding-block:clamp(3px,1.2cqh,12px) clamp(6px,4cqh,62px);
  --pr-cover-emblem-size:clamp(32px,min(31cqh,25vw),144px);
}
.pr-landing-emblem{
  width:var(--pr-cover-emblem-size);height:calc(var(--pr-cover-emblem-size) * .69);
  position:relative;display:block
}
.pr-landing-emblem-surface{
  position:absolute;left:50%;top:50%;translate:-50% -50%;
  width:var(--pr-cover-emblem-size);height:var(--pr-cover-emblem-size);
}
.pr-landing-emblem-art{position:absolute;inset:0}
.pr-landing-emblem .pr-app-icon{
  position:absolute;inset:0;width:100%;height:100%;
}
.pr-landing-emblem .pr-app-icon{filter:drop-shadow(var(--pr-emblem-cast,0px 0px) 11px var(--pr-cover-shadow))}
.pr-landing-quote{margin:0;max-width:100%;padding-bottom:clamp(4px,5cqh,36px);text-align:center}
.pr-landing-lettering{position:relative;isolation:isolate}
.pr-landing-greeting{
  margin:0;max-width:100%;font-weight:400;color:var(--pr-cover-title-ink,var(--dsw-alias-label-primary));
}
.pr-landing-greeting-lead,.pr-landing-greeting-script{
  display:block;white-space:nowrap;font-family:"Allura","Segoe Script","URW Chancery L",cursive;
  font-weight:400;letter-spacing:normal;
}
.pr-landing-greeting-lead{
  font-size:clamp(20px,min(6.3vw,20cqh),96px);line-height:1.04;
  -webkit-text-stroke:.017em currentColor;
}
.pr-landing-greeting-script{
  color:var(--pr-cover-ink);
  font-size:clamp(22px,min(8.5vw,25cqh),121px);line-height:1.13;
  -webkit-text-stroke:.015em currentColor;
}
.pr-landing[data-cover-dim] .pr-landing-greeting{text-shadow:0 2px 12px #1023496e}
.pr-landing-ground{
  --pr-ground-bleed:min(12vw,156px);
  position:absolute;inset:100% calc(-1 * var(--pr-ground-bleed)) auto;
  height:clamp(27px,7vh,52px);z-index:-1;overflow:clip;pointer-events:none;user-select:none;
  mask-image:linear-gradient(#000 5%,rgba(0,0,0,.65) 48%,transparent),
    linear-gradient(90deg,transparent,#000 13%,#000 87%,transparent);
  mask-composite:intersect;
}
.pr-landing-projection{
  position:absolute;inset:auto var(--pr-ground-bleed) 100%;
  transform-origin:left bottom;
  color:color-mix(in srgb,var(--dsw-alias-brand-primary) 65%,var(--dsw-alias-label-primary));
  filter:blur(.85px);
}
.pr-landing-projection-sun{transform:var(--pr-cover-sun-projection);opacity:calc(.25 * var(--pr-cover-sun))}
.pr-landing-projection-moon{transform:var(--pr-cover-moon-projection);opacity:calc(.16 * var(--pr-cover-moon))}
.pr-landing-openbar,.pr-recent,.pr-landing .pr-errorbanner{width:min(100%,720px);align-self:center;flex:none}
.pr-landing-openbar,.pr-recent-list{
  --pr-home-frame-radius:14px;
  --pr-home-frame-border:0px;
  --pr-home-inner-radius:max(0px,calc(var(--pr-home-frame-radius) - var(--pr-home-frame-border) - var(--pr-home-frame-padding)));
  padding:var(--pr-home-frame-padding);border-width:var(--pr-home-frame-border);
  border-radius:var(--pr-home-frame-radius);
}
.pr-landing-openbar{
  --pr-home-frame-padding:clamp(4px,1cqh,8px);
  display:grid;grid-template-columns:max-content minmax(0,1fr) max-content;align-items:center;gap:clamp(4px,1.15cqh,8px);
  border-style:solid;border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);
  box-shadow:0 2px 5px rgba(15,23,42,.035),0 10px 26px rgba(15,23,42,.045);
}
.pr-workspaces{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:min(720px,100%);align-self:center;gap:clamp(10px,1.6vw,20px)}
.pr-landing .pr-workspace{
  position:relative;grid-column:auto;width:100%;min-width:0;grid-template-columns:auto 1fr auto;
  gap:clamp(10px,1.25vw,18px);padding:clamp(10px,2cqh,19px) clamp(14px,2vw,28px);
  text-align:start;cursor:pointer;font:inherit;color:inherit;border-radius:20px;
  background:color-mix(in srgb,var(--dsw-alias-bg-base) 82%,transparent)
}
.pr-workspace:disabled{cursor:wait}
.pr-workspace-label{display:grid;gap:3px;line-height:1.3}
.pr-workspace-label strong{font-size:clamp(18px,2vw,24px);font-weight:680;letter-spacing:-.035em}
.pr-workspace-label span{font-size:.91em;opacity:.8}
.pr-workspace-mark{width:clamp(40px,min(7vw,7.8cqh),68px);filter:drop-shadow(0 4px 6px #2952ce24);overflow:visible}
.pr-workspace>svg:not(.pr-workspace-mark){opacity:.65}
.pr-workspace:focus-visible{outline:3px solid var(--dsw-alias-brand-primary);outline-offset:3px}
.pr-write-open{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center;--pr-home-control-height:38px}
.pr-write-open .pr-write-folder{grid-column:1/-1;justify-content:center;height:42px}
.pr-write-open .pr-path-input{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:9px}
.pr-write-open .pr-path-input:focus{border-color:var(--dsw-alias-brand-primary)}
@media(prefers-reduced-motion:no-preference){
  .pr-workspace .pr-mark-detail,.pr-workspace>svg{transition:translate .26s var(--pr-ease-out)}
  .pr-workspace:enabled:hover>.pr-workspace-mark{translate:0 -2px}
  .pr-workspace:enabled:hover>svg:not(.pr-workspace-mark){translate:3px;opacity:1}
  .pr-landing-library:hover .pr-mark-detail{translate:0 -4px}
  .pr-landing-pick:hover .pr-mark-detail{translate:3px -3px}
}
@media(max-width:610px){
  .pr-landing .pr-workspace{grid-template-columns:1fr;justify-items:center;text-align:center;gap:4px;padding:10px 4px}
  .pr-workspace>svg:not(.pr-workspace-mark){display:none}
  .pr-workspace-label strong{font-size:clamp(15px,4.6vw,20px)}
}
@media(max-height:540px){
  .pr-landing .pr-workspace{padding-block:6px}
  .pr-workspace-label span{display:none}
  .pr-workspace-mark{width:32px}
}
.pr-path-input{
  min-width:0;width:100%;height:var(--pr-home-control-height);padding:0 8px;border:none;border-radius:var(--pr-home-inner-radius);
  background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:.9em;outline:none;
}
.pr-path-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:1;text-overflow:ellipsis}
.pr-landing .pr-inline-warn{margin-top:1.1em}
.pr-landing .pr-errorbanner{margin:0 0 clamp(4px,1cqh,14px);max-height:24cqh;overflow:auto}
.pr-recent{margin-top:clamp(7px,2.4cqh,38px);display:flex;flex-direction:column;gap:clamp(4px,1cqh,11px)}
.pr-recent-label{margin:0;padding-left:2px;font-size:.98em;font-weight:640;color:var(--dsw-alias-label-primary)}
.pr-recent-list{
  --pr-home-frame-padding:4px;
  --pr-home-row-border:1px;
  display:flex;flex-direction:column;gap:1px;border-style:solid;border-color:var(--dsw-alias-border-l1);
  background:var(--dsw-alias-bg-base);
}
[data-cover-surface="ink"],[data-cover-surface="glass"]{position:relative}
.pr-cover-baseline{display:inline-block;width:0;height:0;vertical-align:baseline}
.pr-cover-edge{
  --pr-edge-inset:12px;
  position:absolute;top:calc(-1 * var(--pr-edge-inset));left:calc(-1 * var(--pr-edge-inset));
  width:calc(100% + 2 * var(--pr-edge-inset));height:calc(100% + 2 * var(--pr-edge-inset));
  pointer-events:none;z-index:1;
}
[data-cover-surface="glass"] .pr-cover-edge{--pr-edge-inset:13px}
.pr-cover-edge-crest{
  opacity:0;
  mask-image:linear-gradient(var(--pr-edge-flow-angle,90deg),transparent calc(var(--pr-edge-wave) - 26%),
    rgba(0,0,0,.3) calc(var(--pr-edge-wave) - 12%),#000 var(--pr-edge-wave),
    rgba(0,0,0,.45) calc(var(--pr-edge-wave) + 9%),transparent calc(var(--pr-edge-wave) + 22%));
}
.pr-recent-card{
  position:relative;display:flex;align-items:center;gap:9px;width:100%;min-height:var(--pr-home-row-height);padding:0 10px 0 0;text-align:left;
  border:var(--pr-home-row-border) solid transparent;border-radius:var(--pr-home-inner-radius);
  background:transparent;color:var(--dsw-alias-label-primary);font:inherit;
}
.pr-recent-open{
  flex:1 1 auto;min-width:0;min-height:calc(var(--pr-home-row-height) - 2 * var(--pr-home-row-border));
  padding:clamp(3px,.8cqh,9px) 0 clamp(3px,.8cqh,9px) 13px;
  display:flex;align-items:center;gap:12px;text-align:left;color:inherit;font:inherit;
  border:0;border-radius:max(0px,calc(var(--pr-home-inner-radius) - var(--pr-home-row-border)));background:none;
}
.pr-recent-open:where(button){cursor:pointer}
.pr-recent-open:focus-visible,.pr-recent-time:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.pr-recent-open:focus-visible{outline-offset:-2px}
.pr-recent-card-disabled{opacity:.55}
.pr-recent-card-disabled .pr-recent-open{cursor:default}
.pr-recent-card-editing{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px rgba(47,111,235,.14);cursor:default}
.pr-recent-card:not(.pr-recent-card-disabled,.pr-recent-card-editing):is(:hover,:focus-within){
  background-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,var(--dsw-alias-bg-base));
  border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent);
}
.pr-recent-rename-input{
  width:100%;box-sizing:border-box;height:2em;padding:0 .5em;border-radius:6px;
  border:1px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary);font:inherit;font-size:.94em;font-weight:600;outline:none;
}
.pr-ctxmenu{
  position:fixed;z-index:1200;min-width:172px;padding:5px;border-radius:11px;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay);
  box-shadow:0 14px 36px rgba(15,23,42,.18),0 2px 6px rgba(15,23,42,.06);
  display:flex;flex-direction:column;gap:2px;user-select:none;animation:pr-fade .1s ease;
}
.pr-ctxmenu-item{
  display:flex;align-items:center;gap:9px;width:100%;padding:7px 10px;border:none;border-radius:7px;
  background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:.88em;
  cursor:pointer;text-align:left;line-height:1.35;
}
.pr-ctxmenu-item:hover{background:var(--dsw-alias-bg-layer-2)}
.pr-ctxmenu-item-danger{color:var(--dsw-alias-state-error-primary)}
.pr-ctxmenu-item-danger:hover{background:rgba(217,48,38,.09)}
.pr-ctxmenu-sep{height:1px;background:var(--dsw-alias-border-l1);margin:3px 6px}
.pr-recent-icon{
  flex:none;width:clamp(28px,5.4cqh,38px);aspect-ratio:1;display:flex;align-items:center;
}
.pr-recent-icon .pr-workspace-mark{width:100%;height:100%;filter:drop-shadow(0 2px 3px #2952ce17)}
.pr-recent-card[data-kind=read] .pr-recent-dir{font-family:inherit}
.pr-recent-meta{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;line-height:1.24}
.pr-recent-name{font-size:.96em;font-weight:600;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-recent-dir{font-family:var(--pr-mono);font-size:.78em;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-recent-cta{
  flex:none;display:inline-flex;align-items:center;gap:4px;font-size:.84em;font-weight:500;
  color:var(--dsw-alias-label-secondary);padding:4px 7px;border-radius:7px;
}
.pr-recent-open:not(:disabled):is(:hover,:focus-visible) .pr-recent-cta{color:var(--dsw-alias-brand-primary)}
.pr-recent-time{
  flex:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;
  inline-size:6.3em;box-sizing:border-box;padding:3px 6px;border-radius:7px;
  border:1px solid color-mix(in srgb,var(--dsw-alias-border-l2) 64%,transparent);
  background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 62%,var(--dsw-alias-bg-base));
  color:var(--dsw-alias-label-secondary);font-size:.72em;font-weight:575;
  font-variant-numeric:tabular-nums;white-space:nowrap;cursor:help;
}
.pr-recent-time>svg{flex:none}
.pr-recent-time-value{overflow:hidden;text-overflow:ellipsis;min-width:0}
.pr-recent-time:is(:hover,:focus-visible){
  background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,var(--dsw-alias-bg-base));
  color:var(--dsw-alias-brand-primary);
}
.pr-recent-scroll::-webkit-scrollbar{display:none}
.pr-recent-scroll{
  max-height:min(calc(var(--pr-home-row-height) * 3 + 4px),26cqh);
  overflow:auto;overscroll-behavior:contain;scrollbar-width:none;border-radius:inherit;
}
@container pr-home (max-height:485px){
  .pr-landing{--pr-home-row-height:38px}
  .pr-landing-top .pr-logo{width:39px;height:39px}
  .pr-landing-hero{--pr-cover-emblem-size:clamp(26px,min(31cqh,25vw),144px);padding-block:4px 9px}
  .pr-landing .pr-errorbanner{max-height:min(55px,18cqh);padding-block:5px}
  .pr-landing .pr-errorbanner-title{display:inline;margin-inline-end:.45em}
  .pr-landing .pr-errorbanner-msg{display:inline;margin:0}
  .pr-landing-card:has(>.pr-errorbanner) .pr-landing-hero{
    --pr-cover-emblem-size:clamp(20px,min(29cqh,25vw),110px);
    gap:3px;padding-block:8px 3px;
  }
  .pr-recent-label{line-height:1.25}
  .pr-recent-meta{gap:0;line-height:1.2}
  .pr-recent-open{padding-block:2px}
  .pr-recent-list[data-many-projects] .pr-recent-card{gap:4px;padding-inline-end:5px}
  .pr-recent-list[data-many-projects] .pr-recent-cta>span{display:none}
}
@container pr-home (max-height:380px){
  .pr-landing-hero{padding-block:8px 2px}
}
.pr-root .pr-modal-mask:has(>.pr-guide-dialog){z-index:2050}
.pr-root button.pr-guide-link{
  display:inline-grid;place-items:center;flex:none;vertical-align:middle;width:26px;height:26px;padding:0;margin:0;
  border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;opacity:.72;
}
.pr-root button.pr-guide-link:hover,.pr-root button.pr-guide-link:focus-visible{opacity:1;
  background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);color:var(--dsw-alias-brand-primary)
}
.pr-modal:is(.pr-guide-dialog,.pr-settings-dialog){
  height:calc(100dvh - clamp(32px,7dvh,112px));max-height:calc(100dvh - 32px);
}
.pr-modal.pr-guide-dialog{
  --guide-line:color-mix(in srgb,var(--pr-dialog-ink) 9%,transparent);
  --guide-fill:color-mix(in srgb,var(--pr-dialog-ink) 6%,transparent);
  --guide-muted:color-mix(in srgb,var(--pr-dialog-ink) 65%,transparent);
  --guide-indent:clamp(16px,2.6cqi,28px);
  max-width:calc(100vw - 28px);container:pr-guide / inline-size;border-radius:23px
}
.pr-guide-dialog .pr-modal-head{padding:14px 22px;border-color:var(--guide-line);background:var(--dsw-alias-bg-overlay)}
.pr-guide-dialog .pr-modal-title{font-size:1.12em;font-weight:620;letter-spacing:-.02em}
.pr-guide-dialog .pr-modal-head .pr-ibtn{border-radius:50%}
.pr-guide-dialog .pr-modal-body{font-size:max(15px,1em);line-height:1.45;display:flex;padding:0;overflow:hidden;min-height:0}
.pr-guide-body{display:grid;grid-template-columns:max(12.4em,24%) minmax(0,1fr);flex:1;min-width:0;min-height:0}
.pr-guide-nav{display:flex;flex-direction:column;min-width:0;min-height:0;padding:19px 0 0;
  border-inline-end:1px solid var(--guide-line);background:var(--dsw-alias-bg-layer-1)}
.pr-guide-filter{display:flex;align-items:center;gap:7px;padding:0 10px;margin:0 13px 17px;min-height:38px;
  border-radius:999px;background:var(--guide-fill);color:var(--guide-muted)}
.pr-guide-filter input{min-width:0;flex:1;background:none;color:var(--pr-dialog-ink);font:inherit;font-size:.92em;border:0;padding:0;outline:none}
.pr-guide-filter input::-webkit-search-cancel-button{display:none}
.pr-guide-filter:has(:focus-visible){box-shadow:inset 0 0 0 1.5px var(--guide-muted)}
.pr-guide-filter button{display:grid;place-items:center;border:0;background:transparent;color:inherit;cursor:pointer;width:21px;height:21px;border-radius:50%;padding:0}
.pr-guide-filter button:hover{background:var(--guide-fill)}
.pr-guide-index{overflow:auto;overscroll-behavior:contain;min-height:0;padding:0 13px 18px}
.pr-guide-group+.pr-guide-group{margin-top:3px}
.pr-guide-nav .pr-btn,.pr-guide-group>button{
  display:flex;align-items:center;justify-content:flex-start;gap:10px;text-align:start;padding:6px 10px;
  font:inherit;font-size:.95em;line-height:1.4;font-weight:450;white-space:normal;color:inherit;min-height:40px;width:100%;
  border:0;box-shadow:none;background:transparent;cursor:pointer;border-radius:12px;overflow-wrap:anywhere
}
.pr-guide-group>button{font-weight:550}
.pr-guide-group>button .pr-icon:last-child{margin-inline-start:auto;color:var(--guide-muted)}
.pr-guide-tabs{display:flex;flex-direction:column;gap:2px}
.pr-guide-group .pr-guide-tabs{margin:1px 0 9px var(--guide-indent)}
.pr-guide-nav .pr-btn:hover:not(:disabled),.pr-guide-group>button:hover{background:var(--guide-fill);color:inherit}
.pr-guide-nav .pr-btn[aria-selected=true],.pr-guide-nav .pr-btn[aria-selected=true]:hover:not(:disabled){
  background:color-mix(in srgb,var(--pr-dialog-ink) 8%,transparent);color:inherit;font-weight:550}
.pr-guide-details{margin:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;min-height:0;min-width:0;
  padding:25px clamp(17px,3.5cqi,36px) 28px}
.pr-guide-details:focus-visible,.pr-guide-nav button:focus-visible,.pr-guide-sec summary:focus-visible{outline:2px solid var(--guide-muted);outline-offset:-2px}
.pr-guide-article{width:100%;animation:pr-motion-in 180ms var(--pr-ease-out) both}
.pr-guide-topic-head h2{margin:0 0 clamp(22px,3.5cqi,34px);font-size:1.63em;line-height:1.25;letter-spacing:-.025em;font-weight:500}
.pr-guide-sec+.pr-guide-sec{border-top:1px solid var(--guide-line)}
.pr-guide-sec summary{display:flex;align-items:center;justify-content:space-between;gap:12px;list-style:none;
  cursor:pointer;font-size:1em;font-weight:550;line-height:1.5;padding:14px 0;position:relative;isolation:isolate;overflow-wrap:anywhere}
.pr-guide-sec summary::-webkit-details-marker{display:none}
.pr-guide-sec summary::before{content:"";position:absolute;inset:3px -9px;z-index:-1;border-radius:10px;transition:background .15s}
.pr-guide-sec summary:hover::before{background:color-mix(in srgb,var(--pr-dialog-ink) 4%,transparent)}
.pr-guide-sec summary svg{flex:none;margin-inline-end:3px;color:var(--guide-muted);transition:transform .18s}
.pr-guide-sec[open]>summary svg,.pr-guide-step[open]>summary svg{transform:rotate(180deg)}
.pr-guide-sec[open]>summary{font-weight:600}
.pr-guide-answer{padding:0 0 16px var(--guide-indent);font-size:.96em}
.pr-guide-sec p{margin:0;text-align:justify;text-align-last:start;text-justify:auto;hyphens:auto;line-height:1.75;overflow-wrap:anywhere}
.pr-guide-sec p+p{margin-top:.55em}
.pr-guide-answer>p+.pr-guide-step{margin-top:10px}
.pr-guide-step summary{padding:10px 0;font-weight:500}
.pr-guide-step[open]>summary{font-weight:600}
.pr-guide-step p{margin-inline-start:var(--guide-indent)}
.pr-guide-step[open]{padding-bottom:9px}
.pr-guide-sec mark{color:inherit;background:none;text-decoration:underline;text-underline-offset:.2em;text-decoration-thickness:1.5px;font-weight:600}
@container pr-guide (max-width:640px){
  .pr-guide-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
  .pr-guide-nav{max-height:34dvh;border-inline-end:0;border-bottom:1px solid var(--guide-line);padding-top:9px}
  .pr-guide-filter{margin-bottom:7px;min-height:34px}
  .pr-guide-index{padding-bottom:7px}
  .pr-guide-details{padding:16px}
  .pr-guide-topic-head h2{font-size:1.35em;margin-bottom:12px}
  .pr-guide-sec summary{padding-block:11px}
  .pr-guide-step summary{padding-block:9px}
}
@media (max-width:535px){
  .pr-landing-top{gap:7px}
  .pr-landing-top-actions{gap:2px}
  .pr-landing-top-actions .pr-btn{padding-inline:6px;gap:4px}
  .pr-landing-hero{padding-inline:5px}
  .pr-landing-openbar{grid-template-columns:minmax(0,1fr) auto}
  .pr-landing-pick{grid-column:1/-1;justify-content:center}
  .pr-path-input{background:var(--dsw-alias-bg-layer-1)}
  .pr-recent-card{padding-inline:0 7px;gap:5px}
  .pr-recent-open{gap:8px;padding-inline-start:8px}
  .pr-recent-cta{padding-inline:3px}
  .pr-recent-cta>span{display:none}
}
@media (max-width:535px) and (max-height:485px){
  .pr-landing-openbar{grid-template-columns:auto minmax(0,1fr) auto}
  .pr-landing-openbar .pr-landing-pick{grid-column:auto;width:var(--pr-home-control-height);padding-inline:0}
  .pr-landing-pick .pr-btn-label{display:none}
}
@media (max-width:410px){
  .pr-landing{padding-inline:13px}
  .pr-landing-brand{gap:3px}
  .pr-logo{width:39px;height:39px}
  .pr-guide-btn .pr-btn-label{display:none}
  .pr-recent-list[data-many-projects] .pr-recent-cta{display:none}
  .pr-recent-list[data-many-projects] .pr-recent-time{inline-size:4.2em;padding-inline:2px;gap:2px}
  .pr-recent-list[data-many-projects] .pr-recent-time>svg{width:11px;height:11px}
}
`);
})();
