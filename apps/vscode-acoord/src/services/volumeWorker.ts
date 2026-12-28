import { parentPort } from 'node:worker_threads';
import { VolumeSession, viewBuffers } from 'acoord-core/volume/session.js';
import type { VolumeRequest } from '../shared/protocol.js';

const session = new VolumeSession();
parentPort?.on('message', (request: VolumeRequest) => {
  const response = session.handle(request);
  parentPort?.postMessage(response, viewBuffers(response));
});
