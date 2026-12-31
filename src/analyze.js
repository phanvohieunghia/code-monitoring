'use strict';
const { execFile } = require('child_process');
const fs = require('fs/promises');
const path = require('path');
const { fileStats, duplicates, parseMarkerLog } = require('./content');
const { isCode, areaOf } = require('../media/model');

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const LOG_FORMAT = '%x01%ct%x02%h%x02%an%x02%s';

function git(cwd, args) {
  return new Promise((resolve, reject) => {
    // core.fsmonitor=false: stops the repo's config from running external commands.
    // GIT_OPTIONAL_LOCKS=0: background reads must not block a commit running in a terminal.
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
    execFile('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, env, maxBuffer: 512 * 1024 * 1024 }, (err, stdout) =>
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

/** Content of a text file; null if it is binary, too large or unreadable. */
async function readText(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const buf = await fs.readFile(file);
    return buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8');
  } catch {
    return null;
  }
}

function lineCount(text) {
  let lines = 0;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines++;
  if (text.length && !text.endsWith('\n')) lines++;
  return lines;
}

/** Line count of a text file; null like `readText`. */
async function countLines(file) {
  const text = await readText(file);
  return text === null ? null : lineCount(text);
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
 * history: Map<path, [timestamp, added, deleted][]>, history follows a file across renames.
 * commits: each commit with [path, added, deleted] as of that commit.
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
      // rename: the next two tokens are the old and new paths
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
  // Commits touching only binary or excluded files have no lines to count.
  return { history, commits: commits.filter((c) => c.files.length) };
}

/** Uncommitted line difference of each file against HEAD. */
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
  let todoHistory = [];
  try {
    names = (await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])).split('\0').filter(Boolean);
  } catch {
    names = await walk(root, exclude);
    warning = 'Git cannot read this folder, so only current line counts are shown, without growth rates.';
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
      todoHistory = parseMarkerLog(
        await git(root, ['-c', 'core.quotePath=false', 'log', '--no-merges', '--no-ext-diff', '--no-textconv', '--relative', '-M', '-p', '-U0', '--src-prefix=a/', '--dst-prefix=b/', '-G(TODO|FIXME)', '--pickaxe-all', '--format=%x01%ct', '--', '.']),
        (file) => isCode(file) && !isExcluded(file, exclude)
      );
    } catch {
      warning = 'This repository has no commits yet, so there are no growth rates.';
    }
  }

  const files = [];
  const sources = []; // code outside tests, searched for copies
  for (const name of new Set(names)) {
    if (isExcluded(name, exclude)) continue;
    const text = await readText(path.join(root, name));
    if (text === null) continue;
    const lines = lineCount(text);
    const code = isCode(name);
    if (code && areaOf(name) !== 'Tests') sources.push({ path: name, text });
    const commits = (history.get(name) || []).sort((a, b) => a[0] - b[0]);
    // An untracked file is entirely uncommitted.
    const uncommitted = pending.has(name) ? pending.get(name) : commits.length ? 0 : lines;
    files.push({ path: name, lines, uncommitted, commits, ...(code ? fileStats(text) : { todos: 0, branches: 0 }) });
  }
  const copies = duplicates(sources);
  for (const file of files) {
    const copy = copies.get(file.path);
    file.duplicated = copy ? copy.lines : 0;
    file.duplicatedWith = copy ? copy.with : '';
  }
  return { files, commits: commitList, todoHistory, warning, generatedAt: Math.floor(Date.now() / 1000) };
}

module.exports = { analyze, git, parseLog, parseDiff, isExcluded, countLines };
