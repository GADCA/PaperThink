/* Suggestions edit the draft only. Submission remains a separate action. */
const fx = PR.fx;
const t = (zh, en) => PR.lang === 'en' ? en : zh;
const name = () => t('帮我想', 'Think with me');
const btn = (label, onClick, primary, disabled) => h(PR.Button, {
  size: 'sm', onClick, variant: primary ? 'primary' : 'ghost', disabled,
}, label);
const sources = fctx => ({ projectRoot: fx.projectRoot(fctx), recent: PR.getRecentProjects() });

function Spark() {
  return h('svg', { width: 19, height: 19, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: 'M12 3a7 7 0 0 0-5 12c1 1 1 2 1 3h8c0-1 .4-2 1.2-3A7 7 0 0 0 19 11M10 21h4M12 18v-5l-2-2m2 2 2-2' }),
    h('path', { fill: 'currentColor', strokeWidth: .6, d: 'M18 1Q18.5 5.5 23 6Q18.5 6.5 18 11Q17.5 6.5 13 6Q17.5 5.5 18 1' }));
}

function Notice({ title, onClose, children, actions, back }) {
  const ref = React.useRef(null);
  React.useEffect(() => {
    const dialog = ref.current;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    function escape(event) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('keydown', escape, true); dialog.close?.(); };
  }, []);
  return h('dialog', { ref, className: 'pr-think-notice', 'aria-label': title,
    onCancel: e => { e.preventDefault(); onClose(); } },
    h('header', null, h(Spark), title),
    h('div', { className: 'pr-think-body' }, children),
    h('footer', null, back ? btn(t('返回', 'Back'), onClose, true) : btn(PR.t('app.cancel'), onClose), actions));
}

function Progress({ info }) {
  const { minimum, count, projects } = info;
  const missing = Math.max(0, minimum - count);
  const rule = t('包含作者意见、AI 回复和审阅决定的批注计为一条，多轮只计一次。',
    'Each case needs your feedback, an AI reply and a decision. Multiple rounds count once.');
  if (!missing) return h('details', { className: 'pr-think-history' },
    h('summary', null, t('审阅记录', 'Review history'), h('span', null,
      t(count + ' 条有效批注 · ' + projects + ' 个工程', count + ' reviews · ' + projects + ' projects'))),
    h('p', null, rule),
    PR.lang !== 'en' && !!info.interests?.length && h('div', { className: 'pr-think-topics' },
      info.interests.map(([topic, n]) => h('span', { key: topic }, topic, ' ', n))));
  return h('div', { className: 'pr-think-progress' },
    h('strong', null, t('有效批注', 'Reviews'), ' · ', count, ' / ', minimum),
    h('progress', { max: minimum, value: count, 'aria-label': t('解锁进度','Unlock progress') }),
    h('div', null, t('再完成 ' + missing + ' 条即可解锁。', missing + ' more to unlock. '), rule));
}

function DataNotice({ scopeOnly, onClose }) {
  const section = (title, body) => h('section', null, h('strong', null, title), h('p', null, body));
  return h(Notice, { title: scopeOnly ? t('其他论文会分享哪些内容？', 'Sharing across projects') :
    t('「帮我想」数据使用说明', 'Data use for Think with me'), onClose, back: true },
    !scopeOnly && section(t('本机记录', 'On this device'),
      t('PaperThink 从最近工程和本地使用记录中查找审阅档案，用摘要指纹识别原样提交。开发者不收集你的论文或批注。',
        'Recent projects and local usage records locate review history. Fingerprints identify unchanged submissions. The developers do not collect papers or comments.')),
    !scopeOnly && section(t('每次使用时', 'With each request'),
      t('你配置的第三方模型 API 服务会收到目标句及附近段落、论文标题、章节、当前意见、写作规则、偏好统计和相关审阅片段。',
        'Your third-party model API receives the sentence, nearby text, title, section, draft feedback, writing rules, preference statistics and relevant review excerpts.')),
    section(t('默认仅分享当前工程的片段', 'Excerpts from this project by default'),
      t('其他工程只参与偏好统计，例如你关注用词的次数。它们的原句和批注不会作为案例发送。',
        'Other projects contribute statistics such as how often you review word choice. Their text and feedback are excluded from examples.')),
    section(t('允许分享其他论文后', 'If you opt in'),
      t('可从其他工程选取相关原句、你的批注、AI 回复、改稿和审阅决定。每次最多 4 条，包含当前工程的片段。请确认你有权分享这些内容。',
        'Examples may include sentences, comments, AI replies, revisions and decisions from other projects. At most four examples in total, including this project. Share only material you have permission to send.')),
    !scopeOnly && section(t('费用与留存', 'Billing and retention'),
      t('服务商可能计费或留存请求。关闭功能会停止新请求，已发送的数据按服务商政策处理。更换接口后需重新确认。',
        'Your provider may bill for or retain requests. Disabling stops new requests. Provider policies apply to data already sent. Changing endpoints requires new consent.')));
}

function Independent({ threshold }) {
  return h(React.Fragment, null,
    h('strong', { className: 'pr-think-important' }, t('先想一想，你希望这句话说明什么？', 'What do you want this sentence to say?')),
    h('p', null, threshold ? t('你已连续 ' + threshold + ' 条原样使用建议。这次，先试着用自己的话说出问题，再对照 AI 的思路。',
      'You received replies to ' + threshold + ' unchanged suggestions in a row. Try stating the issue in your own words before comparing it with AI feedback.') :
      t('写论文也是在梳理论证。频繁照搬 AI 意见，可能让你习惯跳过独立判断。', 'Writing helps you reason. Repeatedly accepting AI feedback as written may lead you to skip independent judgment.')),
    h('p', null, t('「帮我想」只提供参考。请亲自核对推导、术语和结论的适用范围，决定哪些意见值得采纳。',
      'Use suggestions as prompts. Check the reasoning, terminology and scope yourself before deciding what to adopt.')));
}

PR.disableThink = async function (fctx) {
  await PR.api.call('configureThink', { action: 'disable' });
  fx.setPref(fctx, 'thinkGrant', '');
};

function sentenceContext(entry) {
  if (!entry?.block) return {};
  const block = entry.block;
  const paragraph = fx.model.blockPlainText(block);
  const blocks = entry.section?.blocks;
  const index = blocks?.indexOf(block) ?? -1;
  if (index < 0 || block.t !== 'p') return { paragraph };
  const neighbor = other => other?.t === 'p' && other.file === block.file ? fx.model.blockPlainText(other) : '';
  return { paragraph, previous: neighbor(blocks[index - 1]).slice(-480), next: neighbor(blocks[index + 1]).slice(0, 480) };
}

PR.ThinkButton = function ThinkButton({ fctx, prefs, doc, entry, draft, form, live, editedProposed, busy, insert }) {
  const [loading, setLoading] = React.useState(null);
  const [elapsed, setElapsed] = React.useState(0);
  const [phase, setPhase] = React.useState('');
  const [error, setError] = React.useState('');
  const [result, setResult] = React.useState(null);
  const proposedDeletion = live?.proposedDeletion || live?.revisionBase?.latex === '';
  const sentence = proposedDeletion ? form.quote : editedProposed || (live?.status === 'applied' && live.approval?.appliedProposed) ||
    live?.aiResponse?.proposedLatex || live?.revisionBase?.latex || form.quote;
  const projectRoot = fx.projectRoot(fctx);
  const identity = [projectRoot, fx.relPath(fctx), draft.sentenceId, sentence, doc?.hash, live?.id,
    live?.revisionRound, live?.status, prefs.thinkModel, prefs.thinkEffort, prefs.thinkGrant, busy].join('|');
  const evidence = PR.useTermChoice('think', identity);
  const epoch = React.useRef(0);
  React.useEffect(() => {
    setResult(null); setLoading(null); setError('');
    return () => { epoch.current++; };
  }, [identity]);
  React.useEffect(() => {
    if (!loading) return;
    let active = true, polling = false;
    const tick = async () => {
      setElapsed(Math.floor((Date.now() - loading.start) / 1000));
      if (polling) return;
      polling = true;
      try {
        const data = await PR.api.call('thinkProgress', { projectRoot, requestId: loading.id }, { timeout: 3000 });
        if (active && data?.phase) setPhase(data.phase);
      } catch {
        if (active) setPhase('offline');
      } finally { polling = false; }
    };
    const timer = setInterval(tick, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [loading, projectRoot]);
  const stage = ({
    checking: t('检查服务与授权','Checking access'),
    history: t('筛选历史审阅案例','Matching previous reviews'),
    context: t('整理上下文与写作规则','Preparing context and writing rules'),
    waiting: t('等待模型回复','Waiting for the model'),
    reading: t('接收模型回复','Receiving the response'),
    validating: t('核对批注意见','Checking the suggestion'),
    offline: t('暂时无法获取进度，仍在等待回复','Progress unavailable, still waiting'),
  })[phase];
  const progress = stage + ' · ' + elapsed + t(' 秒',' s');
  async function ask(acknowledged = false) {
    if (loading || busy || live?.targetDeleted) return;
    const token = ++epoch.current;
    const requestId = globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random();
    setLoading({ id: requestId, start: Date.now() }); setPhase('checking'); setElapsed(0);
    setResult(null); setError('');
    try {
      const data = await PR.api.call('suggestThink', {
        ...sources(fctx), termChoice: evidence.choice, relPath: fx.relPath(fctx), grant: prefs.thinkGrant, model: prefs.thinkModel,
        requestId, effort: prefs.thinkEffort || 'auto',
        locale: PR.lang, profile: prefs.autonomousWriting?.styleProfile, acknowledged,
        annotationId: live?.id, sentenceId: draft.sentenceId, sentence, original: form.quote, note: form.note,
        title: doc?.meta?.title ? PR.util.plainText(doc.meta.title) : '',
        ...sentenceContext(entry), proposedDeletion,
        section: draft.sectionPath?.join(' / '),
      }, { timeout: 100000 });
      if (token !== epoch.current) return;
      if (!data?.locked && !data?.remind) {
        if (!data?.id || typeof data.note !== 'string' || !data.note.trim())
          throw new Error(t('没有收到有效的批注意见。','No valid suggestion was returned.'));
        insert(data); evidence.clear();
      }
      setResult(data);
    } catch (e) { if (token === epoch.current) setError(fx.errorText(e)); }
    finally { if (token === epoch.current) setLoading(null); }
  }
  const dismiss = () => setResult(null);
  return h(React.Fragment, null,
    evidence.control(!!loading || busy || !!live?.targetDeleted),
    h('button', { type: 'button', className: 'pr-think-btn', disabled: busy || live?.targetDeleted,
      'aria-busy': !!loading, 'aria-disabled': !!loading || !!busy || !!live?.targetDeleted,
      'aria-label': loading ? progress : name(),
      'data-pr-hint': loading ? t('正在起草意见','Drafting feedback') : name(),
      'data-pr-hint-detail': loading ? progress : t('参考历史审阅和写作规则，直接填入可编辑的批注意见。','Draft editable feedback using your review history and writing rules.'),
      onClick: () => ask() }, loading ? h('span', { className: 'pr-think-spinner', 'aria-hidden': true }) : h(Spark),
      loading ? t('思考中','Thinking') : name()),
    error && h('div', { className: 'pr-think-result pr-think-line prfx-err', role: 'alert' },
      h('span', null, t('未能生成意见。','Could not generate feedback. '), error),
      btn(t('重试','Retry'), () => ask(), true, busy),
      btn(t('模型设置 ↗','Model settings ↗'),()=>PR.settingsFeature.open('think'),false,busy)),
    result?.remind && h(Notice, { title: t('先留一点时间给自己','Pause and reflect'), onClose: dismiss,
      actions: btn(t('我已思考，继续参考','Continue after reflecting'), () => ask(true), true) },
      h(Independent, { threshold: result.threshold })),
    result?.locked && h(Notice, { title: t('可用审阅案例不足','More cases needed'), onClose: dismiss },
      h(Progress, { info: result })),
    result?.note && form.note && h('details', { className: 'pr-think-result' },
      h('summary', null, t('已填入 AI 建议 · 查看依据','Suggestion added · View rationale')),
      result.reason && h('div', { className: 'pr-think-reason' }, result.reason),
      h(PR.UsageReport, { report: result.termReport, root: projectRoot }),
      h('small', null, t('参考 ' + result.examples + ' 条案例 · ' + result.rules + ' 条工程规则',
        result.examples + ' examples · ' + result.rules + ' project rules'))));
};

PR.cssParts.push(`
.pr-think-line,.pr-think-settings h2,.pr-think-check,.pr-think-notice header,.pr-think-notice footer,.pr-think-btn{display:flex;align-items:center;gap:8px}
.pr-think-line{justify-content:space-between;flex-wrap:wrap}
.pr-think-models{display:flex;gap:14px;flex-wrap:wrap;margin:20px 0}
.pr-think-models label{display:grid;min-width:0;flex:1 1 9em;gap:6px;font-size:.92em;font-weight:600}
.pr-think-models label:first-child{flex:3 1 16em}
.pr-think-models select{width:100%;font-weight:400}
.pr-think-scope,.pr-think-history summary{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:.9em}
.pr-think-scope,.pr-think-history{margin-top:14px}
.pr-think-history summary{cursor:pointer;font-weight:600}
.pr-think-history summary span{margin-inline-start:auto;font-weight:400;color:var(--dsw-alias-label-secondary)}
.pr-think-history summary::after{content:'';width:.42em;height:.42em;transform:rotate(-45deg);border:solid currentColor;border-width:0 1.6px 1.6px 0;margin:0 4px}
.pr-think-history[open] summary::after{transform:rotate(45deg)}
.pr-think-topics{display:flex;flex-wrap:wrap;gap:8px;font-size:.85em}
.pr-think-topics span{background:var(--dsw-alias-bg-layer-2);border-radius:8px;padding:3px 10px}
.pr-think-scope{justify-content:space-between}
.pr-think-link{font:inherit;font-weight:550;background:none;border:none;color:var(--dsw-alias-brand-primary);padding:0;cursor:pointer}
.pr-think-link:hover{text-decoration:underline;text-underline-offset:.22em}
.pr-think-settings h2 svg,.pr-think-notice svg{color:var(--dsw-alias-brand-primary,#3174ef)}
.pr-think-progress{margin:12px 0;font-size:.9em;line-height:1.6}
.pr-think-progress progress{display:block;width:100%;height:10px;accent-color:#3074f5;margin:6px 0}
.pr-think-notice{width:min(520px,90vw);max-height:85vh;overflow:auto;border:1px solid var(--dsw-alias-border-l1,#dde5f2);border-radius:19px;padding:0;color:var(--dsw-alias-label-primary,#171e2a);background:var(--dsw-alias-bg-overlay,#fff);box-shadow:0 22px 76px #06245935;font:inherit}
.pr-think-notice::backdrop{background:rgba(14,32,62,.35);backdrop-filter:blur(5px)}
.pr-think-notice header{padding:20px 23px 0;font-weight:700;font-size:1.1em}
.pr-think-body{padding:12px 23px;font-size:.93em;line-height:1.7}
.pr-think-body p{color:inherit;font-size:inherit;margin:.5em 0 1em}
.pr-think-body section p{color:var(--dsw-alias-label-secondary);margin:.15em 0 .85em}
.pr-think-check{margin-top:12px;flex-wrap:wrap;gap:4px 8px}
.pr-think-check label{display:flex;align-items:baseline;gap:9px;cursor:pointer}
.pr-think-check input{margin:0;accent-color:var(--dsw-alias-brand-primary)}
.pr-think-check:first-of-type{font-size:.95em}
.pr-think-check:first-of-type .pr-think-link{margin-inline-start:auto}
.pr-think-important{display:block;background:rgba(255,160,30,.12);border-left:4px solid #ec9222;font-size:1.15em;line-height:1.55;padding:12px 15px;margin:6px 0 14px;border-radius:6px}
.pr-think-notice footer{padding:10px 22px 20px;justify-content:flex-end;flex-wrap:wrap}
.prfx-anno-note-head:has(.pr-think-btn){display:grid;grid-template-columns:minmax(0,1fr) auto auto auto}
.pr-think-btn{font:inherit;font-size:.86em;font-weight:600;color:var(--dsw-alias-brand-primary,#2764df);background:rgba(55,126,255,.09);border:1px solid rgba(55,126,255,.26);padding:4px 10px;border-radius:9px;cursor:pointer}
.pr-think-btn:hover{background:rgba(55,126,255,.17)}
.pr-think-btn:disabled{opacity:.65;cursor:default}
.pr-think-btn[aria-busy=true]{cursor:progress}
.pr-think-spinner{box-sizing:border-box;width:17px;height:17px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:pr-think-spin .8s linear infinite}
@keyframes pr-think-spin{to{transform:rotate(360deg)}}
.pr-think-result summary{cursor:pointer;font-weight:600}
.pr-think-result{grid-area:2/1/3/-1;background:rgba(55,126,255,.06);border:1px solid rgba(55,126,255,.2);border-radius:12px;padding:11px 14px;font-size:.92em;line-height:1.65;overflow-wrap:anywhere}
.pr-think-result .pr-think-line{margin-top:6px}
.pr-think-reason{font-size:.91em;margin-top:5px}
`);

PR.ThinkSettings = function ThinkSettings({ fctx, prefs }) {
  const [info, setInfo] = React.useState(null);
  const [config, setConfig] = React.useState(null);
  const [step, setStep] = React.useState('');
  const [agreed, setAgreed] = React.useState(false);
  const [share, setShare] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const enabled = !!prefs.thinkGrant;
  const root = fx.projectRoot(fctx);
  React.useEffect(() => {
    let here = true;
    PR.api.call('configureThink', { ...sources(fctx), grant: prefs.thinkGrant }).then(data => {
      if (!here) return;
      setInfo(data);
      if (enabled && !data.enabled) fx.setPref(fctx, 'thinkGrant', '');
    }, e => { if (here) setError(fx.errorText(e)); });
    if (enabled) PR.api.call('chatConfig').then(data => { if (here) setConfig(data); },
      e => { if (here) setError(fx.errorText(e)); });
    return () => { here = false; };
  }, [root, enabled]);
  function close() { setStep(''); setAgreed(false); setShare(false); }
  async function toggle(value) {
    setBusy(true); setError('');
    try {
      if (!value) return await PR.disableThink(fctx);
      const data = await PR.api.call('configureThink', sources(fctx));
      setInfo(data);
      setStep(data.count < data.minimum ? 'locked' : 'privacy');
    } catch (e) { setError(fx.errorText(e)); } finally { setBusy(false); }
  }
  async function enable() {
    setBusy(true);
    try {
      const data = await PR.api.call('configureThink', { ...sources(fctx), action: 'enable', provider: info.provider,
        consent: agreed, independent: true, share });
      fx.setPref(fctx, 'thinkGrant', data.grant);
    } catch (e) { setError(fx.errorText(e)); } finally { setBusy(false); close(); }
  }
  const choices = config?.models || [];
  const link = (label, target) => h('button', { type: 'button', className: 'pr-think-link',
    onClick: () => setStep(target) }, label);
  const check = (value, setter, label, more) => h('div', { className: 'pr-think-check' },
    h('label', null, h('input', { type: 'checkbox', checked: value, onChange: e => setter(e.target.checked) }), label), more);
  return h('section', { className: 'pr-auto-settings pr-think-settings' },
    h('div', { className: 'pr-think-line' },
      h('h2', null, t('在单句批注中使用', 'Show in sentence comments')), h(PR.Toggle, { checked: enabled, title: name(), onChange: toggle, disabled: busy })),
    !enabled && h('p', null, t('生成的建议会填入批注框，确认后再交给写作模型。',
      'Suggestions go into your draft. Review them before sending to the writing model.')),
    enabled && h('div', { className: 'pr-think-models' },
      h('label', null, t('批注建议模型', 'Suggestion model'),
      h('select', { value: prefs.thinkModel || '', onChange: e => {
        fx.setPref(fctx, 'thinkModel', e.target.value);
        fx.setPref(fctx, 'thinkEffort', 'auto');
      } },
        h('option', { value: '' }, t('跟随默认模型', 'Use default model')),
        prefs.thinkModel && !choices.some(x => x.id === prefs.thinkModel) && h('option', { disabled: true, value: prefs.thinkModel }, prefs.thinkModel),
        choices.map(x => h('option', { key: x.id, value: x.id }, x.label || x.id)))),
    enabled && choices.find(x => x.id === prefs.thinkModel)?.efforts?.includes('high') &&
      h('label', null, t('思考强度','Reasoning effort'),
        h('select', { value: prefs.thinkEffort || 'auto', onChange: e => fx.setPref(fctx, 'thinkEffort', e.target.value) },
          h('option', { value: 'auto' }, t('自动','Auto')), h('option', { value: 'high' }, t('高','High'))))),
    enabled && config && !config.hasApiKey && h('p', null, t('请先在「模型设置 → 模型配置」配置密钥。', 'Add an API key in Model settings.')),
    info && h(Progress, { info }),
    enabled && info && h('div', { className: 'pr-think-scope' },
      h('span', null, info.share ? t('可发送其他论文的原句和批注', 'Cross-project excerpts enabled') :
        t('仅分享当前工程的批注片段', 'Excerpts from this project only')),
      link(t('数据使用说明', 'Data use'), 'review')),
    error && h('div', { role: 'alert', className: 'prfx-err' }, error),
    step === 'locked' && h(Notice, { title: t('还需要一些审阅记录', 'More review history needed'), onClose: close },
      h(Progress, { info }), h('p', null, t('现在还不足以判断你的偏好。先按平时的方式批注并审阅，定稿清痕后的历史也会计入。', 'Keep annotating and reviewing. Archived decisions also count.'))),
    ['scope', 'terms', 'review'].includes(step) && h(DataNotice, { scopeOnly: step === 'scope',
      onClose: step === 'review' ? close : () => setStep('privacy') }),
    step === 'privacy' && h(Notice, { title: t('确认分享范围 · 1 / 2', 'Data sharing · 1 / 2'), onClose: close,
      actions: btn(t('下一步', 'Continue'), () => setStep('independent'), true, !agreed) },
      h('p', null, t('审阅档案保存在本机，PaperThink 不收集你的论文或批注。',
        'Reviews stay on this device. PaperThink does not collect papers or comments.')),
      h('p', null, t('点击「帮我想」时，本句及上下文、写作偏好和批注片段会发给你配置的第三方模型 API 服务。服务商可能计费或留存请求。',
        'Using Think with me sends the sentence, context, writing preferences and review excerpts to your third-party model API. Your provider may bill or retain requests.')),
      check(share, setShare, t('允许发送其他论文的原句和批注（可选）', 'Include excerpts from other papers (optional)'),
        link(t('分享哪些内容？', 'What is shared?'), 'scope')),
      check(agreed, setAgreed, t('我已阅读并同意', 'I have read and agree to the'), link(t('数据使用说明', 'data use notice'), 'terms'))),
    step === 'independent' && h(Notice, { title: t('让判断留在你手里 · 2 / 2', 'Keep your judgment · 2 / 2'), onClose: close,
      actions: btn(t('我会独立判断，开启帮我想', 'I will review suggestions myself · Enable'), enable, true, busy) },
      h(Independent)));
};
