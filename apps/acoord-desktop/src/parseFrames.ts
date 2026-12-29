import { FileManager, type Structure } from 'acoord-core';

/** Preserve the lazy frame index of large trajectories. */
export function parseFrames(name: string, text: string): Structure[] {
  if (!text.trim()) throw new Error('Empty structure file');
  const format = FileManager.resolveFormat(name, '');
  if (format === 'stru' && (text.match(/^\s*ATOMIC_POSITIONS\b/gim)?.length ?? 0) > 1)
    throw new Error('Multiple STRU position blocks are unsupported');
  const frames = FileManager.loadEditorFrames(name, text);
  if (!frames.length) throw new Error('No frames');
  if (format === 'acoord')
    for (const frame of frames) {
      frame.metadata.set('acoord.explicit', true);
    }
  return frames;
}
