import { Atom } from './models/atom.js';
import { Structure } from './models/structure.js';
import { FileManager } from './io/fileManager.js';
import { ELEMENT_DATA, getDefaultAtomRadius } from './utils/elementData.js';
import { BRIGHT_SCHEME } from './config/presets/color-schemes/index.js';

export { Structure, FileManager };
export { RenderMessageBuilder, type RendererState } from './renderers/renderMessageBuilder.js';

type Position = [number, number, number];

/** Normalize filenames with the same registry as the extension host. */
export function desktopFormat(name: string): string {
  const format = FileManager.resolveFormat(name, '');
  if (FileManager.isReadOnlyFormat(name)) { return 'acoord'; }
  if (format === 'lammpstrj') { return 'dump'; }
  if (format === 'tmol') { return 'coord'; }
  if (format === 'poscar') { return 'vasp'; }
  if (format === 'pwi') { return 'in'; }
  if (format === 'com') { return 'gjf'; }
  if (FileManager.getSupportedFormats().includes(format)) { return format; }
  throw new Error(`Unsupported structure format for ${name}`);
}

const MOLECULAR_FORMATS = new Set(['acoord', 'xyz', 'gjf', 'inp', 'pdb', 'cp2k', 'nw', 'gro', 'aims', 'gen', 'coord', 'qchem', 'xsf']);

/** Offer writable formats from the shared registry for the current geometry. */
export function exportOptions(structure: Structure): { id: string; label: string }[] {
  return FileManager.getExportOptions()
    .map(option => option.id === 'poscar' ? { ...option, id: 'vasp' } : option)
    .filter(option => structure.unitCell || MOLECULAR_FORMATS.has(option.id));
}

/** List properties that cannot be represented in the selected destination. */
export function exportWarnings(structure: Structure, format: string): string[] {
  return FileManager.exportWarnings([structure], format);
}

function validate(structure: Structure): void {
  if (!structure.atoms.length) { throw new Error('A structure needs at least one atom'); }
  if (structure.unitCell) {
    const volume = structure.unitCell.getVolume();
    if (!Number.isFinite(volume) || volume <= 0) { throw new Error('Invalid unit cell'); }
  }
  for (const atom of structure.atoms) {
    if (![atom.x, atom.y, atom.z].every(Number.isFinite)) {
      throw new Error(`Invalid coordinates for ${atom.element}`);
    }
  }
}

/** Validate a fresh snapshot and compute display properties. */
export function prepareStructure(structure: Structure): Structure {
  validate(structure);
  if (structure.metadata.get('acoord.explicit') === true) {
    // Manual bonds keep their style, but moving an atom can change its periodic image.
    const bonds = structure.bonds;
    structure.clearBonds();
    for (const bond of bonds) {
      const restored = structure.addBond(bond.atomId1, bond.atomId2, { radius: bond.radius, color: bond.color });
      if (restored) { restored.id = bond.id; }
    }
    return structure;
  }
  for (const atom of structure.atoms) {
    atom.color = BRIGHT_SCHEME.colors[atom.element] ?? '#C0C0C0';
    atom.radius = getDefaultAtomRadius(atom.element);
  }
  structure.calculateBonds();
  return structure;
}

/** Read a single editable structure and prepare its display bonds. */
export function parseStructure(name: string, text: string): Structure {
  const format = FileManager.resolveFormat(name, '');
  if (!text.trim()) { throw new Error('Empty structure file'); }
  if (format === 'stru' && (text.match(/^\s*ATOMIC_POSITIONS\b/gim)?.length ?? 0) > 1) {
    throw new Error('Multiple STRU position blocks are unsupported');
  }
  const frames = FileManager.loadEditorFrames(name, text);
  if (frames.length !== 1) { throw new Error('Expected a single structure frame. Open trajectories in the VS Code extension.'); }
  if (format === 'acoord') { frames[0].metadata.set('acoord.explicit', true); }
  return prepareStructure(frames[0]);
}

/** Write a structure in the format implied by its destination filename. */
export function serializeStructure(name: string, structure: Structure): string {
  validate(structure);
  const format = desktopFormat(name);
  if (FileManager.isReadOnlyFormat(name)) { throw new Error('Read-only format. Save as .acoord instead.'); }
  if (!MOLECULAR_FORMATS.has(format) && !structure.unitCell) {
    throw new Error('This format requires a unit cell');
  }
  return FileManager.saveStructure(structure, format);
}

function assignElement(atom: Atom, element: string): void {
  if (!Object.hasOwn(ELEMENT_DATA, element)) { throw new Error(`Unknown element: ${element}`); }
  atom.element = element;
  atom.color = BRIGHT_SCHEME.colors[element] ?? '#C0C0C0';
  atom.radius = getDefaultAtomRadius(element);
  atom.sourceLabel = undefined;
  atom.label = undefined;
  atom.role = 'real';
}

/** Update an atom using Cartesian coordinates in angstroms. */
export function editAtom(structure: Structure, id: string, element: string, position: Position): Structure {
  const next = structure.clone();
  const atom = next.getAtom(id);
  if (!atom) { throw new Error(`Unknown atom: ${id}`); }
  if (atom.element !== element) { assignElement(atom, element); }
  atom.setPosition(...position);
  return prepareStructure(next);
}

/** Create a snapshot with one additional atom. */
export function addAtom(structure: Structure, element: string, position: Position): Structure {
  const atom = new Atom(element, ...position);
  assignElement(atom, element);
  const next = structure.clone();
  next.addAtom(atom);
  return prepareStructure(next);
}

/** Remove an atom and its incident bonds from a new snapshot. */
export function deleteAtom(structure: Structure, id: string): Structure {
  if (!structure.getAtom(id)) { throw new Error(`Unknown atom: ${id}`); }
  const next = structure.clone();
  next.removeAtom(id);
  return prepareStructure(next);
}
