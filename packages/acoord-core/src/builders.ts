import { Structure } from './models/structure.js';
import { UnitCell } from './models/unitCell.js';
import { Atom } from './models/atom.js';
import { ELEMENT_DATA } from './utils/elementData.js';
import { prepareStructure } from './index.js';

export type Triple = [number, number, number];
export type Parameters = [number, number, number, number, number, number];
export const templates = {
  'Zinc blende': ['Zn', 'S', 5.409],
  Diamond: ['Si', '', 5.431],
  'Rock salt': ['Na', 'Cl', 5.64],
  'Face-centered cubic': ['Cu', '', 3.615],
  'Body-centered cubic': ['Fe', '', 2.866],
  'Simple cubic': ['Po', '', 3.35],
} as const;
export type Template = keyof typeof templates;

function cellFor(parameters: Parameters): UnitCell {
  if (!parameters.every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('Enter positive lengths and angles.');
  }
  const cell = new UnitCell(...parameters);
  cell.getLatticeVectors();
  if (!(cell.getVolume() > 1e-6)) { throw new Error('The lattice must have a positive volume.'); }
  return cell;
}

/** Build explicit conventional cubic sites without retaining symmetry constraints. */
export function buildCrystal(template: Template, first: string, second: string, a: number): Structure {
  const cell = cellFor([a, a, a, 90, 90, 90]);
  const structure = new Structure(template, true);
  structure.unitCell = cell;
  const sites: Triple[] = [[0, 0, 0]];
  if (template === 'Body-centered cubic') {
    sites.push([0.5, 0.5, 0.5]);
  } else if (template !== 'Simple cubic') {
    sites.push([0, 0.5, 0.5], [0.5, 0, 0.5], [0.5, 0.5, 0]);
  }
  const populate = (element: string, shift: Triple): void => {
    if (!Object.hasOwn(ELEMENT_DATA, element)) { throw new Error('Unknown element: ' + element); }
    for (const [x, y, z] of sites) {
      const pos = cell.fractionalToCartesian((x + shift[0]) % 1, (y + shift[1]) % 1, (z + shift[2]) % 1);
      structure.addAtom(new Atom(element, ...pos));
    }
  };
  populate(first, [0, 0, 0]);
  if (template === 'Rock salt') { populate(second, [0.5, 0, 0]); }
  if (template === 'Diamond' || template === 'Zinc blende') {
    populate(template === 'Diamond' ? first : second, [0.25, 0.25, 0.25]);
  }
  return prepareStructure(structure);
}

/** Keep either Cartesian or fractional coordinates fixed while changing the cell. */
export function changeCell(source: Structure, parameters: Parameters, scale: boolean): Structure {
  const cell = cellFor(parameters);
  const next = source.clone();
  if (scale && source.unitCell) {
    for (const atom of next.atoms) {
      const fractional = source.unitCell.cartesianToFractional(...atom.getPosition());
      atom.setPosition(...cell.fractionalToCartesian(...fractional));
    }
  }
  next.unitCell = cell;
  next.isCrystal = true;
  return prepareStructure(next);
}

/** Materialize replicas as independent atoms, optionally removing periodicity. */
export function repeatCell(source: Structure, repeats: Triple, finite = false): Structure {
  if (!repeats.every(n => Number.isSafeInteger(n) && n >= 1 && n <= 100)) {
    throw new Error('Each repeat count must be an integer between 1 and 100.');
  }
  if (repeats.reduce((count, n) => count * n, source.atoms.length) > 100000) {
    throw new Error('Choose a smaller supercell (up to 100,000 atoms).');
  }
  const next = source.generateSupercell(...repeats);
  next.metadata = new Map(source.metadata);
  // Generated sites have new IDs. Recompute connectivity and discard stale per-site rows.
  next.metadata.delete('acoord.explicit');
  next.metadata.delete('vasp.ionicVelocities');
  if (finite) {
    next.isCrystal = false;
    next.unitCell = undefined;
  }
  return prepareStructure(next);
}

/** Reject an occupied site, including translated copies in periodic cells. */
export function checkSite(source: Structure, position: Triple, except?: string): void {
  const cell = source.unitCell;
  for (const atom of source.atoms) {
    if (atom.id === except) { continue; }
    let delta: Triple = [atom.x - position[0], atom.y - position[1], atom.z - position[2]];
    if (cell) {
      const [x, y, z] = cell.cartesianToFractional(...delta);
      delta = cell.fractionalToCartesian(x - Math.round(x), y - Math.round(y), z - Math.round(z));
    }
    if (Math.hypot(...delta) < 1e-5) { throw new Error('This site is already occupied.'); }
  }
}
