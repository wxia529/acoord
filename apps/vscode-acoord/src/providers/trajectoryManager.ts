import { FrameIndex } from '../io/frameIndex.js';
import { Structure } from '../models/structure.js';
import { BondSchemeId } from '../shared/protocol.js';

export class TrajectoryManager {
  private _frames: Structure[] = [];
  private _activeIndex = 0;
  private _isEditing = false;
  private _editSnapshot: Structure | null = null;
  private _activeBondScheme: BondSchemeId | null = null;

  constructor(frames: Structure[] = [], activeIndex = 0) {
    this.set(frames, activeIndex);
  }

  set(frames: Structure[], activeIndex: number): void {
    this._frames = frames.length > 0 ? frames : [new Structure('')];
    this.setActiveIndex(activeIndex);
    this._isEditing = false;
    this._editSnapshot = null;
    this._activeBondScheme = null;
  }

  setActiveIndex(index: number): void {
    const next = Math.max(0, Math.min(this._frames.length - 1, Math.floor(index)));
    const store = FrameIndex.lookup(this._frames);
    if (store) {
      // Materialize first so a malformed frame cannot replace the visible frame.
      void this._frames[next];
      store.activeIndex = next;
    }
    this._activeIndex = next;
    this._isEditing = false;
    this._editSnapshot = null;
  }

  updateActiveFrame(structure: Structure): void {
    this._frames[this._activeIndex] = structure;
    this._isEditing = false;
    this._editSnapshot = null;
  }

  get frames(): Structure[] {
    return this._frames;
  }

  get residentFrames(): Structure[] {
    return FrameIndex.lookup(this._frames)?.resident ?? this._frames;
  }

  get energies(): (number | null)[] {
    return FrameIndex.lookup(this._frames)?.energies ?? this._frames.map(frame => {
      const value = frame.metadata.get('energyEv');
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    });
  }

  get activeIndex(): number {
    return this._activeIndex;
  }

  get activeStructure(): Structure {
    return this._frames[this._activeIndex];
  }

  get frameCount(): number {
    return this._frames.length;
  }

  get isEditing(): boolean {
    return this._isEditing;
  }

  get activeBondScheme(): BondSchemeId | null {
    return this._activeBondScheme;
  }

  set activeBondScheme(schemeId: BondSchemeId | null) {
    this._activeBondScheme = schemeId;
  }

  beginEdit(): Structure {
    if (!this._isEditing) {
      FrameIndex.lookup(this._frames)?.pin(this._activeIndex);
      this._editSnapshot = this._frames[this._activeIndex].clone();
      this._isEditing = true;
    }
    return this._frames[this._activeIndex];
  }

  /** Original frame held for the duration of a preview transaction. */
  get editSnapshot(): Structure | null {
    return this._editSnapshot;
  }

  commitEdit(): void {
    this._isEditing = false;
    this._editSnapshot = null;
  }

  rollbackEdit(): Structure {
    if (this._editSnapshot) {
      this._frames[this._activeIndex] = this._editSnapshot;
      this._editSnapshot = null;
    }
    this._isEditing = false;
    return this._frames[this._activeIndex];
  }

  static defaultFrameIndex(frames: Structure[]): number {
    if (!frames || frames.length === 0) {
      return 0;
    }
    return Math.max(0, frames.length - 1);
  }
}
