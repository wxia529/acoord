import { Atom } from './models/atom.js';
import { Structure, editAtom, prepareStructure } from './index.js';
import { checkSite } from './builders.js';
import type { Triple } from './builders.js';
import { ELEMENT_DATA, getDefaultAtomRadius } from './utils/elementData.js';
import { BRIGHT_SCHEME } from './config/presets/color-schemes/index.js';

export interface DrawingResult {
  structure: Structure;
  ids: string[];
}

interface Fragment {
  center: string;
  neighbor: string;
  offsets: Triple[];
}

// Approximate starting geometries in angstroms. The central atom is the placement anchor.
const fragments: Record<string, Fragment> = {
  'H₂O': { center: 'O', neighbor: 'H', offsets: [[0.757, 0.586, 0], [-0.757, 0.586, 0]] },
  'OH': { center: 'O', neighbor: 'H', offsets: [[0.97, 0, 0]] },
  'CO₂': { center: 'C', neighbor: 'O', offsets: [[1.16, 0, 0], [-1.16, 0, 0]] },
  'CH₃': { center: 'C', neighbor: 'H', offsets: [[1.028, 0, 0.363], [-0.514, 0.890, 0.363], [-0.514, -0.890, 0.363]] },
  'CH₄': { center: 'C', neighbor: 'H', offsets: [[0.63, 0.63, 0.63], [0.63, -0.63, -0.63], [-0.63, 0.63, -0.63], [-0.63, -0.63, 0.63]] },
  'NH₃': { center: 'N', neighbor: 'H', offsets: [[0.937, 0, 0.38], [-0.469, 0.812, 0.38], [-0.469, -0.812, 0.38]] },
};
export const fragmentNames = Object.keys(fragments);

function createAtom(element: string, position: Triple): Atom {
  if (!Object.hasOwn(ELEMENT_DATA, element)) throw new Error('Unknown element: ' + element);
  return new Atom(element, ...position, undefined, {
    color: BRIGHT_SCHEME.colors[element] ?? '#C0C0C0', radius: getDefaultAtomRadius(element),
  });
}

function fragmentFor(name: string): Structure {
  if (!Object.hasOwn(fragments, name)) throw new Error('Unknown fragment');
  const fragment = fragments[name];
  const molecule = new Structure(name);
  const center = createAtom(fragment.center, [0, 0, 0]);
  molecule.addAtom(center);
  for (const offset of fragment.offsets) {
    const atom = createAtom(fragment.neighbor, offset);
    molecule.addAtom(atom);
    molecule.addBond(center.id, atom.id);
  }
  return molecule;
}

function editableCopy(source: Structure): Structure {
  const next = source.clone();
  next.metadata.delete('vasp.ionicVelocities');
  next.metadata.set('acoord.explicit', true);
  return next;
}

function connect(next: Structure, first: string, second: string): void {
  if (!next.addBond(first, second)) throw new Error('Choose two different atoms');
}

/** Toggle one explicit connection, retaining every other bond and its style. */
export function drawBond(source: Structure, first: string, second: string): Structure {
  if (first === second || !source.getAtom(first) || !source.getAtom(second)) {
    throw new Error('Choose two different atoms');
  }
  const next = editableCopy(source);
  if (next.hasBond(first, second)) {
    const bond = next.bonds.find(item => [item.atomId1, item.atomId2].includes(first) &&
      [item.atomId1, item.atomId2].includes(second));
    next.removeBond(first, second);
    if (bond) {
      for (const key of ['bondOrders', 'bondTypes']) {
        const value = next.metadata.get(key);
        if (value && typeof value === 'object') {
          const copy: Record<string, unknown> = { ...value };
          delete copy[bond.id];
          next.metadata.set(key, copy);
        }
      }
    }
  } else {
    connect(next, first, second);
  }
  return next;
}

/** Replace a picked atom or insert one at the clicked Cartesian position. */
export function drawAtom(source: Structure, id: string | null, position: Triple, element: string, attach?: string): DrawingResult {
  if (id) {
    const existing = source.getAtom(id);
    if (!existing) throw new Error('Select an existing atom');
    const next = editAtom(source, id, element, existing.getPosition());
    return { structure: next, ids: [id] };
  }
  if (!position.every(Number.isFinite)) throw new Error('Invalid drawing position');
  checkSite(source, position);
  const next = editableCopy(source);
  const atom = createAtom(element, position);
  next.addAtom(atom);
  if (attach) connect(next, attach, atom.id);
  return { structure: next, ids: [atom.id] };
}

/** Place a rigid fragment relative to its first atom, rotating around Cartesian z in degrees. */
export function drawFragment(
  source: Structure, fragment: string | Structure, position: Triple, angle = 0, attach?: string,
): DrawingResult {
  const model = typeof fragment === 'string' ? fragmentFor(fragment) : fragment;
  if (!model.atoms.length || source.atoms.length + model.atoms.length > 100000) throw new Error('Invalid fragment size');
  // Every new position is tested against the host and already inserted atoms.
  const comparisons = model.atoms.length * (source.atoms.length + (model.atoms.length - 1) / 2);
  if (comparisons > 5_000_000) throw new Error('Choose a smaller fragment or structure');
  if (![angle, ...position].every(Number.isFinite)) throw new Error('Invalid drawing position');
  const next = editableCopy(source);
  const anchor = model.atoms[0];
  const mapping = new Map<string, string>();
  const radians = angle * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  for (const atom of model.atoms) {
    const x = atom.x - anchor.x;
    const y = atom.y - anchor.y;
    const point: Triple = [position[0] + x * cos - y * sin, position[1] + x * sin + y * cos, position[2] + atom.z - anchor.z];
    if (!point.every(Number.isFinite)) throw new Error('Invalid drawing position');
    checkSite(next, point);
    const copy = atom.clone();
    copy.id = 'atom_' + crypto.randomUUID();
    copy.selected = false;
    copy.setPosition(...point);
    next.addAtom(copy);
    mapping.set(atom.id, copy.id);
  }
  for (const bond of model.bonds) {
    const first = mapping.get(bond.atomId1);
    const second = mapping.get(bond.atomId2);
    if (!first || !second) throw new Error('Invalid fragment bond');
    next.addBond(first, second, { color: bond.color, radius: bond.radius });
  }
  const ids = [...mapping.values()];
  if (attach) connect(next, attach, ids[0]);
  return { structure: prepareStructure(next), ids };
}
