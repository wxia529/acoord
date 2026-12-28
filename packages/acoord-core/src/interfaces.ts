import { Atom } from './models/atom.js';
import { Structure } from './models/structure.js';
import { UnitCell } from './models/unitCell.js';
import type { Triple } from './builders.js';
import { checkSite } from './builders.js';
import { prepareStructure } from './index.js';
import { ELEMENT_DATA, getDefaultAtomRadius } from './utils/elementData.js';
import { BRIGHT_SCHEME } from './config/presets/color-schemes/index.js';

type Pair = [number, number];
export interface AdsorptionSite {
  kind: 'Atop' | 'Bridge' | 'Hollow';
  position: Triple;
}
export interface LatticeMatch {
  bottom: Pair;
  top: Pair;
  strain: Pair;
}

function scale(v: number[], s: number): Triple {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function plus(a: number[], b: number[]): Triple {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function dot(a: number[], b: number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function wrap(x: number): number {
  return x - Math.floor(x + 1e-9);
}

function plane(source: Structure): { a: number[]; b: number[]; normal: Triple; low: number; high: number } {
  if (!source.unitCell || !source.atoms.length) throw new Error('A populated unit cell is required');
  const [a, b, c] = source.unitCell.getLatticeVectors();
  const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const normal = scale(cross, Math.sign(dot(cross, c)) / Math.hypot(...cross));
  let low = Infinity;
  let high = -Infinity;
  for (const atom of source.atoms) {
    const z = dot(atom.getPosition(), normal);
    low = Math.min(low, z);
    high = Math.max(high, z);
  }
  if (!Number.isFinite(high - low)) throw new Error('Invalid surface geometry');
  return { a, b, normal, low, high };
}

/** Find top-layer sites using periodic nearest-neighbor edges and empty circumcircles. */
export function adsorptionSites(source: Structure, depth = 0.25): AdsorptionSite[] {
  if (!Number.isFinite(depth) || depth < 0) throw new Error('Invalid surface depth');
  const { a, b, normal, high } = plane(source);
  const basis = UnitCell.fromVectors([a, b, normal]);
  const sites: AdsorptionSite[] = [];
  const seen = new Set<string>();
  const surface: Triple[] = [];
  const insert = (kind: AdsorptionSite['kind'], position: Triple): void => {
    const [u, v] = basis.cartesianToFractional(...position);
    const key = [wrap(u), wrap(v)].map(x => Math.round(x * 1e6) % 1e6).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const point = basis.fractionalToCartesian(wrap(u), wrap(v), high);
    if (kind === 'Atop') surface.push(point);
    sites.push({ kind, position: point });
  };
  for (const atom of source.atoms) {
    if (dot(atom.getPosition(), normal) >= high - depth) insert('Atop', atom.getPosition());
  }
  if (surface.length > 512) throw new Error('Use a smaller surface for site search');
  const images: Triple[] = [];
  for (const point of surface) {
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) images.push(plus(point, plus(scale(a, i), scale(b, j))));
    }
  }
  for (const origin of surface) {
    const neighbors = images.map(point => {
      const vector = plus(point, scale(origin, -1));
      return { vector, length: Math.hypot(...vector) };
    }).filter(item => item.length > 1e-6).sort((x, y) => x.length - y.length);
    const nearby = neighbors.filter(item => item.length <= neighbors[0].length * 1.6).slice(0, 16);
    for (const [index, { vector: p }] of nearby.entries()) {
      const pp = dot(p, p);
      if (!nearby.some(({ vector: v }) => v !== p && dot(v, v) <= dot(p, v) + 1e-7)) {
        insert('Bridge', plus(origin, scale(p, 0.5)));
      }
      for (const { vector: q } of nearby.slice(index + 1)) {
        const qq = dot(q, q);
        const pq = dot(p, q);
        const det = pp * qq - pq * pq;
        if (det < 1e-10 || pq < -1e-8 || pq > Math.min(pp, qq) + 1e-8) continue;
        const center = plus(scale(p, qq * (pp - pq) / (2 * det)), scale(q, pp * (qq - pq) / (2 * det)));
        if (nearby.every(({ vector: v }) => dot(v, v) >= 2 * dot(v, center) - 1e-7)) {
          insert('Hollow', plus(origin, center));
        }
      }
    }
  }
  return sites;
}

function elementAtom(symbol: string, position: Triple): Atom {
  if (!Object.hasOwn(ELEMENT_DATA, symbol)) throw new Error('Unknown element: ' + symbol);
  return new Atom(symbol, ...position, undefined, {
    color: BRIGHT_SCHEME.colors[symbol] ?? '#C0C0C0', radius: getDefaultAtomRadius(symbol),
  });
}

/** Place the first atom of a rigid Cartesian fragment above a surface; extend c if needed. */
export function adsorb(source: Structure, site: AdsorptionSite, species: string | Structure, height: number): Structure {
  if (!(Number.isFinite(height) && height > 0)) throw new Error('Enter a positive adsorption height');
  const { a, b, normal, high, low } = plane(source);
  const target = plus(site.position, scale(normal, height));
  const atoms = typeof species === 'string' ? [elementAtom(species, [0, 0, 0])] : species.atoms;
  if (!atoms.length || atoms.length + source.atoms.length > 100000) throw new Error('Invalid adsorbate size');
  const offset = plus(target, scale(atoms[0].getPosition(), -1));
  const next = source.clone();
  next.metadata.delete('vasp.ionicVelocities');
  next.metadata.delete('acoord.explicit');
  let peak = high;
  for (const atom of atoms) {
    const pos = plus(atom.getPosition(), offset);
    const z = dot(normal, pos);
    if (z <= high + 1e-5) throw new Error('Orient the adsorbate above its anchor');
    peak = Math.max(z, peak);
    const copy = atom.clone();
    copy.id = 'atom_' + crypto.randomUUID();
    copy.setPosition(...pos);
    next.addAtom(copy);
  }
  const c = source.unitCell!.getLatticeVectors()[2];
  const extension = Math.max(0, peak - low + 3 - dot(c, normal));
  if (extension > 0) next.unitCell = UnitCell.fromVectors([a, b, plus(c, scale(normal, extension))]);
  return prepareStructure(next);
}

/** Search diagonal in-plane supercells; strains are applied to the top layer only. */
export function matchLattices(bottom: Structure, top: Structure, limit = 6): LatticeMatch[] {
  const left = bottom.unitCell;
  const right = top.unitCell;
  if (!left || !right || Math.abs(left.gamma - right.gamma) > 0.1) {
    throw new Error('Layers need matching in-plane angles (within 0.1°)');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 12) throw new Error('Repeat limit must be 1–12');
  // Minimize relative strain, which can favor the larger repeat even below a half-integer.
  const nearest = (ratio: number): number => {
    let best = 1;
    for (let n = 2; n <= limit; n++) {
      if (Math.abs(ratio / n - 1) < Math.abs(ratio / best - 1)) best = n;
    }
    return best;
  };
  const matches: LatticeMatch[] = [];
  for (let i = 1; i <= limit; i++) {
    for (let j = 1; j <= limit; j++) {
      const m = nearest(i * left.a / right.a);
      const n = nearest(j * left.b / right.b);
      if (bottom.atoms.length * i * j + top.atoms.length * m * n > 100000) continue;
      matches.push({ bottom: [i,j], top: [m,n], strain: [i * left.a / (m * right.a) - 1, j * left.b / (n * right.b) - 1] });
    }
  }
  return matches.sort((x, y) => Math.hypot(...x.strain) - Math.hypot(...y.strain));
}

/** Stack a coherent pair of layers with a specified outer vacuum and interlayer separation. */
export function stackLayers(bottom: Structure, top: Structure, match: LatticeMatch, gap: number, vacuum: number, shift: Pair): Structure {
  if (![gap, vacuum, ...shift].every(Number.isFinite) || gap <= 0 || vacuum <= 0) throw new Error('Invalid gap, vacuum or shift');
  if (!bottom.unitCell || !top.unitCell || Math.abs(bottom.unitCell.gamma - top.unitCell.gamma) > 0.1) {
    throw new Error('Layers need matching in-plane angles (within 0.1°)');
  }
  const layers = [plane(bottom), plane(top)];
  const { a, b, normal } = layers[0];
  const height = layers.reduce((sum, layer) => sum + layer.high - layer.low, vacuum + gap);
  const next = new Structure(bottom.name + ' / ' + top.name, true);
  const cell = UnitCell.fromVectors([scale(a, match.bottom[0]), scale(b, match.bottom[1]), scale(normal, height)]);
  next.unitCell = cell;
  let base = vacuum / 2;
  for (const [index, source] of [bottom, top].entries()) {
    const layer = layers[index];
    const basis = UnitCell.fromVectors([layer.a, layer.b, layer.normal]);
    const [nx, ny] = index ? match.top : match.bottom;
    if (![nx, ny].every(n => Number.isInteger(n) && n > 0) || next.atoms.length + nx * ny * source.atoms.length > 100000) {
      throw new Error('Invalid layer repetitions');
    }
    for (const atom of source.atoms) {
      const [u, v, z] = basis.cartesianToFractional(...atom.getPosition());
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
          const x = wrap((u + i) / nx + (index ? shift[0] : 0));
          const y = wrap((v + j) / ny + (index ? shift[1] : 0));
          const copy = atom.clone();
          copy.id = 'atom_' + crypto.randomUUID();
          copy.setPosition(...cell.fractionalToCartesian(x, y, (z - layer.low + base) / height));
          next.addAtom(copy);
        }
      }
    }
    base += gap + layer.high - layer.low;
  }
  return prepareStructure(next);
}

/** Apply a vacancy or substitution to an explicit site set in one snapshot. */
export function buildDefect(source: Structure, ids: string[], replacement?: string): Structure {
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !source.getAtom(id))) throw new Error('Select valid defect sites');
  if (!replacement && ids.length === source.atoms.length) throw new Error('A vacancy must leave at least one atom');
  const next = source.clone();
  next.metadata.delete('vasp.ionicVelocities');
  for (const id of ids) {
    const atom = next.getAtom(id);
    if (!atom) throw new Error('Unknown atom: ' + id);
    if (!replacement) {
      next.removeAtom(id);
    } else {
      const dopant = elementAtom(replacement, atom.getPosition());
      atom.element = dopant.element;
      atom.color = dopant.color;
      atom.radius = dopant.radius;
      atom.label = undefined;
      atom.sourceLabel = undefined;
      atom.role = 'real';
    }
  }
  return prepareStructure(next);
}

/** Insert an interstitial at an unoccupied fractional site. */
export function interstitial(source: Structure, element: string, fractional: Triple): Structure {
  if (!source.unitCell || !fractional.every(Number.isFinite)) throw new Error('Enter fractional coordinates within a cell');
  const position = source.unitCell.fractionalToCartesian(...fractional);
  checkSite(source, position);
  const next = source.clone();
  next.metadata.delete('vasp.ionicVelocities');
  next.metadata.delete('acoord.explicit');
  next.addAtom(elementAtom(element, position));
  return prepareStructure(next);
}
