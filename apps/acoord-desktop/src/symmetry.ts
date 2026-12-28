import type { MoyoCell, MoyoOperation } from '@spglib/moyo-wasm';
import { Structure, prepareStructure } from 'acoord-core';
import { UnitCell } from 'acoord-core/models/unitCell.js';
import { Atom } from 'acoord-core/models/atom.js';
import { ELEMENT_DATA } from 'acoord-core/utils/elementData.js';
import type { Triple } from 'acoord-core/builders';

const symbols = new Map(Object.values(ELEMENT_DATA).map(entry => [entry.atomicNumber, entry.symbol]));
function wrap(value: number): number {
  const fraction = value - Math.floor(value);
  return fraction < 1e-10 || fraction > 1 - 1e-10 ? 0 : fraction;
}

/** Encode Cartesian basis vectors and fractional sites in Moyo order. */
export function symmetryInput(source: Structure): MoyoCell {
  const cell = source.unitCell;
  if (!cell || !source.atoms.length) throw new Error('Select a periodic structure.');
  const numbers = source.atoms.map(atom => {
    const z = ELEMENT_DATA[atom.element]?.atomicNumber;
    if (!z) throw new Error('Unknown element: ' + atom.element);
    return z;
  });
  return {
    lattice: {basis:cell.getLatticeVectors().flat() as MoyoCell['lattice']['basis']},
    positions:source.atoms.map(a => cell.cartesianToFractional(...a.getPosition()).map(wrap) as Triple),
    numbers,
  };
}

/** Generate explicit sites, dropping per-site data whose indexes changed. */
export function standardCell(name: string, data: MoyoCell): Structure {
  const basis = data.lattice.basis;
  const cell = UnitCell.fromVectors([basis.slice(0,3), basis.slice(3,6), basis.slice(6)]);
  const result = new Structure(name, true);
  result.unitCell = cell;
  data.positions.forEach((position, i) => {
    const element = symbols.get(data.numbers[i]);
    if (!element) throw new Error('Unknown atomic number');
    result.addAtom(new Atom(element, ...cell.fractionalToCartesian(...position.map(wrap) as Triple)));
  });
  return prepareStructure(result);
}

/** Apply a space-group operation to all sites in fractional coordinates. */
export function transformSites(source: Structure, operation: MoyoOperation): Structure {
  const result = source.clone();
  const cell = result.unitCell;
  if (!cell) throw new Error('Select a periodic structure.');
  for (const atom of result.atoms) {
    const [x,y,z] = cell.cartesianToFractional(...atom.getPosition());
    const r = operation.rotation;
    const pos = operation.translation.map((v,i) => wrap(v + x*r[i] + y*r[i+3] + z*r[i+6])) as Triple;
    atom.setPosition(...cell.fractionalToCartesian(...pos));
  }
  result.metadata.delete('vasp.ionicVelocities');
  return prepareStructure(result);
}

/** Format the three rows of x' = Rx + t in fractional coordinates. */
export function expression(op: MoyoOperation): string {
  return op.translation.map((shift,i) => {
    let line = '';
    for (let j = 0; j < 3; j++) {
      const value = op.rotation[i + 3*j];
      if (value) line += (value < 0 ? '−' : line ? '+' : '') +
        (Math.abs(value) === 1 ? '' : Math.abs(value)) + 'xyz'[j];
    }
    return line + (Math.abs(shift) < 1e-8 ? '' : (shift > 0 ? '+' : '') + Number(shift.toFixed(6)));
  }).join(', ');
}
