import { Structure } from '../models/structure.js';
import { TrajectoryManager } from './trajectoryManager.js';
import { RenderMessageBuilder } from '../renderers/renderMessageBuilder.js';

const MAX_ATOMS_FOR_UNDO = 5000;
const MAX_MEMORY_MB = 100;
const ESTIMATED_BYTES_PER_ATOM = 1024;

export class UndoManager {
  private readonly undoStack: Structure[] = [];
  private readonly redoStack: Structure[] = [];
  private readonly maxDepth: number;
  private readonly maxAtoms: number;
  private warnedAboutSize = false;

  private readonly frameIndices = new WeakMap<Structure, number>();

  constructor(maxDepth: number = 100, maxAtoms: number = MAX_ATOMS_FOR_UNDO,
    private readonly trajectory?: TrajectoryManager) {
    this.maxDepth = maxDepth;
    this.maxAtoms = maxAtoms;
  }

  private estimateMemoryUsage(structure: Structure): number {
    return structure.atoms.length * ESTIMATED_BYTES_PER_ATOM;
  }

  private canAffordUndo(structure: Structure): boolean {
    const atomCount = structure.atoms.length;
    if (atomCount > this.maxAtoms) {
      if (!this.warnedAboutSize) {
        console.warn(
          `UndoManager: Structure has ${atomCount} atoms (max: ${this.maxAtoms}). ` +
          `Undo disabled for this edit to prevent memory issues.`
        );
        this.warnedAboutSize = true;
      }
      return false;
    }

    let currentMemory = this.undoStack.reduce(
      (sum, s) => sum + this.estimateMemoryUsage(s),
      0
    );
    const newMemory = this.estimateMemoryUsage(structure);
    const maxMemoryBytes = MAX_MEMORY_MB * 1024 * 1024;

    if (currentMemory + newMemory > maxMemoryBytes) {
      while (
        this.undoStack.length > 0 &&
        currentMemory + newMemory > maxMemoryBytes
      ) {
        const removed = this.undoStack.shift();
        if (!removed) {break;}
        const removedMemory = this.estimateMemoryUsage(removed);
        currentMemory -= removedMemory;
      }
    }

    return true;
  }

  private snapshot(structure: Structure): Structure {
    const copy = structure.clone();
    if (this.trajectory) { this.frameIndices.set(copy, this.trajectory.activeIndex); }
    return copy;
  }

  push(structure: Structure): void {
    this.recordUndo(structure);
    this.redoStack.length = 0;
  }

  private recordUndo(structure: Structure): void {
    if (!this.canAffordUndo(structure)) {
      return;
    }
    this.undoStack.push(this.snapshot(structure));
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
  }

  pop(): Structure | null {
    return this.undoStack.pop() ?? null;
  }

  redo(): Structure | null {
    return this.redoStack.pop() ?? null;
  }

  pushToRedo(structure: Structure): void {
    if (!this.canAffordUndo(structure)) {
      return;
    }
    this.redoStack.push(this.snapshot(structure));
    if (this.redoStack.length > this.maxDepth) {
      this.redoStack.shift();
    }
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.warnedAboutSize = false;
  }

  get isEmpty(): boolean {
    return this.undoStack.length === 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get depth(): number {
    return this.undoStack.length;
  }

  get redoDepth(): number {
    return this.redoStack.length;
  }

  get estimatedMemoryMB(): number {
    const undoBytes = this.undoStack.reduce(
      (sum, s) => sum + this.estimateMemoryUsage(s),
      0
    );
    const redoBytes = this.redoStack.reduce(
      (sum, s) => sum + this.estimateMemoryUsage(s),
      0
    );
    return (undoBytes + redoBytes) / (1024 * 1024);
  }

  /**
   * Apply undo: pop from undo stack, push current to redo stack, update traj and renderer.
   * Returns true if an undo was applied.
   */
  applyUndo(
    traj: TrajectoryManager,
    renderer: RenderMessageBuilder,
    clearSelection: () => void
  ): boolean {
    if (this.isEmpty) {
      return false;
    }
    const previous = this.pop();
    if (!previous) {
      return false;
    }
    const index = this.frameIndices.get(previous);
    if (index !== undefined) { traj.setActiveIndex(index); }
    this.pushToRedo(traj.activeStructure);
    traj.updateActiveFrame(previous);
    renderer.setStructure(previous);
    renderer.setShowUnitCell(!!previous.unitCell);
    clearSelection();
    return true;
  }

  /**
   * Apply redo: pop from redo stack, push current to undo stack, update traj and renderer.
   * Returns true if a redo was applied.
   */
  applyRedo(
    traj: TrajectoryManager,
    renderer: RenderMessageBuilder,
    clearSelection: () => void
  ): boolean {
    if (!this.canRedo) {
      return false;
    }
    const next = this.redo();
    if (!next) {
      return false;
    }
    const index = this.frameIndices.get(next);
    if (index !== undefined) { traj.setActiveIndex(index); }
    this.recordUndo(traj.activeStructure);
    traj.updateActiveFrame(next);
    renderer.setStructure(next);
    renderer.setShowUnitCell(!!next.unitCell);
    clearSelection();
    return true;
  }
}
