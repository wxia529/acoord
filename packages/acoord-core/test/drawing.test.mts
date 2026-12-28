import { expect } from 'chai';
import { describe, it } from 'mocha';
import { Structure, addAtom } from '../src/index.js';
import { buildCrystal } from '../src/builders.js';
import { drawAtom, drawBond, drawFragment, fragmentNames } from '../src/drawing.js';

describe('Drawing snapshots', () => {
  const source = addAtom(new Structure('Drawing'), 'C', [0, 0, 0]);
  const anchor = source.atoms[0].id;

  it('places and replaces atoms while preserving existing explicit connectivity', () => {
    const { structure, ids } = drawAtom(source, null, [4, 0, 0], 'H', anchor);
    expect(structure.atoms.length).to.equal(2);
    expect(structure.hasBond(anchor, ids[0])).to.equal(true);
    const result = drawAtom(structure, ids[0], [99, 99, 99], 'O');
    expect(result.ids).to.deep.equal(ids);
    const atom = result.structure.atoms[1];
    expect(atom.element).to.equal('O');
    expect(atom.getPosition()).to.deep.equal([4, 0, 0]);
    expect(atom.radius).to.be.greaterThan(0);
    expect(atom.color).to.match(/^#[0-9a-f]{6}$/i);
    expect(result.structure.hasBond(anchor, ids[0])).to.equal(true);
    expect(structure.atoms[1].element).to.equal('H');
    expect(source.atoms.length).to.equal(1);
  });

  it('toggles only the chosen pair, without mutating bond metadata', () => {
    const water = drawFragment(source, 'H₂O', [5, 0, 0]);
    const [o, h, h2] = water.ids;
    const added = drawBond(water.structure, anchor, o);
    const id = added.bonds.find(item => item.atomId1 === anchor || item.atomId2 === anchor)?.id;
    if (!id) throw new Error('Missing new bond');
    added.metadata.set('bondOrders', { [id]: 1 });
    const removed = drawBond(added, o, anchor);
    expect(removed.hasBond(anchor, o)).to.equal(false);
    expect(removed.hasBond(o, h)).to.equal(true);
    expect(removed.hasBond(o, h2)).to.equal(true);
    expect(removed.metadata.get('bondOrders')).to.deep.equal({});
    expect(added.metadata.get('bondOrders')).to.deep.equal({ [id]: 1 });
    expect(removed.metadata.get('acoord.explicit')).to.equal(true);
    expect(() => drawBond(source, anchor, anchor)).to.throw('different');
    expect(() => drawBond(source, anchor, 'missing')).to.throw('different');
  });

  it('places every template as a connected graph with valid visual properties', () => {
    for (const fragment of fragmentNames) {
      const { structure, ids } = drawFragment(source, fragment, [3, 0, 0], 0, anchor);
      expect(structure.bonds.length).to.equal(ids.length);
      expect(structure.hasBond(anchor, ids[0])).to.equal(true);
      for (const atom of structure.atoms) {
        expect(atom.radius).to.be.greaterThan(0);
        expect(atom.color).to.match(/^#[0-9a-f]{6}$/i);
      }
    }
  });

  it('translates and rotates a document with fresh IDs and preserved bond styling', () => {
    const molecule = drawFragment(source, 'OH', [7, -2, 1]).structure;
    molecule.bonds[0].color = '#00ff00';
    const { structure, ids } = drawFragment(source, molecule, [3, 1, -1], 90);
    expect(structure.atoms[1].getPosition()).to.deep.equal([3, 1, -1]);
    expect(structure.atoms[2].x).to.be.closeTo(5, 1e-8);
    expect(structure.atoms[2].y).to.be.closeTo(8, 1e-8);
    expect(structure.atoms[3].y).to.be.closeTo(8.97, 1e-8);
    expect(structure.bonds[0].color).to.equal('#00ff00');
    expect(structure.hasBond(ids[1], ids[2])).to.equal(true);
    expect(ids.some(id => molecule.getAtom(id))).to.equal(false);
    expect(molecule.atoms[2].x).to.be.closeTo(7.97, 1e-8);
  });

  it('rolls back a fragment with a conflicting secondary site and rejects nonfinite positions', () => {
    expect(() => drawFragment(source, 'OH', [-0.97, 0, 0])).to.throw('occupied');
    expect(() => drawFragment(source, 'OH', [2, 0, 0], NaN)).to.throw('position');
    expect(() => drawAtom(source, null, [Infinity, 0, 0], 'H')).to.throw('position');
    expect(() => drawAtom(source, null, [1, 0, 0], 'Unk')).to.throw('Unknown element');
    expect(() => drawFragment(source, new Structure(), [1, 0, 0])).to.throw('size');
    expect(source.atoms.length).to.equal(1);
  });

  it('detects periodic copies of occupied positions', () => {
    const cell = buildCrystal('Simple cubic', 'Si', '', 3);
    expect(() => drawAtom(cell, null, [3, 0, 0], 'H')).to.throw('occupied');
    expect(() => drawFragment(cell, 'H₂O', [3, 0, 0])).to.throw('occupied');
  });
});
