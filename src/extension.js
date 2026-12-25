'use strict';
const vscode = require('vscode');
const crypto = require('crypto');
const path = require('path');
const { analyze } = require('./analyze');

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('codeMonitoring.open', async (uri) => {
      const folder = uri || (await pickFolder());
      if (folder) openDashboard(context, folder);
    })
  );
}

async function pickFolder() {
  const folders = vscode.workspace.workspaceFolders || [];
  if (folders.length === 1) return folders[0].uri;
  if (folders.length > 1) return (await vscode.window.showWorkspaceFolderPick())?.uri;
  const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false });
  return picked?.[0];
}

function openDashboard(context, folder) {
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
      const exclude = vscode.workspace.getConfiguration('codeMonitoring', folder).get('exclude', []);
      const data = await analyze(folder.fsPath, exclude);
      panel.webview.postMessage({ type: 'data', data });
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
