'use strict';
// What the text of a source file says about its health. All of it is heuristic.
const crypto = require('crypto');

const WINDOW = 6;
// A note starts its comment; a mere mention of the word, or a string, does not count.
const MARKER = /(\/\/|\/\*+|<!--|#|--\s|^\s*\*)\s*(TODO|FIXME)\b/;
const BRANCH = /\b(if|elif|for|foreach|while|case|catch|except|when)\b|&&|\|\|/g;
const COMMENT = /^(\/\/|\/\*|\*|#|<!--|--\s)/;
// Imports and lone punctuation repeat everywhere without being copied code.
const BOILERPLATE = /^(import\b|from\s.+\simport\b|using\s|package\s|export \* from\b|(const|let|var)\s.+=\s*require\()|^[\W_]*$/;

const countMarkers = (text) => text.split('\n').filter((line) => MARKER.test(line)).length;

/** Lines with a TODO/FIXME, and how many branch points the code has. */
function fileStats(text) {
  let branches = 0;
  for (const line of text.split('\n')) {
    const code = line.trim();
    if (!COMMENT.test(code)) branches += (code.match(BRANCH) || []).length;
  }
  return { todos: countMarkers(text), branches };
}

/**
 * Finds blocks of WINDOW significant lines that appear more than once.
 * `sources` is [{ path, text }]; returns Map<path, { lines, with }>.
 */
function duplicates(sources) {
  const seen = new Map();
  const marked = new Map(); // path -> { lines: Set of line numbers, partners: Map<path, count> }
  const mark = (at, partner) => {
    if (!marked.has(at.path)) marked.set(at.path, { lines: new Set(), partners: new Map() });
    const entry = marked.get(at.path);
    for (const n of at.numbers) entry.lines.add(n);
    entry.partners.set(partner, (entry.partners.get(partner) || 0) + 1);
  };
  for (const { path, text } of sources) {
    const lines = [];
    text.split('\n').forEach((raw, number) => {
      const line = raw.trim();
      if (!COMMENT.test(line) && !BOILERPLATE.test(line)) lines.push([number, line]);
    });
    for (let i = 0; i + WINDOW <= lines.length; i++) {
      const block = lines.slice(i, i + WINDOW);
      const key = crypto.createHash('sha1').update(block.map((l) => l[1]).join('\n')).digest('base64');
      const here = { path, numbers: block.map((l) => l[0]) };
      const first = seen.get(key);
      if (!first) {
        seen.set(key, here);
      } else if (first.path !== path || first.numbers[WINDOW - 1] < here.numbers[0]) {
        mark(here, first.path);
        mark(first, path);
      }
    }
  }
  return new Map([...marked].map(([path, { lines, partners }]) =>
    [path, { lines: lines.size, with: [...partners].sort((a, b) => b[1] - a[1])[0][0] }]));
}

/** Parse `git log -p -U0 --format=%x01%ct`: [time, markers added, markers removed] per commit. */
function parseMarkerLog(raw, isWanted) {
  const history = [];
  let entry = null;
  let wanted = false;
  let header = false;
  for (const line of raw.split('\n')) {
    if (line[0] === '\x01') {
      entry = [Number(line.slice(1)), 0, 0];
      history.push(entry);
      wanted = false;
    } else if (line.startsWith('diff --git ')) {
      header = true;
      wanted = false;
    } else if (header && (line.startsWith('--- ') || line.startsWith('+++ '))) {
      const file = line.slice(4).replace(/\t$/, '');
      if (file !== '/dev/null') wanted = isWanted(file.slice(2));
    } else if (line.startsWith('@@')) {
      header = false;
    } else if (!header && wanted && MARKER.test(line)) {
      if (line[0] === '+') entry[1]++;
      else if (line[0] === '-') entry[2]++;
    }
  }
  return history.filter((e) => e[1] || e[2]).sort((a, b) => a[0] - b[0]);
}

module.exports = { fileStats, duplicates, parseMarkerLog };
