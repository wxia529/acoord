import { Structure } from './models/structure.js';
import { UnitCell } from './models/unitCell.js';
import { prepareStructure } from './index.js';
import type { Triple } from './builders.js';

type Plane = 'a' | 'b' | 'c' | Triple;
const AXES: Record<'a' | 'b' | 'c', Triple> = { a: [1, 0, 0], b: [0, 1, 0], c: [0, 0, 1] };

function wrap(value: number): number {
  const part = value - Math.floor(value);
  return part > 1 - 1e-10 ? 0 : part;
}

// Return d, p and q satisfying a*p + b*q = d = gcd(a,b).
function bezout(a: number, b: number): Triple {
  let [r, s] = [Math.abs(a), Math.abs(b)];
  let [p, q] = [1, 0];
  let [x, y] = [0, 1];
  while (s) {
    const n = Math.floor(r / s);
    [r, s] = [s, r - n * s];
    [p, q] = [q, p - n * q];
    [x, y] = [y, x - n * y];
  }
  return [r, p * Math.sign(a), x * Math.sign(b)];
}

function primitive(plane: Plane): Triple {
  const indices = typeof plane === 'string' ? AXES[plane] : plane;
  if (!indices || indices.length !== 3 || !indices.every(Number.isSafeInteger) || !indices.some(Boolean)) {
    throw new Error('Enter three integer Miller indices with at least one nonzero value.');
  }
  const [h, k, l] = indices;
  const [g] = bezout(h, k);
  const [divisor] = bezout(g, l);
  const normal: Triple = [h / divisor, k / divisor, l / divisor];
  if (normal.some(index => Math.abs(index) > 10000)) {
    throw new Error('Reduced Miller indices must be between −10000 and 10000.');
  }
  return normal;
}

function dot(a: Triple, b: Triple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Clip the selected periodic Miller plane to the twelve edges of the original cell. */
export function surfaceSection(cell: UnitCell, plane: Plane, offset: number): {
  vertices: Triple[];
  step: Triple;
} {
  const indices = primitive(plane);
  if (!Number.isFinite(offset) || offset < 0 || offset > 1) { throw new Error('Invalid surface offset'); }
  // Stay in one period so the polygon moves continuously during a drag.
  const center = (indices[0] + indices[1] + indices[2]) / 2;
  const level = Math.floor(center) + offset;
  const corners: Triple[] = [];
  for (let axis = 0; axis < 3; axis++) {
    if (!indices[axis]) { continue; }
    for (const a of [0, 1]) {
      for (const b of [0, 1]) {
        const site: Triple = [0, 0, 0];
        site[(axis + 1) % 3] = a;
        site[(axis + 2) % 3] = b;
        const value = (level - dot(indices, site)) / indices[axis];
        if (value < 0 || value > 1) { continue; }
        site[axis] = value;
        if (!corners.some(row => row.every((v, i) => Math.abs(v - site[i]) < 1e-10))) {
          corners.push(site);
        }
      }
    }
  }
  // Dropping the dominant normal component gives a nonsingular planar projection.
  const axis = indices.map(Math.abs).indexOf(Math.max(...indices.map(Math.abs)));
  const x = (axis + 1) % 3;
  const y = (axis + 2) % 3;
  const cx = corners.reduce((sum, point) => sum + point[x], 0) / corners.length;
  const cy = corners.reduce((sum, point) => sum + point[y], 0) / corners.length;
  const angle = (point: Triple): number => Math.atan2(point[y] - cy, point[x] - cx);
  corners.sort((a, b) => angle(a) - angle(b));
  const vertices = corners.map(point => cell.fractionalToCartesian(...point));
  // The reciprocal normal divided by its squared length advances one period.
  const normal: Triple = [
    dot(indices, cell.cartesianToFractional(1, 0, 0)),
    dot(indices, cell.cartesianToFractional(0, 1, 0)),
    dot(indices, cell.cartesianToFractional(0, 0, 1)),
  ];
  const lengthSquared = dot(normal, normal);
  const step: Triple = [normal[0] / lengthSquared, normal[1] / lengthSquared, normal[2] / lengthSquared];
  return { vertices, step };
}

function subtract(a: Triple, b: Triple, n: number): Triple {
  return [a[0] - n * b[0], a[1] - n * b[1], a[2] - n * b[2]];
}

function surfaceBasis(cell: UnitCell, [h, k, l]: Triple): UnitCell {
  if (Math.abs(h) + Math.abs(k) + Math.abs(l) === 1) {
    // Keep the original cyclic order of lattice vectors for principal cuts.
    const cut = [h, k, l].findIndex(value => value !== 0);
    const vectors = cell.getLatticeVectors();
    const sign = h + k + l;
    return UnitCell.fromVectors([
      vectors[(cut + 1) % 3],
      vectors[(cut + 2) % 3].map(value => value * sign),
      vectors[cut].map(value => value * sign),
    ]);
  }
  const [g, p, q] = bezout(h, k);
  const [, r, s] = bezout(g, l);
  // In lattice coordinates, u × v = (h,k,l) and (h,k,l) · w = 1.
  // The resulting determinant-one basis samples every input site exactly once.
  let u = cell.fractionalToCartesian(k / g, -h / g, 0);
  let v = cell.fractionalToCartesian(p * l, q * l, -g);
  let w = cell.fractionalToCartesian(p * r, q * r, s);
  // Two-dimensional Gauss reduction shortens the in-plane lattice vectors.
  for (let step = 0; step < 64; step++) {
    if (dot(v, v) < dot(u, u)) { [u, v] = [v, [-u[0], -u[1], -u[2]]]; }
    const projection = Math.round(dot(u, v) / dot(u, u));
    if (!projection) { break; }
    v = subtract(v, u, projection);
  }
  // Keep the stacking vector near the normal for high-index surfaces.
  const areaSquared = dot(u, u) * dot(v, v) - dot(u, v) ** 2;
  const a = (dot(w, u) * dot(v, v) - dot(w, v) * dot(u, v)) / areaSquared;
  const b = (dot(w, v) * dot(u, u) - dot(w, u) * dot(u, v)) / areaSquared;
  w = subtract(subtract(w, u, Math.round(a)), v, Math.round(b));
  return UnitCell.fromVectors([u, v, w]);
}

/** Distinct starting layers in one reduced Miller period, ordered from the bottom. */
export function surfaceTerminations(structure: Structure, plane: Plane): { offset: number; elements: string[] }[] {
  const cell = structure.unitCell;
  if (!cell) { throw new Error('A populated unit cell is required'); }
  const indices = primitive(plane);
  const sites = structure.atoms.map(atom => ({
    offset: wrap(dot(indices, cell.cartesianToFractional(...atom.getPosition()))),
    element: atom.element,
  })).sort((a, b) => a.offset - b.offset);
  const layers: { offset: number; elements: string[] }[] = [];
  for (const { offset, element } of sites) {
    const previous = layers.at(-1);
    if (!previous || offset - previous.offset > 1e-8) {
      layers.push({ offset, elements: [element] });
    } else if (!previous.elements.includes(element)) {
      previous.elements.push(element);
    }
  }
  return layers;
}

/**
 * Orient the reduced Miller normal along +Z. The termination is a fractional
 * start in one interplanar period. Height is repeats times spacing plus vacuum
 * in Å. The outermost nuclei have equal clearance to the two z boundaries.
 */
export function buildSlab(
  structure: Structure,
  plane: Plane,
  repeats: number,
  vacuum: number,
  termination = 0,
): Structure {
  const cell = structure.unitCell;
  if (!cell || !structure.atoms.length) { throw new Error('A populated unit cell is required'); }
  if (!Number.isSafeInteger(repeats) || repeats < 1 || repeats * structure.atoms.length > 100000) {
    throw new Error('Use a positive integer repeat count with at most 100000 output atoms');
  }
  if (!Number.isFinite(vacuum) || vacuum < 0) { throw new Error('Invalid vacuum thickness'); }
  if (!Number.isFinite(termination) || termination < 0 || termination >= 1) {
    throw new Error('Choose a termination between 0 inclusive and 1 exclusive.');
  }
  const oriented = surfaceBasis(cell, primitive(plane));
  const [u, v, w] = new UnitCell(...oriented.getParameters()).getLatticeVectors();
  const height = w[2] * repeats + vacuum;
  if (!Number.isFinite(height) || w[2] <= 0) { throw new Error('Invalid slab height'); }
  const slab = new Structure(`${structure.name}_slab`, true);
  slab.unitCell = new UnitCell(oriented.a, oriented.b, height, 90, 90, oriented.gamma);
  let low = Infinity;
  let high = -Infinity;
  for (const atom of structure.atoms) {
    const [x, y, z] = oriented.cartesianToFractional(...atom.getPosition());
    for (let layer = 0; layer < repeats; layer++) {
      const depth = wrap(z - termination) + layer;
      const b = wrap(y + depth * w[1] / v[1]);
      const a = wrap(x + depth * (w[0] - w[1] * v[0] / v[1]) / u[0]);
      const copy = atom.clone();
      if (layer > 0) { copy.id = `atom_${crypto.randomUUID()}`; }
      copy.setPosition(a * u[0] + b * v[0], b * v[1], depth * w[2]);
      low = Math.min(low, copy.z);
      high = Math.max(high, copy.z);
      slab.addAtom(copy);
    }
  }
  const shift = (height - high - low) / 2;
  for (const atom of slab.atoms) { atom.z += shift; }
  return prepareStructure(slab);
}
