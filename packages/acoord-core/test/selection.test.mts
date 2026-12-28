import { expect } from 'chai';
import { it, describe } from 'mocha';
import { parseStructure } from '../src/index.js';
import { copySites, filterSites, measureSites, pasteSites, removeSites, transformPositions, transformSites } from '../src/selection.js';

function sample() {
  const structure = parseStructure('torsion.xyz', '4\nTest\nC 1 0 0\nN 0 0 0\nH 0 1 0\nO 0 1 1\n');
  const ids = structure.atoms.map(atom => atom.id);
  return { structure, ids };
}

describe('Ordered atom selections', () => {
  it('filters symbols, one-based indices, coordinates, fixed states and neighbors', () => {
    const { structure, ids } = sample();
    structure.atoms[1].fixed = true;
    expect(filterSites(structure, { field: 'fixed' })).to.deep.equal([ids[1]]);
    expect(filterSites(structure, { field: 'element', element: 'N' })).to.deep.equal([ids[1]]);
    expect(filterSites(structure, { field: 'index', min: 2, max: 3 })).to.deep.equal(ids.slice(1, 3));
    expect(filterSites(structure, { field: 'y', min: 1 })).to.deep.equal(ids.slice(2));
    expect(filterSites(structure, { field: 'neighbors', min: 1 })).to.include(ids[1]);
    expect(() => filterSites(structure, { field: 'z', min: 2, max: 1 })).to.throw(/range/);
  });

  it('uses click order for distances, angles and signed torsions', () => {
    const { structure, ids } = sample();
    expect(measureSites(structure, ids.slice(0, 2))).to.equal(1);
    expect(measureSites(structure, ids.slice(0, 3))).to.be.closeTo(90, 1e-7);
    expect(measureSites(structure, ids)).to.be.closeTo(-90, 1e-7);
    structure.atoms[3].z = -1;
    expect(measureSites(structure, ids)).to.be.closeTo(90, 1e-7);
    structure.atoms[0].setPosition(0, -1, 0);
    expect(() => measureSites(structure, ids)).to.throw(/direction/);
    expect(() => measureSites(structure, ids.slice(0, 1))).to.throw();
    expect(() => measureSites(structure, [ids[0], ids[0]])).to.throw();
  });

  it('previews only the selected positions without changing the source or its bonds', () => {
    const { structure, ids } = sample();
    const original = structure.toJSON();
    const positions = transformPositions(structure, ids.slice(0,2), {offset:[1,2,3],degrees:90});
    expect([...positions.keys()]).to.deep.equal(ids.slice(0,2));
    expect(positions.get(ids[0])).to.deep.equal([1.5,2.5,3]);
    expect(structure.toJSON()).to.deep.equal(original);
  });

  it('rotates around the group center and translates in one snapshot', () => {
    const { structure, ids } = sample();
    const group = ids.slice(0, 2);
    const next = transformSites(structure, group, { offset: [1, 2, 3], degrees: 90, axis: [0, 0, 2] });
    expect(next.atoms[0].getPosition()).to.deep.equal([1.5, 2.5, 3]);
    expect(next.atoms[1].getPosition()).to.deep.equal([1.5, 1.5, 3]);
    expect(next.atoms[2].getPosition()).to.deep.equal([0, 1, 0]);
    expect(structure.atoms[0].getPosition()).to.deep.equal([1, 0, 0]);
    expect(() => transformSites(structure, ids, { axis: [0, 0, 0], offset: [0, 0, 0] })).to.throw();
    expect(() => transformSites(structure, ids, { offset: [NaN, 0, 0] })).to.throw();
  });

  it('rejects edits onto occupied sites, including periodic images', () => {
    const { structure, ids } = sample();
    expect(() => transformSites(structure, [ids[0]], {offset:[-1,0,0]})).to.throw(/occupied/);
    const cell = parseStructure('test.vasp', 'Si\n1\n3 0 0\n0 3 0\n0 0 3\nSi\n1\nDirect\n0 0 0');
    const clip = copySites(cell, [cell.atoms[0].id]);
    expect(() => pasteSites(cell, clip, [3, 0, 0])).to.throw(/occupied/);
  });

  it('copies a detached fragment, preserves fixed flags and remaps manual bonds', () => {
    const { structure, ids } = sample();
    structure.atoms[0].fixed = true;
    structure.clearBonds();
    structure.addBond(ids[0], ids[1], { radius: 0.123 });
    structure.addBond(ids[1], ids[2]);
    structure.metadata.set('acoord.explicit', true);
    const clip = copySites(structure, ids.slice(0, 2));
    const pasted = pasteSites(structure, clip, [5, 0, 0]);
    expect(pasted.next.atoms).to.have.length(6);
    expect(pasted.next.getAtom(pasted.ids[0])?.fixed).to.equal(true);
    expect(pasted.next.getAtom(pasted.ids[0])?.x).to.equal(6);
    expect(pasted.next.bonds).to.have.length(3);
    expect(pasted.next.bonds[2].radius).to.equal(0.123);
    expect(pasted.ids.every(id => !structure.getAtom(id))).to.equal(true);
    const removed = removeSites(pasted.next, ids.slice(0, 2));
    expect(removed.bonds).to.have.length(1);
    expect(removed.getAtom(ids[0])).to.equal(undefined);
    expect(removed.getAtom(pasted.ids[0])).to.exist;
    expect(structure.atoms).to.have.length(4);
    expect(() => removeSites(structure, ids)).to.throw();
    expect(() => removeSites(structure, ['missing'])).to.throw();
    expect(() => copySites(structure, [])).to.throw();
    expect(() => pasteSites(structure, clip, [0, Infinity, 0])).to.throw();
  });
});
