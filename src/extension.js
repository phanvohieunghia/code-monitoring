'use strict';
const vscode = require('vscode');
const crypto = require('crypto');
const path = require('path');
const { analyze } = require('./analyze');
const { localStatus } = require('./local');
const { localSummary } = require('../media/model');

const LIMITS = { uncommittedFiles: 10, uncommittedLines: 300, hoursSinceCommit: 4, unpushedCommits: 5, staleBranchDays: 14, fileLines: 500, filesPerCommit: 10, linesPerCommit: 400, testRatio: 20 };

function settings(folder) {
  const config = vscode.workspace.getConfiguration('codeMonitoring', folder);
  return {
    exclude: config.get('exclude', []),
    limits: Object.fromEntries(Object.entries(LIMITS).map(([key, value]) => [key, config.get(`limits.${key}`, value)])),
    statusBar: config.get('statusBar', true),
  };
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('codeMonitoring.open', async (uri) => {
      const folder = uri || (await pickFolder());
      if (folder) openDashboard(context, folder);
    }),
    vscode.commands.registerCommand('codeMonitoring.openLocal', async () => {
      const folder = currentFolder() || (await pickFolder());
      if (folder) openDashboard(context, folder, 'local');
    })
  );
  watchLocal(context);
}

/** The workspace folder of the active editor, else the first one. */
function currentFolder() {
  const active = vscode.window.activeTextEditor?.document.uri;
  return ((active && vscode.workspace.getWorkspaceFolder(active)) || vscode.workspace.workspaceFolders?.[0])?.uri;
}

/** Keeps a status bar item showing what is not yet committed or pushed. */
function watchLocal(context) {
  const item = vscode.window.createStatusBarItem('codeMonitoring.local', vscode.StatusBarAlignment.Left, 0);
  item.name = 'Code Monitoring';
  item.command = 'codeMonitoring.openLocal';

  let running = false;
  let again = false;
  let timer;
  const refresh = async () => {
    if (running) return (again = true);
    running = true;
    try {
      const folder = currentFolder();
      const { exclude, limits, statusBar } = settings(folder);
      const local = folder && statusBar ? await localStatus(folder.fsPath, exclude) : null;
      if (!local) return item.hide();
      const { files, lines, warnings } = localSummary(local, limits, Date.now() / 1000);
      const text = files ? `${files} ${files === 1 ? 'file' : 'files'} · ${lines} ${lines === 1 ? 'line' : 'lines'} uncommitted`
        : local.unpushedCount ? `${local.unpushedCount} unpushed` : 'All committed';
      item.text = `$(${warnings.length ? 'warning' : files ? 'git-commit' : local.unpushedCount ? 'cloud-upload' : 'check'}) ${text}`;
      item.tooltip = [...warnings.map((w) => w.text), 'Click to open the Local tab.'].join('\n');
      item.backgroundColor = warnings.length ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
      item.show();
    } catch {
      item.hide();
    } finally {
      running = false;
      if (again) {
        again = false;
        schedule();
      }
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 1000);
  };
  // Commits and pushes made in a terminal fire no editor event, hence the interval.
  const interval = setInterval(() => vscode.window.state.focused && schedule(), 60 * 1000);

  context.subscriptions.push(
    item,
    { dispose: () => { clearTimeout(timer); clearInterval(interval); } },
    vscode.workspace.onDidSaveTextDocument(schedule),
    vscode.workspace.onDidCreateFiles(schedule),
    vscode.workspace.onDidDeleteFiles(schedule),
    vscode.workspace.onDidRenameFiles(schedule),
    vscode.workspace.onDidChangeWorkspaceFolders(schedule),
    vscode.window.onDidChangeActiveTextEditor(schedule),
    vscode.window.onDidChangeWindowState((state) => state.focused && schedule()),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('codeMonitoring') && schedule())
  );
  schedule();
}

async function pickFolder() {
  const folders = vscode.workspace.workspaceFolders || [];
  if (folders.length === 1) return folders[0].uri;
  if (folders.length > 1) return (await vscode.window.showWorkspaceFolderPick())?.uri;
  const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false });
  return picked?.[0];
}

function openDashboard(context, folder, tab) {
  const media = vscode.Uri.joinPath(context.extensionUri, 'media');
  const panel = vscode.window.createWebviewPanel(
    'codeMonitoring',
    `Code Monitoring: ${path.basename(folder.fsPath)}`,
    vscode.ViewColumn.Active,
    { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] }
  );

  let loading = false;
  const load = async () => {
    if (loading) return;
    loading = true;
    try {
      const { exclude, limits } = settings(folder);
      const [data, local] = await Promise.all([analyze(folder.fsPath, exclude), localStatus(folder.fsPath, exclude)]);
      panel.webview.postMessage({ type: 'data', data: { ...data, local, limits }, tab });
      tab = undefined; // a reload keeps the tab the user is on
    } catch (err) {
      panel.webview.postMessage({ type: 'error', message: String(err.message || err) });
    } finally {
      loading = false;
    }
  };

  panel.webview.onDidReceiveMessage(async (msg) => {
    if (msg.type === 'ready' || msg.type === 'refresh') return load();
    if (msg.type === 'open') {
      const target = path.resolve(folder.fsPath, msg.path);
      if (!target.startsWith(path.resolve(folder.fsPath) + path.sep)) return;
      await vscode.window.showTextDocument(vscode.Uri.file(target), { viewColumn: vscode.ViewColumn.Beside });
    }
  });
  panel.webview.html = html(panel.webview, media);
}

function html(webview, media) {
  const nonce = crypto.randomBytes(16).toString('hex');
  const asset = (name) => webview.asWebviewUri(vscode.Uri.joinPath(media, name));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${asset('style.css')}">
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${asset('vendor/echarts.min.js')}"></script>
<script nonce="${nonce}" src="${asset('model.js')}"></script>
<script nonce="${nonce}" src="${asset('main.js')}"></script>
</body>
</html>`;
}

module.exports = { activate, deactivate() {} };
