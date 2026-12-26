PR.cssParts.push(`
.pr-modal-mask:has(.pt-terms){z-index:1800}
.pt-terms .pr-modal-body{font-size:1em;padding:0 22px 18px}
.pt-terms .pr-modal-head{padding:19px 22px 16px;background:transparent;border:none}
.pt-terms .pr-modal-title{display:flex;align-items:center;gap:10px;font-size:1.18em}
.pt-terms .pr-modal-body .pt-term-scope .pr-input,.pt-terms .pt-term-scope .pr-select{height:34px;padding:4px 9px;border-radius:9px;font-size:1em}
.pt-terms-inner form .pr-btn{padding:7px 18px;font-size:.98em}
.pt-terms{--accent:var(--dsw-alias-brand-primary,#2f70ff);--soft:color-mix(in srgb,var(--accent) 9%,transparent)}
.pt-dict-pref,.pt-terms-inner{display:grid;gap:14px;overflow-wrap:anywhere;grid-template-columns:minmax(0,1fr)}
.pt-dict-pref label,.pt-term-actions,.pt-term-scope,.pt-result-line,.pt-source{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pt-dict-pref label,.pt-result-line{justify-content:space-between}
.pt-dict-pref input,.pt-dict-pref select{max-width:min(230px,100%)}
.pt-source-row button{border:none;color:inherit;background:none;font:inherit;cursor:pointer;padding:6px 12px;border-radius:10px}
.pt-source-row button:hover{background:var(--soft);color:var(--accent)}
.pt-key-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pt-key-row label{margin-right:auto}
.pt-key-row #pt-dict-key{cursor:pointer;width:150px;text-align:center}
.pt-term-actions{justify-content:space-between;gap:6px}
.pt-term-actions .pr-btn{padding:7px 10px;font-size:.96em;border-radius:11px}
.pt-term-actions .pr-btn:first-child{margin-left:-8px}
.pt-term-actions .pr-btn[aria-expanded=true],.pt-term-actions .pr-btn.pt-term-search{background:var(--soft);color:var(--accent);font-weight:600}
.pt-term-actions .pr-btn.pt-term-search:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--accent)}
.pt-term-options{display:grid;gap:12px;justify-items:start;padding:14px;background:var(--dsw-alias-bg-layer-2);border-radius:14px}
.pt-term-options .pt-term-scope{width:100%}
.pt-terms-inner form{display:flex;gap:8px;align-items:center;background:var(--dsw-alias-bg-base);padding:8px 10px 8px 16px;border:1px solid var(--dsw-alias-border-l2);border-radius:15px}
.pt-terms-inner form:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px var(--soft)}
.pt-terms-inner form input{border:0;outline:none;min-width:0;flex:1;font:inherit;font-size:1.12em;background:none;color:inherit}
.pt-term-scope{font-size:.91em}
.pt-term-scope input.pr-input{flex:1;min-width:120px}
.pt-term-scope select.pr-select{width:auto}
.pt-term-scope label{display:flex;align-items:center;gap:5px}
.pt-term-hint,.pt-counts details,.pt-counts small{font-size:.86em;color:var(--dsw-alias-label-secondary);line-height:1.6}
.pt-translation{padding:3px 4px 1px;line-height:1.55}
.pt-translation strong{font-size:1.55em;letter-spacing:-.02em;color:var(--accent)}
.pt-translation div{margin-top:5px;color:var(--dsw-alias-label-secondary)}
.pt-term-review{line-height:1.8}
.pt-usage-details{margin-top:6px;font-size:.94em;line-height:1.75;overflow-wrap:anywhere}
.pt-usage-details summary{cursor:pointer;color:var(--accent)}
.pt-usage-details div{margin-top:5px}
.pt-usage-details b{color:var(--dsw-alias-label-secondary)}
.pt-term-review span{display:inline-block;margin-right:9px;font-size:.88em;font-weight:600;border-radius:7px;padding:0 7px;background:var(--soft);color:var(--accent)}
.pt-term-review [data-verdict=revise]{background:color-mix(in srgb,#ef9d21 16%,transparent);color:var(--dsw-alias-label-primary)}
.pt-term-review [data-verdict=context]{background:var(--dsw-alias-bg-layer-2);color:inherit}
.pt-term-alternative b{color:var(--dsw-alias-label-primary)}
.pt-counts{padding:14px 17px;background:var(--soft);border-radius:15px}
.pt-counts summary{cursor:pointer;width:fit-content}
.pt-compare-edit{display:grid;gap:9px;min-width:0;padding:12px 0;border-block:1px solid var(--dsw-alias-border-l1)}
.pt-compare-edit strong{color:var(--accent)}
.pt-terms .pt-compare-edit .pr-input{width:100%;min-width:0;padding:7px 10px;height:auto;font:inherit;border-radius:9px}
.pt-compare-edit>div{display:flex;align-items:center;justify-content:space-between;gap:6px}
.pt-compare-edit [role=status]{font-size:.9em;color:var(--dsw-alias-label-secondary)}
.pt-compare-results{display:grid;gap:3px;font-variant-numeric:tabular-nums}
.pt-compare-results>*{display:grid;grid-template-columns:minmax(0,1fr) 4em 6.2em;align-items:center;gap:5px;text-align:right;padding:6px 9px}
.pt-compare-results button{font:inherit;background:transparent;color:inherit;border:0;border-radius:9px;cursor:pointer}
.pt-compare-results button:hover{background:var(--soft)}
.pt-compare-results button[aria-pressed=true]{background:var(--dsw-alias-bg-base);color:var(--accent);font-weight:600}
.pt-compare-results span:first-child{text-align:left;overflow-wrap:anywhere}
.pt-compare-results i{display:block;height:3px;margin-top:4px;border-radius:3px;background:var(--accent);opacity:.5}
.pt-compare-results [aria-pressed=true] i{opacity:1}
@media(max-width:460px){.pt-compare-results>*{grid-template-columns:minmax(0,1fr) 3em 5em;font-size:.9em;padding-inline:4px}}
.pt-back-nearby{justify-self:start}
.pt-nearby{margin-block:12px;display:grid;gap:9px;min-width:0}
.pt-nearby>div{border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px;min-width:0}
.pt-nearby button{display:block;width:100%;text-align:left;border:0;font:inherit;cursor:pointer;background:transparent;color:inherit;padding:3px 0}
.pt-nearby .pt-nearby-term{display:flex;align-items:baseline;justify-content:space-between;gap:10px;color:var(--accent)}
.pt-nearby-term span{flex:none;font-size:.86em}
.pt-nearby-page span{font-size:.9em;line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.pt-nearby-page small{display:block;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
.pt-nearby button:hover :is(b,small){text-decoration:underline}
.pt-result-line b{font-size:1.42em;font-variant-numeric:tabular-nums}
.pt-result-line{margin:6px 0}
.pt-count-actions,.pt-evidence-meta,.pt-evidence-paper label{display:flex;align-items:center;gap:8px}
.pt-count-actions{flex-wrap:wrap}
.pt-count-actions .pt-check-usage{background:var(--accent);border-color:transparent;color:white}
.pt-evidence{display:grid;gap:12px;grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere}
.pt-evidence>strong{color:var(--accent);font-size:1.32em}
.pt-evidence-aspects{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(110px,100%),1fr));gap:3px;background:var(--dsw-alias-bg-layer-2);padding:4px;border-radius:12px}
.pt-evidence-aspects button{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:.94em;cursor:pointer;padding:8px 3px;border-radius:9px}
.pt-evidence-aspects button:hover{color:var(--accent)}
.pt-evidence-aspects button[aria-pressed=true]{color:var(--accent);font-weight:600;background:var(--dsw-alias-bg-base);box-shadow:0 1px 5px #17264818}
.pt-screen-pick,.pt-screen-filter{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.pt-screen-pick{justify-content:space-between;color:var(--dsw-alias-label-secondary);font-size:.94em}
.pt-screen-filter button{font:inherit;font-size:.89em;color:var(--dsw-alias-label-secondary);padding:6px 11px;border-radius:20px;border:none;background:var(--dsw-alias-bg-layer-2);cursor:pointer}
.pt-screen-filter button:hover{color:var(--accent)}
.pt-screen-filter button[aria-pressed=true]{color:var(--accent);font-weight:600;background:var(--soft);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 25%,transparent)}
.pt-evidence-advice{margin-top:7px;font-size:.96em;line-height:1.6}
.pt-evidence-advice>b{color:var(--accent)}
.pt-terms .pt-evidence>.pr-input{width:100%;min-width:0;padding:9px 12px;border-radius:11px;font:inherit;height:auto;line-height:1.55}
.pt-evidence-context>div{margin-top:5px;line-height:1.55}
.pt-evidence .pt-result-line{margin:0}
.pt-evidence>.pt-result-line:first-child{margin-left:-9px}
.pt-evidence .pt-result-line .pr-select{font-size:.94em;height:35px;padding:0 10px;border-radius:9px}
.pt-evidence-confirm [role=status]{display:flex;gap:7px;align-items:center;margin-right:auto}
.pt-evidence-paper .pt-term-review{font-size:.96em}
.pt-evidence-quote mark{color:inherit;background:color-mix(in srgb,var(--accent) 20%,transparent);border-radius:3px}
.pt-evidence .pt-evidence-confirm .pr-btn{padding:8px 14px;border-radius:10px;font-size:.97em}
.pt-evidence textarea.pr-input{height:auto;resize:vertical;min-height:65px;padding:9px 11px;font:inherit}
.pt-evidence .pr-select{max-width:70%;min-width:0;text-overflow:ellipsis}
.pt-evidence-paper{padding:13px 15px;border-radius:14px;background:var(--dsw-alias-bg-layer-2)}
.pt-evidence-paper[data-picked=true]{background:var(--soft)}
.pt-evidence-paper label{align-items:baseline;cursor:pointer}
.pt-evidence-paper input{accent-color:var(--accent);flex:none}
.pt-evidence-meta{font-size:.88em;color:var(--dsw-alias-label-secondary);margin:3px 0;flex-wrap:wrap}
.pt-evidence-meta>span{margin-right:auto;flex:1 1 120px}
.pt-evidence-meta .pr-btn{color:var(--accent)}
.pt-evidence-quote{line-height:1.55;user-select:text}
.pt-evidence-paper .pt-term-review{margin-top:8px}
.pt-term-review :is([data-verdict=different],[data-verdict=uncertain],[data-verdict=offField]){color:inherit;background:color-mix(in srgb,#ef9d21 14%,transparent)}
.pt-evidence-confirm{display:flex;align-items:center;gap:14px;position:sticky;bottom:-18px;padding:12px 0 16px;background:var(--dsw-alias-bg-base)}
.pt-evidence-confirm .pr-btn{flex:none}
.pt-source-row button{display:flex;align-items:baseline;gap:12px;text-align:left;line-height:1.55;width:100%;font-size:.94em;padding:8px 4px}
.pt-source-row button b{white-space:nowrap;color:var(--accent)}
.pt-source-row mark{background:color-mix(in srgb,var(--accent) 19%,transparent);color:inherit;border-radius:3px}
.pt-source{margin-bottom:10px}
.pt-source b{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pt-terms .pr-pdf-scroll{height:64vh;flex:none;position:relative}
.pt-use-choice{display:inline-flex;align-items:center;max-width:100%;min-width:0;color:var(--dsw-alias-brand-primary,#2764df);border-radius:10px;font-size:.92em}
.pt-use-choice button,.pt-use-report button{background:none;color:inherit;border:0;font:inherit;cursor:pointer;text-align:left}
.pt-use-choice button{display:flex;gap:5px;align-items:center;min-width:0;padding:5px 7px;font-weight:600}
.pt-use-choice span{max-width:12em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.pt-use-choice svg,.pt-use-choice b,.pt-use-choice button+button{flex:none}
.pt-use-choice b{font-weight:500;white-space:nowrap}
.pt-use-choice[data-selected=true],.pt-use-choice:hover{background:color-mix(in srgb,currentColor 9%,transparent)}
.pt-use-choice button:disabled{cursor:default;opacity:.58}
.prfx-chat-inputwrap>.pt-use-choice{margin:6px 8px 0;width:fit-content;max-width:calc(100% - 16px)}
.prfx-anno-note-head .pt-use-choice span{max-width:min(9em,22vw)}
.pt-use-report{font-size:1em;overflow-wrap:anywhere;line-height:1.55;margin:9px 0;white-space:normal}
.pt-use-report summary,.pt-use-report button{color:var(--dsw-alias-brand-primary,#2764df);cursor:pointer}
.pt-use-report summary span{display:flex;flex-wrap:wrap;gap:4px 12px;margin:3px 0 0 1em;font-size:.94em;color:var(--dsw-alias-label-secondary)}
.pt-use-report summary b{font-weight:600}
.pt-use-report[open] summary span{display:none}
.pt-use-report[open]{padding:10px 12px;border-radius:12px;background:color-mix(in srgb,var(--dsw-alias-brand-primary,#2764df) 6%,transparent)}
.pt-use-report small{display:block;margin-top:3px;color:var(--dsw-alias-label-secondary)}
.pt-use-report>div{margin-top:9px}
.pt-use-report button{display:block;padding:3px 0;font-size:.92em;line-height:1.5;overflow-wrap:anywhere}
.pt-use-report button:hover{text-decoration:underline}
.pt-use-report [data-relation=same]{color:var(--dsw-alias-success,#168248)}
.pt-use-report [data-relation=different]{color:var(--dsw-alias-danger,#ce5038)}
`);
