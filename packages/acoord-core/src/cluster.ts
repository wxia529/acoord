import { Structure } from './models/structure.js';
import { prepareStructure } from './index.js';

type Shape = 'sphere' | 'cube' | 'octahedron';

function distance(shape: Shape, x: number, y: number, z: number): number {
  switch (shape) {
    case 'sphere': return Math.hypot(x, y, z);
    case 'cube': return Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
    case 'octahedron': return Math.abs(x) + Math.abs(y) + Math.abs(z);
  }
}

/**
 * Cut a finite cluster centered at the fractional cell midpoint and translate
 * that midpoint to the origin. Include sites on the Cartesian shape boundary.
 * Radius is the cube half-edge or sphere/octahedron vertex distance in Å.
 */
export function buildCluster(source: Structure, shape: Shape, radius: number): Structure {
  const cell = source.unitCell;
  if (!cell || !source.atoms.length || !(cell.getVolume() >= 1e-12)) {
    throw new Error('A populated, nonsingular unit cell is required');
  }
  if (!Number.isFinite(radius) || radius <= 0) { throw new Error('Radius must be positive and finite'); }
  const result = new Structure(`${source.name}_${shape}`, false);
  const [a, b, c] = cell.getLatticeVectors();
  // Rows of the inverse lattice project the Cartesian bounding cube into
  // fractional space, including long translations from nearly parallel axes.
  const x = cell.cartesianToFractional(1, 0, 0);
  const y = cell.cartesianToFractional(0, 1, 0);
  const z = cell.cartesianToFractional(0, 0, 1);
  const limit = radius + 1e-9;
  const bounds = x.map((value, i) => limit * (Math.abs(value) + Math.abs(y[i]) + Math.abs(z[i])));
  if (bounds.some(bound => !Number.isFinite(bound) || bound > 1000000)) {
    throw new Error('Cluster translation range is too large');
  }
  let remaining = 2000000;
  for (const atom of source.atoms) {
    const offset = cell.cartesianToFractional(...atom.getPosition()).map(value => value - Math.floor(value) - 0.5);
    const min = bounds.map((bound, i) => Math.ceil(-bound - offset[i]));
    const max = bounds.map((bound, i) => Math.floor(bound - offset[i]));
    remaining -= max.reduce((count, end, i) => count * (end - min[i] + 1), 1);
    if (!(remaining >= 0)) { throw new Error('Too many candidate sites for this cluster'); }
    for (let i = min[0]; i <= max[0]; i++) {
      for (let j = min[1]; j <= max[1]; j++) {
        for (let k = min[2]; k <= max[2]; k++) {
          const u = i + offset[0];
          const v = j + offset[1];
          const w = k + offset[2];
          const px = u * a[0] + v * b[0] + w * c[0];
          const py = u * a[1] + v * b[1] + w * c[1];
          const pz = u * a[2] + v * b[2] + w * c[2];
          if (distance(shape, px, py, pz) > limit) { continue; }
          if (result.atoms.length >= 100000) { throw new Error('Cluster exceeds 100000 atoms'); }
          const site = atom.clone();
          site.id = `atom_${crypto.randomUUID()}`;
          site.setPosition(px, py, pz);
          result.addAtom(site);
        }
      }
    }
  }
  if (!result.atoms.length) { throw new Error('Cluster contains no atoms at this radius'); }
  return prepareStructure(result);
}
