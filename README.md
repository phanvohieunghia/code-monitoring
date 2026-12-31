# Code Monitoring

See how your code grows: line counts and growth rate for every file and every commit, read from git history inside VS Code.

## Getting started

1. Open a folder that uses git.
2. Press `Cmd+Shift+P` (Windows/Linux: `Ctrl+Shift+P`).
3. Run **Code Monitoring: Open Dashboard**.

You can also right-click a folder in the Explorer and pick the same command.

## Local tab

What exists only on your machine, so you can act on it:

- Uncommitted files and changed lines (added plus deleted, untracked files included).
- Time since the last commit.
- Commits that are not on any remote, as of your last fetch or push.
- Local branches not merged into the main branch.

A status bar item shows the uncommitted work and turns to a warning when a limit is exceeded. Click it to open this tab, or run **Code Monitoring: Open Local Changes**. The limits are settings under `codeMonitoring.limits`; turn the item off with `codeMonitoring.statusBar`.

## Health tab

- **Do next:** up to five suggestions, most urgent first.
- Test lines per 100 lines of code, long files, TODO/FIXME notes and their history, branch points (a rough measure of complexity) and copied blocks of six lines or more.

## Changes tab

- Share of large commits, fix commits (read from messages) and code commits that touch no test.
- **Hotspots** (commits × lines) and churn for each file.
- Source files usually changed together.

The numbers on these two tabs are estimates from text and history. Use them to decide where to look.

## File tab

- Charts for lines over time, net growth, cumulative growth, added/deleted lines and the top 10 files. Each point is a commit time, with the clock shown when several fall on one day; very long histories are grouped by day or week. Zoom with the slider or `Ctrl` + wheel. Charts are drawn with [Apache ECharts](https://echarts.apache.org) (Apache-2.0).
- Per file: lines, added, deleted, net, lines/week, commits, last change.
- A bar under each number compares it with the other rows.
- Click a file to see its own charts and open it.
- Switch the table between a flat **List** and a folder **Tree**. Folder rows sum their files.

## Languages tab

- Share of lines per language (by file extension) and how each language grew over time.
- Per language: files, lines, share, added, deleted, net.

## Areas tab

- The same charts and table, grouped into Frontend, Backend, Mobile, Database, DevOps, Tests, Docs, Config and Other.
- Areas are guessed from folder names, file names and extensions, so check them for your project. Click an area, or search `area:backend`, to list its files.

## Commit tab

- Per commit: message, hash, author, date, files, added and deleted lines.
- Charts for added/deleted lines and the top 10 commits.
- Click a commit to see the changes in each file.

## Filtering and sorting

- **Time range:** 7 days, 30 days, 90 days, 1 year, all time.
- **Sort:** by any column, ascending or descending.
- **Search:** several terms at once; prefix a term with `-` to exclude it. Example: `src .ts -test`.

## How numbers are calculated

- **Lines/week** = (added − deleted) / weeks in the selected range. For "All time" it starts at the file's first commit. The minimum is 1 week.
- Line counts include blank lines and comments.
- Added, deleted and commit counts cover committed changes only and skip merge commits.
- The Commit tab includes deleted files, so its totals can differ from the File tab.
- The line history is worked backwards from the current count, so past values are approximate if merges resolved conflicts.

## Settings

`codeMonitoring.exclude`: files and folders to skip. The defaults include `node_modules/`, `dist/`, `out/`, `build/`, `vendor/`, lock files and minified files. Binary files and files over 2 MB are always skipped.

## Requirements

- VS Code 1.80 or later.
- Git installed. A folder without git only shows current line counts.
- The folder must be trusted (Workspace Trust).

## Privacy

The extension reads files and git history on your machine and sends nothing anywhere.
