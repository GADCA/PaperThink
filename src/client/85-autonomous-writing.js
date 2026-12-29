/* Settings and project-local task view for model-driven manuscript revision. */
const fx = PR.fx;
const roles = ['writer', 'reviewer', 'judge'];
const configurableRoles = roles.slice(0, 2);
const label = (key, values) => PR.tf('fx.auto.' + key, values);
const preference = 'autonomousWriting';

function modelChoices(config) {
  return config?.models?.length ? config.models : config?.defaultModel ?
    [{ id: config.defaultModel, label: config.defaultModel, efforts: [] }] : [];
}

function optionsFor(config, prefs) {
  const saved = prefs[preference] || {};
  const choices = modelChoices(config);
  const picked = [];
  const models = Object.fromEntries(configurableRoles.map((role) => {
    const selected = saved.models?.[role] || {};
    const option = choices.find(({ id }) => id === selected.model) ||
      (!selected.model && (role === 'writer' ? choices.find(({ id }) => id === config?.defaultModel) :
        choices.find((item) => picked.every(({ id, provider }) => item.id !== id && item.provider !== provider)) ||
        choices.find((item) => picked.every(({ id }) => item.id !== id)))) || choices[0];
    if (option) picked.push(option);
    return [role, {
      model: selected.model || option?.id || '',
      effort: selected.model && selected.model === option?.id && option.efforts?.includes(selected.effort) ? selected.effort : 'auto',
    }];
  }));
  const maxRounds = Number(saved.maxRounds);
  const styleProfile = ['control', 'academic'].includes(saved.styleProfile) ? saved.styleProfile : 'auto';
  return { models, maxRounds: Number.isInteger(maxRounds) && maxRounds >= 1 && maxRounds <= 5 ? maxRounds : 3,
    styleProfile, preserveMath: saved.preserveMath !== false };
}

PR.AutonomousWritingSettings = function AutonomousWritingSettings({ fctx, prefs }) {
  const [config, setConfig] = React.useState(null);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    let current = true;
    PR.api.call('chatConfig').then((data) => { if (current) setConfig(data); },
      (failure) => { if (current) setError(fx.errorText(failure)); });
    return () => { current = false; };
  }, []);
  const choices = modelChoices(config);
  const settings = optionsFor(config, prefs);
  const saved = prefs[preference] || {};
  const update = (patch) => fx.setPref(fctx, preference, { ...saved, ...patch });
  const sameModel = settings.models.writer.model === settings.models.reviewer.model;
  const invalid = configurableRoles.some((role) => !choices.some(({ id }) => id === settings.models[role].model));
  function configure(role, change) {
    update({ models: { ...saved.models, [role]: { ...settings.models[role], ...change } } });
  }
  return h('section', { className: 'pr-auto-settings', 'aria-labelledby': 'pr-auto-settings-title' },
    h('h2', { id: 'pr-auto-settings-title' }, PR.lang === 'en' ? 'Model roles' : '模型分工'),
    h('p', null, label('settingIntro')),
    error ? h('p', { role: 'alert' }, error) : !config ? h('p', { role: 'status' }, PR.tf('fx.loading')) :
      !config.hasApiKey ? h('p', { role: 'status' }, label('modelMissing')) :
      h(React.Fragment, null,
        h('div', { className: 'pr-auto-role-settings' },
          h('div', { className: 'pr-auto-role-row pr-auto-columns', 'aria-hidden': true },
            h('span', null, PR.lang === 'en' ? 'Role' : '任务'),
            h('span', null, PR.tf('fx.settingsModel')),
            h('span', null, configurableRoles.some(role =>
              choices.find(x => x.id === settings.models[role].model)?.efforts?.length) ? PR.tf('fx.chatEffort') : '')),
          configurableRoles.map((role) => {
          const { model, effort } = settings.models[role];
          const option = choices.find(({ id }) => id === model);
          return h('div', { key: role, className: 'pr-auto-role-row' },
            h('label', { htmlFor: 'pr-auto-model-' + role }, label(role)),
            h('select', { id: 'pr-auto-model-' + role, value: saved.models?.[role]?.model || '',
              onChange: (event) => configure(role, { model: event.target.value, effort: 'auto' }) },
              h('option', { value: '' }, label('defaults') + (option ? ' · ' + (option.label || option.id) : '')),
              !option && model ? h('option', { value: model, disabled: true }, model) : null,
              choices.map(({ id, label: name }) => h('option', { key: id, value: id }, name || id))),
            option?.efforts?.length ? h('select', { value: effort, 'aria-label': label(role) + ' · ' + PR.tf('fx.chatEffort'),
              onChange: (event) => configure(role, { model, effort: event.target.value }) },
            ['auto', ...option.efforts].map((level) => h('option', { key: level, value: level }, level === 'auto' && PR.lang === 'zh' ? '自动' : PR.tf('fx.chatEffort.' + level)))) : null);
        }), h('div', { className: 'pr-auto-role-row' },
          h('span', null, label('judge')), h('strong', { className: 'pr-auto-judge-model' }, 'Jev · TypeSafe System One'))),
        !config.hasWritingJudgeKey ? h('p', { role: 'status' }, label('judgeMissing')) : null,
        invalid || sameModel ? h('p', { className: 'pr-auto-model-hint' }, label(invalid ? 'invalidModels' : 'sameModel')) : null),
    h('div', { className: 'pr-auto-policy-settings' },
      h('label', { htmlFor: 'pr-auto-style-profile' }, label('styleProfile')),
      h('select', { id: 'pr-auto-style-profile', value: settings.styleProfile,
        onChange: (event) => update({ styleProfile: event.target.value }) },
        ['auto', 'academic', 'control'].map((profile) => h('option', { key: profile, value: profile }, label('profile.' + profile)))),
      h('div', null, h('label', { htmlFor: 'pr-auto-rounds' }, label('maxRounds')),
        h('p', null, label('repairPolicy'))),
      h('select', { id: 'pr-auto-rounds', value: settings.maxRounds, onChange: (event) => update({ maxRounds: Number(event.target.value) }) },
        [1, 2, 3, 4, 5].map((n) => h('option', { key: n, value: n }, n))),
      h('div', null, h('strong', null, label('preserveMath')),
        h('p', { id: 'pr-auto-protect-hint' }, label('protectHelp'))),
      h(PR.Toggle, { checked: settings.preserveMath, title: label('preserveMath'), 'aria-describedby': 'pr-auto-protect-hint',
        onChange: (preserveMath) => update({ preserveMath }) })),
  );
};

function formatTime(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return String(Math.floor(seconds / 60)) + ':' + String(seconds % 60).padStart(2, '0');
}

function StyleEvidence({ run }) {
  const style = run.style;
  if (!style) return null;
  const references = [...new Map(Object.values(style.examples || {}).flat().map((item) => [item.id, item])).values()];
  const lastRound = [...run.rounds].reverse().find((round) => round.styleChecks || round.judge?.styleEvidence);
  const styleLabel = { pass: 'stylePass', revise: 'styleRevise', insufficient: 'styleInsufficient' };
  const cited = new Set(lastRound?.styleChecks?.flatMap(({ refs }) => refs) || []);
  return h('details', { className: 'pr-auto-detail pr-auto-style' },
    h('summary', null, label('styleReport')),
    h('p', null, label('styleBundled') + ' · ' + label('profile.' + style.profile)),
    lastRound?.styleChecks?.map((check) => h('p', { key: check.target, 'data-style-state': check.state },
      h('strong', null, label(styleLabel[check.state]) + ' · '), check.evidence,
      check.refs.length ? ' [' + check.refs.join(', ') + ']' : '')),
    lastRound?.ruleChecks?.map((check,index)=>h('details',{key:index,className:'pr-auto-rule-check'},
      h('summary',null,check.state==='not_applicable'?(PR.lang==='en'?'Not applicable':'不适用'):label(styleLabel[check.state]),' · ',check.rule),
      h('blockquote',null,check.quote),h('p',null,check.evidence))),
    lastRound?.judge?.styleEvidence ? h('p', null, h('strong', null, label('judge') + ' · '), lastRound.judge.styleEvidence) : null,
    style.feedback.length ? h('details', { className: 'pr-auto-style-feedback' },
      h('summary', null, label('styleFeedback') + ' · ' + style.feedback.length),
      h('ul', null, style.feedback.map(({ text, date }, index) => h('li', { key: index }, text,
        date ? h('small', null, ' · ' + date) : null)))) : null,
    references.length ? h('details', { className: 'pr-auto-style-references' }, h('summary', null, label('styleExamples')),
      h('ul', null, references.filter(({ id }) => !cited.size || cited.has(id)).map(({ id, file, journal, page, doi, principle, example }) => h('li', { key: id },
        h('strong', null, id + ' · ' + file + (page ? ' · ' + label('stylePage', { n: page }) : '')),
        doi ? h('p', null, journal + ' · DOI ' + doi) : null, h('p', null, principle), h('p', null, example))))) : null,
  );
}

function Chronology({ run }) {
  const opened = run.issues.filter(({ state }) => state === 'open').length;
  return h(React.Fragment, null,
    run.issues.length ? h('details', { className: 'pr-auto-detail' },
      h('summary', null, label('issues', { open: opened, fixed: run.issues.length - opened })),
      h('ul', { className: 'pr-auto-issues' }, run.issues.map((issue) => {
        const target = run.candidate?.find(({ id }) => id === issue.target);
        return h('li', { key: issue.id },
          h('div', { className: 'pr-auto-issue-meta' }, h('span', null, issue.id + (target ? ' · ' + target.file + ':' + target.line : '')),
            h('span', { 'data-state': issue.state }, label(issue.state))),
          h('strong', null, issue.problem),
          issue.quote ? h('blockquote', null, issue.quote) : null,
          h('p', null, label('criterion') + ' · ' + issue.verification),
          issue.evidence ? h('p', null, label('evidence') + ' · ' + issue.evidence) : null,
        );
      }))) : null,
    run.rounds.length ? h('details', { className: 'pr-auto-detail' }, h('summary', null, label('rounds')),
      h('ol', { className: 'pr-auto-rounds' }, run.rounds.map((round) => h('li', { key: round.round },
        h('strong', null, label('round', { n: round.round, max: run.maxRounds })),
        roles.filter((role) => round[role]).map((role) => h('p', { key: role },
          h('b', null, label(role) + ' · ' + round[role].model), round[role].summary ? h('span', null, round[role].summary) : null)),
        round.judge?.assessments?.map(({ target, state, confidence, scores }) => {
          const item = run.candidate?.find(({ id }) => id === target);
          return h('p', { key: 'judge-' + target }, item ? item.file + ':' + item.line + ' · ' : '',
            label('verdict.' + state), h('span', null, [label('confidence', { value: confidence.toFixed(2) }),
              ...Object.entries(scores).map(([name, value]) => label('criterion.' + name) + ' ' + value.toFixed(2))].join(' · ')));
        }),
        round.styleChecks?.map(({ target, state, evidence }) => h('p', { key: 'style-' + target, 'data-style-state': state },
          label('styleReport') + ' · ' + evidence)),
        round.audit?.map(({ target, criterion, state, quote, source, sourceQuote, evidence }) =>
          h('p', { key: target + '-' + criterion, 'data-audit-state': state },
            h('b', null, label('criterion.' + criterion) + ' · ' + label('audit.' + state)),
            h('span', null, quote), h('span', null, evidence), sourceQuote ? h('span', null, source + ' · ' + sourceQuote) : null)),
        round.checks.map(({ id, evidence, quote }) => h('p', { key: id }, id + ' · ' + evidence,
          quote ? h('span', null, quote) : null)),
      )))) : null,
  );
}

function AuthorGuidance({ run, fctx, learn }) {
  if (!run.guidance?.length) return null;
  return h('section', { className: 'pr-auto-guidance', 'aria-label': label('guidance') },
    h('strong', null, label('guidance')),
    run.guidance.map(({ id, file, line, before, reason, attempts, problems, locations = [] }) => {
      const note = fx.annotationsOf(fctx).find((item) => item.id === id);
      const scope = run.candidate?.find((item) => item.id === id)?.genre;
      return h('article', { key: id },
        h('small', null, file + ':' + line + ' · ' + label('guidance.' + reason, { n: attempts })),
        locations.length ? locations.map(({ quote, source, problem }, index) => h('div', { key: index },
          h('p', null, label(source ? 'sourceExcerpt' : 'candidateExcerpt')), h('blockquote', null, quote),
          h('p', null, problem))) : h('blockquote', null, before),
        problems.map((problem) => h('p', { key: problem }, problem)),
        note ? h('div', { className: 'pr-auto-guidance-actions' },
          h(PR.Button, { size: 'sm', onClick: () => PR.annotations.jumpToReview(fctx, id, locations.find(({ source }) => source)?.quote) },
            label(locations.length ? 'locateAnnotation' : 'locate')),
          h(PR.Button, { size: 'sm', variant: 'ghost', onClick: () => PR.annotations.openEditor(note.blockId, note.quote,
            { fctx, annotationId: id, sentenceId: note.sentenceId || '' }) }, label('guide')),
          h(PR.Button, { size: 'sm', variant: 'ghost', onClick: () => learn({ scope,
            text: [note.note, note.suggestion].filter(Boolean).join('\n').slice(0, 1200) }) }, label('learnRule'))) : null);
    }));
}

const ruleScopes = ['project', 'theorem', 'proof', 'assumption', 'abstract', 'introduction', 'simulation', 'remark'];

function WritingRules({ root, seed, model }) {
  const en=PR.lang==='en';
  const [personal,setPersonal]=React.useState(false);
  const [audit,setAudit]=React.useState(false);
  const [rules, setRules] = React.useState(null);
  const [text, setText] = React.useState(seed.text || '');
  const [scope, setScope] = React.useState(ruleScopes.includes(seed.scope) ? seed.scope : 'project');
  const [id, setId] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState('');
  const panel = React.useRef(null);
  React.useEffect(() => {
    if (seed.fromGuidance) panel.current?.scrollIntoView({ behavior: PR.motion.scroll(), block: 'nearest' });
  }, [seed.fromGuidance]);
  React.useEffect(() => {
    let current = true;
    PR.api.call('writingFeedback', { projectRoot: root, personal }).then((list) => { if (current) setRules(list); },
      (error) => { if (current) setFailure(fx.errorText(error)); });
    return () => { current = false; };
  }, [root,personal]);
  async function change(operation) {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      setRules(await PR.api.call('writingFeedback', { projectRoot: root, personal, change: operation }));
      if (operation.action === 'save' || (operation.id === id && operation.action === 'remove')) {
        setText('');
        setId('');setAudit(false);
      }
    } catch (error) { setFailure(fx.errorText(error)); }
    finally { setBusy(false); }
  }
  return h('section', { ref: panel, className: 'pr-auto-detail pr-auto-writing-rules', 'aria-label': label('writingRules') },
    h('div',{className:'pr-auto-guidance-actions'},[false,true].map(shared=>h(PR.Button,{
      key:String(shared),size:'sm',variant:shared===personal?'primary':'ghost','aria-pressed':shared===personal,
      disabled:busy||!!id,onClick:()=>{if(shared!==personal){setRules(null);setPersonal(shared);setFailure('');}}
    },shared?(en?'My preferences':'个人偏好'):(en?'This paper':'本篇规则')))),
    h('p', null, personal?(en?'Active preferences apply across papers and may be sent to your configured writing, review and suggestion models.':'启用后跨论文使用，适用的偏好会发给配置的写作、审阅和帮我想模型。请勿填写论文私有信息。'):label('writingRulesHelp')),
    h(PR.GuideReview,{root,model,key:JSON.stringify([root,model])}),
    h('details',null,h('summary',null,en?'Local check syntax':'如何让「帮我查」在本机识别禁用词？'),
      h('p',null,en?'Use “Avoid using "very good"” as a standalone rule. For project terms, add Avoid and Preferred columns to GLOSSARY.md.':
        '单独写一条规则，如「禁止使用“very good”」。工程根目录的 GLOSSARY.md 可用「禁用词」和「推荐用词」两列表格。带例外条件的规则请用 AI 复核。')),
    rules ? h('form', { onSubmit: (event) => { event.preventDefault(); if (text.trim()) void change({ action: 'save', id, text, scope, audit }); } },
      h('textarea', { className: 'prfx-textarea', value: text, maxLength: 1200, rows: 3,
        'aria-label': label('writingRules'), placeholder: label('ruleExample'), onChange: (event) => setText(event.target.value) }),
      h('label',null,h('input',{type:'checkbox',checked:audit,onChange:e=>setAudit(e.target.checked)}),
        en?'Check separately in automatic review':'自动审改时单独核对并列出依据'),
      h('div', { className: 'pr-auto-guidance-actions' },
        h('select', { value: scope, 'aria-label': label('ruleScope'), onChange: (event) => setScope(event.target.value) },
          ruleScopes.map((name) => h('option', { key: name, value: name }, label('ruleScope.' + name)))),
        h(PR.Button, { type: 'submit', size: 'sm', variant: 'primary', disabled: busy || !text.trim() }, label('saveRule')),
        id ? h(PR.Button, { size: 'sm', onClick: () => { setId(''); setText('');setAudit(false); } }, label('cancelRuleEdit')) : null)) : null,
    failure ? h('p', { role: 'alert' }, failure) : null,
    rules?.length ? h('ul', null, rules.map((rule) => h('li', { key: rule.id },
      h('small', null, label('ruleScope.' + rule.scope) + (rule.audit?(en?' · Review':' · 单独核对'):'') + (rule.enabled === false ? ' · ' + label('rulePaused') : '')),
      h('p', null, rule.text), h('div', { className: 'pr-auto-guidance-actions' },
        h(PR.Button, { size: 'sm', variant: 'ghost', disabled: busy, onClick: () => { setId(rule.id); setText(rule.text); setScope(rule.scope);setAudit(!!rule.audit); } }, label('editRule')),
        h(PR.Button, { size: 'sm', variant: 'ghost', disabled: busy, onClick: () => change({ action: 'exclude', id: rule.id }) },
          label(rule.enabled === false ? 'resumeRule' : 'pauseRule')),
        h(PR.Button, { size: 'sm', variant: 'ghost', disabled: busy, onClick: () => change({ action: 'remove', id: rule.id }) }, label('removeRule')),
      )))) : null);
}

PR.WritingRulesDialog=function WritingRulesDialog({root,model}){
  const [open,show]=React.useState(false);
  React.useEffect(()=>{
    const trigger=()=>show(true);
    window.addEventListener('pt-writing-rules',trigger);
    return ()=>window.removeEventListener('pt-writing-rules',trigger);
  },[]);
  return h(PR.Modal,{open,title:label('writingRules'),width:620,onClose:()=>show(false)},
    open && h(WritingRules,{root,seed:{},model}));
};

function ReviewCandidate({ run }) {
  if (!run.candidate?.length) return null;
  return h('details', { className: 'pr-auto-detail' },
    h('summary', null, label('candidate')),
    h('ul', { className: 'pr-auto-candidates' }, run.candidate.map((item) =>
      h('li', { key: item.id },
        h('div', { className: 'pr-auto-issue-meta' }, h('span', null, item.file + (item.line ? ':' + item.line : ''))),
        h('p', null, item.reply),
        item.decision === 'modify' ? h(React.Fragment, null,
          h('span', null, PR.tf('fx.writingBefore')), h('pre', null, item.before),
          h('span', null, PR.tf('fx.writingAfter')), h('pre', null, item.latex || PR.tf('fx.writingRemoved'))) :
          h('span', null, label(item.decision === 'keep' ? 'noChange' : 'clarify')),
      ))),
  );
}

PR.AutonomousWritingPanel = function AutonomousWritingPanel({ fctx, prefs, config }) {
  const root = fx.projectRoot(fctx);
  const relPath = fx.relPath(fctx);
  const context = fx.useLatest(fctx);
  const [history, setHistory] = React.useState(null);
  const [selection, select] = React.useState('');
  const [task, setTask] = React.useState('');
  const [chosen, choose] = React.useState(null);
  const [working, setWorking] = React.useState(false);
  const [error, setError] = React.useState('');
  const [now, setNow] = React.useState(Date.now);
  const [ruleSeed, setRuleSeed] = React.useState(null);
  const lastRefreshed = React.useRef('');
  const notes = fx.annotationsOf(fctx).filter((item) => item.status === 'open' && item.anchorState !== 'unresolved' &&
    (item.note?.trim() || item.suggestion?.trim()));
  const ids = notes.filter(({ id }, index) => chosen ? chosen.includes(id) : index < 8).map(({ id }) => id);
  const options = optionsFor(config, prefs);
  const evidence = PR.useTermChoice('auto', JSON.stringify([root,relPath,ids,options.models,selection]));
  const missing = !config?.hasApiKey || !config?.hasWritingJudgeKey || configurableRoles.some((role) =>
    !modelChoices(config).some(({ id }) => id === options.models[role].model));

  React.useEffect(() => {
    let current = true;
    let timer;
    async function poll() {
      try {
        const state = await PR.api.call('autonomousWritingHistory', { projectRoot: root, relPath,
          id: selection === 'new' ? undefined : selection });
        if (!current) return;
        setHistory(state);
        setNow(Date.now());
        if (state.run?.status === 'ready' && lastRefreshed.current !== state.run.id) {
          lastRefreshed.current = state.run.id;
          void fx.act(context.current, 'refreshAnnotations');
        }
        timer = setTimeout(poll, state.activeId ? 1100 : 4500);
      } catch (cause) {
        if (!current) return;
        setError(fx.errorText(cause));
        timer = setTimeout(poll, 4500);
      }
    }
    void poll();
    return () => { current = false; clearTimeout(timer); };
  }, [root, relPath, selection]);

  const run = selection === 'new' ? null : history?.run;
  const busy = Boolean(history?.activeId);
  const running = run?.status === 'running';
  const settings = () => PR.settingsFeature.open('auto');
  const showTask = !run;
  function newTask(previous) {
    evidence.clear();
    select('new');
    setTask(previous?.task || '');
    choose(previous?.annotationIds || null);
    setError('');
  }
  async function start(event) {
    event.preventDefault();
    if (!task.trim() || !ids.length || working || busy || missing) return;
    setError('');
    setWorking(true);
    try {
      const started = await PR.api.call('startAutonomousWriting', { projectRoot: root, relPath,
        task: task.trim(), annotationIds: ids, options, termChoice: evidence.choice, locale: PR.lang });
      evidence.clear();
      setHistory((previous) => ({ run: started, activeId: started.id,
        runs: [started, ...(previous?.runs || [])] }));
      setNow(Date.now());
      select(started.id);
    } catch (cause) {
      setError(fx.errorText(cause));
    } finally {
      setWorking(false);
    }
  }
  async function stop() {
    setWorking(true);
    setError('');
    try {
      await PR.api.call('stopAutonomousWriting', { projectRoot: root, id: run.id });
    } catch (cause) {
      setError(fx.errorText(cause));
    } finally {
      setWorking(false);
    }
  }

  return h('div', { className: 'pr-auto-view' },
    h('section', { className: 'pr-auto-lead' },
      h('div', { className: 'pr-auto-title' }, h('strong', null, label('title')),
        h(PR.Button, { size: 'sm', variant: 'ghost', icon: 'settings', onClick: settings,
          'data-pr-hint': label('modelSettings'), 'aria-label': label('modelSettings') })),
      h('p', null, label('intro')),
      h(PR.Button, { size: 'sm', variant: 'ghost', 'aria-expanded': Boolean(ruleSeed),
        onClick: () => setRuleSeed(ruleSeed ? null : { openedAt: Date.now() }) }, label('writingRules')),
      history?.runs.length ? h('div', { className: 'pr-auto-history' },
        h('select', { 'aria-label': label('history'), value: run?.id || 'new',
          onChange: (event) => { if (event.target.value === 'new') newTask(); else select(event.target.value); } },
          h('option', { value: 'new' }, label('new')),
          history.runs.map(({ id, task: title, startedAt }) =>
            h('option', { key: id, value: id }, new Date(startedAt).toLocaleDateString() + ' · ' + title.replace(/\s+/g, ' ').slice(0, 54)))),
        !showTask ? h(PR.Button, { size: 'sm', variant: 'ghost', icon: 'plus', onClick: () => newTask(),
          'aria-label': label('new'), 'data-pr-hint': label('new') }) : null) : null,
    ),
    ruleSeed ? h(WritingRules, { key: root + ':' + ruleSeed.openedAt, root, seed: ruleSeed, model:prefs.checkModel }) : null,
    error ? h('p', { className: 'prfx-chat-errorline', role: 'alert' }, error) : null,
    busy && !running ? h('p', { className: 'pr-auto-helper', role: 'status' }, label('otherBusy')) : null,
    showTask ? h('form', { className: 'pr-auto-task', onSubmit: start },
      h('label', { htmlFor: 'pr-auto-task' }, label('task')),
      h('textarea', { id: 'pr-auto-task', className: 'prfx-textarea', value: task, maxLength: 8000, rows: 4, placeholder: label('placeholder'),
        onChange: (event) => setTask(event.target.value) }),
      notes.length ? h('details', { className: 'pr-auto-detail pr-auto-note-picker' },
        h('summary', null, label('scope') + ' · ' + label('selected', { n: ids.length })),
        h('div', { className: 'pr-auto-pick-tools' },
          h('span', null, label('choose')),
          h(PR.Button, { size: 'sm', variant: 'ghost', onClick: () => choose(null) }, label('selectRecent')),
          h(PR.Button, { size: 'sm', variant: 'ghost', onClick: () => choose([]) }, label('clear'))),
        h('div', { className: 'pr-auto-note-list' }, notes.map(({ id, note, suggestion, line }) => {
          const selected = ids.includes(id);
          return h('label', { key: id },
            h('input', { type: 'checkbox', checked: selected, disabled: !selected && ids.length >= 8,
              onChange: () => choose(selected ? ids.filter((value) => value !== id) : [...ids, id]) }),
            h('span', null, (line ? line + ' · ' : '') + (note || suggestion).slice(0, 140)));
        }))) : h('p', { className: 'pr-auto-helper' }, label('needNotes')),
      missing && config ? h('p', { className: 'pr-auto-helper' }, label(!config.hasApiKey ? 'modelMissing' :
        !config.hasWritingJudgeKey ? 'judgeMissing' : 'invalidModels')) : null,
      evidence.control(working || busy || !ids.length || missing),
      h('div', { className: 'pr-auto-start' },
        h('span', null, label('maxRounds') + ' · ' + options.maxRounds),
        h(PR.Button, { type: 'submit', variant: 'primary', icon: 'arrowRight',
          disabled: !history || !ids.length || !task.trim() || missing || busy || working }, label('start'))),
    ) : h('section', { className: 'pr-auto-result', 'aria-label': label('history') },
      h('p', { className: 'pr-auto-task-text' }, run.task),
      (run.rounds || []).map((round,index) => h(React.Fragment, {key:index},
        h(PR.UsageReport, {root,report:round.writer?.termReport,
          role:PR.lang==='en'?'Writer · Round '+(index+1):'第 '+(index+1)+' 轮 · 写作'}),
        h(PR.UsageReport, {root,report:round.reviewer?.termReport,
          role:PR.lang==='en'?'Reviewer · Round '+(index+1):'第 '+(index+1)+' 轮 · 独立审阅'}))),
      h('div', { className: 'pr-auto-progress', 'data-status': run.status },
        h('div', { className: 'pr-auto-title' },
          h('strong', { role: 'status' }, running ? label(run.phase) : label(run.status)),
          running && run.phase !== 'publishing' ? h(PR.Button, { size: 'sm', variant: 'ghost', onClick: stop, disabled: working }, label('stop')) : null),
        h('div', { className: 'pr-auto-metrics' },
          run.round ? h('span', null, label('round', { n: run.round, max: run.maxRounds })) : null,
          h('span', null, label('elapsed', { time: formatTime((run.endedAt || now) - run.startedAt) })),
          h('span', null, label('calls', { n: run.calls })),
        ),
        running ? h('p', null, run.role ? label(run.role) + ' · ' + run.models[run.role].model +
          (run.retrying ? label('retrying') : '') : label('waiting')) : null,
        run.status === 'ready' ? h('p', null, label('approval')) : null,
        !running && run.status !== 'ready' && run.candidate ? h('p', null, label('unpublished')) : null,
        run.detail ? h('p', { className: 'pr-auto-error-detail' }, run.detail) : null,
        run.review?.skipped?.map(({ id, reason }) => h('p', { key: id }, reason)),
        (run.summary || run.usage) ? h('div', { className: 'pr-auto-report' },
          run.summary ? h('p', null, run.summary) : null,
          run.usage ? h('span', null, label('usage', run.usage)) : null) : null,
      ),
      run.status === 'ready' ? h('div', { className: 'pr-auto-submitted' },
        run.review?.submitted?.map(({ id, file, line }) => {
          const entry = fx.annotationsOf(fctx).find((note) => note.id === id);
          return h('div', { key: id }, h('span', null, file + (line ? ':' + line : '')),
            entry?.status === 'replied' ? h(PR.Button, { size: 'sm', variant: 'ghost', icon: 'arrowRight',
              onClick: () => PR.annotations.openReview(fctx, id) }, label('submitted')) :
              entry?.status === 'applied' ? h('span', null, PR.tf('fx.aiStatusApplied')) : null);
        })) : null,
      h(AuthorGuidance, { run, fctx, learn: (seed) => setRuleSeed({ ...seed, fromGuidance: true, openedAt: Date.now() }) }),
      h(Chronology, { run }),
      h(StyleEvidence, { run }),
      h(ReviewCandidate, { run }),
      !running && run.status !== 'ready' ? h(PR.Button, { size: 'sm', onClick: () => newTask(run) }, label('retry')) : null,
    ),
  );
};

PR.cssParts.push([
  '.pr-auto-settings{margin-top:18px;padding-top:15px;border-top:1px solid var(--dsw-alias-border-l1)}',
  '.pr-auto-settings h2{font-size:1em;margin:0 0 6px}.pr-auto-settings p{font-size:.87em;margin:4px 0 12px;color:var(--dsw-alias-label-secondary)}',
  '.pr-auto-role-settings,.pr-auto-policy-settings{padding:10px 13px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 52%,transparent)}',
  '.pr-auto-role-settings{display:grid;gap:8px}.pr-auto-role-row{display:grid;grid-template-columns:minmax(66px,.42fr) minmax(95px,1fr) minmax(72px,.37fr);gap:8px;align-items:center}',
  '.pr-auto-judge-model{grid-column:span 2;font-size:.9em;font-weight:600}',
  '.pr-auto-view select,.pr-auto-settings select{min-width:0;max-width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:5px 8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:.89em}',
  '.pr-auto-policy-settings{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:9px;align-items:center;margin-top:10px}.pr-auto-policy-settings strong{font-size:.95em}.pr-auto-policy-settings p{margin-bottom:0}',
  '.pr-auto-view{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:12px;font-size:.92em;color:var(--dsw-alias-label-primary)}',
  '.pr-auto-lead,.pr-auto-progress,.pr-auto-task{padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:13px}',
  '.pr-auto-lead{background:linear-gradient(132deg,color-mix(in srgb,var(--pr-writing-accent) 13%,var(--dsw-alias-bg-base)),var(--dsw-alias-bg-layer-1))}',
  '.pr-auto-title,.pr-auto-history,.pr-auto-start,.pr-auto-issue-meta,.pr-auto-submitted>div{display:flex;align-items:center;justify-content:space-between;gap:8px}',
  '.pr-auto-lead p,.pr-auto-progress p,.pr-auto-helper{color:var(--dsw-alias-label-secondary);margin:6px 0 0;line-height:1.5;overflow-wrap:anywhere}',
  '.pr-auto-history{margin-top:10px}.pr-auto-history select{flex:1}.pr-auto-task{display:grid;gap:9px;background:var(--dsw-alias-bg-base)}',
  '.pr-auto-task>label{font-weight:620}.pr-auto-task textarea{resize:vertical;min-height:64px;max-height:230px;font:inherit}',
  '.pr-auto-start>span,.pr-auto-issue-meta>span,.pr-auto-metrics,.pr-auto-report>span{font-size:.88em;color:var(--dsw-alias-label-secondary)}',
  '.pr-auto-note-list{max-height:195px;overflow:auto;display:grid;gap:4px;padding:7px 0}.pr-auto-note-list label{display:flex;align-items:start;gap:7px;padding:4px;font-size:.9em;overflow-wrap:anywhere}',
  '.pr-auto-note-list input{accent-color:var(--dsw-alias-brand-primary);margin-top:.22em}.pr-auto-pick-tools{display:flex;align-items:center;gap:4px;flex-wrap:wrap;font-size:.86em;padding-top:6px}',
  '.pr-auto-result{display:grid;gap:9px}.pr-auto-task-text{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;padding:8px 3px;color:var(--dsw-alias-label-secondary)}',
  '.pr-auto-progress[data-status=running],.pr-auto-progress[data-status=ready]{background:color-mix(in srgb,var(--pr-writing-accent) 7%,var(--dsw-alias-bg-base))}',
  '.pr-auto-metrics{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:6px;font-variant-numeric:tabular-nums}',
  '.pr-auto-detail{border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:8px 10px;background:var(--dsw-alias-bg-base)}',
  '.pr-auto-detail summary{cursor:pointer;font-weight:590}.pr-auto-issues,.pr-auto-rounds,.pr-auto-candidates{list-style:none;padding:0;margin:4px 0 0}',
  '.pr-auto-guidance{padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:color-mix(in srgb,var(--pr-writing-accent) 8%,var(--dsw-alias-bg-base))}',
  '.pr-auto-guidance article{margin-top:8px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1);overflow-wrap:anywhere}.pr-auto-guidance small,.pr-auto-guidance p{color:var(--dsw-alias-label-secondary)}.pr-auto-guidance blockquote{margin:6px 0;padding-inline-start:8px;border-inline-start:2px solid var(--pr-writing-accent);white-space:pre-wrap}.pr-auto-guidance p{margin:6px 0;font-size:.9em}.pr-auto-guidance-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}',
  '.pr-auto-writing-rules select{background:var(--dsw-alias-bg-layer-1);color:inherit;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:5px 8px}.pr-auto-writing-rules label{display:flex;align-items:center;gap:5px;margin:6px 0}.pr-auto-writing-rules label,.pr-auto-writing-rules>p{color:var(--dsw-alias-label-secondary);font-size:.92em}.pr-auto-rule-check blockquote{border-left:2px solid var(--dsw-alias-brand-primary);margin:6px 0;padding-left:8px;overflow-wrap:anywhere}',
  '.pr-auto-writing-rules p{margin:6px 0;overflow-wrap:anywhere;white-space:pre-wrap}.pr-auto-writing-rules ul{margin:8px 0 0;padding:0;list-style:none}.pr-auto-writing-rules li{padding:9px 0;border-top:1px solid var(--dsw-alias-border-l1)}.pr-auto-writing-rules textarea{width:100%;box-sizing:border-box}.pr-auto-issues blockquote{margin:6px 0;padding-inline-start:8px;border-inline-start:2px solid var(--pr-writing-accent)}',
  '.pr-auto-detail li{padding:8px 0;overflow-wrap:anywhere}.pr-auto-detail li+li,.pr-auto-report,.pr-auto-submitted>div+div{border-top:1px solid var(--dsw-alias-border-l1)}',
  '.pr-auto-detail li p{margin:5px 0;color:var(--dsw-alias-label-secondary);font-size:.9em}.pr-auto-rounds li p>span{display:block;margin-top:3px}',
  '.pr-auto-issue-meta{margin-bottom:4px}.pr-auto-issue-meta [data-state=fixed]{color:var(--dsw-alias-state-success-primary)}',
  '.pr-auto-style p{margin:6px 0;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;font-size:.9em}.pr-auto-style details{padding:6px 0}.pr-auto-style details+details{border-top:1px solid var(--dsw-alias-border-l1)}.pr-auto-style ul{margin:3px 0;padding-left:14px}.pr-auto-style small{color:var(--dsw-alias-label-secondary)}',
  '.pr-auto-candidates pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:165px;overflow:auto;padding:6px;margin:3px 0 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);font-size:.85em}',
  '.pr-auto-report{margin-top:8px;padding-top:4px}.pr-auto-submitted{padding:0 8px}.pr-auto-progress p.pr-auto-error-detail{color:var(--dsw-alias-state-error-primary)}',
  '@container pr-settings (max-width:510px){.pr-auto-role-row{grid-template-columns:minmax(0,1fr) auto}.pr-auto-role-row>label{grid-column:1/-1}}',
].join('\n'));
