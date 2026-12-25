// Pure calculations shared by the webview and the tests.
(function (root) {
  'use strict';
  const DAY = 86400;
  const WEEK = 7 * DAY;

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
   * Splits the time range into day or week buckets and returns
   * { start, end, lines, added, deleted } for a group of files.
   * `lines` is worked backwards from the current count, so the last point is always accurate.
   */
  function series(files, days, now) {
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

  const api = { metrics, commitRows, search, sort, series };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Model = api;
})(this);
