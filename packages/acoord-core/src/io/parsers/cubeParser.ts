import type { Structure } from '../../models/structure.js';
import { UnitCell } from '../../models/unitCell.js';
import { BOHR_TO_ANGSTROM } from '../../utils/constants.js';
import { Geometry } from './geometryRows.js';
import type { Row } from './geometryRows.js';
import { StructureParser } from './structureParser.js';

/** Read only Gaussian Cube geometry, leaving orbital labels and grid samples untouched. */
export class CubeParser extends StructureParser {
  parse(content: string): Structure {
    const geometry = new Geometry('Cube');
    let cursor = 0;
    let line = 0;
    const next = (): Row => {
      if (cursor >= content.length) geometry.fail(undefined, 'incomplete geometry');
      const stop = content.indexOf('\n', cursor);
      const value = content.slice(cursor, stop < 0 ? content.length : stop);
      cursor += value.length + 1;
      return { fields: value.trim().split(/\s+/), line: ++line };
    };
    geometry.structure.name = next().fields.join(' ');
    const castep = next().fields.includes('castep2cube');
    const header = next();
    const atoms = Math.abs(Number(header.fields[0]));
    if (!Number.isSafeInteger(atoms) || !atoms) geometry.fail(header, 'invalid atom count');
    const axes = [next(), next(), next()];
    const sizes = axes.map(row => Number(row.fields[0]));
    if (!sizes.every(n => Number.isSafeInteger(n) && n !== 0 && Math.sign(n) === Math.sign(sizes[0]))) {
      geometry.fail(axes[0], 'invalid or mixed grid counts');
    }
    const scale = sizes[0] < 0 ? 1 : BOHR_TO_ANGSTROM;
    geometry.structure.metadata.set('cubeOrigin', geometry.triple(header, 1, scale));
    const vectors = axes.map((row, i) => geometry.triple(row, 1, scale * (Math.abs(sizes[i]) - Number(castep))));
    geometry.structure.unitCell = UnitCell.fromVectors(vectors);
    geometry.structure.isCrystal = true;
    for (let i = 0; i < atoms; i++) {
      const row = next();
      if (!/^\d+$/.test(row.fields[0])) geometry.fail(row, 'expected an atomic number');
      geometry.site(row, row.fields[0], geometry.triple(row, 2, scale));
    }
    return geometry.finish();
  }

  serialize(_structure: Structure): string {
    throw new Error('Cube is read-only: geometry does not contain volumetric samples');
  }
}
