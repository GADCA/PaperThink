PR.cssParts.push(`
.pr-modal-mask:has(.pt-terms){z-index:1800}
.pt-terms .pr-modal-body{font-size:1em;padding:18px 22px 22px}
.pt-terms .pr-modal-head{padding:14px 22px;background:transparent;border:none}
.pt-terms .pr-modal-title{font-size:1.16em}
.pt-terms .pr-modal-body .pt-term-scope .pr-input,.pt-terms .pt-term-scope .pr-select{height:34px;padding:4px 9px;border-radius:9px;font-size:1em}
.pt-terms-inner form .pr-btn{padding:7px 18px;font-size:.98em}
.pt-terms{--accent:var(--dsw-alias-brand-primary,#2f70ff);--soft:color-mix(in srgb,var(--accent) 9%,transparent)}
.pt-dict-pref,.pt-terms-inner{display:grid;gap:14px;overflow-wrap:anywhere;grid-template-columns:minmax(0,1fr)}
.pt-dict-pref label,.pt-term-tabs,.pt-term-scope,.pt-result-line,.pt-source{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pt-dict-pref label,.pt-result-line{justify-content:space-between}
.pt-dict-pref input,.pt-dict-pref select{max-width:min(230px,100%)}
.pt-term-tabs button,.pt-source-row button{border:none;color:inherit;background:none;font:inherit;cursor:pointer;padding:6px 12px;border-radius:10px}
.pt-term-tabs button[aria-pressed=true],.pt-source-row button:hover{background:var(--soft);color:var(--accent)}
.pt-term-tabs button[aria-pressed=true]{font-weight:650}
.pt-term-tabs kbd{margin-left:auto;font:inherit;font-size:.82em}
.pt-terms-inner form{display:flex;gap:8px;align-items:center;background:var(--dsw-alias-bg-base);padding:8px 10px 8px 16px;border:1px solid var(--dsw-alias-border-l2);border-radius:15px}
.pt-terms-inner form:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px var(--soft)}
.pt-terms-inner form input{border:0;outline:none;min-width:0;flex:1;font:inherit;font-size:1.12em;background:none;color:inherit}
.pt-term-scope{font-size:.91em}
.pt-term-scope input.pr-input{flex:1;min-width:120px}
.pt-term-scope select.pr-select{width:auto}
.pt-term-scope label{display:flex;align-items:center;gap:5px}
.pt-term-hint,.pt-counts details,.pt-counts small,.pt-term-tabs kbd{font-size:.86em;color:var(--dsw-alias-label-secondary);line-height:1.6}
.pt-translation{background:var(--soft);border-radius:16px;padding:16px 18px;line-height:1.6}
.pt-translation strong{font-size:1.45em;color:var(--accent)}
.pt-translation div{margin-top:3px}
.pt-counts{padding:0 4px}
.pt-counts summary{cursor:pointer;width:fit-content}
.pt-result-line b{font-size:1.42em;font-variant-numeric:tabular-nums}
.pt-result-line{margin:6px 0}
.pt-source-row button{display:flex;align-items:baseline;gap:12px;text-align:left;line-height:1.55;width:100%;font-size:.94em;padding:8px 4px}
.pt-source-row button b{white-space:nowrap;color:var(--accent)}
.pt-source-row mark{background:color-mix(in srgb,var(--accent) 19%,transparent);color:inherit;border-radius:3px}
.pt-source{margin-bottom:10px}
.pt-source b{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pt-terms .pr-pdf-scroll{height:64vh;flex:none;position:relative}
`);
