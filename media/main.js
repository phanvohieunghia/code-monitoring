(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const { isCode, commitHealth, coupling, healthRows, codeHealth, actions, age, localSummary, metrics, commitRows, search, sort, tree, visible, series, cumulate, languageOf, areaOf, languages, linesAt } = window.Model;
  const SVG = 'http://www.w3.org/2000/svg';
  const { echarts } = window;
  const PAGE = 200;

  const COLUMNS = [
    ['path', 'File'],
    ['lines', 'Lines'],
    ['added', 'Added'],
    ['deleted', 'Deleted'],
    ['net', 'Net'],
    ['speed', 'Lines/week'],
    ['commits', 'Commits'],
    ['last', 'Last change'],
  ];
  const COMMIT_COLUMNS = [
    ['subject', 'Message'],
    ['hash', 'Hash'],
    ['author', 'Author'],
    ['time', 'Date'],
    ['files', 'Files'],
    ['added', 'Added'],
    ['deleted', 'Deleted'],
    ['net', 'Net'],
    ['total', 'Changed lines'],
  ];
  const LANGUAGE_COLUMNS = [
    ['path', 'Language'],
    ['files', 'Files'],
    ['lines', 'Lines'],
    ['share', 'Share'],
    ['added', 'Added'],
    ['deleted', 'Deleted'],
    ['net', 'Net'],
  ];
  const LOCAL_COLUMNS = [
    ['path', 'File'],
    ['status', 'Status'],
    ['added', 'Added'],
    ['deleted', 'Deleted'],
    ['total', 'Changed lines'],
  ];
  const CHANGE_COLUMNS = [
    ['path', 'File'],
    ['hotspot', 'Hotspot'],
    ['commits', 'Commits'],
    ['lines', 'Lines'],
    ['added', 'Added'],
    ['deleted', 'Deleted'],
    ['churn', 'Churn'],
  ];
  const HEALTH_COLUMNS = [
    ['path', 'File'],
    ['lines', 'Lines'],
    ['net', 'Net growth'],
    ['branches', 'Branch points'],
    ['todos', 'TODO/FIXME'],
    ['duplicated', 'Duplicated lines'],
  ];
  const TEXT_KEYS = ['path', 'status', 'subject', 'hash', 'author'];
  const PERIODS = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year'], [0, 'All time']];

  const state = Object.assign({ query: '', days: 90, key: 'speed', dir: -1, selected: null, tab: 'files', commitKey: 'time', commitDir: -1, commit: null, langKey: 'lines', langDir: -1, localKey: 'total', localDir: -1, changeKey: 'hotspot', changeDir: -1, healthKey: 'lines', healthDir: -1, layout: 'list', folders: {}, limit: PAGE }, vscode.getState());
  let data = null;

  // All content goes through textContent, so file names cannot inject HTML.
  function el(tag, attrs, ...children) {
    const svg = ['svg', 'rect', 'line', 'path', 'text', 'title', 'g'].includes(tag);
    const node = svg ? document.createElementNS(SVG, tag) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    node.append(...children.filter((c) => c !== null && c !== undefined));
    return node;
  }

  const num = (n) => Math.round(n).toLocaleString('en-US');
  const compact = (n) => n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
  const fmt = {
    churn: (n) => `${num(n)}%`,
    share: (n) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`,
    speed: (n) => (n > 0 ? '+' : '') + n.toLocaleString('en-US', { maximumFractionDigits: 1 }),
    net: (n) => (n > 0 ? '+' : '') + num(n),
    last: (t) => (t ? new Date(t * 1000).toLocaleDateString('en-US') : '—'),
    time: (t) => new Date(t * 1000).toLocaleDateString('en-US'),
  };
  const show = (key, value) => (fmt[key] || num)(value);
  const clock = (t) => new Date(t * 1000).toLocaleTimeString('en-US', { hourCycle: 'h23' });
  const day = (t) => new Date(t * 1000).toDateString();
  /** Days that occur more than once in `times`: those need the clock to tell entries apart. */
  const repeatedDays = (times) => {
    const seen = new Set(), repeated = new Set();
    for (const t of new Set(times)) (seen.has(day(t)) ? repeated : seen).add(day(t));
    return repeated;
  };
  const date = (t) => new Date(t * 1000).toLocaleDateString('en-US');
  const moment = (t) => `${date(t)} ${clock(t)}`;
  const range = (b) => (b.start === b.end ? moment(b.end) : `${moment(b.start)} – ${moment(b.end)}`);

  // Feather-style stroke icons.
  const ICONS = {
    search: 'M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zM21 21l-4.3-4.3',
    up: 'M12 19V5M5 12l7-7 7 7',
    down: 'M12 5v14M19 12l-7 7-7-7',
    reload: 'M21 12a9 9 0 1 1-3-6.7M21 3v6h-6',
    back: 'M19 12H5M12 19l-7-7 7-7',
    right: 'M9 6l6 6-6 6',
    open: 'M6 9l6 6 6-6',
  };
  const icon = (name) => el('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, el('path', { d: ICONS[name] }));

  const app = document.getElementById('app');
  const input = el('input', { type: 'search', value: state.query, spellcheck: 'false' });
  const tabs = [['local', 'Local'], ['health', 'Health'], ['changes', 'Changes'], ['files', 'Files'], ['languages', 'Languages'], ['areas', 'Areas'], ['commits', 'Commits']].map(([id, label]) =>
    el('button', { type: 'button', 'data-tab': id, onclick: () => update({ tab: id }) }, label));
  const periods = PERIODS.map(([days, label]) =>
    el('button', { type: 'button', 'data-days': days, onclick: () => update({ days }) }, label));
  const order = el('select', { 'aria-label': 'Sort by' });
  const direction = el('button', { type: 'button', class: 'icon-button' });
  const reload = el('button', { type: 'button', class: 'icon-button', title: 'Reload', 'aria-label': 'Reload', onclick: () => {
    reload.classList.add('busy');
    vscode.postMessage({ type: 'refresh' });
  } }, icon('reload'));
  const timeRange = el('div', { class: 'segmented', role: 'group', 'aria-label': 'Time range' }, ...periods);
  const content = el('main', {}, el('p', { class: 'empty', role: 'status' }, 'Reading folder…'));
  app.append(
    el('header', { class: 'toolbar' },
      el('div', { class: 'toolbar-row' },
        el('div', { class: 'segmented', role: 'group', 'aria-label': 'View' }, ...tabs),
        el('label', { class: 'search' }, icon('search'), input),
        reload),
      el('div', { class: 'toolbar-row' },
        timeRange,
        el('div', { class: 'sort' }, order, direction))),
    content
  );

  function update(patch) {
    Object.assign(state, { limit: PAGE }, patch);
    vscode.setState(state);
    render();
  }
  let typing;
  input.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => update({ query: input.value }), 120);
  });
  const sorting = () => ({
    local: { columns: LOCAL_COLUMNS, key: state.localKey, dir: state.localDir },
    health: { columns: HEALTH_COLUMNS, key: state.healthKey, dir: state.healthDir },
    changes: { columns: CHANGE_COLUMNS, key: state.changeKey, dir: state.changeDir },
    files: { columns: COLUMNS, key: state.key, dir: state.dir },
    languages: { columns: LANGUAGE_COLUMNS, key: state.langKey, dir: state.langDir },
    areas: { columns: [['path', 'Area'], ...LANGUAGE_COLUMNS.slice(1)], key: state.langKey, dir: state.langDir },
    commits: { columns: COMMIT_COLUMNS, key: state.commitKey, dir: state.commitDir },
  })[state.tab];
  const sortBy = (key, dir = TEXT_KEYS.includes(key) ? 1 : -1) => update({
    local: { localKey: key, localDir: dir },
    health: { healthKey: key, healthDir: dir },
    changes: { changeKey: key, changeDir: dir },
    files: { key, dir },
    languages: { langKey: key, langDir: dir },
    areas: { langKey: key, langDir: dir },
    commits: { commitKey: key, commitDir: dir },
  }[state.tab]);
  order.addEventListener('change', () => sortBy(order.value));
  direction.addEventListener('click', () => sortBy(sorting().key, -sorting().dir));

  const tone = (n) => (n > 0 ? 'positive' : n < 0 ? 'negative' : '');

  /** Counts the number in `node` up from zero to the text it already shows. */
  function countUp(node, text) {
    const [, sign, digits] = /^([+-]?)([\d,.]+)$/.exec(text) || [];
    if (!digits || !animate || stillness.matches) return;
    const target = Number(digits.replace(/,/g, ''));
    const places = (digits.split('.')[1] || '').length;
    let start;
    const frame = (time) => {
      start ??= time;
      const done = Math.min(1, (time - start) / 700);
      const value = target * (1 - (1 - done) ** 3);
      node.textContent = done < 1 ? sign + value.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places }) : text;
      if (done < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  function card(label, value, cls) {
    const number = el('strong', { class: cls || '' }, value);
    countUp(number, value);
    return el('div', { class: 'card' }, el('span', {}, label), number);
  }

  function panel(title, body, aside) {
    return el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h3', {}, title), aside || null), body);
  }

  const short = (t) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' });
  const signed = (n) => (n > 0 ? '+' : '') + compact(n);

  const stillness = window.matchMedia('(prefers-reduced-motion: reduce)');
  let animate = true, shownView = '';

  // Charts waiting for their container to be in the page, and the ones on screen.
  let pending = [], live = [];
  const resizer = new ResizeObserver((entries) => {
    for (const { target } of entries) echarts.getInstanceByDom(target)?.resize();
  });

  /** Theme colors read from CSS, because the chart is drawn on a canvas. */
  function theme() {
    const css = getComputedStyle(document.body);
    const read = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    return {
      text: read('--vscode-foreground', '#333'),
      muted: read('--vscode-descriptionForeground', '#777'),
      line: read('--vscode-widget-border', '#8884'),
      background: read('--vscode-editor-background', '#fff'),
      font: css.fontFamily,
      accent: read('--vscode-charts-blue', '#3794ff'),
      up: read('--vscode-charts-green', '#3fb950'),
      down: read('--vscode-charts-red', '#f85149'),
      palette: [
        read('--vscode-charts-blue', '#3794ff'), read('--vscode-charts-green', '#3fb950'), read('--vscode-charts-orange', '#d18616'),
        read('--vscode-charts-purple', '#a371f7'), read('--vscode-charts-red', '#f85149'), read('--vscode-charts-yellow', '#cca700'), '#8b949e',
      ],
    };
  }

  function disposeCharts() {
    for (const c of live) {
      resizer.unobserve(c.getDom());
      c.dispose();
    }
    live = [];
    pending = [];
  }

  /** Creates the queued charts once their containers have a size. Zooming one zooms them all. */
  function drawCharts() {
    const colors = theme();
    for (const { box, custom } of pending.filter((p) => p.custom)) {
      const instance = echarts.init(box);
      instance.setOption({ animation: animate && !stillness.matches, animationDuration: 900, textStyle: { fontFamily: colors.font }, ...custom(colors) });
      resizer.observe(box);
      live.push(instance);
    }
    const timeCharts = [];
    for (const [index, { box, buckets, build, describe }] of pending.filter((p) => !p.custom).entries()) {
      const instance = echarts.init(box);
      timeCharts.push(instance);
      const repeated = repeatedDays(buckets.map((b) => b.end));
      const { series: lines, legend } = build(colors);
      const axisText = { color: colors.muted, fontFamily: colors.font, fontSize: 11 };
      instance.setOption({
        animation: animate && !stillness.matches,
        animationDuration: 900,
        animationEasing: 'cubicOut',
        animationDurationUpdate: 350,
        // Points appear one after another, left to right.
        animationDelay: (i) => i * Math.min(30, 600 / buckets.length),
        textStyle: { fontFamily: colors.font },
        grid: { left: 8, right: 16, top: legend ? 40 : 24, bottom: index ? 8 : 44, containLabel: true },
        legend: legend ? { top: 0, right: 0, icon: 'roundRect', textStyle: axisText } : undefined,
        // richText keeps the tooltip on the canvas: no HTML, and nothing for the CSP to block.
        tooltip: {
          trigger: 'axis',
          renderMode: 'richText',
          confine: true,
          backgroundColor: colors.background,
          borderColor: colors.line,
          textStyle: { color: colors.text, fontFamily: colors.font },
          formatter: (items) => describe(buckets[items[0].dataIndex]),
        },
        xAxis: {
          type: 'category',
          data: buckets.map((b) => String(b.end)),
          axisLine: { onZero: false, lineStyle: { color: colors.line } },
          axisTick: { show: false },
          axisLabel: {
            ...axisText,
            hideOverlap: true,
            formatter: (value) => {
              const t = Number(value);
              return repeated.has(day(t)) ? `${short(t)}\n${clock(t)}` : short(t);
            },
          },
        },
        yAxis: {
          type: 'value',
          boundaryGap: ['12%', '12%'], // room for the numbers below negative bars
          splitLine: { lineStyle: { color: colors.line, type: 'dashed' } },
          axisLabel: { ...axisText, formatter: (v) => compact(v) },
        },
        // Ctrl + wheel zooms, so a plain wheel still scrolls the page.
        dataZoom: [
          { type: 'inside', zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false },
          ...(index ? [] : [{ type: 'slider', height: 18, bottom: 8, borderColor: colors.line, showDetail: false, brushSelect: false }]),
        ],
        series: lines.map((line) => ({
          ...line,
          emphasis: { focus: 'series', scale: 1.6 },
          label: {
            show: true,
            color: colors.text,
            fontSize: 10,
            position: 'top',
            ...line.label,
          },
          labelLayout: { hideOverlap: true },
        })),
      });
      let active = buckets.length;
      box.addEventListener('keydown', (e) => {
        const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (!move) return;
        e.preventDefault();
        active = Math.max(0, Math.min(buckets.length - 1, active + move));
        instance.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: active });
      });
      resizer.observe(box);
      live.push(instance);
    }
    pending = [];
    if (timeCharts.length > 1) echarts.connect(timeCharts);
  }

  function chart(label, buckets, build, describe) {
    const box = el('div', { class: 'plot', tabindex: '0', role: 'img', 'aria-label': `${label}. Use arrow keys to read values.` });
    pending.push({ box, buckets, build, describe });
    return box;
  }

  /** A smooth line with a dot and a number on every point. `key` is the bucket field to plot. */
  function lineChart(label, buckets, key, format, describe) {
    return chart(label, buckets, (c) => ({
      series: [{
        type: 'line',
        smooth: true,
        smoothMonotone: 'x',
        symbol: 'circle',
        symbolSize: 7,
        data: buckets.map((b) => b[key]),
        lineStyle: { width: 2.5, color: c.accent },
        itemStyle: { color: c.background, borderColor: c.accent, borderWidth: 2 },
        areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: c.accent }, { offset: 1, color: 'transparent' }]), opacity: 0.25 },
        label: { formatter: (p) => format(p.value) },
      }],
    }), describe);
  }

  const linesChart = (buckets) => lineChart('Lines over time', buckets, 'lines', compact, (b) => `${moment(b.end)}\n${num(b.lines)} lines`);
  const cumulativeChart = (buckets) => lineChart('Cumulative growth', cumulate(buckets), 'total', signed,
    (b) => `${moment(b.end)}\n${fmt.net(b.total)} lines since the start`);

  const bar = (value, color) => ({
    value,
    itemStyle: { color, borderRadius: value < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0] },
    label: { position: value < 0 ? 'bottom' : 'top' },
  });

  /** Added lines (up) and deleted lines (down) per point. */
  function churnChart(buckets) {
    return chart('Added and deleted lines over time', buckets, (c) => ({
      legend: true,
      series: [['Added', c.up, (b) => b.added], ['Deleted', c.down, (b) => -b.deleted]].map(([name, color, value]) => ({
        name,
        type: 'bar',
        stack: 'churn',
        barMaxWidth: 40,
        itemStyle: { color },
        data: buckets.map((b) => bar(value(b), color)),
        label: { formatter: (p) => (p.value ? signed(p.value) : '') },
      })),
    }), (b) => `${range(b)}\n+${num(b.added)} added\n-${num(b.deleted)} deleted`);
  }

  /** Net growth (added minus deleted) per point. */
  function growthChart(buckets) {
    return chart('Net growth over time', buckets, (c) => ({
      series: [{
        type: 'bar',
        barMaxWidth: 40,
        data: buckets.map((b) => bar(b.added - b.deleted, b.added >= b.deleted ? c.up : c.down)),
        label: { formatter: (p) => (p.value ? signed(p.value) : '') },
      }],
    }), (b) => `${range(b)}\n${fmt.net(b.added - b.deleted)} net lines`);
  }

  /** The six largest languages, with the rest folded into "Other". */
  function topLanguages(groups) {
    const sorted = [...groups].sort((a, b) => b.lines - a.lines);
    const named = sorted.filter((g) => g.path !== 'Other').slice(0, 6);
    const rest = sorted.filter((g) => !named.includes(g));
    if (rest.length) named.push({ path: 'Other', lines: rest.reduce((s, g) => s + g.lines, 0), members: rest.flatMap((g) => g.members) });
    return named;
  }

  function languageDonut(top) {
    const box = el('div', { class: 'plot', role: 'img', 'aria-label': 'Share of lines. The table below lists the values.' });
    pending.push({ box, custom: (c) => ({
      color: c.palette,
      tooltip: {
        trigger: 'item', renderMode: 'richText', confine: true, backgroundColor: c.background, borderColor: c.line,
        textStyle: { color: c.text, fontFamily: c.font },
        formatter: (p) => `${p.name}\n${num(p.value)} lines (${fmt.share(p.percent)})`,
      },
      series: [{
        type: 'pie',
        radius: ['48%', '74%'],
        itemStyle: { borderColor: c.background, borderWidth: 2, borderRadius: 6 },
        label: { color: c.text, formatter: (p) => `${p.name}  ${fmt.share(p.percent)}` },
        labelLine: { lineStyle: { color: c.line } },
        data: top.map((g) => ({ name: g.path, value: g.lines })),
      }],
    }) });
    return box;
  }

  /** Lines per language over time, stacked so the top edge is the total. */
  function languageTrend(top, buckets) {
    const points = buckets.map((b) => ({ ...b, by: top.map((g) => linesAt(g.members, b.end, data.generatedAt)) }));
    return chart('Lines by language over time', points, (c) => ({
      legend: true,
      series: top.map((g, i) => ({
        name: g.path,
        type: 'line',
        stack: 'language',
        symbol: 'circle',
        symbolSize: 5,
        data: points.map((b) => b.by[i]),
        lineStyle: { width: 1.5, color: c.palette[i] },
        itemStyle: { color: c.palette[i] },
        areaStyle: { color: c.palette[i], opacity: 0.3 },
        label: { show: false },
      })),
    }), (b) => [moment(b.end), ...top.map((g, i) => `${g.path}: ${num(b.by[i])}`)].join('\n'));
  }

  /** A file path with the folder dimmed so the name stands out. */
  function pathLabel(path) {
    const cut = path.lastIndexOf('/') + 1;
    return el('span', { class: 'path', title: path }, el('span', { class: 'dir' }, path.slice(0, cut)), el('span', {}, path.slice(cut)));
  }

  /** Horizontal bars: `items` are { key, label, value, text, onclick }. */
  function ranking(title, items) {
    const max = Math.max(1, ...items.map((i) => Math.abs(i.value)));
    return panel(title, el('ol', { class: 'rank' }, ...items.map((i) =>
      el('li', {}, el('button', { type: 'button', 'data-focus': `rank:${i.key}`, onclick: i.onclick },
        i.label,
        el('svg', { viewBox: '0 0 100 8', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
          el('rect', { x: 0, y: 0, width: 100, height: 8, class: 'track' }),
          el('rect', { x: 0, y: 0, width: (Math.abs(i.value) / max) * 100, height: 8, class: i.value < 0 ? 'deleted' : 'bar' })),
        el('span', { class: 'value' }, i.text))))));
  }

  /** Ranks the first 10 files by the current sort column and direction. */
  function rankChart(rows) {
    const key = state.key === 'path' || state.key === 'last' ? 'lines' : state.key;
    const top = rows.slice(0, 10);
    return ranking(`Top ${top.length} files by ${COLUMNS.find(([k]) => k === key)[1]}`, top.map((r) => (
      { key: r.path, label: pathLabel(r.path), value: r[key], text: show(key, r[key]), onclick: () => select(r.path) })));
  }

  function select(path) {
    state.selected = state.selected === path ? null : path;
    vscode.setState(state);
    render();
    window.scrollTo(0, 0);
  }

  function dataTable(rows, noun, bodyRows) {
    const { columns, key, dir } = sorting();
    const head = el('tr', {}, ...columns.map(([k, label]) =>
      el('th', { scope: 'col', class: TEXT_KEYS.includes(k) ? 'text' : '', 'aria-sort': key === k ? (dir > 0 ? 'ascending' : 'descending') : 'none' },
        el('button', { type: 'button', 'data-focus': `head:${k}`, onclick: () => sortBy(k, key === k ? -dir : undefined) },
          label, key === k ? icon(dir > 0 ? 'up' : 'down') : null))));
    const more = rows.length > state.limit
      ? el('button', { type: 'button', class: 'more', onclick: () => { state.limit += PAGE; render(); } }, `Show more (${num(rows.length - state.limit)} ${noun} left)`)
      : null;
    return el('section', {}, el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, head), el('tbody', {}, ...bodyRows))), more);
  }

  // Set per table: days shared by several rows, so their clock is shown.
  let sameDay = new Set();
  const stamp = (key, value) => ((key === 'time' || key === 'last') && value && sameDay.has(day(value)) ? moment(value) : show(key, value));

  // Each column's largest absolute value among the rows on screen; bars are drawn against it.
  let scale = {};
  const BAR_KEYS = ['lines', 'added', 'deleted', 'net', 'speed', 'commits', 'files', 'total', 'share', 'hotspot', 'churn', 'branches', 'todos', 'duplicated'];
  const measure = (rows) => {
    sameDay = repeatedDays(rows.map((r) => r.time || r.last).filter(Boolean));
    scale = Object.fromEntries(BAR_KEYS.map((k) => [k, rows.reduce((max, r) => Math.max(max, Math.abs(r[k] || 0)), 0)]));
  };

  function cell(key, value) {
    const signedKey = key === 'net' || key === 'speed';
    const cls = key === 'added' && value ? 'positive' : key === 'deleted' && value ? 'negative' : signedKey ? tone(value) : '';
    if (!BAR_KEYS.includes(key)) return el('td', { class: cls }, stamp(key, value));
    const fill = key === 'added' || (signedKey && value > 0) ? 'added' : key === 'deleted' || (signedKey && value < 0) ? 'deleted' : 'bar';
    // Any non-zero value keeps a visible sliver.
    const width = value ? Math.max(3, (Math.abs(value) / scale[key]) * 100) : 0;
    return el('td', { class: `measure ${cls}` }, show(key, value),
      el('svg', { viewBox: '0 0 100 4', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
        el('rect', { x: 0, y: 0, width: 100, height: 4, class: 'track' }),
        el('rect', { x: 0, y: 0, width, height: 4, class: fill })));
  }

  const fileRow = (r, label, depth) =>
    el('tr', { class: r.path === state.selected ? 'selected' : '' },
      el('td', { class: 'text' }, el('button', { type: 'button', class: depth === undefined ? 'link' : `link leaf depth-${depth}`, 'data-focus': `row:${r.path}`, onclick: () => select(r.path) }, label)),
      ...COLUMNS.slice(1).map(([key]) => cell(key, r[key])));

  function folderRow(n) {
    const toggle = () => update({ folders: { ...state.folders, [n.path]: !n.open }, limit: state.limit });
    return el('tr', { class: 'folder' },
      el('td', { class: 'text' }, el('button', { type: 'button', class: `twisty depth-${n.depth}`, 'aria-expanded': String(n.open), 'data-focus': `dir:${n.path}`, title: n.path, onclick: toggle },
        icon(n.open ? 'open' : 'right'), el('span', {}, n.name))),
      ...COLUMNS.slice(1).map(([key]) => cell(key, n[key])));
  }

  function table(rows) {
    const layouts = el('div', { class: 'segmented', role: 'group', 'aria-label': 'Layout' },
      ...[['list', 'List'], ['tree', 'Tree']].map(([id, label]) =>
        el('button', { type: 'button', 'aria-pressed': String(state.layout === id), 'data-focus': `layout:${id}`, onclick: () => update({ layout: id }) }, label)));
    const bar = el('div', { class: 'table-bar' }, layouts);

    if (state.layout !== 'tree') {
      measure(rows);
      return el('div', {}, bar, dataTable(rows, 'files', rows.slice(0, state.limit).map((r) => fileRow(r, pathLabel(r.path)))));
    }

    const nodes = tree(rows, state.key, state.dir, state.days, data.generatedAt);
    // While searching everything is expanded, so no match stays hidden.
    const searching = Boolean(state.query.trim());
    const shown = visible(nodes, (n, depth) => searching || (state.folders[n.path] ?? depth === 0));
    measure(shown);
    const setAll = (open) => {
      const every = visible(nodes, () => true).filter((n) => n.folder);
      update({ folders: Object.fromEntries(every.map((n) => [n.path, open])) });
    };
    if (!searching) {
      bar.append(
        el('button', { type: 'button', 'data-focus': 'expand', onclick: () => setAll(true) }, 'Expand all'),
        el('button', { type: 'button', 'data-focus': 'collapse', onclick: () => setAll(false) }, 'Collapse all'));
    }
    return el('div', {}, bar, dataTable(shown, 'rows', shown.slice(0, state.limit).map((n) =>
      (n.folder ? folderRow(n) : fileRow(n, el('span', { title: n.path }, n.name), Math.min(n.depth, 12))))));
  }

  function selectCommit(hash) {
    state.commit = state.commit === hash ? null : hash;
    vscode.setState(state);
    render();
    content.querySelector('tr.detail')?.previousSibling.scrollIntoView({ block: 'nearest' });
  }

  /** The files of one commit, shown right under its row. */
  function commitDetail(row) {
    return el('tr', { class: 'detail' }, el('td', { colspan: COMMIT_COLUMNS.length, class: 'text' },
      el('ul', {}, ...row.commit.files.map(([path, a, d]) =>
        el('li', {}, pathLabel(path), el('span', { class: 'positive' }, `+${num(a)}`), el('span', { class: 'negative' }, `-${num(d)}`))))));
  }

  function commitTable(rows) {
    // A commit picked from the ranking may be beyond the first page.
    const at = rows.findIndex((r) => r.hash === state.commit);
    if (at >= state.limit) state.limit = Math.ceil((at + 1) / PAGE) * PAGE;
    measure(rows);
    return dataTable(rows, 'commits', rows.slice(0, state.limit).flatMap((r) => {
      const open = r.hash === state.commit;
      return [
        el('tr', { class: open ? 'selected' : '' },
          el('td', { class: 'text subject' }, el('button', { type: 'button', class: 'link', title: r.subject, 'aria-expanded': String(open), 'data-focus': `row:${r.hash}`, onclick: () => selectCommit(r.hash) }, r.subject || '(no message)')),
          el('td', { class: 'text mono' }, r.hash),
          el('td', { class: 'text' }, r.author),
          ...COMMIT_COLUMNS.slice(3).map(([k]) => cell(k, r[k]))),
        ...(open ? [commitDetail(r)] : []),
      ];
    }));
  }

  /** Statistics per language or per area: the same charts and table over different groups. */
  function groupView() {
    const byArea = state.tab === 'areas';
    const files = data.files.map((f) => metrics(f, state.days, data.generatedAt));
    const found = search(files, state.query);
    if (!found.length) {
      return [emptyState(data.files.length ? 'No files match your search.' : 'This folder has no text files.', state.query)];
    }
    const groups = languages(found, byArea ? areaOf : languageOf);
    const rows = sort(groups, state.langKey, state.langDir);
    const top = topLanguages(groups);
    const buckets = series(found.map((r) => r.file), state.days, data.generatedAt);
    measure(rows);
    return [
      el('h2', {}, `${num(rows.length)} ${byArea ? (rows.length === 1 ? 'area' : 'areas') : (rows.length === 1 ? 'language' : 'languages')}`),
      el('div', { class: 'charts' },
        panel('Share of lines', languageDonut(top)),
        panel(`Lines by ${byArea ? 'area' : 'language'} over time`, languageTrend(top, buckets))),
      byArea ? el('p', { class: 'note' }, 'Areas are guessed from folder names, file names and extensions. Click one to see its files.') : null,
      dataTable(rows, byArea ? 'areas' : 'languages', rows.map((r) =>
        el('tr', {}, el('td', { class: 'text' }, byArea ? areaLink(r.path) : r.path), ...LANGUAGE_COLUMNS.slice(1).map(([k]) => cell(k, r[k]))))),
    ];
  }

  function areaLink(name) {
    const query = `area:${name.toLowerCase()}`;
    return el('button', { type: 'button', class: 'link', onclick: () => { input.value = query; update({ tab: 'files', query, selected: null }); } }, name);
  }

  function emptyState(message, canClear) {
    return el('div', { class: 'empty', role: 'status' },
      el('p', {}, message),
      canClear ? el('button', { type: 'button', onclick: () => { input.value = ''; update({ query: '' }); input.focus(); } }, 'Clear search') : null);
  }

  function commitsView() {
    const all = commitRows(data.commits, state.days, data.generatedAt);
    const { key, dir } = sorting();
    const rows = sort(search(all, state.query), key, dir);
    if (!rows.length) {
      return [emptyState(data.commits.length ? 'No matching commits in this time range.' : 'No commits yet.', state.query)];
    }
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    // Treat the visible commits as one "file" to reuse the bucketing.
    const changes = rows.map((r) => [r.time, r.added, r.deleted]).sort((a, b) => a[0] - b[0]);
    const buckets = series([{ lines: 0, uncommitted: 0, commits: changes }], state.days, data.generatedAt);

    const rankKey = ['added', 'deleted', 'net', 'files'].includes(key) ? key : 'total';
    const top = [...rows].sort((a, b) => Math.abs(b[rankKey]) - Math.abs(a[rankKey])).slice(0, 10);

    return [
      el('h2', {}, `${num(rows.length)} commits`),
      el('div', { class: 'cards' },
        card('Commits', num(rows.length)),
        card('Added', `+${num(sum('added'))}`, 'positive'),
        card('Deleted', `-${num(sum('deleted'))}`, 'negative'),
        card('Net', fmt.net(sum('net')), tone(sum('net'))),
        card('Avg lines changed', num(sum('total') / rows.length))),
      el('div', { class: 'charts' },
        panel('Net growth', growthChart(buckets)),
        panel('Cumulative growth', cumulativeChart(buckets)),
        panel('Added / deleted lines by commit', churnChart(buckets))),
      ranking(`Top ${top.length} commits by ${COMMIT_COLUMNS.find(([k]) => k === rankKey)[1]}`, top.map((r) => (
        { key: r.hash, label: el('span', { class: 'path', title: r.subject }, el('span', { class: 'dir mono' }, `${r.hash} `), el('span', {}, r.subject)),
          value: r[rankKey], text: show(rankKey, r[rankKey]), onclick: () => selectCommit(r.hash) }))),
      commitTable(rows),
    ];
  }

  /** What exists only on this machine. The time range does not apply here. */
  function localView() {
    const { local } = data;
    if (!local) return [emptyState('This folder is not a git repository.')];
    const now = data.generatedAt;
    const summary = localSummary(local, data.limits, now);
    const { key, dir } = sorting();
    const all = local.files.map((f) => ({ ...f, total: f.added + f.deleted }));
    const rows = sort(search(all, state.query), key, dir);
    const warned = new Set(summary.warnings.map((w) => w.key));
    const flag = (name, label, value) => card(label, value, warned.has(name) ? 'alert' : '');
    const items = (title, list, empty) => panel(title, list.length ? el('ul', { class: 'items' }, ...list) : el('p', { class: 'note' }, empty));
    const open = (f) => (f.status === 'Deleted'
      ? pathLabel(f.path)
      : el('button', { type: 'button', class: 'link', 'data-focus': `row:${f.path}`, onclick: () => vscode.postMessage({ type: 'open', path: f.path }) }, pathLabel(f.path)));
    measure(rows);
    return [
      el('h2', {}, 'On this machine'),
      el('div', { class: 'cards' },
        flag('files', 'Uncommitted files', num(summary.files)),
        flag('lines', 'Uncommitted lines', num(summary.lines)),
        flag('time', 'Since last commit', local.lastCommit ? age(now - local.lastCommit) : '—'),
        flag('unpushed', 'Unpushed commits', num(local.unpushedCount)),
        flag('branches', 'Unmerged branches', num(local.branches.length))),
      summary.warnings.length
        ? el('ul', { class: 'warning alerts', role: 'status' }, ...summary.warnings.map((w) => el('li', {}, w.text)))
        : el('p', { class: 'note' }, 'Everything is within your limits.'),
      el('div', { class: 'charts' },
        items(local.hasRemote ? 'Unpushed commits' : 'Unpushed commits (no remote configured)',
          local.unpushed.map((c) => el('li', {}, el('span', { class: 'mono' }, c.hash), el('span', { class: 'grow', title: c.subject }, c.subject), el('span', {}, `${age(now - c.time)} ago`))),
          'Every commit is on a remote.'),
        items(`Branches not merged into ${local.base || 'the main branch'}`,
          local.branches.map((b) => el('li', {}, el('span', { class: 'grow', title: b.name }, b.current ? `${b.name} (current)` : b.name),
            el('span', { class: !b.current && now - b.time > data.limits.staleBranchDays * 86400 ? 'alert' : '' }, `${age(now - b.time)} ago`))),
          'No unmerged branches.')),
      el('h3', { class: 'section' }, 'Uncommitted files'),
      rows.length
        ? dataTable(rows, 'files', rows.slice(0, state.limit).map((r) =>
          el('tr', {}, el('td', { class: 'text' }, open(r)), el('td', { class: 'text' }, r.status), ...['added', 'deleted', 'total'].map((k) => cell(k, r[k])))))
        : emptyState(local.files.length ? 'No files match your search.' : 'Nothing to commit.', state.query),
    ];
  }

  const percent = (n) => `${num(n)}%`;
  const openFile = (path) => vscode.postMessage({ type: 'open', path });
  const fileButton = (path) => el('button', { type: 'button', class: 'link', 'data-focus': `file:${path}`, onclick: () => openFile(path) }, pathLabel(path));
  const alertCard = (label, value, over) => card(label, value, over ? 'alert' : '');
  const list = (title, items, empty) => panel(title, items.length ? el('ul', { class: 'items' }, ...items) : el('p', { class: 'note' }, empty));

  /** A sortable table of files, limited to the search. */
  function fileTable(rows, columns, flagged) {
    const { key, dir } = sorting();
    const found = sort(search(rows, state.query), key, dir);
    if (!found.length) return emptyState(rows.length ? 'No files match your search.' : 'This folder has no code files.', state.query);
    measure(found);
    return dataTable(found, 'files', found.slice(0, state.limit).map((r) =>
      el('tr', {}, el('td', { class: 'text' }, fileButton(r.path)), ...columns.slice(1).map(([k]) => {
        const td = cell(k, r[k]);
        if (flagged(k, r)) td.classList.add('alert');
        return td;
      }))));
  }

  function changesView() {
    const now = data.generatedAt;
    const commits = commitRows(data.commits, state.days, now);
    const made = commitHealth(commits, data.limits);
    const rows = healthRows(data.files, state.days, now).filter((r) => r.commits);
    const pairs = coupling(commits, data.files.map((f) => f.path));
    return [
      el('h2', {}, 'How code changes'),
      el('div', { class: 'cards' },
        card('Commits', num(made.commits)),
        alertCard('Large commits', percent(made.largeShare), made.largeShare > 20),
        card('Fix commits', percent(made.fixShare)),
        alertCard('Code without tests', percent(made.untestedShare), made.untestedShare > 50)),
      el('p', { class: 'note' }, `Large: over ${data.limits.filesPerCommit} files or ${data.limits.linesPerCommit} changed lines. Fix commits are read from messages. Without tests: commits that change code but no test file.`),
      el('div', { class: 'charts' },
        list('Large commits', made.large.slice().reverse().slice(0, 50).map((r) =>
          el('li', {}, el('span', { class: 'mono' }, r.hash), el('span', { class: 'grow', title: r.subject }, r.subject),
            el('span', {}, `${num(r.files)} files · ${num(r.total)} lines`))), 'No large commits.'),
        list('Files changed together', pairs.map((p) =>
          el('li', {}, el('span', { class: 'grow pair' }, fileButton(p.a), fileButton(p.b)), el('span', {}, `${num(p.shared)} commits · ${percent(p.strength)}`))),
          'No pair of files is usually changed together.')),
      el('h3', { class: 'section' }, 'Hotspots'),
      el('p', { class: 'note' }, 'Hotspot = commits × lines. Churn = lines deleted for every 100 added.'),
      fileTable(rows, CHANGE_COLUMNS, () => false),
    ];
  }

  function healthView() {
    const now = data.generatedAt;
    const rows = healthRows(data.files, state.days, now);
    const health = codeHealth(rows, data.limits);
    const todo = actions({ rows, commits: commitRows(data.commits, state.days, now), local: data.local, limits: data.limits, now });
    const history = data.todoHistory.length
      ? series([{ lines: health.todos, uncommitted: 0, commits: data.todoHistory }], state.days, now)
      : [];
    return [
      el('h2', {}, 'Code health'),
      el('div', { class: 'cards' },
        alertCard('Test lines per 100', num(health.testRatio), health.testRatio < data.limits.testRatio),
        alertCard('Long files', num(health.long.length), health.long.length > 0),
        card('TODO/FIXME', num(health.todos)),
        card('Branch points', num(health.branches)),
        alertCard('Duplicated code', percent(health.duplicatedShare), health.duplicatedShare > 5)),
      panel('Do next', todo.length
        ? el('ol', { class: 'actions' }, ...todo.map((a) => el('li', {},
          a.path ? el('button', { type: 'button', class: 'link', onclick: () => openFile(a.path) }, a.text)
            : a.tab ? el('button', { type: 'button', class: 'link', onclick: () => update({ tab: a.tab }) }, a.text) : a.text)))
        : el('p', { class: 'note' }, 'Nothing needs attention.')),
      history.length ? panel('TODO/FIXME over time', lineChart('TODO and FIXME notes over time', history, 'lines', compact, (b) => `${moment(b.end)}\n${num(b.lines)} TODO/FIXME`)) : null,
      el('h3', { class: 'section' }, 'Files'),
      el('p', { class: 'note' }, 'Code files only. Branch points and duplicated lines are estimates read from the text, so check before acting.'),
      fileTable(rows.filter((r) => isCode(r.path)), HEALTH_COLUMNS, (k, r) => k === 'lines' && r.lines > data.limits.fileLines),
    ];
  }

  function filesView() {
    const all = data.files.map((f) => metrics(f, state.days, data.generatedAt));
    const rows = sort(search(all, state.query), state.key, state.dir);
    const selected = data.files.find((f) => f.path === state.selected);
    if (!rows.length && !selected) {
      return [emptyState(data.files.length ? 'No files match your search.' : 'This folder has no text files.', state.query)];
    }
    const scope = selected ? [selected] : rows.map((r) => r.file);
    const sum = (key) => (selected ? [metrics(selected, state.days, data.generatedAt)] : rows).reduce((s, r) => s + r[key], 0);
    const buckets = series(scope, state.days, data.generatedAt);
    return [
      el('div', { class: 'title' },
        selected ? el('button', { type: 'button', onclick: () => select(selected.path) }, icon('back'), 'All files') : null,
        el('h2', {}, selected ? selected.path : `${num(rows.length)} files`),
        selected ? el('button', { type: 'button', class: 'primary', onclick: () => vscode.postMessage({ type: 'open', path: selected.path }) }, 'Open file') : null),
      el('div', { class: 'cards' },
        card('Lines', num(sum('lines'))),
        card('Added', `+${num(sum('added'))}`, 'positive'),
        card('Deleted', `-${num(sum('deleted'))}`, 'negative'),
        card('Net', fmt.net(sum('net')), tone(sum('net'))),
        card('Lines/week', fmt.speed(sum('speed')), tone(sum('speed')))),
      el('div', { class: 'charts' },
        panel('Lines over time', linesChart(buckets)),
        panel('Net growth', growthChart(buckets)),
        panel('Cumulative growth', cumulativeChart(buckets)),
        panel('Added / deleted lines', churnChart(buckets))),
      rows.length ? rankChart(rows) : null,
      table(rows),
    ];
  }

  function render() {
    const current = sorting();
    order.replaceChildren(...current.columns.map(([k, label]) => el('option', { value: k }, `Sort: ${label}`)));
    order.value = current.key;
    const way = current.dir > 0 ? 'Ascending' : 'Descending';
    direction.replaceChildren(icon(current.dir > 0 ? 'up' : 'down'));
    direction.title = way;
    direction.setAttribute('aria-label', `${way}. Reverse sort order`);
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.tab === state.tab));
    for (const p of periods) p.setAttribute('aria-pressed', String(Number(p.dataset.days) === state.days));
    input.placeholder = state.tab === 'commits' ? 'Search message, author, hash, file…' : 'Search files… (e.g. src .ts -test)';
    input.setAttribute('aria-label', state.tab === 'commits' ? 'Search commits' : 'Search files');
    timeRange.hidden = state.tab === 'local';
    if (!data) return;

    // Rebuilding the view must not lose keyboard focus or the table's scroll position.
    const focus = document.activeElement?.dataset?.focus;
    const scrolled = content.querySelector('.table-wrap')?.scrollTop;
    disposeCharts();
    const showing = [state.tab, state.days, state.query, state.selected, data.generatedAt].join('|');
    animate = showing !== shownView;
    shownView = showing;
    content.classList.toggle('enter', animate);
    const view = { local: localView, health: healthView, changes: changesView, files: filesView, languages: groupView, areas: groupView, commits: commitsView }[state.tab]();
    // el() drops nulls; replaceChildren() does not.
    content.replaceChildren(...[data.warning ? el('p', { class: 'warning', role: 'status' }, data.warning) : null, ...view].filter(Boolean));
    drawCharts();
    const wrap = content.querySelector('.table-wrap');
    if (wrap && scrolled) wrap.scrollTop = scrolled;
    if (focus) content.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }

  window.addEventListener('message', ({ data: msg }) => {
    if (msg.type === 'data') {
      data = msg.data;
      if (msg.tab) {
        state.tab = msg.tab;
        vscode.setState(state);
      }
      reload.classList.remove('busy');
      render();
    } else if (msg.type === 'error') {
      reload.classList.remove('busy');
      content.replaceChildren(el('p', { class: 'warning' }, `Error: ${msg.message}`));
    }
  });
  // VS Code puts the theme on <body>; the canvas has to be redrawn with the new colors.
  new MutationObserver(render).observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
  render();
  vscode.postMessage({ type: 'ready' });
})();
