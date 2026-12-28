import * as vscode from 'vscode';
import { Worker } from 'node:worker_threads';
import { randomBytes } from 'node:crypto';
import type { VolumePanelRequest, VolumeResponse } from '../shared/protocol.js';

/** Register an isolated volume editor with an extension-host computation worker. */
export function registerVolume(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('acoord.volume', () => {
      const scripts = vscode.Uri.joinPath(context.extensionUri, 'out', 'webview');
      const panel = vscode.window.createWebviewPanel(
        'acoord.volume',
        'ACoord · Volume',
        vscode.ViewColumn.Active,
        { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [scripts] },
      );
      const worker = new Worker(context.asAbsolutePath('out/volumeWorker.js'));
      const webview = panel.webview;
      const nonce = randomBytes(20).toString('hex');
      const script = webview.asWebviewUri(vscode.Uri.joinPath(scripts, 'volume.js'));
      const error = (e: unknown): void => {
        void webview.postMessage({ command: 'gridError', message: String(e) });
      };
      worker.on('error', error);
      worker.on('message', (response: VolumeResponse) => void webview.postMessage(response));
      const subscription = webview.onDidReceiveMessage(async (message: VolumePanelRequest) => {
        try {
          switch (message.command) {
            case 'closeGrid':
              panel.dispose();
              break;
            case 'pickGrid': {
              const files =
                (await vscode.window.showOpenDialog({ canSelectMany: true, title: 'Open scalar grid' })) ??
                [];
              const file = files.find((f) => /\/vaspwave\.h5$/i.test(f.path)) ?? files[0];
              if (!file) {
                return;
              }
              const companion = files.find((f) => /\/vaspout\.h5$/i.test(f.path));
              if (
                files.length > 1 &&
                (files.length !== 2 || !companion || !/\/vaspwave\.h5$/i.test(file.path))
              ) {
                throw new Error('Select one grid or the vaspwave.h5 + vaspout.h5 pair');
              }
              if (companion && (await vscode.workspace.fs.stat(companion)).size > 256 * 1024 * 1024) {
                throw new Error('HDF5 file limit is 256 MiB');
              }
              const sibling =
                files.length === 2 && companion
                  ? new Uint8Array(await vscode.workspace.fs.readFile(companion)).buffer
                  : undefined;
              if ((await vscode.workspace.fs.stat(file)).size > 512 * 1024 * 1024) {
                throw new Error('Grid file limit is 512 MiB');
              }
              const data = new Uint8Array(await vscode.workspace.fs.readFile(file)).buffer;
              worker.postMessage(
                {
                  command: 'openGrid',
                  name: file.path.split('/').pop(),
                  second: !!message.second,
                  data,
                  sibling,
                },
                sibling ? [data, sibling] : [data],
              );
              break;
            }
            case 'saveGrid': {
              if (!/^(?:volume\.(?:cube|xsf|dx|png)|average\.csv)$/.test(message.name)) {
                throw new Error('Invalid grid export');
              }
              const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
              const file = await vscode.window.showSaveDialog({
                defaultUri: folder && vscode.Uri.joinPath(folder, message.name),
              });
              if (file) {
                const bytes = message.name.endsWith('.png')
                  ? Buffer.from(message.content.replace(/^data:image\/png;base64,/, ''), 'base64')
                  : Buffer.from(message.content);
                await vscode.workspace.fs.writeFile(file, bytes);
              }
              break;
            }
            case 'drawGrid':
            case 'exportGrid':
              worker.postMessage(message);
              break;
          }
        } catch (e) {
          error(e);
        }
      });
      panel.onDidDispose(() => {
        subscription.dispose();
        void worker.terminate();
      });
      webview.html = `<!doctype html><html lang="${vscode.env.language.startsWith('zh') ? 'zh' : 'en'}"><head>
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'">
      <style>body{padding:0;margin:0;height:100vh}</style></head><body>
      <script nonce="${nonce}" src="${script}"></script></body></html>`;
    }),
  );
}
