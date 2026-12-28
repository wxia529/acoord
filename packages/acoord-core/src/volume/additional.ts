import { BOHR_TO_ANGSTROM } from '../utils/constants.js';
import { ELEMENT_DATA } from '../utils/elementData.js';
import type { Vec3, VolumeData } from './types.js';

function count(shape: number[]): number {
  const size = shape.reduce((a, b) => a * b, 1);
  if (shape.length !== 3 || shape.some((n) => !Number.isSafeInteger(n) || n < 2) || size > 64_000_000) {
    throw new Error('Invalid or excessive grid dimensions');
  }
  return size;
}

function lattice(cell: number[][], shape: Vec3): VolumeData['steps'] {
  if (cell.length !== 3 || cell.some((v) => v.length !== 3 || !v.every(Number.isFinite))) {
    throw new Error('Invalid lattice vectors');
  }
  return cell.map((v, i) => v.map((x) => x / shape[i])) as VolumeData['steps'];
}

// CASTEP .*_fmt rows carry explicit one-based indices, independent of file order.
function castep(data: ArrayBuffer, density: boolean): VolumeData {
  const source = new TextDecoder().decode(data);
  const end = /^\s*END\s+header.*$/im.exec(source);
  if (!end) {
    throw new Error('Missing CASTEP header');
  }
  const lines = source
    .slice(0, end.index)
    .split(/\r?\n/)
    .map((s) => s.split('!')[0].trim())
    .filter(Boolean);
  const start = lines.findIndex((s) => /Real\s+Lattice/i.test(s));
  if (start < 0 || lines.length < start + 5) {
    throw new Error('Incomplete CASTEP lattice');
  }
  const cell = lines.slice(start + 1, start + 4).map((s) => s.split(/\s+/).slice(0, 3).map(Number));
  const spins = lines.length === start + 5 ? 1 : Number(lines[lines.length - 2]);
  const shape = lines[lines.length - 1].split(/\s+/).map(Number) as Vec3;
  const size = count(shape);
  if (![1, 2, 4].includes(spins) || size * spins > 64_000_000 || size > data.byteLength / 7) {
    throw new Error('Invalid CASTEP spin count or grid size');
  }
  const unit = /units of\s+(.+)/i.exec(end[0])?.[1].trim() || 'unknown';
  const names = density
    ? ['density', 'spin', 'spin_y', 'spin_z']
    : ['potential', 'potential_2', 'potential_3', 'potential_4'];
  if (density && spins === 4) {
    names[1] = 'spin_x';
  }
  const channels = names.slice(0, spins).map((name) => ({ name, unit, values: new Float32Array(size) }));
  const seen = new Uint8Array(size);
  let rows = 0;
  for (const match of source.slice(end.index + end[0].length).matchAll(/\S[^\r\n]*/g)) {
    const row = match[0].trim().replace(/[dD]/g, 'E').split(/\s+/).map(Number);
    const [x, y, z] = row;
    const index = x - 1 + shape[0] * (y - 1 + shape[1] * (z - 1));
    if (
      row.length !== spins + 3 ||
      !row.every(Number.isFinite) ||
      seen[index] ||
      row.slice(0, 3).some((n, i) => !Number.isInteger(n) || n < 1 || n > shape[i])
    ) {
      throw new Error('Invalid or duplicate CASTEP grid row');
    }
    seen[index] = 1;
    rows++;
    channels.forEach((channel, i) => {
      channel.values[index] = row[3 + i];
    });
  }
  if (rows !== size) {
    throw new Error('Truncated CASTEP grid');
  }
  return {
    format: 'castep',
    shape,
    steps: lattice(cell, shape),
    origin: [0, 0, 0],
    periodic: [true, true, true],
    channels,
    atoms: [],
  };
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Missing ULM object');
  }
  return value as Record<string, unknown>;
}

function gpaw(data: ArrayBuffer): VolumeData {
  const view = new DataView(data);
  const decoder = new TextDecoder();
  const int64 = (offset: number): number => Number(view.getBigInt64(offset, true));
  if (int64(32) < 1) {
    throw new Error('Empty ULM file');
  }
  const offset = int64(int64(40));
  const length = int64(offset);
  if (length <= 0 || length > 32_000_000 || offset + 8 + length > data.byteLength) {
    throw new Error('Invalid ULM metadata length');
  }
  const root = object(JSON.parse(decoder.decode(new Uint8Array(data, offset + 8, length))));
  const little = root._little_endian !== false;
  function array(value: unknown): { dims: number[]; at: (i: number) => number } {
    const spec = object(value).ndarray;
    if (!Array.isArray(spec)) {
      throw new Error('Missing ULM array');
    }
    const [dims, type, start] = spec;
    if (
      !Array.isArray(dims) ||
      !dims.every((n) => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !['float32', 'float64', 'int32', 'int64', 'bool'].includes(type)
    ) {
      throw new Error('Invalid ULM array descriptor');
    }
    const bytes = type === 'bool' ? 1 : type.endsWith('64') ? 8 : 4;
    if (start + bytes * dims.reduce((a, b) => a * b, 1) > data.byteLength) {
      throw new Error('Truncated ULM data');
    }
    function at(i: number): number {
      const p = start + i * bytes;
      switch (type) {
        case 'int64':
          return Number(view.getBigInt64(p, little));
        case 'int32':
          return view.getInt32(p, little);
        case 'bool':
          return view.getUint8(p);
        case 'float32':
          return view.getFloat32(p, little);
        default:
          return view.getFloat64(p, little);
      }
    }
    return { dims, at };
  }
  const atomic = object(root['atoms.']);
  const density = array(object(root['density.'])['density.']);
  const cell = atomic['cell.'] ? array(atomic['cell.']) : undefined;
  const pbc = atomic['pbc.'] ? array(atomic['pbc.']) : undefined;
  const periodic = [0, 1, 2].map((i) =>
    pbc ? Boolean(pbc.at(i)) : Array.isArray(atomic.pbc) ? Boolean(atomic.pbc[i]) : true,
  ) as VolumeData['periodic'];
  const vectors = cell
    ? [0, 1, 2].map((i) => [0, 1, 2].map((j) => cell.at(i * 3 + j)))
    : (atomic.cell as number[][]);
  const dims = [...density.dims];
  const spins = dims.length === 4 ? dims.shift() : 1;
  const shape = dims as Vec3;
  const size = count(shape);
  if (
    !spins ||
    ![1, 2, 4].includes(spins) ||
    size * spins > 64_000_000 ||
    (cell && cell.dims.join() !== '3,3') ||
    !Array.isArray(vectors)
  ) {
    throw new Error('Invalid GPAW density or cell');
  }
  const steps = lattice(vectors, shape.map((n, i) => (periodic[i] ? n : n + 1)) as Vec3);
  const origin: Vec3 = [0, 0, 0];
  steps.forEach((v, i) => {
    if (!periodic[i]) {
      v.forEach((x, j) => {
        origin[j] += x;
      });
    }
  });
  const channels = Array.from({ length: spins }, (_, s) => {
    const values = new Float32Array(size);
    const [nx, ny, nz] = shape;
    for (let i = 0; i < size; i++) {
      const value = density.at(
        s * size + ((i % nx) * ny + (Math.floor(i / nx) % ny)) * nz + Math.floor(i / (nx * ny)),
      );
      values[i] = value;
      if (!Number.isFinite(values[i])) {
        throw new Error('Invalid GPAW density value');
      }
    }
    return { name: spins === 1 ? 'density' : 'spin_' + (s + 1), unit: 'e/Å³', values };
  });
  const atoms: VolumeData['atoms'] = [];
  if (atomic['numbers.'] && atomic['positions.']) {
    const numbers = array(atomic['numbers.']);
    const positions = array(atomic['positions.']);
    if (
      numbers.dims.length !== 1 ||
      positions.dims.join() !== numbers.dims[0] + ',3' ||
      numbers.dims[0] > 1_000_000
    ) {
      throw new Error('Invalid GPAW atoms');
    }
    const symbols = new Map(Object.values(ELEMENT_DATA).map((info) => [info.atomicNumber, info.symbol]));
    for (let i = 0; i < numbers.dims[0]; i++) {
      atoms.push({
        element: symbols.get(numbers.at(i)) ?? 'X',
        position: [positions.at(i * 3), positions.at(i * 3 + 1), positions.at(i * 3 + 2)],
      });
    }
  }
  return { format: 'gpaw', shape, steps, origin, periodic, channels, atoms };
}

interface Field {
  shape: number[];
  axes: string[];
  attributes: Map<string, string | number>;
  read: (index: number) => number;
}

// Classic CDF-1 and 64-bit-offset CDF-2 use big-endian XDR and four-byte padding.
function abinit(data: ArrayBuffer): VolumeData {
  const view = new DataView(data);
  const decoder = new TextDecoder();
  const version = view.getUint8(3);
  if (view.getUint32(0) >>> 8 !== 0x434446 || ![1, 2].includes(version)) {
    throw new Error('Expected NetCDF classic or 64-bit offset file');
  }
  let cursor = 8;
  function integer(): number {
    const n = view.getUint32(cursor);
    cursor += 4;
    return n;
  }
  function list(tag: number): number {
    const kind = integer();
    const n = integer();
    if ((kind !== tag && (kind || n)) || n > 100_000) {
      throw new Error('Invalid NetCDF header list');
    }
    return n;
  }
  function string(n: number): string {
    const value = decoder.decode(new Uint8Array(data, cursor, n));
    cursor += Math.ceil(n / 4) * 4;
    return value.replace(/\0+$/, '').trim();
  }
  function width(kind: number): number {
    if (kind < 1 || kind > 6) {
      throw new Error('Invalid NetCDF data type');
    }
    return [0, 1, 1, 2, 4, 4, 8][kind];
  }
  function numberAt(kind: number, p: number): number {
    switch (kind) {
      case 1:
        return view.getInt8(p);
      case 3:
        return view.getInt16(p);
      case 4:
        return view.getInt32(p);
      case 5:
        return view.getFloat32(p);
      case 6:
        return view.getFloat64(p);
      default:
        throw new Error('Expected numeric NetCDF variable');
    }
  }
  function attributes(): Map<string, string | number> {
    const result = new Map<string, string | number>();
    for (let i = list(12); i > 0; i--) {
      const name = string(integer());
      const kind = integer();
      const n = integer();
      if (kind === 2) {
        result.set(name, string(n));
      } else {
        if (n) {
          result.set(name, numberAt(kind, cursor));
        }
        cursor += Math.ceil((n * width(kind)) / 4) * 4;
      }
    }
    return result;
  }
  const dimensions = Array.from({ length: list(10) }, () => ({ name: string(integer()), length: integer() }));
  attributes();
  const fields = new Map<string, Field>();
  for (let i = list(11); i > 0; i--) {
    const name = string(integer());
    const rank = integer();
    if (rank > 64) {
      throw new Error('Excessive NetCDF rank');
    }
    const dims = Array.from({ length: rank }, () => dimensions[integer()]);
    if (dims.some((d) => !d)) {
      throw new Error('Invalid NetCDF dimension');
    }
    const metadata = attributes();
    const kind = integer();
    const bytes = width(kind);
    integer(); // padded byte size
    const start = version === 1 ? integer() : integer() * 2 ** 32 + integer();
    const shape = dims.map((d) => d.length);
    const size = shape.reduce((a, b) => a * b, 1);
    if (start + size * bytes > data.byteLength) {
      throw new Error('Truncated NetCDF field ' + name);
    }
    fields.set(name, {
      shape,
      axes: dims.map((d) => d.name),
      attributes: metadata,
      read: (j: number) => {
        if (j < 0 || j >= size) {
          throw new Error('Invalid NetCDF index');
        }
        return numberAt(kind, start + j * bytes);
      },
    });
  }
  const primitive = fields.get('primitive_vectors');
  if (primitive?.shape.join() !== '3,3') {
    throw new Error('Missing ABINIT lattice');
  }
  const lengthUnit = BOHR_TO_ANGSTROM * Number(primitive.attributes.get('scale_to_atomic_units') ?? 1);
  const cell = [0, 1, 2].map((i) => [0, 1, 2].map((j) => primitive.read(3 * i + j) * lengthUnit));
  const shape = [1, 2, 3].map(
    (i) => dimensions.find((d) => d.name === 'number_of_grid_points_vector' + i)?.length ?? 0,
  ) as Vec3;
  const size = count(shape);
  const channels: VolumeData['channels'] = [];
  for (const [name, field] of fields) {
    if (
      ![
        'density',
        'exchange_potential',
        'correlation_potential',
        'exchange_correlation_potential',
        'vxc',
        'vha',
        'vhar',
        'vtrial',
        'vhartree',
        'potential',
      ].includes(name)
    ) {
      continue;
    }
    const dims = [...field.axes];
    if (dims[0] === 'number_of_components') {
      dims.shift();
    }
    const components = field.axes[0] === 'number_of_components' ? field.shape[0] : 1;
    if (dims[3]?.startsWith('real_or_complex') && field.shape.at(-1) === 1) {
      dims.pop();
    }
    if (
      dims.join() !== [3, 2, 1].map((i) => 'number_of_grid_points_vector' + i).join() ||
      ![1, 2, 4].includes(components) ||
      size * (channels.length + components) > 64_000_000
    ) {
      throw new Error('Unsupported ABINIT field dimensions');
    }
    const unit = String(field.attributes.get('units') ?? 'atomic units');
    for (let i = 0; i < components; i++) {
      const values = new Float32Array(size);
      for (let j = 0; j < size; j++) {
        values[j] = field.read(i * size + j);
        if (!Number.isFinite(values[j])) {
          throw new Error('Invalid ABINIT grid value');
        }
      }
      channels.push({ name: components === 1 ? name : name + '_' + (i + 1), unit, values });
    }
  }
  if (!channels.length) {
    throw new Error('No ABINIT scalar field found');
  }
  const atoms: VolumeData['atoms'] = [];
  const positions = fields.get('reduced_atom_positions');
  const species = fields.get('atom_species');
  const numbers = fields.get('atomic_numbers');
  if (positions && species && numbers) {
    if (positions.shape[0] > 1_000_000 || positions.shape[1] !== 3) {
      throw new Error('Invalid ABINIT atom count');
    }
    const symbols = new Map(Object.values(ELEMENT_DATA).map((info) => [info.atomicNumber, info.symbol]));
    for (let i = 0; i < positions.shape[0]; i++) {
      const element = symbols.get(numbers.read(species.read(i) - 1)) ?? 'X';
      const position = [0, 1, 2].map((j) =>
        cell.reduce((r, v, k) => r + v[j] * positions.read(3 * i + k), 0),
      ) as Vec3;
      atoms.push({ element, position });
    }
  }
  return {
    format: 'abinit',
    shape,
    steps: lattice(cell, shape),
    origin: [0, 0, 0],
    periodic: [true, true, true],
    channels,
    atoms,
  };
}

/** Detect CASTEP, ABINIT or GPAW fields by suffix or container signature. */
export function parseAdditional(data: ArrayBuffer, filename: string): VolumeData | undefined {
  const magic = new TextDecoder().decode(data.slice(0, 8));
  if (magic.startsWith('CDF') || /\.nc$/i.test(filename)) {
    return abinit(data);
  }
  if (magic === '- of Ulm' || magic === 'AFFormat' || /\.gpw$/i.test(filename)) {
    return gpaw(data);
  }
  if (/\.(den|pot)_fmt$/i.test(filename)) {
    return castep(data, /\.den_fmt$/i.test(filename));
  }
  return undefined;
}
