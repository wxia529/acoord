import type { Triple } from './builders.js';
import { checkSite } from './builders.js';
import type { Structure } from './models/structure.js';
import type { UnitCell } from './models/unitCell.js';
import { measureSites } from './selection.js';

export interface MouseEdit {
  ids: string[];
  kind: 'move' | 'distance' | 'angle' | 'dihedral';
  delta: Triple;
  snap: 'none' | 'grid' | 'lattice' | 'angle';
}

const EPSILON = 1e-10;

function subtract(a: Triple, b: Triple): Triple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Triple, b: Triple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross([x, y, z]: Triple, [u, v, w]: Triple): Triple {
  return [y * w - z * v, z * u - x * w, x * v - y * u];
}

function unit(vector: Triple): Triple {
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || length < EPSILON) { throw new Error('Undefined direction.'); }
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function offset(point: Triple, direction: Triple, distance: number): Triple {
  return [point[0] + direction[0] * distance, point[1] + direction[1] * distance, point[2] + direction[2] * distance];
}

// Fractional rounding alone can select a more distant image in an oblique cell.
// Bound every candidate within the initial radius using the reciprocal axes.
function closestLatticePoint(cell: UnitCell, position: Triple): Triple {
  const [x, y, z] = cell.cartesianToFractional(...position);
  let best = cell.fractionalToCartesian(Math.round(x), Math.round(y), Math.round(z));
  let distance = Math.hypot(...subtract(best, position));
  const reciprocal = [
    cell.cartesianToFractional(1, 0, 0),
    cell.cartesianToFractional(0, 1, 0),
    cell.cartesianToFractional(0, 0, 1),
  ];
  const bounds = [x, y, z].map((value, i) => {
    const radius = distance * Math.hypot(...reciprocal.map(row => row[i])) + EPSILON;
    return [Math.ceil(value - radius), Math.floor(value + radius)];
  });
  const count = bounds.reduce((n, [lo, hi]) => n * (hi - lo + 1), 1);
  if (count > 100000 || !bounds.flat().every(Number.isSafeInteger)) {
    throw new Error('Cell too skewed for lattice snapping.');
  }
  for (let a = bounds[0][0]; a <= bounds[0][1]; a++) {
    for (let b = bounds[1][0]; b <= bounds[1][1]; b++) {
      for (let c = bounds[2][0]; c <= bounds[2][1]; c++) {
        const candidate = cell.fractionalToCartesian(a, b, c);
        const length = Math.hypot(...subtract(position, candidate));
        if (length < distance - EPSILON) {
          best = candidate;
          distance = length;
        }
      }
    }
  }
  return best;
}

function translate(structure: Structure, edit: MouseEdit, positions: Triple[]): Map<string, Triple> {
  const anchor = positions[0];
  const target = offset(anchor, edit.delta, 1);
  let delta = edit.delta;
  if (edit.snap === 'grid') {
    const [x, y, z] = target;
    delta = subtract([Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(z * 10) / 10], anchor);
  } else if (edit.snap === 'lattice') {
    if (!structure.unitCell || !(structure.unitCell.getVolume() > EPSILON)) {
      throw new Error('Lattice snapping requires a valid unit cell.');
    }
    delta = subtract(closestLatticePoint(structure.unitCell, target), anchor);
  }
  const result = new Map<string, Triple>();
  positions.forEach((point, i) => result.set(edit.ids[i], offset(point, delta, 1)));
  return result;
}

function rotate(point: Triple, center: Triple, axis: Triple, degrees: number): Triple {
  const vector = subtract(point, center);
  const radians = degrees * (Math.PI / 180);
  const cos = Math.cos(radians);
  const tangent = cross(axis, vector);
  const projected = offset(center, axis, dot(axis, vector) * (1 - cos));
  return offset(offset(projected, vector, cos), tangent, Math.sin(radians));
}

function moveEndpoint(structure: Structure, edit: MouseEdit, [a, b, c, d]: Triple[]): Triple {
  const value = measureSites(structure, edit.ids);
  const proposed = value + edit.delta[0];
  if (!Number.isFinite(proposed)) { throw new Error('Enter finite values.'); }
  if (edit.kind === 'distance') {
    const length = edit.snap === 'grid' ? Math.round(proposed * 10) / 10 : proposed;
    if (length <= EPSILON) { throw new Error('Distance must stay positive.'); }
    return offset(a, unit(subtract(b, a)), length);
  }
  const angle = edit.snap === 'angle' ? 15 * Math.round(proposed / 15) : proposed;
  if (edit.kind === 'angle') {
    if (angle < 0 || angle > 180) { throw new Error('Angle must be between 0 and 180 degrees.'); }
    const ba = unit(subtract(a, b));
    const bc = unit(subtract(c, b));
    const normal = cross(ba, bc);
    // Linear triples have no unique bending plane. Choose the Cartesian axis
    // least aligned with the fixed arm, keeping the preview deterministic.
    if (Math.hypot(...normal) < EPSILON) {
      const helper: Triple = [0, 0, 0];
      const components = ba.map(Math.abs);
      helper[components.indexOf(Math.min(...components))] = 1;
      return offset(b, rotate(ba, [0, 0, 0], unit(cross(ba, helper)), angle), Math.hypot(...subtract(c, b)));
    }
    return rotate(c, b, unit(normal), angle - value);
  }
  // Positive rotation about B→C increases the signed torsion used by measureSites.
  return rotate(d, c, unit(subtract(c, b)), (angle - value) % 360);
}

// Use one occupied-site index for a whole rigid group. A site vacated by a
// member of the same group remains available, including periodic copies.
function checkGroup(structure: Structure, positions: Map<string, Triple>): void {
  const cell = structure.unitCell;
  const occupied = new Set<string>();
  const key = (position: Triple): string => {
    const coordinates = cell ? cell.cartesianToFractional(...position) : position;
    return coordinates.map(value => cell
      ? Math.round((value - Math.floor(value)) * 1e9) % 1e9
      : Math.round(value * 1e8)).join(',');
  };
  for (const atom of structure.atoms) {
    if (!positions.has(atom.id)) { occupied.add(key(atom.getPosition())); }
  }
  for (const point of positions.values()) {
    const site = key(point);
    if (occupied.has(site)) { throw new Error('This site is already occupied.'); }
    occupied.add(site);
  }
}

/**
 * Resolve an ordered mouse edit relative to an immutable drag-start snapshot.
 * Move snaps the first selected atom to a 0.1 Å Cartesian grid or lattice node.
 * Scalar edits move only the last site. Distance snaps to 0.1 Å and angles to
 * 15° absolute intervals. The result contains final Cartesian positions.
 */
export function resolveMouseEdit(structure: Structure, edit: MouseEdit): Map<string, Triple> {
  const { ids, kind, snap, delta } = edit;
  if (!Array.isArray(delta) || delta.length !== 3 || ![delta[0], delta[1], delta[2]].every(Number.isFinite)) {
    throw new Error('Enter finite values.');
  }
  if (!['none', 'grid', 'lattice', 'angle'].includes(snap)) { throw new Error('Unknown snapping mode.'); }
  const counts = { move: ids.length, distance: 2, angle: 3, dihedral: 4 };
  if (!Object.hasOwn(counts, kind) || !ids.length || ids.length !== counts[kind] || new Set(ids).size !== ids.length) {
    throw new Error('Select distinct atoms in the required order.');
  }
  const points = ids.map(id => {
    const site = structure.getAtom(id);
    if (!site) { throw new Error('Atom no longer exists.'); }
    const point = site.getPosition();
    if (!point.every(Number.isFinite)) { throw new Error('Invalid atom coordinates.'); }
    return point;
  });
  const positions = kind === 'move'
    ? translate(structure, edit, points)
    : new Map([[ids[ids.length - 1], moveEndpoint(structure, edit, points)]]);
  for (const point of positions.values()) {
    if (!point.every(Number.isFinite)) { throw new Error('Invalid atom coordinates.'); }
  }
  if (positions.size === 1) {
    for (const [id, point] of positions) { checkSite(structure, point, id); }
  } else {
    checkGroup(structure, positions);
  }
  return positions;
}
