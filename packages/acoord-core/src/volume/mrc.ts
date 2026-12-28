import type { Vec3, VolumeData } from './types.js';

// MRC2014 words follow mrcfile/dtypes.py HEADER_DTYPE. Retain file order
// (columns first), permuting the step vectors instead of copying the grid.
/** Read a real-valued scalar MRC/CCP4 map, including skewed cells and extended headers. */
export function parseMrc(buffer: ArrayBuffer): VolumeData {
  const view = new DataView(buffer);
  if (buffer.byteLength < 1024 || view.getUint32(208) !== 0x4d415020)
    throw new Error('MRC: missing MAP signature');
  const little = view.getUint8(212) !== 0x11;
  const i = (word: number): number => view.getInt32(word * 4, little);
  const f = (word: number): number => view.getFloat32(word * 4, little);
  const shape: Vec3 = [i(0), i(1), i(2)];
  const mode = i(3);
  const bytes = [1, 2, 4, 0, 0, 0, 2][mode];
  const offset = 1024 + i(23);
  const count = shape[0] * shape[1] * shape[2];
  const order = [i(16) - 1, i(17) - 1, i(18) - 1];
  if (
    !bytes ||
    shape.some((n) => n < 2) ||
    offset < 1024 ||
    count * bytes > buffer.byteLength - offset ||
    [...order].sort().join() !== '0,1,2' ||
    i(22) > 400
  )
    throw new Error('MRC: invalid, truncated or unsupported scalar volume');
  const [a, b, c] = [0, 1, 2].map((k) => f(10 + k) / i(7 + k));
  const [alpha, beta, gamma] = [13, 14, 15].map((k) => (f(k) * Math.PI) / 180);
  const x = Math.cos(beta);
  const y = (Math.cos(alpha) - x * Math.cos(gamma)) / Math.sin(gamma);
  const axes: Vec3[] = [
    [a, 0, 0],
    [b * Math.cos(gamma), b * Math.sin(gamma), 0],
    [c * x, c * y, c * Math.sqrt(1 - x * x - y * y)],
  ];
  if (![a, b, c, axes[1][1], axes[2][2]].every((n) => Number.isFinite(n) && n > 0))
    throw new Error('MRC: invalid cell');
  const steps = order.map((k) => axes[k]) as VolumeData['steps'];
  const origin: Vec3 = [f(49), f(50), f(51)];
  if (!origin.every(Number.isFinite)) throw new Error('MRC: invalid origin');
  if (origin.every((v) => v === 0)) {
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) origin[j] += steps[k][j] * i(4 + k);
  }
  const values = new Float32Array(count);
  for (let j = 0, p = offset; j < count; j++, p += bytes) {
    values[j] =
      mode === 2
        ? view.getFloat32(p, little)
        : mode === 0
          ? view.getInt8(p)
          : mode === 1
            ? view.getInt16(p, little)
            : view.getUint16(p, little);
    if (!Number.isFinite(values[j])) throw new Error('MRC: non-finite sample');
  }
  return {
    format: 'MRC',
    shape,
    steps,
    origin,
    atoms: [],
    channels: [{ name: 'Map', unit: 'unknown', values }],
    periodic: order.map((k, j) => i(22) > 0 && shape[j] === i(7 + k)) as VolumeData['periodic'],
  };
}
