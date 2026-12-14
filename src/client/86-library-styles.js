PR.cssParts.push(`
.lib-dialog,.lib-sources{
 --lib-blue:var(--dsw-alias-brand-primary);--lib-soft:color-mix(in srgb,var(--lib-blue) 10%,transparent);
 --lib-ink:var(--dsw-alias-label-primary);--lib-muted:color-mix(in srgb,var(--lib-ink) 64%,transparent);
 --lib-line:1px solid var(--dsw-alias-border-l1);--lib-bg:var(--dsw-alias-bg-base);
 --lib-sub:var(--dsw-alias-bg-layer-1);color:var(--lib-ink);overflow-wrap:anywhere;
}
.pr-root .pr-modal.lib-dialog{height:min(940px,94vh);max-height:calc(100vh - 48px)}
.pr-root .lib-dialog .pr-dialog-content{background:var(--lib-bg)}
.pr-root .lib-dialog .pr-modal-head{padding:14px 24px;background:var(--lib-bg)}
.pr-root .lib-dialog .pr-modal-body{padding:0;overflow:hidden;container-type:inline-size}
.lib-layout:not([hidden]){height:100%;display:grid;grid-template-columns:clamp(185px,18%,250px) minmax(0,1fr) clamp(260px,26%,365px)}
.lib-layout>nav,.lib-details,.lib-manage,.lib-list{overflow:auto;min-width:0;min-height:0;overscroll-behavior:contain}
.lib-layout>nav{background:var(--lib-sub);padding:10px 13px;border-right:var(--lib-line)}
.lib-kicker{margin:22px 10px 9px;color:var(--lib-muted);font-size:.91em;font-weight:600}
.lib-nav,.lib-files button,.lib-item>button:first-of-type{appearance:none;cursor:pointer;font:inherit;color:inherit;display:flex;gap:9px;align-items:center;background:none;border:0;border-radius:10px;min-width:0;text-align:left;width:100%;padding:9px 10px}
.lib-nav svg,.lib-files svg{flex:none}
.lib-nav span,.lib-reader strong,.lib-item small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lib-nav small,.lib-files b{margin-left:auto;flex:none;font-variant-numeric:tabular-nums}
.lib-nav:hover,.lib-item:hover,.lib-files button:hover{background:var(--dsw-alias-bg-layer-2)}
.lib-nav[aria-pressed=true],.lib-item[data-current=true]{background:var(--lib-soft);color:var(--lib-blue)}
.lib-main{display:flex;flex-direction:column;min-width:0;padding:24px 22px 0}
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
.lib-filter{padding:12px 0 14px;border-bottom:var(--lib-line)}
.lib-filter select{max-width:35%;min-width:0;overflow:hidden;text-overflow:ellipsis}
.lib-layout label,.lib-sources label{display:flex;align-items:center;gap:5px;cursor:pointer}
.lib-layout input[type=checkbox],.lib-sources input[type=checkbox]{accent-color:var(--lib-blue);width:15px;height:15px;flex:none}
.lib-list{padding:4px 0 20px;flex:1}
.lib-batch{min-height:43px;padding-left:10px;color:var(--lib-muted)}
.lib-item{padding:4px 10px;flex-wrap:nowrap;border-radius:13px;margin:3px 0}
.lib-item>button:first-of-type{flex:1;display:block;line-height:1.48;padding:11px 4px}
.lib-item strong{font-size:1.06em;font-weight:610;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.lib-item small{display:block;margin-top:4px}
.lib-details{padding:28px 23px;border-left:var(--lib-line)}
.lib-details .lib-kicker{margin:0 0 8px}
.lib-details h2{font-size:1.25em;line-height:1.42;margin-bottom:15px}
.lib-details .pr-input{width:100%;margin-top:10px}
.lib-files{margin:16px 0}
.lib-files button{background:var(--lib-soft);color:var(--lib-blue);margin:6px 0}
.lib-files button:disabled{opacity:.55}
.lib-files span{min-width:0}
.lib-field{margin:14px 0}
.lib-field small{display:block;margin-bottom:2px;font-size:.88em}
.lib-blank{margin:clamp(20px,10vh,150px) auto 0;text-align:center}
.lib-blank>svg{color:var(--lib-blue);margin-bottom:15px}
.lib-blank p{margin:10px 0 20px}
.lib-notice{font:inherit;width:100%;color:var(--lib-blue);border:0;border-radius:10px;padding:9px 12px;margin-bottom:10px;background:var(--lib-soft)}
.lib-notice[role=alert]{color:var(--dsw-alias-state-error-primary)}
.lib-manage{grid-column:2/-1;padding:28px 6%}
.lib-sources{margin:10px 0 24px}
.lib-source-row{padding:16px 0;justify-content:space-between;gap:12px}
.lib-source-row+.lib-source-row{border-top:var(--lib-line)}
.lib-source-row>div:first-child{flex:1;min-width:min(190px,100%)}
.lib-sources p{margin-top:4px}
.lib-sources h3{margin-top:20px;font-size:1.1em}
.lib-scope{padding:16px;background:var(--lib-sub);border-radius:14px}
.lib-choices{margin:12px 0;max-height:220px;overflow:auto}
.lib-choices label{padding:5px 0}
.lib-reader{height:100%;display:flex;flex-direction:column}
.lib-controls{padding:10px 18px}
.lib-controls strong{flex:1}
.lib-controls .pr-input{width:5em}
.lib-reader .pr-pdf-scroll{position:relative}
.lib-reader .pr-pdf-page{width:var(--lib-scale);margin-inline:auto}
@container (max-width:980px){
 .lib-layout:not([hidden]){grid-template-columns:160px minmax(0,1fr) 238px}
 .lib-main,.lib-details{padding:16px 12px}
 .lib-layout>nav{padding:5px}
 .lib-nav{font-size:.92em}
}
@container (max-width:810px){
 .lib-layout:not([hidden]){display:flex;flex-direction:column;overflow:auto}
 .lib-layout>nav{display:flex;flex:none;white-space:nowrap;overflow-x:auto;border:0}
 .lib-nav{width:auto;flex:none}
 .lib-kicker{display:none}
 .lib-main{min-height:440px;flex:1 0 60%}
 .lib-details,.lib-manage{overflow:visible;flex:none;border:0;border-top:var(--lib-line)}
 .lib-controls strong{display:none}
 .lib-head>.lib-line{margin-left:0}
 .lib-filter select{max-width:45%}
}
`);
