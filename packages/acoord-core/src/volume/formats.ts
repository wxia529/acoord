import { cubeHeader } from '../io/fileSession.js';
import { ELEMENT_DATA } from '../utils/elementData.js';
import { BOHR_TO_ANGSTROM } from '../utils/constants.js';
import type { VolumeData, Vec3 } from './types.js';

type Basis = VolumeData['steps'];

function numberOf(token: string): number {
  const n = Number(token.replace(/[dD]/, 'E'));
  if (!Number.isFinite(n)) throw new Error('Invalid grid number ' + token);
  return n;
}

function count(n: number): number {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('Invalid grid count ' + n);
  return n;
}

function triple(values: number[]): Vec3 {
  if (values.length < 3) throw new Error('Expected three coordinates');
  return [values[0], values[1], values[2]];
}

function scale(v: Vec3, factor: number): Vec3 {
  return [v[0] * factor, v[1] * factor, v[2] * factor];
}

function basis(read: (i: number) => Vec3): Basis {
  return [read(0), read(1), read(2)];
}

function size(shape: Vec3): number {
  const n = count(count(shape[0]) * count(shape[1]) * count(shape[2]));
  if (n > 134217728) throw new Error('Grid exceeds 512 MiB');
  return n;
}

function symbol(label: string): string {
  const element = Object.hasOwn(ELEMENT_DATA, label)
    ? ELEMENT_DATA[label]
    : Object.values(ELEMENT_DATA).find((item) => item.atomicNumber === Number(label));
  if (!element && label !== '0' && label !== 'X') throw new Error('Unknown element ' + label);
  return element?.symbol ?? 'X';
}

// Decode one MiB at a time. A UTF-8 character, exponent or CRLF may span chunks.
function* records(input: string | Uint8Array): Generator<string> {
  const step = 1024 * 1024;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let tail = '';
  for (let start = 0; start < input.length; start += step) {
    const end = Math.min(input.length, start + step);
    const block =
      tail +
      (typeof input === 'string'
        ? input.slice(start, end)
        : decoder.decode(input.subarray(start, end), { stream: end < input.length }));
    let cursor = 0;
    for (let i = block.indexOf('\n'); i >= 0; i = block.indexOf('\n', cursor)) {
      yield block.slice(cursor, i);
      cursor = i + 1;
    }
    tail = block.slice(cursor);
    if (tail.length > 8 * step) throw new Error('Grid row exceeds 8 MiB');
  }
  if (tail) yield tail;
}

class Rows {
  private readonly lines: Iterator<string>;
  private fields: string[] = [];
  private index = 0;
  private line = 0;
  private allocated = 0;

  constructor(
    readonly text: string | Uint8Array,
    private readonly comments = false,
  ) {
    this.lines = records(text);
  }

  next(required = true, skipEmpty = true): string {
    if (this.index < this.fields.length) throw new Error('Extra samples at line ' + this.line);
    for (let row = this.lines.next(); !row.done; row = this.lines.next()) {
      this.line++;
      const value = (this.comments ? row.value.split('#', 1)[0] : row.value).trim();
      if (value || !skipEmpty) return value;
    }
    if (required) throw new Error('Unexpected EOF after line ' + this.line);
    return '';
  }

  numbers(): number[] {
    return this.next().split(/\s+/).map(numberOf);
  }

  vector(): Vec3 {
    return triple(this.numbers());
  }

  value(): number {
    if (this.index === this.fields.length) {
      this.fields = this.next().split(/\s+/);
      this.index = 0;
    }
    return numberOf(this.fields[this.index++]);
  }

  samples(n: number): Float32Array {
    if (count(n) > this.text.length) throw new Error('Incomplete grid');
    this.allocated += n;
    if (this.allocated > 134217728) throw new Error('Channels exceed 512 MiB');
    const values = new Float32Array(n);
    for (let i = 0; i < n; i++) values[i] = this.value();
    return values;
  }
}

// Cube and OpenDX store the final axis fastest.
// https://h5cube-spec.readthedocs.io/en/latest/cubeformat.html
function offset(i: number, [nx, ny, nz]: Vec3): number {
  return Math.floor(i / (ny * nz)) + nx * ((Math.floor(i / nz) % ny) + ny * (i % nz));
}

function cube(rows: Rows): VolumeData {
  rows.next(true, false);
  rows.next(true, false);
  const [nat, x, y, z, nval = 1] = rows.numbers();
  const axes = [rows.numbers(), rows.numbers(), rows.numbers()];
  const factor = axes[0][0] < 0 ? 1 : BOHR_TO_ANGSTROM;
  if (axes.some((a) => Math.sign(a[0]) !== Math.sign(axes[0][0]))) throw new Error('Mixed Cube units');
  const shape = triple(axes.map((a) => Math.abs(a[0])));
  const steps = basis((i) => scale(triple(axes[i].slice(1)), factor));
  const atoms: VolumeData['atoms'] = [];
  for (let i = 0; i < count(Math.abs(nat) + 1) - 1; i++) {
    const atom = rows.numbers();
    atoms.push({ element: symbol(String(atom[0])), position: scale(triple(atom.slice(2)), factor) });
  }
  const n = size(shape);
  const total = count(nat < 0 ? rows.value() : nval);
  if (total > 65536) throw new Error('Too many Cube channels');
  if (n * total > Math.min(rows.text.length, 134217728)) throw new Error('Incomplete Cube');
  const channels = Array.from({ length: total }, (_, i) => ({
    name: nat < 0 ? 'Orbital ' + rows.value() : 'Field ' + (i + 1),
    unit: '',
    values: new Float32Array(n),
  }));
  for (let i = 0; i < n; i++) {
    const index = offset(i, shape);
    for (const channel of channels) channel.values[index] = rows.value();
  }
  if (rows.next(false)) throw new Error('Unexpected Cube samples');
  return {
    format: 'cube',
    origin: scale([x, y, z], factor),
    steps,
    shape,
    atoms,
    channels,
    periodic: [false, false, false],
  };
}

// https://www.mdanalysis.org/GridDataFormats/gridData/formats/OpenDX.html
function dx(rows: Rows): VolumeData {
  let shape: Vec3 | undefined;
  let origin: Vec3 | undefined;
  const deltas: Vec3[] = [];
  for (;;) {
    const line = rows.next();
    const fields = line.split(/\s+/);
    if (/class gridpositions counts/i.test(line)) shape = triple(fields.slice(-3).map(numberOf));
    if (fields[0] === 'origin') origin = triple(fields.slice(1).map(numberOf));
    if (fields[0] === 'delta') deltas.push(triple(fields.slice(1).map(numberOf)));
    const header = line.match(/rank\s+0\s+items\s+(\d+)\s+data follows\s*(.*)/i);
    if (!header) continue;
    if (!shape || !origin || deltas.length !== 3 || size(shape) !== Number(header[1]))
      throw new Error('Invalid DX header');
    const n = size(shape);
    if (n > rows.text.length) throw new Error('Incomplete DX grid');
    const values = new Float32Array(n);
    const initial = header[2] ? header[2].split(/\s+/).map(numberOf) : [];
    for (let i = 0; i < n; i++) values[offset(i, shape)] = initial[i] ?? rows.value();
    if (initial.length > n || /^[-+.\d]/.test(rows.next(false))) throw new Error('Extra DX samples');
    return {
      format: 'dx',
      shape,
      origin,
      steps: basis((i) => deltas[i]),
      atoms: [],
      periodic: [false, false, false],
      channels: [{ name: 'Field', unit: '', values }],
    };
  }
}

// General XSF grids include both endpoints. https://www.xcrysden.org/doc/XSF.html
function xsf(rows: Rows): VolumeData {
  let result: VolumeData | undefined;
  let remaining = 0;
  const atoms: VolumeData['atoms'] = [];
  let geometry = '';
  for (let line = rows.next(false); line; line = rows.next(false)) {
    if (/^PRIMCOORD$/i.test(line)) {
      remaining = count(rows.numbers()[0]);
      continue;
    }
    if (/^ATOMS$/i.test(line)) {
      remaining = Infinity;
      continue;
    }
    if (/^(BEGIN|DATAGRID)/i.test(line) && remaining === Infinity) remaining = 0;
    if (remaining) {
      const [label, ...coords] = line.split(/\s+/);
      atoms.push({ element: symbol(label), position: triple(coords.slice(0, 3).map(numberOf)) });
      remaining--;
      continue;
    }
    const match = line.match(/^(?:BEGIN_)?DATAGRID_3D(.*)$/i);
    if (!match) continue;
    remaining = 0;
    const shape = rows.vector();
    const origin = rows.vector();
    const steps = basis((i) => scale(rows.vector(), 1 / Math.max(1, shape[i] - 1)));
    const channel = {
      name: match[1].replace(/^_/, '').trim() || 'Field',
      unit: '',
      values: rows.samples(size(shape)),
    };
    if (!/^END_DATAGRID_3D/i.test(rows.next())) throw new Error('Missing END_DATAGRID_3D');
    if (!result) {
      result = { format: 'xsf', shape, origin, steps, atoms, periodic: [false, false, false], channels: [] };
      geometry = JSON.stringify([shape, origin, steps]);
    } else if (geometry !== JSON.stringify([shape, origin, steps])) {
      throw new Error('Incompatible XSF grids');
    }
    result.channels.push(channel);
  }
  if (!result || (Number.isFinite(remaining) && remaining)) throw new Error('Incomplete XSF');
  return result;
}

function determinant([a, b, c]: Basis): number {
  return (
    a[0] * (b[1] * c[2] - b[2] * c[1]) +
    a[1] * (b[2] * c[0] - b[0] * c[2]) +
    a[2] * (b[0] * c[1] - b[1] * c[0])
  );
}

function channelNames(format: string, total: number): string[] {
  if (format === 'ELFCAR') return total === 2 ? ['ELF up', 'ELF down'] : ['ELF'];
  if (format === 'LOCPOT')
    return total === 2
      ? ['Potential up', 'Potential down']
      : ['Potential', 'Potential B1', 'Potential B2', 'Potential B3'];
  const density = format === 'DELTA_CHG' ? 'Density difference' : 'Charge density';
  return total === 4
    ? [density, 'Magnetization X', 'Magnetization Y', 'Magnetization Z']
    : [density, 'Magnetization'];
}

// See also pymatgen VolumetricData.parse_file for repeated grid headers:
// https://github.com/materialsproject/pymatgen/blob/v2024.11.13/src/pymatgen/io/vasp/outputs.py
// VASP charge samples integrate to the electron count after averaging over grid points.
// https://vasp.at/wiki/CHGCAR https://vasp.at/wiki/LOCPOT https://vasp.at/wiki/ELFCAR
function vasp(rows: Rows, format: string): VolumeData {
  const title = rows.next(true, false);
  const factors = rows.numbers();
  const lattice = basis(() => rows.vector());
  if (factors.length === 1) {
    const s = factors[0];
    factors.fill(s < 0 ? Math.cbrt(-s / Math.abs(determinant(lattice))) : s);
    factors.push(factors[0], factors[0]);
  }
  if (factors.length !== 3 || factors.some((s) => !Number.isFinite(s) || s <= 0))
    throw new Error('Invalid lattice scale');
  const cartesian = (v: Vec3): Vec3 => triple(v.map((x, i) => x * factors[i]));
  const cell = basis((i) => cartesian(lattice[i]));
  const volume = Math.abs(determinant(cell));
  if (!volume) throw new Error('Singular VASP lattice');
  const labels = rows.next().split(/\s+/);
  const legacy = /^\d+$/.test(labels[0]);
  const counts = legacy ? labels.map(numberOf) : rows.numbers();
  const names = legacy ? title.trim().split(/\s+/) : labels;
  if (!legacy && names.length !== counts.length) throw new Error('Mismatched species counts');
  let mode = rows.next();
  if (/^s/i.test(mode)) mode = rows.next();
  if (!/^[cdk]/i.test(mode)) throw new Error('Missing coordinate mode');
  const atoms: VolumeData['atoms'] = [];
  counts.forEach((amount, i) => {
    const label = names[i]?.split('_')[0];
    const element =
      legacy && (names.length !== counts.length || !Object.hasOwn(ELEMENT_DATA, label)) ? 'X' : symbol(label);
    for (let j = 0; j < count(amount + 1) - 1; j++) {
      const v = triple(rows.next().split(/\s+/).slice(0, 3).map(numberOf));
      const position = /^d/i.test(mode)
        ? triple(v.map((_, k) => v[0] * cell[0][k] + v[1] * cell[1][k] + v[2] * cell[2][k]))
        : cartesian(v);
      atoms.push({ element, position });
    }
  });
  const shape = rows.vector();
  const steps = basis((i) => scale(cell[i], 1 / shape[i]));
  const n = size(shape);
  const unit =
    format === 'LOCPOT' ? 'eV' : format === 'ELFCAR' ? '1' : format === 'vasp' ? '' : 'e/angstrom^3';
  const channels: VolumeData['channels'] = [];
  for (;;) {
    const values = rows.samples(n);
    if (unit === 'e/angstrom^3') {
      for (let i = 0; i < n; i++) values[i] /= volume;
    }
    channels.push({ values, unit, name: '' });
    let line = rows.next(false);
    const hasAugmentation = /^augmentation occupancies/i.test(line);
    while (/^augmentation occupancies/i.test(line)) {
      const length = count(numberOf(line.split(/\s+/).at(-1) ?? ''));
      for (let i = 0; i < length; i++) rows.value();
      line = rows.next(false);
    }
    // Magnetic CHGCARs can include a per-site record before the next grid.
    if (hasAugmentation && /[.EeDd]/.test(line)) {
      let sites = atoms.length;
      while (sites > 0) {
        sites -= line.split(/\s+/).map(numberOf).length;
        if (sites < 0) throw new Error('Unexpected augmentation record');
        line = rows.next(sites > 0);
      }
    }
    if (!line) break;
    if (channels.length >= 4 || line.split(/\s+/).map(numberOf).join() !== shape.join()) {
      throw new Error('Unexpected VASP grid dimensions');
    }
  }
  if (![1, 2, 4].includes(channels.length)) throw new Error('Expected 1, 2 or 4 VASP channels');
  if (format === 'ELFCAR' && channels.length > 2) throw new Error('Expected one or two ELF blocks');
  const namesByIndex = channelNames(format, channels.length);
  channels.forEach((channel, i) => {
    channel.name = format === 'vasp' ? 'Field ' + (i + 1) : (namesByIndex[i] ?? 'Field ' + (i + 1));
  });
  return { format, shape, steps, origin: [0, 0, 0], periodic: [true, true, true], channels, atoms };
}

/** Decode a scalar grid with Cartesian coordinates in angstroms and x-fastest samples. */
export function parseVolume(text: string | Uint8Array, filename: string): VolumeData {
  const file = filename.split(/[\\/]/).pop()?.toUpperCase() ?? '';
  const input = typeof text === 'string' ? text.replace(/^\uFEFF/, '') : text;
  const source =
    typeof input === 'string' ? input.slice(0, 65536) : new TextDecoder().decode(input.subarray(0, 65536));
  const kind = file.match(
    /(?:^|[._-])(CHGCAR|CHG|PARCHG|LOCPOT|ELFCAR|AECCAR[012]?|DELTA_CHG)(?:$|[._-])/,
  )?.[1];
  let data: VolumeData;
  try {
    if (/\.CUB[E]?$/.test(file) || cubeHeader(source)) data = cube(new Rows(input));
    else if (/\.XSF$/.test(file) || /^(?:BEGIN_)?DATAGRID_3D/im.test(source)) {
      data = xsf(new Rows(input, true));
    } else if (/\.DX$/.test(file) || /class gridpositions counts/i.test(source)) data = dx(new Rows(input));
    else data = vasp(new Rows(input), kind ?? 'vasp');
    if (!Number.isFinite(determinant(data.steps)) || !determinant(data.steps))
      throw new Error('Invalid grid axes');
    for (const channel of data.channels) {
      if (!channel.values.every(Number.isFinite)) throw new Error('Grid outside Float32 range');
    }
    const metadata = source.slice(0, 500).match(/ACoord unit=(\S+)/);
    if (metadata && ['cube', 'xsf', 'dx'].includes(data.format)) {
      data.channels[0].unit = decodeURIComponent(metadata[1]);
    }
    const periodic = source.split('\n', 1)[0].match(/ACoord .*periodic=([01]{3})/);
    if (periodic && ['cube', 'dx', 'xsf'].includes(data.format))
      data.periodic = periodic[1].split('').map((n) => n === '1') as VolumeData['periodic'];
    return data;
  } catch (error) {
    throw new Error('VolumeParser ' + filename + ': ' + String(error));
  }
}

/** Export one channel in the target format's native axis order. */
export function serializeVolume(data: VolumeData, format: 'cube' | 'xsf' | 'dx', channel = 0): string {
  const field = data.channels[channel];
  const { shape, steps, atoms, origin } = data;
  const n = size(shape);
  if (!field || field.values.length !== n || !field.values.every(Number.isFinite))
    throw new Error('Invalid volume channel');
  const label =
    'ACoord unit=' +
    encodeURIComponent(field.unit || 'unknown') +
    ' periodic=' +
    data.periodic.map(Number).join('') +
    ' ' +
    field.name.replace(/[\r\n]/g, ' ');
  const lines: string[] = [];
  if (format === 'cube') {
    const bohr = (v: Vec3): string => scale(v, 1 / BOHR_TO_ANGSTROM).join(' ');
    lines.push(label, 'OUTER LOOP: X, MIDDLE LOOP: Y, INNER LOOP: Z', atoms.length + ' ' + bohr(origin));
    steps.forEach((step, i) => lines.push(shape[i] + ' ' + bohr(step)));
    for (const atom of atoms)
      lines.push((ELEMENT_DATA[atom.element]?.atomicNumber ?? 0) + ' 0 ' + bohr(atom.position));
  } else if (format === 'dx') {
    lines.push(
      '# ' + label,
      'object 1 class gridpositions counts ' + shape.join(' '),
      'origin ' + origin.join(' '),
      ...steps.map((v) => 'delta ' + v.join(' ')),
      'object 2 class gridconnections counts ' + shape.join(' '),
      'object 3 class array type double rank 0 items ' + n + ' data follows',
    );
  } else {
    lines.push('# ' + label);
    if (atoms.length) {
      lines.push('ATOMS');
      for (const atom of atoms) lines.push(atom.element + ' ' + atom.position.join(' '));
    }
    lines.push(
      'BEGIN_BLOCK_DATAGRID_3D',
      'ACoord',
      'BEGIN_DATAGRID_3D_' + field.name.replace(/\W/g, '_'),
      shape.join(' '),
      origin.join(' '),
      ...steps.map((v, i) => scale(v, Math.max(1, shape[i] - 1)).join(' ')),
    );
  }
  const row: number[] = [];
  for (let i = 0; i < n; i++) {
    row.push(field.values[format === 'xsf' ? i : offset(i, shape)]);
    if (row.length === (format === 'dx' ? 3 : 6) || i === n - 1) {
      lines.push(row.join(' '));
      row.length = 0;
    }
  }
  if (format === 'xsf') lines.push('END_DATAGRID_3D', 'END_BLOCK_DATAGRID_3D');
  if (format === 'dx')
    lines.push(
      'attribute "dep" string "positions"',
      'object "grid" class field',
      'component "positions" value 1',
      'component "connections" value 2',
      'component "data" value 3',
    );
  return lines.join('\n') + '\n';
}
