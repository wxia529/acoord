import { Structure } from '../../models/structure.js';
import { UnitCell } from '../../models/unitCell.js';
import { StructureParser } from './structureParser.js';
import type { FrameIndex } from '../frameIndex.js';
import { lammpsBox, mdAtom, mdNumber } from './lammpsDataParser.js';

function readFrame(content: string): Structure {
  const lines = content.trim().split(/\r?\n/);
  let cursor = 0;
  const next = (): string => {
    const line = lines[cursor++];
    if (!line?.trim()) throw new Error(`LAMMPS dump: missing line ${cursor}`);
    return line.trim();
  };
  const item = (key: string): string[] => {
    const line = next();
    if (!line.startsWith('ITEM: ' + key)) throw new Error(`LAMMPS dump: expected ${key}`);
    return line.slice(6 + key.length).trim().split(/\s+/);
  };
  item('TIMESTEP');
  const step = mdNumber(next());
  item('NUMBER OF ATOMS');
  const count = mdNumber(next());
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('LAMMPS dump: invalid atom count');
  const box = item('BOX BOUNDS');
  const general = box[0] === 'abc';
  const tilted = box[0] === 'xy';
  const bounds = Array.from({ length: 3 }, () => next().split(/\s+/).map(mdNumber));
  if (bounds.some(row => row.length !== (general ? 4 : tilted ? 3 : 2))) {
    throw new Error('LAMMPS dump: invalid box dimensions');
  }
  const structure = new Structure(`Timestep ${step}`, true);
  structure.metadata.set('timestep', step);
  const origin = bounds.map(row => row[general ? 3 : 0]);
  if (general) {
    structure.unitCell = UnitCell.fromVectors(bounds.map(row => row.slice(0, 3)));
  } else {
    // The restricted dump encloses a tilted cell in axis-aligned bounds.
    const [[xlo, xhi, xy = 0], [ylo, yhi, xz = 0], [zlo, zhi, yz = 0]] = bounds;
    origin[0] = xlo - Math.min(0, xy, xz, xy + xz);
    origin[1] = ylo - Math.min(0, yz);
    const a = xhi - Math.max(0, xy, xz, xy + xz) - origin[0];
    const b = yhi - Math.max(0, yz) - origin[1];
    if (a <= 0 || b <= 0 || zhi <= zlo) throw new Error('LAMMPS dump: invalid bounds');
    structure.unitCell = UnitCell.fromVectors([[a, 0, 0], [xy, b, 0], [xz, yz, zhi - zlo]]);
  }
  structure.metadata.set('lammpsOrigin', origin);
  const columns = item('ATOMS');
  const indices = ['', 'u', 's', 'su'].map(suffix => ['x', 'y', 'z'].map(axis => columns.indexOf(axis + suffix)));
  const mode = indices.findIndex(group => group.every(index => index >= 0));
  if (mode < 0) throw new Error('LAMMPS dump: incomplete coordinate triplet');
  const element = columns.indexOf('element');
  const type = columns.indexOf('type');
  const id = columns.indexOf('id');
  const ids = new Set<number>();
  for (let i = 0; i < count; i++) {
    const fields = next().split(/\s+/);
    if (fields.length !== columns.length) throw new Error('LAMMPS dump: invalid atom row');
    const xyz = indices[mode].map(index => mdNumber(fields[index]));
    if (mode >= 2) {
      const cart = structure.unitCell.fractionalToCartesian(xyz[0], xyz[1], xyz[2]);
      for (let k = 0; k < 3; k++) xyz[k] = cart[k] + origin[k];
    }
    const label = fields[element] ?? fields[type] ?? 'X';
    const atom = mdAtom(label, xyz);
    if (id >= 0) {
      const key = mdNumber(fields[id]);
      if (!Number.isSafeInteger(key) || key < 1 || ids.has(key)) throw new Error('LAMMPS dump: invalid atom id');
      ids.add(key);
      atom.label = fields[id];
    }
    structure.addAtom(atom);
  }
  if (id >= 0) structure.atoms.sort((a, b) => Number(a.label) - Number(b.label));
  return structure;
}

/** LAMMPS text dump with named columns and per-frame boxes. */
export class LammpsDumpParser extends StructureParser {
  parse(content: string): Structure {
    return this.parseTrajectory(content)[0];
  }

  parseTrajectory(content: string, indexStore?: FrameIndex): Structure[] {
    const frames: Structure[] = [];
    for (const units of content.matchAll(/^ITEM: UNITS[ \t]*\r?\n([^\r\n]*)/gm)) {
      if (!['metal', 'real'].includes(units[1].trim())) {
        throw new Error(`LAMMPS dump: unsupported units ${units[1]}; coordinates must be in Å`);
      }
    }
    const add = (start: number, stop: number): void => {
      const load = (): Structure => readFrame(content.slice(start, stop));
      if (indexStore) indexStore.add(load);
      else frames.push(load());
    };
    let start = -1;
    for (const match of content.matchAll(/^[ \t]*ITEM: TIMESTEP[ \t]*\r?$/gm)) {
      if (start >= 0) add(start, match.index);
      start = match.index;
    }
    if (start < 0) throw new Error('LAMMPS dump: missing TIMESTEP');
    add(start, content.length);
    return indexStore?.frames ?? frames;
  }

  serialize(structure: Structure): string {
    const { vectors: [[a], [xy, b], [xz, yz, c]], origin: [x, y, z] } = lammpsBox(structure);
    const lines = ['ITEM: TIMESTEP', String(structure.metadata.get('timestep') ?? 0),
      'ITEM: NUMBER OF ATOMS', String(structure.atoms.length), 'ITEM: BOX BOUNDS xy xz yz pp pp pp',
      [x + Math.min(0, xy, xz, xy + xz), x + a + Math.max(0, xy, xz, xy + xz), xy].join(' '),
      [y + Math.min(0, yz), y + b + Math.max(0, yz), xz].join(' '),
      [z, z + c, yz].join(' '), 'ITEM: ATOMS id element x y z'];
    structure.atoms.forEach((atom, i) => lines.push([i + 1, atom.element, ...atom.getPosition()].join(' ')));
    return lines.join('\n') + '\n';
  }

  serializeTrajectory(structures: Structure[]): string {
    if (!structures.length) throw new Error('No dump frames to serialize');
    return structures.map(frame => this.serialize(frame)).join('');
  }
}
