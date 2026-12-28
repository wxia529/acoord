import type { Structure } from '../../models/structure.js';
import { BOHR_TO_ANGSTROM } from '../../utils/constants.js';
import { Geometry, records, vector, type Row } from './geometryRows.js';
import { StructureParser } from './structureParser.js';

/** DFTB+ GEN clusters and three-dimensional periodic cells. */
export class GenParser extends StructureParser {
  parse(text: string): Structure {
    const g: Geometry = new Geometry('GEN');
    const rows = records(text);
    const count = Number(rows[0]?.fields[0]);
    const mode = rows[0]?.fields[1]?.toUpperCase();
    if (!Number.isSafeInteger(count) || count < 1 || !['C', 'F', 'S'].includes(mode)) {
      g.fail(rows[0], 'expected atom count and C, S or F');
    }
    if (rows.length !== count + (mode === 'C' ? 2 : 6)) { g.fail(rows[0], 'atom or cell row count mismatch'); }
    const species = rows[1].fields;
    if (mode !== 'C') {
      const origin = rows[count + 2];
      if (g.triple(origin).some(n => n !== 0)) { g.fail(origin, 'nonzero GEN origin unsupported'); }
      g.cell(rows.slice(count + 3));
    }
    for (let i = 0; i < count; i++) {
      const row = rows[i + 2];
      const type = Number(row.fields[1]);
      if (Number(row.fields[0]) !== i + 1 || !Number.isInteger(type) || !species[type - 1]) {
        g.fail(row, 'invalid site or species index');
      }
      g.site(row, species[type - 1], g.triple(row, 2), mode === 'F');
    }
    return g.finish();
  }

  serialize(s: Structure): string {
    const species = [...new Set(s.atoms.map(a => a.element))];
    const rows = [`${s.atoms.length} ${s.unitCell ? 'S' : 'C'}`, species.join(' ')];
    s.atoms.forEach((a, i) => rows.push(`${i + 1} ${species.indexOf(a.element) + 1} ${vector(a.getPosition())}`));
    if (s.unitCell) { rows.push('0 0 0', ...s.unitCell.getLatticeVectors().map(vector)); }
    return rows.join('\n') + '\n';
  }
}

/** FHI-aims geometry.in with Cartesian and fractional sites. */
export class AimsParser extends StructureParser {
  parse(text: string): Structure {
    const g: Geometry = new Geometry('Aims');
    const rows = records(text);
    const lattice = rows.filter(row => row.fields[0] === 'lattice_vector');
    if (lattice.length) { g.cell(lattice, 1); }
    for (const row of rows) {
      const [key] = row.fields;
      if (key === 'atom' || key === 'atom_frac') {
        g.site(row, row.fields[4], g.triple(row, 1), key === 'atom_frac');
      } else if (key === 'constrain_relaxation') {
        const atom = g.structure.atoms.at(-1);
        const axis = row.fields[1];
        if (!atom || !['x', 'y', 'z', '.true.', '.false.'].includes(axis)) {
          g.fail(row, 'unsupported constraint');
        }
        const flags = atom.selectiveDynamics ?? [true, true, true];
        if (axis.length === 1) { flags['xyz'.indexOf(axis)] = false; }
        else { flags.fill(axis === '.false.'); }
        atom.selectiveDynamics = flags;
        atom.fixed = !flags.some(Boolean);
      } else if (key.startsWith('atom') || key === 'empty' || key === 'include') {
        g.fail(row, 'unsupported site or include');
      }
    }
    return g.finish();
  }

  serialize(s: Structure): string {
    const rows = s.unitCell?.getLatticeVectors().map(v => 'lattice_vector ' + vector(v)) ?? [];
    for (const atom of s.atoms) {
      rows.push(`atom ${vector(atom.getPosition())} ${atom.element}`);
      if (atom.fixed) { rows.push('  constrain_relaxation .true.'); }
      else { atom.selectiveDynamics?.forEach((free, i) => {
        if (!free) { rows.push('  constrain_relaxation ' + 'xyz'[i]); }
      }); }
    }
    return rows.join('\n') + '\n';
  }
}

/** Wannier90 geometry blocks. Other input sections are not synthesized. */
export class WannierParser extends StructureParser {
  parse(text: string): Structure {
    const g: Geometry = new Geometry('Wannier90');
    const blocks = new Map<string, Row[]>();
    let current = '';
    for (const row of records(text)) {
      const [key, name] = row.fields.map(v => v.toLowerCase());
      if (key === 'begin') {
        if (!name || current || blocks.has(name)) { g.fail(row, 'duplicate or nested block'); }
        current = name;
        blocks.set(name, []);
      } else if (key === 'end') {
        if (!current || name !== current) { g.fail(row, 'mismatched block end'); }
        current = '';
      } else { blocks.get(current)?.push(row); }
    }
    if (current) { g.fail(undefined, 'unterminated ' + current); }
    const scale = (rows: Row[]): number => {
      if (rows[0]?.fields.length !== 1) { return 1; }
      const unit = rows.shift()?.fields[0].toLowerCase();
      if (unit === 'bohr') { return BOHR_TO_ANGSTROM; }
      if (unit === 'ang' || unit === 'angstrom') { return 1; }
      return g.fail(rows[0], 'unknown length unit');
    };
    const lattice = blocks.get('unit_cell_cart') ?? [];
    const latticeScale = scale(lattice);
    g.cell(lattice, 0, latticeScale);
    const frac = blocks.get('atoms_frac');
    const cart = blocks.get('atoms_cart');
    if (frac && cart) { g.fail(cart[0], 'conflicting atom blocks'); }
    const factor = cart ? scale(cart) : 1;
    for (const row of frac ?? cart ?? []) {
      g.site(row, row.fields[0], g.triple(row, 1, factor), !!frac);
    }
    return g.finish();
  }

  serialize(s: Structure): string {
    if (!s.unitCell) { throw new Error('Wannier90 requires lattice vectors'); }
    return ['begin unit_cell_cart', 'ang', ...s.unitCell.getLatticeVectors().map(vector), 'end unit_cell_cart',
      'begin atoms_cart', 'ang', ...s.atoms.map(a => a.element + ' ' + vector(a.getPosition())), 'end atoms_cart', ''].join('\n');
  }
}
