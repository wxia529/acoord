import { RenderMessageBuilder } from '../renderers/renderMessageBuilder.js';
import { Structure } from '../models/structure.js';
import { UndoManager } from '../providers/undoManager.js';
import { TrajectoryManager } from '../providers/trajectoryManager.js';
import { SelectionService } from './selectionService.js';
import type { BondSchemeId } from '../shared/protocol.js';
import { DEFAULT_BOND_SCHEME } from '../config/bondSchemes.js';

export class BondService {
  constructor(
    private renderer: RenderMessageBuilder,
    private trajectoryManager: TrajectoryManager,
    private undoManager: UndoManager,
    private selectionService: SelectionService
  ) {}

  createBond(atomId1: string, atomId2: string): void {
    if (!this.trajectoryManager.isEditing) {
      this.trajectoryManager.beginEdit();
    }
    const editStructure = this.trajectoryManager.activeStructure;
    
    if (!editStructure.getAtom(atomId1) || !editStructure.getAtom(atomId2) || atomId1 === atomId2) {
      return;
    }

    this.undoManager.push(editStructure);
    editStructure.addBond(atomId1, atomId2);
    this.renderer.setStructure(editStructure);
    this.selectionService.selectBond(Structure.bondKey(atomId1, atomId2));
    this.trajectoryManager.commitEdit();
  }

  deleteBond(bondKey?: string, atomIds?: string[], bondKeys?: string[]): void {
    const selectedPairs: Array<[string, string]> = [];

    if (bondKeys && Array.isArray(bondKeys)) {
      for (const bk of bondKeys) {
        if (typeof bk !== 'string') {continue;}
        const pair = Structure.bondKeyToPair(bk);
        if (pair) {
          selectedPairs.push(pair);
        }
      }
    }

    if (selectedPairs.length === 0) {
      let pair: [string, string] | null = null;
      if (typeof bondKey === 'string') {
        pair = Structure.bondKeyToPair(bondKey);
      }
      if (!pair && atomIds && Array.isArray(atomIds) && atomIds.length >= 2) {
        pair = Structure.normalizeBondPair(atomIds[0], atomIds[1]);
      }
      if (pair) {
        selectedPairs.push(pair);
      }
    }

    if (selectedPairs.length === 0) {
      return;
    }

    if (!this.trajectoryManager.isEditing) {
      this.trajectoryManager.beginEdit();
    }
    const editStructure = this.trajectoryManager.activeStructure;
    
    this.undoManager.push(editStructure);
    for (const pair of selectedPairs) {
      editStructure.removeBond(pair[0], pair[1]);
    }
    this.renderer.setStructure(editStructure);
    this.selectionService.deselectBond();
    this.trajectoryManager.commitEdit();
  }

  calculateBonds(schemeId?: BondSchemeId): void {
    if (!this.trajectoryManager.isEditing) {
      this.trajectoryManager.beginEdit();
    }
    const editStructure = this.trajectoryManager.activeStructure;
    
    this.undoManager.push(editStructure);
    
    const finalSchemeId = schemeId ?? DEFAULT_BOND_SCHEME;
    this.trajectoryManager.activeBondScheme = finalSchemeId;
    
    editStructure.calculateBonds(finalSchemeId);
    this.renderer.setStructure(editStructure);
    this.selectionService.deselectBond();
    this.trajectoryManager.commitEdit();
  }

  clearBonds(): void {
    if (!this.trajectoryManager.isEditing) {
      this.trajectoryManager.beginEdit();
    }
    const editStructure = this.trajectoryManager.activeStructure;
    
    this.undoManager.push(editStructure);
    
    this.trajectoryManager.activeBondScheme = null;
    
    for (const frame of this.trajectoryManager.residentFrames) {
      frame.clearBonds();
    }
    
    this.renderer.setStructure(editStructure);
    this.selectionService.deselectBond();
    this.trajectoryManager.commitEdit();
  }

  setBondRadius(bondKeys: string[], radius: number): void {
    if (bondKeys.length === 0 || !Number.isFinite(radius) || radius <= 0) {
      return;
    }
    const keys = Array.from(
      new Set(
        bondKeys
          .map((key) => (typeof key === 'string' ? key.trim() : ''))
          .filter((key) => key.length > 0)
      )
    );
    if (keys.length === 0) {
      return;
    }

    const currentStructure = this.trajectoryManager.activeStructure;
    const keysToUpdate = keys.filter((key) => !!currentStructure.getBond(key));
    if (keysToUpdate.length === 0) {
      return;
    }

    if (!this.trajectoryManager.isEditing) {
      this.trajectoryManager.beginEdit();
    }
    const editStructure = this.trajectoryManager.activeStructure;

    this.undoManager.push(editStructure);
    for (const key of keysToUpdate) {
      const bond = editStructure.getBond(key);
      if (bond) {
        bond.radius = radius;
      }
    }
    this.renderer.setStructure(editStructure);
    this.trajectoryManager.commitEdit();
  }

  setGlobalBondRadius(radius: number): void {
    if (!Number.isFinite(radius) || radius <= 0) {
      return;
    }

    const currentStructure = this.trajectoryManager.activeStructure;
    if (currentStructure.bonds.length === 0) {
      return;
    }

    if (!this.trajectoryManager.isEditing) {
      this.trajectoryManager.beginEdit();
    }
    const editStructure = this.trajectoryManager.activeStructure;

    this.undoManager.push(editStructure);
    for (const bond of editStructure.bonds) {
      bond.radius = radius;
    }
    this.renderer.setStructure(editStructure);
    this.trajectoryManager.commitEdit();
  }

  setBondColor(bondKeys: string[], color: string): void {
    if (bondKeys.length === 0 || !/^#[0-9a-fA-F]{6}$/.test(color)) {
      return;
    }
    const keys = Array.from(
      new Set(
        bondKeys
          .map((key) => (typeof key === 'string' ? key.trim() : ''))
          .filter((key) => key.length > 0)
      )
    );
    if (keys.length === 0) {
      return;
    }

    const currentStructure = this.trajectoryManager.activeStructure;
    const keysToUpdate = keys.filter((key) => !!currentStructure.getBond(key));
    if (keysToUpdate.length === 0) {
      return;
    }

    if (!this.trajectoryManager.isEditing) {
      this.trajectoryManager.beginEdit();
    }
    const editStructure = this.trajectoryManager.activeStructure;

    this.undoManager.push(editStructure);
    for (const key of keysToUpdate) {
      const bond = editStructure.getBond(key);
      if (bond) {
        bond.color = color;
      }
    }
    this.renderer.setStructure(editStructure);
    this.trajectoryManager.commitEdit();
  }

  resetBondColor(bondKeys: string[]): void {
    if (bondKeys.length === 0) {
      return;
    }
    const keys = Array.from(
      new Set(
        bondKeys
          .map((key) => (typeof key === 'string' ? key.trim() : ''))
          .filter((key) => key.length > 0)
      )
    );
    if (keys.length === 0) {
      return;
    }

    const currentStructure = this.trajectoryManager.activeStructure;
    const keysToUpdate = keys.filter((key) => !!currentStructure.getBond(key));
    if (keysToUpdate.length === 0) {
      return;
    }

    if (!this.trajectoryManager.isEditing) {
      this.trajectoryManager.beginEdit();
    }
    const editStructure = this.trajectoryManager.activeStructure;

    this.undoManager.push(editStructure);
    for (const key of keysToUpdate) {
      const bond = editStructure.getBond(key);
      if (bond) {
        bond.color = undefined;
      }
    }
    this.renderer.setStructure(editStructure);
    this.trajectoryManager.commitEdit();
  }

  setBondLength(atomIds: string[], length: number): void {
    if (atomIds.length < 2 || typeof length !== 'number') {
      return;
    }

    if (!this.trajectoryManager.isEditing) {
      this.trajectoryManager.beginEdit();
    }
    const editStructure = this.trajectoryManager.activeStructure;
    
    const atomA = editStructure.getAtom(atomIds[0]);
    const atomB = editStructure.getAtom(atomIds[1]);
    
    if (!atomA || !atomB) {
      return;
    }

    this.undoManager.push(editStructure);
    const dx = atomB.x - atomA.x;
    const dy = atomB.y - atomA.y;
    const dz = atomB.z - atomA.z;
    const current = Math.sqrt(dx * dx + dy * dy + dz * dz);
    
    if (current > 1e-6) {
      const scale = length / current;
      atomB.setPosition(
        atomA.x + dx * scale,
        atomA.y + dy * scale,
        atomA.z + dz * scale
      );
      this.renderer.setStructure(editStructure);
      this.trajectoryManager.commitEdit();
    }
  }
}
