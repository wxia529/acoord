import { Structure } from '../../models/structure.js';
import { UnitCell } from '../../models/unitCell.js';
import { StructureParser } from './structureParser.js';
import type { FrameIndex } from '../frameIndex.js';
import { mdAtom, mdNumber, checkMdExport } from './lammpsDataParser.js';

function readGro(content: string): Structure {
  const [title, count, ...rows] = content.split(/\r?\n/);
  const size = Number(count);
  if (!Number.isSafeInteger(size) || size <= 0 || rows.length <= size) throw new Error('GRO: invalid frame length');
  const structure = new Structure(title);
  // GROMACS determines field width from the spacing between decimal points.
  const first = rows[0].indexOf('.', 20);
  const width = rows[0].indexOf('.', first + 1) - first;
  if (first < 20 || width < 6) throw new Error('GRO: invalid coordinate precision');
  for (let i = 0; i < size; i++) {
    const row = rows[i];
    const name = row.slice(10, 15).trim();
    if (!name || row.length < 20 + 3 * width || !/^\d+$/.test(row.slice(15, 20).trim())) {
      throw new Error(`GRO: invalid atom row ${i + 1}`);
    }
    const xyz = [0, 1, 2].map(k => mdNumber(row.slice(20 + k * width, 20 + (k + 1) * width).trim()) * 10);
    const atom = mdAtom(name, xyz);
    atom.label = row.slice(0, 10);
    structure.addAtom(atom);
  }
  const box = rows[size].trim().split(/\s+/).map(value => 10 * mdNumber(value));
  if (box.length !== 3 && box.length !== 9) throw new Error('GRO: expected three or nine box components');
  if (box.some(value => value !== 0)) {
    const [a, b, c, ay = 0, az = 0, bx = 0, bz = 0, cx = 0, cy = 0] = box;
    structure.unitCell = UnitCell.fromVectors([[a, ay, az], [bx, b, bz], [cx, cy, c]]);
    structure.isCrystal = true;
  }
  return structure;
}

/** Fixed-width GROMACS coordinate snapshots. Internal coordinates are in Å. */
export class GROParser extends StructureParser {
  parse(content: string): Structure {
    return this.parseTrajectory(content)[0];
  }

  parseTrajectory(content: string, indexStore?: FrameIndex): Structure[] {
    const frames: Structure[] = [];
    let cursor = 0;
    const line = (): string => {
      if (cursor >= content.length) throw new Error('GRO: truncated frame');
      const end = content.indexOf('\n', cursor);
      const value = content.slice(cursor, end < 0 ? content.length : end);
      cursor += value.length + 1;
      return value.trim();
    };
    while (cursor < content.length) {
      const start = cursor;
      const title = line();
      if (!title && cursor >= content.length) break;
      const count = Number(line());
      if (!Number.isSafeInteger(count) || count <= 0) throw new Error('GRO: invalid atom count');
      for (let i = 0; i <= count; i++) line();
      const stop = cursor;
      const load = (): Structure => readGro(content.slice(start, stop));
      if (indexStore) indexStore.add(load);
      else frames.push(load());
    }
    if (!frames.length && !indexStore?.frames.length) throw new Error('GRO: no frames');
    return indexStore?.frames ?? frames;
  }

  serialize(structure: Structure): string {
    checkMdExport(structure);
    const lines = [structure.name.replace(/[\r\n]/g, ' '), String(structure.atoms.length)];
    structure.atoms.forEach((atom, i) => {
      const residue = atom.label?.length === 10 ? atom.label : '    1MOL  ';
      const fields = atom.getPosition().map(value => (value / 10).toFixed(3).padStart(8));
      if (fields.some(field => field.length > 8)) throw new Error('GRO: coordinate exceeds field width');
      lines.push(residue + atom.element.padStart(5) + String((i + 1) % 100000).padStart(5) + fields.join(''));
    });
    const vectors = structure.unitCell?.getLatticeVectors();
    const box = [0, 0, 0];
    if (vectors) {
      const [[a, ay, az], [bx, b, bz], [cx, cy, c]] = vectors;
      box.splice(0, 3, a, b, c);
      if (ay || az || bx || bz || cx || cy) box.push(ay, az, bx, bz, cx, cy);
    }
    lines.push(box.map(value => (value / 10).toFixed(8)).join(' '));
    return lines.join('\n') + '\n';
  }

  serializeTrajectory(structures: Structure[]): string {
    if (!structures.length) throw new Error('GRO: no frames to serialize');
    return structures.map(frame => this.serialize(frame)).join('');
  }
}
