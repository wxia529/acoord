import type { Structure } from '../../models/structure.js';
import { BOHR_TO_ANGSTROM } from '../../utils/constants.js';
import { Geometry, records, vector, type Row } from './geometryRows.js';
import { StructureParser } from './structureParser.js';

/** Read $-delimited input sections without evaluating external references. */
function sections(g: Geometry, rows: Row[]): Map<string, Row[]> {
  const blocks = new Map<string, Row[]>();
  let block: Row[] | undefined;
  for (const row of rows) {
    const name = row.fields[0].toLowerCase();
    if (name.startsWith('$')) {
      if (name === '$end') { block = undefined; continue; }
      if (blocks.has(name)) { g.fail(row, 'multiple ' + name + ' blocks unsupported'); }
      block = [];
      blocks.set(name, block);
    }
    block?.push(row);
  }
  return blocks;
}

/** Turbomole / xTB coord, using independent coordinate and lattice units. */
export class CoordParser extends StructureParser {
  parse(text: string): Structure {
    const g: Geometry = new Geometry('Coord');
    const blocks = sections(g, records(text));
    const coord = blocks.get('$coord');
    if (!coord) { g.fail(undefined, 'missing $coord'); }
    const lattice = blocks.get('$lattice');
    const periodic = blocks.get('$periodic');
    if (blocks.has('$cell') || (!!lattice !== !!periodic) || (periodic && periodic[0].fields[1] !== '3')) {
      g.fail(periodic?.[0], 'periodic geometry requires $periodic 3 and $lattice');
    }
    const factor = (header: Row): number => {
      const unit = header.fields[1]?.toLowerCase();
      if (unit === 'angs' || unit === 'angstrom') { return 1; }
      if (!unit || unit === 'bohr') { return BOHR_TO_ANGSTROM; }
      return g.fail(header, 'unsupported units');
    };
    if (lattice) { g.cell(lattice.slice(1), 0, factor(lattice[0])); }
    const fractional = coord[0].fields[1]?.toLowerCase() === 'frac';
    const scale = fractional ? 1 : factor(coord[0]);
    for (const row of coord.slice(1)) {
      const atom = g.site(row, row.fields[3], g.triple(row, 0, scale), fractional);
      atom.fixed = row.fields[4]?.toLowerCase() === 'f';
    }
    return g.finish();
  }

  serialize(s: Structure): string {
    const rows = ['$coord angs', ...s.atoms.map(a =>
      vector(a.getPosition()) + ' ' + a.element.toLowerCase() + (a.fixed ? ' f' : ''))];
    if (s.unitCell) { rows.push('$periodic 3', '$lattice angs', ...s.unitCell.getLatticeVectors().map(vector)); }
    return [...rows, '$end', ''].join('\n');
  }
}

/** Cartesian Q-Chem $molecule block, including charge and spin multiplicity. */
export class QChemParser extends StructureParser {
  parse(text: string): Structure {
    const g: Geometry = new Geometry('QChem');
    const rows = records(text);
    const data = sections(g, rows).get('$molecule');
    if (!data || data.length < 3 || !rows.some(r => r.line > data[1].line && r.fields[0].toLowerCase() === '$end')) {
      g.fail(data?.[0], 'incomplete $molecule block');
    }
    const [charge, spin] = data[1].fields.map(Number);
    if (!Number.isSafeInteger(charge) || !Number.isSafeInteger(spin) || spin < 1) {
      g.fail(data[1], 'expected charge and positive multiplicity');
    }
    g.structure.metadata.set('qchem.charge', charge);
    g.structure.metadata.set('qchem.multiplicity', spin);
    const scale = /^\s*input_bohr[\s=]+(?:true|1)\b/im.test(text) ? BOHR_TO_ANGSTROM : 1;
    for (const row of data.slice(2)) {
      if (row.fields.length !== 4) { g.fail(row, 'expected a Cartesian site'); }
      g.site(row, row.fields[0], g.triple(row, 1, scale));
    }
    return g.finish();
  }

  serialize(s: Structure): string {
    const charge = s.metadata.get('qchem.charge') ?? 0;
    const spin = s.metadata.get('qchem.multiplicity') ?? 1;
    return ['$molecule', `${charge} ${spin}`, ...s.atoms.map(a => a.element + ' ' + vector(a.getPosition())), '$end', ''].join('\n');
  }
}
