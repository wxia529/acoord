import { Structure } from '../../models/structure.js';
import { UnitCell } from '../../models/unitCell.js';
import { Atom } from '../../models/atom.js';
import { parseElement, getDefaultAtomRadius } from '../../utils/elementData.js';
import { BRIGHT_SCHEME } from '../../config/presets/color-schemes/index.js';
import { StructureParser } from './structureParser.js';

/** Require complete numeric fields, including scientific notation. */
export function mdNumber(token: string): number {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(token) || !Number.isFinite(Number(token))) {
    throw new Error(`Invalid MD numeric field "${token}"`);
  }
  return Number(token);
}

/** Only exact chemical symbols identify elements. Preserve other force-field labels. */
export function mdAtom(label: string, xyz: number[], sourceLabel = label): Atom {
  const element = /^[A-Z][a-z]?$/.test(label) ? parseElement(label) : undefined;
  if (xyz.length !== 3 || !xyz.every(Number.isFinite)) throw new Error('Invalid MD coordinates');
  return new Atom(element ?? 'X', xyz[0], xyz[1], xyz[2], undefined, {
    role: element ? 'real' : 'dummy',
    sourceLabel,
    color: element ? BRIGHT_SCHEME.colors[element] ?? '#C0C0C0' : '#C0C0C0',
    radius: element ? getDefaultAtomRadius(element) : 0.35,
  });
}

/** Geometry export cannot encode unmapped sites as chemical elements. */
export function checkMdExport(structure: Structure): void {
  if (!structure.atoms.length) throw new Error('Cannot export an empty structure');
  for (const atom of structure.atoms) {
    if (atom.role !== 'real' || !parseElement(atom.element)) {
      throw new Error(`Assign an element to ${atom.sourceLabel ?? atom.element} before export`);
    }
    if (!atom.getPosition().every(Number.isFinite)) throw new Error('Invalid MD coordinates');
  }
}

/** Return a restricted triclinic box and original lower corner for LAMMPS. */
export function lammpsBox(structure: Structure): { vectors: number[][]; origin: number[] } {
  checkMdExport(structure);
  const vectors = structure.unitCell?.getLatticeVectors();
  if (!vectors || [vectors[0][1], vectors[0][2], vectors[1][2]].some(value => Math.abs(value) > 1e-10) ||
    vectors.some((v, i) => v[i] <= 0)) {
    throw new Error('LAMMPS export requires an orthogonal or restricted triclinic cell');
  }
  const origin = structure.metadata.get('lammpsOrigin');
  return { vectors, origin: Array.isArray(origin) && origin.length === 3 && origin.every(Number.isFinite)
    ? origin : [0, 0, 0] };
}

/** LAMMPS read_data geometry, with distances in Å. */
export class LammpsDataParser extends StructureParser {
  parse(content: string): Structure {
    const [title, ...raw] = content.split(/\r?\n/);
    const lines = raw.map(line => line.trim()).filter(line => line && !line.startsWith('#'));
    const rows = lines.map(line => line.split('#')[0].trim());
    const count = Number(rows.find(row => /^\d+\s+atoms$/.test(row))?.split(/\s+/)[0]);
    if (!Number.isSafeInteger(count) || count <= 0) throw new Error('LAMMPS data: invalid atom count');
    const structure = new Structure(title, true);
    const labels = new Map<string, string>();
    for (const section of ['Masses', 'Atom Type Labels']) {
      const start = rows.indexOf(section);
      if (start < 0) continue;
      for (let i = start + 1; i < rows.length && /^\d+\s/.test(rows[i]); i++) {
        const [type, value] = rows[i].split(/\s+/);
        const label = section === 'Masses' ? lines[i].split('#')[1]?.trim() : value;
        if (label) labels.set(type, label);
      }
    }
    const vector = (key: string): number[] | undefined => rows.find(row => row.endsWith(' ' + key))
      ?.slice(0, -key.length).trim().split(/\s+/).map(mdNumber);
    const a = vector('avec');
    if (a) {
      const b = vector('bvec');
      const c = vector('cvec');
      if (!b || !c) throw new Error('LAMMPS data: incomplete cell');
      structure.unitCell = UnitCell.fromVectors([a, b, c]);
      structure.metadata.set('lammpsOrigin', vector('abc origin') ?? [0, 0, 0]);
    } else {
      const bounds = ['x', 'y', 'z'].map(axis => vector(axis + 'lo ' + axis + 'hi'));
      const lengths = bounds.map(pair => {
        if (!pair || pair.length !== 2 || pair[1] <= pair[0]) throw new Error('LAMMPS data: invalid box bounds');
        return pair[1] - pair[0];
      });
      const [xy, xz, yz] = vector('xy xz yz') ?? [0, 0, 0];
      structure.unitCell = UnitCell.fromVectors([[lengths[0], 0, 0], [xy, lengths[1], 0], [xz, yz, lengths[2]]]);
      structure.metadata.set('lammpsOrigin', bounds.map(pair => pair?.[0]));
    }
    const start = rows.indexOf('Atoms');
    if (start < 0) throw new Error('LAMMPS data: missing Atoms section');
    const style = lines[start].split('#')[1]?.trim().split(/\s+/)[0];
    const ids = new Set<string>();
    for (let i = 1; i <= count; i++) {
      const fields = rows[start + i]?.split(/\s+/);
      if (!fields || !/^\d+$/.test(fields[0]) || ids.has(fields[0])) {
        throw new Error(`LAMMPS data: invalid or missing atom ${i}`);
      }
      ids.add(fields[0]);
      const layout = style ?? ([5, 8].includes(fields.length) ? 'atomic' : [7, 10].includes(fields.length) ? 'full' : '');
      const molecular = ['molecular', 'bond', 'angle', 'full'].includes(layout);
      const typeIndex = molecular ? 2 : 1;
      const coordinate = typeIndex + (layout === 'full' || layout === 'charge' ? 2 : 1);
      if ((!molecular && layout !== 'atomic' && layout !== 'charge') ||
        ![coordinate + 3, coordinate + 6].includes(fields.length)) {
        throw new Error('LAMMPS data: specify a supported Atoms # style (atomic, charge, molecular, full)');
      }
      const label = labels.get(fields[typeIndex]) ?? fields[typeIndex];
      structure.addAtom(mdAtom(label, fields.slice(coordinate, coordinate + 3).map(mdNumber)));
    }
    return structure;
  }

  serialize(structure: Structure): string {
    const { vectors: [[a], [xy, b], [xz, yz, c]], origin: [x, y, z] } = lammpsBox(structure);
    const species = [...new Set(structure.atoms.map(atom => atom.element))];
    const lines = ['ACoord geometry (angstrom)', '', `${structure.atoms.length} atoms`, `${species.length} atom types`, '',
      `${x} ${x + a} xlo xhi`, `${y} ${y + b} ylo yhi`, `${z} ${z + c} zlo zhi`,
      `${xy} ${xz} ${yz} xy xz yz`, '', 'Atom Type Labels', ''];
    species.forEach((element, i) => lines.push(`${i + 1} ${element}`));
    lines.push('', 'Atoms # atomic', '');
    structure.atoms.forEach((atom, i) => lines.push([i + 1, atom.element, ...atom.getPosition()].join(' ')));
    return lines.join('\n') + '\n';
  }
}
