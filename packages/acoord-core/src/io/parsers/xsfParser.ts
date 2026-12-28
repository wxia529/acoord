import type { Structure } from '../../models/structure.js';
import { ELEMENT_DATA } from '../../utils/elementData.js';
import { Geometry, vector } from './geometryRows.js';
import type { Row } from './geometryRows.js';
import { StructureParser } from './structureParser.js';

/** Single-frame XCrySDen geometry in Cartesian angstroms. */
export class XSFParser extends StructureParser {
  parse(content: string): Structure {
    const geometry = new Geometry('XSF');
    const lines = content.matchAll(/[^\n]*\n|[^\n]+$/g);
    let number = 0;
    const next = (): Row | undefined => {
      for (const match of lines) {
        number++;
        const text = match[0].split('#')[0].trim();
        if (text) return { fields: text.split(/\s+/), line: number };
      }
      return undefined;
    };
    const vectors = (): Row[] => {
      const rows: Row[] = [];
      for (let i = 0; i < 3; i++) {
        const row = next();
        if (!row) return geometry.fail(row, 'incomplete vector block');
        rows.push(row);
      }
      return rows;
    };
    let header = next();
    if (header?.fields[0] === 'ANIMSTEPS') {
      if (header.fields[1] !== '1') geometry.fail(header, 'only single-frame XSF is supported');
      header = next();
    }
    const mode = header?.fields[0] ?? '';
    if (['CRYSTAL', 'SLAB', 'POLYMER'].includes(mode)) {
      geometry.structure.metadata.set('xsfMode', mode);
      header = next();
    }
    let count: number | undefined;
    if (header?.fields[0] === 'PRIMVEC') {
      geometry.cell(vectors());
      header = next();
      if (header?.fields[0] === 'CONVVEC') {
        vectors();
        header = next();
      }
      if (header?.fields[0] !== 'PRIMCOORD') geometry.fail(header, 'expected PRIMCOORD');
      const size = next();
      count = Number(size?.fields[0]);
      if (!Number.isSafeInteger(count) || count <= 0) geometry.fail(size, 'invalid atom count');
    } else if (mode !== 'ATOMS') {
      geometry.fail(header, 'expected ATOMS or PRIMVEC');
    }
    let row = next();
    while (row && !row.fields[0].startsWith('BEGIN')) {
      if (count !== undefined && geometry.structure.atoms.length >= count) {
        geometry.fail(row, 'unexpected records after PRIMCOORD');
      }
      if (![4, 7].includes(row.fields.length)) geometry.fail(row, 'expected an atom with optional forces');
      geometry.site(row, row.fields[0], geometry.triple(row, 1));
      row = next();
    }
    if (count !== undefined && geometry.structure.atoms.length !== count) {
      geometry.fail(row, 'incomplete PRIMCOORD block');
    }
    return geometry.finish();
  }

  serialize(structure: Structure): string {
    if (!structure.atoms.length) throw new Error('XSF: no atoms to export');
    const lines: string[] = [];
    if (structure.unitCell) {
      const mode = structure.metadata.get('xsfMode');
      lines.push(mode === 'SLAB' || mode === 'POLYMER' ? mode : 'CRYSTAL', 'PRIMVEC');
      lines.push(...structure.unitCell.getLatticeVectors().map(vector), 'PRIMCOORD', `${structure.atoms.length} 1`);
    } else {
      lines.push('ATOMS');
    }
    for (const atom of structure.atoms) {
      if (atom.role !== 'real' || !Object.hasOwn(ELEMENT_DATA, atom.element)) {
        throw new Error(`XSF: cannot export site ${atom.element}`);
      }
      lines.push(`${ELEMENT_DATA[atom.element].atomicNumber} ${vector(atom.getPosition())}`);
    }
    return lines.join('\n') + '\n';
  }
}
