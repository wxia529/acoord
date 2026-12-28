import { Structure } from '../../models/structure.js';
import { UnitCell } from '../../models/unitCell.js';
import { BOHR_TO_ANGSTROM } from '../../utils/constants.js';
import { ELEMENT_DATA } from '../../utils/elementData.js';
import { StructureParser } from './structureParser.js';
import { addSite, checkGeometry, numeric } from './quantumGeometry.js';

const KEYS = new Set(['natom', 'ntypat', 'typat', 'znucl', 'acell', 'rprim', 'xred', 'xcart', 'xangst', 'angdeg']);
const ELEMENTS = new Map(Object.values(ELEMENT_DATA).map(info => [info.atomicNumber, info.symbol]));

function fieldsFrom(content: string): Map<string, string[]> {
  const fields = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of content.split(/\r?\n/)) {
    for (const token of line.split(/[#!]/)[0].toLowerCase().split(/[\s,=]+/)) {
      if (!token) { continue; }
      if (/^(?:ndtset|nimage|spgroup|scalecart|rprimd|include|structure|natrd|supercell)$/.test(token) ||
        /^(?:natom|ntypat|typat|znucl|acell|rprim|xred|xcart|xangst|angdeg)[0-9:+?]/.test(token)) {
        throw new Error(`ABINITParser: unsupported geometry directive ${token}`);
      }
      if (KEYS.has(token)) {
        if (fields.has(token)) { throw new Error(`ABINITParser: repeated ${token}`); }
        current = [];
        fields.set(token, current);
      } else if (/^[a-z]/.test(token) && !/^(angstroms?|angstr|bohrs?|au)$/.test(token)) {
        current = undefined;
      } else if (current) {
        current.push(token);
      }
    }
  }
  return fields;
}

function values(fields: Map<string, string[]>, key: string, size: number, length = false): number[] {
  const tokens = [...(fields.get(key) ?? [])];
  let scale = 1;
  if (length) {
    const unit = tokens.at(-1) ?? '';
    if (/^(angstroms?|angstr|bohrs?|au)$/.test(unit)) { tokens.pop(); }
    scale = unit.startsWith('ang') ? 1 : BOHR_TO_ANGSTROM;
  }
  const result: number[] = [];
  for (const token of tokens) {
    const repeat = token.match(/^(\d*)\*(.+)$/);
    const count = repeat ? Number(repeat[1] || size) : 1;
    if (count < 1 || count + result.length > size) { throw new Error(`ABINITParser: invalid ${key} count`); }
    const [numerator, denominator] = (repeat?.[2] ?? token).split('/');
    const value = numeric(numerator) / (denominator === undefined ? 1 : numeric(denominator));
    if (!Number.isFinite(value) || token.split('/').length > 2) { throw new Error(`ABINITParser: invalid ${key}`); }
    for (let i = 0; i < count; i++) { result.push(value * scale); }
  }
  if (result.length !== size) { throw new Error(`ABINITParser: expected ${size} values for ${key}`); }
  return result;
}

/** ABINIT single-dataset periodic geometry, with explicit atomic numbers. */
export class ABINITParser extends StructureParser {
  parse(content: string): Structure {
    const fields = fieldsFrom(content);
    const count = values(fields, 'natom', 1)[0];
    const types = fields.has('ntypat') ? values(fields, 'ntypat', 1)[0] : 1;
    if (!Number.isSafeInteger(count) || count < 1 || count > 1000000 ||
      !Number.isSafeInteger(types) || types < 1 || types > count) {
      throw new Error('ABINITParser: invalid natom or ntypat');
    }
    const species = values(fields, 'znucl', types).map(number => ELEMENTS.get(number));
    const indices = fields.has('typat') || types > 1 ? values(fields, 'typat', count) : Array<number>(count).fill(1);
    const lengths = fields.has('acell') ? values(fields, 'acell', 3, true) : Array<number>(3).fill(BOHR_TO_ANGSTROM);
    if (lengths.some(value => value <= 0)) { throw new Error('ABINITParser: invalid acell'); }
    const structure = new Structure('ABINIT', true);
    if (fields.has('angdeg')) {
      const angles = values(fields, 'angdeg', 3);
      if (fields.has('rprim') || angles.every(angle => angle === angles[0] && angle !== 90)) {
        throw new Error('ABINITParser: use explicit rprim for this lattice orientation');
      }
      structure.unitCell = new UnitCell(lengths[0], lengths[1], lengths[2], angles[0], angles[1], angles[2]);
    } else {
      const basis = fields.has('rprim') ? values(fields, 'rprim', 9) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
      structure.unitCell = UnitCell.fromVectors(lengths.map((length, i) =>
        basis.slice(i * 3, i * 3 + 3).map(value => value * length)));
    }
    const modes = ['xred', 'xcart', 'xangst'].filter(key => fields.has(key));
    if (modes.length !== 1) { throw new Error('ABINITParser: provide exactly one coordinate array'); }
    const mode = modes[0];
    const xyz = values(fields, mode, count * 3, mode === 'xcart');
    for (let i = 0; i < count; i++) {
      const element = species[indices[i] - 1];
      if (!element) { throw new Error('ABINITParser: invalid typat or znucl'); }
      const position: [number, number, number] = [xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]];
      addSite(structure, element, mode === 'xred' ? structure.unitCell.fractionalToCartesian(...position) : position);
    }
    checkGeometry(structure);
    return structure;
  }

  serialize(structure: Structure): string {
    checkGeometry(structure);
    if (!structure.unitCell) { throw new Error('ABINITParser: unit cell required'); }
    const symbols = [...new Set(structure.atoms.map(atom => atom.element))];
    const numbers = symbols.map(symbol => {
      const info = ELEMENT_DATA[symbol];
      if (!info) { throw new Error(`ABINITParser: unknown element ${symbol}`); }
      return info.atomicNumber;
    });
    return [
      `natom ${structure.atoms.length}`,
      `ntypat ${symbols.length}`,
      `znucl ${numbers.join(' ')}`,
      `typat ${structure.atoms.map(atom => symbols.indexOf(atom.element) + 1).join(' ')}`,
      'acell 3*1 angstrom',
      'rprim',
      ...structure.unitCell.getLatticeVectors().map(row => '  ' + row.join(' ')),
      'xangst',
      ...structure.atoms.map(atom => '  ' + atom.getPosition().join(' ')),
      '',
    ].join('\n');
  }
}
