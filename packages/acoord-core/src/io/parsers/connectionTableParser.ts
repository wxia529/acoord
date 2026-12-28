import type { Structure } from '../../models/structure.js';
import { StructureParser } from './structureParser.js';
import { Geometry } from './geometryRows.js';
import type { Row } from './geometryRows.js';

function integer(geometry: Geometry, row: Row, token: string, field: string): number {
  if (!/^\d+$/.test(token) || !Number.isSafeInteger(Number(token))) {
    geometry.fail(row, 'invalid ' + field);
  }
  return Number(token);
}

/** Explicit connectivity is authoritative even when the file declares zero bonds. */
class ConnectionTable extends Geometry {
  private readonly atomIds = new Map<number, string>();
  private readonly orders: Record<string, number> = {};
  private readonly types: Record<string, string> = {};

  constructor(format: string, name: string) {
    super(format);
    this.structure.name = name.trim() || format;
    this.structure.metadata.set('acoord.explicit', true);
    this.structure.metadata.set('bondOrders', this.orders);
    this.structure.metadata.set('bondTypes', this.types);
  }

  atom(row: Row, index: number, symbol: string, offset: number, label?: string): void {
    if (index < 1 || this.atomIds.has(index)) this.fail(row, 'invalid or duplicate atom ID');
    if (!/^[A-Za-z]{1,2}$/.test(symbol)) this.fail(row, 'expected an element symbol');
    const atom = this.site(row, symbol, this.triple(row, offset));
    atom.sourceLabel = label;
    this.atomIds.set(index, atom.id);
  }

  connect(row: Row, offset: number, orders: Record<string, number>): void {
    const first = this.atomIds.get(integer(this, row, row.fields[offset], 'first endpoint'));
    const second = this.atomIds.get(integer(this, row, row.fields[offset + 1], 'second endpoint'));
    if (!first || !second || first === second) this.fail(row, 'invalid bond endpoints');
    const type = row.fields[offset + 2];
    const normalized = type?.toLowerCase();
    if (!Object.hasOwn(orders, normalized)) this.fail(row, 'unsupported bond type ' + type);
    const bond = this.structure.addBond(first, second);
    if (!bond || Object.hasOwn(this.types, bond.id)) this.fail(row, 'duplicate bond');
    this.types[bond.id] = type;
    this.orders[bond.id] = orders[normalized];
  }
}

const MOL_ORDERS = { '1': 1, '2': 2, '3': 3, '4': 1.5 };
const MOL2_ORDERS = { '1': 1, '2': 2, '3': 3, ar: 1.5, am: 1 };

function readMol(lines: string[]): Structure {
  const table = new ConnectionTable('MOL', lines[0] ?? '');
  const counts = lines[3] ?? '';
  const header = { line: 4, fields: [] };
  if (!/\bV2000\s*$/i.test(counts)) table.fail(header, 'expected a V2000 counts line');
  const atoms = integer(table, header, counts.slice(0, 3).trim(), 'atom count');
  const bonds = integer(table, header, counts.slice(3, 6).trim(), 'bond count');
  const end = 4 + atoms + bonds;
  if (end >= lines.length) table.fail(header, 'truncated connection table');
  // V2000 fields are fixed width. Consecutive negative coordinates may have no separating spaces.
  for (let i = 4; i < 4 + atoms; i++) {
    const line = lines[i];
    const fields = [0, 10, 20].map(start => line.slice(start, start + 10).trim());
    table.atom({ line: i + 1, fields }, i - 3, line.slice(31, 34).trim(), 0);
  }
  for (let i = 4 + atoms; i < end; i++) {
    const fields = [0, 3, 6].map(start => lines[i].slice(start, start + 3).trim());
    table.connect({ line: i + 1, fields }, 0, MOL_ORDERS);
  }
  if (!lines.slice(end).some(line => /^M\s+END\s*$/.test(line))) {
    table.fail(undefined, 'missing M  END');
  }
  return table.finish();
}

/** Read fixed-column MDL V2000 MOL records and SDF record sequences. */
export class MolParser extends StructureParser {
  parse(content: string): Structure {
    return this.parseTrajectory(content)[0];
  }

  parseTrajectory(content: string): Structure[] {
    const frames: Structure[] = [];
    let lines: string[] = [];
    for (const line of content.split(/\r?\n/)) {
      if (line.trim() === '$$$$') {
        frames.push(readMol(lines));
        lines = [];
      } else {
        lines.push(line);
      }
    }
    if (lines.some(line => line.trim())) frames.push(readMol(lines));
    if (!frames.length) throw new Error('MOLParser: empty input');
    return frames;
  }

  serialize(): string {
    throw new Error('MOL/SDF is read-only');
  }
}

function readMol2(lines: string[], start: number): Structure {
  const table = new ConnectionTable('MOL2', lines[0] ?? '');
  const counts = { line: start + 2, fields: (lines[1] ?? '').trim().split(/\s+/) };
  const atomCount = integer(table, counts, counts.fields[0], 'atom count');
  const bondCount = integer(table, counts, counts.fields[1], 'bond count');
  const bondIds = new Set<number>();
  let section = '';
  for (let i = 2; i < lines.length; i++) {
    const value = lines[i].trim();
    if (!value || value.startsWith('#')) continue;
    if (value.startsWith('@<')) {
      section = value.toUpperCase();
      continue;
    }
    const row = { line: start + i + 1, fields: value.split(/\s+/) };
    const fields = row.fields;
    if (section === '@<TRIPOS>ATOM') {
      if (fields.length < 6) table.fail(row, 'expected atom ID, name, coordinates and type');
      const id = integer(table, row, fields[0], 'atom ID');
      const element = fields[5].split('.')[0];
      table.atom(row, id, element, 2, fields[1]);
    } else if (section === '@<TRIPOS>BOND') {
      const id = integer(table, row, fields[0], 'bond ID');
      if (id < 1 || bondIds.has(id)) table.fail(row, 'invalid or duplicate bond ID');
      bondIds.add(id);
      table.connect(row, 1, MOL2_ORDERS);
    }
  }
  if (atomCount !== table.structure.atoms.length || bondCount !== table.structure.bonds.length) {
    table.fail(counts, 'atom or bond count mismatch');
  }
  return table.finish();
}

/** Read Tripos MOL2 molecules using SYBYL types and source atom IDs. */
export class Mol2Parser extends StructureParser {
  parse(content: string): Structure {
    return this.parseTrajectory(content)[0];
  }

  parseTrajectory(content: string): Structure[] {
    const lines = content.split(/\r?\n/);
    const frames: Structure[] = [];
    let start = -1;
    for (let i = 0; i <= lines.length; i++) {
      if (i === lines.length || lines[i].trim().toUpperCase() === '@<TRIPOS>MOLECULE') {
        if (start >= 0) frames.push(readMol2(lines.slice(start, i), start));
        start = i + 1;
      }
    }
    if (!frames.length) throw new Error('MOL2Parser: missing @<TRIPOS>MOLECULE');
    return frames;
  }

  serialize(): string {
    throw new Error('MOL2 is read-only');
  }
}
