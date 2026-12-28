import { STRUParser, collectStruSpeciesLabels } from '../io/parsers/struParser.js';

interface Issue {
  file: 'INPUT' | 'STRU';
  line: number;
  message: string;
}

/** Check an ABACUS calculation using the parsed STRU and a caller-provided file lookup. */
export async function checkAbacus(input: string, stru: string, exists: (file: string) => Promise<boolean>): Promise<Issue[]> {
  const issues: Issue[] = [];
  const options = new Map<string, string>();
  const lines = input.split(/\r?\n/);
  lines.forEach((raw, line) => {
    const [key, value] = raw.replace(/#.*|\/\/.*/, '').trim().split(/\s+/);
    if (!key || key === 'INPUT_PARAMETERS') { return; }
    if (!value || options.has(key)) {
      issues.push({ file: 'INPUT', line, message: `Missing value or duplicate parameter: ${key}` });
    }
    options.set(key, value);
  });
  if (!lines.some(line => /^\s*INPUT_PARAMETERS\b/.test(line))) {
    issues.push({ file: 'INPUT', line: 0, message: 'Missing INPUT_PARAMETERS header.' });
  }
  if (options.get('gamma_only') !== '1' && !options.has('kspacing')) {
    const kpt = options.get('kpoint_file') || 'KPT';
    if (!await exists(kpt)) { issues.push({ file: 'INPUT', line: 0, message: `Missing k-point file: ${kpt}` }); }
  }
  const source = stru.split(/\r?\n/);
  const warn = (token: string, message: string): void => {
    issues.push({ file: 'STRU', line: Math.max(0, source.findIndex(line => line.includes(token))), message });
  };
  try {
    const structure = new STRUParser().parse(stru);
    const species = (structure.metadata.get('struAtomicSpecies') ?? []) as { label: string; pseudoFile?: string }[];
    const orbitals = (structure.metadata.get('struNumericalOrbitals') ?? []) as { orbitalFile: string }[];
    if (!structure.unitCell || !(structure.unitCell.getVolume() > 1e-10)) {
      warn('LATTICE', 'Missing or degenerate unit cell.');
    }
    const labels = new Set(species.map(row => row.label));
    if (labels.size !== species.length) { warn('ATOMIC_SPECIES', 'Duplicate species labels.'); }
    for (const label of collectStruSpeciesLabels(structure)) {
      if (!labels.has(label)) { warn(label, `Undeclared species: ${label}`); }
    }
    if (options.has('ntype') && Number(options.get('ntype')) !== labels.size) {
      issues.push({ file: 'INPUT', line: lines.findIndex(line => /^\s*ntype\b/.test(line)), message: 'ntype differs from STRU species count.' });
    }
    const checkFile = async (name: string, key: string): Promise<void> => {
      const dir = options.get(key);
      const file = dir && !name.startsWith('/') ? `${dir}/${name}` : name;
      if (!await exists(file)) { warn(name, `Missing or inaccessible file: ${file}`); }
    };
    for (const row of species) {
      if (!row.pseudoFile) { warn(row.label, `Missing pseudopotential for ${row.label}`); }
      else { await checkFile(row.pseudoFile, 'pseudo_dir'); }
    }
    if (options.get('basis_type')?.startsWith('lcao') && orbitals.length !== species.length) {
      warn('NUMERICAL_ORBITAL', 'LCAO requires one orbital entry per species.');
    }
    for (const row of orbitals) { await checkFile(row.orbitalFile, 'orbital_dir'); }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    issues.push({ file: 'STRU', line: Number(message.match(/line (\d+)/)?.[1] ?? 1) - 1, message });
  }
  return issues;
}
