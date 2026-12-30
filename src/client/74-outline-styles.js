PR.cssParts.push(`
/* Reserve only the reader and any open right panel when sizing the plan. */
.pr-root[data-writing-plan=true]{
  --wp-right:0px;--wp-min:220px;
  --pr-outline-space:min(max(var(--wp-min),var(--pr-toc-width)),max(min(220px,36vw),calc(100vw - var(--pr-min-reader) - var(--wp-right) - 6px)))}
.pr-root[data-writing-plan=true]:has(.pr-main[data-chat-open=true]){--wp-right:226px}
.pr-root[data-writing-plan=true]:has(.wp-panel[data-view=compare]){--wp-min:440px}
.wp-panel:not([hidden])~*:not(.pm-split){display:none!important}
.wp-panel[hidden]{display:none}
.wp-panel,.wp-tabs,.wp-chip{
 --ink:var(--dsw-alias-label-primary);--sub:var(--dsw-alias-label-secondary);--line:var(--dsw-alias-border-l1);
 --blue:var(--dsw-alias-brand-primary);--tint:color-mix(in srgb,var(--blue) 9%,transparent);
 --paper:var(--dsw-alias-bg-base);--muted:var(--dsw-alias-bg-layer-1)}
.wp-history{display:flex;flex-direction:column;gap:10px;padding:12px;flex:1;min-height:0;color:var(--ink)}
.wp-history-head{display:flex;align-items:center;justify-content:space-between}
.wp-history select,.wp-history pre{margin:0;padding:9px;border:1px solid var(--line);border-radius:8px;color:var(--ink);background:var(--paper);font:inherit}
.wp-history pre{flex:1;min-height:100px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--muted);font: .92em/1.7 var(--pr-mono)}
.wp-history .wp-views{flex:none}
.wp-history small{color:var(--sub);line-height:1.5}
.wp-panel,.wp-source{display:flex;flex-direction:column;flex:1;min-height:0;overflow:auto}
.wp-panel{background:var(--paper);font-size:.96em;line-height:1.6;container-type:inline-size}
.wp-tabs,.wp-views,.wp-tools,.wp-actions{display:flex;gap:4px;align-items:center;flex:none}
.wp-tabs{font-size:clamp(12px,.93em,15px);letter-spacing:0;text-transform:none;min-width:0;gap:2px;flex-wrap:wrap}
.wp-todos:not([hidden]){display:flex;flex-direction:column;min-height:0;flex:1;padding:16px 15px 0;gap:10px}
.wp-todo-head,.wp-todo-line{display:flex;align-items:center;gap:5px}
.wp-todo-head{justify-content:space-between}
.wp-todos .wp-delete-task{padding:6px 0}
.wp-delete-task span{width:100%;max-height:5em;overflow:auto;overflow-wrap:anywhere}
.wp-todo-head span,.wp-todo-list>p,.wp-todo-list summary{color:var(--sub);font-size:13px}
.wp-todos progress{width:100%;height:5px;border:0;accent-color:var(--blue);flex:none}
.wp-todos progress::-webkit-progress-bar{background:var(--muted);border-radius:8px}
.wp-todos progress::-webkit-progress-value{background:var(--blue);border-radius:8px}
.wp-todos form{border:1px solid var(--line);border-radius:12px;padding:8px 9px}
.wp-todos form:focus-within{border-color:var(--blue)}
.wp-todos .wp-new-task,.wp-todos select{background:transparent;border:0;color:var(--ink);font:inherit;min-width:0}
.wp-todos .wp-new-task{flex:1;outline:none;padding:3px}
.wp-todos select{cursor:pointer;color:var(--sub);font-size:13px;max-width:100%;text-overflow:ellipsis}
.wp-todos select{margin-top:6px}
.wp-todos option{color:var(--ink);background:var(--paper)}
.wp-todo-list{overflow:auto;flex:1;min-height:50px}
.wp-todo-list summary{cursor:pointer;padding:12px 0}
.wp-stage,.wp-progress-notes{color:var(--sub);font-size:12px;overflow-wrap:anywhere}
.wp-stage{margin-left:21px;min-width:0}
.wp-task-meta{display:flex;align-items:center;justify-content:space-between;min-width:0;gap:4px}
.wp-task-meta .wp-task-section{min-width:0}
.wp-todos .wp-task-pin:not(.pr-btn){display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:24px;min-width:24px;flex:none;border-radius:7px;color:var(--sub);font-size:12px}
.wp-todos .wp-task-pin[aria-pressed=true]:not(.pr-btn),.wp-todos .wp-task-pin:not(.pr-btn):hover{background:var(--tint);color:var(--blue)}
.wp-task[data-next-task]>.pr-icon{flex:none;color:var(--blue)}
.wp-map .wp-node[data-root=true]>.wp-card .wp-task[data-next-task]>.pr-icon{color:inherit}
.wp-resume-task{display:flex;align-items:center;gap:9px;margin:8px 10px;padding:8px 10px;flex:none;min-width:0;border:0;border-radius:10px;cursor:pointer;text-align:left;font:inherit;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 8%,transparent)}
.wp-resume-task:hover{background:color-mix(in srgb,currentColor 14%,transparent)}
.wp-resume-task>span{flex:1;min-width:0}
.wp-resume-task :is(strong,small){display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wp-resume-task small{font-size:12px}
.wp-resume-task .wp-md{font:inherit;color:inherit}
.wp-resume-task strong{font-size:14px;font-weight:550;color:var(--dsw-alias-label-primary);margin-top:2px}
.wp-todo-row{padding:12px 0;border-bottom:1px solid var(--line)}
.wp-todo-row>.wp-todo-line{align-items:flex-start;gap:3px}
.wp-todo-row .wp-task{margin:0;align-items:flex-start}
.wp-todo-row .wp-task input{margin-top:.22em}
.wp-task-title{min-width:0;color:var(--ink);font-weight:650;line-height:1.5}
.wp-task-detail{margin:4px 4px 6px 21px;color:var(--sub);font-size:.9em;line-height:1.65;overflow-wrap:anywhere}
.wp-task-meta>span{flex:none;color:var(--blue);font-size:12px}
.wp-todo-row:has(input:checked) .wp-task-detail{opacity:.76}
.wp-task-detail .wp-md{display:block}
.wp-todos .wp-task-pin[aria-pressed=true] svg{fill:currentColor}
.wp-todo-row .wp-task-title,.wp-todo-row .wp-task-detail{word-break:normal;overflow-wrap:anywhere}
.wp-todo-line .wp-task{flex:1;min-width:0;overflow-wrap:anywhere}
.wp-todos button.wp-todo-icon:not(.pr-btn){display:grid;place-items:center;flex:none;width:24px;height:24px;border-radius:7px;color:var(--sub)}
.wp-todos button.wp-task-section:not(.pr-btn){color:var(--sub);font-size:12px;display:block;margin-left:21px;max-width:calc(100% - 22px);white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.wp-todos button.wp-task-section svg{vertical-align:middle}
.wp-todos button.wp-todo-icon:not(.pr-btn):hover,.wp-todos button[type=submit]:not(.pr-btn){background:var(--tint);color:var(--blue)}
.wp-todos button.wp-task-section:not(.pr-btn):hover{color:var(--blue)}
.wp-todos{position:relative}
.wp-todo-head{flex-wrap:wrap}
.wp-filters{display:flex;gap:2px}
.wp-panel .wp-filters button:not(.pr-btn),.wp-panel .wp-fold:not(.pr-btn),.wp-panel .wp-place button:not(.pr-btn){padding:5px 7px;border-radius:8px;font-size:13px;line-height:1.4;color:var(--sub)}
.wp-panel .wp-filters button[aria-pressed=true]:not(.pr-btn){background:var(--tint);color:var(--blue);font-weight:650}
.wp-panel .wp-fold:not(.pr-btn),.wp-pinned,.wp-panel .wp-undo button:not(.pr-btn){color:var(--blue)}
.wp-todos form{position:relative;background:var(--muted);border-color:transparent}
.wp-todos form:focus-within{background:var(--paper)}
.wp-todos .wp-new-task{font-size:14px}
.wp-place button{display:flex;align-items:center;gap:4px;max-width:100%;overflow-wrap:anywhere;text-align:left}
.wp-task-menu,.wp-destinations{position:absolute;z-index:9;display:grid;gap:2px;padding:5px;background:var(--paper);border-radius:13px;border:1px solid var(--line);box-shadow:0 6px 24px #12204020;overflow:auto;box-sizing:border-box}
.wp-task-menu{width:min(172px,95%);max-height:95%}
.wp-destinations{top:100%;left:0;right:0;max-height:min(230px,32vh)}
.wp-panel .wp-task-menu button:not(.pr-btn){display:flex;align-items:center;gap:9px;border-radius:8px;padding:8px 10px;font-size:14px}
.wp-panel .wp-task-menu [data-action=trash]:not(.pr-btn){color:#db4250}
.wp-panel .wp-todos :is(.wp-place,.wp-task-menu,.wp-filters) button:not(.pr-btn):hover{background:var(--tint)}
.wp-undo{display:flex;justify-content:space-between;align-items:center;color:var(--sub);font-size:13px;padding:10px 0}
.wp-undo{background:var(--tint);border-radius:9px;padding:6px 12px}
.wp-todo-row{position:relative;touch-action:pan-y;overflow:hidden;user-select:none;transition:background .16s}
.wp-todo-row .wp-task{cursor:default}
.wp-todo-row .wp-task-title{font-size:15px;font-weight:600}
.wp-todo-row .wp-task-detail{font-size:13px}
.wp-task-meta:empty{display:none}
.wp-stage{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wp-swipe{position:absolute;inset:0 0 0 auto;display:grid;place-items:center;width:var(--swipe,0px);overflow:hidden;background:#dc3545;color:white;transition:width .23s cubic-bezier(.2,.8,.25,1);border-radius:9px}
.wp-todo-row[data-drag=right] .wp-swipe{left:0;right:auto;background:#158552}
.wp-todo-row>:not(.wp-swipe){transition:transform .25s cubic-bezier(.2,.8,.25,1),opacity .15s}
.wp-todo-row[data-armed] :is(.wp-todo-line,.wp-task-meta,.wp-task-detail){transform:translateX(calc(-1 * var(--swipe,0px)));transition:opacity .15s}
.wp-todo-row[data-drag=right] :is(.wp-todo-line,.wp-task-meta,.wp-task-detail){transform:translateX(var(--swipe,0px))}
.wp-todo-row[data-armed=true]{border-radius:10px}
.wp-todo-row[data-armed=true] .wp-swipe{width:100%}
.wp-todo-row[data-armed=true]>:not(.wp-swipe){opacity:0}

.wp-todo-row[data-drag=right] .wp-swipe>:first-child,.wp-todo-row:not([data-drag=right]) .wp-swipe>:last-child{display:none}
.wp-todo-row[data-armed=false] .wp-swipe{transition-duration:60ms}
@media(prefers-reduced-motion:reduce){.wp-todos .wp-todo-row,.wp-todos .wp-todo-row>*{transition:none!important}}
:is(.wp-panel,.wp-tabs) button:not(.pr-btn),.wp-chip{border:0;background:transparent;cursor:pointer;font:inherit;color:inherit;text-align:left;padding:0}
:is(.wp-panel,.wp-tabs) button:disabled{opacity:.45;cursor:default}
.wp-tabs button:not(.pr-btn){padding:5px clamp(3px,.45em,7px);border-radius:9px}
.wp-tabs button[aria-pressed=true]:not(.pr-btn),.wp-chip{color:var(--blue);background:var(--tint)}
.wp-viewbar{display:flex;align-items:center;flex:none;gap:8px;margin:12px 12px 6px}
.wp-panel .wp-outline-fold:not(.pr-btn){display:flex;align-items:center;gap:5px;padding:6px;border-radius:8px;white-space:nowrap;font-size:13px;color:var(--sub)}
.wp-panel .wp-outline-fold:not(.pr-btn):is(:hover,[aria-pressed=true]){background:var(--tint);color:var(--blue)}
.wp-todo-head .wp-fold svg{display:none}
.wp-todo-head .wp-fold span{color:inherit}
@container (max-width:300px){
  .wp-todo-head .wp-fold span{display:none}
  .wp-todo-head .wp-fold svg{display:block}
  .wp-panel .wp-filters button:not(.pr-btn),.wp-panel .wp-fold:not(.pr-btn){padding:5px 3px;font-size:12px}
}
@container (max-width:335px){.wp-outline-fold span{display:none}.wp-viewbar{margin-inline:6px;gap:2px}}
.wp-views{flex:1;min-width:0;background:var(--muted);padding:3px;border-radius:11px;color:var(--sub);font-size:.95em;flex-wrap:wrap}
.wp-views button:not(.pr-btn){text-align:center;flex:1;padding:4px 3px;border-radius:8px;white-space:nowrap}
.wp-views button[aria-pressed=true]:not(.pr-btn){color:var(--blue);font-weight:600;background:var(--paper);box-shadow:0 1px 5px #20335c1c}
.wp-actions{margin:4px 13px 10px;gap:10px;color:var(--sub);font-size:.9em;flex-wrap:wrap}
.wp-actions button:not(.pr-btn),.wp-chip{display:inline-flex;gap:6px;align-items:center;border-radius:9px}
.wp-actions .wp-ai:not(.pr-btn),.wp-chip{color:var(--blue);background:linear-gradient(105deg,var(--tint),#9773ff19);padding:5px 9px;font-weight:600;margin-right:auto}
.wp-actions button:not(.pr-btn):hover,.wp-directory button:not(.pr-btn):hover{color:var(--blue)}
.wp-tools{flex-wrap:wrap;padding:6px 10px}
.wp-source textarea{background:var(--muted);color:inherit;line-height:1.8;font-family:var(--pr-mono);padding:12px;border:1px solid var(--line);resize:none;flex:1;min-height:120px;border-radius:10px;margin:6px 10px 10px;outline-color:var(--blue)}
.wp-summary{display:flex;align-items:center;gap:10px;min-width:0;margin:0 16px;font-size:13px;color:var(--sub);font-variant-numeric:tabular-nums}
.wp-summary:not(:empty){padding:12px 0;border-top:1px solid var(--line)}
.wp-summary button:not(.pr-btn){overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--blue)}
.wp-summary span{display:flex;align-items:center;gap:7px;margin-left:auto;white-space:nowrap}
.wp-summary progress{width:44px;height:5px;appearance:none;border:0}
.wp-summary progress::-webkit-progress-bar{border-radius:6px;background:var(--tint)}
.wp-summary progress::-webkit-progress-value{border-radius:6px;background:var(--blue)}
.wp-preview,.wp-directory{flex:1;overflow:auto;min-height:110px;scrollbar-width:thin;padding:0 16px 24px;overflow-wrap:anywhere}
/* Avoid a second wrapping pass for the scrollbar. Keep headings measurable
   for the branch connectors while skipping offscreen detail paragraphs. */
.wp-preview,.wp-directory,.wp-todo-list{scrollbar-gutter:stable}
.wp-preview .wp-copy{content-visibility:auto;contain-intrinsic-block-size:auto 90px;overflow-clip-margin:4px}
.wp-panel{font-size:max(14px,1em);color:var(--ink)}
.wp-actions{order:5;margin:0;padding:9px 14px;background:color-mix(in srgb,var(--muted) 65%,transparent);font-size:13px}
.wp-actions .wp-ai:not(.pr-btn){background:none;padding:4px 0}
.wp-back{display:flex;justify-content:space-between;font-size:13px;color:var(--blue);padding:6px 16px}
.wp-node{position:relative;--accent:var(--blue)}
.wp-card{padding:10px 0;position:relative}
.wp-row{display:flex;gap:10px;align-items:flex-start}
.wp-panel .wp-title:not(.pr-btn){display:flex;gap:4px;align-items:center;min-width:0;flex:1;font-size:15px;line-height:24px;font-weight:600}
.wp-panel .wp-anchor:not(.pr-btn){display:grid;place-items:center;height:24px;min-width:24px;font-size:13px;font-weight:600;color:var(--blue);font-variant-numeric:tabular-nums;border-radius:8px;background:var(--tint)}
.wp-node[data-chapter=false]>.wp-card .wp-anchor:not(.pr-btn){background:none;min-width:14px}
.wp-panel .wp-anchor:not(.pr-btn):hover{box-shadow:0 0 0 3px var(--tint);color:var(--blue)}
.wp-dot{width:6px;height:6px;background:var(--accent);border-radius:50%}
.wp-arrow{width:15px;height:15px;stroke:var(--sub);stroke-width:1.6;fill:none;flex:none;margin-left:auto;stroke-linecap:round;stroke-linejoin:round}
.wp-title[aria-expanded=false] .wp-arrow{transform:rotate(-90deg)}
.wp-card[data-current=true]>.wp-row .wp-title,button.wp-title:not(.pr-btn):hover{color:var(--blue)}
.wp-copy{margin:4px 0 0 34px;font-size:14px;color:var(--sub);line-height:1.75}
.wp-node[data-chapter=false]>.wp-card .wp-copy{margin-left:24px}
.wp-branch{padding-left:13px;margin-left:11px;border-left:1px solid var(--line)}
.wp-node[data-root=true]>.wp-branch{padding:0;margin:0;border:0}
.wp-node[data-root=true]>.wp-card{padding:17px 0 20px;margin-bottom:8px;border-bottom:1px solid var(--line)}
.wp-panel .wp-node[data-root=true]>.wp-card .wp-title{font-size:19px;letter-spacing:-.02em;line-height:1.45;font-weight:700}
.wp-panel .wp-node[data-root=true]>.wp-card .wp-copy{margin-left:0;margin-top:7px}
.wp-motif{float:right;width:46px;margin:0 0 0 6px}
.wp-panel .wp-md{overflow-x:auto;overflow-y:hidden;min-width:0;font:inherit;color:inherit;padding-block:1px}
.wp-panel .wp-md :is(p,ul,ol){margin:0!important;color:inherit;font:inherit}
.wp-md .prfx-chat-math-display{display:block;padding:3px 0}
.wp-task{display:flex;align-items:baseline;gap:7px;cursor:pointer;margin:3px 0}
.wp-task input{appearance:none;flex:none;width:14px;height:14px;margin:0;border:1.5px solid color-mix(in srgb,var(--sub) 55%,transparent);border-radius:5px;cursor:pointer;transform:translateY(2px)}
.wp-task input:checked{background:var(--blue);border-color:transparent}
.wp-task input:checked:after{content:'';display:block;width:7px;height:4px;border:solid white;border-width:0 0 2px 2px;transform:translate(2px,1px) rotate(-45deg)}
.wp-todos{--done:color-mix(in srgb,#139768 81%,var(--ink))}
.wp-todos .wp-stage{display:flex;align-items:center;gap:8px;margin:15px 0 0;font-weight:550;font-size:12px;white-space:normal;line-height:1.5}
.wp-todos .wp-stage:before{content:'';width:3px;height:12px;background:var(--blue);border-radius:2px;flex:none}
.wp-todo-list .wp-completed{margin:14px 0 8px}
.wp-todo-list .wp-completed summary{list-style:none;display:flex;align-items:center;gap:7px;padding:9px 10px;border-radius:9px;background:color-mix(in srgb,var(--done) 8%,transparent);color:var(--done);font-weight:600}
.wp-completed summary span{font-variant-numeric:tabular-nums;font-weight:500}
.wp-completed summary svg:last-child{margin-left:auto}
.wp-completed[open] summary svg:last-child{transform:rotate(90deg)}
.wp-todos .wp-task input:checked{background:var(--done);border-radius:50%}
.wp-todos .wp-task[data-done=true] .wp-task-title{color:var(--sub);font-size:14px;font-weight:450}
.wp-todos .wp-task[data-done=true] .wp-md :is(strong,a){font-weight:inherit;color:inherit;text-decoration:none}
.wp-todos .wp-task[data-done=true] .wp-md a:hover{text-decoration:underline}
.wp-completed .wp-todo-row{padding:9px 4px;border:0}
.wp-completed .wp-todo-row:hover{background:var(--muted);border-radius:7px}
.wp-panel .wp-filters button[data-filter=done][aria-pressed=true]:not(.pr-btn){background:color-mix(in srgb,var(--done) 9%,transparent);color:var(--done)}
.wp-empty,.wp-start{padding:20px;color:var(--sub)}
.wp-empty .pr-btn{margin:4px 0}
.wp-start{text-align:center;margin:16vh auto}
.wp-compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));flex:1;min-height:160px}
.wp-compare>div{min-width:0;min-height:0;display:flex;flex-direction:column}
.wp-compare>div+div{border-left:1px solid var(--line)}
.wp-compare small{color:var(--sub);padding:4px 8px}
.wp-compare .wp-preview,.wp-directory{padding-inline:6px}
.wp-section .wp-section{padding-left:6px}
.wp-section button:not(.pr-btn){padding:7px 0;overflow-wrap:anywhere}
.wp-compare .wp-copy{margin-left:3px}
.wp-compare .wp-motif{display:none}
.wp-compare .wp-title:not(.pr-btn){font-size:14px}
.wp-compare .wp-row{gap:5px}
.wp-compare .wp-preview{padding-right:10px}
.wp-compare .wp-branch{margin:0;padding-left:4px}
.wp-map{background:radial-gradient(ellipse 100% 220px at 50% 0,var(--tint),transparent),radial-gradient(color-mix(in srgb,var(--sub) 13%,transparent) .7px,transparent .9px) 0 0/16px 16px;padding:19px 9px 32px;margin-top:6px}
.wp-map .wp-node[data-root=true]>.wp-card .wp-task input{border-color:#fffd}
.wp-map .wp-node[data-root=true]>.wp-card .wp-task input:checked{background:#fff}
.wp-map .wp-node[data-root=true]>.wp-card .wp-task input:checked:after{border-color:#245ee5}
.wp-map .wp-node[data-branch="0"]{--accent:#3782fa}
.wp-map .wp-node[data-branch="1"]{--accent:#8a68ee}
.wp-map .wp-node[data-branch="2"]{--accent:#12a9a8}
.wp-map .wp-node[data-branch="3"]{--accent:#5472eb}
.wp-map .wp-node[data-root=true]>.wp-card{margin:0 auto 0 31px;background:linear-gradient(115deg,#225fea,#3966e4);color:white;border:none;border-radius:22px;box-shadow:0 6px 16px #3569ee2e;padding:14px 11px;width:fit-content;max-width:calc(100% - 31px);box-sizing:border-box}
.wp-panel .wp-map .wp-node[data-root=true]>.wp-card .wp-title:not(.pr-btn){font-size:17px;color:white;justify-content:center}
.wp-panel .wp-map .wp-node[data-root=true]>.wp-card .wp-copy{margin:6px 0 0;color:white;font-size:14px;text-align:start}
.wp-map .wp-node[data-root=true]>.wp-card .wp-md blockquote{color:inherit;border-color:#ffffff85;margin:.35em 0;padding:0 .75em}
.wp-map .wp-node[data-root=true]>.wp-card .wp-md a{color:inherit}
.wp-map .wp-node[data-root=true]>.wp-card .wp-md :is(pre,code){background:#00277545;color:inherit}
.wp-map .wp-node[data-root=true]>.wp-card .wp-md hr{border-color:#ffffff45}
.wp-map .wp-node[data-root=true]>.wp-card .wp-arrow{stroke:white;margin-left:5px}
.wp-fan{position:relative;padding-left:26px}
.wp-fan[data-main=true]{padding:13px 0 0 31px}
.wp-fan>svg{overflow:visible;position:absolute;inset:0;width:100%;height:100%;pointer-events:none;fill:none;stroke-width:1.5;opacity:.76}
.wp-fan[data-main=true]>svg{stroke-width:2}
.wp-map .wp-card{padding:10px 0 3px}
.wp-map .wp-row{gap:7px;align-items:center}
.wp-map .wp-anchor:not(.pr-btn){background:var(--accent);border-radius:50%;color:white;font-size:12px}
.wp-map .wp-node[data-chapter=false]>.wp-card .wp-anchor:not(.pr-btn){background:transparent;box-shadow:none;border-radius:50%;height:14px}
.wp-map .wp-title:not(.pr-btn){background:color-mix(in srgb,var(--accent) 10%,var(--paper));border-radius:12px;padding:4px 10px;flex:0 1 auto;gap:7px}
.wp-map .wp-node[data-chapter=false]>.wp-card .wp-title{background:none;padding:0;font-size:14px}
.wp-map .wp-copy{margin:4px 0 0 25px}
.wp-map .wp-copy .katex{font-size:1.04em}
.wp-map .wp-card[data-current=true] .wp-title:not(.pr-btn){color:color-mix(in srgb,var(--blue) 82%,var(--ink))}
.wp-map .wp-node[data-chapter=false]>.wp-card .wp-copy{margin-left:21px}
.wp-map .wp-row:hover .wp-anchor:not(.pr-btn){box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 17%,transparent)}
.wp-map .wp-anchor:not(.pr-btn):hover{color:white}
.wp-external,.wp-rules{display:grid;gap:9px;min-width:0;overflow-wrap:anywhere;font-size:13px}
.wp-external{order:4;padding:12px 15px;max-height:56%;overflow:auto;flex:none;background:var(--muted)}
.wp-external select,.wp-external textarea{font:inherit;padding:6px;border-radius:8px;border:1px solid var(--line);color:var(--ink);background:var(--paper)}
.wp-external summary,.wp-rules summary{cursor:pointer;color:var(--dsw-alias-brand-primary)}
.wp-rules pre{white-space:pre-wrap;font:inherit}
.wp-rules code{white-space:normal;overflow-wrap:anywhere}
.wp-mcp-title{border-top:1px solid color-mix(in srgb,currentColor 12%,transparent);padding-top:14px;margin-top:6px}
.wp-mcp-actions,.wp-mcp-scope{display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px}
.wp-mcp-scope label{display:inline-flex;align-items:center;gap:5px}
.wp-actions button[aria-expanded=true]:not(.pr-btn){color:var(--blue)}
.wp-error{padding:8px;color:var(--dsw-alias-state-error-primary)}
@container(max-width:265px){
  .wp-todos:not([hidden]){padding-inline:9px}
  .wp-todo-row>.wp-todo-line{gap:1px}
  .wp-views{margin-inline:6px;gap:2px;font-size:13px}
  .wp-actions{gap:5px;font-size:12px;padding-inline:8px}
  .wp-actions .wp-ai svg{display:none}
  .wp-actions button.pr-guide-link{width:21px}
}
@container(max-width:265px){.wp-motif{display:none}.wp-branch{padding-left:5px;margin-left:4px}.wp-map .wp-copy{margin-left:10px}.wp-copy{margin-left:14px}}
`);
