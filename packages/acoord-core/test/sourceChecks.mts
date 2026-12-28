import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileManager as files } from '../src/io/fileManager.js';
import { BOHR_TO_ANGSTROM } from '../src/utils/constants.js';

// Only run bundled synthetic inputs, in a fresh directory with no sidecar settings.
const folder = mkdtempSync(join(tmpdir(), 'acoord-oracle-'));
const input = (name: string, contents: string): void => writeFileSync(join(folder, name), contents);
const read = (name: string): string => readFileSync(join(folder, name), 'utf8');
const run = (program: string, args: string[]): void => {
  execFileSync(program, args, { cwd: folder, timeout: 20000,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, I_MPI_FABRICS: 'shm', OMP_NUM_THREADS: '1' } });
};
function compare(actual: number[], expected: number[], tolerance = 1e-6): void {
  assert.equal(actual.length, expected.length);
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) <= tolerance, `${v} differs from ${expected[i]}`));
}
const vectors = '5 0 0\n1 6 0\n0 0 7';
const cases = {
  'cell.gen': `2 F\nO H\n1 1 0 0 0\n2 2 .2 .1 0\n0 0 0\n${vectors}\n`,
  'geometry.in': vectors.split('\n').map(row => 'lattice_vector ' + row).join('\n') +
    '\natom 0 0 0 O\natom_frac .2 .1 0 H\n',
  'test.coord': '$coord\n0 0 0 o\n1.2 0 0 h\n$end\n',
  'test.qchem': '$molecule\n0 2\nO 0 0 0\nH 1.1 .6 0\n$end\n',
  'test.xyz': '2\nradical\nO 0 0 0\nH 1.1 .6 0\n',
  'test.vasp': `radical\n1\n${vectors}\nO H\n1 1\nDirect\n0 0 0\n.2 .1 0\n`,
};
try {
  for (const [name, raw] of Object.entries(cases)) {
    const geometry = files.loadStructure(name, raw);
    for (const text of [raw, files.saveStructure(geometry, name)]) {
      input(name, text);
      run(process.env.MCTC_CONVERT ?? 'mctc-convert', ['--normalize', name, 'oracle.qcjson']);
      const reference = JSON.parse(read('oracle.qcjson'));
      assert.deepEqual(geometry.atoms.map(a => a.element), reference.symbols);
      compare(geometry.atoms.flatMap(a => a.getPosition()), reference.geometry.map((v: number) => v * BOHR_TO_ANGSTROM));
      compare(geometry.unitCell?.getLatticeVectors().flat() ?? [],
        (reference.extras?.periodic?.lattice ?? []).map((v: number) => v * BOHR_TO_ANGSTROM));
    }
    console.log('mctc-convert checked input and export', name);
  }

  const win = `begin unit_cell_cart\nang\n${vectors}\nend unit_cell_cart\nbegin atoms_frac\nO 0 0 0\nH .2 .1 0\nend atoms_frac\n`;
  const structure = files.loadStructure('seed.win', win);
  for (const text of [win, files.saveStructure(structure, 'win')]) {
    input('seed.win', 'num_wann=1\nmp_grid=1 1 1\nbegin kpoints\n0 0 0\nend kpoints\n' + text);
    run(process.env.WANNIER90 ?? 'wannier90.x', ['-pp', 'seed']);
    const lattice = read('seed.nnkp').split('begin real_lattice')[1].split('end real_lattice')[0];
    compare(structure.unitCell?.getLatticeVectors().flat() ?? [], lattice.trim().split(/\s+/).map(Number));
    const rows = read('seed.wout').split('\n').filter(line => /^\s*\|\s*(O|H)\s+\d+\s/.test(line));
    assert.equal(rows.length, structure.atoms.length);
    rows.forEach((line, i) => {
      assert.equal(line.split('|')[1].trim().split(/\s+/)[0], structure.atoms[i].element);
      compare(structure.atoms[i].getPosition(), line.split('|')[2].trim().split(/\s+/).map(Number), 1e-5);
    });
  }
  console.log('Wannier90 -pp checked input and export seed.win');

  // Use the actual simulation input readers without running a production job.
  const checkGeometry = (name: string): void => {
    const frame = files.loadStructure(name, read(name));
    compare(frame.atoms.flatMap(a => a.getPosition()), structure.atoms.flatMap(a => a.getPosition()));
    compare(frame.unitCell?.getLatticeVectors().flat() ?? [], structure.unitCell?.getLatticeVectors().flat() ?? []);
  };
  if (process.env.LAMMPS) {
    input('box.data', files.saveStructure(structure, 'data'));
    input('read.lmp', 'units metal\natom_style atomic\nread_data box.data\nwrite_dump all custom box.dump id type x y z modify sort id\n');
    run(process.env.LAMMPS, ['-in', 'read.lmp']);
    checkGeometry('box.dump');
    console.log('LAMMPS read_data and write_dump checked triclinic cell and coordinates');
  }
  if (process.env.GMX) {
    input('box.gro', files.saveStructure(structure, 'gro'));
    run(process.env.GMX, ['editconf', '-f', 'box.gro', '-o', 'output.gro']);
    checkGeometry('output.gro');
    console.log('GROMACS editconf checked GRO');
  }
  if (process.env.PW && process.env.SG15_DIR) {
    const qe = `&CONTROL
  calculation='scf', nstep=0, pseudo_dir='${process.env.SG15_DIR}', outdir='./'
/
&SYSTEM
  ibrav=0, nat=2, ntyp=2, ecutwfc=20
/
&ELECTRONS
/
ATOMIC_SPECIES
O 16 O_ONCV_PBE-1.0.upf
H 1 H_ONCV_PBE-1.0.upf
CELL_PARAMETERS angstrom
${vectors}
ATOMIC_POSITIONS crystal
O 0 0 0
H 0.2 0.1 0
K_POINTS gamma
`;
    const frame = files.loadStructure('test.in', qe);
    for (const [i, text] of [qe, files.saveStructure(frame, 'in')].entries()) {
      input('test.in', text.replace("outdir='./'", `prefix='test${i}', outdir='./'`));
      run(process.env.PW, ['-in', 'test.in']);
      const xml = read(`test${i}.save/data-file-schema.xml`);
      const geometry = xml.split('<atomic_structure ')[1].split('</atomic_structure>')[0];
      const atoms = [...geometry.matchAll(/<atom name="(\w+)"[^>]*>([^<]+)<\/atom>/g)];
      const cell = [...geometry.matchAll(/<a[123]>([^<]+)<\/a[123]>/g)];
      const angstrom = (s: string): number[] => s.trim().split(/\s+/).map(v => Number(v) * BOHR_TO_ANGSTROM);
      assert.deepEqual(atoms.map(m => m[1]), frame.atoms.map(a => a.element));
      compare(frame.atoms.flatMap(a => a.getPosition()), atoms.flatMap(m => angstrom(m[2])));
      compare(frame.unitCell?.getLatticeVectors().flat() ?? [], cell.flatMap(m => angstrom(m[1])));
    }
    console.log('QE pw.x nstep=0 checked both input and export against XML');
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
