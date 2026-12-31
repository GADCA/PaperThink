import {createGitWorkspace} from './git-workspace.js';
import {createAccount} from './github-account.js';
import {createInsights} from './reading-insights.js';
/**
 * Standalone HTTP/RPC layer for PaperThink.
 *
 * Serves both the Web UI and the backend RPC/streaming/asset endpoints from a
 * single loopback Node.js HTTP server:
 *   GET  /                                    standalone HTML shell
 *   GET  /paperread/client.js                 built client bundle
 *   GET  /paperread/assets/react/<file>       vendored React 18 UMD bundles
 *   GET  /paperread/assets/katex/<file>       vendored KaTeX css + fonts
 *   GET  /paperread/manifest.webmanifest      installable app metadata
 *   GET  /paperread/assets/icon-*.png         app icons
 *   GET  /paperread/assets/fonts/<file>       cover fonts
 *   GET  /paperread/assets/cover/<file>       cover sky illustrations
 *   GET  /paperread/assets/project?root&path  project images / PDFs
 *   GET  /paperread/assets/health             health probe
 *   POST /paperread/rpc                       JSON envelope {method, params}
 *   POST /paperread/chat                      NDJSON streaming AI chat
 *
 * Browser-origin requests must match our origin or carry the per-process token
 * injected into index.html, preventing other local web pages from driving RPC.
 * Non-browser callers (curl, tests) send no Origin header and are allowed; the
 * listener binds loopback by default.
 */
import { randomUUID } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { decodeRoot } from './assets.js';
import { createPublicReleaseChecker, readVersionNotes } from './desktop-updates.js';
import { writingOutline } from './outline.js';
import { resolveTermEvidence } from './term-evidence.js';
import { createLibrary } from './library.js';
import { createPdfPreview } from './pdf-preview.js';
import { renderLegalConsent, renderLegalDocument } from './legal.js';
import { expandMacros } from './latex/macros.js';

const HOST_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HOST_DIR, '..', '..');
const KATEX_DIR = path.join(APP_DIR, 'vendor', 'katex');
const REACT_DIR = path.join(APP_DIR, 'vendor', 'react');
const PDFJS_DIR = path.join(APP_DIR, 'vendor', 'pdfjs');
const CLIENT_BUNDLE = path.join(APP_DIR, 'client.js');
const ICON_PNG_PATH = path.join(APP_DIR, 'icon.png');
const ICON_ICO_PATH = path.join(APP_DIR, 'icon.ico');
const APP_ICON_SIZES = [192, 512];
const BRAND_ASSETS = new Map([
  ...APP_ICON_SIZES.map(size => [
    `/paperread/assets/icon-${size}.png`, path.join(APP_DIR, 'assets', 'icons', `icon-${size}.png`),
  ]),
  ...['instrument-serif-latin.woff2', 'pinyon-script-latin.woff2', 'allura-latin.woff2'].map(file => [
    `/paperread/assets/fonts/${file}`, path.join(APP_DIR, 'assets', 'fonts', file),
  ]),
  ...['dawn', 'morning', 'day', 'dusk', 'night'].map(scene => [
    `/paperread/assets/cover/${scene}.webp`, path.join(APP_DIR, 'assets', 'cover', `${scene}.webp`),
  ]),
]);
const { version: packageVersion } = JSON.parse(readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const REPORT_LIMIT = 80;

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

const MODULE_SPECS = {
  project: './project.js',
  latex: './latex/index.js',
  git: './git.js',
  diff: './diff.js',
  annotations: './annotations.js',
  translate: './translate.js',
  settings: './settings.js',
  modelUsage: './model-usage.js',
  katex: './katex.js',
  figures: './figures.js',
  chat: './chat.js',
  writing: './writing.js',
  autonomousWriting: './autonomous-writing.js',
  picker: './picker.js',
  stats: './stats.js',
  onboarding: './onboarding.js',
  demo: './demo.js',
};

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.length),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  const body = Buffer.from(String(text), 'utf8');
  res.writeHead(status, { 'content-type': type, 'content-length': String(body.length) });
  res.end(body);
}

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('request body too large'), { code: 'BODY_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function iconRevision(version) {
  const stat = await fs.stat(ICON_PNG_PATH).catch(() => null);
  return stat ? Math.floor(stat.mtimeMs).toString(36) : version;
}

function appIconUrl(size, revision) {
  return `/paperread/assets/icon-${size}.png?v=${revision}`;
}

function renderIndexHtml({ token, version, initialProject, revision }) {
  const bootPayload = [
    `window.__PAPERREAD_TOKEN__=${JSON.stringify(token)};`,
    `window.__PAPERREAD_VERSION__=${JSON.stringify(version)};`,
    `window.__PAPERREAD_STANDALONE__=true;`,
    `window.__PAPERREAD_ICON_URL__=${JSON.stringify(appIconUrl(192, revision))};`,
    initialProject ? `window.__PAPERREAD_INITIAL_PROJECT__=${JSON.stringify(initialProject)};` : '',
    `(function(){try{var t=localStorage.getItem('paperread.theme');if(t==='dark'||(!t&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.setAttribute('data-theme','dark');}}catch(_){}})();`,
  ]
    .filter(Boolean)
    .join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PaperThink — LaTeX 论文工作台</title>
  <meta name="theme-color" content="#f7f8fa" />
  <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#151920" />
  <link rel="manifest" href="/paperread/manifest.webmanifest" />
  <link rel="icon" type="image/x-icon" sizes="16x16 24x24 32x32 48x48" href="/favicon.ico?v=${revision}" />
  <link rel="apple-touch-icon" sizes="192x192" href="${appIconUrl(192, revision)}" />
  <style>
    html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
    body { --boot-ink: #253047; --boot-muted: #657288; --boot-track: #e5eaf3; --boot-accent: #657fb4; background: #f8f9fb; color: var(--boot-ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    html[data-theme="dark"] body, body[data-ds-dark-theme] { --boot-ink: #e8ecf5; --boot-muted: #abb8cd; --boot-track: #30394c; --boot-accent: #a6b9ed; background: #151920; }
    #pr-boot-loading { height: 100%; display: grid; place-items: center; text-align: center; }
    #pr-boot-loading img { display: block; width: 88px; height: 88px; margin: -8px auto 0; }
    .pr-boot-wordmark { font-size: 27px; line-height: 1.2; font-weight: 650; letter-spacing: -.03em; }
    .pr-boot-caption { margin: 7px 0 0; font-size: 13px; color: var(--boot-muted); }
    .pr-boot-track { width: 128px; height: 3px; border-radius: 3px; overflow: hidden; background: var(--boot-track); margin: 21px auto 0; }
    .pr-boot-track::before { content: ''; display: block; width: 37px; height: 100%; border-radius: inherit; background: var(--boot-accent); transform: translateX(45px); }
    @media (prefers-reduced-motion: no-preference) { .pr-boot-track::before { animation: pr-boot-sweep 1.5s ease-in-out infinite alternate; } }
    @keyframes pr-boot-sweep { from { transform: translateX(0); } to { transform: translateX(91px); } }
  </style>
  <script>${bootPayload}</script>
</head>
<body>
  <script>(function(){try{if(document.documentElement.getAttribute('data-theme')==='dark'){document.body.setAttribute('data-ds-dark-theme','true');}}catch(_){}})();</script>
  <div id="root"><div id="pr-boot-loading" role="status"><div>
    <img src="${appIconUrl(192, revision)}" width="88" height="88" alt="" />
    <div class="pr-boot-wordmark">PaperThink</div>
    <p class="pr-boot-caption">正在准备工作区</p>
    <div class="pr-boot-track" aria-hidden="true"></div>
  </div></div></div>
  <script src="/paperread/assets/react/react.production.min.js"></script>
  <script src="/paperread/assets/react/react-dom.production.min.js"></script>
  <script src="/paperread/client.js"></script>
</body>
</html>`;
}

/**
 * Create a standalone Node HTTP request handler `(req, res) => Promise<void>`.
 */
export function createPaperThinkHandler(options = {}) {
  const legal = options.legal;
  const desktopStatus = options.updates?.status();
  const version = desktopStatus?.version || packageVersion;
  const updates = desktopStatus && desktopStatus.phase !== 'unconfigured' ? options.updates : createPublicReleaseChecker(version);
  const outlineRoots = new Map();
  const writingRoots = new Map();
  const thinkRequests = new Map();
  let writingCheck;
  let guideReview;
  const demoWritingRoots = new Set();
  const pdfPreview = createPdfPreview();
  let library;
  const insights=createInsights(),account=createAccount();
  const workspace=createGitWorkspace({username:account.username});
  async function writingRoot(params) {
    const root = writingRoots.get(params.projectRoot);
    if (root && await fs.realpath(params.projectRoot).catch(() => null) === root) return root;
    throw Object.assign(new Error('请先在 PaperThink 中打开要修改的论文工程。'), { code: 'WRITING_PROJECT' });
  }
  const getOrigin = typeof options.getOrigin === 'function' ? options.getOrigin : () => options.origin || null;
  const initialProject = typeof options.initialProject === 'string' ? options.initialProject : '';
  const token = randomUUID();
  const reports = [];
  const moduleCache = new Map();
  const moduleErrors = [];

  function report(kind, message, detail) {
    reports.push({ at: new Date().toISOString(), kind: String(kind), message: String(message ?? ''), detail: detail ?? null });
    if (reports.length > REPORT_LIMIT) reports.splice(0, reports.length - REPORT_LIMIT);
  }

  async function loadModule(name) {
    if (moduleCache.has(name)) return moduleCache.get(name);
    const spec = MODULE_SPECS[name];
    if (!spec) throw Object.assign(new Error(`unknown module ${name}`), { code: 'NO_MODULE' });
    try {
      const url = new URL(spec, import.meta.url);
      const mod = await import(url.href);
      moduleCache.set(name, mod);
      return mod;
    } catch (error) {
      moduleErrors.push({ module: name, at: new Date().toISOString(), message: String(error && error.message ? error.message : error) });
      if (moduleErrors.length > 40) moduleErrors.splice(0, moduleErrors.length - 40);
      throw Object.assign(new Error(`模块 ${name} 加载失败: ${error && error.message ? error.message : error}`), { code: 'MODULE_LOAD_FAILED' });
    }
  }

  async function call(moduleName, fnName, params) {
    const mod = await loadModule(moduleName);
    const fn = mod[fnName];
    if (typeof fn !== 'function') {
      throw Object.assign(new Error(`模块 ${moduleName} 未实现 ${fnName}`), { code: 'METHOD_NOT_IMPLEMENTED' });
    }
    return fn(params ?? {});
  }

  const handlers = {
    async desktopReleaseNotes() {
      return readVersionNotes(APP_DIR, version);
    },
    async desktopUpdateStatus() {
      return { ...updates.status(), upgradeNotice: options.updates?.notice?.() || null };
    },
    async checkDesktopUpdate(params) {
      return updates.check(params?.route);
    },
    async downloadDesktopUpdate() {
      return updates.download?.() || updates.status();
    },
    async acknowledgeDesktopUpdate(params) {
      return options.updates?.acknowledgeNotice?.(params.id) || { acknowledged: false };
    },
    async ping() {
      return { ok: true, version, token, katex: true, standalone: true };
    },
    async clientReport(params) {
      report(params.kind || 'client', params.message, params.detail);
      return { ok: true };
    },
    async debugState() {
      const state = {
        version,
        standalone: true,
        hostRev: 'standalone-v1',
        reports: reports.slice(),
        moduleErrors,
        modules: [...moduleCache.keys()],
        jobs: [],
      };
      try {
        const translate = await loadModule('translate');
        if (typeof translate.debugJobs === 'function') state.jobs = translate.debugJobs();
      } catch {
        /* optional */
      }
      return state;
    },
    async pickDirectory(params) {
      return call('picker', 'pickDirectory', params);
    },
    async openProject(params) {
      const project = await call('project', 'openProject', params);
      if (project.root && !project.demo) outlineRoots.set(project.root,await fs.realpath(project.root));
      if (project.texFiles?.length) writingRoots.set(project.root, await fs.realpath(project.root));
      return project;
    },
    async getOnboardingStatus() {
      return call('onboarding', 'getOnboardingStatus', {});
    },
    async acknowledgeOnboarding() {
      return call('onboarding', 'acknowledgeOnboarding', {});
    },
    async createDemoProject() {
      const project = await call('demo', 'createDemoProject', {});
      const root = await fs.realpath(project.root);
      writingRoots.set(project.root, root);
      demoWritingRoots.add(root);
      return project;
    },
    async loadDocument(params) {
      const projectRoot = String(params.projectRoot || '');
      const relPath = String(params.relPath || '');
      const doc = await call('latex', 'parseDocument', { root: projectRoot, relPath });
      let annotations = [];
      try {
        const res = await call('annotations', 'listAnnotations', { projectRoot, relPath });
        annotations = (res && res.annotations) || [];
      } catch (error) {
        report('annotations-load', String(error && error.message ? error.message : error));
      }
      try {
        const figures = await loadModule('figures');
        if (typeof figures.materializeDocumentImages === 'function') {
          await figures.materializeDocumentImages(doc, projectRoot);
        }
      } catch (error) {
        report('figures-materialize', String(error && error.message ? error.message : error));
      }
      return { doc, annotations };
    },
    async writingOutline(params) {
      const root=outlineRoots.get(params.projectRoot);
      if (!root || demoWritingRoots.has(root) || await fs.realpath(params.projectRoot)!==root)
        throw Error('请先打开自己的论文工程。');
      return writingOutline(root,params);
    },
    async gitWorkspace(params){
      const root=await writingRoot(params);
      if(demoWritingRoots.has(root))throw Error('示例工程不支持提交。');
      return workspace(root,params);
    },
    async account(params){
      if (params.op === 'logout') { writingCheck?.clear(); guideReview?.clear(); }
      const root=params.projectRoot?await writingRoot(params):null;
      return account.run(params,demoWritingRoots.has(root)?null:root);
    },
    async readingInsights(params){
      if(params.op==='guide')throw Error('无效操作。');
      return insights(params);
    },
    async library(params) {
      const root = params.projectRoot ? await writingRoot(params) : null;
      library ||= createLibrary();
      return library.run(params, demoWritingRoots.has(root) ? null : root);
    },
    async pdfPreview(params) {
      return pdfPreview.status(await writingRoot(params), params);
    },
    async renderMath(params) {
      const items = Array.isArray(params && params.items) ? params.items : [];
      const mod = await loadModule('katex');
      const macros = new Map(Object.entries(params?.macros || {}).filter(([name, def]) =>
        /^[a-z@]+$/i.test(name) && Number.isInteger(def?.nargs) && def.nargs >= 0 && def.nargs <= 9 &&
        typeof def.body === 'string' && (def.default == null || typeof def.default === 'string')));
      const out = items.slice(0, 200).map((item) => {
        const tex = String((item && item.tex) || '');
        const display = !!(item && item.display);
        try {
          const rendered = mod.renderMath(expandMacros(tex, macros), { display, untrusted: params?.untrusted === true });
          return { html: rendered.html, ok: rendered.ok !== false, error: rendered.ok === false ? rendered.error || 'render failed' : undefined };
        } catch (error) {
          return { html: '', ok: false, error: String(error && error.message ? error.message : error) };
        }
      });
      return { items: out };
    },
    async chatConfig() {
      return call('chat', 'chatConfig', {});
    },
    async chatTestModels(params) {
      return call('chat', 'chatTestModels', params);
    },
    async testModelResponse(params, signal) {
      return call('chat', 'testModelResponse', { ...params, signal });
    },
    async chat(params) {
      return call('chat', 'chat', params);
    },
    async writingHistory(params) {
      return (await loadModule('writing')).writingHistory(await writingRoot(params));
    },
    async writingSession(params) {
      return (await loadModule('writing')).writingSession(await writingRoot(params), params.sessionId);
    },
    async autonomousWritingHistory(params) {
      return (await loadModule('autonomousWriting')).autonomousWritingHistory(
        await writingRoot(params), params.relPath, params.id,
      );
    },
    async writingGuide(params) {
      const root=await writingRoot(params);
      if (demoWritingRoots.has(root)) throw Error('请先打开自己的论文工程。');
      const {createGuideReview}=await import('./writing-guide.js');
      guideReview ??= createGuideReview();
      return guideReview.run(root,params);
    },
    async writingFeedback(params) {
      const root = await writingRoot(params);
      if (params.change && demoWritingRoots.has(root)) throw new Error('请打开自己的论文工程后保存写作规则。');
      return (await import('./writing-feedback.js')).writingFeedback(root, params.change, params.personal===true);
    },
    async configureThink(params) {
      const root = params.projectRoot && params.action !== 'disable' ? await writingRoot(params) : null;
      return (await import('./think.js')).configureThink(demoWritingRoots.has(root) ? null : root, params);
    },
    async suggestThink(params) {
      const root = await writingRoot(params);
      if (demoWritingRoots.has(root)) throw new Error('请先打开自己的论文工程。');
      const { suggestThink } = await import('./think.js');
      params={...params,termEvidence:await resolveTermEvidence(library,root,params.termChoice,'think')};
      const id = params.requestId;
      if (!id) return suggestThink(root, params);
      if (thinkRequests.has(id)) throw new Error('这条建议还在生成中。');
      const request = { root, phase: 'checking' };
      thinkRequests.set(id, request);
      try {
        return await suggestThink(root, params, undefined, phase => { request.phase = phase; });
      } finally {
        thinkRequests.delete(id);
      }
    },
    async writingCheck(params) {
      const root = await writingRoot(params);
      if (demoWritingRoots.has(root)) throw new Error('请先打开自己的论文工程。');
      if (!writingCheck) {
        const {createWritingCheck} = await import('./writing-check.js');
        writingCheck ??= createWritingCheck({getLibrary:()=>library});
      }
      return writingCheck.run(root, params);
    },
    async thinkProgress(params) {
      const request = thinkRequests.get(params.requestId);
      return { phase: request && request.root === await writingRoot(params) ? request.phase : '' };
    },
    async markThinkEdit(params) {
      return (await import('./think-usage.js')).markThinkEdit(await writingRoot(params), params);
    },
    async startAutonomousWriting(params) {
      const root = await writingRoot(params);
      if (demoWritingRoots.has(root)) throw Object.assign(new Error('请打开自己的论文工程后使用自动审改。'), { code: 'AUTO_DEMO' });
      const [worker, chat, settingsModule] = await Promise.all([
        loadModule('autonomousWriting'), loadModule('chat'), loadModule('settings'),
      ]);
      const settings = await settingsModule.loadSettings();
      const keyInfo = await settingsModule.resolveApiKeyInfo(settings);
      if (!keyInfo.key) throw Object.assign(new Error(settingsModule.missingApiKeyMessage(settings.apiBase)), { code: 'CHAT_NO_KEY' });
      const { judgeWriting, writingJudgeKey } = await import('./writing-judge.js');
      const judgeKey = await writingJudgeKey(settings);
      if (!judgeKey.key) throw Object.assign(new Error('请在「模型设置 → 模型配置」中配置 DMXAPI 中国站令牌，以启用 Jev 终审。'),
        { code: 'AUTO_JUDGE_NO_KEY' });
      const connection = { settings, keyInfo };
      const termEvidence=await resolveTermEvidence(library,root,params.termChoice,'auto');
      return worker.startAutonomousWriting(root, {...params,termEvidence},
        (input, context, options) => chat.chat(input, context, { ...options, connection }),
        (context, options) => judgeWriting(context, { ...options, key: judgeKey.key }));
    },
    async stopAutonomousWriting(params) {
      const stopped = (await loadModule('autonomousWriting')).stopAutonomousWriting(await writingRoot(params), params.id);
      return { stopped };
    },
    async parseDocument(params) {
      return call('latex', 'parseDocument', params);
    },
    async gitLog(params) {
      return call('git', 'gitLog', params);
    },
    async gitShow(params) {
      return call('git', 'gitShow', params);
    },
    async buildDiff(params) {
      if(params.source?.kind==='cloud'){
        const saved=account.comparison(await writingRoot(params));
        if(!saved||saved.revision!==params.source.revision)throw Error('请在账户与同步中重新加载对比版本。');
        return (await loadModule('diff')).buildDiff(params,saved);
      }
      return call('diff', 'buildDiff', params);
    },
    async listAnnotations(params) {
      return call('annotations', 'listAnnotations', params);
    },
    async saveAnnotation(params) {
      return call('annotations', 'saveAnnotation', params);
    },
    async deleteAnnotation(params) {
      return call('annotations', 'deleteAnnotation', params);
    },
    async applyAnnotationPatch(params) {
      return call('annotations', 'applyAnnotationPatch', params);
    },
    async locateAnnotationLatex(params) {
      return call('annotations', 'locateAnnotationLatex', params);
    },
    async applyDirectManualEdit(params) {
      return call('annotations', 'applyDirectManualEdit', params);
    },
    async revertAnnotationPatch(params) {
      return call('annotations', 'revertAnnotationPatch', params);
    },
    async rejectAnnotationProposal(params) {
      return call('annotations', 'rejectAnnotationProposal', params);
    },
    async pollProjectUpdates(params) {
      return call('annotations', 'pollProjectUpdates', params);
    },
    async finalizeAnnotations(params) {
      return call('annotations', 'finalizeAnnotations', params);
    },
    async exportAnnotations(params) {
      return call('annotations', 'exportAnnotations', params);
    },
    async translateStart(params) {
      return call('translate', 'translateStart', params);
    },
    async translatePoll(params) {
      return call('translate', 'translatePoll', params);
    },
    async translateCancel(params) {
      return call('translate', 'translateCancel', params);
    },
    async translateSelection(params) {
      return call('translate', 'translateSelection', params);
    },
    async verifyTerm(params) {
      if (params.confirmed!==true || !library) throw Error('请先检索并确认要发送的原文片段。');
      const samples=await library.run({...params,action:'textEvidence'});
      return call('translate','verifyTerm',{...params,samples});
    },
    async smartTerm(params) {
      return call('translate', 'smartTerm', params);
    },
    async lookupWord(params) {
      return call('translate', 'lookupWord', params);
    },
    async getSettings(params) {
      return call('translate', 'getSettings', params);
    },
    async saveSettings(params) {
      const saved = await call('translate', 'saveSettings', params);
      const patch = params.patch || params;
      if ('apiKey' in patch || 'apiBase' in patch) { writingCheck?.clear(); guideReview?.clear(); }
      return saved;
    },
    async getModelUsage(params) {
      return call('modelUsage', 'getModelUsage', params);
    },
    async saveModelUsageConnection(params) {
      return call('modelUsage', 'saveModelUsageConnection', params);
    },
    async getModelUsageConnections() {
      return call('modelUsage', 'getModelUsageConnections', {});
    },
    async getUsageStats() {
      return call('stats', 'getUsageStats', {});
    },
    async recordUsage(params) {
      return call('stats', 'recordUsage', params);
    },
    async getProjectAssetUrl(params) {
      const root = String(params.projectRoot || '');
      const rel = String(params.relPath || '');
      return { url: `/paperread/assets/project?root=${Buffer.from(root, 'utf8').toString('base64url')}&path=${encodeURIComponent(rel)}` };
    },
  };

  function authorized(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // non-browser caller on loopback
    const own = getOrigin();
    if (own && origin === own) return true;
    const host = req.headers.host;
    if (host && (origin === `http://${host}` || origin === `https://${host}`)) return true;
    const supplied = req.headers['x-paperread-token'];
    if (typeof supplied === 'string' && supplied === token) return true;
    return false;
  }

  async function handleRpc(req, res) {
    if (!authorized(req)) {
      sendJson(res, 403, { ok: false, error: { code: 'FORBIDDEN_ORIGIN', message: '请求来源不被允许' } });
      return;
    }
    let body;
    try {
      body = await readBody(req);
    } catch {
      sendJson(res, 413, { ok: false, error: { code: 'BODY_TOO_LARGE', message: '请求体过大' } });
      return;
    }
    let envelope;
    try {
      envelope = body ? JSON.parse(body) : {};
    } catch {
      sendJson(res, 400, { ok: false, error: { code: 'BAD_JSON', message: '请求不是合法 JSON' } });
      return;
    }
    const method = String(envelope && envelope.method ? envelope.method : '');
    if (['library','readingInsights','account','gitWorkspace','writingCheck','writingGuide'].includes(method) && req.headers['x-paperread-token'] !== token) {
      sendJson(res, 403, { ok:false, error:{ code:'TOKEN_MISSING',message:'请重新打开文献库。' } });
      return;
    }
    const handler = handlers[method];
    if (!handler) {
      sendJson(res, 404, { ok: false, error: { code: 'NO_METHOD', message: `未知方法: ${method}` } });
      return;
    }
    const controller = method === 'testModelResponse' ? new AbortController() : null;
    const cancel = () => controller.abort();
    if (controller) res.once('close', cancel);
    try {
      const data = await handler(envelope.params || {}, controller?.signal);
      if (!res.destroyed) sendJson(res, 200, { ok: true, data });
    } catch (error) {
      const code = (error && error.code) || 'HANDLER_FAILED';
      const message = String(error && error.message ? error.message : error);
      report('rpc-error', `${method}: ${message}`, { code });
      if (!res.destroyed) sendJson(res, 200, { ok: false, error: { code, message, detail: error && error.detail ? error.detail : null } });
    } finally {
      if (controller) res.off('close', cancel);
    }
  }

  async function handleChatStream(req, res) {
    if (!authorized(req)) {
      sendJson(res, 403, { ok: false, error: { code: 'FORBIDDEN_ORIGIN', message: '请求来源不被允许' } });
      return;
    }
    let body;
    try {
      body = await readBody(req, 16 * 1024 * 1024);
    } catch {
      sendJson(res, 413, { ok: false, error: { code: 'BODY_TOO_LARGE', message: '请求体过大' } });
      return;
    }
    let payload;
    try {
      payload = body ? JSON.parse(body) : {};
    } catch {
      sendJson(res, 400, { ok: false, error: { code: 'BAD_JSON', message: '请求不是合法 JSON' } });
      return;
    }
    const ac = new AbortController();
    let writingHeartbeat;
    const onClose = () => {
      clearInterval(writingHeartbeat);
      try {
        ac.abort();
      } catch {
        /* ignore */
      }
    };
    res.on('close', onClose);
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    });
    let wroteDone = false;
    const write = (frame) => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(`${JSON.stringify(frame)}\n`);
      } catch {
        /* client gone */
      }
    };
    if (payload.mode === 'writing') {
      const heartbeat = () => write({ type: 'writingHeartbeat' });
      heartbeat();
      writingHeartbeat = setInterval(heartbeat, 5000);
      writingHeartbeat.unref();
    }
    try {
      const chat = await loadModule('chat');
      if (payload.mode === 'writing') {
        const writing = await loadModule('writing');
        const root = await writingRoot(payload);
        const generate = demoWritingRoots.has(root) ? (await loadModule('demo')).demoWritingReply : chat.chat;
        const termEvidence=await resolveTermEvidence(library,root,payload.termChoice,'writing');
        const expressions=payload.expressionRefs && !demoWritingRoots.has(root)
          ? await library.run({action:'expressions',op:'writing',refs:payload.expressionRefs},root) : undefined;
        const getReadingGuide=demoWritingRoots.has(root)?null:(hint,apiBase,model)=>
          insights({op:'guide',hint,apiBase,model}).catch(()=>[]);
        const result = await writing.writingTurn(root, { ...payload, termEvidence, expressions, getReadingGuide, signal: ac.signal }, generate, write);
        write({ type: 'writingResult', ...result });
        wroteDone = true;
      } else if (payload.stream === false) {
        const result = await chat.chat({ ...payload, signal: ac.signal });
        write({ type: 'done', model: result && result.model, usage: (result && result.usage) || null });
        if (result && result.content) write({ type: 'content', text: result.content });
        wroteDone = true;
      } else {
        if (typeof chat.streamChat !== 'function') {
          throw Object.assign(new Error('chat 模块未实现 streamChat'), { code: 'METHOD_NOT_IMPLEMENTED' });
        }
        const stream = chat.streamChat({ ...payload, signal: ac.signal });
        for await (const evt of stream) {
          if (!evt) continue;
          if (evt.type === 'delta' && evt.text !== undefined && evt.text !== null) {
            write({ type: 'delta', text: String(evt.text) });
          } else if (evt.type === 'done') {
            write({ type: 'done', model: evt.model || payload.model || null, usage: evt.usage || null });
            wroteDone = true;
          } else if (evt.type === 'error') {
            write({ type: 'error', message: String(evt.message || 'chat failed') });
            wroteDone = true;
          }
        }
      }
    } catch (error) {
      const message = String(error && error.message ? error.message : error);
      report('chat-error', message, { code: error && error.code });
      write({ type: 'error', message, code: error && error.code ? String(error.code) : null });
      wroteDone = true;
    } finally {
      clearInterval(writingHeartbeat);
      if (!wroteDone) write({ type: 'done', model: payload.model || null, usage: null });
      res.removeListener('close', onClose);
      try {
        res.end();
      } catch {
        /* ignore */
      }
    }
  }

  async function serveStaticFile(res, absPath, cacheControl = 'private, max-age=86400') {
    try {
      const st = await fs.stat(absPath);
      if (!st.isFile()) throw new Error('not a file');
      if (st.size > 32 * 1024 * 1024) throw new Error('too large');
      const body = await fs.readFile(absPath);
      const ext = path.extname(absPath).toLowerCase();
      res.writeHead(200, {
        'content-type': MIME[ext] || 'application/octet-stream',
        'content-length': String(body.length),
        'cache-control': cacheControl,
      });
      res.end(body);
    } catch {
      sendText(res, 404, 'not found');
    }
  }

  async function handleStaticDir(res, baseDir, prefix, url, { allowJs = false, cacheControl = 'private, max-age=86400' } = {}) {
    let rel = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : '';
    try {
      rel = decodeURIComponent(rel);
    } catch {
      sendText(res, 400, 'bad path');
      return;
    }
    const abs = path.resolve(baseDir, rel);
    if (!rel || !isInside(baseDir, abs)) {
      sendText(res, 403, 'forbidden');
      return;
    }
    if (!allowJs && /\.(js|mjs)$/i.test(rel)) {
      sendText(res, 404, 'not found');
      return;
    }
    await serveStaticFile(res, abs, cacheControl);
  }

  async function handleProjectAsset(req, res, url) {
    let root;
    try {
      root = decodeRoot(url.searchParams.get('root') || '');
    } catch {
      sendText(res, 400, 'bad root');
      return;
    }
    const rel = url.searchParams.get('path') || '';
    if (!root || !rel) {
      sendText(res, 400, 'missing path');
      return;
    }
    const rootAbs = path.resolve(root);
    const abs = path.resolve(rootAbs, rel);
    if (!isInside(rootAbs, abs)) {
      sendText(res, 403, 'forbidden');
      return;
    }
    try {
      const st = await fs.stat(abs);
      if (!st.isFile()) throw new Error('not a file');
      if (st.size > 32 * 1024 * 1024) throw new Error('too large');
      const ext = path.extname(abs).toLowerCase();
      const type = MIME[ext];
      if (!type) {
        sendText(res, 415, 'unsupported media type');
        return;
      }
      const body = await fs.readFile(abs);
      res.writeHead(200, { 'content-type': type, 'content-length': String(body.length), 'cache-control': 'private, max-age=300' });
      res.end(body);
    } catch {
      sendText(res, 404, 'not found');
    }
  }

  report('activate', `PaperThink v${version}`, { token: `${token.slice(0, 8)}…` });

  async function handleRequest(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    if (legal && pathname.startsWith('/paperread/legal/')) {
      const document = pathname === '/paperread/legal/terms' ? legal.documents.terms :
        pathname === '/paperread/legal/privacy' ? legal.documents.privacy : null;
      if (document && req.method === 'GET') {
        res.setHeader('cache-control', 'no-store');
        sendText(res, 200, renderLegalDocument(document), 'text/html; charset=utf-8');
        return;
      }
      if (pathname === '/paperread/legal/accept' && req.method === 'POST') {
        if (!authorized(req)) {
          sendText(res, 403, '请求来源不被允许');
          return;
        }
        let input;
        try {
          input = new URLSearchParams(await readBody(req, 4096));
        } catch {
          sendText(res, 400, '确认请求无效');
          return;
        }
        const showConsent = (status, error) => {
          res.setHeader('cache-control', 'no-store');
          sendText(res, status, renderLegalConsent({ revision: legal.revision, token, search: url.search, error }),
            'text/html; charset=utf-8');
        };
        if (input.get('token') !== token || input.get('revision') !== legal.revision || input.get('accepted') !== 'yes') {
          showConsent(403, '请重新勾选当前版本的协议后继续。');
          return;
        }
        try {
          await legal.accept();
        } catch {
          showConsent(500, '无法保存本机的确认记录。请检查用户目录的写入权限，然后重试。');
          return;
        }
        res.writeHead(303, { location: '/' + url.search, 'cache-control': 'no-store' });
        res.end();
        return;
      }
      sendText(res, 404, 'not found');
      return;
    }

    const needsConsent = pathname === '/paperread/rpc' || pathname === '/paperread/chat' ||
      pathname === '/paperread/assets/project' || pathname.startsWith('/paperread/pdf-preview/') || pathname.startsWith('/paperread/library-pdf/');
    if (legal && needsConsent && !await legal.accepted()) {
      sendJson(res, 403, { ok: false, error: { code: 'TERMS_REQUIRED', message: '请先阅读并同意软件使用协议。' } });
      return;
    }

    // 1. Standalone Web Entry
    if (pathname === '/' || pathname === '/index.html') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendText(res, 405, 'method not allowed');
        return;
      }
      const html = legal && !await legal.accepted()
        ? renderLegalConsent({ revision: legal.revision, token, search: url.search })
        : renderIndexHtml({ token, version, initialProject, revision: await iconRevision(version) });
      const body = Buffer.from(html, 'utf8');
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': String(body.length),
        'cache-control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    // 2. Client bundle
    if (pathname === '/paperread/client.js') {
      if (req.method !== 'GET') {
        sendText(res, 405, 'method not allowed');
        return;
      }
      await serveStaticFile(res, CLIENT_BUNDLE, 'no-store');
      return;
    }

    // 3. RPC endpoint
    if (pathname === '/paperread/rpc') {
      if (req.method === 'POST') {
        await handleRpc(req, res);
        return;
      }
      sendText(res, 405, 'method not allowed');
      return;
    }

    // 4. Streaming AI chat (NDJSON)
    if (pathname === '/paperread/chat') {
      if (req.method === 'POST') {
        await handleChatStream(req, res);
        return;
      }
      sendText(res, 405, 'method not allowed');
      return;
    }

    // PDF preview renderer and per-session compiled documents.
    if (pathname.startsWith('/paperread/assets/pdfjs/')) {
      await handleStaticDir(res, PDFJS_DIR, '/paperread/assets/pdfjs/', url, { allowJs: true });
      return;
    }
    const previewId = /^\/paperread\/pdf-preview\/([\da-f-]{36})\.pdf$/.exec(pathname)?.[1];
    const paperId = /^\/paperread\/library-pdf\/([\da-f-]{36})\.pdf$/.exec(pathname)?.[1];
    if (req.method === 'GET' && (previewId || paperId)) {
      const file = paperId ? library?.file(paperId) : pdfPreview.file(previewId);
      const stat = file && await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) {
        sendText(res, 404, 'PDF preview not found');
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/pdf',
        'content-length': String(stat.size),
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      });
      await pipeline(createReadStream(file), res).catch(() => {});
      return;
    }

    // 5. Vendored React 18 UMD assets
    if (pathname.startsWith('/paperread/assets/react/')) {
      await handleStaticDir(res, REACT_DIR, '/paperread/assets/react/', url, { allowJs: true });
      return;
    }

    // 6. Vendored KaTeX CSS & fonts
    if (pathname.startsWith('/paperread/assets/katex/')) {
      await handleStaticDir(res, KATEX_DIR, '/paperread/assets/katex/', url, { allowJs: false });
      return;
    }

    // 7. Installable app metadata and icons
    if (pathname === '/paperread/manifest.webmanifest') {
      const revision = await iconRevision();
      sendText(res, 200, JSON.stringify({
        id: '/', name: 'PaperThink', short_name: 'PaperThink',
        start_url: '/', scope: '/', display: 'standalone',
        background_color: '#f7f8fa', theme_color: '#f7f8fa',
        icons: APP_ICON_SIZES.map(size => ({
          src: appIconUrl(size, revision), sizes: `${size}x${size}`, type: 'image/png', purpose: 'any',
        })),
      }), 'application/manifest+json; charset=utf-8');
      return;
    }
    if (BRAND_ASSETS.has(pathname)) {
      await serveStaticFile(res, BRAND_ASSETS.get(pathname));
      return;
    }
    if (pathname === '/paperread/assets/icon.png') {
      await serveStaticFile(res, ICON_PNG_PATH, 'private, max-age=86400');
      return;
    }
    if (pathname === '/favicon.ico') {
      await serveStaticFile(res, ICON_ICO_PATH, 'private, max-age=86400');
      return;
    }
    if (pathname === '/paperread/assets/icon.svg') {
      res.writeHead(302, { location: appIconUrl(192, await iconRevision()), 'cache-control': 'no-store' });
      res.end();
      return;
    }

    // 8. Paper project images / PDFs
    if (pathname === '/paperread/assets/project') {
      await handleProjectAsset(req, res, url);
      return;
    }

    // 9. Health / version probe
    if (pathname === '/paperread/assets/health') {
      sendJson(res, 200, { ok: true, version, standalone: true,
        ...(options.desktopSession ? { desktopSession: options.desktopSession } : {}),
      });
      return;
    }

    sendText(res, 404, 'not found');
  }
  handleRequest.close = async () => { writingCheck?.clear(); guideReview?.clear(); await pdfPreview.close(); await library?.close(); };
  return handleRequest;
}
