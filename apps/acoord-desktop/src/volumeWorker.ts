import { VolumeSession, viewBuffers } from 'acoord-core/volume/session.js';
import type { VolumeRequest } from 'acoord-core/shared/protocol.js';

const session = new VolumeSession();
self.onmessage = (event: MessageEvent<VolumeRequest>): void => {
  const response = session.handle(event.data);
  self.postMessage(response, { transfer: viewBuffers(response) });
};
