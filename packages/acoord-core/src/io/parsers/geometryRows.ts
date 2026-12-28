import { Atom } from '../../models/atom.js';
import { Structure } from '../../models/structure.js';
import { UnitCell } from '../../models/unitCell.js';
import { BRIGHT_SCHEME } from '../../config/presets/color-schemes/index.js';
import { ELEMENT_DATA, getDefaultAtomRadius, parseElement } from '../../utils/elementData.js';
import { scientificNumber } from '../../utils/parserUtils.js';

export type Triple = [number, number, number];
export interface Row { fields: string[]; line: number; }

/** Tokenize non-empty geometry records, keeping physical line numbers. */
export function records(text: string, comments = /[#!].*$/): Row[] {
  return text.split(/\r?\n/).flatMap((raw, index) => {
    const value = raw.replace(comments, '').trim();
    return value ? [{ fields: value.split(/\s+/), line: index + 1 }] : [];
  });
}

/** Build geometry without assuming an orientation for non-orthogonal cells. */
export class Geometry {
  readonly structure: Structure;
  constructor(private readonly format: string) {
    this.structure = new Structure(format);
  }

  fail(row: Row | undefined, message: string): never {
    throw new Error(`${this.format}Parser line ${row?.line ?? 'EOF'}: ${message}`);
  }

  triple(row: Row, offset = 0, scale = 1): Triple {
    if (!row || row.fields.length < offset + 3) { this.fail(row, 'expected three numbers'); }
    const values = row.fields.slice(offset, offset + 3).map(token => scientificNumber(token) * scale);
    if (!values.every(Number.isFinite)) { this.fail(row, 'invalid numeric field'); }
    return [values[0], values[1], values[2]];
  }

  cell(rows: Row[], offset = 0, scale = 1): void {
    if (rows.length !== 3) { this.fail(rows[0], 'expected three lattice vectors'); }
    const vectors = rows.map(row => this.triple(row, offset, scale));
    try {
      this.structure.unitCell = UnitCell.fromVectors(vectors);
    } catch {
      this.fail(rows[0], 'invalid lattice vectors');
    }
    this.structure.isCrystal = true;
  }

  site(row: Row, symbol: string, xyz: Triple, fractional = false): Atom {
    const element = /^\d+$/.test(symbol)
      ? Object.values(ELEMENT_DATA).find(item => item.atomicNumber === Number(symbol))?.symbol
      : symbol && parseElement(symbol);
    if (!element || !Object.hasOwn(ELEMENT_DATA, element)) { this.fail(row, 'invalid element'); }
    if (fractional) {
      if (!this.structure.unitCell) { this.fail(row, 'fractional sites require a cell'); }
      xyz = this.structure.unitCell.fractionalToCartesian(...xyz);
    }
    if (!xyz.every(Number.isFinite)) { this.fail(row, 'non-finite position'); }
    const atom = new Atom(element, ...xyz, undefined, {
      color: BRIGHT_SCHEME.colors[element] ?? '#C0C0C0',
      radius: getDefaultAtomRadius(element),
    });
    this.structure.addAtom(atom);
    return atom;
  }

  finish(): Structure {
    if (!this.structure.atoms.length) { this.fail(undefined, 'no atoms'); }
    return this.structure;
  }
}

/** Format Cartesian vectors in angstroms without losing input precision. */
export function vector(values: number[]): string {
  if (values.length !== 3 || !values.every(Number.isFinite)) { throw new Error('Invalid coordinate vector'); }
  return values.join(' ');
}
