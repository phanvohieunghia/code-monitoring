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
      // `area:backend` looks at the file's area; every other term looks at the text.
      const has = (t) => (t.startsWith('area:') ? !row.text && areaOf(row.path).toLowerCase().startsWith(t.slice(5)) : p.includes(t));
      return terms.every((t) => (t[0] === '-' ? !has(t.slice(1)) : has(t)));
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

  // Folder names that say which side of an app a file is on. The outermost one wins.
  const SIDES = [
    ['Frontend', /^(frontend|front-end|client|web|webapp|ui|components|pages|styles|public)$/],
    ['Backend', /^(backend|back-end|server|api|services?|controllers|routes)$/],
  ];

  /**
   * Part of the project a file belongs to, guessed from its folders, name and
   * extension. The first matching rule wins.
   */
  function areaOf(path) {
    const lower = path.toLowerCase();
    const name = lower.slice(lower.lastIndexOf('/') + 1);
    const dirs = lower.split('/').slice(0, -1);
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
    const inside = (re) => dirs.some((d) => re.test(d));

    if (inside(/^(\.github|\.circleci|\.gitlab|k8s|kubernetes|helm|terraform|ansible|deploy|deployment|infra|ci)$/)
      || /^(dockerfile|docker-compose|compose\.ya?ml|jenkinsfile|makefile|\.gitlab-ci|nginx)/.test(name) || /^(tf|tfvars|sh|bash|ps1)$/.test(ext)) return 'DevOps';
    if (/^(md|mdx|rst|adoc)$/.test(ext) || inside(/^(docs?|documentation)$/) || /^(license|notice|changelog|readme)/.test(name)) return 'Docs';
    if (inside(/^(tests?|__tests__|specs?|e2e|androidtest)$/) || /(\.(test|spec)\.|_(test|spec)\.|^test_.*\.py$)/.test(name)
      || /Tests?\.(java|kt|swift|cs|php)$/.test(path)) return 'Tests';
    if (inside(/^migrations?$/) || /^(sql|prisma)$/.test(ext)) return 'Database';
    if (inside(/^(android|ios)$/) || /^(dart|swift|m|mm)$/.test(ext)) return 'Mobile';
    if (name.startsWith('.') || /\.config\.|^requirements.*\.txt$|^(go\.mod|go\.sum|gemfile)$/.test(name)
      || /^(json|jsonc|json5|yml|yaml|toml|ini|xml|plist|properties|gradle|lock|env)$/.test(ext)) return 'Config';
    for (const dir of dirs) {
      const side = SIDES.find(([, re]) => re.test(dir));
      if (side) return side[0];
    }
    if (/^(tsx|jsx|vue|svelte|astro|html|htm|css|scss|sass|less|svg)$/.test(ext)) return 'Frontend';
    if (/^(py|java|go|rs|rb|php|cs|kt|scala|c|h|cpp|cc|cxx|hpp)$/.test(ext)) return 'Backend';
    return 'Other';
  }

  const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|java|kt|kts|swift|go|rs|c|h|cpp|cc|cxx|hpp|hh|cs|m|mm|php|rb|dart|scala|lua|r|sh|bash|zsh|ps1|sql|vue|svelte|astro)$/i;
  /** Whether a file holds program code, not data, docs or markup. */
  const isCode = (path) => CODE.test(path);

  // Unicode-aware word edges, because \b does not work around Vietnamese letters.
  const FIX = /(^|[^\p{L}])(fix(es|ed)?|bug(fix)?|hotfix|sửa lỗi|sua loi)($|[^\p{L}])/iu;
  const isSource = (path) => isCode(path) && areaOf(path) !== 'Tests';

  /** How the commits of the last `days` days were made. */
  function commitHealth(rows, limits) {
    const large = rows.filter((r) => r.files > limits.filesPerCommit || r.total > limits.linesPerCommit);
    const fixes = rows.filter((r) => FIX.test(r.subject));
    const source = rows.filter((r) => r.commit.files.some(([p]) => isSource(p)));
    const untested = source.filter((r) => !r.commit.files.some(([p]) => areaOf(p) === 'Tests'));
    const percent = (part, whole) => (whole.length ? (part.length / whole.length) * 100 : 0);
    return {
      commits: rows.length,
      large,
      largeShare: percent(large, rows),
      fixShare: percent(fixes, rows),
      untestedShare: percent(untested, source),
    };
  }

  /** Pairs of files usually changed in the same commit: a sign of a hidden dependency. */
  function coupling(rows, paths) {
    // Source files only: docs, manifests and tests change along with everything.
    const exists = new Set(paths.filter(isSource));
    const count = new Map();
    const pairs = new Map();
    for (const row of rows) {
      const files = row.commit.files.map((f) => f[0]).filter((p) => exists.has(p)).sort();
      // Sweeping commits (renames, formatting) would link everything to everything.
      if (files.length > 20) continue;
      files.forEach((a, i) => {
        count.set(a, (count.get(a) || 0) + 1);
        for (const b of files.slice(i + 1)) {
          const key = `${a}\0${b}`;
          pairs.set(key, (pairs.get(key) || 0) + 1);
        }
      });
    }
    return [...pairs]
      .map(([key, shared]) => {
        const [a, b] = key.split('\0');
        return { a, b, shared, strength: (shared / Math.min(count.get(a), count.get(b))) * 100 };
      })
      .filter((p) => p.shared >= 3 && p.strength >= 50)
      .sort((x, y) => y.shared - x.shared || y.strength - x.strength)
      .slice(0, 20);
  }

  /** File rows with the numbers the Changes and Health tabs show. */
  function healthRows(files, days, now) {
    return files.map((f) => {
      const row = metrics(f, days, now);
      return {
        ...row,
        // Big files that change often are where refactoring pays off first.
        hotspot: isCode(f.path) ? row.commits * f.lines : 0,
        churn: row.added ? (row.deleted / row.added) * 100 : 0,
        todos: f.todos || 0,
        branches: f.branches || 0,
        duplicated: f.duplicated || 0,
      };
    });
  }

  /** Whole-project health numbers. */
  function codeHealth(rows, limits) {
    const sum = (list, key) => list.reduce((s, r) => s + r[key], 0);
    const code = rows.filter((r) => isCode(r.path));
    const source = code.filter((r) => areaOf(r.path) !== 'Tests');
    const sourceLines = sum(source, 'lines');
    const testLines = sum(code, 'lines') - sourceLines;
    return {
      testRatio: sourceLines ? (testLines / sourceLines) * 100 : 0,
      long: source.filter((r) => r.lines > limits.fileLines).sort((a, b) => b.lines - a.lines),
      todos: sum(code, 'todos'),
      branches: sum(code, 'branches'),
      duplicatedShare: sourceLines ? (sum(source, 'duplicated') / sourceLines) * 100 : 0,
    };
  }

  /** Up to five things worth doing, most urgent first: { text, path?, tab? }. */
  function actions({ rows, commits, local, limits, now }) {
    const out = [];
    const health = codeHealth(rows, limits);
    if (local) {
      for (const w of localSummary(local, limits, now).warnings.slice(0, 2)) out.push({ text: w.text, tab: 'local' });
    }
    const hot = health.long.filter((r) => r.commits > 1).sort((a, b) => b.hotspot - a.hotspot)[0];
    if (hot) out.push({ text: `Split ${hot.path}: ${hot.lines} lines, changed in ${hot.commits} commits.`, path: hot.path });
    const copied = rows.filter((r) => r.duplicated >= 20).sort((a, b) => b.duplicated - a.duplicated)[0];
    if (copied) {
      const other = copied.file.duplicatedWith;
      out.push({ text: `Remove copied code: ${copied.duplicated} lines of ${copied.path} also appear ${other === copied.path ? 'elsewhere in it' : `in ${other}`}.`, path: copied.path });
    }
    const source = rows.some((r) => isSource(r.path));
    if (source && health.testRatio < limits.testRatio) {
      out.push({ text: `Add tests: ${Math.round(health.testRatio)} test lines per 100 lines of code (target ${limits.testRatio}).` });
    }
    const made = commitHealth(commits, limits);
    if (made.commits >= 5 && made.largeShare > 20) {
      out.push({ text: `Commit in smaller parts: ${Math.round(made.largeShare)}% of commits are over ${limits.filesPerCommit} files or ${limits.linesPerCommit} lines.`, tab: 'changes' });
    }
    if (!hot && health.long.length) {
      const big = health.long[0];
      out.push({ text: `Split ${big.path}: ${big.lines} lines (limit ${limits.fileLines}).`, path: big.path });
    }
    const todo = rows.filter((r) => r.todos).sort((a, b) => b.todos - a.todos)[0];
    if (todo) out.push({ text: `Clear TODO/FIXME notes: ${health.todos} in total, ${todo.todos} in ${todo.path}.`, path: todo.path });
    return out.slice(0, 5);
  }

  /** Sums file rows by group, by default the language. `share` is the percentage of all lines. */
  function languages(rows, nameOf = languageOf) {
    const groups = new Map();
    for (const row of rows) {
      const name = nameOf(row.path);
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

  /** Totals of the local state, and a message for each limit that is exceeded. */
  function localSummary(local, limits, now) {
    const added = local.files.reduce((s, f) => s + f.added, 0);
    const deleted = local.files.reduce((s, f) => s + f.deleted, 0);
    const files = local.files.length;
    const lines = added + deleted;
    // Only matters while there is something to commit.
    const hours = files && local.lastCommit ? Math.max(0, (now - local.lastCommit) / 3600) : 0;
    const stale = local.branches.filter((b) => !b.current && now - b.time > limits.staleBranchDays * DAY).length;
    const count = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : word.endsWith('ch') ? 'es' : 's'}`;
    const warnings = [
      files > limits.uncommittedFiles && ['files', `${count(files, 'file')} not committed (limit ${limits.uncommittedFiles}). Commit in smaller parts.`],
      lines > limits.uncommittedLines && ['lines', `${count(lines, 'changed line')} not committed (limit ${limits.uncommittedLines}).`],
      hours > limits.hoursSinceCommit && ['time', `Last commit was ${age(hours * 3600)} ago and there are uncommitted changes.`],
      local.unpushedCount > limits.unpushedCommits && ['unpushed', `${count(local.unpushedCount, 'commit')} only on this machine (limit ${limits.unpushedCommits}). Push them.`],
      stale > 0 && ['branches', `${count(stale, 'unmerged branch')} with no commit for over ${limits.staleBranchDays} days.`],
    ].filter(Boolean).map(([key, text]) => ({ key, text }));
    return { files, lines, added, deleted, hours, stale, warnings };
  }

  /** A duration in its largest whole unit. */
  function age(seconds) {
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
    if (seconds < 2 * DAY) return `${Math.floor(seconds / 3600)}h`;
    return `${Math.floor(seconds / DAY)}d`;
  }

  const api = { isCode, commitHealth, coupling, healthRows, codeHealth, actions, age, localSummary, areaOf, languageOf, languages, linesAt, cumulate, metrics, commitRows, search, sort, tree, visible, series };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Model = api;
})(this);
