import { parseFrames } from './parseFrames.js';
import { prepareStructure, type Structure } from 'acoord-core';

export interface ParseRequest {
  name: string;
  text: string;
}
export type ParseReply = { snapshot: ReturnType<Structure['toJSON']>; length: number } | { error: string };

let frames: Structure[] = [];
self.onmessage = (event: MessageEvent<ParseRequest | number>): void => {
  try {
    const input = event.data;
    if (typeof input !== 'number') frames = parseFrames(input.name, input.text);
    const index = typeof input === 'number' ? input : 0;
    const snapshot = prepareStructure(frames[index]).toJSON();
    self.postMessage({ snapshot, length: frames.length } satisfies ParseReply);
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) } satisfies ParseReply);
  }
};
