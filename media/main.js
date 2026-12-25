(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const { metrics, commitRows, search, sort, series } = window.Model;
  const SVG = 'http://www.w3.org/2000/svg';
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
  const TEXT_KEYS = ['path', 'subject', 'hash', 'author'];
  const PERIODS = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year'], [0, 'All time']];

  const state = Object.assign({ query: '', days: 90, key: 'speed', dir: -1, selected: null, tab: 'files', commitKey: 'time', commitDir: -1, commit: null, limit: PAGE }, vscode.getState());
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
  const fmt = {
    speed: (n) => (n > 0 ? '+' : '') + n.toLocaleString('en-US', { maximumFractionDigits: 1 }),
    net: (n) => (n > 0 ? '+' : '') + num(n),
    last: (t) => (t ? new Date(t * 1000).toLocaleDateString('en-US') : '—'),
    time: (t) => new Date(t * 1000).toLocaleDateString('en-US'),
  };
  const show = (key, value) => (fmt[key] || num)(value);
  const date = (t) => new Date(t * 1000).toLocaleDateString('en-US');

  const app = document.getElementById('app');
  const input = el('input', { type: 'search', placeholder: 'Search files… (e.g. src .ts -test)', value: state.query, 'aria-label': 'Search files' });
  const period = el('select', { 'aria-label': 'Time range' }, ...PERIODS.map(([d, label]) => el('option', { value: d }, label)));
  period.value = state.days;
  const order = el('select', { 'aria-label': 'Sort by' });
  const tabs = [['files', 'File'], ['commits', 'Commits']].map(([id, label]) =>
    el('button', { class: 'tab', 'data-tab': id, onclick: () => update({ tab: id }) }, label));
  const direction = el('button', {});
  const content = el('div', {}, el('p', {}, 'Reading folder…'));
  app.append(
    el('div', { class: 'toolbar' }, el('div', { class: 'tabs' }, ...tabs), input, period, order, direction, el('button', { onclick: () => vscode.postMessage({ type: 'refresh' }) }, 'Reload')),
    content
  );

  function update(patch) {
    Object.assign(state, { limit: PAGE }, patch);
    vscode.setState(state);
    render();
  }
  input.addEventListener('input', () => update({ query: input.value }));
  period.addEventListener('change', () => update({ days: Number(period.value) }));
  const sortBy = (key, dir = TEXT_KEYS.includes(key) ? 1 : -1) =>
    update(state.tab === 'commits' ? { commitKey: key, commitDir: dir } : { key, dir });
  const sorting = () => (state.tab === 'commits'
    ? { columns: COMMIT_COLUMNS, key: state.commitKey, dir: state.commitDir }
    : { columns: COLUMNS, key: state.key, dir: state.dir });
  order.addEventListener('change', () => sortBy(order.value));
  direction.addEventListener('click', () => sortBy(sorting().key, -sorting().dir));

  function card(label, value) {
    return el('div', { class: 'card' }, el('span', {}, label), el('strong', {}, value));
  }

  function chartBox(title, svg, legend) {
    return el('section', { class: 'chart' }, el('h3', {}, title), legend || null, svg);
  }

  /** Line chart: total lines over time. */
  function lineChart(buckets) {
    const W = 600, H = 180, L = 52, B = 18, T = 8;
    const max = Math.max(1, ...buckets.map((b) => b.lines));
    const step = (W - L) / buckets.length;
    const x = (i) => L + (i + 0.5) * step;
    const y = (v) => T + (H - T - B) * (1 - v / max);
    const points = buckets.map((b, i) => `${i ? 'L' : 'M'}${x(i)},${y(b.lines)}`).join('');
    return el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Lines over time' },
      ...axis(W, L, y, max),
      el('path', { d: `${points}L${x(buckets.length - 1)},${y(0)}L${x(0)},${y(0)}Z`, class: 'area' }),
      el('path', { d: points, class: 'line' }),
      ...buckets.map((b, i) =>
        el('rect', { x: L + i * step, y: T, width: step, height: H - T - B, class: 'hit' }, el('title', {}, `${date(b.end)}: ${num(b.lines)} lines`))
      ),
      ...dates(W, L, H, buckets)
    );
  }

  /** Added lines (up) and deleted lines (down) per interval. */
  function churnChart(buckets) {
    const W = 600, H = 180, L = 52, B = 18, T = 8;
    const max = Math.max(1, ...buckets.map((b) => Math.max(b.added, b.deleted)));
    const step = (W - L) / buckets.length;
    const mid = T + (H - T - B) / 2;
    const half = (H - T - B) / 2;
    const bars = buckets.map((b, i) => {
      const bx = L + i * step + step * 0.15;
      const up = (b.added / max) * half;
      const down = (b.deleted / max) * half;
      return el('g', {},
        el('title', {}, `${date(b.start)} – ${date(b.end)}: +${num(b.added)} / -${num(b.deleted)}`),
        el('rect', { x: L + i * step, y: T, width: step, height: H - T - B, class: 'hit' }),
        el('rect', { x: bx, y: mid - up, width: step * 0.7, height: up, class: 'added' }),
        el('rect', { x: bx, y: mid, width: step * 0.7, height: down, class: 'deleted' })
      );
    });
    return el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Added and deleted lines over time' },
      el('line', { x1: L, x2: W, y1: mid, y2: mid, class: 'grid' }),
      el('text', { x: L - 6, y: T + 9, class: 'end' }, `+${num(max)}`),
      el('text', { x: L - 6, y: H - B, class: 'end' }, `-${num(max)}`),
      ...bars,
      ...dates(W, L, H, buckets)
    );
  }

  function axis(W, L, y, max) {
    return [0, 0.5, 1].flatMap((f) => [
      el('line', { x1: L, x2: W, y1: y(max * f), y2: y(max * f), class: 'grid' }),
      el('text', { x: L - 6, y: y(max * f) + 4, class: 'end' }, num(max * f)),
    ]);
  }

  function dates(W, L, H, buckets) {
    return [
      el('text', { x: L, y: H - 3 }, date(buckets[0].start)),
      el('text', { x: W, y: H - 3, class: 'end' }, date(buckets[buckets.length - 1].end)),
    ];
  }

  /** Ranks the first 15 files by the current sort column and direction. */
  function rankChart(rows) {
    const key = state.key === 'path' || state.key === 'last' ? 'lines' : state.key;
    const top = rows.slice(0, 15);
    const max = Math.max(1, ...top.map((r) => Math.abs(r[key])));
    const label = COLUMNS.find(([k]) => k === key)[1];
    const list = el('div', { class: 'rank' }, ...top.map((r) => {
      const width = (Math.abs(r[key]) / max) * 100;
      return el('button', { class: 'rank-row', title: r.path, onclick: () => select(r.path) },
        el('span', { class: 'name' }, r.path),
        el('svg', { viewBox: '0 0 100 10', preserveAspectRatio: 'none' },
          el('rect', { x: 0, y: 0, width, height: 10, class: r[key] < 0 ? 'deleted' : 'bar' })),
        el('span', { class: 'value' }, show(key, r[key]))
      );
    }));
    return chartBox(`Top ${top.length} files by ${label}`, list);
  }

  function select(path) {
    state.selected = state.selected === path ? null : path;
    vscode.setState(state);
    render();
    window.scrollTo(0, 0);
  }

  function table(rows) {
    const head = el('tr', {}, ...COLUMNS.map(([key, label]) =>
      el('th', { 'aria-sort': state.key === key ? (state.dir > 0 ? 'ascending' : 'descending') : 'none' },
        el('button', { onclick: () => update({ key, dir: state.key === key ? -state.dir : key === 'path' ? 1 : -1 }) },
          label + (state.key === key ? (state.dir > 0 ? ' ▲' : ' ▼') : '')))
    ));
    const body = rows.slice(0, state.limit).map((r) =>
      el('tr', { class: r.path === state.selected ? 'selected' : '' },
        el('td', {}, el('button', { class: 'link', onclick: () => select(r.path) }, r.path)),
        ...COLUMNS.slice(1).map(([key]) => el('td', {}, show(key, r[key])))
      )
    );
    const more = rows.length > state.limit
      ? el('button', { onclick: () => { state.limit += PAGE; render(); } }, `Show more (${num(rows.length - state.limit)} files left)`)
      : null;
    return el('section', {}, el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, head), el('tbody', {}, ...body))), more);
  }

  function selectCommit(hash) {
    state.commit = state.commit === hash ? null : hash;
    vscode.setState(state);
    render();
  }

  function renderCommits() {
    const all = commitRows(data.commits, state.days, data.generatedAt);
    const { key, dir } = sorting();
    const rows = sort(search(all, state.query), key, dir);
    if (!rows.length) {
      content.append(el('p', {}, data.commits.length ? 'No matching commits in this time range.' : 'No commits yet.'));
      return;
    }
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    // Treat the visible commits as one "file" to reuse the bucketing.
    const changes = rows.map((r) => [r.time, r.added, r.deleted]).sort((a, b) => a[0] - b[0]);
    const buckets = series([{ lines: 0, uncommitted: 0, commits: changes }], state.days, data.generatedAt);

    const rankKey = ['added', 'deleted', 'net', 'files'].includes(key) ? key : 'total';
    const top = [...rows].sort((a, b) => Math.abs(b[rankKey]) - Math.abs(a[rankKey])).slice(0, 15);
    const max = Math.max(1, ...top.map((r) => Math.abs(r[rankKey])));
    const rank = el('div', { class: 'rank' }, ...top.map((r) =>
      el('button', { class: 'rank-row', title: `${r.hash} ${r.subject}`, onclick: () => selectCommit(r.hash) },
        el('span', { class: 'name' }, `${r.hash} ${r.subject}`),
        el('svg', { viewBox: '0 0 100 10', preserveAspectRatio: 'none' },
          el('rect', { x: 0, y: 0, width: (Math.abs(r[rankKey]) / max) * 100, height: 10, class: r[rankKey] < 0 ? 'deleted' : 'bar' })),
        el('span', { class: 'value' }, show(rankKey, r[rankKey])))));

    const selected = rows.find((r) => r.hash === state.commit);
    const detail = selected
      ? el('section', { class: 'chart' },
          el('h3', {}, `${selected.hash} · ${selected.author} · ${date(selected.time)} · ${selected.subject}`),
          el('div', { class: 'scroll' }, el('table', {},
            el('thead', {}, el('tr', {}, ...['File', 'Added', 'Deleted'].map((h) => el('th', {}, h)))),
            el('tbody', {}, ...selected.commit.files.map(([path, a, d]) =>
              el('tr', {}, el('td', {}, path), el('td', {}, num(a)), el('td', {}, num(d))))))))
      : null;

    content.append(...[
      el('h2', {}, `${num(rows.length)} commits`),
      el('div', { class: 'cards' },
        card('Commits', num(rows.length)),
        card('Added', `+${num(sum('added'))}`),
        card('Deleted', `-${num(sum('deleted'))}`),
        card('Net', fmt.net(sum('net'))),
        card('Avg changed lines/commit', num(sum('total') / rows.length))),
      el('div', { class: 'charts' },
        chartBox('Added / deleted lines by commit', churnChart(buckets),
          el('div', { class: 'legend' }, el('span', { class: 'key-added' }, 'Added'), el('span', { class: 'key-deleted' }, 'Deleted')))),
      chartBox(`Top ${top.length} commits by ${COMMIT_COLUMNS.find(([k]) => k === rankKey)[1]}`, rank),
      detail,
      commitTable(rows),
    ].filter(Boolean));
  }

  function commitTable(rows) {
    const { key, dir } = sorting();
    const head = el('tr', {}, ...COMMIT_COLUMNS.map(([k, label]) =>
      el('th', { 'aria-sort': key === k ? (dir > 0 ? 'ascending' : 'descending') : 'none' },
        el('button', { onclick: () => sortBy(k, key === k ? -dir : undefined) }, label + (key === k ? (dir > 0 ? ' ▲' : ' ▼') : '')))));
    const body = rows.slice(0, state.limit).map((r) =>
      el('tr', { class: r.hash === state.commit ? 'selected' : '' },
        el('td', { class: 'subject' }, el('button', { class: 'link', title: r.subject, onclick: () => selectCommit(r.hash) }, r.subject || '(no message)')),
        el('td', {}, r.hash),
        el('td', {}, r.author),
        ...COMMIT_COLUMNS.slice(3).map(([k]) => el('td', {}, show(k, r[k])))));
    const more = rows.length > state.limit
      ? el('button', { onclick: () => { state.limit += PAGE; render(); } }, `Show more (${num(rows.length - state.limit)} commits left)`)
      : null;
    return el('section', {}, el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, head), el('tbody', {}, ...body))), more);
  }

  function render() {
    const current = sorting();
    order.replaceChildren(...current.columns.map(([k, label]) => el('option', { value: k }, `Sort: ${label}`)));
    order.value = current.key;
    direction.textContent = current.dir > 0 ? 'Ascending ▲' : 'Descending ▼';
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.tab === state.tab));
    input.placeholder = state.tab === 'commits' ? 'Search commits… (message, author, hash, file)' : 'Search files… (e.g. src .ts -test)';
    input.setAttribute('aria-label', state.tab === 'commits' ? 'Search commits' : 'Search files');
    if (!data) return;
    if (state.tab === 'commits') {
      content.replaceChildren();
      if (data.warning) content.append(el('p', { class: 'warning' }, data.warning));
      renderCommits();
      return;
    }
    const all = data.files.map((f) => metrics(f, state.days, data.generatedAt));
    const rows = sort(search(all, state.query), state.key, state.dir);
    const selected = data.files.find((f) => f.path === state.selected);
    const scope = selected ? [selected] : rows.map((r) => r.file);
    const sum = (key) => (selected ? [metrics(selected, state.days, data.generatedAt)] : rows).reduce((s, r) => s + r[key], 0);

    content.replaceChildren();
    if (data.warning) content.append(el('p', { class: 'warning' }, data.warning));
    if (!rows.length && !selected) {
      content.append(el('p', {}, data.files.length ? 'No files match your search.' : 'This folder has no text files.'));
      return;
    }
    const buckets = series(scope, state.days, data.generatedAt);
    // el() drops nulls; content.append() does not.
    content.append(...[
      el('h2', {}, selected ? selected.path : `${num(rows.length)} files`),
      selected
        ? el('div', { class: 'actions' },
            el('button', { onclick: () => vscode.postMessage({ type: 'open', path: selected.path }) }, 'Open file'),
            el('button', { onclick: () => select(selected.path) }, '← All files'))
        : null,
      el('div', { class: 'cards' },
        card('Lines', num(sum('lines'))),
        card('Added', `+${num(sum('added'))}`),
        card('Deleted', `-${num(sum('deleted'))}`),
        card('Net', fmt.net(sum('net'))),
        card('Lines/week', fmt.speed(sum('speed')))),
      el('div', { class: 'charts' },
        chartBox('Lines over time', lineChart(buckets)),
        chartBox('Added / deleted lines', churnChart(buckets),
          el('div', { class: 'legend' }, el('span', { class: 'key-added' }, 'Added'), el('span', { class: 'key-deleted' }, 'Deleted')))),
      rankChart(rows),
      table(rows),
    ].filter(Boolean));
  }

  window.addEventListener('message', ({ data: msg }) => {
    if (msg.type === 'data') {
      data = msg.data;
      render();
    } else if (msg.type === 'error') {
      content.replaceChildren(el('p', { class: 'warning' }, `Error: ${msg.message}`));
    }
  });
  render();
  vscode.postMessage({ type: 'ready' });
})();
