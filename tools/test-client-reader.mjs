/**
 * Smoke test for the PaperThink client bundle (client-reader scope, no browser).
 *
 * There is no browser/jsdom in this workspace, so this harness:
 *   1. evaluates the generated client.js in a Node `vm` sandbox with a tiny fake
 *      React (createElement + one-shot hooks) and a fake DOM/localStorage/fetch,
 *   2. calls the module's apply() against a mock cordis ctx and checks the slot
 *      registrations (main 'paperread', sidebar.panellist id 'paperread'),
 *   3. renders the registered page shell with a recursive renderer:
 *        - onboarding (no project) state
 *        - project + placeholder-shaped document (rootBlocks only)
 *        - project + full synthetic document (sections/meta/math/figure/table/
 *          theorem/list/code/bibliography/raw)
 *        - translation units (EN+ZH sentence spans), annotations gutter,
 *          diff mode with "only changes" collapsing
 *   4. unit-checks PR.buildZhRuns, PR.buildTocBadges, prefs persistence and
 *      PR.api error text.
 *
 * Errors inside client-reader components fail the test; errors inside feature
 * components are reported as warnings because this harness cannot fully emulate
 * React (feature modules are developed in parallel).
 *
 * Run: node paperread-plugin/tools/build-client.mjs && node paperread-plugin/tools/test-client-reader.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(TOOLS_DIR, '..');
const BUNDLE = path.join(PKG_DIR, 'client.js');

let failures = 0;
let checks = 0;
const warnings = [];
const renderErrors = [];

function ok(condition, label) {
  checks += 1;
  if (condition) {
    console.log(`  ok   ${label}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${label}`);
  }
}

function section(title) {
  console.log(`\n${title}`);
}

/* ------------------------------------------------------------------ fake React */

function flatten(value, out) {
  const list = out || [];
  if (Array.isArray(value)) {
    value.forEach((item) => flatten(item, list));
  } else if (value !== undefined) {
    list.push(value);
  }
  return list;
}

const React = {
  version: '18.2.0',
  Fragment: Symbol('react.fragment'),
  createElement(type, props, ...children) {
    return { __el: true, type, props: props || {}, children: flatten(children) };
  },
  isValidElement(node) {
    return !!(node && node.__el);
  },
  cloneElement(node, extraProps) {
    return {
      __el: true,
      type: node.type,
      props: Object.assign({}, node.props, extraProps || {}),
      children: node.children || [],
    };
  },
  createContext(defaultValue) {
    return { Provider: (props) => (props ? props.children : null), Consumer: () => null, defaultValue };
  },
  memo(component) {
    return component;
  },
  forwardRef(render) {
    return function RefForwarded(props) {
      return render(props, null);
    };
  },
  createRef() {
    return { current: null };
  },
  Children: {
    toArray: (children) => flatten(children),
    map: (children, fn) => flatten(children).map(fn),
    only: (children) => children,
  },
  useState(initial) {
    return [typeof initial === 'function' ? initial() : initial, () => {}];
  },
  useReducer(reducer, initial, initFn) {
    const value = typeof initFn === 'function' ? initFn(initial) : initial;
    return [value, () => {}];
  },
  useRef(initial) {
    return { current: initial === undefined ? null : initial };
  },
  useMemo(fn) {
    return fn();
  },
  useCallback(fn) {
    return fn;
  },
  useEffect() {},
  useLayoutEffect() {},
  useImperativeHandle() {},
  useDebugValue() {},
  useSyncExternalStore(subscribe, getSnapshot) {
    return getSnapshot();
  },
  useContext() {
    return null;
  },
  useId() {
    return 'pr-test-id';
  },
};
React.Component = class Component {
  constructor(props) {
    this.props = props || {};
    this.state = {};
  }
  setState(partial) {
    this.state = Object.assign({}, this.state, typeof partial === 'function' ? partial(this.state) : partial);
  }
  forceUpdate() {}
};

/* -------------------------------------------------------------- fake DOM/env */

function createMemoryStorage() {
  const data = new Map();
  return {
    getItem(key) {
      return data.has(key) ? data.get(String(key)) : null;
    },
    setItem(key, value) {
      data.set(String(key), String(value));
    },
    removeItem(key) {
      data.delete(String(key));
    },
    clear() {
      data.clear();
    },
    key() {
      return null;
    },
    get length() {
      return data.size;
    },
    _data: data,
  };
}

const storage = createMemoryStorage();
const fetchCalls = [];
const fetchHandlers = {};

function fakeResponse(payload) {
  return {
    ok: true,
    status: 200,
    text: () => Promise.resolve(JSON.stringify({ ok: true, data: payload })),
    json: () => Promise.resolve({ ok: true, data: payload }),
  };
}

function fakeFetch(url, init) {
  let body = null;
  try {
    body = init && init.body ? JSON.parse(init.body) : null;
  } catch (error) {
    body = null;
  }
  const method = body && body.method;
  fetchCalls.push({ url: String(url), method, params: body && body.params });
  if (method && Object.prototype.hasOwnProperty.call(fetchHandlers, method)) {
    const handler = fetchHandlers[method];
    const result = typeof handler === 'function' ? handler(body.params) : handler;
    if (result && result.__error) {
      return Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify({ ok: false, error: result.__error })),
      });
    }
    return Promise.resolve(fakeResponse(result));
  }
  return Promise.resolve(fakeResponse({ ok: true }));
}

function fakeElement(tag) {
  const element = {
    tagName: String(tag || 'div').toUpperCase(),
    style: {},
    dataset: {},
    children: [],
    setAttribute() {},
    removeAttribute() {},
    appendChild(child) {
      element.children.push(child);
      return child;
    },
    removeChild() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    getAttribute() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    scrollIntoView() {},
    getBoundingClientRect() {
      return { top: 0, left: 0, width: 0, height: 0 };
    },
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() {
        return false;
      },
    },
    focus() {},
  };
  return element;
}

const documentStub = {
  head: fakeElement('head'),
  body: fakeElement('body'),
  documentElement: fakeElement('html'),
  createElement: (tag) => fakeElement(tag),
  createTextNode: (text) => ({ textContent: String(text) }),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
  execCommand: () => false,
  title: '',
};

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  requestAnimationFrame: (fn) => (typeof fn === 'function' ? 0 : 0),
  cancelAnimationFrame: () => {},
  queueMicrotask,
  fetch: fakeFetch,
  AbortController,
  AbortSignal,
  URL,
  TextEncoder,
  TextDecoder,
  navigator: { languages: ['zh', 'en'], language: 'zh', clipboard: { writeText: () => Promise.resolve(true) } },
  localStorage: storage,
  document: documentStub,
  Promise,
  performance: { now: () => Date.now() },
  structuredClone: (value) => JSON.parse(JSON.stringify(value)),
};
sandbox.window = {
  __PAPERREAD_TOKEN__: 'test-token',
  __PAPERREAD_GLOBAL_ERR__: false,
  __PAPERREAD_MANUAL_MOUNT__: true,
  addEventListener() {},
  removeEventListener() {},
  localStorage: storage,
  location: { href: 'http://127.0.0.1:4318/', origin: 'http://127.0.0.1:4318', search: '', reload() {} },
  requestAnimationFrame: sandbox.requestAnimationFrame,
  setTimeout,
  clearTimeout,
  document: documentStub,
  navigator: sandbox.navigator,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
};
sandbox.globalThis = sandbox;
sandbox.self = sandbox.window;

/* -------------------------------------------------------------- load bundle */

section('bundle load');
const bundleSource = fs.readFileSync(BUNDLE, 'utf8').replace(/\r\n/g, '\n');

try {
  vm.runInNewContext(bundleSource, sandbox, { filename: 'client.js', timeout: 20000 });
} catch (error) {
  console.error('FAIL bundle evaluation threw:', error && error.stack ? error.stack : error);
  process.exit(1);
}
ok(!!sandbox.window.PaperThinkApp && typeof sandbox.window.PaperThinkApp.create === 'function', 'window.PaperThinkApp.create exposed');

let PR = null;
try {
  PR = sandbox.window.PaperThinkApp.create(React);
} catch (error) {
  console.error('FAIL PaperThinkApp.create threw:', error && error.stack ? error.stack : error);
  process.exit(1);
}
ok(!!PR, 'PR instance created by standalone PaperThinkApp');
if (!PR) process.exit(1);
{
  const input='# 研究目标\n## Method $x$\n- [ ] 推导\n```md\n# example\n- [ ] ignore\n```\n$$\n# symbol\n$$\n#### 证明\n- [X] done\n# Results';
  const plan=PR.parseWritingOutline(input);
  ok(plan.roots.length===2 && plan.roots[0].children[0].children[0].title==='证明','outline handles bilingual and skipped heading levels');
  ok(plan.tasks.length===2 && plan.tasks[1].done && input[plan.tasks[1].at]==='X','outline task offsets ignore math and fenced code');
  ok(plan.flat.every(n=>input[n.offset]==='#'),'outline maps headings to Markdown offsets');
  const change=PR.changeOutlineTask;
  ok(change('',PR.parseWritingOutline(''),null,'核对公式')==='- [ ] 核对公式\n','tasks work without headings or TeX');
  const repeat='# A\n  + [X] 同名\n## B\n- [ ] 同名\n原文';
  const r=PR.parseWritingOutline(repeat);
  ok(change(repeat,r,r.tasks[0],'改写')===repeat.replace('同名','改写'),'editing preserves marker, indentation and duplicate labels');
  ok(change(repeat,r,r.tasks[1],null)==='# A\n  + [X] 同名\n## B\n原文','deleting a single task preserves surrounding text');
  ok(change(repeat,r,null,'新任务',0)===repeat.replace('## B','- [ ] 新任务\n\n## B'),'insert before next section');
  const pin=PR.pinOutlineTask,parse=PR.parseWritingOutline;
  const split=parse('# Title\n> **核心主轴**：内容\n## Conclusion\n## 写作进度（V18 · 任务）\n### 阶段 1\n- [x] 已完成\n- [ ] 继续 <!-- paperthink:next -->\n## Appendix');
  ok(split.roots[0].children.map(n=>n.title).join('|')==='Conclusion|Appendix'&&split.tasks.length===2&&
    split.nextTask.node.progress&&split.tasks[0].done,'progress descendants go to tasks while following chapters remain visible');
  const english=parse('# Outline\n## Task scheduling\n## Writing progress\n### Work\n- [ ] Review');
  ok(english.roots[0].children.length===1&&english.roots[0].children[0].title==='Task scheduling'&&
    english.tasks[0].node.progress,'English progress headings do not hide task-related research chapters');
  const mdTasks='## 计划\n- [ ] **7. 审阅引言**（复核 $\\rank G$）\n- [ ] 8. **复查**：核对引用\n';
  const mdTree=parse(mdTasks);
  const marked=pin(mdTasks,mdTree,mdTree.tasks[1]),reopened=parse(marked);
  ok(PR.taskParts(mdTree.tasks[0].label).join('|')==='7. 审阅引言|（复核 $\\rank G$）'&&
     PR.taskParts(reopened.nextTask.label).join('|')==='8. 复查|核对引用'&&
     pin(marked,reopened,reopened.nextTask)===mdTasks,'numbered Markdown task titles and notes survive pin and unpin');
  ok(PR.taskParts('对比 $x: y$')[0]==='对比 $x: y$'&&PR.taskParts('核对 12:30 的进度')[1]==='','math and time punctuation stay inside task titles');
  const inputTasks='# Work\n- [ ] same\n## Part 2\n  + [ ] same\n~~~\n- [ ] ignored <!-- paperthink:next -->\n~~~';
  const parsed=parse(inputTasks);
  const second=pin(inputTasks,parsed,parsed.tasks[1]),pinned=parse(second);
  ok(pinned.nextTask===pinned.tasks[1]&&pinned.nextTask.label==='same','resume pointer is tied to an exact task, not its text');
  const edited=change(second,pinned,pinned.nextTask,'revised');
  ok(parse(edited).nextTask.label==='revised','renaming a pinned task keeps its marker');
  ok(pin(second,pinned,pinned.nextTask)===inputTasks,'unpin preserves fences and original bytes');
  const first=pin(second,pinned,pinned.tasks[0]);
  ok(parse(first).nextTask.node.title==='Work'&&parse(first).tasks.filter(t=>t.marked).length===1,'only one pending task is pinned per project');
  ok(!parse(change(second,pinned,pinned.nextTask,null)).nextTask,'removing pinned task removes pointer');
  const match=PR.outlineManuscriptSection,chapters=[{title:'Methods',children:[{title:'Results'}]}];
  ok(match(chapters,'2.1 results')===chapters[0].children[0],'resume finds nested matching heading');
  ok(!match([...chapters,{title:'Results'}],'Results')&&!match(chapters,'Future work'),'ambiguous or unwritten headings never jump');
  for(const fence of ['~~~js','$$']){
    const unfinished='# A\n'+fence+'\nabc';
    ok(change(unfinished,PR.parseWritingOutline(unfinished),null,'新任务')===null,'unfinished block is protected '+fence);
  }
}
ok(typeof PR.mount === 'function', 'PR.mount() exposed for standalone bootstrap');
ok(typeof PR.RootApp === 'function', 'PR.RootApp exposed');

ok(typeof PR.t('landing.title') === 'string' && PR.t('landing.title').length > 0, 'PR.t resolves base dictionary');
ok(PR.dict.zh['app.panelLabel'] === '论文阅读', 'zh dictionary merged');
ok(PR.dict.zh['fx.loading'] !== undefined, 'feature dictionary (05-i18n-features.js) merged into PR.dict');

/* ------------------------------------------------------------- recursive render */

const CORE_COMPONENTS = new Set([
  'RootApp',
  'LayoutApp',
  'Landing',
  'Toolbar',
  'ErrorBanner',
  'Toc',
  'TocRow',
  'DocView',
  'BlockShell',
  'SectionView',
  'ErrorBoundary',
]);

function propsWithChildren(props, children) {
  const result = Object.assign({}, props || {});
  if (children.length === 1) result.children = children[0];
  else if (children.length > 1) result.children = children;
  return result;
}

function renderNode(node, chain, depth) {
  if (node === null || node === undefined || node === true || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    return node.map((child, index) => renderNode(child, chain + '[' + index + ']', depth)).join('');
  }
  if (!node || !node.__el) return '';
  if (depth > 240) return '';
  const type = node.type;
  const children = node.children || [];
  if (type === React.Fragment) return renderNode(children, chain + '>F', depth + 1);
  if (typeof type === 'function') {
    const name = type.name || 'anonymous';
    try {
      let output;
      const isClass =
        type.prototype && (type.prototype instanceof React.Component || type.prototype.render || type.prototype.isReactComponent);
      if (isClass) {
        const instance = new type(propsWithChildren(node.props, children));
        if (typeof instance.componentWillMount === 'function') instance.componentWillMount();
        output = instance.render();
      } else {
        output = type(propsWithChildren(node.props, children));
      }
      return renderNode(output, chain + '>' + name, depth + 1);
    } catch (error) {
      renderErrors.push({ component: name, chain, message: String((error && error.message) || error) });
      if (CORE_COMPONENTS.has(name)) throw error;
      return '';
    }
  }
  /* host element */
  const props = node.props || {};
  const attrs = [];
  Object.keys(props).forEach((key) => {
    if (key === 'className' && props[key]) attrs.push('class="' + props[key] + '"');
    else if (key === 'id' && props[key]) attrs.push('id="' + props[key] + '"');
    else if (key === 'href' && props[key]) attrs.push('href="' + props[key] + '"');
    else if (key === 'rel' && props[key]) attrs.push('rel="' + props[key] + '"');
    else if (key.indexOf('data-') === 0 && props[key] !== undefined) attrs.push(key + '="' + props[key] + '"');
    else if (key === 'title' && props[key]) attrs.push('title="' + String(props[key]) + '"');
    else if (key === 'style' && props[key] && typeof props[key] === 'object') {
      const css = Object.keys(props[key])
        .map((prop) => {
          const value = props[key][prop];
          if (value === undefined || value === null) return '';
          const name = prop.indexOf('--') === 0 ? prop : prop.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
          return name + ':' + String(value);
        })
        .filter(Boolean)
        .join(';');
      if (css) attrs.push('style="' + css + '"');
    }
  });
  let inner = renderNode(children, chain + '>' + type, depth + 1);
  if (props.dangerouslySetInnerHTML && typeof props.dangerouslySetInnerHTML.__html === 'string') {
    inner += props.dangerouslySetInnerHTML.__html;
  }
  return '<' + type + (attrs.length ? ' ' + attrs.join(' ') : '') + '>' + inner + '</' + type + '>';
}

function renderApp(label) {
  const Root = PR.RootApp || PR.LayoutApp;
  if (!Root) throw new Error('PR.RootApp missing');
  try {
    const html = renderNode(React.createElement(Root), 'App', 0);
    return html;
  } catch (error) {
    console.error(`FAIL render threw (${label}):`, error && error.stack ? error.stack : error);
    failures += 1;
    return '';
  }
}

/* --------------------------------------------------------------- mock ctx/apply */

section('apply() registration');
const registrations = [];
const listenCalls = [];
const ctx = {
  slots: {
    inject(key, callback) {
      listenCalls.push(key);
      const dispose = callback();
      return () => {
        if (typeof dispose === 'function') dispose();
      };
    },
    register(options, component) {
      registrations.push({ options, component });
      return () => {};
    },
  },
  locale: {
    register(namespace, dicts) {
      listenCalls.push('locale.register:' + namespace);
      if (!dicts || !dicts.zh || !dicts.en) throw new Error('broken dict registration');
      return () => {};
    },
    getLocale() {
      return { active: 'zh', locales: [{ id: 'zh' }, { id: 'en' }], revision: 1 };
    },
    getSnapshot() {
      return { active: 'zh', locales: [], revision: 1 };
    },
    subscribe() {
      return () => {};
    },
    bind() {
      return (key, params) => PR.t(key, params);
    },
  },
  reflect: {
    get(name) {
      if (name === 'uiWorkspace') {
        return { pickDirectory: () => Promise.resolve(null) };
      }
      return null;
    },
  },
  on() {},
  effect(fn) {
    const dispose = fn();
    return () => {
      if (typeof dispose === 'function') dispose();
    };
  },
};

let disposal = null;
try {
  disposal = PR.mount(null, null);
  ok(true, 'PR.mount() returned without throwing');
} catch (error) {
  ok(false, 'PR.mount() returned without throwing — ' + (error && error.message));
  console.error(error && error.stack ? error.stack : error);
}

ok(typeof PR.theme === 'object' && typeof PR.theme.toggle === 'function', 'standalone theme manager initialized');
ok(fetchCalls.some((call) => call.method === 'clientReport' && call.params && call.params.kind === 'mounted'), 'mounted clientReport sent');
ok(PR.getStore().getSnapshot().project === null, 'initial store has no project');
ok(typeof disposal === 'function', 'mount() returns an unmount disposer');

/* ------------------------------------------------------------------ onboarding */

section('render: onboarding page');
let html = renderApp('onboarding');
ok(html.indexOf('PaperThink') >= 0, 'landing renders app name');
ok(html.indexOf('pr-landing') >= 0, 'landing root class rendered');
ok(html.indexOf('katex.min.css') >= 0, 'KaTeX stylesheet link rendered');
ok(html.includes('PaperRead') && html.includes('pr-landing-library'), 'landing library entry rendered');
ok(html.includes('PaperWrite') && html.includes('pr-landing-pick'), 'landing project entry rendered');

/* ----------------------------------------------------- placeholder-shaped doc */

section('render: placeholder parser shape (rootBlocks only, no meta)');
PR.getStore().setState({
  project: {
    root: 'F:\\papers\\demo',
    mainRelPath: 'main.tex',
    mainAbsPath: 'F:\\papers\\demo\\main.tex',
    texFiles: [{ rel: 'main.tex', abs: 'F:\\papers\\demo\\main.tex', size: 10, mtime: 0 }],
    git: { isRepo: true, root: 'F:\\papers\\demo', branch: 'main', dirty: false },
    warnings: [],
  },
  doc: {
    v: 1,
    projectRoot: 'F:\\papers\\demo',
    relPath: 'main.tex',
    absPath: 'F:\\papers\\demo\\main.tex',
    hash: 'abc',
    class: 'unknown',
    usesChapter: false,
    meta: { title: [], author: [], date: [], maketitle: false, abstract: null, keywords: null },
    rootBlocks: [
      {
        t: 'p',
        id: 'p1',
        sectionId: 'root',
        file: 'main.tex',
        line: 1,
        runs: [{ k: 'text', v: 'Placeholder paragraph body.' }],
        sentences: [{ i: 0, text: 'Placeholder paragraph body.', r0: 0, r1: 0 }],
      },
    ],
    sections: [],
    labels: {},
    bib: null,
    stats: { blocks: 1, sentences: 1, equations: 0, sections: 0 },
    warnings: ['LaTeX 解析器尚未安装（占位实现）'],
  },
});
html = renderApp('placeholder');
ok(html.indexOf('class="pr-toolbar"') >= 0, 'toolbar renders');
ok(html.indexOf('class="pr-toc"') >= 0, 'TOC column renders');
ok(html.indexOf('Placeholder paragraph body.') >= 0, 'root block text rendered');
ok(html.indexOf('data-sid="p1:0"') >= 0, 'sentence span carries data-sid');
ok(html.indexOf('class="pr-doc-warnings"') >= 0, 'doc warnings footer rendered');

/* ---------------------------------------------------------- full synthetic doc */

function inlineMath(index) {
  return { k: 'math', html: '<span class="katex">x' + index + '</span>', tex: 'x', display: false };
}

const sentenceRuns = [
  { k: 'text', v: 'We study ' },
  inlineMath('0'),
  { k: 'text', v: ' control.' },
  { k: 'text', v: 'The system is stable.' },
];

function paragraphBlock(id, sentences) {
  return {
    t: 'p',
    id,
    sectionId: 's1',
    file: 'main.tex',
    line: 10,
    runs: sentenceRuns,
    sentences,
  };
}

const fullDoc = {
  v: 1,
  projectRoot: 'F:\\papers\\demo',
  relPath: 'main.tex',
  absPath: 'F:\\papers\\demo\\main.tex',
  hash: 'fullhash',
  class: 'article',
  usesChapter: false,
  meta: {
    title: [{ k: 'text', v: 'A Control Theory Test Paper' }],
    author: [{ k: 'text', v: 'Alice' }],
    date: [{ k: 'text', v: '2026' }],
    maketitle: true,
    abstract: {
      titleRuns: [{ k: 'text', v: 'Abstract' }],
      blocks: [
        {
          t: 'p',
          id: 'abs1',
          sectionId: '__root',
          file: 'main.tex',
          line: 3,
          runs: [{ k: 'text', v: 'This paper studies stability.' }],
          sentences: [{ i: 0, text: 'This paper studies stability.', r0: 0, r1: 0 }],
        },
      ],
    },
    keywords: [{ k: 'text', v: 'control' }],
    affiliations: ['Department of Automation, Tsinghua University'],
    journal: [{ k: 'text', v: 'Automatica' }],
  },
  rootBlocks: [
    {
      t: 'p',
      id: 'intro0',
      sectionId: 'root',
      file: 'main.tex',
      line: 6,
      runs: [{ k: 'text', v: 'Front matter paragraph.' }],
      sentences: [{ i: 0, text: 'Front matter paragraph.', r0: 0, r1: 0 }],
    },
  ],
  sections: [
    {
      id: 's1',
      level: 1,
      number: '1',
      title: 'Introduction',
      titleRuns: [{ k: 'text', v: 'Introduction' }],
      file: 'main.tex',
      line: 8,
      blocks: [
        paragraphBlock('p1', [
          { i: 0, text: 'We study ⟦M0⟧ control.', r0: 0, r1: 2 },
          { i: 1, text: 'The system is stable.', r0: 3, r1: 3 },
        ]),
        {
          t: 'eq',
          id: 'eq1',
          sectionId: 's1',
          file: 'main.tex',
          line: 12,
          env: 'equation',
          single: true,
          items: [{ html: '<span class="katex">y=1</span>', tex: 'y=1', number: 1, numberText: '1', label: 'eq:y' }],
        },
        {
          t: 'figure',
          id: 'fig1',
          sectionId: 's1',
          file: 'main.tex',
          line: 16,
          number: 1,
          numberText: '1',
          label: 'fig:a',
          images: [{ src: '/paperread/assets/project?root=x&path=fig.png', alt: 'block diagram' }],
          captionRuns: [{ k: 'text', v: 'A block diagram ' }, inlineMath('1')],
          captionSentences: [{ i: 0, text: 'A block diagram ⟦M0⟧', r0: 0, r1: 1 }],
        },
        {
          t: 'table',
          id: 'tab1',
          sectionId: 's1',
          file: 'main.tex',
          line: 20,
          number: 1,
          numberText: '1',
          label: 'tab:a',
          captionRuns: [{ k: 'text', v: 'Parameters.' }],
          captionSentences: [],
          head: [[{ k: 'text', v: 'Symbol' }]],
          body: [[[{ k: 'text', v: 'a' }]]],
          align: ['l'],
          hasRules: true,
        },
        {
          t: 'theorem',
          id: 'thm1',
          sectionId: 's1',
          file: 'main.tex',
          line: 24,
          env: 'theorem',
          number: '1',
          numberText: '1',
          title: 'Stability',
          blocks: [
            {
              t: 'p',
              id: 'thm1.p1',
              sectionId: 's1',
              file: 'main.tex',
              line: 25,
              runs: [{ k: 'text', v: 'The closed loop is stable.' }],
              sentences: [{ i: 0, text: 'The closed loop is stable.', r0: 0, r1: 0 }],
            },
          ],
          qed: true,
        },
        {
          t: 'list',
          id: 'lst1',
          sectionId: 's1',
          file: 'main.tex',
          line: 30,
          ordered: true,
          items: [
            {
              runs: [{ k: 'text', v: 'First item ' }, inlineMath('2')],
              sentences: [{ i: 0, text: 'First item ⟦M0⟧', r0: 0, r1: 1 }],
            },
          ],
        },
        {
          t: 'code',
          id: 'code1',
          sectionId: 's1',
          file: 'main.tex',
          line: 34,
          lang: 'python',
          text: 'x = 1',
        },
        {
          t: 'bibliography',
          id: 'bib1',
          sectionId: 's1',
          file: 'main.tex',
          line: 38,
          items: [{ key: 'ref1', number: 1, runs: [{ k: 'cite', text: '[1]', keys: ['ref1'] }] }],
        },
        {
          t: 'raw',
          id: 'raw1',
          sectionId: 's1',
          file: 'main.tex',
          line: 40,
          env: 'minted',
          text: '\\begin{minted}{python}',
        },
        {
          t: 'algorithm',
          id: 'alg1',
          sectionId: 's1',
          file: 'main.tex',
          line: 44,
          env: 'algorithm',
          numberText: '1',
          label: 'alg:main',
          captionRuns: [{ k: 'text', v: 'Directional excitation ' }, inlineMath('3')],
          captionSentences: [{ i: 0, text: 'Directional excitation ⟦M0⟧', r0: 0, r1: 1 }],
          steps: [
            { indent: 0, keyword: 'Input', runs: [{ k: 'text', v: 'system state ' }, inlineMath('4')] },
            { indent: 0, keyword: 'For', runs: [{ k: 'text', v: 'each step k' }] },
            {
              indent: 1,
              keyword: null,
              runs: [{ k: 'text', v: 'compute ' }, { k: 'math', html: '<span class="katex">u_k</span>', tex: 'u_k', display: false }],
            },
            { indent: 0, keyword: 'Output', runs: [{ k: 'text', v: 'trajectory' }] },
          ],
        },
        {
          t: 'theorem',
          id: 'thm2',
          sectionId: 's1',
          file: 'main.tex',
          line: 48,
          env: 'lemma',
          number: '1',
          numberText: '1',
          title: 'Lemma',
          blocks: [
            {
              t: 'p',
              id: 'thm2.p1',
              sectionId: 's1',
              file: 'main.tex',
              line: 49,
              runs: [{ k: 'text', v: 'Auxiliary claim.' }],
              sentences: [{ i: 0, text: 'Auxiliary claim.', r0: 0, r1: 0 }],
            },
          ],
          qed: false,
        },
        {
          t: 'figure',
          id: 'fig2',
          sectionId: 's1',
          file: 'main.tex',
          line: 52,
          number: 2,
          numberText: '2',
          label: 'fig:pdf',
          images: [
            {
              src: '/paperread/assets/project?root=x&path=arch.pdf',
              pdfRel: 'figures/arch.pdf',
              pdfHref: '/paperread/assets/project?root=x&path=figures%2Farch.pdf',
              converted: false,
              alt: 'architecture',
            },
          ],
          captionRuns: [{ k: 'text', v: 'System architecture.' }],
          captionSentences: [{ i: 0, text: 'System architecture.', r0: 0, r1: 0 }],
        },
      ],
      children: [
        {
          id: 's1.1',
          level: 2,
          number: '1.1',
          title: 'Method',
          titleRuns: [{ k: 'text', v: 'Method' }],
          file: 'main.tex',
          line: 50,
          blocks: [],
          children: [],
        },
      ],
    },
  ],
  labels: {},
  bib: null,
  stats: { blocks: 12, sentences: 6, equations: 1, sections: 2 },
  warnings: [],
};

PR.getStore().setState({
  project: PR.getStore().getSnapshot().project,
  doc: fullDoc,
  annotations: [],
  translation: null,
  diff: null,
  mode: 'read',
  error: null,
});
html = renderApp('full-read');

section('render: document content');
ok(html.indexOf('A Control Theory Test Paper') >= 0, 'meta title rendered');
ok(html.indexOf('Alice') >= 0, 'meta author rendered');
ok(html.indexOf('This paper studies stability.') >= 0, 'abstract block rendered');
ok(html.indexOf('Front matter paragraph.') >= 0, 'root blocks rendered');
ok(html.indexOf('pr-section-l1') >= 0, 'section rendered');
ok(html.indexOf('Introduction') >= 0, 'section title rendered');
ok(html.indexOf('1.1') >= 0, 'subsection number rendered');
ok(html.indexOf('katex') >= 0, 'host math HTML injected via dangerouslySetInnerHTML');
ok(html.indexOf('(1)') >= 0, 'equation number rendered right-aligned');
ok(html.indexOf('图 1：') >= 0, 'figure caption labelled 图 1：');
ok(html.indexOf('表 1：') >= 0, 'table caption labelled 表 1：');
ok(html.indexOf('定理 1') >= 0, 'theorem heading rendered');
ok(html.indexOf('∎') >= 0, 'QED marker rendered');
ok(html.indexOf('First item ') >= 0, 'list item rendered');
ok(html.indexOf('x = 1') >= 0, 'code block rendered');
ok(html.indexOf('参考文献') >= 0, 'bibliography heading rendered');
ok(html.indexOf('未支持的环境') >= 0, 'raw environment fallback rendered');
ok(html.indexOf('data-sid="p1:0"') >= 0 && html.indexOf('data-sid="p1:1"') >= 0, 'both sentence spans carry data-sid');
ok(html.indexOf('data-block-id="p1"') >= 0, 'annotation gutter data-block-id rendered');

/* round 2: D1 equations, D2/D3 meta+theorem, D8 algorithm, D9 pdf card */
ok(html.indexOf('data-pr-doc-title') >= 0, 'document title element is marked for tests');
ok(html.indexOf('Department of Automation, Tsinghua University') >= 0, 'meta affiliations rendered');
ok(html.indexOf('Automatica') >= 0 && html.indexOf('期刊：') >= 0, 'meta journal rendered');
ok(html.indexOf('（Stability）') >= 0, 'custom theorem title rendered');
ok(html.indexOf('（Lemma）') < 0, 'default English env title is suppressed');
ok(html.indexOf('引理 1') >= 0, 'lemma label localized');
ok(html.indexOf('class="pr-eq-row pr-eq-single"') >= 0, 'single equation uses the row structure');
ok(
  html.indexOf('class="pr-eq-body"') >= 0 &&
    html.indexOf('class="pr-eq-body"') < html.indexOf('class="pr-eq-num"'),
  'equation number cell follows the centered formula body',
);
const cssCompact = bundleSource.replace(/\s+/g, ' ');
ok(/\.pr-eq-num\{ ?position:absolute;/.test(cssCompact), 'CSS positions equation numbers absolutely');
ok(
  cssCompact.indexOf('.pr-eq{') >= 0 && /\.pr-eq-row\{ ?position:relative;display:block/.test(cssCompact),
  'CSS gives equation rows a relative block layout',
);
ok(html.indexOf('class="pr-algorithm"') >= 0, 'algorithm block rendered');
ok(html.indexOf('算法 1：') >= 0, 'algorithm caption labelled 算法 1：');
ok(html.indexOf('输入') >= 0 && html.indexOf('对于') >= 0, 'algorithm keywords localized (Input/For)');
ok(html.indexOf('class="pr-alg-keyword"') >= 0, 'algorithm keyword styling hook rendered');
ok(/pr-alg-step[^>]*style="padding-left:2\.15em"/.test(html), 'algorithm step indent rendered from step.indent');
ok(html.indexOf('katex">u_k') >= 0, 'inline math inside algorithm steps rendered from host HTML');
ok(html.indexOf('class="pr-pdfcard"') >= 0, 'un-materialized PDF figure renders a placeholder card');
ok(
  html.indexOf('href="/paperread/assets/project?root=x&path=figures%2Farch.pdf"') >= 0,
  'PDF placeholder card links to the original PDF',
);
ok(html.indexOf('arch.pdf') >= 0 && html.indexOf('打开 PDF') >= 0, 'PDF card shows file name and open label');

ok(renderErrors.filter((error) => CORE_COMPONENTS.has(error.component)).length === 0, 'no core component render errors');

/* ------------------------------------------------------- translation rendering */

section('render: bilingual translation');
PR.getStore().setState({
  translation: {
    jobId: 'job1',
    state: 'done',
    done: 2,
    total: 2,
    units: {
      'p1:0': { zh: '我们研究 ⟦M0⟧ 控制。' },
      'p1:1': { zh: '系统是稳定的。' },
    },
    errors: [],
  },
});
html = renderApp('translation');
ok(html.indexOf('pr-zh') >= 0, 'ZH paragraph rendered');
ok(html.indexOf('我们研究') >= 0, 'ZH text rendered');
ok(html.indexOf('系统是稳定的') >= 0, 'second ZH sentence rendered');
ok((html.match(/data-sid="p1:0"/g) || []).length >= 2, 'EN and ZH share the same data-sid');

/* --------------------------------------------------------- annotations marker */

section('render: annotations');
PR.getStore().setState({
  annotations: [
    {
      id: 'a1',
      blockId: 'p1',
      sectionPath: ['Introduction'],
      line: 10,
      quote: 'We study',
      note: 'check notation',
      suggestion: 'rename',
      createdAt: '',
      updatedAt: '',
    },
  ],
});
html = renderApp('annotations');
ok(html.indexOf('pr-annotated"') >= 0, 'annotated paragraph marker rendered');
ok(html.indexOf('pr-gutter-has"') >= 0, 'gutter shows annotation count state');

/* -------------------------------------- round 2: ZH placeholder reconstruction */

section('render: ZH placeholders rebuilt with the correct container runs');
PR.getStore().setState({
  translation: {
    jobId: 'job2',
    state: 'done',
    done: 5,
    total: 5,
    units: {
      'p1:0': { zh: '我们研究 ⟦M0⟧ 控制。' },
      'p1:1': { zh: '系统是稳定的。' },
      'fig1:cap:0': { zh: '框图⟦M0⟧。', zhRuns: [{ k: 'text', v: 'BAD ⟦M0⟧ LEAK' }] },
      'lst1:0:0': { zh: '第一项⟦M0⟧', zhRuns: [{ k: 'text', v: 'BAD ⟦M0⟧ LEAK' }] },
      'alg1:cap:0': { zh: '方向激励⟦M0⟧', zhRuns: [{ k: 'text', v: 'BAD ⟦M0⟧ LEAK' }] },
    },
    errors: [],
  },
});
html = renderApp('zh-placeholders');
ok(html.indexOf('⟦M0⟧') < 0, 'no literal placeholder markers leak into rendered ZH');
ok(html.indexOf('BAD ') < 0, 'prebuilt unit.zhRuns (from the wrong runs) are ignored');
ok(html.indexOf('框图') >= 0, 'figure caption ZH rendered');
ok(html.indexOf('第一项') >= 0, 'list item ZH rendered');
ok(html.indexOf('方向激励') >= 0, 'algorithm caption ZH rendered');
ok((html.match(/data-sid="fig1:cap:0"/g) || []).length >= 2, 'figure caption EN/ZH share data-sid');
ok((html.match(/data-sid="lst1:0:0"/g) || []).length >= 2, 'list item EN/ZH share data-sid');

/* ----------------------------------------------------------- only changes view */

section('render: diff mode + only changes');
const changedSentence = Object.assign({}, fullDoc.sections[0].blocks[0].sentences[0], {
  diff: { status: 'mod', oldText: 'We examined control.', words: [{ op: 'eq', text: 'We ' }, { op: 'del', text: 'examined' }, { op: 'ins', text: 'study' }, { op: 'eq', text: ' control.' }] },
});
const changedBlock = Object.assign({}, fullDoc.sections[0].blocks[0], {
  sentences: [changedSentence, fullDoc.sections[0].blocks[0].sentences[1]],
  diffStatus: 'changed',
});
const unchangedBlock = {
  t: 'p',
  id: 'unchanged1',
  sectionId: 's1',
  file: 'main.tex',
  line: 14,
  runs: [{ k: 'text', v: 'Unchanged paragraph.' }],
  sentences: [{ i: 0, text: 'Unchanged paragraph.', r0: 0, r1: 0 }],
  diffStatus: 'unchanged',
};
const diffDoc = Object.assign({}, fullDoc, {
  sections: [
    Object.assign({}, fullDoc.sections[0], {
      blocks: [changedBlock, unchangedBlock],
      diff: { mod: 1, add: 0, del: 0, delSentences: [{ text: 'A removed sentence.', file: 'main.tex', line: 9 }] },
    }),
  ],
  diffSummary: { mod: 1, add: 0, del: 1, sections: { s1: { mod: 1, add: 0, del: 1 } } },
});
PR.getStore().setState({
  doc: diffDoc,
  mode: 'diff',
  prefs: Object.assign({}, PR.getStore().getSnapshot().prefs, { onlyChanges: true }),
});
html = renderApp('diff');
ok(html.indexOf('pr-sent-mod"') >= 0, 'modified sentence gets diff class');
ok(html.indexOf('<ins class="pr-ins"') >= 0 && html.indexOf('<del class="pr-del"') >= 0, 'word-level ins/del spans rendered');
ok(html.indexOf('未改动 1 段') >= 0, 'unchanged-run collapse row rendered');
ok(html.indexOf('Unchanged paragraph.') < 0, 'unchanged block body is collapsed');
ok(
  html.indexOf('class="pr-deleted"') >= 0 || html.indexOf('prfx-diffbox') >= 0,
  'deleted-sentences panel rendered (built-in or feature hook)',
);
ok(PR.getStore().getSnapshot().mode === 'diff', 'store mode is diff');

/* ------------------------------------------------ round 2: hideDeleted mode */

section('render: diff hideDeleted (accepted view)');
PR.getStore().setState({
  doc: diffDoc,
  mode: 'diff',
  prefs: Object.assign({}, PR.getStore().getSnapshot().prefs, { onlyChanges: false, hideDeleted: true }),
});
html = renderApp('hide-deleted');
ok(html.indexOf('pr-hide-deleted"') >= 0, 'accepted-view class applied to the document root');
ok(html.indexOf('<del class="pr-del"') < 0, 'deleted words are not rendered in accepted view');
ok(html.indexOf('examined') < 0, 'old deleted text is hidden');
ok(html.indexOf('study') >= 0, 'accepted (new) wording is rendered');
ok(html.indexOf('<ins class="pr-ins"') >= 0, 'inserted words keep green highlighting');
ok(html.indexOf('class="pr-deleted"') < 0, 'deleted-sentence panel hidden in accepted view');
ok(html.indexOf('data-diff="mod"') >= 0, 'modified sentence still marked via data attribute');
const diffCss = bundleSource.replace(/\s+/g, ' ');
ok(/--pr-diff-ins-bg: ?rgba\(46, ?160, ?67, ?\.12\)/.test(diffCss), 'insertion background is a very light green');
ok(/--pr-diff-del-bg: ?rgba\(220, ?53, ?69, ?\.09\)/.test(diffCss), 'deletion background is a very light red');
ok(/--pr-diff-del-color:#b42318/.test(diffCss), 'deletion text stays red (strike-through)');
ok(diffCss.indexOf('--pr-diff-mod-bg') < 0 && diffCss.indexOf('--pr-diff-bg') < 0, 'round-3: no amber/yellow diff variables remain');
ok(diffCss.indexOf('rgba(210,170,40') < 0 && diffCss.indexOf('#fff4d1') < 0, 'no amber color survives anywhere in the stylesheet');
ok(/\.pr-sent-mod\{ ?background:transparent\}/.test(diffCss), 'modified sentences render with no background');
ok(/\.pr-ins\{ ?background:var\(--pr-diff-ins-bg\);color:inherit/.test(diffCss), 'inserted words: light green background, normal text color');
ok(/\.pr-del\{ color:var\(--pr-diff-del-color\);background:var\(--pr-diff-del-bg\)/.test(diffCss), 'deleted words: red text on light red background');
ok(/\.pr-sent\.pr-selected\{\s*text-decoration:underline/.test(diffCss) && !diffCss.includes('.pr-selected-block'),
  'persistent selection uses a sentence underline without a block highlight');
ok(/--pr-sel-line: ?rgba\(37, ?99, ?235, ?\.75\)/.test(diffCss), 'selection underline uses the blue accent');
PR.getStore().setState({
  prefs: Object.assign({}, PR.getStore().getSnapshot().prefs, { hideDeleted: false }),
});

/* --------------------------------------------------------------- toc helpers */

section('helpers: TOC badges');
const badges = PR.buildTocBadges(diffDoc, {
  annotations: [{ blockId: 'p1' }, { blockId: 'p1' }, { blockId: 'unknown' }],
  translation: { units: { 'p1:0': { zh: 'a' }, 'p1:1': { zh: 'b' } } },
  diff: null,
  mode: 'read',
});
ok(badges.bySection.s1 && badges.bySection.s1.ann === 2, 'annotation count per section');
ok(badges.bySection.s1 && badges.bySection.s1.zh === 2, 'translation presence per section');
ok(badges.bySection.s1 && badges.bySection.s1.diff && badges.bySection.s1.diff.mod === 1, 'diff counts per section');
ok(badges.totals.diff.del === 1, 'diff totals propagated');

section('helpers: buildZhRuns placeholder mapping');
const zhRuns = PR.buildZhRuns(
  {
    t: 'p',
    id: 'p1',
    runs: sentenceRuns,
  },
  { i: 0, text: 'We study ⟦M0⟧ control.', r0: 0, r1: 2 },
  '我们研究 ⟦M0⟧ 控制。',
);
ok(Array.isArray(zhRuns) && zhRuns.length === 3, 'zh runs split into text/math/text');
ok(zhRuns && zhRuns[0].k === 'text' && zhRuns[0].v.indexOf('我们研究') === 0, 'leading ZH text kept');
ok(zhRuns && zhRuns[1].k === 'math' && zhRuns[1].html.indexOf('katex') >= 0, 'placeholder mapped to the math node');
ok(zhRuns && zhRuns[2].k === 'text' && zhRuns[2].v.indexOf('控制') >= 0, 'trailing ZH text kept');

section('helpers: unit id resolution');
ok(PR.resolveUnitBlockId('p1:3', { p1: 's1' }) === 'p1', 'paragraph unit id resolves');
ok(PR.resolveUnitBlockId('lst1:2:0', { lst1: 's1' }) === 'lst1', 'list-item unit id resolves');
ok(PR.resolveUnitBlockId('fig1:cap:0', { fig1: 's1' }) === 'fig1', 'caption unit id resolves');
ok(PR.resolveUnitBlockId('nope:1', { p1: 's1' }) === null, 'unknown unit id returns null');

section('helpers: prefs persistence + api errors');
const actions = PR.getActions();
actions.setPref('onlyChanges', true);
actions.setPref('customFeaturePref', 'x');
let storedPrefs = {};
try {
  storedPrefs = JSON.parse(storage.getItem('paperread.prefs') || '{}');
} catch (error) {
  storedPrefs = {};
}
ok(storedPrefs.onlyChanges === true, 'pref persisted to localStorage');
ok(storedPrefs.customFeaturePref === 'x', 'unknown (feature-owned) pref key persisted');
const reloaded = PR.loadPrefs();
ok(reloaded.onlyChanges === true, 'loadPrefs restores reader pref');
ok(reloaded.customFeaturePref === 'x', 'loadPrefs keeps feature-owned pref');
ok(PR.api.errText({ code: 'FORBIDDEN_ORIGIN', message: 'x' }) === PR.t('error.token'), 'FORBIDDEN_ORIGIN mapped to token message');
ok(PR.api.errText({ code: 'TIMEOUT', message: 'x' }) === PR.t('error.timeout'), 'TIMEOUT mapped to timeout message');

section('helpers: mode switch dispatches onModeChange');
let modeHookFired = false;
const previousHook = PR.hooks.onModeChange;
PR.hooks.onModeChange = () => {
  modeHookFired = true;
};
actions.setMode('read');
PR.hooks.onModeChange = previousHook;
ok(modeHookFired, 'setMode fires the onModeChange hook');
ok(PR.getStore().getSnapshot().mode === 'read', 'mode switched back to read');

/* ------------------------------------------ round 3: TOC per-section counts */

section('render: TOC per-section diff counts replace the top strip');
const r3s1 = Object.assign({}, fullDoc.sections[0], {
  diff: { mod: 2, add: 4, del: 1, delSentences: [{ text: 'Gone sentence.', file: 'main.tex', line: 9 }] },
  blocks: [fullDoc.sections[0].blocks[0]],
});
const r3s11 = Object.assign({}, fullDoc.sections[0].children[0], {
  id: 's1.1',
  level: 2,
  number: '1.1',
  title: 'Method',
  titleRuns: [{ k: 'text', v: 'Method' }],
  blocks: [],
  children: [],
});
const diffDocR3 = Object.assign({}, diffDoc, {
  sections: [Object.assign({}, r3s1, { children: [r3s11] })],
  diffSummary: { mod: 2, add: 4, del: 1, sections: { s1: { mod: 2, add: 4, del: 1 } } },
});
PR.getStore().setState({
  doc: diffDocR3,
  mode: 'diff',
  selection: null,
  prefs: Object.assign({}, PR.getStore().getSnapshot().prefs, { onlyChanges: false, hideDeleted: false }),
});
html = renderApp('toc-diff-counts');
ok(html.indexOf('pr-toc-badge-add') >= 0, 'TOC renders a green added-count badge');
ok(html.indexOf('pr-toc-badge-del') >= 0, 'TOC renders a red deleted-count badge');
ok(html.indexOf('>+4<') >= 0, 'per-section added sentence count +4 shown in the outline');
ok(html.indexOf('>-1<') >= 0, 'per-section deleted sentence count -1 shown in the outline');
ok(html.indexOf('pr-toc-badge-diff') < 0 && html.indexOf('±') < 0, 'old amber mixed diff badge is gone');
ok(html.indexOf('pr-toc-diffsum') >= 0, 'compact diff total line rendered in the TOC header');
ok(
  html.indexOf('修改 2') >= 0 && html.indexOf('新增 4') >= 0 && html.indexOf('删除 1') >= 0,
  'TOC total line shows 修改/新增/删除 counts',
);
ok(html.indexOf('prfx-diff-chip') < 0 || html.indexOf('章节变更') < 0, 'no per-section chip strip in the page body');

/* ----------------------------------- round 3: two font tiers + navigation */

section('prefs/render: two font tiers + redesigned navigation');
ok(PR.getStore().getSnapshot().prefs.uiFontSize === 14, 'default UI font size is 14');
actions.setUiFontSize(16);
ok(PR.getStore().getSnapshot().prefs.uiFontSize === 16, 'setUiFontSize applies');
actions.setUiFontSize(99);
ok(PR.getStore().getSnapshot().prefs.uiFontSize === 18, 'uiFontSize clamps to 18');
actions.setUiFontSize(4);
ok(PR.getStore().getSnapshot().prefs.uiFontSize === 12, 'uiFontSize clamps to 12');
actions.setUiFontSize(15);
let storedUiPrefs = {};
try {
  storedUiPrefs = JSON.parse(storage.getItem('paperread.prefs') || '{}');
} catch (error) {
  storedUiPrefs = {};
}
ok(
  storedUiPrefs.uiFontSize === 15 && typeof storedUiPrefs.uiFontSize === 'number',
  'uiFontSize persists as a number',
);
ok(PR.loadPrefs().uiFontSize === 15, 'loadPrefs restores uiFontSize');
PR.getStore().setState({
  doc: fullDoc,
  mode: 'read',
  selection: null,
  translation: null,
  error: null,
  prefs: Object.assign({}, PR.getStore().getSnapshot().prefs, { focusMode: false, onlyChanges: false }),
});
html = renderApp('ui-font');
ok(html.indexOf('--pr-ui-font-size:15px') >= 0, 'root exposes --pr-ui-font-size');
ok(html.indexOf('--pr-font-size:16px') >= 0, 'root still exposes --pr-font-size (reader tier)');
ok(html.indexOf('pr-toolbar-group-project') >= 0, 'toolbar project/mode group rendered');
ok(html.indexOf('class="pr-toolbar-sep"') >= 0, 'toolbar group separators rendered');
ok(html.indexOf('pr-toolbar-appearance') >= 0, 'appearance group with body-size stepper rendered');
ok(html.indexOf('pr-toolbar-slot') >= 0, 'feature toolbar slots rendered inside grouped navigation');
const navCss = bundleSource.replace(/\s+/g, ' ');
ok(/\.pr-root\{[^}]*font-size:var\(--pr-ui-font-size/.test(navCss), 'UI chrome follows --pr-ui-font-size');
ok(/\.pr-toolbar\{[^}]*min-height:50px/.test(navCss), 'toolbar is ~50px tall');
ok(/\.pr-btn\{[^}]*min-height:30px/.test(navCss), 'buttons are at least 30px tall');
const labeledFontCtl = renderNode(
  React.createElement(PR.FontSizeControl, {
    label: '界面字号',
    value: 15,
    min: 12,
    max: 18,
    defaultValue: 14,
    onChange: () => {},
  }),
  'FontSizeControl',
  0,
);
ok(
  labeledFontCtl.indexOf('pr-fontctl-label') >= 0 && labeledFontCtl.indexOf('界面字号') >= 0,
  'FontSizeControl supports an inline label (used by 84-settings)',
);

/* --------------------------------------- round 3: persistent selection ---- */

section('render: persistent selection highlight (blue, shared with chat chip)');
PR.getStore().setState({
  doc: fullDoc,
  mode: 'read',
  selection: null,
  error: null,
  translation: {
    jobId: 'seljob',
    state: 'done',
    done: 1,
    total: 1,
    units: { 'p1:0': { zh: '我们研究 ⟦M0⟧ 控制。' } },
    errors: [],
  },
  prefs: Object.assign({}, PR.getStore().getSnapshot().prefs, { focusMode: false, hideDeleted: false }),
});
const normalizedSelection = actions.setSelection({
  sentenceKeys: ['p1:0'],
  text: 'We study x control.',
  quote: 'We study',
  sectionPath: ['Introduction'],
  line: 10,
});
ok(
  !!normalizedSelection && normalizedSelection.blockId === 'p1',
  'setSelection derives blockId from the first data-sid',
);
const storedSelection = PR.getStore().getSnapshot().selection;
ok(
  !!storedSelection && storedSelection.sentenceKeys[0] === 'p1:0' && storedSelection.quote === 'We study',
  'selection stored in the shared store',
);
html = renderApp('selection');
ok((html.match(/class="[^"]*pr-selected[^"]*"/g) || []).length >= 2, 'EN and ZH sentence spans get pr-selected');
ok(html.indexOf('data-selected="1"') >= 0, 'selected sentence spans carry data-selected');
ok(html.indexOf('data-pr-selection="1"') >= 0, 'document root exposes the current selection');
PR.getStore().setState({ toast: { id: 't1', message: 'unrelated update', type: 'info' } });
html = renderApp('selection-persists');
ok((html.match(/class="[^"]*pr-selected[^"]*"/g) || []).length >= 2, 'selection survives unrelated store updates');
actions.setSelection({ blockId: 'fig1', sentenceKeys: [] });
html = renderApp('selection-block');
ok(!/class="[^"]*\bpr-selected\b/.test(html), 'unmapped selection has no paragraph shading');
actions.setSelection({ blockId: 'p1', scope: 'annotation:1:original', sentenceKeys: ['p1:0'], text: 'We study' });
html = renderApp('selection-annotation-scope');
ok(html.indexOf('data-selected="1"') < 0, 'an annotation selection does not mark the underlying document');
PR.getStore().setState({
  translation: {
    jobId: 'seljob2',
    state: 'done',
    done: 2,
    total: 2,
    units: {
      'fig1:cap:0': { zh: '框图⟦M0⟧。' },
      'lst1:0:0': { zh: '第一项⟦M0⟧' },
    },
    errors: [],
  },
});
actions.setSelection({ sentenceKeys: ['fig1:cap:0', 'lst1:0:0'], text: 'caption and item' });
html = renderApp('selection-caption-list');
ok(
  (html.match(/class="[^"]*pr-selected[^"]*"/g) || []).length >= 4,
  'caption and list-item sentences highlight in EN and ZH',
);
ok(html.indexOf('data-sid="fig1:cap:0"') >= 0 && html.indexOf('data-sid="lst1:0:0"') >= 0, 'caption/list sentence ids unchanged');
actions.clearSelection();
ok(PR.getStore().getSnapshot().selection === null, 'clearSelection clears the store');
html = renderApp('selection-cleared');
ok(html.indexOf('data-selected="1"') < 0 && html.indexOf('pr-selected-block"') < 0, 'no highlight after clearSelection');
actions.setSelection({ sentenceKeys: ['p1:1'] });
ok(PR.getStore().getSnapshot().selection !== null, 'selection set for mode-switch check');
actions.setMode('diff');
ok(PR.getStore().getSnapshot().selection === null, 'switching read/diff mode clears the selection');
actions.setMode('read');

/* ------------------------------------------------------- round 2: font size */

section('prefs: reader font size (unified, clamped, persisted)');
ok(PR.getStore().getSnapshot().prefs.readerFontSize === 16, 'default reader font size is 16');
actions.setReaderFontSize(20);
ok(PR.getStore().getSnapshot().prefs.readerFontSize === 20, 'setReaderFontSize applies');
actions.setReaderFontSize(99);
ok(PR.getStore().getSnapshot().prefs.readerFontSize === 40, 'font size clamps to 40');
actions.setReaderFontSize(5);
ok(PR.getStore().getSnapshot().prefs.readerFontSize === 10, 'font size clamps to 10');
actions.setReaderFontSize(18);
let storedPrefsNumeric = {};
try {
  storedPrefsNumeric = JSON.parse(storage.getItem('paperread.prefs') || '{}');
} catch (error) {
  storedPrefsNumeric = {};
}
ok(
  storedPrefsNumeric.readerFontSize === 18 && typeof storedPrefsNumeric.readerFontSize === 'number',
  'numeric prefs persist as numbers (not booleans)',
);
ok(PR.loadPrefs().readerFontSize === 18, 'loadPrefs restores the numeric font size');
const fontCtl = renderNode(React.createElement(PR.FontSizeControl, { value: 18, onChange: () => {} }), 'FontSizeControl', 0);
ok(fontCtl.indexOf('A−') >= 0 && fontCtl.indexOf('A+') >= 0, 'font size control renders A−/A+');
ok(fontCtl.indexOf('18px') >= 0, 'font size control shows the current px value');
actions.setReaderFontSize(16);

/* -------------------------------------------------------- round 2: focus mode */

section('render: focus mode (outline click narrows the reader)');
PR.getStore().setState({
  doc: fullDoc,
  mode: 'read',
  prefs: Object.assign({}, PR.getStore().getSnapshot().prefs, { focusMode: true }),
  focusSectionId: 's1.1',
});
html = renderApp('focus-subsection');
ok(html.indexOf('class="pr-focusbar"') >= 0, 'focus banner rendered');
ok(html.indexOf('Method') >= 0, 'focused section title rendered');
ok(html.indexOf('data-pr-sec="s1"') < 0, 'parent section not rendered while focused');
ok(html.indexOf('data-pr-sec="s1.1"') >= 0, 'focused section anchor rendered');
ok(html.indexOf('We study') < 0, 'other section blocks hidden in focus mode');
ok(html.indexOf('data-pr-focus="s1.1"') >= 0, 'document root marks the focused section');
actions.setFocusSection('__root');
html = renderApp('focus-front');
ok(html.indexOf('This paper studies stability.') >= 0, 'front matter rendered when focusing __root');
ok(html.indexOf('data-pr-sec="s1"') < 0, 'sections hidden when focusing front matter');
actions.toggleFocusMode(false);
ok(PR.getStore().getSnapshot().prefs.focusMode === false, 'toggleFocusMode(false) exits focus mode');
ok(!PR.getStore().getSnapshot().focusSectionId, 'leaving focus mode clears the focused section');

/* --------------------------------- round 2: resizable layout + right panel */

section('layout: resizable columns + rightPanel extension');
ok(PR.clampPref('planWidth', 1600) === 1600 && PR.clampPref('tocWidth', 1600) === 520, 'writing plan can expand independently of the TOC');
actions.setPref({ focusMode: false, tocWidth: 320, rightWidth: 420, tocCollapsed: false });
html = renderApp('layout');
ok(html.indexOf('--pr-font-size:16px') >= 0, 'root exposes --pr-font-size');
ok(html.indexOf('--pr-toc-width:320px') >= 0, 'root exposes persisted --pr-toc-width');
ok(html.indexOf('--pr-right-width:420px') >= 0, 'root exposes persisted --pr-right-width');
ok((html.match(/class="pr-divider"/g) || []).length >= 1, 'TOC divider rendered');
ok(html.indexOf('class="pr-readerpane"') >= 0, 'reader pane rendered');
PR.features.__smokeRight = {
  id: '__smokeRight',
  order: 99,
  rightPanelWidth: 480,
  rightPanel: function () {
    return React.createElement('div', { className: 'pr-smoke-right', 'data-test': 'right' }, 'CHAT-PANEL');
  },
};
html = renderApp('right-panel');
ok(html.indexOf('<aside class="pr-rightpanel"') >= 0, 'right column rendered when a feature returns rightPanel');
ok(html.indexOf('CHAT-PANEL') >= 0, 'feature rightPanel content rendered');
ok((html.match(/class="pr-divider"/g) || []).length >= 2, 'reader/right-panel divider rendered');
ok(html.indexOf('class="pr-rightpanel-body"') >= 0, 'right panel body wrapper present');
delete PR.features.__smokeRight;
html = renderApp('right-panel-off');
ok(html.indexOf('<aside class="pr-rightpanel"') < 0 && html.indexOf('CHAT-PANEL') < 0, 'right column disappears when no feature returns rightPanel');

/* -------------------------------------- round 2: title fallback (no meta) */

section('render: title fallback uses the main tex filename');
PR.getStore().setState({
  project: PR.getStore().getSnapshot().project,
  doc: {
    v: 1,
    relPath: 'main.tex',
    hash: 'fallback',
    class: 'article',
    usesChapter: false,
    meta: { title: [], author: [], date: [], maketitle: false, abstract: null, keywords: null },
    rootBlocks: [],
    sections: [],
    labels: {},
    bib: null,
    stats: { blocks: 0, sentences: 0, equations: 0, sections: 0 },
    warnings: [],
  },
});
html = renderApp('title-fallback');
ok(html.indexOf('main.tex') >= 0, 'title falls back to the main.tex filename');
ok(html.indexOf('未命名文档') < 0, 'placeholder "未命名文档" title is gone');

/* ------------------------------------------------------------- feature wiring */

section('feature registry');
const featureIds = PR.featureList().map((feature) => feature.id);
ok(featureIds.indexOf('translation') >= 0, 'translation feature registered');
ok(featureIds.indexOf('annotations') >= 0, 'annotations feature registered');
ok(featureIds.indexOf('diff') >= 0, 'diff feature registered');
ok(featureIds.indexOf('settings') >= 0, 'settings feature registered');
ok(featureIds.indexOf('chat') >= 0, 'chat feature registered');
const chatFeature = PR.features.chat;
ok(!!chatFeature && typeof chatFeature.rightPanel === 'function', 'chat feature supplies rightPanel');
ok(!!chatFeature && typeof chatFeature.rightPanelWidth === 'number', 'chat feature suggests a rightPanelWidth');
const [tableIntro, chatTable, compactChatTable, codeBlock] = PR.chat.parseAnswerBlocks([
  'Compare these terms.',
  '| Term | Meaning |',
  '| :--- | ---: |',
  '| `choose | determine` | $\\|x\\|$ or a\\|b |',
  '',
  '| Term | Meaning | | --- | --- | | Screen | Filter candidates |',
  '',
  '```text',
  '| Term | Meaning |',
  '| --- | --- |',
  '```',
].join('\n'));
ok(tableIntro?.type === 'p' && chatTable?.type === 'table' && chatTable?.align.join() === 'left,right' &&
  chatTable.rows[0].join(';') === '`choose | determine`;$\\|x\\|$ or a|b', 'assistant tables preserve rows, alignment, math and literal pipes');
ok(compactChatTable?.type === 'table' && compactChatTable.rows[0].join() === 'Screen,Filter candidates' &&
  codeBlock?.type === 'pre', 'assistant restores flattened tables and preserves fenced examples');
ok(typeof PR.hooks.buildZhRuns === 'function', 'PR.hooks.buildZhRuns installed by feature module');
ok(typeof PR.hooks.openAnnotationEditor === 'function', 'PR.hooks.openAnnotationEditor installed');
ok(typeof PR.hooks.renderDeletedSentences === 'function', 'PR.hooks.renderDeletedSentences installed');
const orderedIds = ['selection', 'annotations', 'translation', 'diff', 'settings', 'chat'];
let lastOrder = -1;
let orderOk = true;
PR.featureList().forEach((feature) => {
  const index = orderedIds.indexOf(feature.id);
  if (index < 0) return;
  if (index < lastOrder) orderOk = false;
  lastOrder = index;
});
ok(orderOk, 'features render in the declared order');

/* ------------------------------------------- default project + doc reports */

section('bootstrap: host default project + doc-rendered report');
const projectInfo = {
  root: 'F:\\papers\\fixture',
  mainRelPath: 'main.tex',
  mainAbsPath: 'F:\\papers\\fixture\\main.tex',
  texFiles: [{ rel: 'main.tex', abs: 'F:\\papers\\fixture\\main.tex', size: 10, mtime: 0 }],
  git: { isRepo: false, root: null, branch: null, dirty: false },
  warnings: [],
};
PR.getStore().setState({
  project: null,
  doc: null,
  loading: null,
  error: null,
  lastProject: '',
  settings: null,
});
storage.removeItem('paperread.lastProject');
fetchHandlers.getSettings = { defaultProject: 'F:\\papers\\fixture' };
fetchHandlers.openProject = projectInfo;
fetchHandlers.loadDocument = { doc: fullDoc, annotations: [] };
const bootstrapStarted = await PR.bootstrapDefaultProject();
await new Promise((resolve) => setTimeout(resolve, 40));
ok(bootstrapStarted === true, 'bootstrapDefaultProject starts loading the configured default project');
ok(PR.getStore().getSnapshot().project && PR.getStore().getSnapshot().project.root === 'F:\\papers\\fixture', 'default project opened');
ok(PR.getStore().getSnapshot().doc && PR.getStore().getSnapshot().doc.hash === 'fullhash', 'default project document loaded');
ok(
  fetchCalls.some((call) => call.method === 'clientReport' && call.params && call.params.kind === 'doc-rendered'),
  'doc-rendered clientReport sent after load',
);
const docRendered = fetchCalls
  .filter((call) => call.method === 'clientReport' && call.params && call.params.kind === 'doc-rendered')
  .pop();
ok(
  !!docRendered && docRendered.params.detail && docRendered.params.detail.docHash === 'fullhash',
  'doc-rendered detail carries the document hash',
);

section('bootstrap: lastProject wins over defaultProject');
PR.getStore().setState({ project: null, doc: null, loading: null, lastProject: 'F:\\papers\\recent', settings: null });
const callsBefore = fetchCalls.length;
const skipped = await PR.bootstrapDefaultProject();
ok(skipped === false, 'bootstrap skipped when a lastProject exists');
ok(
  fetchCalls.slice(callsBefore).every((call) => call.method !== 'getSettings'),
  'no getSettings call when lastProject exists',
);
storage.removeItem('paperread.lastProject');

section('load failure: doc-render-error report');
PR.getStore().setState({ project: null, doc: null, loading: null, error: null, lastProject: '' });
fetchHandlers.loadDocument = { __error: { code: 'PARSE_FAILED', message: 'cannot parse' } };
await PR.getActions().loadPath('F:\\papers\\fixture');
await new Promise((resolve) => setTimeout(resolve, 40));
ok(fetchCalls.some((call) => call.method === 'clientReport' && call.params && call.params.kind === 'doc-render-error'), 'doc-render-error clientReport sent on parse failure');
ok(!!PR.getStore().getSnapshot().error, 'store error set on parse failure');

/* ------------------------------------------------------- static safety checks */

section('static hygiene checks');
ok(!/document\.body\s*(\.appendChild|\.innerHTML|\.style|\.classList|\.insertBefore)/.test(bundleSource), 'bundle never writes to document.body');
ok(bundleSource.indexOf('createPortal') < 0, 'bundle uses no React portals');

const readerSources = [
  '00-core.js',
  '10-api.js',
  '20-components.js',
  '30-state.js',
  '40-layout.js',
  '50-toc.js',
  '60-docview.js',
  '99-register.js',
  'i18n.js',
];
const usedKeys = new Map();
const keyPattern = /PR\.t\(\s*'([^']+)'\s*[,)]/g;
readerSources.forEach((name) => {
  const file = path.join(PKG_DIR, 'src', 'client', name);
  const source = fs.readFileSync(file, 'utf8');
  let match;
  while ((match = keyPattern.exec(source))) {
    const key = match[1];
    if (!usedKeys.has(key)) usedKeys.set(key, []);
    usedKeys.get(key).push(name);
  }
});
const missingKeys = [];
usedKeys.forEach((files, key) => {
  if (PR.dict.zh[key] === undefined) missingKeys.push(key + ' (zh, ' + files[0] + ')');
  if (PR.dict.en[key] === undefined) missingKeys.push(key + ' (en, ' + files[0] + ')');
});
ok(usedKeys.size > 60, 'PR.t keys discovered in reader sources (' + usedKeys.size + ')');
if (missingKeys.length) console.error('  missing dictionary keys: ' + missingKeys.join(', '));
ok(missingKeys.length === 0, 'every PR.t key used by reader modules exists in zh+en dictionaries');

const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
const stylesheetText = styleMatch ? styleMatch[1] : '';
ok(stylesheetText.length > 15000, 'stylesheet rendered as a React <style> element (' + stylesheetText.length + ' chars)');
let cssOpen = 0;
let cssClose = 0;
for (const ch of stylesheetText) {
  if (ch === '{') cssOpen += 1;
  else if (ch === '}') cssClose += 1;
}
ok(cssOpen === cssClose && cssOpen > 100, 'stylesheet braces balanced (' + cssOpen + ' rules)');
ok(stylesheetText.indexOf('--pr-font-size') >= 0, 'stylesheet uses the unified reader font-size variable');
ok(stylesheetText.indexOf('--pr-ui-font-size') >= 0, 'stylesheet uses the UI font-size variable');
ok(stylesheetText.indexOf('--pr-diff-mod-bg') < 0, 'no amber diff variable in the rendered stylesheet');
ok(stylesheetText.indexOf('#fff4d1') < 0, 'no amber value in the rendered stylesheet');

/* ------------------------------- optional: render a real parser document ---- */

const fixtureArgIndex = process.argv.indexOf('--fixture-doc');
if (fixtureArgIndex > 0 && process.argv[fixtureArgIndex + 1]) {
  const fixturePath = process.argv[fixtureArgIndex + 1];
  section('real parser fixture render (' + path.basename(fixturePath) + ')');
  const parsed = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const realDoc = parsed.doc || parsed;
  const errorsBefore = renderErrors.length;
  PR.getStore().setState({
    project: Object.assign({}, PR.getStore().getSnapshot().project || {}, {
      root: realDoc.projectRoot || 'F:\\fixture',
      mainRelPath: realDoc.relPath || 'main.tex',
      texFiles: [],
      git: { isRepo: false, root: null, branch: null, dirty: false },
      warnings: [],
    }),
    doc: realDoc,
    annotations: [],
    translation: null,
    diff: null,
    mode: 'read',
    error: null,
    focusSectionId: '',
    prefs: Object.assign({}, PR.getStore().getSnapshot().prefs, { focusMode: false, hideDeleted: false }),
  });
  html = renderApp('real-fixture');
  ok(html.length > 20000, 'real document renders a substantial element tree');
  ok(html.indexOf('class="pr-meta-title"') >= 0, 'real document meta header rendered');
  ok(html.indexOf('未命名文档') < 0, 'real document uses its parsed title, not the placeholder');
  ok(html.indexOf('data-pr-sec="') >= 0, 'real document section anchors rendered');
  ok(html.indexOf('--pr-ui-font-size:') >= 0, 'real document page exposes the UI font-size tier');
  const realMeta = realDoc.meta || {};
  const realTitleText = (realMeta.title || []).map((run) => run.v || run.text || '').join('');
  if (realTitleText) ok(html.indexOf(realTitleText.slice(0, 24)) >= 0, 'real document title text rendered');
  const realAuthorRuns =
    realMeta.authors && realMeta.authors.length
      ? realMeta.authors.map((entry) => (entry && entry.name ? entry.name : entry)).flat()
      : realMeta.author || [];
  const realAuthorText = realAuthorRuns.map((run) => (run && (run.v || run.text)) || '').join('');
  if (realAuthorText) ok(html.indexOf(realAuthorText.slice(0, 16)) >= 0, 'real document author rendered (meta.authors/meta.author)');
  if ((realMeta.affiliations || []).length) {
    ok(html.indexOf('class="pr-meta-affiliation"') >= 0, 'real document affiliations rendered');
  }
  if ((realMeta.journal || []).length) {
    const journalText = realMeta.journal.map((run) => run.v || run.text || '').join('');
    ok(html.indexOf(journalText.slice(0, 12)) >= 0, 'real document journal rendered');
  }
  if (realMeta.abstract && realMeta.abstract.blocks && realMeta.abstract.blocks.length) {
    ok(html.indexOf('class="pr-abstract"') >= 0, 'real document abstract rendered');
  }
  if (realMeta.keywords && realMeta.keywords.length) {
    ok(html.indexOf('class="pr-meta-keywords"') >= 0, 'real document keywords rendered');
  }
  const fixtureErrors = renderErrors.slice(errorsBefore);
  ok(
    fixtureErrors.filter((error) => CORE_COMPONENTS.has(error.component)).length === 0,
    'no client-reader component render errors on the real document',
  );
  console.log(
    '  real doc: sections=' +
      (realDoc.sections || []).length +
      ' blocks=' +
      ((realDoc.stats && realDoc.stats.blocks) || 0) +
      ' warnings=' +
      ((realDoc.warnings && realDoc.warnings.length) || 0) +
      ' algoBlocks=' +
      String((html.match(/class="pr-algorithm"/g) || []).length) +
      ' pdfCards=' +
      String((html.match(/class="pr-pdfcard"/g) || []).length) +
      ' images=' +
      String((html.match(/class="pr-figure-img"/g) || []).length),
  );
  if ((realDoc.warnings || []).length === 0) ok(true, 'real document parsed with zero parser warnings');
}

/* ---------------------------------------------------------------- diagnostics */

section('diagnostics');
const fatalRenderErrors = renderErrors.filter((error) => CORE_COMPONENTS.has(error.component));
const featureRenderErrors = renderErrors.filter((error) => !CORE_COMPONENTS.has(error.component));
console.log(`  render passes: 6, render errors: ${renderErrors.length} (core ${fatalRenderErrors.length}, feature ${featureRenderErrors.length})`);
if (featureRenderErrors.length) {
  featureRenderErrors.slice(0, 6).forEach((error) => {
    warnings.push(`feature component ${error.component} did not render under the fake React harness: ${error.message}`);
  });
  console.log(`  note: ${featureRenderErrors.length} feature-component render error(s) are tolerated here (fake hooks, no real DOM)`);
}
ok(fatalRenderErrors.length === 0, 'no client-reader component rendered with an error');
ok(renderErrors.filter((error) => error.component === 'DocView').length === 0, 'DocView rendered every fixture');

/* --------------------------------------------------------------------- report */

console.log('');
if (warnings.length) {
  console.log('notes:');
  warnings.forEach((warning) => console.log('  - ' + warning));
}
if (failures) {
  console.error(`SMOKE TEST FAILED: ${failures}/${checks} checks failed`);
  process.exit(1);
}
console.log(`SMOKE TEST OK: ${checks} checks passed`);
process.exit(0);
