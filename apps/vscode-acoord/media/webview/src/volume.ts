import { mountVolume } from '../../../../shared/volumePanel.js';
import type { VolumePanelRequest, VolumeResponse } from 'acoord-core/shared/protocol.js';

declare function acquireVsCodeApi(): { postMessage(message: VolumePanelRequest): void };
const api = acquireVsCodeApi();
const root = document.createElement('div');
document.body.append(root);
const dispose = mountVolume(root, {
  send: (message) => api.postMessage(message),
  pick: (second) => api.postMessage({ command: 'pickGrid', second }),
  save: (name, content) => api.postMessage({ command: 'saveGrid', name, content }),
  close: () => api.postMessage({ command: 'closeGrid' }),
  listen: (receive) =>
    window.addEventListener('message', (event: MessageEvent<VolumeResponse>) => receive(event.data)),
});
window.addEventListener('pagehide', dispose, { once: true });
