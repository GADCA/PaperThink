import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeJsonAtomic } from './settings.js';

const documentNames = {
  terms: 'USER_AGREEMENT.md',
  privacy: 'PRIVACY_NOTICE.md',
};

export async function loadLegalDocuments() {
  const documents = {};
  for (const [kind, name] of Object.entries(documentNames)) {
    const text = await fs.readFile(new URL('../../docs/' + name, import.meta.url), 'utf8');
    documents[kind] = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
  }
  return documents;
}

export async function createLegalGate() {
  const documents = await loadLegalDocuments();
  const revision = createHash('sha256').update(documents.terms, 'utf8').digest('hex');
  const profile = process.env.PAPERTHINK_HOME?.trim() || process.env.PAPERREAD_HOME?.trim() || os.homedir();
  // A separate file avoids populating ~/.paperthink before legacy data migrates.
  const receipt = path.resolve(profile, '.paperthink-terms.json');
  return {
    documents,
    revision,
    async accepted() {
      try {
        const value = JSON.parse((await fs.readFile(receipt, 'utf8')).replace(/^\uFEFF/, ''));
        return value?.revision === revision && typeof value.acceptedAt === 'string' && Number.isFinite(Date.parse(value.acceptedAt));
      } catch {
        return false;
      }
    },
    async accept() {
      await writeJsonAtomic(receipt, { revision, acceptedAt: new Date().toISOString() }, { allowInPlace: false });
    },
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export function legalPage(title, content) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{font:16px/1.65 "Segoe UI","Microsoft YaHei",sans-serif;color:#172941;background:#f3f7fc}
body{margin:0;padding:clamp(16px,5vw,54px);box-sizing:border-box}
main{box-sizing:border-box;max-width:790px;margin:0 auto;padding:clamp(20px,5vw,38px);background:white;border:1px solid #dce6f4;border-radius:18px}
h1{font-size:1.65rem;line-height:1.25;margin:0 0 .9em}h2{font-size:1.14rem;margin:1.55em 0 .5em}p{margin:.72em 0}
a{color:#174db7;text-underline-offset:.2em}
.legal-important{padding:10px 14px;background:#fff2f3;color:#9d2937;border-inline-start:3px solid #b73a4a;border-radius:6px}
.actions{margin-top:18px;display:flex;gap:20px;flex-wrap:wrap;align-items:center}
label{display:flex;gap:8px;align-items:baseline}input{accent-color:#245bda}
button{font:inherit;font-weight:650;color:white;border:0;border-radius:9px;background:#245bda;padding:8px 18px;cursor:pointer}
button:disabled{background:#e2e9f5;color:#546580;cursor:default}
[role=alert]{color:#a5263a}
:focus-visible{outline:2px solid #245bda;outline-offset:3px}
</style></head><body><main>${content}</main></body></html>`;
}

export function renderLegalDocument(document) {
  const title = document.split('\n', 1)[0].replace(/^#\s+/, '');
  const body = document.split('\n\n').map((block) => {
    const highlighted = block.startsWith('> ');
    const text = highlighted ? block.replace(/^> /gm, '') : block;
    const escaped = escapeHtml(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    if (escaped.startsWith('## ')) return '<h2>' + escaped.slice(3) + '</h2>';
    if (escaped.startsWith('# ')) return '<h1>' + escaped.slice(2) + '</h1>';
    return (highlighted ? '<p class="legal-important">' : '<p>') + escaped.replaceAll('\n', '<br>') + '</p>';
  }).join('\n');
  return legalPage(title, body);
}

export function renderLegalConsent({ revision, token, search = '', error = '' }) {
  return legalPage('PaperThink 软件使用协议', `<h1>使用 PaperThink 前</h1>
<p><a href="/paperread/legal/terms" target="_blank" rel="noopener">《PaperThink 软件使用协议》</a>
&nbsp; <a href="/paperread/legal/privacy" target="_blank" rel="noopener">《隐私与数据说明》</a></p>
${error ? `<p role="alert">${escapeHtml(error)}</p>` : ''}
<form method="post" action="/paperread/legal/accept${escapeHtml(search)}">
<input type="hidden" name="revision" value="${escapeHtml(revision)}">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<div class="actions"><label><input id="agreement" type="checkbox" name="accepted" value="yes" required>
我已阅读并同意《软件使用协议》</label>
<button id="continue" type="submit" disabled>继续使用</button></div></form>
<script>const c=document.getElementById('agreement'),b=document.getElementById('continue');
const update=()=>{b.disabled=!c.checked};c.checked=false;c.addEventListener('change',update);window.addEventListener('pageshow',update);update();</script>`);
}
