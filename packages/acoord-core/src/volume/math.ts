import type { VolumeData, Vec3 } from './types.js';

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function unit(a: Vec3): Vec3 {
  return scale(a, 1 / (Math.hypot(...a) || 1));
}

function basis(data: VolumeData): Vec3[] {
  const [a, b, c] = data.steps;
  const det = dot(a, cross(b, c));
  if (!Number.isFinite(det) || !det) {
    throw new Error('Singular volume grid');
  }
  return [cross(b, c), cross(c, a), cross(a, b)].map((v) => scale(v, 1 / det));
}

/** Normal spacing between adjacent lattice planes, including skewed cells. */
export function planeSpacing(data: VolumeData, axis: 0 | 1 | 2): number {
  return 1 / Math.hypot(...basis(data)[axis]);
}

function world(data: VolumeData, p: Vec3): Vec3 {
  return data.steps.reduce((r, v, i) => add(r, scale(v, p[i])), data.origin);
}

function extent(data: VolumeData, i: number): number {
  return data.shape[i] - (data.periodic[i] ? 0 : 1);
}

function field(data: VolumeData, channel: number): Float32Array {
  const values = data.channels[channel]?.values;
  if (!values || values.length !== data.shape.reduce((a, b) => a * b)) {
    throw new Error('Invalid volume channel or grid length');
  }
  return values;
}

function sampler(data: VolumeData, channel: number): (p: Vec3) => number {
  const dual = basis(data);
  const values = field(data, channel);
  const [nx, ny] = data.shape;
  return (p) => {
    const delta = add(p, scale(data.origin, -1));
    const q = dual.map((v, i) => {
      const t = dot(v, delta);
      const n = data.shape[i];
      if (!data.periodic[i] && (t < -1e-6 || t > n - 1 + 1e-6)) {
        throw new Error('Point outside nonperiodic volume');
      }
      return data.periodic[i] ? ((t % n) + n) % n : Math.max(0, Math.min(n - 1, t));
    });
    const lo = q.map(Math.floor);
    const hi = lo.map((x, i) => (x + 1) % data.shape[i]);
    const [u, v, w] = q.map((x, i) => x - lo[i]);
    function row(y: number, z: number): number {
      const offset = nx * (y + ny * z);
      return values[offset + lo[0]] * (1 - u) + values[offset + hi[0]] * u;
    }
    function plane(z: number): number {
      return row(lo[1], z) * (1 - v) + row(hi[1], z) * v;
    }
    return plane(lo[2]) * (1 - w) + plane(hi[2]) * w;
  };
}

/** Trilinearly interpolate at an Å position, wrapping periodic axes and rejecting extrapolation. */
export function sampleVolume(data: VolumeData, position: Vec3, channel = 0): number {
  return sampler(data, channel)(position);
}

/** Sample each source channel on the target lattice. */
export function resampleVolume(data: VolumeData, target: VolumeData): VolumeData {
  const [nx, ny, nz] = target.shape;
  const channels = data.channels.map((channel, i) => {
    const sample = sampler(data, i);
    const values = new Float32Array(nx * ny * nz);
    for (let j = 0; j < values.length; j++) {
      values[j] = sample(world(target, [j % nx, Math.floor(j / nx) % ny, Math.floor(j / (nx * ny))]));
    }
    return { ...channel, values };
  });
  return { ...target, channels, atoms: data.atoms };
}

/** Combine corresponding channels in the first grid's coordinate frame. */
export function combineVolumes(a: VolumeData, b: VolumeData, operation: 'add' | 'subtract'): VolumeData {
  if (a.channels.length !== b.channels.length || a.channels.some((c, i) => c.unit !== b.channels[i].unit)) {
    throw new Error('Volume channels and units must match');
  }
  const aligned = a.shape.every(
    (n, i) =>
      n === b.shape[i] &&
      a.periodic[i] === b.periodic[i] &&
      a.origin[i] === b.origin[i] &&
      a.steps[i].every((step, j) => step === b.steps[i][j]),
  );
  const rhs = aligned ? b : resampleVolume(b, a);
  const sign = operation === 'add' ? 1 : -1;
  return {
    ...a,
    channels: a.channels.map((c, i) => ({
      ...c,
      values: c.values.map((v, j) => v + sign * rhs.channels[i].values[j]),
    })),
  };
}

/** Average planes of constant grid index along one lattice axis. */
export function planarAverage(data: VolumeData, axis: 0 | 1 | 2, channel = 0): Float64Array {
  const values = field(data, channel);
  const result = new Float64Array(data.shape[axis]);
  const stride = [1, data.shape[0], data.shape[0] * data.shape[1]][axis];
  for (let i = 0; i < values.length; i++) {
    result[Math.floor(i / stride) % result.length] += values[i];
  }
  return result.map((v) => (v * result.length) / values.length);
}

/** Center a box average in sample units, clipping open ends. */
export function macroscopicAverage(
  values: ArrayLike<number>,
  windowSize: number,
  periodic = true,
): Float64Array {
  if (!Number.isSafeInteger(windowSize) || windowSize < 1) {
    throw new Error('Expected positive integer window');
  }
  const n = values.length;
  const result = new Float64Array(n);
  if (!n) {
    return result;
  }
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + values[i];
  }
  function sum(i: number): number {
    return periodic
      ? Math.floor(i / n) * prefix[n] + prefix[((i % n) + n) % n]
      : prefix[Math.max(0, Math.min(n, i))];
  }
  return result.map((_, i) => {
    const start = i - Math.floor(windowSize / 2);
    const end = start + windowSize;
    return (sum(end) - sum(start)) / (periodic ? windowSize : Math.min(n, end) - Math.max(0, start));
  });
}

interface SurfaceOptions {
  channel?: number;
  repeats?: Vec3;
  potential?: VolumeData;
  potentialChannel?: number;
}

interface Surface {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  values?: Float32Array;
}

const CORNERS: Vec3[] = Array.from({ length: 8 }, (_, i) => [i & 1, (i >> 1) & 1, i >> 2]);
const TETS = [
  [0, 1, 3, 7],
  [0, 3, 2, 7],
  [0, 2, 6, 7],
  [0, 6, 4, 7],
  [0, 4, 5, 7],
  [0, 5, 1, 7],
];

/** March six conforming tetrahedra per voxel. Normals face away from the signed lobe. */
export function extractIsosurface(data: VolumeData, level: number, options: SurfaceOptions = {}): Surface {
  const repeats = options.repeats ?? [1, 1, 1];
  if (
    !Number.isFinite(level) ||
    repeats.some((v, i) => !Number.isSafeInteger(v) || v < 1 || (v > 1 && !data.periodic[i]))
  ) {
    throw new Error('Invalid level or grid repetition');
  }
  const limits = repeats.map((r, i) => r * extent(data, i));
  if (limits.reduce((a, b) => a * b) > 64_000_000) {
    throw new Error('Too many repeated voxels');
  }
  const [nx, ny, nz] = data.shape;
  const values = field(data, options.channel ?? 0);
  const dual = basis(data);
  const potential = options.potential && sampler(options.potential, options.potentialChannel ?? 0);
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const mapped: number[] = [];
  let edges = new Map<string, number>();
  let topEdges = new Map<string, number>();
  const samples = new Float64Array(8);
  const ids = new Float64Array(8);
  const points: Vec3[] = [];
  const gradients: Vec3[] = [];
  const sign = level < 0 ? 1 : -1;

  function read(x: number, y: number, z: number): number {
    return values[(x % nx) + nx * ((y % ny) + ny * (z % nz))];
  }

  function gradient(p: Vec3): Vec3 {
    return dual.reduce<Vec3>(
      (g, v, i) => {
        const lo: Vec3 = [...p];
        const hi: Vec3 = [...p];
        if (data.periodic[i] || p[i] > 0) {
          lo[i]--;
        }
        if (data.periodic[i] || p[i] < limits[i]) {
          hi[i]++;
        }
        lo[i] = (lo[i] + data.shape[i]) % data.shape[i];
        const divisor = data.periodic[i] ? 2 : hi[i] - lo[i];
        return add(g, scale(v, (sign * (read(...hi) - read(...lo))) / (divisor || 1)));
      },
      [0, 0, 0],
    );
  }

  function vertex(a: number, b: number): number {
    const t = (level - samples[a]) / (samples[b] - samples[a]);
    const key =
      t === 0
        ? String(ids[a])
        : t === 1
          ? String(ids[b])
          : [Math.min(ids[a], ids[b]), Math.max(ids[a], ids[b])].join('/');
    // Only vertices on the upper face can be reused in the next slab.
    const top = (t === 1 || a >= 4) && (t === 0 || b >= 4);
    const cache = top ? topEdges : edges;
    const existing = cache.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const id = positions.length / 3;
    if (id >= 500_000) {
      throw new Error('Isosurface exceeds 500,000 vertices');
    }
    cache.set(key, id);
    const p = world(data, add(scale(points[a], 1 - t), scale(points[b], t)));
    positions.push(...p);
    gradients[a] ??= gradient(points[a]);
    gradients[b] ??= gradient(points[b]);
    normals.push(...unit(add(scale(gradients[a], 1 - t), scale(gradients[b], t))));
    if (potential) {
      mapped.push(potential(p));
    }
    return id;
  }

  function triangle(a: number, b: number, c: number, outward: Vec3): void {
    if (a === b || b === c || a === c) {
      return;
    }
    const point = (i: number): Vec3 => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
    const base = scale(point(a), -1);
    const face = cross(add(point(b), base), add(point(c), base));
    const flip = dot(face, outward) < 0;
    if (flip) {
      indices.push(a, c, b);
    } else {
      indices.push(a, b, c);
    }
    // Two-sample periodic directions have identical left and right neighbors.
    // Use an oriented face normal when the interpolated gradient vanishes.
    for (const i of [3 * a, 3 * b, 3 * c]) {
      if (!normals[i] && !normals[i + 1] && !normals[i + 2]) {
        const normal = unit(flip ? scale(face, -1) : face);
        normals[i] = normal[0];
        normals[i + 1] = normal[1];
        normals[i + 2] = normal[2];
      }
    }
  }

  for (let z = 0; z < limits[2]; z++) {
    for (let y = 0; y < limits[1]; y++) {
      for (let x = 0; x < limits[0]; x++) {
        let mask = 0;
        for (let i = 0; i < 8; i++) {
          const [u, v, w] = CORNERS[i];
          samples[i] = read(x + u, y + v, z + w);
          if (samples[i] >= level) {
            mask |= 1 << i;
          }
        }
        if (mask === 0 || mask === 255) {
          continue;
        }
        gradients.length = 0;
        for (let i = 0; i < 8; i++) {
          const p = add([x, y, z], CORNERS[i]);
          points[i] = p;
          ids[i] = p[0] + (limits[0] + 1) * (p[1] + (limits[1] + 1) * p[2]);
        }
        for (const tet of TETS) {
          const high = tet.filter((i) => samples[i] >= level);
          if (!high.length || high.length === 4) {
            continue;
          }
          const low = tet.filter((i) => samples[i] < level);
          const [a, b] = high.length <= low.length ? high : low;
          const [c, d, e] = high.length <= low.length ? low : high;
          // Any low-to-high edge crosses the plane with the same orientation.
          const outward = data.steps.reduce<Vec3>(
            (r, v, i) => add(r, scale(v, sign * (points[high[0]][i] - points[low[0]][i]))),
            [0, 0, 0],
          );
          const ac = vertex(a, c);
          const ad = vertex(a, d);
          if (high.length === 2) {
            const bd = vertex(b, d);
            triangle(ac, ad, bd, outward);
            triangle(ac, bd, vertex(b, c), outward);
          } else {
            triangle(ac, ad, vertex(a, e), outward);
          }
        }
      }
    }
    edges = topEdges;
    topEdges = new Map<string, number>();
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    values: potential ? new Float32Array(mapped) : undefined,
  };
}

/** Intersect h·x+k·y+l·z=offset (fractional coordinates) with the grid cell.
 * Samples outside the intersection polygon are NaN. Contour endpoints are in Å.
 */
export function millerSlice(
  data: VolumeData,
  hkl: Vec3,
  offset: number,
  size = 128,
  levels: number[] = [],
  channel = 0,
): {
  mask: Uint8Array;
  width: number;
  height: number;
  positions: Float32Array;
  values: Float32Array;
  contours: { level: number; segments: Float32Array }[];
} {
  if (
    !Number.isInteger(size) ||
    size < 2 ||
    size > 2048 ||
    levels.length > 64 ||
    !hkl.every(Number.isInteger) ||
    !hkl.some(Boolean) ||
    !Number.isFinite(offset)
  ) {
    throw new Error('Expected nonzero Miller indices, finite offset and resolution ≥ 2');
  }
  const lengths = data.shape.map((_, i) => extent(data, i));
  if (lengths.some((n) => !n)) {
    throw new Error('Slice requires a three-dimensional grid');
  }
  const normal = unit(
    basis(data).reduce<Vec3>((r, v, i) => add(r, scale(v, hkl[i] / lengths[i])), [0, 0, 0]),
  );
  const helper: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(add(helper, scale(normal, -dot(normal, helper))));
  const v = cross(normal, u);
  const polygon: Vec3[] = [];
  for (const corner of CORNERS) {
    for (let i = 0; i < 3; i++) {
      if (corner[i] || !hkl[i]) {
        continue;
      }
      const t = (offset - dot(hkl, corner)) / hkl[i];
      if (t >= 0 && t <= 1) {
        const q: Vec3 = [...corner];
        q[i] = t;
        polygon.push(world(data, [q[0] * lengths[0], q[1] * lengths[1], q[2] * lengths[2]]));
      }
    }
  }
  if (!polygon.length) {
    throw new Error('Slice misses volume');
  }
  function bounds(direction: Vec3): [number, number] {
    const coords = polygon.map((p) => dot(direction, p));
    const min = Math.min(...coords);
    return [min, (Math.max(...coords) - min) / (size - 1)];
  }
  const [left, dx] = bounds(u);
  const [bottom, dy] = bounds(v);
  if (!dx || !dy) {
    throw new Error('Slice has zero area');
  }
  const base = scale(normal, dot(normal, polygon[0]));
  const positions = new Float32Array(size * size * 3);
  const values = new Float32Array(size * size);
  const sample = sampler(data, channel);
  const dual = basis(data);
  for (let i = 0; i < values.length; i++) {
    const p = add(base, add(scale(u, left + dx * (i % size)), scale(v, bottom + dy * Math.floor(i / size))));
    positions.set(p, 3 * i);
    const delta = add(p, scale(data.origin, -1));
    const inside = dual.every((d, j) => {
      const t = dot(d, delta) / lengths[j];
      return t >= -1e-8 && t <= 1 + 1e-8;
    });
    values[i] = inside ? sample(p) : NaN;
  }
  const mask = new Uint8Array(values.length);
  let segmentCount = 0;
  const contours = levels.map((level) => {
    const segments: number[] = [];
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const start = x + y * size;
        const cell = [start, start + 1, start + 1 + size, start + size];
        if (!cell.every((i) => Number.isFinite(values[i]))) {
          continue;
        }
        const hits: Vec3[] = [];
        for (let j = 0; j < 4; j++) {
          const a = cell[j];
          const b = cell[(j + 1) % 4];
          if (values[a] >= level === values[b] >= level) {
            continue;
          }
          const t = (level - values[a]) / (values[b] - values[a]);
          const point: Vec3 = [0, 0, 0];
          for (let k = 0; k < 3; k++) {
            point[k] = positions[3 * a + k] * (1 - t) + positions[3 * b + k] * t;
          }
          hits.push(point);
        }
        if (
          hits.length === 4 &&
          (values[cell[0]] - level) * (values[cell[2]] - level) <
            (values[cell[1]] - level) * (values[cell[3]] - level)
        ) {
          hits.push(hits.shift() as Vec3);
        }
        if (hits.length) {
          mask[start] = 255;
          segmentCount += hits.length / 2;
          if (segmentCount > 500_000) {
            throw new Error('Too many contour segments');
          }
        }
        for (const hit of hits) {
          segments.push(...hit);
        }
      }
    }
    return { level, segments: new Float32Array(segments) };
  });
  return { mask, width: size, height: size, positions, values, contours };
}
