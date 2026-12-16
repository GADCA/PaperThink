/**
 * PaperThink feature — foreground-only writing/reviewing time statistics +
 * minimalist 52-week blue activity heatmap (modeled on the user's clean stats card).
 *
 * - The Home page opens a separate statistics dialog via `PR.stats.open`.
 * - The stats overlay also mounts the foreground usage tracker.
 */
(function () {
  'use strict';

  var fx = PR.fx;
  PR.features = PR.features || {};

  var FLUSH_INTERVAL_SECONDS = 30;
  var MAX_HEARTBEAT_SECONDS = 300;
  var IDLE_LIMIT_MS = 5 * 60 * 1000; /* 5 min without interaction pauses counting */
  var SPLIT_SCREEN_GRACE_MS = 2 * 60 * 1000; /* allow split-screen reading while visible & recently active */

  var state = {
    data: null,
    readError: false,
    fetchPromise: null,
    writeRevision: 0,
    pendingUsage: new Map(),
    sendingUsage: [],
    flushPromise: null,
    modalOpen: false,
    modalTrigger: null,
  };

  function emitStats() {
    fx.emit('usage-stats', null);
  }

  function localDateKey(date) {
    var d = date || new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function fetchStats() {
    if (!PR.api || typeof PR.api.call !== 'function') return Promise.resolve(null);
    if (state.fetchPromise) return state.fetchPromise;
    let revision;
    state.readError = false;
    state.fetchPromise = Promise.resolve(state.flushPromise)
      .then(function () {
        revision = state.writeRevision;
        return PR.api.call('getUsageStats', {});
      })
      .then(function (data) {
        if (!data?.today) throw new Error('Missing usage statistics');
        if (revision === state.writeRevision) state.data = data;
        return data;
      })
      .catch(function () {
        state.readError = true;
        return null;
      })
      .finally(function () {
        state.fetchPromise = null;
        emitStats();
      });
    emitStats();
    return state.fetchPromise;
  }

  function addPendingUsage(bucket) {
    const key = JSON.stringify([bucket.dateKey, bucket.hour, bucket.projectRoot, bucket.mode, bucket.paperId]);
    const previous = state.pendingUsage.get(key);
    state.pendingUsage.set(key, { ...bucket, seconds: (previous?.seconds || 0) + bucket.seconds });
  }

  function pendingUsageSeconds() {
    return Array.from(state.pendingUsage.values()).reduce((total, bucket) => total + bucket.seconds, 0);
  }

  function flushPending(useKeepalive) {
    if (!state.pendingUsage.size || !PR.api || typeof PR.api.call !== 'function') return Promise.resolve(null);
    if (!useKeepalive && state.flushPromise) return state.flushPromise;
    const batch = Array.from(state.pendingUsage.values());
    state.pendingUsage.clear();
    const timeBuckets = [];
    for (const bucket of batch) {
      for (let left = bucket.seconds; left > 0; left -= MAX_HEARTBEAT_SECONDS) {
        timeBuckets.push({ ...bucket, seconds: Math.min(left, MAX_HEARTBEAT_SECONDS) });
      }
    }
    const payload = { timeBuckets };
    if (useKeepalive && typeof fetch === 'function') {
      try {
        var headers = { 'content-type': 'application/json' };
        if (typeof window !== 'undefined' && window.__PAPERREAD_TOKEN__) {
          headers['x-paperread-token'] = window.__PAPERREAD_TOKEN__;
        }
        return fetch('/paperread/rpc', {
          method: 'POST',
          headers: headers,
          keepalive: true,
          body: JSON.stringify({ method: 'recordUsage', params: payload }),
        }).then(function (response) {
          if (!response.ok) batch.forEach(addPendingUsage);
          return null;
        }).catch(function () {
          batch.forEach(addPendingUsage);
          return null;
        });
      } catch (error) {
        /* fall through */
      }
    }
    if (state.flushPromise) {
      batch.forEach(addPendingUsage);
      return state.flushPromise;
    }
    state.sendingUsage = batch;
    state.writeRevision += 1;
    state.flushPromise = PR.api
      .call('recordUsage', payload, { timeout: 6000 })
      .then(function (data) {
        if (data?.today) {
          state.data = data;
          state.readError = false;
        }
        return data;
      })
      .catch(function () {
        batch.forEach(addPendingUsage);
        return null;
      })
      .finally(function () {
        state.sendingUsage = [];
        state.flushPromise = null;
        emitStats();
      });
    return state.flushPromise;
  }

  function openStatsModal(trigger) {
    state.modalTrigger = trigger || null;
    state.modalOpen = true;
    emitStats();
    fetchStats();
  }

  function closeStatsModal() {
    state.modalOpen = false;
    emitStats();
    if (state.modalTrigger?.isConnected) state.modalTrigger.focus();
    state.modalTrigger = null;
  }

  PR.stats = {
    open: openStatsModal,
    close: closeStatsModal,
    refresh: fetchStats,
    flush: () => Promise.resolve(state.flushPromise).then(()=>flushPending(false)),
    useProjectUsage,
    ProjectTime,
  };

  /* ------------------------------------------------------------------ */
  /* duration formatting & heatmap grid helpers                          */
  /* ------------------------------------------------------------------ */

  function formatTooltipDuration(totalSeconds) {
    var sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
    if (sec <= 0) return PR.tf('fx.statsNoActivity');
    var hours = Math.floor(sec / 3600);
    var mins = Math.floor((sec % 3600) / 60);
    if (hours > 0) {
      return hours + ' ' + PR.tf('fx.statsHour') + ' ' + mins + ' ' + PR.tf('fx.statsMin');
    }
    if (mins > 0) {
      return mins + ' ' + PR.tf('fx.statsMin');
    }
    return sec + ' ' + PR.tf('fx.statsSec');
  }

  function useProjectUsage() {
    fx.useSignal('usage-stats');
    const totals = new Map();
    const today = localDateKey();
    const date = new Date(today + 'T12:00:00');
    date.setDate(date.getDate() - 6);
    const weekStart = localDateKey(date);
    function add(root, seconds, todaySeconds, weekSeconds) {
      if (!root) return;
      const key = PR.projectPathKey(root);
      const row = totals.get(key) || { seconds: 0, todaySeconds: 0, weekSeconds: 0 };
      row.seconds += seconds;
      row.todaySeconds += todaySeconds;
      row.weekSeconds += weekSeconds;
      totals.set(key, row);
    }
    for (const [root, saved] of Object.entries(state.data?.projects || {})) {
      add(root, saved.seconds, saved.todaySeconds, saved.weekSeconds);
    }
    for (const [id,saved] of Object.entries(state.data?.papers || {})) {
      add('pdf:'+id, saved.seconds, saved.todaySeconds, saved.weekSeconds);
    }
    for (const bucket of [...state.sendingUsage, ...state.pendingUsage.values()]) {
      add(bucket.mode === "read" ? "pdf:"+bucket.paperId : bucket.projectRoot, bucket.seconds, bucket.dateKey === today ? bucket.seconds : 0,
        bucket.dateKey >= weekStart && bucket.dateKey <= today ? bucket.seconds : 0);
    }
    return totals;
  }

  function ProjectTime({ usage, reading }) {
    const seconds = usage?.seconds || 0;
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    const available = Boolean(state.data?.projects || usage);
    const compact = !available ? '—' : hours >= 100 ? hours + 'h' :
      hours ? hours + 'h' + (minutes ? String(minutes).padStart(2, '0') : '') :
        minutes ? minutes + 'm' : seconds ? '<1m' : '0m';
    const heading = reading ? (PR.lang==='en'?'Reading time · ':'阅读时长 · ')+(available ? formatTooltipDuration(seconds) : '—') : PR.tf('fx.statsProjectTotal', { time: available ? formatTooltipDuration(seconds) : '—' });
    const detail = available ? PR.tf('fx.statsProjectBreakdown', {
      today: formatTooltipDuration(usage?.todaySeconds),
      week: formatTooltipDuration(usage?.weekSeconds),
    }) : PR.tf(state.readError ? 'fx.statsProjectUnavailable' : 'fx.statsProjectLoading');
    return h('span', {
      className: 'pr-recent-time',
      role: 'group',
      tabIndex: 0,
      'aria-label': heading + ' · ' + detail,
      'data-pr-hint': heading,
      'data-pr-hint-detail': detail,
      onClick: (event) => event.stopPropagation(),
    }, h(PR.Icon, { name: 'clock', size: 14 }), h('span', { className: 'pr-recent-time-value' }, compact));
  }

  function heatmapLevel(seconds) {
    var sec = Math.max(0, Number(seconds) || 0);
    if (sec <= 0) return 0;
    if (sec < 15 * 60) return 1;
    if (sec < 45 * 60) return 2;
    if (sec < 120 * 60) return 3;
    return 4;
  }

  function formatDateHeading(dateKey) {
    var parts = String(dateKey || '').split('-');
    if (parts.length !== 3) return String(dateKey || '');
    return PR.tf('fx.statsDateFmt', {
      y: parts[0],
      m: String(parseInt(parts[1], 10) || parts[1]),
      d: String(parseInt(parts[2], 10) || parts[2]),
    });
  }

  function buildHeatmapModel(daily, todayKey) {
    var end = new Date(todayKey+'T12:00:00');
    var start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 364);
    var leadPad = start.getDay(); /* 0 = Sunday .. 6 = Saturday */
    var cells = [];
    for (var p = 0; p < leadPad; p++) {
      cells.push({ empty: true, key: 'pad-' + p });
    }
    var monthMarkers = [];
    var lastMonth = -1;
    for (var offset = 0; offset < 365; offset++) {
      var d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
      var key = localDateKey(d);
      var col = Math.floor((leadPad + offset) / 7);
      var row = (leadPad + offset) % 7;
      var month = d.getMonth() + 1;
      if (month !== lastMonth) {
        if (monthMarkers.length === 0 || col - monthMarkers[monthMarkers.length - 1].col >= 3) {
          monthMarkers.push({ col: col, month: month });
        }
        lastMonth = month;
      }
      const day = daily[key] || {};
      const sec = (day.readingSeconds || 0) + (day.writingSeconds || 0);
      cells.push({
        empty: false,
        key: key,
        col: col,
        row: row,
        seconds: sec,
        level: heatmapLevel(sec),
      });
    }
    var totalCols = Math.ceil(cells.length / 7);
    return { cells: cells, monthMarkers: monthMarkers, totalCols: totalCols };
  }

  function mergeLivePeriod(base, buckets, savedDays) {
    const result = {
      seconds: base?.seconds || 0,
      readingSeconds: base?.readingSeconds || 0,
      annotationsCreated: base?.annotationsCreated || 0,
      patchesApplied: base?.patchesApplied || 0,
      activeDays: base?.activeDays || 0,
      readingHourly: Array.from({ length: 24 }, (_, hour) => Math.max(0, Number(base?.readingHourly?.[hour]) || 0)),
      hourly: Array.from({ length: 24 }, (_, hour) => Math.max(0, Number(base?.hourly?.[hour]) || 0)),
    };
    const newlyActive = new Set();
    for (const bucket of buckets) {
      result.seconds += bucket.seconds;
      if (bucket.mode === 'read') {
        result.readingSeconds += bucket.seconds;
        result.readingHourly[bucket.hour] += bucket.seconds;
      }
      result.hourly[bucket.hour] += bucket.seconds;
      if (!savedDays[bucket.dateKey]) newlyActive.add(bucket.dateKey);
    }
    result.activeDays += newlyActive.size;
    return result;
  }

  function mergeLiveSummary() {
    const base = state.data || {};
    const todayKey = base.todayKey || localDateKey();
    const todayDate = new Date(todayKey + 'T12:00:00');
    const buckets = [...state.sendingUsage, ...state.pendingUsage.values()];
    const todayBuckets = buckets.filter(bucket => bucket.dateKey === todayKey);
    const pending = todayBuckets.reduce((total, bucket) => total + bucket.seconds, 0);
    const baseAct = base.activity || {};
    const savedDays = baseAct.days || {};
    const extraDay = !savedDays[todayKey] && pending > 0 ? 1 : 0;
    const inRecentDays = (startKey, days) => {
      const start = startKey || localDateKey(new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - days + 1));
      return buckets.filter(bucket => bucket.dateKey >= start && bucket.dateKey <= todayKey);
    };

    const daily = {...base.daily};
    for (const [key,day] of Object.entries(savedDays)) {
      daily[key] ||= {readingSeconds:day.readingSeconds||0,writingSeconds:day.seconds-(day.readingSeconds||0)};
    }
    for (const b of buckets) {
      const day = daily[b.dateKey] = {...daily[b.dateKey]};
      const field = b.mode === 'read' ? 'readingSeconds' : 'writingSeconds';
      day[field] = (day[field] || 0) + b.seconds;
    }
    return {
      daily, todayKey: todayKey,
      pending: pending,
      today: mergeLivePeriod(base.today, todayBuckets, savedDays),
      week: mergeLivePeriod(base.week, inRecentDays(base.week?.startKey, 7), savedDays),
      month: mergeLivePeriod(base.month, inRecentDays(base.month?.startKey, 30), savedDays),
      all: mergeLivePeriod(base.all, buckets, savedDays),
      activity: {
        activeDays: (baseAct.activeDays || 0) + extraDay,
        currentStreak: (baseAct.currentStreak || 0) + extraDay,
        longestStreak: Math.max(baseAct.longestStreak || 0, (baseAct.currentStreak || 0) + extraDay),
        days: savedDays,
      },
    };
  }

  /* ------------------------------------------------------------------ */
  /* smooth 24-hour monotone cubic spline area chart                     */
  /* ------------------------------------------------------------------ */

  function formatHourRange(hIndex) {
    var h0 = String(hIndex).padStart(2, '0');
    var h1 = String((hIndex + 1) % 24).padStart(2, '0');
    return h0 + ':00–' + (hIndex === 23 ? '24:00' : h1 + ':00');
  }

  /** Monotone cubic Hermite spline (Fritsch-Carlson): smooth transitions, zero dip below baseline. */
  function buildMonotoneSpline(points, baseY) {
    var n = points.length;
    if (n === 0) return { line: '', area: '' };
    if (n === 1) {
      var p0 = points[0];
      return { line: 'M ' + p0.x.toFixed(1) + ' ' + p0.y.toFixed(1), area: '' };
    }
    var d = [];
    for (var i = 0; i < n - 1; i++) {
      var dx = points[i + 1].x - points[i].x;
      d.push(dx !== 0 ? (points[i + 1].y - points[i].y) / dx : 0);
    }
    var m = new Array(n);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (var j = 1; j < n - 1; j++) {
      if (d[j - 1] * d[j] <= 0) m[j] = 0;
      else m[j] = (d[j - 1] + d[j]) / 2;
    }
    for (var k = 0; k < n - 1; k++) {
      if (d[k] === 0) {
        m[k] = 0;
        m[k + 1] = 0;
      } else {
        var a = m[k] / d[k];
        var b = m[k + 1] / d[k];
        var sq = a * a + b * b;
        if (sq > 9) {
          var tau = 3 / Math.sqrt(sq);
          m[k] = tau * a * d[k];
          m[k + 1] = tau * b * d[k];
        }
      }
    }
    var lineParts = ['M ' + points[0].x.toFixed(1) + ' ' + points[0].y.toFixed(1)];
    for (var s = 0; s < n - 1; s++) {
      var pA = points[s];
      var pB = points[s + 1];
      var step = (pB.x - pA.x) / 3;
      var c1x = pA.x + step;
      var c1y = Math.min(baseY, pA.y + m[s] * step);
      var c2x = pB.x - step;
      var c2y = Math.min(baseY, pB.y - m[s + 1] * step);
      lineParts.push(
        'C ' +
          c1x.toFixed(1) +
          ' ' +
          c1y.toFixed(1) +
          ', ' +
          c2x.toFixed(1) +
          ' ' +
          c2y.toFixed(1) +
          ', ' +
          pB.x.toFixed(1) +
          ' ' +
          pB.y.toFixed(1),
      );
    }
    var line = lineParts.join(' ');
    var first = points[0];
    var last = points[n - 1];
    var area = line + ' L ' + last.x.toFixed(1) + ' ' + baseY.toFixed(1) + ' L ' + first.x.toFixed(1) + ' ' + baseY.toFixed(1) + ' Z';
    return { line: line, area: area };
  }

  PR.buildMonotoneSpline = buildMonotoneSpline;

  const series = [
    {key:'readingSeconds', color:'#2478ff', zh:'阅读', en:'Reading'},
    {key:'writingSeconds', color:'#8854ec', zh:'写作', en:'Writing'},
  ];

  function breakdown(day,compact=false) {
    return series.map(({key,color,zh,en})=>{
      const seconds = day?.[key];
      if (!seconds) return null;
      const name = PR.lang==='en'?en:zh;
      const dot = h('span',{className:'prfx-stats-pop-dot',style:{background:color}});
      return compact ? h('span',{key,style:{display:'inline-flex',alignItems:'center',gap:5}},dot,name,formatTooltipDuration(seconds)) :
        h('div',{key,className:'prfx-stats-pop-row'},
          h('span',{className:'prfx-stats-pop-left'},dot,name),
          h('span',{className:'prfx-stats-pop-val'},formatTooltipDuration(seconds)));
    });
  }

  function chartData({summary,metric,period}) {
    if (period==='today') return metric.hourly.map((total,hour)=>{
      const readingSeconds = Math.min(total,metric.readingHourly[hour]);
      return {range:formatHourRange(hour),label:String(hour).padStart(2,'0')+':00',
        readingSeconds,writingSeconds:total-readingSeconds,total};
    });
    const end = new Date(summary.todayKey+'T12:00:00');
    const first = Object.keys(summary.daily).filter(k=>Number.isFinite(Date.parse(k))).sort()[0] || summary.todayKey;
    const count = period==='week'?7:period==='month'?30:
      Math.max(2,1+Math.round((end-new Date(first+'T12:00:00'))/86400000));
    return Array.from({length:count},(_,index)=>{
      const date = new Date(end);
      date.setDate(date.getDate()+index-count+1);
      const key = localDateKey(date);
      const {readingSeconds=0,writingSeconds=0} = summary.daily[key] || {};
      return {range:key,label:count>365?key:key.slice(5).replace('-','/'),
        readingSeconds,writingSeconds,total:readingSeconds+writingSeconds};
    });
  }

  function UsageChart(props) {
    const slots = chartData(props);
    const last = slots.length-1;
    const today = props.period==='today';
    const [hoverHour,setHoverHour] = React.useState(-1);
    const hourlyTitle = today?PR.tf('fx.statsHourlyTitle'):(PR.lang==='en'?'Daily usage':'每日时长');
    const peakHour = slots.reduce((peak,slot,i)=>slot.total>slots[peak].total?i:peak,0);
    const maxSec = slots[peakHour].total;
    var W = 680;
    var H = 132;
    var padL = 58;
    var padR = 14;
    var padT = 14;
    var baseY = 106;
    var plotW = W - padL - padR;
    var plotH = baseY - padT;
    var unit = maxSec >= 3600 ? 3600 : maxSec >= 60 || !maxSec ? 60 : 1;
    var unitLabel = PR.tf(unit === 3600 ? 'fx.statsHour' : unit === 60 ? 'fx.statsMin' : 'fx.statsSec');
    var half = Math.max(1, maxSec / (2 * unit));
    var magnitude = Math.pow(10, Math.floor(Math.log10(half)));
    var step = magnitude * [1, 2, 3, 5, 10].find(function (candidate) { return candidate >= half / magnitude; });
    var denom = 2 * step * unit;

    const stepW = plotW / last;
    const points = slots.map((slot,hour)=>({x:padL+hour*stepW,hour,sec:slot.total}));
    const activeHour = hoverHour>=0 ? hoverHour : peakHour;
    const hoverPt = points[hoverHour];
    const hoverLeftPct = hoverPt ? Math.min(84,Math.max(16,hoverPt.x/W*100)) : 50;
    const hoverSec = hoverPt?.sec || 0;
    const xTicks = today ? [0,6,12,18,23] : last===6 ? [0,1,2,3,4,5,6] :
      [...new Set([0,1,2,3,4].map(i=>Math.round(last*i/4)))];
    const rightMeta = hoverPt ? slots[hoverHour].range+' · '+formatTooltipDuration(hoverSec) :
      maxSec ? PR.tf('fx.statsHourlyPeak',{range:slots[peakHour].range,time:formatTooltipDuration(maxSec)}) :
      PR.tf('fx.statsHourlyEmpty');
    const curves = series.filter(({key})=>slots.some(slot=>slot[key]>0));
    if (!curves.length) curves.push(series[0]);
    return h(
      'div',
      {
        className: 'prfx-hourly',
        onMouseLeave: function () {
          setHoverHour(-1);
        },
      },
      h(
        'div',
        { className: 'prfx-hourly-head' },
        h('span', null, hourlyTitle),
        h('span',{style:{display:'flex',gap:14,flexWrap:'wrap'}},breakdown({
          readingSeconds:props.metric.readingSeconds,writingSeconds:props.metric.seconds-props.metric.readingSeconds
        },true)),
        h('span',null,rightMeta),
      ),
      h(
        'div',
        { className: 'prfx-hourly-stage' },
        h(
          'svg',
          {
            className: 'prfx-hourly-svg',
            viewBox: '0 0 ' + W + ' ' + H,
            preserveAspectRatio: 'none',
            role: 'img',
            'aria-label': hourlyTitle,
          },
          h('defs',null,curves.map(({key,color})=>
            h('linearGradient',{key,id:'prfxGrad-'+key,x1:0,y1:0,x2:0,y2:1},
              h('stop',{offset:'0%',stopColor:color,stopOpacity:.18}),
              h('stop',{offset:'100%',stopColor:color,stopOpacity:.01})))),
          [0, 1, 2].map(function (tick) {
            var y = baseY - tick * plotH / 2;
            return h('g', { key: 'yt-' + tick },
              tick > 0 ? h('line', { className: 'prfx-hourly-gridline', x1: padL, y1: y, x2: W - padR, y2: y }) : null,
              h('text', { className: 'prfx-hourly-xlabel', x: padL - 9, y: y + 3, textAnchor: 'end' },
                tick === 0 ? '0' : tick * step + ' ' + unitLabel),
            );
          }),
          h('line', { className: 'prfx-hourly-axis', x1: padL, y1: baseY, x2: W - padR, y2: baseY }),
          hoverPt && h('line',{className:'prfx-hourly-crosshair',x1:hoverPt.x,y1:padT,x2:hoverPt.x,y2:baseY}),
          curves.map(({key,color})=>{
            const coords=points.map(({x,hour})=>({x,y:baseY-slots[hour][key]*plotH/denom}));
            const {area,line}=buildMonotoneSpline(coords,baseY);
            const active=coords[activeHour];
            return h('g',{key,'data-mode':key},
              h('path',{className:'prfx-hourly-area',d:area,fill:'url(#prfxGrad-'+key+')'}),
              h('path',{className:'prfx-hourly-stroke',d:line,style:{stroke:color}}),
              slots[activeHour][key]>0 && h('circle',{className:'prfx-hourly-dot',cx:active.x,cy:active.y,
                r:hoverPt?4.5:4,style:{fill:color}}));
          }),
          xTicks.map(function (hrIdx) {
            var tx = points[hrIdx].x;
            var anchor = hrIdx === 0 ? 'start' : hrIdx === last ? 'end' : 'middle';
            return h(
              'text',
              { key: 'xt-' + hrIdx, className: 'prfx-hourly-xlabel', x: tx.toFixed(1), y: H - 4, textAnchor: anchor },
              slots[hrIdx].label,
            );
          }),
          points.map(function (pt) {
            var hx = Math.max(padL, pt.x - stepW / 2);
            var right = Math.min(W - padR, pt.x + stepW / 2);
            return h('rect', {
              key: 'hit-' + pt.hour,
              className: 'prfx-hourly-hit',
              'data-hour': String(pt.hour),
              x: hx.toFixed(1),
              y: 0,
              width: (right - hx).toFixed(1),
              height: baseY,
              onMouseEnter: function () {
                setHoverHour(pt.hour);
              },
            });
          }),
        ),
        hoverPt
          ? h(
              'div',
              {
                className: 'prfx-stats-pop prfx-stats-pop-hourly',
                role: 'tooltip',
                style: {
                  left: hoverLeftPct.toFixed(1) + '%',
                  top: Math.max(6, baseY - hoverSec*plotH/denom - 12) + 'px',
                },
              },
              h('div', { className: 'prfx-stats-pop-head' }, slots[hoverHour].range),
              h(
                'div',
                { className: 'prfx-stats-pop-row' },
                h(
                  'span',
                  { className: 'prfx-stats-pop-left' },
                  h('span', { className: fx.cls('prfx-stats-pop-dot', hoverSec <= 0 ? 'prfx-stats-pop-dot-muted' : '') }),
                  h('span', null, PR.tf(today ? 'fx.statsPopHourlyDuration' : 'fx.statsPopDuration')),
                ),
                h(
                  'span',
                  { className: fx.cls('prfx-stats-pop-val', hoverSec <= 0 ? 'prfx-stats-pop-val-muted' : '') },
                  formatTooltipDuration(hoverSec),
                ),
              ),
              breakdown(slots[hoverHour]),
            )
          : null,
      ),
    );
  }

  /* ------------------------------------------------------------------ */
  /* statistics dialog                                                  */
  /* ------------------------------------------------------------------ */

  function renderBigDuration(totalSeconds) {
    var sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
    var hours = Math.floor(sec / 3600);
    var mins = Math.floor((sec % 3600) / 60);
    var remSec = sec % 60;
    if (hours > 0) {
      return h(
        'div',
        { className: 'prfx-stats-bignum' },
        h('span', { className: 'prfx-stats-num' }, String(hours)),
        h('span', { className: 'prfx-stats-unit' }, PR.tf('fx.statsHour')),
        h('span', { className: 'prfx-stats-num' }, String(mins)),
        h('span', { className: 'prfx-stats-unit' }, PR.tf('fx.statsMin')),
      );
    }
    if (mins > 0) {
      return h(
        'div',
        { className: 'prfx-stats-bignum' },
        h('span', { className: 'prfx-stats-num' }, String(mins)),
        h('span', { className: 'prfx-stats-unit' }, PR.tf('fx.statsMin')),
      );
    }
    if (remSec > 0) {
      return h(
        'div',
        { className: 'prfx-stats-bignum' },
        h('span', { className: 'prfx-stats-num' }, String(remSec)),
        h('span', { className: 'prfx-stats-unit' }, PR.tf('fx.statsSec')),
      );
    }
    return h(
      'div',
      { className: 'prfx-stats-bignum' },
      h('span', { className: 'prfx-stats-num' }, '0'),
      h('span', { className: 'prfx-stats-unit' }, PR.tf('fx.statsMin')),
    );
  }

  const STAT_RANGES = [
    ['today', 'fx.statsTabToday', 'fx.statsTodayLabel'],
    ['week', 'fx.statsTabWeek', 'fx.statsWeekLabel'],
    ['month', 'fx.statsTabMonth', 'fx.statsMonthLabel'],
    ['all', 'fx.statsTabAll', 'fx.statsAllLabel'],
  ];

  function StatsSummary() {
    var tabPair = React.useState('today');
    var tab = tabPair[0];
    var setTab = tabPair[1];
    var hoverDayPair = React.useState(null); /* { cell, x, y } */
    var hoverDay = hoverDayPair[0];
    var setHoverDay = hoverDayPair[1];
    var heatmapStageRef = React.useRef(null);
    var heatmapScrollRef = React.useRef(null);

    React.useLayoutEffect(function () {
      const scroller = heatmapScrollRef.current;
      if (scroller) scroller.scrollLeft = scroller.scrollWidth;
    }, []);

    var summary = mergeLiveSummary();
    var metric = summary[tab];
    var selectedIndex = STAT_RANGES.findIndex(entry => entry[0] === tab);
    var heroLabel = PR.tf(STAT_RANGES[selectedIndex][2]);
    var subLine =
      tab === 'today'
        ? PR.tf('fx.statsSubToday', { patches: metric.patchesApplied, notes: metric.annotationsCreated })
        : PR.tf('fx.statsSubPeriod', {
            days: metric.activeDays || 0,
            patches: metric.patchesApplied,
            notes: metric.annotationsCreated,
          });

    var heatmap = buildHeatmapModel(summary.daily, summary.todayKey);
    var gridWidthPx = heatmap.totalCols * 13 - 3;

    return h(
      'div',
      { className: 'prfx-stats-card' },
      h(
        'div',
        { className: 'prfx-stats-head' },
        h(
          'div',
          { className: 'prfx-stats-labelrow' },
          h('span', null, heroLabel),
          h(
            'span',
            { className: 'prfx-stats-info', tabIndex: 0, 'aria-label': PR.tf('fx.statsRuleTitle'),
              'data-pr-hint': PR.tf('fx.statsRuleTitle'), 'data-pr-hint-detail': PR.tf('fx.statsRuleTip'),
            },
            'i',
          ),
        ),
        h(
          'div',
          { className: 'prfx-stats-seg', role: 'group', 'aria-label': PR.tf('fx.statsTitle'),
            style: { '--pr-stats-seg-position': selectedIndex } },
          h('span', { className: 'prfx-stats-seg-slider', 'aria-hidden': 'true' },
            h('span', { key: tab, className: 'prfx-stats-seg-pill' })),
          STAT_RANGES.map(function (entry) {
            return h(
              'button',
              {
                key: entry[0],
                type: 'button',
                'aria-pressed': tab === entry[0],
                className: fx.cls('prfx-stats-seg-btn', tab === entry[0] ? 'prfx-stats-seg-on' : ''),
                onClick: function () {
                  setTab(entry[0]);
                },
              },
              PR.tf(entry[1]),
            );
          }),
        ),
      ),
      h(
        'div',
        { className: 'prfx-stats-hero' },
        h('div', { key: tab, className: 'prfx-stats-period-data' },
          renderBigDuration(metric.seconds),
          h('div', { className: 'prfx-stats-sub' }, subLine)),
        h(UsageChart, { key:'chart-'+tab, summary, metric, period: tab }),
      ),

      h('div', { className: 'prfx-stats-divider' }),
      h(
        'div',
        { className: 'prfx-stats-activity' },
        h('div', { className: 'prfx-stats-act-title' }, PR.tf('fx.statsActivityTitle')),
        h(
          'div',
          { className: 'prfx-stats-act-sub' },
          PR.tf('fx.statsActivitySummary', {
            active: summary.activity.activeDays,
            cur: summary.activity.currentStreak,
            max: summary.activity.longestStreak,
          }),
        ),
        h(
          'div',
          {
            ref: heatmapStageRef,
            className: 'prfx-heatmap-stage',
            onMouseLeave: function () {
              setHoverDay(null);
            },
          },
          h(
            'div',
            { className: 'prfx-heatmap-wrap', ref: heatmapScrollRef, tabIndex: 0, role: 'region', 'aria-label': PR.tf('fx.statsActivityTitle') },
            h(
              'div',
              { className: 'prfx-heatmap-inner', style: { width: gridWidthPx + 'px' } },
              h(
                'div',
                { className: 'prfx-heatmap-months' },
                heatmap.monthMarkers.map(function (m) {
                  return h(
                    'span',
                    {
                      key: 'm-' + m.col + '-' + m.month,
                      className: 'prfx-heatmap-month',
                      style: { left: m.col * 13 + 'px' },
                    },
                    String(m.month) + PR.tf('fx.statsMonthSuffix'),
                  );
                }),
              ),
              h(
                'div',
                { className: 'prfx-heatmap-grid' },
                heatmap.cells.map(function (cell) {
                  if (cell.empty) {
                    return h('span', { key: cell.key, className: 'prfx-hm-cell prfx-hm-empty', 'aria-hidden': 'true' });
                  }
                  var isActive = !!(hoverDay && hoverDay.cell && hoverDay.cell.key === cell.key);
                  return h('span', {
                    key: cell.key,
                    'data-day': cell.key,
                    className: fx.cls(
                      'prfx-hm-cell',
                      cell.level > 0 ? 'prfx-hm-l' + cell.level : '',
                      isActive ? 'prfx-hm-cell-active' : '',
                    ),
                    onMouseEnter: function (event) {
                      var stageEl = heatmapStageRef.current;
                      var cellEl = event.currentTarget;
                      var x = cell.col * 13 + 7;
                      var y = 22 + cell.row * 13;
                      if (stageEl && cellEl && typeof stageEl.getBoundingClientRect === 'function') {
                        var sr = stageEl.getBoundingClientRect();
                        var cr = cellEl.getBoundingClientRect();
                        if (sr.width > 0) {
                          x = cr.left - sr.left + cr.width / 2;
                          y = cr.top - sr.top - 10;
                          var halfPop = 112;
                          x = Math.min(Math.max(halfPop, x), Math.max(halfPop, sr.width - halfPop));
                        }
                      }
                      setHoverDay({ cell: cell, x: Math.round(x), y: Math.round(y) });
                    },
                  });
                }),
              ),
            ),
          ),
          hoverDay && hoverDay.cell
            ? h(
                'div',
                {
                  className: 'prfx-stats-pop prfx-stats-pop-day',
                  role: 'tooltip',
                  style: {
                    left: hoverDay.x + 'px',
                    top: hoverDay.y + 'px',
                  },
                },
                h('div', { className: 'prfx-stats-pop-head' }, formatDateHeading(hoverDay.cell.key)),
                h(
                  'div',
                  { className: 'prfx-stats-pop-row' },
                  h(
                    'span',
                    { className: 'prfx-stats-pop-left' },
                    h('span', { className: fx.cls('prfx-stats-pop-dot', hoverDay.cell.seconds <= 0 ? 'prfx-stats-pop-dot-muted' : '') }),
                    h('span', null, PR.tf('fx.statsPopDuration')),
                  ),
                  h(
                    'span',
                    { className: fx.cls('prfx-stats-pop-val', hoverDay.cell.seconds <= 0 ? 'prfx-stats-pop-val-muted' : '') },
                    formatTooltipDuration(hoverDay.cell.seconds),
                  ),
                ),
                breakdown(summary.daily[hoverDay.cell.key]),
              )
            : null,
        ),
      ),
    );
  }

  function StatsModal() {
    fx.useSignal('usage-stats');
    const contentRef = React.useRef(null);
    const open = state.modalOpen;

    React.useLayoutEffect(function () {
      if (open) contentRef.current?.closest('[role="dialog"]')?.querySelector('.pr-modal-head button')?.focus();
    }, [open]);

    function keepFocusInDialog(event) {
      if (event.key !== 'Tab') return;
      const controls = event.currentTarget.querySelectorAll('button:not(:disabled), [tabindex="0"]');
      const first = controls[0];
      const last = controls[controls.length - 1];
      const edge = event.shiftKey ? first : last;
      if (event.target !== edge) return;
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }

    return h(PR.Modal, {
      open,
      width: 780,
      className: 'prfx-stats-dialog',
      title: PR.tf('fx.statsTitle'),
      onClose: closeStatsModal,
      onKeyDown: keepFocusInDialog,
    }, h('div', { ref: contentRef }, state.data ? h(StatsSummary) : h(
      'div', { className: 'prfx-stats-loading', role: 'status' },
      PR.tf(state.readError ? 'fx.statsLoadError' : 'fx.statsLoading'),
      state.readError ? fx.ui.button({ size: 'sm', onClick: fetchStats }, PR.tf('fx.retry')) : null,
    )));
  }

  /* ------------------------------------------------------------------ */
  /* foreground-only live tracker                                       */
  /* ------------------------------------------------------------------ */

  function UsageTracker(props) {
    var fctx = props.fctx;
    var projectRoot = fx.projectRoot(fctx);
    var project = fx.project(fctx);
    var demoRef = fx.useLatest(!!(project && project.demo));
    var rootRef = React.useRef(projectRoot);
    if (!demoRef.current) rootRef.current = projectRoot;
    React.useEffect(()=>{ if (!projectRoot) PR.stats.flush(); },[projectRoot]);
    var lastActivityRef = React.useRef(Date.now());
    var tickCountRef = React.useRef(0);

    React.useEffect(function () {
      fetchStats();

      function markActive() {
        lastActivityRef.current = Date.now();
      }

      function isForegroundVisible() {
        if (typeof document === 'undefined') return false;
        if (document.visibilityState !== 'visible') return false;
        var idleMs = Date.now() - lastActivityRef.current;
        if (idleMs >= IDLE_LIMIT_MS) return false;
        var hasFocus = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
        return hasFocus || idleMs < SPLIT_SCREEN_GRACE_MS;
      }

      function onVisibilityChange() {
        if (document.visibilityState === 'visible') {
          markActive();
          fetchStats();
        } else {
          flushPending(true);
        }
      }

      function onPageHide() {
        flushPending(true);
      }

      var activityEvents = ['mousemove', 'mousedown', 'keydown', 'wheel', 'scroll', 'touchstart'];
      for (var i = 0; i < activityEvents.length; i++) {
        window.addEventListener(activityEvents[i], markActive, { passive: true, capture: true });
      }
      window.addEventListener('focus', markActive);
      document.addEventListener('visibilitychange', onVisibilityChange);
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('beforeunload', onPageHide);

      let previousDay = localDateKey();
      let previousHour = new Date().getHours();
      var interval = window.setInterval(function () {
        const tickTime = new Date(Date.now() - 500);
        const dateKey = localDateKey(tickTime);
        const hour = tickTime.getHours();
        const dayChanged = dateKey !== previousDay;
        const hourChanged = dayChanged || hour !== previousHour;
        previousDay = dateKey;
        previousHour = hour;
        if (dayChanged) fetchStats();
        if (demoRef.current || !isForegroundVisible()) return;
        const reading = PR.library?.isOpen();
        const paperId = reading && PR.library.activePaper;
        if (reading ? !paperId : !rootRef.current) return;
        if (state.modalOpen || PR.settingsFeature?.isOpen()) return;
        addPendingUsage({ dateKey, hour, mode:reading?'read':'write', paperId:paperId||'',
          projectRoot:reading?'':rootRef.current, seconds: 1 });
        tickCountRef.current += 1;
        if (hourChanged || pendingUsageSeconds() >= FLUSH_INTERVAL_SECONDS) {
          flushPending(false);
        } else if (state.modalOpen || !rootRef.current || tickCountRef.current % 5 === 0) {
          emitStats();
        }
      }, 1000);

      return function () {
        window.clearInterval(interval);
        for (var j = 0; j < activityEvents.length; j++) {
          window.removeEventListener(activityEvents[j], markActive, { capture: true });
        }
        window.removeEventListener('focus', markActive);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('beforeunload', onPageHide);
        flushPending(true);
      };
    }, []);

    return null;
  }

  fx.registerFeature('stats', {
    id: 'stats',
    order: 95,
    overlays: function (fctx) {
      return fx.guard(
        'stats.overlays',
        h(React.Fragment, null,
          h(UsageTracker, { fctx: fctx }),
          h(StatsModal),
        ),
      );
    },
  });
})();
