import { Structure } from '../models/structure.js';
import { Atom } from '../models/atom.js';
import spec from '../../../acoord-python/src/acoord/vesta.json';
import type { VolumeRequest, VolumeResponse, WireVolumeOptions } from '../shared/protocol.js';
import { BOHR_TO_ANGSTROM } from '../utils/constants.js';
import { parseVolume, serializeVolume } from './formats.js';
import {
  combineVolumes,
  extractIsosurface,
  macroscopicAverage,
  millerSlice,
  planarAverage,
  planeSpacing,
  resampleVolume,
} from './math.js';
import { parseAdditional } from './additional.js';
import { parseHdf } from './hdf.js';
import { parseNative } from './native.js';
import { parseMrc } from './mrc.js';
import type { Vec3, VolumeData } from './types.js';

type View = Extract<VolumeResponse, { command: 'gridView' }>;
const colors: Record<string, string> = spec.colors;
const calibrated: Record<string, number[]> = spec.calibrated;
const radii: Record<string, number> = spec.radii;

function peak(values: ArrayLike<number>): number {
  let max = 0;
  for (let i = 0; i < values.length; i++)
    if (Number.isFinite(values[i])) max = Math.max(max, Math.abs(values[i]));
  return max;
}

// Sample a bounded distribution to keep a single nuclear peak from hiding weak features.
function defaults(values: Float32Array, name: string): { peak: number; suggested: number; signed: boolean } {
  let low = 0,
    high = 0;
  const samples: number[] = [];
  const stride = Math.max(1, Math.ceil(values.length / 8192));
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    low = Math.min(low, v);
    high = Math.max(high, v);
    if (i % stride === 0 && v !== 0) samples.push(Math.abs(v));
  }
  const max = Math.max(-low, high);
  samples.sort((a, b) => a - b);
  const tail = samples[Math.floor(samples.length * 0.98)] || max;
  const level =
    /ELFCAR/i.test(name) && max > 0.5 ? 0.5 : Math.min(0.1 * max, Math.max(0.25 * tail, max * 0.00001));
  return { peak: max, suggested: level || 1, signed: low < 0 && high > 0 };
}

function ramp(value: number): Vec3 {
  const v = Math.min(1, Math.max(-1, value));
  return [1 + Math.min(v, 0), 1 - Math.abs(v), 1 - Math.max(v, 0)];
}

function geometry(data: VolumeData, repeats: Vec3): View {
  const view: View = { command: 'gridView', meshes: [], atoms: [], lines: [] };
  const point = (base: Vec3, x: number, y: number, z: number): Vec3 =>
    base.map((v, j) =>
      data.steps.reduce(
        (s, step, k) => s + step[j] * [x, y, z][k] * (data.shape[k] - (data.periodic[k] ? 0 : 1)),
        v,
      ),
    ) as Vec3;
  for (let x = 0; x < repeats[0]; x++)
    for (let y = 0; y < repeats[1]; y++)
      for (let z = 0; z < repeats[2]; z++) {
        for (const { element, position } of data.atoms) {
          const color = calibrated[element] ??
            (colors[element] ?? 'aaaaaa').match(/../g)?.map((c) => parseInt(c, 16) / 255) ?? [0.6, 0.6, 0.6];
          view.atoms.push({
            position: point(position, x, y, z),
            color,
            radius: (radii[element] ?? 0.7) * spec.material.ball_scale,
          });
        }
      }
  // Use the structure engine on visible sites only. Never draw wrapped bonds across the cell.
  if (view.atoms.length > 1 && view.atoms.length <= 20000) {
    const model = new Structure();
    const index = new Map<string, number>();
    view.atoms.forEach(({ position }, i) => {
      const atom = new Atom(data.atoms[i % data.atoms.length].element, ...position);
      model.addAtom(atom);
      index.set(atom.id, i);
    });
    model.calculateBonds();
    view.bonds = [];
    for (const bond of model.bonds) {
      const a = index.get(bond.atomId1),
        b = index.get(bond.atomId2);
      if (a !== undefined && b !== undefined) view.bonds.push([a, b]);
    }
  }
  const corner = (n: number): Vec3 =>
    point(data.origin, ...(repeats.map((r, i) => (n & (1 << i) ? r : 0)) as Vec3));
  for (let n = 0; n < 8; n++)
    for (const bit of [1, 2, 4]) if (!(n & bit)) view.lines.push(...corner(n), ...corner(n | bit));
  return view;
}

function selected(data: VolumeData | undefined, channel: number): VolumeData {
  if (!data || !Number.isInteger(channel) || !data.channels[channel])
    throw new Error('Open the required grid and select a channel');
  return { ...data, channels: [data.channels[channel]] };
}

function draw(data: VolumeData, o: WireVolumeOptions, potential?: VolumeData): View {
  const factor = o.bohr ? BOHR_TO_ANGSTROM ** 3 : 1;
  if (o.bohr && data.channels[0].unit !== 'e/angstrom^3')
    throw new Error('Bohr density requires a known charge density');
  const repeats: Vec3 = o.view === 'surface' ? o.repeats : [1, 1, 1];
  const thresholds = o.view === 'average' ? [] : o.view === 'volume' ? o.levels.slice(0, 1) : o.levels;
  if ((o.view === 'surface' || o.view === 'volume') && !o.positive && !o.negative)
    throw new Error('Select a positive or negative field');
  if (
    o.view !== 'average' &&
    (!thresholds.length || thresholds.length > 6 || thresholds.some((n) => !Number.isFinite(n) || n <= 0))
  )
    throw new Error('Enter 1–6 positive levels');
  if (
    repeats.length !== 3 ||
    repeats.some((r, i) => !Number.isInteger(r) || r < 1 || r > (data.periodic[i] ? 4 : 1))
  )
    throw new Error('Repeat periodic axes only (1–4)');
  const levels = thresholds.flatMap((l) => [
    ...(o.positive ? [l / factor] : []),
    ...(o.negative ? [-l / factor] : []),
  ]);
  if (data.atoms.length * repeats.reduce((a, b) => a * b) > 200000)
    throw new Error('Too many repeated atoms');
  const view = geometry(data, repeats);
  if (o.view === 'volume') {
    const values = data.channels[0].values;
    const limit = peak(values);
    if (!limit || data.shape.some((n) => n > 2048) || values.length > 64000000)
      throw new Error('Volume requires a nonzero field up to 64M samples, 2048 per axis');
    const pixels = new Uint8Array(values.length);
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      pixels[i] = 128 + Math.round((127 * (v > 0 ? Number(o.positive) : Number(o.negative)) * v) / limit);
    }
    const axes = data.steps.map((step, i) =>
      step.map((v) => v * (data.shape[i] - (data.periodic[i] ? 0 : 1))),
    ) as [Vec3, Vec3, Vec3];
    view.volume = {
      pixels,
      shape: data.shape,
      axes,
      origin: data.origin,
      periodic: data.periodic,
      threshold: o.levels[0] / factor / limit,
    };
  } else if (o.view === 'average') {
    if (
      ![0, 1, 2].includes(o.axis) ||
      !Number.isInteger(o.window) ||
      o.window < 1 ||
      o.window > data.shape[o.axis]
    )
      throw new Error('Window must fit on the selected axis');
    const planar = planarAverage(data, o.axis);
    const macro = macroscopicAverage(planar, o.window, data.periodic[o.axis]);
    const step = planeSpacing(data, o.axis);
    view.average = Array.from(planar, (v, i) => [i * step, v * factor, macro[i] * factor]);
  } else if (o.view === 'slice') {
    if (o.hkl.length !== 3 || o.hkl.some((v) => !Number.isSafeInteger(v)) || !Number.isFinite(o.offset))
      throw new Error('Invalid Miller plane');
    const size = 384;
    const slice = millerSlice(data, o.hkl, o.offset, size, levels);
    const range = peak(slice.values);
    const pixels = new Uint8ClampedArray(size * size * 4);
    const mask = slice.mask;
    slice.values.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      const rgb = mask[i] ? [0, 0, 0] : ramp(v / (range || 1));
      pixels.set(
        [...rgb.map((n) => n * 255), 255],
        4 * ((size - 1 - Math.floor(i / size)) * size + (i % size)),
      );
    });
    if (!pixels.some((v) => v)) throw new Error('Plane does not intersect the cell');
    const span = (end: number): number =>
      Math.hypot(...[0, 1, 2].map((i) => slice.positions[end * 3 + i] - slice.positions[i]));
    view.slice = {
      size,
      pixels,
      range: range * factor,
      aspect: span(size - 1) / span(size * (size - 1)),
    };
  } else {
    const range = potential ? peak(potential.channels[0].values) : 0;
    if (potential) view.mappingRange = range;
    for (const level of levels) {
      const mesh = extractIsosurface(data, level, { repeats, potential });
      if (!mesh.indices.length) continue;
      const colors = mesh.values ? new Float32Array(mesh.positions.length) : undefined;
      mesh.values?.forEach((v, i) => colors?.set(ramp(v / (range || 1)), 3 * i));
      view.meshes.push({
        positions: mesh.positions,
        normals: mesh.normals,
        indices: mesh.indices,
        colors,
        negative: level < 0,
      });
    }
    if (levels.length && !view.meshes.length) throw new Error('No surface at these levels');
  }
  return view;
}

/** Own both scalar fields in a dedicated worker, independent of editable structures. */
export class VolumeSession {
  private first?: VolumeData;
  private second?: VolumeData;

  /** Dispatch a panel operation and keep the last valid inputs after a failed read. */
  public handle(request: VolumeRequest): VolumeResponse {
    try {
      if (request.command === 'openGrid') {
        const { data, name, second } = request;
        if (!(data instanceof ArrayBuffer) || data.byteLength > 512 * 1024 * 1024)
          throw new Error('Grid file limit is 512 MiB');
        const grid =
          parseHdf(data, name, request.sibling) ??
          parseAdditional(data, name) ??
          parseNative(data, name) ??
          (/\.(mrc|map|ccp4)$/i.test(name) ? parseMrc(data) : parseVolume(new Uint8Array(data), name));
        for (const channel of grid.channels) if (channel.unit === 'e/Å³') channel.unit = 'e/angstrom^3';
        const channels = grid.channels.map((c) => ({
          label: c.name + ' · ' + (c.unit || 'unknown'),
          ...defaults(c.values, name),
          density: c.unit === 'e/angstrom^3',
        }));
        if (
          !grid.origin.every(Number.isFinite) ||
          !grid.steps.flat().every(Number.isFinite) ||
          grid.channels.some((c) => !c.values.every(Number.isFinite))
        )
          throw new Error('Invalid non-finite field');
        if (!channels.length) throw new Error('Empty grid');
        if (second) this.second = grid;
        else this.first = grid;
        return {
          command: 'gridReady',
          name,
          second,
          shape: grid.shape,
          channels,
        };
      }
      const o = request.options;
      const a = selected(this.first, o.channel);
      const b =
        o.operation === 'source' || o.operation === 'resize' ? undefined : selected(this.second, o.secondary);
      if (
        o.operation === 'resize' &&
        (!o.shape ||
          o.shape.length !== 3 ||
          o.shape.some((n) => !Number.isInteger(n) || n < 2) ||
          o.shape.reduce((a, b) => a * b) > 64000000)
      )
        throw new Error('Choose three dimensions ≥ 2, up to 64M samples');
      const data =
        o.operation === 'resize' && o.shape
          ? resampleVolume(a, {
              ...a,
              shape: o.shape,
              steps: a.steps.map((axis, i) =>
                axis.map(
                  (v) =>
                    (v * (a.shape[i] - Number(!a.periodic[i]))) /
                    ((o.shape?.[i] ?? 0) - Number(!a.periodic[i])),
                ),
              ) as VolumeData['steps'],
            })
          : b && (o.operation === 'add' || o.operation === 'subtract')
            ? combineVolumes(a, b, o.operation)
            : b && o.operation === 'resample'
              ? resampleVolume(a, b)
              : a;
      if (request.command === 'exportGrid') {
        if (request.format === 'xyz') {
          if (!data.atoms.length) throw new Error('This grid has no atomic coordinates');
          const rows = data.atoms.map((atom) => [atom.element, ...atom.position].join(' '));
          return {
            command: 'gridFile',
            name: 'volume.xyz',
            text: [rows.length, 'Coordinates in angstroms', ...rows, ''].join('\n'),
          };
        }
        return {
          command: 'gridFile',
          name: 'volume.' + request.format,
          text: serializeVolume(data, request.format, 0),
        };
      }
      return draw(data, o, o.operation === 'map' ? b : undefined);
    } catch (error) {
      return {
        command: 'gridError',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

/** Transfer only disposable display buffers. Scalar fields stay in the session for edits. */
export function viewBuffers(response: VolumeResponse): ArrayBuffer[] {
  if (response.command !== 'gridView') return [];
  const buffers: ArrayBuffer[] = [];
  for (const mesh of response.meshes) {
    for (const array of [mesh.positions, mesh.normals, mesh.indices, mesh.colors]) {
      if (array?.buffer instanceof ArrayBuffer) buffers.push(array.buffer);
    }
  }
  for (const pixels of [response.slice?.pixels, response.volume?.pixels]) {
    if (pixels?.buffer instanceof ArrayBuffer) buffers.push(pixels.buffer);
  }
  return buffers;
}
