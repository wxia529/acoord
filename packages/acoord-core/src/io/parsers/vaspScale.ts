import { scientificNumber } from '../../utils/parserUtils.js';

/** Resolve the VASP scale line to factors for Cartesian components, including target volumes. */
export function vaspScale(tokens: string[], vectors: number[][]): number[] | null {
  const values = tokens.map(scientificNumber);
  if (!values.every(Number.isFinite)) { return null; }
  const [a, b, c] = vectors;
  const volume = Math.abs(
    a[0] * (b[1] * c[2] - b[2] * c[1]) -
    a[1] * (b[0] * c[2] - b[2] * c[0]) +
    a[2] * (b[0] * c[1] - b[1] * c[0])
  );
  if (!Number.isFinite(volume) || volume < 1e-12) { return null; }
  if (values.length === 3 && values.every(value => value > 0)) { return values; }
  if (values.length !== 1 || values[0] === 0) { return null; }
  const factor = values[0] < 0 ? Math.cbrt(-values[0] / volume) : values[0];
  return [factor, factor, factor];
}
