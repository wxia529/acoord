import { Structure } from '../../models/structure.js';
import { UnitCell } from '../../models/unitCell.js';
import { BOHR_TO_ANGSTROM } from '../../utils/constants.js';
import { StructureParser } from './structureParser.js';
import { addSite, checkGeometry, triple } from './quantumGeometry.js';

function scale(unit: string): number {
  switch (unit.toLowerCase()) {
    case 'angstrom': return 1;
    case 'bohr':
    case 'a.u.': return BOHR_TO_ANGSTROM;
    case 'nm': return 10;
    default: throw new Error(`CP2KParser: unsupported length unit ${unit}`);
  }
}

/** CP2K inline SUBSYS geometry with explicit cell and kind definitions. */
export class CP2KParser extends StructureParser {
  parse(content: string): Structure {
    const stack: string[] = [];
    const kinds = new Map<string, string>();
    const cellData = new Map<string, [number, number, number]>();
    const sites: string[][] = [];
    let kind = '';
    let scaled = false;
    let factor = 1;
    let found = false;
    for (const raw of content.split(/\r?\n/)) {
      const [token, ...fields] = raw.split(/[#!]/)[0].trim().split(/\s+/);
      if (!token) { continue; }
      if (token.startsWith('@')) { throw new Error('CP2KParser: preprocess input first'); }
      const key = token.toUpperCase();
      if (key === '&END') {
        const section = stack.pop();
        if (!section || (fields[0] && fields[0].toUpperCase() !== section)) {
          throw new Error('CP2KParser: mismatched section end');
        }
      } else if (key.startsWith('&')) {
        stack.push(key.slice(1));
        if (key === '&KIND') { kind = fields[0]; }
        if (key === '&COORD') {
          if (found) { throw new Error('CP2KParser: multiple COORD sections'); }
          found = true;
        }
      } else if (stack.at(-1) === 'KIND' && key === 'ELEMENT') {
        kinds.set(kind, fields[0]);
      } else if (stack.at(-1) === 'CELL') {
        if (key === 'PERIODIC' && !['XYZ', 'NONE'].includes(fields[0]?.toUpperCase())) {
          throw new Error('CP2KParser: partial periodicity is unsupported');
        }
        if (key === 'MULTIPLE_UNIT_CELL' && fields.some(value => value !== '1')) {
          throw new Error('CP2KParser: expanded cells are unsupported');
        }
        if (!['A', 'B', 'C', 'ABC', 'ALPHA_BETA_GAMMA'].includes(key)) { continue; }
        const unit = fields[0]?.match(/^\[(.+)\]$/)?.[1];
        if (unit) { fields.shift(); }
        const angles = key === 'ALPHA_BETA_GAMMA';
        if (angles && unit && unit.toLowerCase() !== 'deg') { throw new Error('Expected degrees'); }
        cellData.set(key, triple(fields, angles ? 1 : scale(unit ?? 'angstrom')));
      } else if (stack.at(-1) === 'COORD') {
        if (key === 'UNIT') {
          factor = scale(fields[0] ?? '');
        } else if (key === 'SCALED') {
          const flag = (fields[0] ?? 'T').toUpperCase();
          if (!/^(T|F|TRUE|FALSE|YES|NO|1|0)$/.test(flag)) { throw new Error('Invalid SCALED flag'); }
          scaled = /^(T|TRUE|YES|1)$/.test(flag);
        } else {
          sites.push([token, ...fields]);
        }
      }
    }
    if (stack.length) { throw new Error('CP2KParser: unclosed section'); }
    const structure = new Structure('CP2K', cellData.size > 0);
    const lengths = cellData.get('ABC');
    if (lengths) {
      const angles = cellData.get('ALPHA_BETA_GAMMA') ?? [90, 90, 90];
      structure.unitCell = new UnitCell(...lengths, ...angles);
    } else if (cellData.size) {
      structure.unitCell = UnitCell.fromVectors(['A', 'B', 'C'].map(axis => {
        const vector = cellData.get(axis);
        if (!vector) { throw new Error(`CP2KParser: missing cell vector ${axis}`); }
        return vector;
      }));
    }
    if (scaled && !structure.unitCell) { throw new Error('Scaled coordinates require a cell'); }
    for (const [label, ...values] of sites) {
      const xyz = triple(values, scaled ? 1 : factor);
      const position = scaled && structure.unitCell ? structure.unitCell.fractionalToCartesian(...xyz) : xyz;
      addSite(structure, kinds.get(label) ?? label, position);
    }
    checkGeometry(structure);
    return structure;
  }

  serialize(structure: Structure): string {
    checkGeometry(structure);
    const lines = ['&FORCE_EVAL', '  &SUBSYS'];
    if (structure.unitCell) {
      lines.push('    &CELL');
      structure.unitCell.getLatticeVectors().forEach((row, i) => lines.push(`      ${'ABC'[i]} [angstrom] ${row.join(' ')}`));
      lines.push('    &END CELL');
    }
    lines.push('    &COORD', '      UNIT angstrom');
    for (const atom of structure.atoms) { lines.push(`      ${atom.element} ${atom.getPosition().join(' ')}`); }
    lines.push('    &END COORD', '  &END SUBSYS', '&END FORCE_EVAL', '');
    return lines.join('\n');
  }
}
