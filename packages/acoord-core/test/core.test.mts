import { expect } from 'chai';
import { describe, it } from 'mocha';
import { addAtom, deleteAtom, editAtom, parseStructure, serializeStructure } from '../src/index.js';

const XYZ = '2\nHydrogen\nO 0 0 0\nH 0 0 0.96\n';
const POSCAR = 'Hydrogen\n1\n5 0 0\n0 5 0\n0 0 5\nH\n2\nCartesian\n0 0 0\n0 0 0.74\n';

describe('Desktop structure editing', () => {
  for (const name of ['a.xyz', 'a.cif', 'POSCAR', 'a.vasp', 'STRU']) {
    it(`round trips ${name}`, () => {
      const original = parseStructure('POSCAR', POSCAR);
      const parsed = parseStructure(name, serializeStructure(name, original));
      expect(parsed.atoms.map(atom => atom.element)).to.deep.equal(['H', 'H']);
      expect(parsed.atoms[1].z).to.be.closeTo(0.74, 1e-6);
      expect(parsed.atoms[0].color).to.match(/^#[\da-f]{6}$/i);
      expect(parsed.atoms[0].radius).to.be.greaterThan(0);
      if (name !== 'a.xyz') {
        expect(parsed.unitCell?.getVolume()).to.be.closeTo(125, 1e-4);
      }
    });
  }

  it('keeps previous snapshots and recalculates bonds', () => {
    const original = parseStructure('a.xyz', XYZ);
    const id = original.atoms[0].id;
    const edited = editAtom(original, id, 'C', [5, 0, 0]);
    expect(original.getBonds()).to.have.length(1);
    expect(edited.getBonds()).to.have.length(0);
    expect(original.getAtom(id)?.element).to.equal('O');
    expect(edited.getAtom(id)?.element).to.equal('C');
    const added = addAtom(edited, 'O', [0, 0, 0]);
    expect(added.atoms).to.have.length(3);
    expect(deleteAtom(added, id).getAtom(id)).to.equal(undefined);
    expect(added.getAtom(id)).to.exist;
    expect(() => addAtom(original, 'Bad', [0, 0, 0])).to.throw();
    expect(() => editAtom(original, id, 'H', [Infinity, 0, 0])).to.throw();
    expect(() => deleteAtom(original, 'missing')).to.throw();
  });

  it('rejects empty, malformed, unsupported and multi-frame inputs', () => {
    for (const text of ['', '2\ncomment\nH 0 0 0', XYZ + XYZ]) {
      expect(() => parseStructure('a.xyz', text)).to.throw();
    }
    expect(() => parseStructure('a.txt', XYZ)).to.throw();
    expect(() => parseStructure('POSCAR', POSCAR + POSCAR)).to.throw();
    expect(() => parseStructure('a.cif', 'data_a\ndata_b')).to.throw(/Multiple/);
  });
});

describe('VASP desktop velocity blocks', () => {
  const velocities = '  0.00000000E+00 0 0\n  0.1 -0.2 0.3\n';

  for (const name of ['CONTCAR', 'POSCAR(1)', 'CONTCAR (2)', 'model.vasp']) {
    it(`preserves blank-mode ionic velocities in ${name}`, () => {
      const input = (POSCAR + '  \n' + velocities).replaceAll('\n', '\r\n');
      const source = parseStructure(name, input);
      expect(source.atoms).to.have.length(2);
      const output = serializeStructure('saved.vasp', source);
      expect(output.endsWith('\n\n' + velocities.trimEnd())).to.equal(true);
      const restored = parseStructure('POSCAR', output);
      expect(restored.atoms.map(atom => atom.element)).to.deep.equal(['H', 'H']);
      expect(restored.atoms[1].z).to.be.closeTo(0.74, 1e-6);
    });
  }

  it('orders velocities by site after edits and sets new sites to zero', () => {
    const source = parseStructure('POSCAR', POSCAR + 'Direct\n' + velocities);
    const changed = editAtom(source, source.atoms[1].id, 'He', [1, 2, 3]);
    const added = addAtom(changed, 'H', [2, 2, 2]);
    expect(serializeStructure('POSCAR', added).split('\n').slice(-4))
      .to.deep.equal(['Direct', '  0.00000000E+00 0 0', '0 0 0', '  0.1 -0.2 0.3']);
    const removed = deleteAtom(added, source.atoms[0].id);
    expect(serializeStructure('POSCAR', removed).split('\n').slice(-3))
      .to.deep.equal(['Direct', '  0.1 -0.2 0.3', '0 0 0']);
  });

  it('rejects truncated velocities, invalid values, extra rows and concatenated structures', () => {
    for (const tail of ['\n0 0 0', 'Cartesian\n0 0 0\n0 bad 0', '\n' + velocities + '0 0 0', POSCAR]) {
      expect(() => parseStructure('CONTCAR', POSCAR + tail)).to.throw(/POSCARParser line/);
    }
  });
});
