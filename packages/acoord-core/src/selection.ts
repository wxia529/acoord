import { prepareStructure } from './index.js';
import type { Structure } from './models/structure.js';
import type { Atom } from './models/atom.js';
import type { Triple } from './builders.js';

type Field = 'element' | 'index' | 'x' | 'y' | 'z' | 'fixed' | 'neighbors';
export interface SelectionFilter {
  field: Field;
  element?: string;
  min?: number;
  max?: number;
}

/** Match inclusive ranges, one-based atom numbers or chemical symbols. */
export function filterSites(structure: Structure, filter: SelectionFilter): string[] {
  const { field, element, min = -Infinity, max = Infinity } = filter;
  if (Number.isNaN(min) || Number.isNaN(max) || min > max) throw new Error('Invalid selection range.');
  const neighbors = new Map<string, number>();
  if (field === 'neighbors') {
    for (const bond of structure.bonds) {
      for (const id of [bond.atomId1, bond.atomId2]) neighbors.set(id, (neighbors.get(id) ?? 0) + 1);
    }
  }
  return structure.atoms.filter((atom, index) => {
    if (field === 'element') return atom.element === element;
    if (field === 'fixed') return atom.fixed;
    const value = field === 'index' ? index + 1 : field === 'neighbors' ? neighbors.get(atom.id) ?? 0 : atom[field];
    return value >= min && value <= max;
  }).map(atom => atom.id);
}

function sites(structure: Structure, ids: string[]): Atom[] {
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error('Select distinct atoms.');
  return ids.map(id => {
    const atom = structure.getAtom(id);
    if (!atom) throw new Error('Atom no longer exists.');
    return atom;
  });
}

function subtract(a: Triple, b: Triple): Triple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Triple, b: Triple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross([x, y, z]: Triple, [u, v, w]: Triple): Triple {
  return [y * w - z * v, z * u - x * w, x * v - y * u];
}

function normalize(v: Triple): Triple {
  const length = Math.hypot(...v);
  if (length < 1e-10 || !Number.isFinite(length)) throw new Error('Undefined direction.');
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** Ordered Cartesian distance (Å), angle or signed dihedral (degrees). */
export function measureSites(structure: Structure, ids: string[]): number {
  if (ids.length < 2 || ids.length > 4) throw new Error('Select two to four atoms in order.');
  const [a, b, c, d] = sites(structure, ids).map(atom => atom.getPosition());
  const ba = subtract(a, b);
  if (!c) return Math.hypot(...ba);
  const bc = normalize(subtract(c, b));
  const degrees = 180 / Math.PI;
  if (!d) {
    const u = normalize(ba);
    return Math.atan2(Math.hypot(...cross(u, bc)), dot(u, bc)) * degrees;
  }
  const first = normalize(cross(ba, bc));
  const last = normalize(cross(subtract(d, c), bc));
  return Math.atan2(dot(cross(first, last), bc), dot(first, last)) * degrees;
}

export interface Transform {
  offset: Triple;
  axis?: Triple;
  degrees?: number;
}

// Numeric keys include lattice-equivalent positions when a cell is present.
// Index the unchanged sites first so pre-existing coincident sites are tolerated.
function checkOverlaps(structure: Structure, changed: Set<string>): void {
  const seen = new Set<string>();
  const cell = structure.unitCell;
  const key = (atom: Atom): string => {
    const point = atom.getPosition();
    const coordinates = cell ? cell.cartesianToFractional(...point) : point;
    return coordinates.map(x => cell ? Math.round((x - Math.floor(x))*1e9) % 1e9 : Math.round(x*1e8)).join(',');
  };
  for (const atom of structure.atoms) if (!changed.has(atom.id)) seen.add(key(atom));
  for (const atom of structure.atoms) {
    if (!changed.has(atom.id)) continue;
    const site = key(atom);
    if (seen.has(site)) throw new Error('This site is already occupied.');
    seen.add(site);
  }
}

/** Compute a drag preview without cloning the host structure or rebuilding bonds. */
export function transformPositions(source: Structure, ids: string[], transform: Transform): Map<string, Triple> {
  const { offset, degrees = 0 } = transform;
  if (![...offset, degrees].every(Number.isFinite)) throw new Error('Enter finite values.');
  const positions = new Map<string, Triple>();
  const group = sites(source, ids);
  const center: Triple = [0, 0, 0];
  for (const atom of group) {
    center[0] += atom.x / group.length;
    center[1] += atom.y / group.length;
    center[2] += atom.z / group.length;
  }
  const axis = normalize(transform.axis ?? [0, 0, 1]);
  const angle = degrees * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (const atom of group) {
    const relative = subtract(atom.getPosition(), center);
    const tangent = cross(axis, relative);
    const projection = dot(axis, relative) * (1 - cos);
    const position = relative.map((v, k) =>
      center[k] + v * cos + tangent[k] * sin + projection * axis[k] + offset[k]);
    positions.set(atom.id, [position[0], position[1], position[2]]);
  }
  return positions;
}

/** Rotate about the Cartesian centroid and then translate one immutable snapshot. */
export function transformSites(source: Structure, ids: string[], transform: Transform): Structure {
  const positions = transformPositions(source, ids, transform);
  const next = source.clone();
  for (const [id,position] of positions) next.getAtom(id)?.setPosition(...position);
  checkOverlaps(next, new Set(ids));
  return prepareStructure(next);
}

/** Remove a selection and all incident bonds in one edit. */
export function removeSites(source: Structure, ids: string[]): Structure {
  const removed = new Set(sites(source, ids).map(atom => atom.id));
  if (removed.size === source.atoms.length) throw new Error('Keep at least one atom.');
  const next = source.clone();
  next.atoms = next.atoms.filter(atom => !removed.has(atom.id));
  next.rebuildAtomIndex();
  next.metadata.delete('vasp.ionicVelocities');
  const retained = next.bonds.filter(bond => !removed.has(bond.atomId1) && !removed.has(bond.atomId2));
  next.clearBonds();
  for (const bond of retained) {
    const restored = next.addBond(bond.atomId1, bond.atomId2, { radius: bond.radius, color: bond.color });
    if (restored) restored.id = bond.id;
  }
  return prepareStructure(next);
}

interface Fragment {
  atoms: Atom[];
  bonds: Structure['bonds'];
  explicit: boolean;
}

/** Copy an isolated snapshot of the selected atoms and their internal bonds. */
export function copySites(source: Structure, ids: string[]): Fragment {
  const group = new Set(ids);
  return {
    atoms: sites(source, ids).map(atom => atom.clone()),
    bonds: source.bonds.filter(bond => group.has(bond.atomId1) && group.has(bond.atomId2)).map(bond => bond.clone()),
    explicit: source.metadata.get('acoord.explicit') === true,
  };
}

/** Paste a fragment with independent site IDs and remapped bond endpoints. */
export function pasteSites(source: Structure, fragment: Fragment, offset: Triple): { next: Structure; ids: string[] } {
  if (!offset.every(Number.isFinite) || !fragment.atoms.length) throw new Error('Invalid paste geometry.');
  const next = source.clone();
  const mapping = new Map<string, string>();
  for (const atom of fragment.atoms) {
    const copy = atom.clone();
    copy.id = 'atom_' + crypto.randomUUID();
    mapping.set(atom.id, copy.id);
    copy.setPosition(atom.x + offset[0], atom.y + offset[1], atom.z + offset[2]);
    next.addAtom(copy);
  }
  checkOverlaps(next, new Set(mapping.values()));
  next.metadata.delete('vasp.ionicVelocities');
  if (fragment.explicit || next.metadata.get('acoord.explicit') === true) {
    next.metadata.set('acoord.explicit', true);
    for (const bond of fragment.bonds) {
      const a = mapping.get(bond.atomId1);
      const b = mapping.get(bond.atomId2);
      if (a && b) next.addBond(a, b, { radius: bond.radius, color: bond.color });
    }
  }
  return { next: prepareStructure(next), ids: Array.from(mapping.values()) };
}
