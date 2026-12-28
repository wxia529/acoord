import { prepareStructure } from '../src/index.js';
import { expect } from 'chai';
import { describe, it } from 'mocha';
import { Mol2Parser, MolParser } from '../src/io/parsers/connectionTableParser.js';

const mol = `Formaldehyde
  ACoord

  4  3  0  0  0  0            999 V2000
    0.0000    0.0000    0.0000 C   0  0
    1.2100    0.0000    0.0000 O   0  0
   -0.5600    0.9300    0.0000 H   0  0
   -0.5600   -0.9300    0.0000 H   0  0
  1  2  2  0
  1  3  1  0
  1  4  1  0
M  END`;

const mol2 = `@<TRIPOS>MOLECULE
Ligand
3 2 1 0 0
SMALL
USER_CHARGES
@<TRIPOS>ATOM
 9 CA 0.1 0 0 C.ar 1 RES -0.1
 3 CB 1.5 0 0 C.ar 1 RES -0.2
 8 NX 2.8 0 0 N.am 1 RES 0.3
@<TRIPOS>BOND
 1 9 3 ar
 2 3 8 am
@<TRIPOS>SUBSTRUCTURE
 1 RES 9`;

describe('Read-only molecular connection tables', () => {
  const mdl = new MolParser();
  const tripos = new Mol2Parser();

  it('uses fixed-width V2000 coordinates and preserves explicit double bonds', () => {
    const model = mdl.parse(mol.replace('   -0.5600   -0.9300', '-1234.5600-1234.9300'));
    expect(model.name).to.equal('Formaldehyde');
    expect(model.atoms.map(atom => atom.element)).to.deep.equal(['C', 'O', 'H', 'H']);
    expect(model.atoms[3].x).to.be.closeTo(-1234.56, 1e-6);
    expect(model.atoms[3].y).to.be.closeTo(-1234.93, 1e-6);
    for (const atom of model.atoms) {
      expect(atom.color).to.match(/^#[a-f0-9]{6}$/i);
      expect(atom.radius).to.be.greaterThan(0);
    }
    expect(model.metadata.get('acoord.explicit')).to.equal(true);
    const orders = model.metadata.get('bondOrders') as Record<string, number>;
    expect(model.bonds.map(bond => orders[bond.id])).to.deep.equal([2, 1, 1]);
    expect([model.bonds[0].atomId1, model.bonds[0].atomId2]).to.have.members([model.atoms[0].id, model.atoms[1].id]);
  });

  it('does not infer missing bonds from distances', () => {
    const unbonded = mol.replace('  4  3', '  4  0').replace(/  1  2  2[\s\S]*M  END/, 'M  END');
    const model = mdl.parse(unbonded);
    expect(model.metadata.get('acoord.explicit')).to.equal(true);
    expect(model.bonds).to.be.empty;
  });

  it('reads independent CRLF SDF records, including an unnamed record', () => {
    const sdf = [mol, '> <ID>', 'abc', '', '$$$$', mol.replace('Formaldehyde', ''), '$$$$', ''].join('\n');
    const frames = mdl.parseTrajectory(sdf.replaceAll('\n', '\r\n'));
    expect(frames.map(frame => frame.name)).to.deep.equal(['Formaldehyde', 'MOL']);
    expect(frames[1].bonds.length).to.equal(3);
    expect(frames[1].atoms[0].id).not.to.equal(frames[0].atoms[0].id);
  });

  it('resolves noncontiguous MOL2 atom IDs, SYBYL element types and bond kinds', () => {
    const frames = tripos.parseTrajectory(mol2 + '\n' + mol2);
    expect(frames.length).to.equal(2);
    const model = prepareStructure(frames[0]);
    expect(model.atoms.map(atom => atom.element)).to.deep.equal(['C', 'C', 'N']);
    expect(model.atoms[0].sourceLabel).to.equal('CA');
    expect(model.atoms[2].x).to.be.closeTo(2.8, 1e-6);
    expect(model.metadata.get('acoord.explicit')).to.equal(true);
    const types = model.metadata.get('bondTypes') as Record<string, string>;
    const orders = model.metadata.get('bondOrders') as Record<string, number>;
    expect(model.bonds.map(bond => types[bond.id])).to.deep.equal(['ar', 'am']);
    expect(model.bonds.map(bond => orders[bond.id])).to.deep.equal([1.5, 1]);
    expect([model.bonds[1].atomId1, model.bonds[1].atomId2]).to.have.members([model.atoms[1].id, model.atoms[2].id]);
  });

  it('rejects incomplete records, query bonds, duplicate pairs and invalid atom IDs', () => {
    for (const input of ['', mol.replace('V2000', 'V3000'), mol.replace('M  END', ''),
      mol.replace('  1  2  2', '  1  2  8'), mol.replace('  1  3  1', '  2  1  1'),
      mol.replace('  1  4  1', '  1  9  1'), mol.replace('    1.2100', '       NaN')]) {
      expect(() => mdl.parse(input)).to.throw(/MOLParser/);
    }
    for (const input of ['', mol2.replace('3 2 1', '3 3 1'), mol2.replace('3 CB', '9 CB'),
      mol2.replace('9 3 ar', '9 3 un'), mol2.replace('3 8 am', '3 2 am')]) {
      expect(() => tripos.parse(input)).to.throw(/MOL2Parser/);
    }
  });

  it('rejects export instead of dropping source data', () => {
    expect(() => mdl.serialize()).to.throw('read-only');
    expect(() => tripos.serialize()).to.throw('read-only');
  });
});
