import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { FileManager } from '../../../io/fileManager.js';
import { compareStructures } from '../../../services/structureComparison.js';
import { checkAbacus } from '../../../services/abacusPreflight.js';
import { UnitCell } from '../../../models/unitCell.js';

function fixture(name: string): string {
  return readFileSync(new URL('../../fixtures/' + name, import.meta.url), 'utf8');
}

describe('Trajectory safety', () => {
  it('preserves inactive frames and changed cells on ordinary XDATCAR save', () => {
    const frames = FileManager.loadStructures('XDATCAR', fixture('water.xdatcar'));
    frames[1].unitCell = new UnitCell(12, 10, 10);
    frames[0].atoms[0].x = 0.25;
    const saved = FileManager.serializeDocument('XDATCAR', frames[0], frames);
    const restored = FileManager.loadStructures('XDATCAR', saved);
    expect(restored).to.have.length(2);
    restored.forEach((frame, i) => {
      expect(frame.unitCell?.a).to.equal(i ? 12 : 10);
      frame.atoms.forEach((atom, j) => {
        expect(atom.element).to.equal(frames[i].atoms[j].element);
        expect(atom.x).to.be.closeTo(frames[i].atoms[j].x, 1e-6);
      });
    });
    expect(() => FileManager.serializeDocument('POSCAR', frames[0], frames)).to.throw(/trajectory/);
    expect(() => FileManager.saveStructures(frames, 'cif')).to.throw(/multiple frames/);
  });

  it('rejects partial frames and inconsistent ordering', () => {
    const data = fixture('water.xdatcar').trim();
    expect(() => FileManager.loadStructures('XDATCAR', data.slice(0, data.lastIndexOf('\n')))).to.throw(/incomplete/);
    const frames = FileManager.loadStructures('XDATCAR', data);
    frames[1].atoms.reverse();
    expect(() => FileManager.serializeDocument('XDATCAR', frames[1], frames)).to.throw(/ordering/);
  });

  it('preserves XYZ frames and leaves gaps in incomplete energy traces', () => {
    const frames = FileManager.loadStructures('a.xyz', '1\nenergy=-2.5\nH 0 0 0\n1\nunknown\nH 1 0 0');
    const text = FileManager.serializeDocument('a.xyz', frames[1], frames);
    expect(FileManager.loadStructures('a.xyz', text).map(f => f.metadata.get('energyEv'))).to.deep.equal([-2.5, undefined]);
    expect(FileManager.isReadOnlyFormat('OUTCAR')).to.equal(true);
    expect(FileManager.supportsTrajectoryExport('XDATCAR')).to.equal(true);
    expect(FileManager.supportsTrajectoryExport('test.xyz')).to.equal(true);
  });

  it('matches VASP energies to position blocks without shifting gaps', () => {
    const block = 'POSITION TOTAL-FORCE\n-----\n0 0 0 1 2 3\n-----\n';
    const frames = FileManager.loadStructures('OUTCAR', block + block + 'free  energy   TOTEN = -4.2 eV');
    expect(frames.map(f => f.metadata.get('energyEv'))).to.deep.equal([undefined, -4.2]);
  });

  it('reads CASTEP final energies', () => {
    expect(FileManager.loadStructure('water.castep', fixture('water.castep')).metadata.get('energyEv')).to.equal(-76.12345678);
  });

  it('converts QE energies to eV', () => {
    const log = 'Program PWSCF\nnumber of atoms/cell = 1\nATOMIC_POSITIONS (angstrom)\nH 0 0 0\n\n!    total energy = -2.0 Ry\n';
    expect(FileManager.loadStructure('test.pwo', log).metadata.get('energyEv')).to.be.closeTo(-27.211386, 1e-6);
  });
});

describe('Structure comparison', () => {
  const frame = (x: number) => FileManager.loadStructure('a.xyz', '1\na\nH ' + x + ' 0 0');
  it('measures Cartesian and periodic displacements across changed cells', () => {
    const a = frame(9.9);
    const b = frame(0.2);
    a.unitCell = new UnitCell(10, 10, 10);
    b.unitCell = new UnitCell(20, 10, 10);
    expect(compareStructures(a, b, false).rmsd).to.be.closeTo(9.7, 1e-8);
    const result = compareStructures(a, b, true);
    expect(result.maximum).to.be.closeTo(0.4, 1e-8);
    expect(result.volumeChange).to.be.closeTo(1000, 1e-8);
  });
  it('checks non-orthogonal images, not just fractional rounding', () => {
    const a = frame(0);
    const b = frame(0);
    a.unitCell = b.unitCell = new UnitCell(10, 10, 10, 90, 90, 30);
    [b.atoms[0].x, b.atoms[0].y, b.atoms[0].z] = b.unitCell.fractionalToCartesian(.49, .49, 0);
    expect(compareStructures(a, b, true).maximum).to.be.lessThan(3);
  });
  it('rejects missing cells and mismatched species', () => {
    expect(() => compareStructures(frame(0), frame(1), true)).to.throw(/cells/);
    const b = frame(1);
    b.atoms[0].element = 'C';
    expect(() => compareStructures(frame(0), b, false)).to.throw(/row 1/);
  });
});

describe('ABACUS preflight', () => {
  const input = 'INPUT_PARAMETERS\nntype 2\npseudo_dir pp\ngamma_only 1';
  it('resolves pseudo_dir and accepts gamma-only calculations', async () => {
    const issues = await checkAbacus(input, fixture('water.stru'), async name => name.startsWith('pp/'));
    expect(issues).to.deep.equal([]);
  });
  it('diagnoses missing files, orbitals and inconsistent ntype', async () => {
    const issues = await checkAbacus('INPUT_PARAMETERS\nbasis_type lcao\nntype 1', fixture('water.stru'), async () => false);
    const messages = issues.map(issue => issue.message).join(' ');
    for (const key of ['ntype', 'KPT', 'LCAO', '.upf']) { expect(messages).to.include(key); }
  });
  it('reports malformed inputs without writing files', async () => {
    const issues = await checkAbacus('', '', async () => true);
    expect(issues.map(issue => issue.file)).to.deep.equal(['INPUT', 'STRU']);
  });
});

describe('Edit cost and format capabilities', () => {
  it('captures touched atoms without reading other rows or formatting the document', async () => {
    const { captureMutation } = await import('../../../providers/documentChangePolicy.js');
    const frame = FileManager.loadStructure('water.xyz', fixture('water.xyz'));
    const atom = frame.atoms[0];
    const command = { command: 'setAtomColor' as const, atomIds: [atom.id], color: '#112233' };
    frame.toJSON = () => { throw new Error('Unexpected full snapshot'); };
    frame.atoms[1].toJSON = () => { throw new Error('Unexpected other atom'); };
    const before = captureMutation(frame, command);
    expect(captureMutation(frame, command)).to.deep.equal(before);
    atom.color = command.color;
    expect(captureMutation(frame, command)).not.to.deep.equal(before);
  });

  it('rejects a truncated XYZ tail instead of dropping atoms', () => {
    expect(() => FileManager.loadStructures('a.xyz', '1\na\nH 0 0 0\n2\nb\nH 1 0 0')).to.throw(/expected 2/);
  });

  it('only offers writable formats in the export menu', () => {
    const ids = FileManager.getExportOptions().map(o => o.id);
    expect(ids).to.include.members(['xyz', 'xdatcar', 'stru']);
    expect(ids).not.to.include('outcar');
    expect(ids.filter(id => FileManager.supportsTrajectoryExport(id))).to.deep.equal(['xyz', 'xdatcar', 'dump', 'gro']);
  });
});

describe('Extended XYZ preservation', () => {
  it('keeps auxiliary values attached to their atom and updates changed lattices', () => {
    const text = '2\nProperties=species:S:1:charge:R:1:pos:R:3 Lattice="2 0 0 0 2 0 0 0 2"\nH 0.5 1 0 0\nO -0.5 0 0 0';
    const frame = FileManager.loadStructure('a.xyz', text);
    frame.unitCell = new UnitCell(3, 3, 3);
    frame.atoms[0].x = 1.7;
    const saved = FileManager.serializeDocument('a.xyz', frame, [frame]);
    expect(saved).to.include('H 0.5 1.700');
    const restored = FileManager.loadStructure('a.xyz', saved);
    expect(restored.unitCell?.a).to.equal(3);
    expect(restored.atoms[0].x).to.equal(1.7);
    frame.atoms.reverse();
    expect(() => FileManager.serializeDocument('a.xyz', frame, [frame])).to.throw(/extra columns/);
  });
});
