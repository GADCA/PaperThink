PR.registerLocaleDict({
  'modelUsage.title': '模型用量',
  'modelUsage.deepseek': 'DeepSeek 官方',
  'modelUsage.dmx': 'DMXAPI 国内站',
  'modelUsage.today': '今日',
  'modelUsage.week': '近 7 天',
  'modelUsage.month': '近 30 天',
  'modelUsage.refresh': '刷新',
  'modelUsage.balance': '账户余额',
  'modelUsage.spend': '费用',
  'modelUsage.estimate': '估算费用',
  'modelUsage.tokenMetric': 'Token 用量',
  'modelUsage.costMetric': '计费金额',
  'modelUsage.trend': '用量趋势',
  'modelUsage.breakdown': '模型明细',
  'modelUsage.metric': '统计指标',
  'modelUsage.connections': '用量账户',
  'modelUsage.openConnection': '前往模型连接',
  'modelUsage.connected': '已配置',
  'modelUsage.unconnected': '待配置',
  'modelUsage.unplaced': '部分记录缺少时段，已计入下方明细。',
  'modelUsage.estimateTrend': '曲线显示估算上限，悬停可查看费用区间。',
  'modelUsage.noTrend': '该时段暂无可绘制的用量。',
  'modelUsage.chartLimit': '曲线优先显示当前指标排名靠前的 8 个模型。',
  'modelUsage.combined': '合并显示',
  'modelUsage.periodTotal': '时段合计',
  'modelUsage.updating': '正在更新',
  'modelUsage.cachedError': '更新失败，已保留上次查询的用量。',
  'modelUsage.model': '模型',
  'modelUsage.input': '输入 Token',
  'modelUsage.output': '输出 Token',
  'modelUsage.tokens': '总 Token',
  'modelUsage.empty': '该时段没有用量记录。',
  'modelUsage.sourceDeepseek': '用量来自 PaperThink 发出的请求。费用按官方缓存和时段费率估算，费率无法确定时显示区间。统计按北京时间。',
  'modelUsage.sourceDmx': '用量来自 DMXAPI 国内站账户的消费日志，包含该账户下各令牌的调用。统计按北京时间。',
  'modelUsage.startedAt': '本机从 {date} 开始记录。',
  'modelUsage.noHistory': '本机将在下一次调用 DeepSeek 官方模型时开始记录。',
  'modelUsage.deepseekKey': '可以在这里添加 DeepSeek 官方 API Key，用于查询余额。',
  'modelUsage.deepseekToken': 'DeepSeek 官方 API Key',
  'modelUsage.dmxHelp': '在 DMXAPI 国内站的「安全与访问」创建系统访问令牌，授予个人资料、钱包和用量的查看权限。用户 ID 可在个人资料中找到。',
  'modelUsage.dmxUser': '用户 ID',
  'modelUsage.dmxToken': '系统访问令牌',
  'modelUsage.connect': '连接账户',
  'modelUsage.edit': '更换连接',
  'modelUsage.remove': '移除连接',
  'modelUsage.balanceError': '余额查询失败。',
  'modelUsage.usageError': '用量查询失败。',
  'modelUsage.genericError': '暂时无法连接，请稍后刷新。',
  'modelUsage.USAGE_BAD_AUTH': '请检查填写的账户凭据。',
  'modelUsage.USAGE_DMX_PERMISSION': '请检查系统令牌、用户 ID 及查看权限。',
  'modelUsage.USAGE_TIMEOUT': '查询超时。',
  'modelUsage.USAGE_LEDGER': '本机用量记录无法读取。',
  'modelUsage.partial': '已显示当前取回的记录。可以切换到较短时段查看。',
  'modelUsage.incomplete': '部分请求缺少 Token 或费用数据，带 * 的数值仅汇总已知数据。',
  'modelUsage.range': '统计时段',
}, {
  'modelUsage.title': 'Model usage',
  'modelUsage.deepseek': 'DeepSeek official',
  'modelUsage.dmx': 'DMXAPI China',
  'modelUsage.today': 'Today',
  'modelUsage.week': 'Last 7 days',
  'modelUsage.month': 'Last 30 days',
  'modelUsage.refresh': 'Refresh',
  'modelUsage.balance': 'Account balance',
  'modelUsage.spend': 'Cost',
  'modelUsage.estimate': 'Estimated cost',
  'modelUsage.tokenMetric': 'Token usage',
  'modelUsage.costMetric': 'Cost',
  'modelUsage.trend': 'Usage trend',
  'modelUsage.breakdown': 'Model breakdown',
  'modelUsage.metric': 'Metric',
  'modelUsage.connections': 'Billing accounts',
  'modelUsage.openConnection': 'Open model connection',
  'modelUsage.connected': 'Configured',
  'modelUsage.unconnected': 'Setup required',
  'modelUsage.unplaced': 'Some records have no time bucket. They are included in the breakdown.',
  'modelUsage.estimateTrend': 'The line uses the upper estimate. Hover to see the estimated range.',
  'modelUsage.noTrend': 'No chartable usage for this period.',
  'modelUsage.chartLimit': 'The chart shows up to 8 models ranked by the selected metric.',
  'modelUsage.combined': 'Combine models',
  'modelUsage.periodTotal': 'Period total',
  'modelUsage.updating': 'Updating',
  'modelUsage.cachedError': 'Could not refresh. Showing the last saved usage.',
  'modelUsage.model': 'Model',
  'modelUsage.input': 'Input tokens',
  'modelUsage.output': 'Output tokens',
  'modelUsage.tokens': 'Total tokens',
  'modelUsage.empty': 'No usage records for this period.',
  'modelUsage.sourceDeepseek': 'Usage comes from PaperThink requests. Costs are estimated from official cache and time-of-day rates, with a range when the applicable rate is uncertain. Periods use Beijing time.',
  'modelUsage.sourceDmx': 'Usage comes from the DMXAPI China account logs and includes requests made with any key on that account. Periods use Beijing time.',
  'modelUsage.startedAt': 'Local recording began on {date}.',
  'modelUsage.noHistory': 'Local recording starts with the next request to an official DeepSeek model.',
  'modelUsage.deepseekKey': 'Add an official DeepSeek API key here to fetch your balance.',
  'modelUsage.deepseekToken': 'Official DeepSeek API key',
  'modelUsage.dmxHelp': 'Create a system access token in Security and access on DMXAPI China. Grant view access for profile, wallet, and usage. Find the user ID in your profile.',
  'modelUsage.dmxUser': 'User ID',
  'modelUsage.dmxToken': 'System access token',
  'modelUsage.connect': 'Connect account',
  'modelUsage.edit': 'Change connection',
  'modelUsage.remove': 'Remove connection',
  'modelUsage.balanceError': 'Could not fetch the balance.',
  'modelUsage.usageError': 'Could not fetch usage.',
  'modelUsage.genericError': 'Could not connect. Try refreshing.',
  'modelUsage.USAGE_BAD_AUTH': 'Check the account credentials you entered.',
  'modelUsage.USAGE_DMX_PERMISSION': 'Check the system token, user ID, and view permissions.',
  'modelUsage.USAGE_TIMEOUT': 'The query timed out.',
  'modelUsage.USAGE_LEDGER': 'The local usage records could not be read.',
  'modelUsage.partial': 'Showing the records retrieved so far. Use a shorter period to view more specific totals.',
  'modelUsage.incomplete': 'Some requests are missing token or cost details. Values marked * sum the available data.',
  'modelUsage.range': 'Usage period',
});


const usageText = (key, values) => PR.t('modelUsage.' + key, values);
const countFormat = new Intl.NumberFormat();
const periods = [[1, 'today'], [7, 'week'], [30, 'month']];
const metrics = [['tokens', 'tokenMetric'], ['cost', 'costMetric']];
const providers = ['dmx', 'deepseek'];
const providerName = { dmx: 'DMXAPI', deepseek: 'DeepSeek' };

function usageErrorMessage(code) {
  if (!code) return '';
  if (/^USAGE_HTTP_\d{3}$/.test(code)) return ' (HTTP ' + code.slice(-3) + ')';
  const message = usageText(code);
  return ' ' + (message === 'modelUsage.' + code ? usageText('genericError') : message);
}

function usageMoney(currency, digits = 6) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: digits });
}

function tokens(row) {
  return row.input + row.output;
}

function costText(row, money) {
  if (row.requests && row.costsMissing === row.requests) return '—';
  const low = money.format(row.min);
  const high = money.format(row.max);
  return (low === high ? low : low + '–' + high) + (row.costsMissing ? '*' : '');
}

function tokenText(row, value = tokens(row)) {
  if (row.requests && row.tokensMissing === row.requests && !value) return '—';
  return countFormat.format(value) + (row.tokensMissing ? '*' : '');
}

function metricValue(row, metric) {
  if (metric === 'cost') return row.requests && row.costsMissing === row.requests ? null : row.max;
  const count = tokens(row);
  return row.requests && row.tokensMissing === row.requests && !count ? null : count;
}

function segment(items, active, select, label) {
  return h('div', { className: 'pr-usage-segment', role: 'group', 'aria-label': usageText(label) },
    items.map(([value, text]) => h('button', { key: value, type: 'button', 'aria-pressed': active === value,
      onClick: () => select(value) }, usageText(text))));
}

function useBillingConnections() {
  const [status, setStatus] = React.useState(null);
  const [failed, setFailed] = React.useState(false);
  const [revision, refresh] = React.useReducer((n) => n + 1, 0);
  React.useEffect(() => {
    const controller = new AbortController();
    PR.api.call('getModelUsageConnections', {}, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) { setStatus(value); setFailed(false); }
    }, () => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [revision]);
  return { status, failed, refresh };
}

PR.ModelUsageConnections = function ModelUsageConnections({ initialProvider }) {
  const disclosure = React.useRef(null);
  const { status, failed, refresh } = useBillingConnections();
  const [provider, setProvider] = React.useState(initialProvider);
  const [editing, setEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const selected = provider || status?.preferred || 'dmx';
  const account = status?.[selected];
  const dmx = selected === 'dmx';
  React.useEffect(() => {
    if (initialProvider) {
      disclosure.current.open = true;
      disclosure.current.scrollIntoView?.({ block: 'nearest' });
    }
  }, [initialProvider]);

  async function connect(params) {
    setSaving(true);
    setError('');
    try {
      await PR.api.call('saveModelUsageConnection', { provider: selected, ...params });
      setEditing(false);
      refresh();
    } catch (err) {
      setError(usageErrorMessage(err.code) || usageText('genericError'));
    } finally {
      setSaving(false);
    }
  }

  return h('details', { className: 'pr-billing-connections', ref: disclosure },
    h('summary', null, usageText('connections')),
    h('div', { className: 'pr-billing-content' },
      h('div', { className: 'pr-billing-toolbar' },
        segment(providers.map((id) => [id, id]), selected,
          (id) => { if (!saving) { setProvider(id); setEditing(false); setError(''); } }, 'connections'),
        account ? h('span', { className: 'pr-billing-status', 'data-configured': String(account.configured) },
          usageText(account.configured ? 'connected' : 'unconnected')) : null,
      ),
      (!account && !failed) ? h('div', { role: 'status' }, h(PR.Spinner, { size: 16 })) : null,
      failed ? h('div', { className: 'pr-billing-toolbar', role: 'status' }, usageText('genericError'),
        h(PR.Button, { size: 'sm', onClick: refresh }, usageText('refresh'))) : null,
      account && (!account.configured || editing) ? h('form', { key: selected,
        className: PR.util.cls('pr-billing-form', !dmx && 'pr-billing-form-single'),
        onSubmit: (event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          connect({ userId: fields.get('userId'), token: fields.get('token') });
        } },
        h('p', { className: 'pr-settings-help' }, usageText(dmx ? 'dmxHelp' : 'deepseekKey')),
        dmx ? h('label', null, usageText('dmxUser'), h('input', { className: 'prfx-input', name: 'userId', inputMode: 'numeric', required: true })) : null,
        h('label', null, usageText(dmx ? 'dmxToken' : 'deepseekToken'),
          h('input', { className: 'prfx-input', name: 'token', type: 'password', autoComplete: 'off', required: true })),
        h(PR.Button, { type: 'submit', size: 'sm', disabled: saving }, usageText('connect')),
      ) : null,
      account?.configured && !editing ? h('div', { className: 'pr-billing-toolbar' },
        h(PR.Button, { size: 'sm', disabled: saving, onClick: () => setEditing(true) }, usageText('edit')),
        account.stored ? h(PR.Button, { size: 'sm', disabled: saving, onClick: () => connect({ clear: true }) }, usageText('remove')) : null,
      ) : null,
      error ? h('p', { className: 'prfx-err', role: 'alert' }, error) : null,
    ),
  );
};

function chartSeries(report, order, metric) {
  const trend = report?.trend;
  if (!trend?.buckets.length) return { series: [], totals: [] };
  const byModel = new Map();
  const byTime = new Map();
  const usageFields = ['requests', 'input', 'output', 'tokensMissing', 'costsMissing', 'min', 'max'];
  let earliest = trend.count;
  for (const row of trend.buckets) {
    if (!byModel.has(row.model)) byModel.set(row.model, new Map());
    byModel.get(row.model).set(row.index, row);
    if (!byTime.has(row.index)) byTime.set(row.index, { ...row });
    else for (const field of usageFields) byTime.get(row.index)[field] += row[field];
    earliest = Math.min(earliest, row.index);
  }
  const startedAt = report.startedAt == null ? 0 : Math.max(0, Math.floor((report.startedAt - trend.start) / trend.step));
  const firstIndex = Math.max(startedAt, report.partial || trend.unplaced ? earliest : 0);
  const valuesFor = (buckets) => Array.from({ length: trend.count }, (_, index) => {
    const row = buckets.get(index);
    return { row, value: row ? metricValue(row, metric) : index < firstIndex ? null : 0 };
  });
  const series = order.filter(({ model }) => byModel.has(model)).map(({ model }) => ({
    model, values: valuesFor(byModel.get(model)),
  })).filter(({ values }) => values.some(({ row, value }) => row && value != null));
  return { series, totals: valuesFor(byTime) };
}

function ModelUsageTable({ rows, money, estimate, metric, colorFor }) {
  const columns = [['model', usageText('model')], ['input', usageText('input')], ['output', usageText('output')],
    ['tokens', usageText('tokens')], ['cost', usageText(estimate ? 'estimate' : 'spend')]];
  return h('section', { className: 'pr-usage-details' },
    h('h2', null, usageText('breakdown')),
    h('div', { className: 'pr-usage-table' }, h('table', { 'aria-label': usageText('breakdown') },
      h('thead', null, h('tr', null, columns.map(([id, label]) => h('th', {
        key: id, scope: 'col', 'aria-sort': id === metric ? 'descending' : undefined,
      }, label)))),
      h('tbody', null, rows.map((row) => h('tr', { key: row.model },
        h('th', { scope: 'row' }, h('span', { className: 'pr-usage-color', style: { '--pr-usage-color': colorFor(row.model) } }), row.model),
        h('td', null, tokenText(row, row.input)),
        h('td', null, tokenText(row, row.output)),
        h('td', { 'data-metric': metric === 'tokens' ? '' : undefined }, tokenText(row)),
        h('td', { 'data-metric': metric === 'cost' ? '' : undefined }, costText(row, money)),
      ))),
    )),
  );
}

function useUsageReport(provider, days) {
  const [revision, refresh] = React.useReducer((n) => n + 1, 0);
  const lastManual = React.useRef(0);
  const [result, setResult] = React.useState(null);
  const key = `${provider}/${days}`;
  React.useEffect(() => {
    if (!provider) return;
    const controller = new AbortController();
    const request = (mode) => PR.api.call('getModelUsage', { provider, days, mode }, { signal: controller.signal, timeout: 55_000 });
    let timer;
    const show = (loading, report, error) => {
      if (!controller.signal.aborted) setResult((previous) => ({ provider, key, loading, error,
        report: report || (previous?.key === key ? previous.report : null) }));
    };
    const schedule = (time) => {
      timer = setTimeout(() => load(false), Math.max(250, time - Date.now()));
    };
    async function load(force) {
      show(true);
      try {
        const cached = await request('cache');
        if (controller.signal.aborted) return;
        const loading = force || !cached.cache?.fresh;
        show(loading, cached);
        const report = loading ? await request(force ? 'refresh' : 'auto') : cached;
        if (controller.signal.aborted) return;
        show(false, report);
        if (report.cache?.expiresAt != null) schedule(report.cache.fresh ? report.cache.expiresAt : Date.now() + 60_000);
      } catch (error) {
        if (controller.signal.aborted) return;
        show(false, null, error.code || 'USAGE_NETWORK');
        schedule(Date.now() + 60_000);
      }
    }
    const force = lastManual.current !== revision;
    lastManual.current = revision;
    load(force);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [provider, days, key, revision]);
  return { current: result?.key === key ? result : null, previous: result?.provider === provider ? result?.report : null, refresh };
}

PR.ModelUsageSettings = function ModelUsageSettings({ onConfigure, combined, onCombinedChange }) {
  const { status, failed, refresh: refreshConnections } = useBillingConnections();
  const [selection, setProvider] = React.useState(null);
  const [days, setDays] = React.useState(1);
  const [metric, setMetric] = React.useState('tokens');
  const provider = selection || status?.preferred || (failed ? 'deepseek' : null);
  const { current, previous, refresh: refreshReport } = useUsageReport(provider, days);
  const report = current?.report;
  const balances = report?.balances?.length ? report.balances : previous?.balances;
  const estimate = provider === 'deepseek';
  const money = usageMoney(report?.currency || 'CNY');
  const summary = report?.summary;
  const models = report?.models || [];
  const order = [...models].sort((a, b) =>
    (metricValue(b, metric) ?? -1) - (metricValue(a, metric) ?? -1) || a.model.localeCompare(b.model));
  const { series, totals } = chartSeries(report, order, metric);
  const separate = series.slice(0, 8).map((line, index) => ({ ...line, color: `var(--pr-usage-c${index})` }));
  const colors = new Map(separate.map(({ model, color }) => [model, color]));
  const colorFor = (model) => colors.get(model) || 'var(--dsw-alias-label-secondary)';
  const trendSeries = combined && separate.length ?
    [{ model: usageText('periodTotal'), color: 'var(--dsw-alias-brand-primary)', values: totals }] : separate;
  const accountMissing = report && !report.configured;
  const reportError = current?.error || report?.usageError;

  const source = estimate ? usageText('sourceDeepseek') + ' ' + (report?.startedAt ?
    usageText('startedAt', { date: new Intl.DateTimeFormat(undefined, { timeZone: 'Asia/Shanghai', dateStyle: 'medium' }).format(report.startedAt) }) :
    usageText('noHistory')) : usageText('sourceDmx');
  const costLabel = usageText(estimate ? 'estimate' : 'spend');

  return h('div', { className: 'pr-model-usage' },
    h('section', { className: 'pr-usage-overview', 'aria-label': usageText('title') },
      h('div', { className: 'pr-usage-balance' },
        h('div', { className: 'pr-usage-balance-head' },
          h('span', null, usageText('balance')),
          h(PR.IconButton, { size: 'sm', icon: 'info', title: usageText('title'), hintDetail: source }),
        ),
        h('strong', { title: balances?.map(({ currency, amount }) => usageMoney(currency).format(amount)).join(' · ') },
          balances?.map(({ currency, amount }) => usageMoney(currency, 2).format(amount)).join(' · ') || '—'),
        report?.balanceError ? h('p', { className: 'pr-usage-note', role: 'status' },
          usageText('balanceError') + usageErrorMessage(report.balanceError)) : null,
      ),
      h('div', { className: 'pr-usage-overview-side' },
        h('div', { className: 'pr-usage-toolbar' },
          h('select', { className: 'pr-select pr-select-sm', value: provider || '', 'aria-label': usageText('connections'),
            disabled: !provider, onChange: (event) => setProvider(event.target.value) },
          !provider ? h('option', { value: '' }, '…') : null,
          providers.map((id) => h('option', { key: id, value: id }, providerName[id]))),
          current?.loading && summary ? h('span', { className: 'pr-usage-note', role: 'status' }, usageText('updating')) : null,
          h(PR.IconButton, { size: 'sm', icon: 'reload', title: usageText('refresh'), disabled: !current || current.loading,
            onClick: () => { if (failed) refreshConnections(); refreshReport(); } }),
        ),
        h('dl', { className: 'pr-usage-totals' },
          h('div', null, h('dt', null, usageText('tokens')), h('dd', null, summary ? tokenText(summary) : '—')),
          h('div', null, h('dt', null, costLabel), h('dd', null, summary ? costText(summary, money) : '—')),
        ),
      ),
    ),
    h('section', { className: 'pr-usage-trend' },
      h('div', { className: 'pr-usage-trend-head' },
        h('div', { className: 'pr-usage-trend-label' }, h('h2', null, usageText('trend')),
          h('label', { className: 'pr-usage-combine' }, h('input', { type: 'checkbox', checked: combined,
            onChange: (event) => onCombinedChange(event.target.checked) }), usageText('combined'))),
        h('div', { className: 'pr-usage-controls' }, segment(periods, days, setDays, 'range'), segment(metrics, metric, setMetric, 'metric')),
      ),
      !current || (current.loading && !summary) ? h('div', { className: 'pr-usage-empty', role: 'status' }, h(PR.Spinner, { size: 16 }), PR.tf('fx.loading')) :
        reportError && !summary ? h('div', { className: 'pr-usage-empty', role: 'status' },
          usageText('usageError') + usageErrorMessage(reportError)) :
        trendSeries.length ? h(PR.ModelUsageTrend, { key: [provider, days, metric, combined].join('/'), trend: report.trend, series: trendSeries,
          totals, combined, totalLabel: usageText('periodTotal'), metric,
          currency: report.currency, title: usageText(metric === 'cost' ? 'costMetric' : 'tokenMetric'),
          formatValue: (row) => row ? metric === 'tokens' ? tokenText(row) : costText(row, money) :
            metric === 'tokens' ? '0' : money.format(0) }) :
        h('div', { className: 'pr-usage-empty' }, usageText(accountMissing && !summary ? 'unconnected' :
          summary?.requests ? 'noTrend' : 'empty')),
      accountMissing ? h('div', { className: 'pr-usage-setup' },
        h(PR.Button, { size: 'sm', onClick: () => onConfigure(provider) }, usageText('openConnection'))) : null,
      series.length && estimate && metric === 'cost' ? h('p', { className: 'pr-usage-note' }, usageText('estimateTrend')) : null,
      !combined && series.length > 8 ? h('p', { className: 'pr-usage-note' }, usageText('chartLimit')) : null,
      report?.trend?.unplaced ? h('p', { className: 'pr-usage-note' }, usageText('unplaced')) : null,
    ),
    order.length ? h(ModelUsageTable, { rows: order, money, estimate, metric, colorFor }) : null,
    reportError && summary ? h('p', { className: 'pr-usage-note', role: 'status' }, usageText('cachedError')) : null,
    summary?.costsMissing || summary?.tokensMissing ? h('p', { className: 'pr-usage-note' }, usageText('incomplete')) : null,
    report?.partial ? h('p', { className: 'pr-usage-note' }, usageText('partial')) : null,
  );
};

PR.cssParts.push(`
.pr-model-usage{
  --pr-usage-c0:#147fba;--pr-usage-c1:#4162e0;--pr-usage-c2:#138268;--pr-usage-c3:#a35bc6;
  --pr-usage-c4:#b26c26;--pr-usage-c5:#cb527c;--pr-usage-c6:#517e97;--pr-usage-c7:#73751d;
  display:grid;gap:14px;min-width:0;font-variant-numeric:tabular-nums;
}
body[data-ds-dark-theme] .pr-model-usage{
  --pr-usage-c0:#53c5ed;--pr-usage-c1:#899dff;--pr-usage-c2:#53d2aa;--pr-usage-c3:#da9ef5;
  --pr-usage-c4:#f4b069;--pr-usage-c5:#f584ab;--pr-usage-c6:#8ab4d0;--pr-usage-c7:#d2d06b;
}
.pr-model-usage h2,.pr-model-usage p,.pr-model-usage dl,.pr-model-usage dd,.pr-billing-content p{margin:0}
.pr-usage-overview,.pr-usage-trend,.pr-usage-details{
  border:1px solid color-mix(in srgb,var(--dsw-alias-border-l2) 80%,transparent);
  border-radius:15px;min-width:0;
}
.pr-usage-overview{
  display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;padding:15px 17px;
  background:linear-gradient(114deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,var(--dsw-alias-bg-layer-1) 75%),
    color-mix(in srgb,var(--dsw-alias-bg-layer-1) 70%,transparent));
}
.pr-usage-balance{align-self:center;min-width:0}
.pr-usage-balance-head,.pr-usage-toolbar,.pr-usage-controls,.pr-usage-trend-head,.pr-billing-toolbar{
  display:flex;align-items:center;gap:7px;flex-wrap:wrap;
}
.pr-usage-balance-head,.pr-usage-totals dt{font-size:.82em;color:var(--dsw-alias-label-secondary)}
.pr-usage-balance-head .pr-btn{min-height:22px;min-width:22px;padding:2px}
.pr-usage-balance>strong{display:block;font-size:clamp(28px,2.6em,42px);font-weight:740;line-height:1.13;letter-spacing:-.035em;overflow-wrap:anywhere}
.pr-usage-overview-side{display:grid;justify-items:end;gap:9px;align-content:space-between}
.pr-usage-toolbar .pr-select{font-weight:600}
.pr-usage-totals{display:flex;flex-wrap:wrap;gap:12px;justify-content:flex-end;text-align:right}
.pr-usage-totals>div{border-inline-start:1px solid var(--dsw-alias-border-l2);padding-inline-start:12px;min-width:0}
.pr-usage-totals dd{font-size:1em;font-weight:670;overflow-wrap:anywhere}
.pr-usage-trend,.pr-usage-details{background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 83%,transparent);overflow:hidden}
.pr-usage-trend-head{justify-content:space-between;padding:12px 14px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-usage-trend-label{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.pr-usage-combine{display:inline-flex;gap:5px;align-items:center;font-size:.78em;color:var(--dsw-alias-label-secondary);user-select:none;cursor:pointer}
.pr-usage-combine input{margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.pr-usage-controls{margin-inline-start:auto;justify-content:flex-end}
.pr-usage-segment{display:inline-flex;gap:2px;max-width:100%;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 80%,transparent)}
.pr-usage-segment button{border:1px solid transparent;border-radius:6px;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:.76em;padding:4px 7px;white-space:nowrap;cursor:pointer}
.pr-usage-segment button:hover{color:var(--dsw-alias-label-primary)}
.pr-usage-segment button[aria-pressed=true]{background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l1);font-weight:660}
.pr-usage-empty{display:flex;align-items:center;justify-content:center;min-height:138px;padding:6px 12px;gap:8px;color:var(--dsw-alias-label-secondary);font-size:.85em;text-align:center}
.pr-usage-setup{text-align:center;margin:0 0 15px}
.pr-usage-note{font-size:.76em;color:var(--dsw-alias-label-secondary)}
.pr-usage-trend>.pr-usage-note{padding:0 14px 9px}
.pr-usage-plot{position:relative;margin:9px 5px 0;min-width:0}
.pr-usage-plot svg{display:block;width:100%;height:auto}
.pr-usage-plot svg:focus-visible{outline:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent);outline-offset:-1px;border-radius:7px}
.pr-usage-plot svg text{fill:var(--dsw-alias-label-secondary);font:11px var(--pr-sans);font-variant-numeric:tabular-nums}
.pr-usage-grid{stroke:var(--dsw-alias-border-l2);stroke-width:1;opacity:.66}
.pr-usage-series-fill{fill:currentColor;fill-opacity:.11}
.pr-usage-series-line{stroke:currentColor;stroke-width:2;stroke-linecap:round;fill:none}
.pr-usage-crosshair{stroke:var(--dsw-alias-label-secondary);stroke-dasharray:3 3;opacity:.56}
.pr-usage-point{stroke:var(--dsw-alias-bg-overlay);stroke-width:1.5}
.pr-usage-tooltip{pointer-events:none;position:absolute;z-index:2;left:calc(var(--pr-usage-tooltip-x) + 10px);top:4px;max-width:min(260px,50%);padding:7px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-overlay);box-shadow:0 4px 14px #0002;font-size:.72em;line-height:1.5}
.pr-usage-tooltip[data-align=left]{left:auto;right:calc(100% - var(--pr-usage-tooltip-x) + 10px)}
.pr-usage-tooltip-time{color:var(--dsw-alias-label-secondary);font-weight:580}
.pr-usage-tooltip-total{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding-block:3px;color:var(--dsw-alias-label-primary);white-space:nowrap}
.pr-usage-tooltip-total strong{font-size:1.43em;line-height:1.35;font-variant-numeric:tabular-nums;color:var(--dsw-alias-brand-primary)}
.pr-usage-tooltip-total:has(+.pr-usage-tooltip-model){margin-bottom:4px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-usage-tooltip-model{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:5px}
.pr-usage-tooltip-model>span:nth-child(2){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-usage-color{display:inline-block;vertical-align:middle;width:8px;height:8px;border-radius:3px;background:var(--pr-usage-color);flex:none}
.pr-usage-legend{display:flex;justify-content:center;gap:5px;flex-wrap:wrap;padding:0 10px 10px}
.pr-usage-legend button{display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:100%;overflow-wrap:anywhere;text-align:left;font:inherit;font-size:.73em;color:var(--dsw-alias-label-secondary);padding:3px 6px;border:1px solid transparent;border-radius:6px;background:transparent;cursor:pointer}
.pr-usage-legend button:hover,.pr-usage-legend button[aria-pressed=true]{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}
.pr-usage-details h2{padding:11px 14px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-usage-table{overflow-x:auto}
.pr-usage-table table{width:100%;border-collapse:collapse;font-size:.82em}
.pr-usage-table th,.pr-usage-table td{text-align:right;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pr-usage-table thead th{white-space:nowrap;background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 62%,transparent);font-weight:640}
.pr-usage-table th:first-child{text-align:left;overflow-wrap:anywhere}
.pr-usage-table tbody th{font-weight:560;min-width:145px}
.pr-usage-table tbody th .pr-usage-color{margin-inline-end:7px}
.pr-usage-table tr:last-child td,.pr-usage-table tbody tr:last-child th{border-bottom:0}
.pr-usage-table [aria-sort],.pr-usage-table [data-metric]{color:var(--dsw-alias-brand-primary);font-weight:650}
.pr-billing-connections{padding-block:10px;border-block:1px solid var(--dsw-alias-border-l1);min-width:0}
.pr-billing-connections summary{padding:3px 0;cursor:pointer;font-weight:650}
.pr-billing-content{display:grid;gap:9px;padding:7px 0 0}
.pr-billing-status{font-size:.78em;color:var(--dsw-alias-label-secondary)}
.pr-billing-status[data-configured=true]{color:var(--dsw-alias-state-success-primary)}
.pr-billing-form{display:grid;align-items:end;gap:8px;grid-template-columns:minmax(80px,.7fr) minmax(130px,1fr) auto}
.pr-billing-form-single{grid-template-columns:minmax(130px,1fr) auto}
.pr-billing-form p{grid-column:1/-1}
.pr-billing-form label{display:grid;min-width:0;gap:5px;font-size:.85em}
@container pr-settings (max-width:610px){
  .pr-usage-overview{grid-template-columns:1fr;gap:8px}
  .pr-usage-overview-side{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px}
  .pr-usage-controls{margin-inline-start:0;justify-content:flex-start}
  .pr-usage-totals{text-align:left;justify-content:flex-start}
  .pr-billing-form{grid-template-columns:minmax(0,1fr)}
}
`);

