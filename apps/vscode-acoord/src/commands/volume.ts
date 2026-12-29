import * as vscode from 'vscode';
import { Worker } from 'node:worker_threads';
import { randomBytes } from 'node:crypto';
import type { VolumePanelRequest, VolumeResponse } from '../shared/protocol.js';

import { fieldName, FIELD_LIMIT, groupInputs } from 'acoord-core/io/fileSession.js';

const basename = (uri: vscode.Uri): string => uri.path.split('/').pop() ?? '';

/** Both native editor tabs and the explicit calculator use the same field session. */
export function registerVolume(context: vscode.ExtensionContext): void {
  const provider: vscode.CustomReadonlyEditorProvider = {
    openCustomDocument(uri) {
      return { uri, dispose() {} };
    },
    resolveCustomEditor(doc, panel) {
      mount(context, panel, [doc.uri]);
    },
  };
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider('acoord.fieldEditor', provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('acoord.volume', (uri?: vscode.Uri, selection?: vscode.Uri[]) => {
      const current = vscode.window.activeTextEditor?.document.uri;
      const files = selection?.length
        ? selection
        : uri
          ? [uri]
          : current && fieldName(basename(current))
            ? [current]
            : [];
      const groups = groupInputs(files, basename);
      if (!groups.length) {
        create([]);
        return;
      }
      for (const [file, sibling] of groups) {
        create(sibling ? [file, sibling] : [file]);
      }
      function create(inputs: vscode.Uri[]): void {
        const panel = vscode.window.createWebviewPanel(
          'acoord.volume',
          inputs.length ? basename(inputs[0]) : 'ACoord · Volume',
          vscode.ViewColumn.Active,
          { retainContextWhenHidden: true },
        );
        mount(context, panel, inputs);
      }
    }),
  );
}

function mount(context: vscode.ExtensionContext, panel: vscode.WebviewPanel, initial: vscode.Uri[]): void {
  const scripts = vscode.Uri.joinPath(context.extensionUri, 'out', 'webview');
  panel.webview.options = { enableScripts: true, localResourceRoots: [scripts] };
  let disposed = false;
  let mounted = false;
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
        case 'gridMounted':
        case 'pickGrid': {
          if (message.command === 'gridMounted') {
            if (mounted || !initial.length) {
              return;
            }
            mounted = true;
          }
          const second = message.command === 'pickGrid' && message.second;
          if (message.command === 'pickGrid' && !second && initial.length) {
            return;
          }
          const files =
            message.command === 'gridMounted'
              ? initial
              : ((await vscode.window.showOpenDialog({ canSelectMany: true, title: 'Open scalar grid' })) ??
                []);
          const file = files.find((f) => /\/vaspwave\.h5$/i.test(f.path)) ?? files[0];
          if (!file) {
            return;
          }
          const companion = files.find((f) => /\/vaspout\.h5$/i.test(f.path));
          if (files.length > 1 && (files.length !== 2 || !companion || !/\/vaspwave\.h5$/i.test(file.path))) {
            throw new Error('Select one grid or the vaspwave.h5 + vaspout.h5 pair');
          }
          if (
            files.length === 2 &&
            companion &&
            (await vscode.workspace.fs.stat(companion)).size > 256 * 1024 * 1024
          ) {
            throw new Error('HDF5 file limit is 256 MiB');
          }
          const sibling =
            files.length === 2 && companion
              ? new Uint8Array(await vscode.workspace.fs.readFile(companion)).buffer
              : undefined;
          if ((await vscode.workspace.fs.stat(file)).size > FIELD_LIMIT) {
            throw new Error('Grid file limit is 512 MiB');
          }
          const buffer = vscode.workspace.textDocuments.find(
            (d) => d.isDirty && d.uri.toString() === file.toString(),
          );
          const data = buffer
            ? new TextEncoder().encode(buffer.getText()).buffer
            : new Uint8Array(await vscode.workspace.fs.readFile(file)).buffer;
          if (data.byteLength > FIELD_LIMIT) {
            throw new Error('Grid file limit is 512 MiB');
          }
          if (disposed) {
            return;
          }
          worker.postMessage(
            {
              command: 'openGrid',
              name: file.path.split('/').pop(),
              second,
              data,
              sibling,
            },
            sibling ? [data, sibling] : [data],
          );
          break;
        }
        case 'saveGrid': {
          if (!/^(?:volume\.(?:cube|xsf|dx|xyz|png)|average\.csv)$/.test(message.name)) {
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
        case 'openGrid': {
          if (initial.length && !message.second) {
            return;
          }
          const { data, sibling } = message;
          if (
            !(data instanceof ArrayBuffer) ||
            data.byteLength > FIELD_LIMIT ||
            (sibling !== undefined &&
              (!(sibling instanceof ArrayBuffer) || sibling.byteLength > 256 * 1024 * 1024))
          ) {
            throw new Error('Invalid or oversized grid data');
          }
          worker.postMessage(message, sibling ? [data, sibling] : [data]);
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
    disposed = true;
    subscription.dispose();
    void worker.terminate();
  });
  webview.html = `<!doctype html><html lang="${vscode.env.language.startsWith('zh') ? 'zh' : 'en'}"><head>
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'">
      <style>body{padding:0;margin:0;height:100vh}</style></head><body data-field="${initial.length ? 1 : 0}">
      <script nonce="${nonce}" src="${script}"></script></body></html>`;
}
