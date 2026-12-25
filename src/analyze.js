'use strict';
const { execFile } = require('child_process');
const fs = require('fs/promises');
const path = require('path');

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const LOG_FORMAT = '%x01%ct%x02%h%x02%an%x02%s';

function git(cwd, args) {
  return new Promise((resolve, reject) => {
    // core.fsmonitor=false: không cho config của repo chạy lệnh ngoài.
    execFile('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, maxBuffer: 512 * 1024 * 1024 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout)
    );
  });
}

function isExcluded(file, rules) {
  const parts = file.split('/');
  const name = parts[parts.length - 1];
  return rules.some((rule) => {
    if (rule.endsWith('/')) return parts.slice(0, -1).includes(rule.slice(0, -1));
    if (rule.startsWith('.')) return name.endsWith(rule);
    return name === rule;
  });
}

/** Số dòng của một file text; null nếu là binary, quá lớn hoặc không đọc được. */
async function countLines(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const buf = await fs.readFile(file);
    if (buf.subarray(0, 8000).includes(0)) return null;
    let lines = 0;
    for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) lines++;
    if (buf.length && buf[buf.length - 1] !== 10) lines++;
    return lines;
  } catch {
    return null;
  }
}

async function walk(root, rules, dir = '') {
  const out = [];
  for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name !== '.git' && !isExcluded(`${rel}/x`, rules)) out.push(...(await walk(root, rules, rel)));
    } else if (entry.isFile()) out.push(rel);
  }
  return out;
}

/**
 * Parse `git log --reverse -z --numstat -M --format=LOG_FORMAT`.
 * history: Map<path, [timestamp, added, deleted][]>, lịch sử đi theo file khi đổi tên.
 * commits: từng commit kèm [path, added, deleted] tại thời điểm commit.
 */
function parseLog(raw, exclude = []) {
  const history = new Map();
  const commits = [];
  let commit = null;
  const tokens = raw.split('\0');
  let time = 0;
  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i].replace(/^\n+/, '');
    const header = /^\x01([^\n]*)\n*([\s\S]*)$/.exec(token);
    if (header) {
      const [ct, hash, author, ...subject] = header[1].split('\x02');
      time = Number(ct);
      commit = { time, hash, author, subject: subject.join(' '), files: [] };
      commits.push(commit);
      token = header[2];
    }
    const stat = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(token);
    if (!stat) continue;
    let file = stat[3];
    if (!file) {
      // đổi tên: hai token tiếp theo là đường dẫn cũ và mới
      const from = tokens[++i];
      file = tokens[++i];
      if (history.has(from)) {
        history.set(file, history.get(from));
        history.delete(from);
      }
    }
    if (stat[1] === '-') continue; // binary
    if (!history.has(file)) history.set(file, []);
    history.get(file).push([time, Number(stat[1]), Number(stat[2])]);
    if (commit && !isExcluded(file, exclude)) commit.files.push([file, Number(stat[1]), Number(stat[2])]);
  }
  // Commit chỉ đụng file binary hoặc file bị loại trừ thì không có dòng nào để thống kê.
  return { history, commits: commits.filter((c) => c.files.length) };
}

/** Chênh lệch dòng chưa commit của từng file so với HEAD. */
function parseDiff(raw) {
  const net = new Map();
  for (const token of raw.split('\0')) {
    const stat = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(token);
    if (stat) net.set(stat[3], Number(stat[1]) - Number(stat[2]));
  }
  return net;
}

async function analyze(root, exclude = []) {
  let names;
  let history = new Map();
  let commitList = [];
  let pending = new Map();
  let warning = '';
  try {
    names = (await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])).split('\0').filter(Boolean);
  } catch {
    names = await walk(root, exclude);
    warning = 'Folder này không đọc được bằng git nên chỉ có số dòng hiện tại, không có tốc độ phát triển.';
  }
  if (!warning) {
    try {
      ({ history, commits: commitList } = parseLog(
        await git(root, ['log', '--reverse', '--date-order', '--no-merges', '--no-ext-diff', '--no-textconv', '--relative', '-M', '-z', '--numstat', `--format=${LOG_FORMAT}`, '--', '.']),
        exclude
      ));
      pending = parseDiff(
        await git(root, ['diff', '--no-ext-diff', '--no-textconv', '--relative', '--no-renames', '-z', '--numstat', 'HEAD', '--', '.'])
      );
    } catch {
      warning = 'Repo chưa có commit nên chưa có tốc độ phát triển.';
    }
  }

  const files = [];
  for (const name of new Set(names)) {
    if (isExcluded(name, exclude)) continue;
    const lines = await countLines(path.join(root, name));
    if (lines === null) continue;
    const commits = (history.get(name) || []).sort((a, b) => a[0] - b[0]);
    // File chưa được git theo dõi thì toàn bộ là phần chưa commit.
    const uncommitted = pending.has(name) ? pending.get(name) : commits.length ? 0 : lines;
    files.push({ path: name, lines, uncommitted, commits });
  }
  return { files, commits: commitList, warning, generatedAt: Math.floor(Date.now() / 1000) };
}

module.exports = { analyze, parseLog, parseDiff, isExcluded, countLines };
