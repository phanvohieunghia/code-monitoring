'use strict';
// What exists only on this machine: uncommitted changes, unpushed commits, unmerged branches.
const path = require('path');
const { git, countLines, isExcluded } = require('./analyze');

const MAX_UNPUSHED = 100;
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--relative', '-M', '-z'];
const STATUS = { A: 'Added', D: 'Deleted', R: 'Renamed' };

const split = (raw) => raw.split('\0').filter(Boolean);
const optional = (promise) => promise.then((out) => out.trim(), () => '');

/** `git diff --numstat -z -M`: Map<path, [added, deleted]>. Binary files count as 0 lines. */
function parseNumstat(raw) {
  const out = new Map();
  const tokens = raw.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const stat = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(tokens[i]);
    if (!stat) continue;
    let file = stat[3];
    if (!file) file = tokens[(i += 2)]; // rename: old path, then new path
    out.set(file, [Number(stat[1]) || 0, Number(stat[2]) || 0]);
  }
  return out;
}

/** `git diff --name-status -z -M`: Map<path, label>. */
function parseNameStatus(raw) {
  const out = new Map();
  const tokens = split(raw);
  for (let i = 0; i < tokens.length; i += 2) {
    const code = tokens[i][0];
    if (code === 'R' || code === 'C') i++; // skip the old path
    out.set(tokens[i + 1], STATUS[code] || 'Modified');
  }
  return out;
}

async function changedFiles(root, exclude, hasHead) {
  const files = [];
  const addNew = async (names, status) => {
    for (const name of names) {
      if (isExcluded(name, exclude)) continue;
      // null: binary or too large; the file still counts as a change.
      files.push({ path: name, status, added: (await countLines(path.join(root, name))) || 0, deleted: 0 });
    }
  };
  if (hasHead) {
    const [numstat, names] = await Promise.all([
      git(root, [...DIFF, '--numstat', 'HEAD', '--', '.']),
      git(root, [...DIFF, '--name-status', 'HEAD', '--', '.']),
    ]);
    const lines = parseNumstat(numstat);
    for (const [name, status] of parseNameStatus(names)) {
      if (isExcluded(name, exclude)) continue;
      const [added, deleted] = lines.get(name) || [0, 0];
      files.push({ path: name, status, added, deleted });
    }
  } else {
    await addNew(split(await git(root, ['ls-files', '-z', '--cached'])), 'Added');
  }
  await addNew(split(await git(root, ['ls-files', '-z', '--others', '--exclude-standard'])), 'Untracked');
  return files;
}

/** The branch others are merged into: the remote's default, else main or master, else HEAD. */
async function baseBranch(root) {
  const remote = await optional(git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']));
  for (const name of [remote, 'main', 'master']) {
    if (name && (await optional(git(root, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`])))) return name;
  }
  return 'HEAD';
}

/** null when the folder is not in a git repository. */
async function localStatus(root, exclude = []) {
  if ((await optional(git(root, ['rev-parse', '--is-inside-work-tree']))) !== 'true') return null;
  const hasHead = Boolean(await optional(git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])));
  const files = await changedFiles(root, exclude, hasHead);
  const hasRemote = Boolean(await optional(git(root, ['remote'])));
  const result = { files, hasRemote, lastCommit: 0, unpushed: [], unpushedCount: 0, base: '', branches: [] };
  if (!hasHead) return result;

  // "Pushed" means reachable from a remote branch as of the last fetch or push.
  const notPushed = ['--branches', 'HEAD', '--not', '--remotes'];
  const [last, count, log, base, current] = await Promise.all([
    git(root, ['log', '-1', '--format=%ct']),
    git(root, ['rev-list', '--count', ...notPushed]),
    git(root, ['log', `--max-count=${MAX_UNPUSHED}`, '--format=%ct%x00%h%x00%s', ...notPushed, '--']),
    baseBranch(root),
    optional(git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])),
  ]);
  result.lastCommit = Number(last);
  result.unpushedCount = Number(count);
  result.unpushed = log.split('\n').filter(Boolean).map((line) => {
    const [time, hash, subject] = line.split('\0');
    return { time: Number(time), hash, subject };
  });
  result.base = base;
  const refs = await git(root, ['for-each-ref', `--no-merged=${base}`, '--format=%(committerdate:unix)%00%(refname:short)', 'refs/heads']);
  result.branches = refs.split('\n').filter(Boolean)
    .map((line) => {
      const [time, name] = line.split('\0');
      return { name, time: Number(time), current: name === current };
    })
    .sort((a, b) => a.time - b.time);
  return result;
}

module.exports = { localStatus, parseNumstat, parseNameStatus };
