PR.cssParts.push(`
.lib-dialog,.lib-sources{
 --lib-blue:var(--dsw-alias-brand-primary);--lib-soft:color-mix(in srgb,var(--lib-blue) 10%,transparent);
 --lib-ink:var(--dsw-alias-label-primary);--lib-muted:color-mix(in srgb,var(--lib-ink) 64%,transparent);
 --lib-line:1px solid var(--dsw-alias-border-l1);--lib-bg:var(--dsw-alias-bg-base);
 --lib-sub:var(--dsw-alias-bg-layer-1);color:var(--lib-ink);overflow-wrap:anywhere;
}
.lib-dialog{background:var(--lib-bg);overflow:hidden}
.lib-toolbar{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:6px;padding:10px 18px;border-bottom:var(--lib-line);flex:none}
.lib-toolbar>.lib-line:first-child{justify-self:start}
.lib-toolbar strong{display:flex;align-items:center;gap:8px;font-size:1.22em;letter-spacing:-.03em}
.lib-toolbar strong svg{color:var(--lib-blue);width:22px;height:22px}
.lib-toolbar>.lib-line:last-child{justify-self:end}
.lib-body{flex:1;min-height:0;overflow:hidden;container-type:inline-size}
.lib-nav-row,.lib-local{display:flex;align-items:center;min-width:0;justify-content:space-between}
.lib-nav-row{position:relative}
.lib-nav-row .lib-nav{padding-inline-end:28px}
.lib-nav-row:not(:has(.lib-rename)) .lib-nav{padding-inline-end:10px}
.lib-nav-row[data-over=true],.lib-local[data-over=true]{background:var(--lib-soft);border-radius:10px;outline:2px solid var(--lib-blue)}
.lib-rename{position:absolute;right:0;display:flex;border:0;background:none;color:var(--lib-muted);cursor:pointer;padding:6px;opacity:0}
.lib-nav-row:is(:hover,:focus-within) .lib-rename{opacity:1}
.lib-rename:hover{color:var(--lib-blue)}
.lib-edit .pr-input{width:100%}
.lib-edit .lib-line{justify-content:flex-end}
.lib-edit .lib-line>:first-child:nth-last-child(3){margin-right:auto}
.lib-batch select{max-width:45%}
.lib-toolbar .pr-btn{white-space:nowrap}
.lib-item[draggable=true] strong{cursor:grab}
.lib-dialog :is(nav,.lib-list,.lib-details){scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--lib-ink) 19%,transparent) transparent}
.lib-layout:not([hidden]){height:100%;display:grid;grid-template-rows:minmax(0,1fr);--left:min(26%,var(--lib-left,clamp(200px,20%,300px)));--right:min(34%,var(--lib-right,clamp(260px,26%,365px)));
 grid-template-columns:var(--left) var(--left-gap,6px) minmax(0,1fr) var(--right-gap,6px) var(--right)}
.lib-layout>nav,.lib-details,.lib-list{overflow:auto;min-width:0;min-height:0;overscroll-behavior:contain}
.lib-layout>nav{background:var(--lib-sub);padding:10px 13px;border-right:var(--lib-line)}
.lib-kicker{margin:22px 10px 9px;color:var(--lib-muted);font-size:.91em;font-weight:600}
.lib-nav,.lib-files button,.lib-item>button:first-of-type{appearance:none;cursor:pointer;font:inherit;color:inherit;display:flex;gap:9px;align-items:center;background:none;border:0;border-radius:10px;min-width:0;text-align:left;width:100%;padding:9px 10px}
.lib-nav svg,.lib-files svg{flex:none}
.lib-nav span,.lib-reader strong,.lib-item small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lib-nav small,.lib-files b{margin-left:auto;flex:none;font-variant-numeric:tabular-nums}
.lib-nav:hover,.lib-item:hover,.lib-files button:hover{background:var(--dsw-alias-bg-layer-2)}
.lib-nav[aria-pressed=true],.lib-item[data-current=true]{background:var(--lib-soft);color:var(--lib-blue)}
.lib-main{overflow-y:auto;display:flex;flex-direction:column;min-width:0;min-height:0;padding:24px 22px 0}
.lib-layout:not([hidden])[data-nav=false]{--left:0px;--left-gap:0px}
.lib-layout:not([hidden])[data-details=false]{--right:0px;--right-gap:0px}
.lib-layout>nav{grid-column:1;border:0}
.lib-layout>[data-divider-side=outline]{grid-column:2}
.lib-layout>.lib-main{grid-column:3}
.lib-layout>[data-divider-side=chat]{grid-column:4}
.lib-layout>.lib-details{grid-column:5;border:0}
.lib-layout .pr-divider:not(:hover):not([data-dragging]):before{width:1px}
.lib-layout[data-compact=true] .lib-item{margin:0;padding-block:1px}
.lib-layout[data-compact=true] .lib-item>button:first-of-type{padding-block:5px}
.lib-layout[data-compact=true] .lib-item strong{font-size:1em;-webkit-line-clamp:1}
.lib-layout[data-compact=true] .lib-item small{margin-top:0;font-size:.88em}
.lib-details .lib-kicker{justify-content:space-between}
.lib-personal{margin-bottom:14px}
.lib-star{border:none;border-radius:8px;background:var(--lib-sub);padding:5px 10px;color:inherit;font:inherit;cursor:pointer}
.lib-star[aria-pressed=true]{color:var(--lib-blue);background:var(--lib-soft)}
.lib-field>div{white-space:pre-wrap}
.lib-form-grid:not([hidden]){display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:14px}
.lib-form-grid label{grid-column:span 6;font-weight:600}
.lib-form-grid [data-field=journal]{grid-column:span 4}
.lib-form-grid :is([data-field=year],[data-field=volume],[data-field=issue],[data-field=pages]){grid-column:span 2}
.lib-form-grid .pr-input{display:block;width:100%;margin-top:5px;font:inherit;font-weight:400;padding:6px 9px;min-height:32px;border-radius:7px}
.lib-form-grid textarea.pr-input{resize:vertical;height:auto;line-height:1.5}
.lib-metadata .pr-modal-foot .lib-line{width:100%;justify-content:flex-end}
.lib-metadata .lib-line>:first-child:nth-last-child(3){margin-right:auto}
.lib-metadata .lib-notice{color:var(--dsw-alias-state-error-primary);margin-top:10px}
.lib-metadata p{margin:0 0 14px;color:var(--dsw-alias-label-secondary)}
@media (max-width:620px){
  .lib-toolbar{padding-inline:8px;grid-template-columns:auto 1fr}
  .lib-toolbar strong{display:none}
  .lib-toolbar .lib-line{gap:3px}
}
.lib-line,.lib-head,.lib-source-row,.lib-notice,.lib-search,.lib-batch,.lib-item{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.lib-head{margin-bottom:16px}
.lib-head>.lib-line{margin-left:auto}
.lib-layout h2,.lib-sources h3,.lib-sources p{margin:0;line-height:1.5}
.lib-head h2{font-size:1.52em;letter-spacing:-.03em}
.lib-layout small,.lib-sources p,.lib-blank p{color:var(--lib-muted);font-size:.95em}
.lib-search{background:var(--lib-sub);border:var(--lib-line);border-radius:12px;padding:8px 12px;color:var(--lib-muted)}
.lib-search:focus-within{border-color:var(--lib-blue)}
.lib-search input{flex:1;min-width:0;outline:none;border:none;font:inherit;color:var(--lib-ink);background:transparent}
.pr-root .lib-search input::placeholder{opacity:.55}
.lib-target-form,.lib-target{display:grid;gap:9px;margin-bottom:16px;min-width:0}
.lib-target-form{grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:18px;width:100%;max-width:760px;margin-inline:auto}
.lib-main:has(.lib-target-form){container-type:inline-size}
@container (max-width:520px){.lib-target-form{grid-template-columns:minmax(0,1fr)}}
.lib-target-form>.lib-journal-options{grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;margin-top:-9px}
.lib-journal-options button{font:inherit;font-size:.9em;line-height:1.5;border:none;border-radius:10px;padding:5px 10px;background:var(--lib-sub);color:var(--lib-muted);cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lib-journal-options button:hover,.lib-journal-options button[aria-pressed=true]{color:var(--lib-blue);background:var(--lib-soft)}
.lib-target-form>label:first-child,.lib-target-form>.lib-line{grid-column:1/-1}
.lib-layout .lib-target-form label{align-items:stretch;flex-direction:column;color:var(--lib-muted);font-size:.95em;gap:7px}
.lib-layout .lib-target-form .pr-input{width:100%;min-width:0;box-sizing:border-box;color:var(--lib-ink);font:inherit;background:var(--lib-sub);padding:9px 12px;border:var(--lib-line);border-radius:10px;min-height:40px}
.lib-target-form .pr-input:focus{outline:2px solid var(--lib-blue);outline-offset:1px}
.lib-target-form>.lib-line{justify-content:flex-end}
.lib-target strong{font-size:1.14em;flex:1}
.lib-target>.lib-line:last-child{justify-content:space-between}
.lib-match{display:block;font-size:.89em;color:var(--lib-blue);margin:4px 0}
.lib-filter{padding:12px 0 14px;border-bottom:var(--lib-line)}
.lib-filter select{max-width:min(35%,200px);min-width:0;overflow:hidden;text-overflow:ellipsis}
.lib-layout label,.lib-sources label{display:flex;align-items:center;gap:5px;cursor:pointer}
.lib-layout input[type=checkbox],.lib-sources input[type=checkbox]{accent-color:var(--lib-blue);width:15px;height:15px;flex:none}
.lib-main>.lib-list{padding:4px 0 20px;flex:1 0 126px}
.lib-batch{min-height:43px;padding-left:10px;color:var(--lib-muted)}
.lib-item{padding:4px 10px;flex-wrap:nowrap;border-radius:13px;margin:3px 0}
.lib-item>button:first-of-type{flex:1;display:block;line-height:1.48;padding:11px 4px}
.lib-item strong{font-size:1.06em;font-weight:610;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.lib-item small{display:block;margin-top:4px}
.lib-details{padding:24px 20px}
.lib-details .lib-kicker{margin:0 0 8px}
.lib-details h2{font-size:1.25em;line-height:1.42;margin-bottom:15px}
.lib-details .pr-input{width:100%;margin-top:10px}
.lib-files{margin:16px 0}
.lib-files button{background:var(--lib-soft);color:var(--lib-blue);margin:6px 0}
.lib-files button:disabled{opacity:.55}
.lib-files span{min-width:0}
.lib-field{margin:14px 0}
.lib-field small{display:block;margin-bottom:2px;font-size:.88em}
.lib-list:has(>.lib-blank){display:flex;flex-direction:column}
.lib-blank{margin:auto;text-align:center;padding:24px 0}
.lib-blank>svg{color:var(--lib-blue);margin-bottom:15px}
.lib-blank p{margin:10px 0 20px}
.lib-notice{font:inherit;width:100%;color:var(--lib-blue);border:0;border-radius:10px;padding:9px 12px;margin-bottom:10px;background:var(--lib-soft)}
.lib-notice[role=alert]{color:var(--dsw-alias-state-error-primary)}
.lib-sources{margin:10px 0 24px}
.lib-source-row{padding:16px 0;justify-content:space-between;gap:12px}
.lib-source-row+.lib-source-row{border-top:var(--lib-line)}
.lib-source-row>div:first-child{flex:1;min-width:min(190px,100%)}
.lib-sources p{margin-top:4px}
.lib-sources .lib-link-select{min-width:0;max-width:100%;flex:1 1 200px;min-height:34px;padding:4px 10px;text-overflow:ellipsis}
.lib-sources .lib-batch-list{display:grid;max-height:200px;overflow:auto;margin:10px 0;overscroll-behavior:contain}
.lib-sources .lib-batch-list label{display:flex;align-items:baseline;gap:9px;padding:8px 4px;cursor:pointer;overflow-wrap:anywhere}
.lib-sources .lib-batch-list input{flex:none;accent-color:var(--lib-blue)}
.lib-sources .lib-batch-current{flex:1 0 100%;overflow-wrap:anywhere;min-width:0}
.lib-sources .lib-link-plan{margin-top:12px;overflow-wrap:anywhere}
.lib-sources .lib-link-plan>strong{display:block;margin:9px 0 6px;font-size:1.02em;font-weight:600}
.lib-sources .lib-link-plan>.lib-line{justify-content:flex-end;margin:15px 0 5px}
.lib-sources h3{margin-top:20px;font-size:1.1em}
.lib-scope{padding:16px;background:var(--lib-sub);border-radius:14px}
.lib-choices{margin:12px 0;max-height:220px;overflow:auto}
.lib-choices label{padding:5px 0}
.lib-reader{height:100%;display:flex;flex-direction:column}
.lib-controls{padding:10px 18px}
.lib-controls strong{flex:1}
.lib-controls .pr-input{width:5em}
.lib-reader .pr-pdf-scroll{position:relative}
.lib-reader .pr-pdf-page{margin-inline:auto}
.lib-controls form{display:flex;align-items:center;gap:7px}
.lib-controls>.lib-line{gap:4px}
.lib-controls .pr-btn{white-space:nowrap}
.lib-controls strong{min-width:0}
.lib-controls{border-bottom:var(--lib-line)}
.lib-controls .pr-select{height:30px}
@container (max-width:980px){
 .lib-layout:not([hidden]){--left:min(23%,var(--lib-left,160px));--right:min(30%,var(--lib-right,238px))}
 .lib-main,.lib-details{padding:16px 12px}
 .lib-layout>nav{padding:5px}
 .lib-nav{font-size:.92em}
}
@container (max-width:810px){
 .lib-layout:not([hidden]){display:flex;flex-direction:column;overflow:auto}
 .lib-layout>.pr-divider{display:none}
 .lib-layout>nav{display:flex;flex:none;white-space:nowrap;overflow-x:auto;border:0}
 .lib-nav{width:auto;flex:none}
 .lib-kicker:not(.lib-local){display:none}
 .lib-local{margin:0 5px;flex:none}
 .lib-nav-row{flex:none;max-width:230px}
 .lib-rename{opacity:.75}
 .lib-main{min-height:440px;flex:1 0 60%}
 .lib-details{overflow:visible;flex:none;border:0;border-top:var(--lib-line)}
 .lib-controls strong{display:none}
 .lib-filter select{max-width:45%}
}
`);
