import type { Structure } from '../models/structure.js';
import type { UnitCell } from '../models/unitCell.js';

type Vector = [number, number, number];

interface Displacement {
  index: number;
  element: string;
  vector: Vector;
  distance: number;
}

interface Comparison {
  rows: Displacement[];
  rmsd: number;
  maximum: number;
  volumeChange?: number;
}

function nearestImage(cell: UnitCell, delta: Vector): Vector {
  const f = cell.cartesianToFractional(...delta).map(v => v - Math.round(v));
  let best = cell.fractionalToCartesian(f[0], f[1], f[2]);
  let radius = Math.hypot(...best);
  // For a closer image each fractional component is bounded by
  // |r| times the corresponding reciprocal vector length (also for skew cells).
  const inverse = [cell.cartesianToFractional(1, 0, 0), cell.cartesianToFractional(0, 1, 0),
    cell.cartesianToFractional(0, 0, 1)];
  const bounds = f.map((v, i) => Math.floor(Math.abs(v) + radius * Math.hypot(...inverse.map(row => row[i])) + 1e-10));
  const count = bounds.reduce((n, b) => n * (2 * b + 1), 1);
  if (!Number.isFinite(count) || count > 10000) {
    throw new Error('Cell too ill-conditioned for periodic comparison. Use Cartesian mode.');
  }
  for (let i = -bounds[0]; i <= bounds[0]; i++) {
    for (let j = -bounds[1]; j <= bounds[1]; j++) {
      for (let k = -bounds[2]; k <= bounds[2]; k++) {
        const candidate = cell.fractionalToCartesian(f[0] + i, f[1] + j, f[2] + k);
        const length = Math.hypot(...candidate);
        if (length < radius) { radius = length; best = candidate; }
      }
    }
  }
  return best;
}

/** Compare matching rows without fitting. Periodic mode excludes homogeneous strain. */
export function compareStructures(reference: Structure, target: Structure, periodic: boolean): Comparison {
  if (!reference.atoms.length || reference.atoms.length !== target.atoms.length) {
    throw new Error('Structures must have the same nonzero atom count.');
  }
  const a = reference.unitCell;
  const b = target.unitCell;
  if (periodic && (!a || !b || ![a, b].every(cell => cell.getVolume() > 1e-10))) {
    throw new Error('Periodic comparison requires two valid cells.');
  }
  let sum = 0;
  let maximum = 0;
  const rows = reference.atoms.map((atom, index) => {
    const other = target.atoms[index];
    if (atom.element !== other.element || atom.role !== other.role) {
      throw new Error(`Different element or atom role at row ${index + 1}. Check atom order.`);
    }
    let vector: Vector = [other.x - atom.x, other.y - atom.y, other.z - atom.z];
    if (periodic && a && b) {
      const mapped = b.fractionalToCartesian(...a.cartesianToFractional(atom.x, atom.y, atom.z));
      vector = nearestImage(b, [other.x - mapped[0], other.y - mapped[1], other.z - mapped[2]]);
    }
    const distance = Math.hypot(...vector);
    if (!Number.isFinite(distance)) { throw new Error(`Invalid coordinates at row ${index + 1}.`); }
    sum += distance ** 2;
    maximum = Math.max(maximum, distance);
    return { index: index + 1, element: atom.element, vector, distance };
  });
  return { rows, rmsd: Math.sqrt(sum / rows.length), maximum,
    volumeChange: a && b ? b.getVolume() - a.getVolume() : undefined };
}
