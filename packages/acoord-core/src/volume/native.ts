import { BOHR_TO_ANGSTROM } from '../utils/constants.js';
import { ELEMENT_DATA } from '../utils/elementData.js';
import type { Vec3, VolumeData } from './types.js';

type Cell = VolumeData['steps'];
const DENSITY = 'e/angstrom^3';
const DENSITY_SCALE = 1 / BOHR_TO_ANGSTROM ** 3;

function vector(x: number, y: number, z: number, factor = 1): Vec3 {
  const result: Vec3 = [x * factor, y * factor, z * factor];
  if (!result.every(Number.isFinite)) throw new Error('Invalid coordinates');
  return result;
}

function sampleCount(n: number): number {
  if (!Number.isSafeInteger(n) || n < 1 || n > 134217728) throw new Error('Invalid native grid size');
  return n;
}

function periodicGrid(format: string, shape: Vec3, cell: Cell, alat: number): VolumeData {
  const [a, b, c] = cell;
  const volume =
    a[0] * (b[1] * c[2] - b[2] * c[1]) +
    a[1] * (b[2] * c[0] - b[0] * c[2]) +
    a[2] * (b[0] * c[1] - b[1] * c[0]);
  if (!volume || !Number.isFinite(volume) || alat <= 0) throw new Error('Invalid native lattice');
  const step = (i: number): Vec3 => vector(...cell[i], alat / shape[i]);
  return {
    format,
    shape,
    origin: [0, 0, 0],
    periodic: [true, true, true],
    steps: [step(0), step(1), step(2)],
    channels: [],
    atoms: [],
  };
}

// Fortran sequential records, x contiguous, spin outermost.
// https://github.com/zerothi/sisl/blob/main/src/sisl/io/siesta/_src/grid_read.f90
function siesta(data: ArrayBuffer): VolumeData {
  const view = new DataView(data);
  const little = view.getInt32(0, true) === 72;
  let cursor = 0;
  function record(bytes: number): number {
    const start = cursor + 4;
    cursor += bytes + 8;
    if (
      cursor > data.byteLength ||
      view.getInt32(start - 4, little) !== bytes ||
      view.getInt32(cursor - 4, little) !== bytes
    )
      throw new Error('Invalid SIESTA record');
    return start;
  }
  const cell = record(72);
  const axis = (i: number): Vec3 =>
    vector(
      view.getFloat64(cell + i, little),
      view.getFloat64(cell + i + 8, little),
      view.getFloat64(cell + i + 16, little),
    );
  const header = record(16);
  const [nx, ny, nz, spins] = [0, 4, 8, 12].map((i) => sampleCount(view.getInt32(header + i, little)));
  const n = sampleCount(nx * ny * nz);
  sampleCount(n * spins);
  if (![1, 2, 4, 8].includes(spins) || data.byteLength !== cursor + spins * nz * ny * (8 + 4 * nx)) {
    throw new Error('Invalid SIESTA dimensions or file size');
  }
  const grid = periodicGrid('siesta', [nx, ny, nz], [axis(0), axis(24), axis(48)], BOHR_TO_ANGSTROM);
  for (let spin = 0; spin < spins; spin++) {
    const values = new Float32Array(n);
    for (let i = 0; i < n; i += nx) {
      const start = record(4 * nx);
      for (let x = 0; x < nx; x++) values[i + x] = view.getFloat32(start + 4 * x, little) * DENSITY_SCALE;
    }
    if (!values.every(Number.isFinite)) throw new Error('Invalid SIESTA samples');
    grid.channels.push({
      name: spins === 1 ? 'Charge density' : 'Spin ' + (spin + 1),
      unit: DENSITY,
      values,
    });
  }
  return grid;
}

function lattice(ibrav: number, b: number, c: number, read: () => Vec3): Cell {
  switch (ibrav) {
    case 0:
      return [read(), read(), read()];
    case 1:
      return [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ];
    case 2:
      return [
        [-0.5, 0, 0.5],
        [0, 0.5, 0.5],
        [-0.5, 0.5, 0],
      ];
    case 3:
      return [
        [0.5, 0.5, 0.5],
        [-0.5, 0.5, 0.5],
        [-0.5, -0.5, 0.5],
      ];
    case 4:
      return [
        [1, 0, 0],
        [-0.5, Math.sqrt(3) / 2, 0],
        [0, 0, c],
      ];
    case 6:
      return [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, c],
      ];
    case 8:
      return [
        [1, 0, 0],
        [0, b, 0],
        [0, 0, c],
      ];
    default:
      throw new Error('Unsupported QE ibrav=' + ibrav + ', use ibrav=0');
  }
}

function numeric(value: string): number {
  const n = Number(value.replace(/[dD]/, 'E'));
  if (!Number.isFinite(n)) throw new Error('Invalid QE number');
  return n;
}

// https://github.com/QEF/q-e/blob/develop/Modules/plot_io.f90
// File records contain nr1x * nr2x * nr3 samples, including FFT padding.
function espresso(text: string): VolumeData {
  const lines = text.matchAll(/[^\n]*\n|[^\n]+$/g);
  function fields(): string[] {
    const row = lines.next();
    if (row.done) throw new Error('Unexpected EOF in QE grid');
    return row.value[0].trim().split(/\s+/);
  }
  const numbers = (): number[] => fields().map(numeric);
  fields();
  const dims = numbers();
  const [px, py, pz, nx, ny, nz, nat, ntyp] = dims;
  if (
    dims.length !== 8 ||
    !dims.every(Number.isSafeInteger) ||
    Math.min(nx, ny, nz) < 2 ||
    px < nx ||
    py < ny ||
    pz < nz ||
    nat < 0 ||
    ntyp < 0
  )
    throw new Error('Invalid QE dimensions');
  const total = sampleCount(px * py * nz);
  if (total > text.length) throw new Error('Incomplete QE grid');
  const [ibrav, a, b, c] = numbers();
  const alat = a * BOHR_TO_ANGSTROM;
  const cell = lattice(ibrav, b, c, () => {
    const [x, y, z] = numbers();
    return vector(x, y, z);
  });
  const grid = periodicGrid('qe', [nx, ny, nz], cell, alat);
  const plot = numbers()[3];
  if (!Number.isInteger(plot)) throw new Error('Invalid QE plot number');
  const species = new Map<number, string>();
  for (let i = 0; i < ntyp; i++) {
    const [index, label] = fields();
    const element = label?.match(/^[A-Z][a-z]?/)?.[0];
    if (!element || !Object.hasOwn(ELEMENT_DATA, element)) throw new Error('Unknown QE species ' + label);
    species.set(numeric(index), element);
  }
  for (let i = 0; i < nat; i++) {
    const [, x, y, z, kind] = numbers();
    const element = species.get(kind);
    if (!element) throw new Error('Missing QE species ' + kind);
    grid.atoms.push({ element, position: vector(x, y, z, alat) });
  }
  const unit = [0, 6, 9].includes(plot) ? DENSITY : [1, 2, 11].includes(plot) ? 'Ry' : '';
  const factor = unit === DENSITY ? DENSITY_SCALE : 1;
  const values = new Float32Array(nx * ny * nz);
  let index = 0;
  let stored = 0;
  for (const row of lines) {
    for (const match of row[0].matchAll(/\S+/g)) {
      const value = numeric(match[0]);
      if (index % px < nx && Math.floor(index / px) % py < ny) values[stored++] = value * factor;
      index++;
    }
  }
  if (index !== total || !values.every(Number.isFinite)) throw new Error('Invalid QE plot data');
  grid.channels.push({ name: 'Plot ' + plot, unit, values });
  return grid;
}

/** Decode supported native electronic structure files, or defer to another format. */
export function parseNative(data: ArrayBuffer, filename: string): VolumeData | undefined {
  if (/\.rho$/i.test(filename)) return siesta(data);
  if (/\.(?:pp|filplot|qe)$/i.test(filename))
    return espresso(new TextDecoder('utf-8', { fatal: true }).decode(data));
  return undefined;
}
