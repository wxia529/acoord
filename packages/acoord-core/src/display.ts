import { validateFigure } from './figureSettings.js';
import type { Triple } from './builders.js';
import type { Structure } from './models/structure.js';
import type { UnitCell } from './models/unitCell.js';
import type { WireAtom, WireRenderData, WireBond } from './shared/protocol.js';
import { ELEMENT_DATA } from './utils/elementData.js';
import { surfaceSection } from './slab.js';

export type Representation = 'Ball and stick' | 'Space filling' | 'Sticks' | 'Wireframe' | 'Balls';
export interface Appearance {
  mode?: Representation;
  color?: string;
  radius?: number;
  opacity?: number;
  hidden?: boolean;
}

export interface DisplaySettings {
  vesta?: import('./shared/protocol.js').WireFigureOptions;
  mode: Representation;
  atomScale: number;
  bondScale: number;
  byElement: Record<string, Appearance>;
  byId: Record<string, Appearance>;
  quality: 'Draft' | 'Normal' | 'High';
  ambient: number;
  key: number;
  fill: number;
  rim: number;
  shininess: number;
  range: Triple;
  cutoffs: Record<string, number>;
  polyhedra?: { center: string; ligand: string; cutoff: number; opacity: number; color: string };
  plane?: { indices: Triple; offset: number; color: string };
  direction?: { indices: Triple; color: string };
}

export const defaultDisplay: DisplaySettings = {
  mode: 'Ball and stick', atomScale: 1, bondScale: 1,
  byElement: {}, byId: {}, quality: 'Normal',
  ambient: 0.5, key: 0.7, fill: 0, rim: 0, shininess: 50,
  range: [0, 0, 0], cutoffs: {},
};

type Site = Pick<WireAtom, 'element' | 'id' | 'color' | 'radius'>;

/** Resolve atom-level settings over the element and document defaults. */
export function appearance(site: Site, settings: DisplaySettings): Required<Appearance> {
  const override = { ...settings.byElement[site.element], ...settings.byId[site.id] };
  const mode = override.mode ?? settings.mode;
  let radius = site.radius;
  if (mode === 'Space filling') { radius = ELEMENT_DATA[site.element]?.vdwRadius ?? radius; }
  if (mode === 'Sticks') { radius = 0.17; }
  if (mode === 'Wireframe') { radius = 0.09; }
  return {
    mode,
    radius: override.radius ?? radius * settings.atomScale,
    color: override.color ?? site.color,
    opacity: override.opacity ?? 1,
    hidden: override.hidden ?? false,
  };
}

/** Element-pair keys are independent of atom order. */
export function pairKey(a: string, b: string): string {
  return [a, b].sort().join('–');
}

interface Neighbor {
  id: string;
  position: Triple;
  shift: Triple;
  distance: number;
}

function difference(a: Triple, b: Triple): Triple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/** Use reciprocal vector norms to include translated neighbors in skew cells. */
export function neighborSearch(structure: Structure, ligand: string, cutoff: number): (point: Triple) => Neighbor[] {
  if (!Number.isFinite(cutoff) || cutoff <= 0) { throw new Error('Enter a positive neighbor cutoff.'); }
  const cell = structure.unitCell;
  const columns = cell ? [
    cell.cartesianToFractional(1, 0, 0),
    cell.cartesianToFractional(0, 1, 0),
    cell.cartesianToFractional(0, 0, 1),
  ] : [];
  const bins = new Map<string, Neighbor[]>();
  const key = (point: Triple): Triple => [
    Math.floor(point[0] / cutoff), Math.floor(point[1] / cutoff), Math.floor(point[2] / cutoff),
  ];
  const shiftToCell = (point: Triple): Triple => {
    if (!cell) { return [0, 0, 0]; }
    const [x, y, z] = cell.cartesianToFractional(...point);
    return cell.fractionalToCartesian(Math.floor(x), Math.floor(y), Math.floor(z));
  };
  let candidates = 0;
  for (const atom of structure.atoms) {
    if (ligand && atom.element !== ligand) { continue; }
    const original = atom.getPosition();
    const point = difference(original, shiftToCell(original));
    const fractional = cell?.cartesianToFractional(...point) ?? [0, 0, 0];
    const bounds = fractional.map((f, i) => {
      const extent = cutoff * Math.hypot(...columns.map(column => column[i])) + 1e-9;
      return cell ? [Math.ceil(-extent - f), Math.floor(1 + extent - f)] : [0, 0];
    });
    candidates += bounds.reduce((count, [low, high]) => count * (high - low + 1), 1);
    if (!(candidates <= 150000) || bounds.flat().some(value => !Number.isSafeInteger(value))) {
      throw new Error('Use a smaller cutoff or a smaller structure.');
    }
    for (let x = bounds[0][0]; x <= bounds[0][1]; x++) {
      for (let y = bounds[1][0]; y <= bounds[1][1]; y++) {
        for (let z = bounds[2][0]; z <= bounds[2][1]; z++) {
          const image = cell?.fractionalToCartesian(x, y, z) ?? [0, 0, 0];
          const position: Triple = [point[0] + image[0], point[1] + image[1], point[2] + image[2]];
          const bin = key(position).join(',');
          const list = bins.get(bin) ?? [];
          list.push({ id: atom.id, position, shift: difference(position, original), distance: 0 });
          bins.set(bin, list);
        }
      }
    }
  }
  let checks = 0;
  return (origin: Triple): Neighbor[] => {
    const delta = shiftToCell(origin);
    const point = difference(origin, delta);
    const [a, b, c] = key(point);
    const result: Neighbor[] = [];
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
          for (const atom of bins.get([a + x, b + y, c + z].join(',')) ?? []) {
            if (++checks > 2000000) { throw new Error('Use a smaller cutoff or a smaller structure.'); }
            const distance = Math.hypot(...difference(point, atom.position));
            if (distance <= 1e-6 || distance > cutoff + 1e-9) { continue; }
            const position: Triple = [atom.position[0] + delta[0], atom.position[1] + delta[1], atom.position[2] + delta[2]];
            result.push({ id: atom.id, position, distance, shift: [
              atom.shift[0] + delta[0], atom.shift[1] + delta[1], atom.shift[2] + delta[2],
            ] });
            if (result.length > 1000) { throw new Error('Use a smaller neighbor cutoff.'); }
          }
        }
      }
    }
    return result;
  };
}

/** Discard coplanar shells before passing points to a 3D convex hull renderer. */
function spansVolume(points: Triple[]): boolean {
  if (points.length < 4) { return false; }
  const origin = points[0];
  const [x, y, z] = difference(points[1], origin);
  for (const point of points.slice(2)) {
    const [a, b, c] = difference(point, origin);
    const normal = [y * c - z * b, z * a - x * c, x * b - y * a];
    if (Math.hypot(...normal) < 1e-8) { continue; }
    return points.some(row => {
      const delta = difference(row, origin);
      return Math.abs(normal[0] * delta[0] + normal[1] * delta[1] + normal[2] * delta[2]) > 1e-8;
    });
  }
  return false;
}

/** Return periodic, nondegenerate coordination shells in Cartesian angstroms. */
export function coordinationShells(structure: Structure, options: NonNullable<DisplaySettings['polyhedra']>): Triple[][] {
  if (!Number.isFinite(options.cutoff) || options.cutoff <= 0 || options.cutoff > 8) {
    throw new Error('Choose a coordination cutoff up to 8 Å.');
  }
  const neighbors = neighborSearch(structure, options.ligand, options.cutoff);
  const shells: Triple[][] = [];
  let vertices = 0;
  for (const atom of structure.atoms) {
    if (atom.element !== options.center) { continue; }
    const points = neighbors(atom.getPosition()).map(site => site.position);
    if (points.length > 128) { throw new Error('Use a smaller neighbor cutoff.'); }
    if (spansVolume(points)) {
      vertices += points.length;
      if (shells.length >= 1000 || vertices > 25000) { throw new Error('Choose fewer coordination centers.'); }
      shells.push(points);
    }
  }
  return shells;
}

/** Replace one element pair in the display graph without touching stored bonds. */
function pairBonds(structure: Structure, first: string, second: string, cutoff: number, periodic: boolean): WireBond[] {
  const bonds: WireBond[] = [];
  if (cutoff === 0) { return bonds; }
  const neighbors = neighborSearch(structure, second, cutoff);
  for (const atom of structure.atoms) {
    if (atom.element !== first) { continue; }
    const start = atom.getPosition();
    for (const { id, shift, position } of neighbors(start)) {
      const image = Math.hypot(...shift) > 1e-6;
      if (image && !periodic) { continue; }
      if (first === second && (atom.id > id || (atom.id === id && (shift.find(x => Math.abs(x) > 1e-6) ?? 0) < 0))) { continue; }
      const other = structure.getAtom(id);
      if (!other) { continue; }
      const key = [atom.id, id, ...shift].join(':');
      const base = { key, atomId1: atom.id, atomId2: id, start, end: position, radius: 0.08, color: atom.color };
      if (image) {
        const middle: Triple = [(start[0] + position[0]) / 2, (start[1] + position[1]) / 2, (start[2] + position[2]) / 2];
        bonds.push({ ...base, end: middle, periodicStub: true });
        bonds.push({ ...base, atomId1: id, atomId2: atom.id, start: other.getPosition(), end: difference(middle, shift), periodicStub: true });
      } else {
        bonds.push(base);
      }
      if (bonds.length > 200000) { throw new Error('Use a smaller neighbor cutoff.'); }
    }
  }
  return bonds;
}

/** Apply display-only radius, color, visibility and element-pair bond rules. */
export function styleGeometry(
  structure: Structure,
  data: WireRenderData,
  settings: DisplaySettings,
  showBonds: boolean,
  periodic: boolean,
): void {
  const visible = new Map<string, Required<Appearance>>();
  data.renderAtoms = [];
  for (const atom of data.atoms) {
    const style = appearance(atom, settings);
    if (style.hidden) { continue; }
    visible.set(atom.id, style);
    data.renderAtoms.push({ ...atom, radius: style.radius, color: style.color });
  }
  if (!showBonds) { data.renderBonds = []; return; }
  const bonds = data.bonds.filter(bond => {
    if (bond.periodicStub && !periodic) { return false; }
    const a = structure.getAtom(bond.atomId1);
    const b = structure.getAtom(bond.atomId2);
    return a && b && !Object.hasOwn(settings.cutoffs, pairKey(a.element, b.element));
  });
  if (Object.keys(settings.cutoffs).length * structure.atoms.length > 1000000) {
    throw new Error('Reduce the number of custom bond pairs.');
  }
  for (const [pair, cutoff] of Object.entries(settings.cutoffs)) {
    const [first, second] = pair.split('–');
    for (const bond of pairBonds(structure, first, second, cutoff, periodic)) { bonds.push(bond); }
    if (bonds.length > 300000) { throw new Error('Use a smaller neighbor cutoff.'); }
  }
  data.renderBonds = [];
  for (const bond of bonds) {
    const a = visible.get(bond.atomId1);
    const b = visible.get(bond.atomId2);
    if (!a || !b || [a.mode, b.mode].some(mode => mode === 'Space filling' || mode === 'Balls')) { continue; }
    const radius = (a.mode === 'Wireframe' || b.mode === 'Wireframe' ? 0.022 :
      a.mode === 'Sticks' || b.mode === 'Sticks' ? 0.16 : bond.radius * 1.65) * settings.bondScale;
    data.renderBonds.push({ ...bond, radius, color1: a.color, color2: bond.periodicStub ? a.color : b.color });
  }
}

/** Generate centered image translations, excluding the original cell. */
export function periodicOffsets(cell: UnitCell, range: Triple): Triple[] {
  if (!range.every(value => Number.isInteger(value) && value >= 0 && value <= 4)) {
    throw new Error('Periodic image range must be an integer from 0 to 4.');
  }
  const positions: Triple[] = [];
  for (let i = -range[0]; i <= range[0]; i++) {
    for (let j = -range[1]; j <= range[1]; j++) {
      for (let k = -range[2]; k <= range[2]; k++) {
        if (i || j || k) { positions.push(cell.fractionalToCartesian(i, j, k)); }
      }
    }
  }
  return positions;
}

/** Direction [uvw] is a real-space vector. The plane (hkl) uses the reciprocal normal. */
export function crystalGuides(cell: UnitCell, settings: DisplaySettings): { plane?: Triple[]; arrow?: [Triple, Triple] } {
  const plane = settings.plane ? surfaceSection(cell, settings.plane.indices, settings.plane.offset).vertices : undefined;
  if (!settings.direction) { return { plane }; }
  const vector = cell.fractionalToCartesian(...settings.direction.indices);
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || !length) { throw new Error('Choose a nonzero crystal direction.'); }
  const factor = Math.min(cell.a, cell.b, cell.c) * 0.8 / length;
  return { plane, arrow: [[0, 0, 0], [vector[0] * factor, vector[1] * factor, vector[2] * factor]] };
}

export const modes: Representation[] = ['Ball and stick', 'Space filling', 'Sticks', 'Wireframe', 'Balls'];

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function scalar(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validMode(value: unknown): boolean {
  return modes.some(mode => mode === value);
}

function validColor(value: unknown): boolean {
  return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
}

function validElement(value: unknown): boolean {
  return typeof value === 'string' && Object.hasOwn(ELEMENT_DATA, value);
}

function validTriple(value: unknown, min: number, max: number): boolean {
  return Array.isArray(value) && value.length === 3 && value.every(n => Number.isInteger(n) && scalar(n, min, max));
}

function validOverride(value: unknown): boolean {
  if (!record(value)) { return false; }
  return Object.entries(value).every(([name, setting]) => {
    switch (name) {
      case 'mode': return validMode(setting);
      case 'color': return validColor(setting);
      case 'radius': return scalar(setting, 0.05, 32);
      case 'opacity': return scalar(setting, 0, 1);
      case 'hidden': return typeof setting === 'boolean';
      default: return false;
    }
  });
}

function validPreset(value: unknown): value is DisplaySettings {
  if (!record(value) || !validMode(value.mode) || !['Draft', 'Normal', 'High'].some(q => q === value.quality) ||
      !scalar(value.atomScale, 0.1, 3) || !scalar(value.bondScale, 0.1, 3) || !scalar(value.shininess, 0, 120) ||
      ![value.ambient, value.key, value.fill, value.rim].every(light => scalar(light, 0, 2)) ||
      !validTriple(value.range, 0, 4) || !record(value.byId) || Object.keys(value.byId).length ||
      !record(value.byElement) || !record(value.cutoffs)) { return false; }
  if (!Object.entries(value.byElement).every(([element, style]) => validElement(element) && validOverride(style))) {
    return false;
  }
  const pairs = Object.entries(value.cutoffs);
  if (pairs.length > 128 || pairs.some(([pair, cutoff]) => {
    const parts = pair.split('–');
    return parts.length !== 2 || !parts.every(validElement) || pairKey(parts[0], parts[1]) !== pair ||
      !scalar(cutoff, 0, 50);
  })) { return false; }
  const poly = value.polyhedra;
  if (poly !== undefined && (!record(poly) || !validElement(poly.center) || (poly.ligand !== '' && !validElement(poly.ligand)) ||
    !scalar(poly.cutoff, 0.1, 8) || !scalar(poly.opacity, 0, 1) || !validColor(poly.color))) { return false; }
  for (const guide of [value.plane, value.direction]) {
    if (guide !== undefined && (!record(guide) || !validTriple(guide.indices, -999, 999) ||
        !Array.isArray(guide.indices) || !guide.indices.some(Boolean) || !validColor(guide.color))) { return false; }
  }
  return value.plane === undefined || (record(value.plane) && scalar(value.plane.offset, 0, 0.99));
}

/** Decode the persistent preset. All color, size, lighting and geometry limits apply before rendering. */
export function decodeDisplayPreset(input: string | null): DisplaySettings | undefined {
  if (!input || input.length > 65536) { return undefined; }
  try {
    const data: unknown = JSON.parse(input);
    if (validPreset(data)) {
      if (data.vesta !== undefined) { validateFigure(data.vesta); }
      return data;
    }
  } catch { return undefined; }
  return undefined;
}
