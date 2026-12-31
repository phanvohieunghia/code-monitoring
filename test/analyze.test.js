'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { analyze, isExcluded } = require('../src/analyze');
const { isCode, commitHealth, coupling, healthRows, codeHealth, actions, localSummary, metrics, commitRows, search, sort, tree, visible, series, cumulate, languageOf, areaOf, languages, linesAt } = require('../media/model');

const { localStatus } = require('../src/local');

const DAY = 86400;
const now = Math.floor(Date.now() / 1000);

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-'));
  const run = (args, daysAgo = 0) => {
    const date = `${now - daysAgo * DAY} +0000`;
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: dir,
      stdio: 'ignore',
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
  };
  const write = (name, lines) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), 'x\n'.repeat(lines));
  };
  run(['init']);
  return { dir, run, write };
}

test('history follows renames and counts uncommitted lines', async () => {
  const { dir, run, write } = repo();
  write('old name.js', 10);
  run(['add', '-A']);
  run(['commit', '-m', '1'], 60);
  run(['mv', 'old name.js', 'néw.js']);
  write('néw.js', 14);
  run(['add', '-A']);
  run(['commit', '-m', '2'], 3);
  write('néw.js', 20);
  write('untracked.js', 5);

  const { files, warning } = await analyze(dir);
  assert.strictEqual(warning, '');
  const file = files.find((f) => f.path === 'néw.js');
  assert.deepStrictEqual(file.commits.map((c) => [c[1], c[2]]), [[10, 0], [4, 0]]);
  assert.strictEqual(file.lines, 20);
  assert.strictEqual(file.uncommitted, 6);
  assert.strictEqual(files.find((f) => f.path === 'untracked.js').uncommitted, 5);

  const { commits } = await analyze(dir);
  assert.deepStrictEqual(commits.map((c) => [c.subject, c.author, c.files]), [
    ['1', 't', [['old name.js', 10, 0]]],
    ['2', 't', [['néw.js', 4, 0]]],
  ]);
  const recent = commitRows(commits, 7, now);
  assert.deepStrictEqual(recent.map((r) => [r.subject, r.added, r.total, r.files]), [['2', 4, 4, 1]]);
  assert.strictEqual(search(commitRows(commits, 0, now), 'old name').length, 1);

  const week = metrics(file, 7, now);
  assert.deepStrictEqual([week.added, week.net, week.commits, week.speed], [4, 4, 1, 4]);

  const buckets = series([file], 90, now);
  // one point per commit, then "now" with the uncommitted lines
  assert.deepStrictEqual(buckets.map((b) => b.lines), [10, 14, 20]);
});

test('reads only the subfolder and skips binary and excluded files', async () => {
  const { dir, run, write } = repo();
  write('sub/a.js', 3);
  write('sub/package-lock.json', 100);
  write('outside.js', 8);
  fs.writeFileSync(path.join(dir, 'sub/img.bin'), Buffer.from([0, 1, 2]));
  run(['add', '-A']);
  run(['commit', '-m', '1'], 1);

  const { files } = await analyze(path.join(dir, 'sub'), ['package-lock.json']);
  assert.deepStrictEqual(files.map((f) => [f.path, f.lines, f.commits.length]), [['a.js', 3, 1]]);
});

test('counts lines without git or without commits', async () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-plain-'));
  fs.writeFileSync(path.join(plain, 'a.py'), 'one\ntwo');
  const noGit = await analyze(plain);
  assert.strictEqual(noGit.files[0].lines, 2);
  assert.match(noGit.warning, /git/i);

  const { dir, write } = repo();
  write('a.js', 2);
  const empty = await analyze(dir);
  assert.strictEqual(empty.files[0].lines, 2);
  assert.match(empty.warning, /commit/);
});

test('search, sort and exclude', () => {
  const rows = [{ path: 'src/b.ts', lines: 5 }, { path: 'src/a.test.ts', lines: 9 }, { path: 'docs/c.md', lines: 1 }];
  assert.deepStrictEqual(search(rows, 'SRC -test').map((r) => r.path), ['src/b.ts']);
  assert.deepStrictEqual(sort(rows, 'lines', -1).map((r) => r.lines), [9, 5, 1]);
  assert.strictEqual(sort(rows, 'path', 1)[0].path, 'docs/c.md');
  assert.ok(isExcluded('a/node_modules/x.js', ['node_modules/']));
  assert.ok(isExcluded('app.min.js', ['.min.js']));
  assert.ok(!isExcluded('src/distance.js', ['dist/']));
});

test('tree sums folders and hides collapsed rows', () => {
  const row = (path, lines, times) => ({ path, lines, added: lines, deleted: 0, net: lines, speed: 1, commits: times.length, last: Math.max(...times), file: { commits: times.map((t) => [t, 1, 0]) } });
  const nodes = tree([row('a.js', 50, [1]), row('src/x.js', 3, [1, 2]), row('src/ui/y.js', 4, [2])], 'lines', -1, 0, 10);
  assert.deepStrictEqual(nodes.map((n) => [n.name, n.lines, n.commits]), [['src', 7, 2], ['a.js', 50, 1]]);
  assert.deepStrictEqual(visible(nodes, (n, depth) => depth === 0).map((n) => [n.name, n.depth]), [['src', 0], ['ui', 1], ['x.js', 1], ['a.js', 0]]);
});

test('cumulative growth sums net lines', () => {
  const buckets = [[5, 0], [0, 8], [10, 1]].map(([added, deleted], i) => ({ start: i, end: i + 1, lines: 0, added, deleted }));
  assert.deepStrictEqual(cumulate(buckets).map((b) => b.total), [5, -3, 6]);
});

test('commits on the same day stay separate; many commits fall back to buckets', () => {
  const file = (commits) => ({ lines: commits.length, uncommitted: 0, commits });
  const close = series([file([[now - 20, 1, 0], [now - 10, 1, 0]])], 90, now);
  assert.deepStrictEqual(close.map((b) => [b.end, b.lines]), [[now - 20, 1], [now - 10, 2]]);
  const many = series([file(Array.from({ length: 300 }, (_, i) => [now - 300 + i, 1, 0]))], 90, now);
  assert.strictEqual(many.length, 90);
  assert.strictEqual(many.at(-1).added, 300);
});

test('groups files by language and rebuilds past line counts', () => {
  assert.deepStrictEqual(['src/a.TSX', 'Dockerfile', '.env', 'x.unknown', 'a.min.css'].map(languageOf), ['TypeScript', 'Dockerfile', 'Other', 'Other', 'CSS']);
  const row = (path, lines) => ({ path, lines, added: lines, deleted: 0, net: lines, file: { lines, uncommitted: 0, commits: [[10, lines, 0]] } });
  const groups = languages([row('a.ts', 60), row('b.ts', 20), row('c.md', 20)]);
  assert.deepStrictEqual(groups.map((g) => [g.path, g.files, g.lines, g.share]), [['TypeScript', 2, 80, 80], ['Markdown', 1, 20, 20]]);
  assert.deepStrictEqual([linesAt(groups[0].members, 5, 20), linesAt(groups[0].members, 10, 20)], [0, 80]);
});

test('sorts files into areas and filters by area', () => {
  const cases = {
    'client/api/users.ts': 'Frontend', 'server/views/page.html': 'Backend', 'src/App.tsx': 'Frontend', 'app/models.py': 'Backend',
    '.github/workflows/ci.yml': 'DevOps', 'Dockerfile': 'DevOps', 'server/package.json': 'Config', 'README.md': 'Docs',
    'src/a.test.ts': 'Tests', 'src/UserTest.java': 'Tests', 'db/migrations/001.py': 'Database', 'ios/App.swift': 'Mobile',
    'src/latest.js': 'Other',
  };
  for (const [path, area] of Object.entries(cases)) assert.strictEqual(areaOf(path), area, path);
  const rows = [{ path: 'server/a.ts' }, { path: 'web/b.ts' }];
  assert.deepStrictEqual(search(rows, 'area:back').map((r) => r.path), ['server/a.ts']);
  assert.deepStrictEqual(search(rows, '-area:backend').map((r) => r.path), ['web/b.ts']);
});

test('local state: uncommitted, unpushed and unmerged work', async () => {
  const { dir, run, write } = repo();
  write('a.js', 10);
  write('gone.js', 3);
  write('old.js', 8);
  run(['add', '-A']);
  run(['commit', '-m', 'first'], 40);
  run(['branch', '-M', 'main']);
  run(['checkout', '-b', 'feature']);
  write('b.js', 1);
  run(['add', '-A']);
  run(['commit', '-m', 'on feature'], 30);
  run(['checkout', 'main']);
  write('a.js', 4);
  fs.rmSync(path.join(dir, 'gone.js'));
  run(['mv', 'old.js', 'new name.js']);
  write('untracked.js', 5);

  const local = await localStatus(dir);
  assert.deepStrictEqual(local.files.map((f) => [f.path, f.status, f.added, f.deleted]).sort(), [
    ['a.js', 'Modified', 0, 6], ['gone.js', 'Deleted', 0, 3], ['new name.js', 'Renamed', 0, 0], ['untracked.js', 'Untracked', 5, 0],
  ]);
  assert.deepStrictEqual([local.hasRemote, local.unpushedCount, local.base], [false, 2, 'main']);
  assert.deepStrictEqual(local.unpushed.map((c) => c.subject), ['on feature', 'first']);
  assert.deepStrictEqual(local.branches.map((b) => [b.name, b.current]), [['feature', false]]);

  const limits = { uncommittedFiles: 3, uncommittedLines: 300, hoursSinceCommit: 4, unpushedCommits: 5, staleBranchDays: 14 };
  const summary = localSummary(local, limits, now);
  assert.deepStrictEqual([summary.files, summary.lines, summary.stale], [4, 14, 1]);
  assert.deepStrictEqual(summary.warnings.map((w) => w.key), ['files', 'time', 'branches']);
});

test('local state: pushed commits, no commits yet, no git', async () => {
  const { dir, run, write } = repo();
  write('a.js', 2);
  const unborn = await localStatus(dir);
  assert.deepStrictEqual([unborn.files.map((f) => [f.status, f.added]), unborn.lastCommit], [[['Untracked', 2]], 0]);

  run(['add', '-A']);
  run(['commit', '-m', '1']);
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-remote-'));
  execFileSync('git', ['init', '--bare', remote], { stdio: 'ignore' });
  run(['remote', 'add', 'origin', remote]);
  run(['push', 'origin', 'HEAD']);
  const pushed = await localStatus(dir);
  assert.deepStrictEqual([pushed.hasRemote, pushed.unpushedCount, pushed.files], [true, 0, []]);

  assert.strictEqual(await localStatus(fs.mkdtempSync(path.join(os.tmpdir(), 'cm-plain-'))), null);
});

test('content: markers, branches, copies and TODO history', async () => {
  const { dir, run, write } = repo();
  const block = Array.from({ length: 8 }, (_, i) => `const value${i} = compute(${i});`).join('\n');
  fs.writeFileSync(path.join(dir, 'a.js'), `// TODO one\nif (a && b) {}\nconst label = 'TODO'; // not a TODO note\n${block}\n`);
  fs.writeFileSync(path.join(dir, 'b.js'), `${block}\n// FIXME two\n`);
  write('notes.md', 1);
  fs.appendFileSync(path.join(dir, 'notes.md'), 'TODO not code\n');
  run(['add', '-A']);
  run(['commit', '-m', '1'], 10);
  fs.writeFileSync(path.join(dir, 'b.js'), `${block}\n`);
  run(['commit', '-am', 'fix: two'], 2);

  const { files, todoHistory } = await analyze(dir);
  const by = Object.fromEntries(files.map((f) => [f.path, f]));
  assert.deepStrictEqual([by['a.js'].todos, by['a.js'].branches, by['b.js'].todos, by['notes.md'].todos], [1, 2, 0, 0]);
  assert.deepStrictEqual([by['a.js'].duplicated, by['b.js'].duplicated, by['a.js'].duplicatedWith], [8, 8, 'b.js']);
  assert.deepStrictEqual(todoHistory.map((e) => [e[1], e[2]]), [[2, 0], [0, 1]]);
});

test('commit health, coupling, hotspots and actions', () => {
  const limits = { uncommittedFiles: 10, uncommittedLines: 300, hoursSinceCommit: 4, unpushedCommits: 5, staleBranchDays: 14, fileLines: 500, filesPerCommit: 10, linesPerCommit: 400, testRatio: 20 };
  const commit = (i, subject, files) => ({ time: now - i, hash: `h${i}`, author: 't', subject, files: files.map((p) => [p, 1, 0]) });
  const commits = commitRows([
    commit(5, 'add', ['a.js', 'b.js']), commit(4, 'Fix: crash', ['a.js', 'b.js', 'test/a.test.js']), commit(3, 'sửa lỗi lưu', ['a.js', 'b.js']),
    commit(2, 'prefix only', ['docs.md']), { ...commit(1, 'big', ['a.js']), files: [['a.js', 900, 0]] },
  ], 0, now);
  const made = commitHealth(commits, limits);
  assert.deepStrictEqual([made.large.length, made.fixShare, made.untestedShare], [1, 40, 75]);
  assert.deepStrictEqual(coupling(commits, ['a.js', 'b.js', 'docs.md', 'test/a.test.js']), [{ a: 'a.js', b: 'b.js', shared: 3, strength: 100 }]);

  const file = (p, lines, extra) => ({ path: p, lines, uncommitted: 0, commits: [[now - 2, lines, 0], [now - 1, 0, 10]], ...extra });
  const rows = healthRows([file('big.js', 600, { todos: 2 }), file('test/big.test.js', 30), file('data.json', 9000)], 0, now);
  assert.deepStrictEqual(rows.map((r) => r.hotspot), [1200, 60, 0]);
  const health = codeHealth(rows, limits);
  assert.deepStrictEqual([health.testRatio, health.long.map((r) => r.path), health.todos], [5, ['big.js'], 2]);
  const todo = actions({ rows, commits, local: null, limits, now });
  assert.deepStrictEqual(todo.map((a) => a.text.split(' ')[0]), ['Split', 'Add', 'Clear']);
  assert.ok(isCode('src/a.TS') && !isCode('package.json'));
});
