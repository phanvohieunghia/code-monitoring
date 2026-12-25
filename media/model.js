// Pure calculations shared by the webview and the tests.
(function (root) {
  'use strict';
  const DAY = 86400;
  const WEEK = 7 * DAY;
  const MAX_EVENTS = 200;

  /** Metrics for one file over the last `days` days (0 = all history). */
  function metrics(file, days, now) {
    const since = days ? now - days * DAY : 0;
    let added = 0;
    let deleted = 0;
    let commits = 0;
    for (const [t, a, d] of file.commits) {
      if (t < since) continue;
      added += a;
      deleted += d;
      commits++;
    }
    const first = file.commits.length ? file.commits[0][0] : now;
    const last = file.commits.length ? file.commits[file.commits.length - 1][0] : 0;
    // At least 1 week, so a brand-new file does not get an inflated rate.
    const weeks = Math.max(1, (days ? days * DAY : now - first) / WEEK);
    const net = added - deleted;
    return { path: file.path, lines: file.lines, added, deleted, net, commits, speed: net / weeks, last, file };
  }

  /** Per-commit metrics over the last `days` days. `text` is what search matches. */
  function commitRows(commits, days, now) {
    const since = days ? now - days * DAY : 0;
    return commits
      .filter((c) => c.time >= since)
      .map((c) => {
        const added = c.files.reduce((s, f) => s + f[1], 0);
        const deleted = c.files.reduce((s, f) => s + f[2], 0);
        return {
          path: c.hash,
          text: [c.hash, c.author, c.subject, ...c.files.map((f) => f[0])].join('\n'),
          hash: c.hash,
          author: c.author,
          subject: c.subject,
          time: c.time,
          files: c.files.length,
          added,
          deleted,
          net: added - deleted,
          total: added + deleted,
          commit: c,
        };
      });
  }

  /** Keeps rows matching every space-separated term; a leading - excludes. */
  function search(rows, query) {
    const terms = query.toLowerCase().split(/\s+/).filter((t) => t && t !== '-');
    return rows.filter((row) => {
      const p = (row.text || row.path).toLowerCase();
      return terms.every((t) => (t[0] === '-' ? !p.includes(t.slice(1)) : p.includes(t)));
    });
  }

  function sort(rows, key, dir) {
    return [...rows].sort((a, b) => {
      const diff = typeof a[key] === 'string' ? a[key].localeCompare(b[key]) : a[key] - b[key];
      return diff * dir || a.path.localeCompare(b.path);
    });
  }

  /**
   * Groups file rows into folders. A folder sums its files; its `commits` counts
   * distinct commit times. Folders come first, each group sorted like the list.
   */
  function tree(rows, key, dir, days, now) {
    const since = days ? now - days * DAY : 0;
    const node = (path, name) => ({ path, name, folder: true, children: [], times: new Set(), lines: 0, added: 0, deleted: 0, net: 0, speed: 0, commits: 0, last: 0 });
    const root = node('', '');
    const folders = new Map([['', root]]);
    for (const row of rows) {
      const parts = row.path.split('/');
      const name = parts.pop();
      let parent = root;
      const chain = [root];
      parts.forEach((part, i) => {
        const path = parts.slice(0, i + 1).join('/');
        if (!folders.has(path)) {
          folders.set(path, node(path, part));
          parent.children.push(folders.get(path));
        }
        parent = folders.get(path);
        chain.push(parent);
      });
      parent.children.push({ ...row, name, folder: false });
      for (const folder of chain) {
        for (const k of ['lines', 'added', 'deleted', 'net', 'speed']) folder[k] += row[k];
        folder.last = Math.max(folder.last, row.last);
        for (const [t] of row.file.commits) if (t >= since) folder.times.add(t);
      }
    }
    for (const folder of folders.values()) folder.commits = folder.times.size;
    const order = (nodes) => {
      const group = (isFolder) => sort(nodes.filter((n) => n.folder === isFolder), key, dir);
      return [...group(true), ...group(false)].map((n) => (n.folder ? { ...n, children: order(n.children) } : n));
    };
    return order(root.children);
  }

  /** The rows a tree currently shows, each with its depth. `isOpen(folder, depth)` decides what expands. */
  function visible(nodes, isOpen, depth = 0) {
    return nodes.flatMap((n) => {
      const open = n.folder && isOpen(n, depth);
      return [{ ...n, depth, open }, ...(open ? visible(n.children, isOpen, depth + 1) : [])];
    });
  }

  /** One bucket per commit time, plus one for "now" if there are uncommitted changes. */
  function eventBuckets(files, times, now) {
    const stamps = files.some((f) => f.uncommitted) ? [...times, now] : times;
    const index = new Map(times.map((t, i) => [t, i]));
    const buckets = stamps.map((t) => ({ start: t, end: t, lines: 0, added: 0, deleted: 0 }));
    for (const file of files) {
      const net = new Array(buckets.length).fill(0);
      for (const [t, a, d] of file.commits) {
        const i = index.get(t);
        if (i === undefined) continue;
        buckets[i].added += a;
        buckets[i].deleted += d;
        net[i] += a - d;
      }
      if (buckets.length > times.length) net[times.length] += file.uncommitted;
      let after = 0;
      for (let i = buckets.length - 1; i >= 0; i--) {
        buckets[i].lines += Math.max(0, file.lines - after);
        after += net[i];
      }
    }
    return buckets;
  }

  /**
   * Returns one point per commit time, or day/week buckets when there are too many:
   * { start, end, lines, added, deleted } for a group of files.
   * `lines` is worked backwards from the current count, so the last point is always accurate.
   */
  function series(files, days, now) {
    const from = days ? now - days * DAY : 0;
    const times = [...new Set(files.flatMap((f) => f.commits.map((c) => c[0])).filter((t) => t >= from))].sort((a, b) => a - b);
    // Few enough commits to plot each one; otherwise fall back to day or week buckets.
    if (times.length && times.length <= MAX_EVENTS) return eventBuckets(files, times, now);

    let first = now;
    for (const f of files) if (f.commits.length) first = Math.min(first, f.commits[0][0]);
    const since = days ? now - days * DAY : first;
    const span = Math.max(DAY, now - since);
    const size = span <= 92 * DAY ? DAY : Math.max(WEEK, Math.ceil(span / 120 / WEEK) * WEEK);
    const count = Math.max(1, Math.ceil(span / size));
    const buckets = Array.from({ length: count }, (_, i) => ({
      start: now - (count - i) * size,
      end: now - (count - i - 1) * size,
      lines: 0,
      added: 0,
      deleted: 0,
    }));
    for (const file of files) {
      const net = new Array(count).fill(0);
      let after = 0;
      for (const [t, a, d] of file.commits) {
        const i = count - 1 - Math.floor(Math.max(0, now - t) / size);
        if (i < 0) continue;
        buckets[i].added += a;
        buckets[i].deleted += d;
        net[i] += a - d;
      }
      // Uncommitted changes belong to "now" (the last bucket).
      net[count - 1] += file.uncommitted;
      for (let i = count - 1; i >= 0; i--) {
        buckets[i].lines += Math.max(0, file.lines - after);
        after += net[i];
      }
    }
    return buckets;
  }

  const LANGUAGES = {
    'TypeScript': 'ts tsx mts cts', 'JavaScript': 'js jsx mjs cjs', 'Python': 'py pyi', 'Java': 'java', 'Kotlin': 'kt kts',
    'Swift': 'swift', 'Go': 'go', 'Rust': 'rs', 'C': 'c h', 'C++': 'cpp cc cxx hpp hh', 'C#': 'cs', 'Objective-C': 'm mm',
    'PHP': 'php', 'Ruby': 'rb', 'Dart': 'dart', 'Scala': 'scala', 'Lua': 'lua', 'R': 'r', 'Shell': 'sh bash zsh fish',
    'PowerShell': 'ps1', 'SQL': 'sql', 'HTML': 'html htm', 'CSS': 'css', 'SCSS': 'scss sass', 'Less': 'less', 'Vue': 'vue',
    'Svelte': 'svelte', 'Astro': 'astro', 'Markdown': 'md mdx', 'JSON': 'json jsonc json5', 'YAML': 'yml yaml', 'TOML': 'toml',
    'XML': 'xml svg plist', 'Text': 'txt',
  };
  const BY_EXTENSION = new Map(Object.entries(LANGUAGES).flatMap(([name, list]) => list.split(' ').map((ext) => [ext, name])));
  const BY_NAME = new Map([['dockerfile', 'Dockerfile'], ['makefile', 'Makefile']]);

  /** Language of a file, judged by its name; "Other" when unknown. */
  function languageOf(path) {
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    const dot = name.lastIndexOf('.');
    return BY_NAME.get(name) || (dot >= 0 && BY_EXTENSION.get(name.slice(dot + 1))) || 'Other';
  }

  /** Sums file rows by language. `share` is the percentage of all lines. */
  function languages(rows) {
    const groups = new Map();
    for (const row of rows) {
      const name = languageOf(row.path);
      if (!groups.has(name)) groups.set(name, { path: name, files: 0, lines: 0, added: 0, deleted: 0, net: 0, share: 0, members: [] });
      const g = groups.get(name);
      g.files++;
      for (const k of ['lines', 'added', 'deleted', 'net']) g[k] += row[k];
      g.members.push(row.file);
    }
    const total = rows.reduce((s, r) => s + r.lines, 0);
    return [...groups.values()].map((g) => ({ ...g, share: total ? (g.lines / total) * 100 : 0 }));
  }

  /** Lines the files had at time `t`, worked backwards like `series`. */
  function linesAt(files, t, now) {
    return files.reduce((sum, file) => {
      const after = file.commits.reduce((s, [time, a, d]) => (time > t ? s + a - d : s), t < now ? file.uncommitted : 0);
      return sum + Math.max(0, file.lines - after);
    }, 0);
  }

  /** Adds `total`: net growth summed from the start of the range up to each bucket. */
  function cumulate(buckets) {
    let total = 0;
    return buckets.map((b) => ({ ...b, total: (total += b.added - b.deleted) }));
  }

  const api = { languageOf, languages, linesAt, cumulate, metrics, commitRows, search, sort, tree, visible, series };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Model = api;
})(this);
