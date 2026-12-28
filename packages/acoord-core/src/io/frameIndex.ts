import type { Structure } from '../models/structure.js';

const indexes = new WeakMap<Structure[], FrameIndex>();

/** Editor-only array view. Readers materialize frames on demand. Editors pin before mutation. */
export class FrameIndex {
  readonly frames: Structure[] = [];
  activeIndex = 0;
  readonly energies: (number | null)[] = [];
  private readonly cache = new Map<number, Structure>();
  private readonly pinned = new Map<number, Structure>();

  constructor(private readonly capacity = 6, readonly source?: string) {
    indexes.set(this.frames, this);
  }

  static lookup(frames: Structure[]): FrameIndex | undefined {
    return indexes.get(frames);
  }

  add(load: () => Structure, energy?: number): void {
    const index = this.frames.length;
    this.energies.push(energy !== undefined && Number.isFinite(energy) ? energy : null);
    Object.defineProperty(this.frames, index, {
      enumerable: true,
      get: () => {
        const fixed = this.pinned.get(index);
        if (fixed) { return fixed; }
        const frame = this.cache.get(index) ?? load();
        if (!frame.name.trim()) { frame.name = 'Created by ACoord'; }
        const value = this.energies[index];
        if (value !== null) { frame.metadata.set('energyEv', value); }
        this.cache.delete(index);
        this.cache.set(index, frame);
        if (this.cache.size > this.capacity) {
          for (const candidate of this.cache.keys()) {
            if (candidate !== this.activeIndex) { this.cache.delete(candidate); break; }
          }
        }
        return frame;
      },
      set: (frame: Structure) => {
        this.cache.delete(index);
        this.pinned.set(index, frame);
      },
    });
  }

  pin(index: number): void {
    const frame = this.frames[index];
    this.cache.delete(index);
    this.pinned.set(index, frame);
  }

  get edits(): ReadonlyMap<number, Structure> {
    return this.pinned;
  }

  get resident(): Structure[] {
    return [...this.cache.values(), ...this.pinned.values()];
  }

  setLastEnergy(value: number): void {
    if (this.energies.length && Number.isFinite(value)) { this.energies[this.energies.length - 1] = value; }
  }
}
