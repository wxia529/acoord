import { parseStructure, Structure } from 'acoord-core';
import type { ParseReply, ParseRequest } from './parseWorker.js';

export const WORKER_THRESHOLD = 256 * 1024;

/** Isolate expensive parsing and bond generation. Cancellation terminates the job immediately. */
export async function parseFile(input: ParseRequest, signal: AbortSignal): Promise<Structure> {
  signal.throwIfAborted();
  if (input.text.length < WORKER_THRESHOLD) return parseStructure(input.name, input.text);
  const worker = new Worker(new URL('./parseWorker.ts', import.meta.url), { type: 'module' });
  let abort: () => void = () => {};
  try {
    const result = await new Promise<ParseReply>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      worker.onmessage = (event: MessageEvent<ParseReply>) => resolve(event.data);
      worker.onerror = event => reject(new Error(event.message || 'Structure worker failed'));
      worker.onmessageerror = () => reject(new Error('Could not read the structure worker result'));
      worker.postMessage(input);
    });
    if ('error' in result) throw new Error(result.error);
    return Structure.fromJSON(result.snapshot);
  } finally {
    signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}
