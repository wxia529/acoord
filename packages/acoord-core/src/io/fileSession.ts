/** Data routed to one transient, read-only field tab. The worker owns the buffers after transfer. */
export interface FieldInput {
  name: string;
  data: ArrayBuffer;
  sibling?: ArrayBuffer;
}
export const FIELD_LIMIT = 512 * 1024 * 1024;
const vasp = /(?:^|[._-])(?:CHGCAR|CHG|PARCHG|ELFCAR|LOCPOT|AECCAR[012]?|DELTA_CHG)(?:$|[._-])/i;

/** Match unambiguous field filenames without claiming generic input and output files. */
export function fieldName(name: string): boolean {
  return (
    vasp.test(name) ||
    /\.(?:cub[e]?|dx|mrc|map|ccp4|gpw|rho|filplot|den_fmt|pot_fmt|nc|h5|hdf5|qe|pp)$/i.test(name)
  );
}

/** Inspect a bounded prefix. XSF can carry just a crystal, and VASP grids can be renamed. */
export function isField(name: string, bytes: Uint8Array): boolean {
  if (fieldName(name)) return true;
  const header = new TextDecoder().decode(bytes.subarray(0, 1048576));
  if (/^\s*(?:BEGIN_)?(?:BLOCK_)?DATAGRID_3D/im.test(header) || /class gridpositions counts/i.test(header))
    return true;
  const rows = header.split(/\r?\n/).map((s) => s.trim());
  const numbers = (row: string): boolean =>
    row.split(/\s+/).every((v) => v !== '' && Number.isFinite(Number(v)));
  if (rows.length < 7) return false;
  if (!/\.xyz$/i.test(name) && cubeHeader(header)) return true;
  if (!numbers(rows[1]) || !rows.slice(2, 5).every((row) => numbers(row) && row.split(/\s+/).length >= 3))
    return false;
  let i = numbers(rows[5]) ? 5 : 6;
  if (!/^\d+(?:\s+\d+)*$/.test(rows[i])) return false;
  const count = rows[i++].split(/\s+/).reduce((n, x) => n + Number(x), 0);
  if (/^s/i.test(rows[i])) i++;
  if (!/^[dck]/i.test(rows[i++])) return false;
  i += count;
  while (rows[i] === '') i++;
  return /^[1-9]\d*\s+[1-9]\d*\s+[1-9]\d*$/.test(rows[i] ?? '') && !!rows[i + 1] && numbers(rows[i + 1]);
}

/** Preserve the wave/structure pair; do not drop unrelated selections. */
export function groupInputs<T>(files: readonly T[], name: (file: T) => string): [T, T?][] {
  const wave = files.find((f) => /^vaspwave\.h5$/i.test(name(f)));
  const out = files.find((f) => /^vaspout\.h5$/i.test(name(f)));
  return files.filter((f) => !wave || f !== out).map((f) => (f === wave && out ? [f, out] : [f]));
}

/** Recognize an extensionless Cube without mistaking numeric XYZ sites for grid axes. */
export function cubeHeader(text: string): boolean {
  const rows = text.split(/\r?\n/, 6).map((line) => line.trim().split(/\s+/));
  if (rows.length < 6 || rows[2].length < 4 || rows[2].length > 5) return false;
  if (!rows.slice(2).every((r) => /^[+-]?\d+$/.test(r[0]) && r.every((v) => Number.isFinite(Number(v)))))
    return false;
  const axes = rows.slice(3);
  return axes.every(
    (row) =>
      row.length === 4 &&
      Number(row[0]) !== 0 &&
      Math.sign(+row[0]) === Math.sign(+axes[0][0]) &&
      row.slice(1).some((v) => Number(v) !== 0),
  );
}
