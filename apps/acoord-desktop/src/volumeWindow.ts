import { mountVolume } from '../../shared/volumePanel.js';
import { saveFile, savePng } from './files.js';

/** Open a disposable volume workspace without replacing the active document. */
export function openVolumeWindow(): void {
  const dialog = document.createElement('dialog');
  dialog.style.cssText =
    'padding:0;border:0;border-radius:12px;width:94vw;height:92vh;max-width:none;max-height:none';
  dialog.setAttribute('aria-label', 'ACoord Volume');
  const root = document.createElement('div');
  dialog.append(root);
  document.body.append(dialog);
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.showModal();
  const worker = new Worker(new URL('./volumeWorker.ts', import.meta.url), { type: 'module' });
  let dispose: (() => void) | undefined;
  dialog.onclose = () => {
    worker.terminate();
    dispose?.();
    dialog.remove();
  };
  try {
    dispose = mountVolume(root, {
      close: () => dialog.close(),
      listen: (receive) => {
        worker.onmessage = (event) => receive(event.data);
        worker.onerror = (event) => receive({ command: 'gridError', message: event.message });
      },
      send: (request) => worker.postMessage(request, request.command === 'openGrid' ? [request.data] : []),
      save: (name, data) => {
        const task = name.endsWith('.png') ? savePng(name, data) : saveFile(name, data);
        void task.catch((error) => window.alert(String(error)));
      },
    });
  } catch (error) {
    dialog.close();
    window.alert(String(error));
  }
}
