import { parseStructure } from 'acoord-core';
import type { Structure } from 'acoord-core';

export interface ParseRequest { name: string; text: string }
export type ParseReply = { snapshot: ReturnType<Structure['toJSON']> } | { error: string };

self.onmessage = (event: MessageEvent<ParseRequest>): void => {
  const { name, text } = event.data;
  try {
    const snapshot = parseStructure(name, text).toJSON();
    self.postMessage({ snapshot } satisfies ParseReply);
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) } satisfies ParseReply);
  }
};
