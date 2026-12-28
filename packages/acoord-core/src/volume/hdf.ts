/// <reference path="./jsfive.d.ts" />
import { Dataset, File, type Group } from 'jsfive';
import type { VolumeData, Vec3 } from './types.js';

// jsfive decodes to boxed JS numbers before conversion to typed arrays.
const SAMPLE_LIMIT = 16 * 1024 * 1024;
const BYTE_LIMIT = 256 * 1024 * 1024;

function open(data: ArrayBuffer): File {
  if (data.byteLength > BYTE_LIMIT) throw new Error('HDF5 exceeds 256 MiB');
  return new File(data);
}

function dataset(file: Group, path: string): Dataset {
  const d = file.get(path);
  if (!(d instanceof Dataset)) throw new Error('Missing HDF5 dataset ' + path);
  return d;
}

function count(shape: number[]): number {
  const total = shape.reduce((a, b) => a * b, 1);
  if (
    !shape.every((n) => Number.isSafeInteger(n) && n > 0) ||
    !Number.isSafeInteger(total) ||
    total > SAMPLE_LIMIT
  )
    throw new Error('Invalid HDF5 shape or more than 16 Mi samples');
  return total;
}

function values(d: Dataset): number[] {
  const n = count(d.shape);
  if (!/^[<>|]?[fiu][1248]$/.test(d.dtype)) throw new Error('Expected numeric HDF5 grid');
  const data = d.value;
  if (data.length !== n || !data.every(Number.isFinite)) throw new Error('Invalid HDF5 values');
  return data;
}

function vector(items: unknown, i = 0, factor = 1): Vec3 {
  if (!Array.isArray(items) || items.length < i + 3) throw new Error('Missing HDF5 vector');
  const result: Vec3 = [items[i] * factor, items[i + 1] * factor, items[i + 2] * factor];
  if (!result.every(Number.isFinite)) throw new Error('Invalid HDF5 coordinates');
  return result;
}

function volume([a, b, c]: VolumeData['steps']): number {
  const v = Math.abs(
    a[0] * (b[1] * c[2] - b[2] * c[1]) +
      a[1] * (b[2] * c[0] - b[0] * c[2]) +
      a[2] * (b[0] * c[1] - b[1] * c[0]),
  );
  if (!v || !Number.isFinite(v)) throw new Error('Invalid HDF5 lattice');
  return v;
}

function generic(file: File): VolumeData {
  let grid: VolumeData | undefined;
  let geometry = '';
  let samples = 0;
  for (const name of file.keys) {
    const d = file.get(name);
    if (!(d instanceof Dataset) || d.shape.length !== 3) continue;
    const shape = vector(d.shape);
    const [nx, ny, nz] = shape;
    const n = count(shape);
    samples += n;
    if (samples > SAMPLE_LIMIT || (grid?.channels.length ?? 0) >= 64)
      throw new Error('HDF5 channel limit exceeded');
    const attrs = d.attrs;
    const origin = vector(attrs.origin);
    const flags = vector(attrs.periodic);
    const steps: VolumeData['steps'] = [vector(attrs.steps), vector(attrs.steps, 3), vector(attrs.steps, 6)];
    volume(steps);
    if (!flags.every((f) => f === 0 || f === 1) || typeof attrs.unit !== 'string')
      throw new Error('Invalid HDF5 metadata');
    const key = JSON.stringify([shape, steps, origin, flags]);
    if (!grid) {
      geometry = key;
      grid = {
        format: 'hdf5',
        shape,
        steps,
        origin,
        periodic: [!!flags[0], !!flags[1], !!flags[2]],
        atoms: [],
        channels: [],
      };
    } else if (geometry !== key) throw new Error('Incompatible HDF5 grids');
    const source = values(d);
    const samplesXFirst = new Float32Array(n);
    for (let x = 0; x < nx; x++) {
      for (let y = 0; y < ny; y++) {
        for (let z = 0; z < nz; z++) samplesXFirst[x + nx * (y + ny * z)] = source[z + nz * (y + ny * x)];
      }
    }
    if (!samplesXFirst.every(Number.isFinite)) throw new Error('HDF5 samples outside Float32 range');
    grid.channels.push({ name, unit: attrs.unit, values: samplesXFirst });
  }
  if (!grid) throw new Error('Expected an ACoord HDF5 grid with steps, origin, periodic and unit attributes');
  return grid;
}

// py4vasp schema uses charge/charge in vaspwave.h5 and cell data in vaspout.h5.
// https://github.com/vasp-dev/py4vasp/blob/main/src/py4vasp/_raw/definition.py
function vasp(file: File, sibling?: ArrayBuffer): VolumeData {
  const potential = !file.keys.includes('charge');
  const charge = dataset(file, potential ? 'results/potential/total' : 'charge/charge');
  const dims = potential && charge.shape.length === 3 ? [1, ...charge.shape] : charge.shape;
  const [components, nz, ny, nx] = dims;
  if (dims.length !== 4 || ![1, 2, 4].includes(components))
    throw new Error('Expected component,z,y,x VASP field');
  count(charge.shape);
  const structure = sibling ? open(sibling) : file;
  let group: Group | undefined;
  for (const prefix of ['intermediate/ion_dynamics', 'results/positions', 'structure']) {
    const [name, child] = prefix.split('/');
    if (!structure.keys.includes(name)) continue;
    const root = structure.get(name);
    if (root instanceof Dataset) continue;
    if (child && !root.keys.includes(child)) continue;
    const candidate = child ? root.get(child) : root;
    if (!(candidate instanceof Dataset) && candidate.keys.includes('lattice_vectors')) {
      group = candidate;
      break;
    }
  }
  if (!group) throw new Error('VASP charge requires vaspout.h5 lattice data');
  const cell = dataset(group, 'lattice_vectors');
  if (cell.shape.slice(-2).join() !== '3,3') throw new Error('Invalid VASP lattice dimensions');
  const lattice = values(cell).slice(-9);
  const factor = group.keys.includes('scale') ? values(dataset(group, 'scale')).at(-1) : 1;
  if (!factor || factor < 0) throw new Error('Invalid VASP lattice scale');
  const steps: VolumeData['steps'] = [
    vector(lattice, 0, factor / nx),
    vector(lattice, 3, factor / ny),
    vector(lattice, 6, factor / nz),
  ];
  const n = nx * ny * nz;
  const cellVolume = volume(steps) * n;
  const divisor = potential ? 1 : cellVolume;
  const source = values(charge);
  const labels = potential
    ? ['Potential', components === 2 ? 'Potential B' : 'Potential B1', 'Potential B2', 'Potential B3']
    : components === 4
      ? ['Charge density', 'Magnetization X', 'Magnetization Y', 'Magnetization Z']
      : ['Charge density', 'Magnetization'];
  const channels: VolumeData['channels'] = [];
  for (let k = 0; k < components; k++) {
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i++) samples[i] = source[k * n + i] / divisor;
    if (!samples.every(Number.isFinite)) throw new Error('VASP HDF5 charge outside Float32 range');
    channels.push({ name: labels[k], unit: potential ? 'eV' : 'e/angstrom^3', values: samples });
  }
  return {
    format: potential ? 'vaspout.h5' : 'vaspwave.h5',
    shape: [nx, ny, nz],
    origin: [0, 0, 0],
    steps,
    periodic: [true, true, true],
    atoms: [],
    channels,
  };
}

/** Read ACoord HDF5 fields or a VASP charge grid with optional companion vaspout.h5. */
export function parseHdf(data: ArrayBuffer, filename: string, sibling?: ArrayBuffer): VolumeData | undefined {
  if (!/\.(?:h5|hdf5)$/i.test(filename)) return undefined;
  try {
    const file = open(data);
    return file.keys.includes('charge') || /(?:^|[\\/])vaspout\.h5$/i.test(filename)
      ? vasp(file, sibling)
      : generic(file);
  } catch (error) {
    throw new Error('HDF5 ' + filename + ': ' + String(error));
  }
}
