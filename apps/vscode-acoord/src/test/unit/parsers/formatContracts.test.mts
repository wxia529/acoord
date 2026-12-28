import { readFileSync } from 'node:fs';
import { expect } from 'chai';
import { FileManager } from '../../../io/fileManager.js';
import { Structure } from '../../../models/structure.js';

function vasp(scale: string): string {
  return `Example\n${scale}\n1 1 0\n0 1 0\n0 0 1\nFe\n1\nCartesian\n1D0 2 3\n`;
}

describe('VASP Cartesian scaling and restart data', () => {
  for (const name of ['POSCAR(1)', 'XDATCAR']) {
    for (const scale of ['2', '-8', '2 3 4']) {
      it(`applies ${scale} to Cartesian components in ${name}`, () => {
        const structure = FileManager.loadStructure(name, vasp(scale));
        const anisotropic = scale.includes(' ');
        expect(structure.atoms[0].getPosition()).to.deep.equal(anisotropic ? [2, 6, 12] : [2, 4, 6]);
        expect(structure.unitCell?.getLatticeVectors()[0][1]).to.be.closeTo(anisotropic ? 3 : 2, 1e-6);
      });
    }
  }

  it('preserves a rotated basis through edits, project exchange and supercell generation', () => {
    const original = FileManager.loadStructure('POSCAR', vasp('2 3 4')).clone();
    const vectors = original.unitCell?.getLatticeVectors();
    if (!vectors) { throw new Error('Missing basis'); }
    vectors[0][0] = 99;
    const project = FileManager.saveStructure(original, 'acoord');
    const restored = FileManager.loadStructure('crystal.acoord', project);
    expect(restored.unitCell?.getLatticeVectors()[0]).to.deep.equal([2, 3, 0]);
    expect(restored.generateSupercell(2, 1, 1).unitCell?.getLatticeVectors()[0]).to.deep.equal([4, 6, 0]);
    const saved = FileManager.loadStructure('POSCAR', FileManager.saveStructure(restored, 'vasp'));
    expect(saved.unitCell?.getLatticeVectors()[0]).to.deep.equal([2, 3, 0]);
    expect(saved.atoms[0].distanceTo(original.atoms[0])).to.be.lessThan(1e-6);
  });

  it('preserves the velocity block across backup and restore', () => {
    const frame = FileManager.loadStructure('CONTCAR', vasp('1') + '\n1D-4 2 3\n');
    const restored = Structure.fromJSON(JSON.parse(JSON.stringify(frame)));
    expect(FileManager.saveStructure(restored, 'vasp')).to.match(/\n\n1D-4 2 3$/);
    expect(FileManager.exportWarnings([restored], 'xyz')).to.include('VASP ionic velocities');
  });

  it('rejects invalid scale fields, impossible counts and truncated flags', () => {
    for (const text of [vasp('1 bad'), vasp('1 2 3 4'), vasp('0'),
      vasp('1').replace('Fe\n1', 'Fe\n999999999'),
      vasp('1').replace('Cartesian', 'Selective dynamics\nCartesian')]) {
      expect(() => FileManager.loadStructure('POSCAR', text)).to.throw();
    }
  });
});

describe('Damaged structure files', () => {
  for (const [suffix, before, after] of [
    ['xyz', '0.757000', '0.75junk'], ['cif','0.076','?'], ['cell','0.6 ', '0.6junk '],
    ['gjf','0.755453','0.75junk'], ['orca','0.755453','0.75junk'],
    ['pdb','0.757','0.bad'], ['dat','Atoms.Number                  3','Atoms.Number 4'],
    ['castep','ions in cell        =     3','ions in cell = 4'],
    ['xdatcar','0.085700','0.08junk'],
  ]) {
    it(`rejects corrupt ${suffix} data without returning a subset`, () => {
      const name = 'water.' + suffix;
      const input = readFileSync(new URL('../../fixtures/' + name, import.meta.url), 'utf8');
      expect(input).to.include(before);
      expect(() => FileManager.loadEditorFrames(name, input.replace(before, after))).to.throw();
    });
  }
});

describe('CIF lattice and site index', () => {
  const sites = 'loop_\n_atom_site_label\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\nC1 .1 .2 .3';
  it('requires a basis for fractional sites and accepts molecular Cartesian sites', () => {
    expect(() => FileManager.loadStructure('a.cif', sites)).to.throw(/unit cell/);
    const molecule = FileManager.loadStructure('a.cif', sites.replaceAll('fract', 'Cartn'));
    expect(molecule.unitCell).to.equal(undefined);
    expect(molecule.atoms[0].getPosition()).to.deep.equal([0.1, 0.2, 0.3]);
  });

  it('indexes both sites after inversion', () => {
    const cell = '_cell_length_a 5\n_cell_length_b 6\n_cell_length_c 7\n';
    const operations = "loop_\n_space_group_symop_operation_xyz\n'x,y,z'\n'-x,-y,-z'\n";
    const crystal = FileManager.loadStructure('a.cif', cell + operations + sites);
    expect(crystal.atoms).to.have.length(2);
    for (const atom of crystal.atoms) { expect(crystal.getAtom(atom.id)).to.equal(atom); }
  });
});
