'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { analyze, isExcluded } = require('../src/analyze');
const { metrics, commitRows, search, sort, series } = require('../media/model');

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

test('lịch sử đi theo file khi đổi tên, tính cả phần chưa commit', async () => {
  const { dir, run, write } = repo();
  write('old name.js', 10);
  run(['add', '-A']);
  run(['commit', '-m', '1'], 60);
  run(['mv', 'old name.js', 'mới.js']);
  write('mới.js', 14);
  run(['add', '-A']);
  run(['commit', '-m', '2'], 3);
  write('mới.js', 20);
  write('untracked.js', 5);

  const { files, warning } = await analyze(dir);
  assert.strictEqual(warning, '');
  const file = files.find((f) => f.path === 'mới.js');
  assert.deepStrictEqual(file.commits.map((c) => [c[1], c[2]]), [[10, 0], [4, 0]]);
  assert.strictEqual(file.lines, 20);
  assert.strictEqual(file.uncommitted, 6);
  assert.strictEqual(files.find((f) => f.path === 'untracked.js').uncommitted, 5);

  const { commits } = await analyze(dir);
  assert.deepStrictEqual(commits.map((c) => [c.subject, c.author, c.files]), [
    ['1', 't', [['old name.js', 10, 0]]],
    ['2', 't', [['mới.js', 4, 0]]],
  ]);
  const recent = commitRows(commits, 7, now);
  assert.deepStrictEqual(recent.map((r) => [r.subject, r.added, r.total, r.files]), [['2', 4, 4, 1]]);
  assert.strictEqual(search(commitRows(commits, 0, now), 'old name').length, 1);

  const week = metrics(file, 7, now);
  assert.deepStrictEqual([week.added, week.net, week.commits, week.speed], [4, 4, 1, 4]);

  const buckets = series([file], 90, now);
  assert.strictEqual(buckets.at(-1).lines, 20);
  assert.strictEqual(buckets[0].lines, 0);
  assert.strictEqual(buckets.at(-10).lines, 10);
});

test('chỉ đọc folder con, bỏ qua binary và file bị loại trừ', async () => {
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

test('folder không có git và repo chưa commit vẫn đếm được dòng', async () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-plain-'));
  fs.writeFileSync(path.join(plain, 'a.py'), 'một\nhai');
  const noGit = await analyze(plain);
  assert.strictEqual(noGit.files[0].lines, 2);
  assert.match(noGit.warning, /git/);

  const { dir, write } = repo();
  write('a.js', 2);
  const empty = await analyze(dir);
  assert.strictEqual(empty.files[0].lines, 2);
  assert.match(empty.warning, /commit/);
});

test('search, sort và exclude', () => {
  const rows = [{ path: 'src/b.ts', lines: 5 }, { path: 'src/a.test.ts', lines: 9 }, { path: 'docs/c.md', lines: 1 }];
  assert.deepStrictEqual(search(rows, 'SRC -test').map((r) => r.path), ['src/b.ts']);
  assert.deepStrictEqual(sort(rows, 'lines', -1).map((r) => r.lines), [9, 5, 1]);
  assert.strictEqual(sort(rows, 'path', 1)[0].path, 'docs/c.md');
  assert.ok(isExcluded('a/node_modules/x.js', ['node_modules/']));
  assert.ok(isExcluded('app.min.js', ['.min.js']));
  assert.ok(!isExcluded('src/distance.js', ['dist/']));
});
