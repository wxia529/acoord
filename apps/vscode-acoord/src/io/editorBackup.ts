import { Structure } from '../models/structure.js';
import { FileManager } from './fileManager.js';
import { FrameIndex } from './frameIndex.js';

type Snapshot = ReturnType<Structure['toJSON']>;
interface Backup {
  activeIndex: number;
  frames?: Snapshot[];
  source?: string;
  edits?: [number, Snapshot][];
}

/** Keep the original text once, plus snapshots for edited frames only. */
export function encodeBackup(frames: Structure[], activeIndex: number): string {
  const store = FrameIndex.lookup(frames);
  const backup: Backup = store?.source !== undefined
    ? { activeIndex, source: store.source, edits: Array.from(store.edits, ([i, frame]) => [i, frame.toJSON()]) }
    : { activeIndex, frames: frames.map(frame => frame.toJSON()) };
  return JSON.stringify(backup, (_, value: unknown) =>
    value instanceof Map ? { acoordMapEntries: Array.from(value) } : value);
}

/** Restore both indexed backups and the original array-only backup format. */
export function decodeBackup(path: string, text: string): { frames: Structure[]; activeIndex: number } {
  const data: Backup | Snapshot[] = JSON.parse(text, (_, value: unknown) =>
    value && typeof value === 'object' && 'acoordMapEntries' in value && Array.isArray(value.acoordMapEntries)
      ? new Map(value.acoordMapEntries) : value);
  const backup = Array.isArray(data) ? { activeIndex: data.length - 1, frames: data } : data;
  const frames = backup.source !== undefined
    ? FileManager.loadEditorFrames(path, backup.source)
    : (backup.frames ?? []).map(frame => Structure.fromJSON(frame));
  const valid = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < frames.length;
  if (!valid(backup.activeIndex)) { throw new Error('Invalid backup frame index'); }
  for (const [index, snapshot] of backup.edits ?? []) {
    if (!valid(index)) { throw new Error('Invalid edited frame index'); }
    frames[index] = Structure.fromJSON(snapshot);
  }
  return { frames, activeIndex: backup.activeIndex };
}
