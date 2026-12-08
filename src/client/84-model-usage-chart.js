const hourLabel = new Intl.DateTimeFormat(undefined, { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayLabel = new Intl.DateTimeFormat(undefined, { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' });
const shortNumber = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

function pointPaths(points, baseY) {
  const segments = [];
  let segment = [];
  for (const point of [...points, null]) {
    if (point) segment.push(point);
    else if (segment.length) {
      segments.push(PR.buildMonotoneSpline(segment, baseY));
      segment = [];
    }
  }
  return { line: segments.map(({ line }) => line).join(' '), area: segments.map(({ area }) => area).join(' ') };
}

PR.ModelUsageTrend = function ModelUsageTrend({ trend, series, totals, combined, totalLabel, metric, currency, formatValue, title }) {
  const chart = React.useRef(null);
  const [width, setWidth] = React.useState(640);
  const [selected, setSelected] = React.useState(null);
  const [highlight, setHighlight] = React.useState(null);
  React.useLayoutEffect(() => {
    const node = chart.current;
    if (!node || typeof ResizeObserver !== 'function') return;
    const update = () => setWidth(Math.max(220, Math.round(node.clientWidth)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const shown = series.some(({ model }) => model === highlight) ? series.filter(({ model }) => model === highlight) : series;
  const peak = Math.max(0, ...shown.flatMap(({ values }) => values.map(({ value }) => value ?? 0)));
  const rawStep = (peak || (metric === 'tokens' ? 4 : .04)) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = [1, 2, 2.5, 5, 10].reduce((best, choice) =>
    Math.abs(choice * magnitude - rawStep) < Math.abs(best * magnitude - rawStep) ? choice : best, 1) * magnitude;
  const levels = Math.max(4, Math.ceil(peak / step));
  const unit = metric === 'tokens' ? shortNumber : new Intl.NumberFormat(undefined, {
    style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 8,
  });
  const labels = Array.from({ length: levels + 1 }, (_, i) => unit.format(step * i));
  const left = Math.max(34, Math.max(...labels.map((label) => label.length)) * 6 + 10);
  const right = width - 26;
  const height = 210;
  const bottom = height - 28;
  const top = 12;
  const divisor = Math.max(1, trend.count - 1);
  const x = (index) => trend.count === 1 ? (left + right) / 2 : left + index * (right - left) / divisor;
  const y = (value) => bottom - value * (bottom - top) / (step * levels);
  const hourly = trend.step === 3_600_000;
  const minInterval = Math.ceil(trend.count / Math.max(2, Math.floor((right - left) / 58)));
  const interval = (hourly ? [1, 2, 3, 4, 6, 12] : [1, 2, 3, 5, 7, 10, 15])
    .find((value) => value >= minInterval) || minInterval;
  const ticks = Array.from({ length: Math.ceil(trend.count / interval) }, (_, i) => i * interval);
  const time = (index) => trend.start + index * trend.step;
  const tooltipTitle = (index) => dayLabel.format(time(index)) + (hourly ? ' · ' + hourLabel.format(time(index)) + '–' +
    hourLabel.format(time(index) + trend.step) : '');
  const active = selected != null && selected < trend.count ? selected : null;
  const visibleRows = active == null || combined ? [] : shown.filter(({ values }) => values[active].row && values[active].value !== 0)
    .sort((a, b) => (b.values[active].value ?? -1) - (a.values[active].value ?? -1));
  const reading = (point) => point.row ? formatValue(point.row) : point.value == null ? '—' : formatValue();

  function movePointer(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = (event.clientX - bounds.left) * width / bounds.width;
    setSelected(Math.max(0, Math.min(trend.count - 1, Math.round((position - left) * divisor / (right - left)))));
  }

  return h(React.Fragment, null,
    h('div', { ref: chart, className: 'pr-usage-plot' },
      h('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': title,
        tabIndex: 0,
        onPointerMove: movePointer, onPointerLeave: () => setSelected(null), onBlur: () => setSelected(null),
        onKeyDown: (event) => {
          const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
          if (!direction) return;
          event.preventDefault();
          setSelected((current) => Math.min(trend.count - 1, Math.max(0, current == null ? 0 : current + direction)));
        },
      },
        labels.map((label, i) => h('g', { key: i },
          h('line', { className: 'pr-usage-grid', x1: left, x2: right, y1: y(i * step), y2: y(i * step) }),
          h('text', { x: left - 8, y: y(i * step), textAnchor: 'end', dominantBaseline: 'central' }, label))),
        ticks.map((index) => h('text', { key: index, x: x(index), y: height - 8, textAnchor: 'middle' },
          (hourly ? hourLabel : dayLabel).format(time(index)))),
        [...shown].reverse().map(({ model, color, values }) => {
          const points = values.map(({ value }, index) => value == null ? null : { x: x(index), y: y(value) });
          const { line, area } = pointPaths(points, bottom);
          return h('g', { key: model, style: { color } },
            h('path', { d: area, className: 'pr-usage-series-fill' }),
            h('path', { d: line, className: 'pr-usage-series-line' }),
            points.map((point, index) => point && !points[index - 1] && !points[index + 1] ?
              h('circle', { key: index, cx: point.x, cy: point.y, r: 3, fill: 'currentColor' }) : null),
          );
        }),
        active == null ? null : h('g', null,
          h('line', { className: 'pr-usage-crosshair', x1: x(active), x2: x(active), y1: top, y2: bottom }),
          shown.filter(({ values }) => values[active].value != null).map(({ model, color, values }) =>
            h('circle', { key: model, cx: x(active), cy: y(values[active].value), r: 4, fill: color, className: 'pr-usage-point' }))),
      ),
      active == null ? null : h('div', { className: 'pr-usage-tooltip', role: 'status',
        'data-align': x(active) > width / 2 ? 'left' : 'right', style: { '--pr-usage-tooltip-x': `${100 * x(active) / width}%` } },
        h('div', { className: 'pr-usage-tooltip-time' }, tooltipTitle(active)),
        h('div', { className: 'pr-usage-tooltip-total' }, h('span', null, totalLabel), h('strong', null, reading(totals[active]))),
        visibleRows.map(({ model, color, values }) => h('div', { key: model, className: 'pr-usage-tooltip-model' },
          h('span', { className: 'pr-usage-color', style: { '--pr-usage-color': color } }),
          h('span', { title: model }, model),
          h('b', null, reading(values[active]))))),
    ),
    combined ? null : h('div', { className: 'pr-usage-legend' }, series.map(({ model, color }) => h('button', {
      key: model, type: 'button', title: model, 'aria-pressed': highlight === model,
      onClick: () => setHighlight((current) => current === model ? null : model),
    }, h('span', { className: 'pr-usage-color', style: { '--pr-usage-color': color } }), model))),
  );
};
