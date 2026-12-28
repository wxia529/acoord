import { Structure } from './models/structure.js';
import { UnitCell } from './models/unitCell.js';
import { Atom } from './models/atom.js';
import { prepareStructure } from './index.js';

function gcd(a: number, b: number): number {
  while (b) {
    [a, b] = [b, a % b];
  }
  return a;
}

/**
 * Roll a graphene sheet into an (n,m) tube along z. The input bond length
 * is measured on the unrolled sheet. Finite tubes have open, bare ends.
 */
export function buildNanotube(
  n: number, m: number, repeats: number, bond: number, periodic: boolean,
): Structure {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(m) || n < 1 || m < 0 || m > n) {
    throw new Error('Chiral indices must be integers with n ≥ 1 and 0 ≤ m ≤ n.');
  }
  if (!Number.isSafeInteger(repeats) || repeats < 1) {
    throw new Error('Enter a positive integer number of axial repeats.');
  }
  if (!Number.isFinite(bond) || bond <= 0) {
    throw new Error('Enter a positive carbon bond length in Å.');
  }

  // In graphene primitive coordinates C = (n,m) closes the circumference
  // and T = (p,-q) is the shortest perpendicular lattice translation.
  const divisor = gcd(2 * n + m, n + 2 * m);
  const p = (n + 2 * m) / divisor;
  const q = (2 * n + m) / divisor;
  const cells = n * q + m * p;
  if (2 * cells * repeats > 100000) {
    throw new Error('Choose a smaller nanotube (up to 100,000 atoms).');
  }
  const norm = Math.sqrt(n * n + n * m + m * m);
  const radius = Math.sqrt(3) * bond * norm / (2 * Math.PI);
  const period = 3 * bond * norm / divisor;
  const width = 2 * radius + 15;
  const length = period * repeats;
  if (!Number.isFinite(width * width * length) || length <= 0) {
    throw new Error('Invalid nanotube dimensions.');
  }
  const structure = new Structure(`Carbon nanotube (${n},${m})`, periodic);
  if (periodic) structure.unitCell = new UnitCell(width, width, length, 90, 90, 90);
  // Cut zigzag tubes across the axial bonds so rim carbons retain two neighbors.
  const originShift = m === 0 ? cells / 2 : 0;

  // Enumerate the half-open C,T parallelogram row by row. Integer projections
  // avoid floating-point ties at the seam. The B site is shifted by (1/3,1/3).
  for (let j = 1 - q; j <= m; j++) {
    const start = Math.max(Math.ceil(-p * j / q), m ? Math.ceil(n * j / m) : 0);
    const end = Math.min(Math.ceil((cells - p * j) / q), m ? Math.ceil((cells + n * j) / m) : cells);
    for (let i = start; i < end; i++) {
      const around = q * i + p * j;
      const along = m * i - n * j;
      for (const basis of [0, 1]) {
        const turn = (3 * around + basis * (q + p)) % (3 * cells);
        const axial = (3 * along + basis * (m - n) + originShift + 3 * cells) % (3 * cells);
        const angle = 2 * Math.PI * turn / (3 * cells);
        const x = width / 2 + radius * Math.cos(angle);
        const y = width / 2 + radius * Math.sin(angle);
        for (let k = 0; k < repeats; k++) {
          structure.addAtom(new Atom('C', x, y, (k + axial / (3 * cells)) * period));
        }
      }
    }
  }
  return prepareStructure(structure);
}
