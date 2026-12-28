import { Atom } from '../../models/atom.js';
import type { Structure } from '../../models/structure.js';
import { BRIGHT_SCHEME } from '../../config/presets/color-schemes/index.js';
import { getDefaultAtomRadius, parseElement } from '../../utils/elementData.js';

/** Read a finite Fortran number, rejecting trailing text. */
export function numeric(token: string): number {
  const value = Number(token?.replace(/[dD]/, 'e'));
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[ed][+-]?\d+)?$/i.test(token) || !Number.isFinite(value)) {
    throw new Error(`Invalid coordinate or lattice number: ${token}`);
  }
  return value;
}

/** Validate a three-component vector. */
export function triple(tokens: string[], factor = 1): [number, number, number] {
  if (tokens.length !== 3) { throw new Error('Expected three coordinate values'); }
  return [numeric(tokens[0]) * factor, numeric(tokens[1]) * factor, numeric(tokens[2]) * factor];
}

/** Append a labeled atom with host-computed display data. */
export function addSite(structure: Structure, label: string, position: [number, number, number]): void {
  const element = parseElement(label.replace(/\d+$/, ''));
  if (!element || !position.every(Number.isFinite)) { throw new Error(`Invalid atomic site: ${label}`); }
  structure.addAtom(new Atom(element, ...position, undefined, {
    label,
    radius: getDefaultAtomRadius(element),
    color: BRIGHT_SCHEME.colors[element] ?? '#C0C0C0',
  }));
}

/** Reject missing sites and invalid lattice metrics. */
export function checkGeometry(structure: Structure): void {
  if (!structure.atoms.length) { throw new Error('Missing atomic coordinates'); }
  const cell = structure.unitCell;
  if (cell && (!Number.isFinite(cell.getVolume()) || cell.getVolume() <= 1e-10 ||
    cell.getParameters().some(value => value <= 0) || [cell.alpha, cell.beta, cell.gamma].some(angle => angle >= 180))) {
    throw new Error('Invalid unit cell');
  }
}
