import type { FieldInput } from 'acoord-core/io/fileSession.js';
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
  const dispose = mountField(root, () => dialog.close());
  dialog.onclose = () => {
    dispose();
    dialog.remove();
  };
}

/** Transfer field buffers once. Closing a tab also cancels in-flight computation. */
export function mountField(root: HTMLElement, close: () => void, inputs: FieldInput[] = []): () => void {
  const worker = new Worker(new URL('./volumeWorker.ts', import.meta.url), { type: 'module' });
  try {
    const dispose = mountVolume(root, {
      close,
      bound: inputs.length > 0,
      listen: (receive) => {
        worker.onmessage = (event) => receive(event.data);
        worker.onerror = (event) => receive({ command: 'gridError', message: event.message });
      },
      send: (request) =>
        worker.postMessage(
          request,
          request.command === 'openGrid' ? [request.data, ...(request.sibling ? [request.sibling] : [])] : [],
        ),
      save: (name, data) => {
        const task = name.endsWith('.png') ? savePng(name, data) : saveFile(name, data);
        void task.catch((error) => window.alert(String(error)));
      },
    });
    inputs.forEach((input, i) =>
      worker.postMessage({ ...input, command: 'openGrid', second: i === 1 }, [
        input.data,
        ...(input.sibling ? [input.sibling] : []),
      ]),
    );
    return () => {
      worker.terminate();
      dispose();
    };
  } catch (error) {
    worker.terminate();
    root.textContent = String(error);
    return () => {};
  }
}
