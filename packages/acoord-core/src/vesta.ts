import { validateFigure } from './figureSettings.js';
export { validateFigure };
import spec from '../../acoord-python/src/acoord/vesta.json';
import { neighborSearch } from './display.js';
import type { Structure } from './models/structure.js';
import type { WireFigureOptions, WireFigure, WireRenderData } from './shared/protocol.js';

type Vec = [number, number, number];
interface Site {
  index: number;
  shift: Vec;
}
interface Link extends Site {
  extend: boolean;
  dashed: boolean;
}
const covalent: Record<string, number> = spec.covalent;
const cutoffs: Record<string, number> = spec.cutoffs;
const colors: Record<string, string> = spec.colors;
const calibrated: Record<string, number[]> = spec.calibrated;
const radii: Record<string, number> = spec.radii;
const ligand = (e: string): boolean => spec.ligands.includes(e);
const plus = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

// Match the directed extension rules in acoord/bonds.py, including O–H contacts.
function rules(elements: string[]): Map<string, { max: number; both: boolean }> {
  const pairs = new Map<string, { max: number; both: boolean }>();
  const mixed = elements.some(ligand);
  const symbols = elements.filter((e) => !spec.inert.includes(e)).sort();
  for (const [i, left] of symbols.entries()) {
    for (const right of symbols.slice(i)) {
      let a = left,
        b = right;
      if (mixed && !ligand(a) && !ligand(b)) continue;
      if ((ligand(a) && !ligand(b)) || a === 'H' || (['O', 'F', 'Cl', 'Br', 'I'].includes(a) && b !== 'H')) {
        [a, b] = [b, a];
      }
      const max = cutoffs[a + '-' + b] ?? cutoffs[b + '-' + a] ?? 1.15 * (covalent[a] + covalent[b]);
      pairs.set(a + '-' + b, { max, both: a === b || (a === 'C' && b === 'O') || !ligand(b) });
    }
  }
  return pairs;
}

/** Build an acoord/1-compatible crystal snapshot without changing the editable document. */
export function vestaScene(
  structure: Structure,
  options: WireFigureOptions,
): WireFigure & {
  format: 'acoord/1';
  preset: 'vesta';
  metadata: { boundary: string };
  symbols: string[];
  site_ids: number[];
  view: Pick<WireFigureOptions, 'view' | 'style' | 'cell' | 'rotate'>;
  rules: never[];
  surfaces: never[];
} {
  const cell = structure.unitCell;
  if (!cell || !structure.atoms.length) throw new Error('VESTA requires a periodic crystal.');
  validateFigure(options);
  const atoms = structure.atoms;
  const elements = [...new Set(atoms.map((a) => a.element))];
  for (const e of elements) {
    if (!Object.hasOwn(covalent, e)) throw new Error('Unsupported VESTA element: ' + e);
  }
  const pairs = rules(elements);
  const byId = new Map(atoms.map((a, i) => [a.id, i]));
  const frac = atoms.map(
    (a) =>
      cell.cartesianToFractional(...a.getPosition()).map((x) => {
        const f = x - Math.floor(x);
        return Math.min(f, 1 - f) < 1e-7 ? 0 : f;
      }) as Vec,
  );
  const sites: Site[] = [];
  const indices = new Map<string, number>();
  const key = (i: number, shift: Vec): string => i + ':' + shift.join(',');
  const add = (index: number, shift: Vec): void => {
    const id = key(index, shift);
    if (indices.has(id)) return;
    if (sites.length >= 150000) throw new Error('Too many periodic images for a figure.');
    indices.set(id, sites.length);
    sites.push({ index, shift });
  };
  for (const [i, p] of frac.entries()) {
    const offsets = p.map((f) => (f === 0 && options.boundary !== 'cell' ? [0, 1] : [0]));
    for (const x of offsets[0]) for (const y of offsets[1]) for (const z of offsets[2]) add(i, [x, y, z]);
  }
  const closed = sites.length;
  const cutoff = Math.max(pairs.has('O-H') ? 2.1 : 0, ...Array.from(pairs.values(), (p) => p.max));
  const search = cutoff ? neighborSearch(structure, '', cutoff) : undefined;
  const graph = atoms.map((atom, i) => {
    const links: Link[] = [];
    const origin = cell.fractionalToCartesian(...frac[i]);
    for (const neighbor of search?.(origin) ?? []) {
      const j = byId.get(neighbor.id);
      if (j === undefined) continue;
      const a = atom.element,
        b = atoms[j].element;
      const direct = pairs.get(a + '-' + b);
      const rule = direct ?? pairs.get(b + '-' + a);
      if (!rule) continue;
      const dashed = neighbor.distance > rule.max;
      if (dashed && !(((a === 'H' && b === 'O') || (a === 'O' && b === 'H')) && neighbor.distance <= 2.1))
        continue;
      const shift = cell
        .cartesianToFractional(...neighbor.position)
        .map((x, k) => Math.round(x - frac[j][k])) as Vec;
      links.push({ index: j, shift, dashed, extend: !dashed && (rule.both || !!direct) });
    }
    return links;
  });
  if (options.boundary === 'complete') {
    for (const { index, shift } of sites.slice()) {
      for (const link of graph[index]) if (link.extend) add(link.index, plus(shift, link.shift));
    }
    for (const { index, shift } of sites.slice(closed)) {
      for (const link of graph[index]) {
        if (link.extend && atoms[link.index].element === 'H') add(link.index, plus(shift, link.shift));
      }
    }
  }
  const bonds: WireFigure['bonds'] = [];
  for (const [i, { index, shift }] of sites.entries()) {
    for (const link of graph[index]) {
      const j = indices.get(key(link.index, plus(shift, link.shift)));
      if (j !== undefined && i < j && (!link.dashed || j < closed)) bonds.push([i, j, link.dashed]);
    }
  }
  const symbols = sites.map((s) => atoms[s.index].element);
  const counts: Vec = [atoms.length, closed, sites.length];
  return {
    format: 'acoord/1',
    preset: 'vesta',
    material: { ...spec.material },
    metadata: { boundary: options.boundary },
    view: { rotate: options.rotate, view: options.view, style: options.style, cell: options.cell },
    rules: [],
    surfaces: [],
    cell: cell.getLatticeVectors().map((v) => [v[0], v[1], v[2]] as Vec),
    positions: sites.map((s) => cell.fractionalToCartesian(...plus(frac[s.index], s.shift))),
    symbols,
    site_ids: sites.map((s) => s.index),
    counts,
    bonds,
    radii: symbols.map((e) => (radii[e] ?? covalent[e]) * (options.elements?.[e]?.scale ?? 1)),
    colors: symbols.map((e) => {
      const custom = options.elements?.[e]?.color;
      const hex = custom?.slice(1) ?? colors[e] ?? '808080';
      return ((custom ? undefined : calibrated[e]?.slice()) ??
        [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255)) as Vec;
    }),
  };
}

/** Resolve the display radii and visible bonds in the host, in Å. */
export function vestaFigure(structure: Structure, options: WireFigureOptions): WireFigure {
  const scene = vestaScene(structure, options);
  const sticks = options.style === 'ball-stick';
  return {
    positions: scene.positions,
    cell: scene.cell,
    colors: scene.colors,
    counts: scene.counts,
    material: scene.material,
    bonds: sticks ? scene.bonds : [],
    radii: scene.radii.map((r) => r * (sticks ? scene.material.ball_scale : 1)),
  };
}

/** Expand display geometry only. Atom IDs, document coordinates and editable bonds stay intact. */
export function applyVestaViewport(
  structure: Structure,
  data: WireRenderData,
  options: WireFigureOptions,
  showBonds = true,
): void {
  const scene = vestaScene(structure, options);
  const siteIds = scene.site_ids.map((i) => structure.atoms[i].id);
  const sticks = options.style === 'ball-stick';
  const bonds = showBonds && sticks ? scene.bonds : [];
  const editable = new Map<string, string>();
  for (const bond of data.bonds) {
    editable.set(JSON.stringify([bond.atomId1, bond.atomId2]), bond.key);
    editable.set(JSON.stringify([bond.atomId2, bond.atomId1]), bond.key);
  }
  data.renderAtoms = data.atoms;
  data.renderBonds = bonds.map(([i, j, dashed]) => {
    const atomId1 = siteIds[i],
      atomId2 = siteIds[j];
    const key = dashed ? undefined : editable.get(JSON.stringify([atomId1, atomId2]));
    return {
      atomId1,
      atomId2,
      key: key ?? '',
      displayOnly: !key,
      start: scene.positions[i],
      end: scene.positions[j],
      color: '#808080',
      radius: scene.material.bond_radius,
    };
  });
  data.vesta = {
    options,
    siteIds,
    bonds,
    positions: scene.positions,
    colors: scene.colors,
    counts: scene.counts,
    cell: scene.cell,
    material: scene.material,
    radii: scene.radii.map((r) => r * (sticks ? scene.material.ball_scale : 1)),
  };
}
