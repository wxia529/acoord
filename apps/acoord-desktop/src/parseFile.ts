import { parseFrames } from './parseFrames.js';
import { prepareStructure, Structure } from 'acoord-core';
import type { ParseReply, ParseRequest } from './parseWorker.js';

export const WORKER_THRESHOLD = 256 * 1024;

export interface Playback {
  length: number;
  read(index: number): Promise<Structure>;
  dispose(): void;
}

/** Keep indexed trajectories in their worker. Only one frame crosses the boundary per request. */
export async function parseFile(
  input: ParseRequest,
  signal: AbortSignal,
): Promise<{ structure: Structure; frames?: Playback }> {
  signal.throwIfAborted();
  if (input.text.length < WORKER_THRESHOLD) {
    const frames = parseFrames(input.name, input.text);
    const structure = prepareStructure(frames[0]);
    return {
      structure,
      frames:
        frames.length > 1
          ? {
              length: frames.length,
              read: async (i) => prepareStructure(frames[i]),
              dispose: () => {
                frames.length = 0;
              },
            }
          : undefined,
    };
  }
  const worker = new Worker(new URL('./parseWorker.ts', import.meta.url), { type: 'module' });
  let rejectPending: ((error: Error) => void) | undefined;
  const dispose = (): void => {
    worker.terminate();
    rejectPending?.(new DOMException('Closed', 'AbortError'));
    rejectPending = undefined;
  };
  const request = (value: ParseRequest | number): Promise<Extract<ParseReply, { snapshot: unknown }>> =>
    new Promise((resolve, reject) => {
      if (rejectPending) {
        reject(new Error('Frame request already pending'));
        return;
      }
      rejectPending = reject;
      worker.onmessage = (event: MessageEvent<ParseReply>) => {
        rejectPending = undefined;
        if ('error' in event.data) reject(new Error(event.data.error));
        else resolve(event.data);
      };
      worker.onerror = (e) => {
        rejectPending = undefined;
        reject(new Error(e.message || 'Structure worker failed'));
      };
      worker.onmessageerror = () => {
        rejectPending = undefined;
        reject(new Error('Could not read the structure worker result'));
      };
      worker.postMessage(value);
    });
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const { snapshot, length } = await request(input);
    const structure = Structure.fromJSON(snapshot);
    if (length === 1) {
      dispose();
      return { structure };
    }
    return {
      structure,
      frames: { length, dispose, read: async (i) => Structure.fromJSON((await request(i)).snapshot) },
    };
  } catch (error) {
    dispose();
    throw error;
  } finally {
    signal.removeEventListener('abort', dispose);
  }
}
