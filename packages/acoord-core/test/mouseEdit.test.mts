import { describe, it } from 'mocha';
import { expect } from 'chai';
import { parseStructure } from '../src/index.js';
import { measureSites } from '../src/selection.js';
import { resolveMouseEdit } from 'acoord-core/mouseEdit.js';
import type { MouseEdit } from 'acoord-core/mouseEdit.js';

const molecule = parseStructure('input.xyz', '4\nChain\nC 1 0 0\nN 0 0 0\nO 0 1 0\nH 1 1 0\n');
const ids = molecule.atoms.map(atom => atom.id);

describe('Mouse edits', () => {
  it('allows vacated group sites but blocks collisions with unselected atoms', () => {
    const edit: MouseEdit = { ids: ids.slice(0, 2), kind: 'move', delta: [1, 0, 0], snap: 'none' };
    expect(resolveMouseEdit(molecule, edit).size).to.equal(2);
    expect(() => resolveMouseEdit(molecule, { ...edit, delta: [0, 1, 0] })).to.throw(/occupied/);
  });
  it('translates a rigid selection using the first site as grid anchor', () => {
    const next = resolveMouseEdit(molecule, {
      ids: ids.slice(0, 2), kind: 'move', delta: [0.18, 0.03, -0.21], snap: 'grid',
    });
    expect(next.size).to.equal(2);
    expect(next.get(ids[0])).to.deep.equal([1.2, 0, -0.2]);
    expect(next.get(ids[1])?.[0]).to.be.closeTo(0.2, 1e-9);
    expect(molecule.atoms[0].x).to.equal(1);
    const unsnapped = resolveMouseEdit(molecule, { ids, kind: 'move', delta: [0.18, 0.03, -0.21], snap: 'none' });
    expect(unsnapped.get(ids[1])).to.deep.equal([0.18, 0.03, -0.21]);
  });

  it('selects a closer lattice point than independent fractional rounding in a skew cell', () => {
    const skew = parseStructure('POSCAR', 'Skew\n1\n4 0 0\n3 1 0\n0 0 5\nC\n1\nDirect\n0 0 0\n');
    const id = skew.atoms[0].id;
    const next = resolveMouseEdit(skew, { ids: [id], kind: 'move', delta: [3.43, 0.49, 0], snap: 'lattice' });
    expect(next.get(id)).to.deep.equal([3, 1, 0]);
    expect(() => resolveMouseEdit(molecule, { ids, kind: 'move', delta: [0, 0, 0], snap: 'lattice' })).to.throw();
  });

  for (const [kind, count, delta, snap, expected] of [
    ['distance', 2, 0.36, 'grid', 1.4],
    ['distance', 2, -0.39, 'none', 0.61],
    ['angle', 3, -17, 'angle', 75],
    ['angle', 3, 12, 'none', 102],
    ['dihedral', 4, 32, 'angle', 30],
    ['dihedral', 4, -80, 'none', -80],
    ['dihedral', 4, 191, 'none', -169],
  ] as const) {
    it(`changes ordered ${kind} to ${expected} without moving the fixed sites`, () => {
      const ordered = ids.slice(0, count);
      const edit: MouseEdit = { kind, ids: ordered, delta: [delta, 0, 0], snap };
      const points = resolveMouseEdit(molecule, edit);
      const changed = molecule.clone();
      expect([...points.keys()]).to.deep.equal([ordered[count - 1]]);
      for (const [id, point] of points) { changed.getAtom(id)?.setPosition(...point); }
      expect(measureSites(changed, ordered)).to.be.closeTo(expected, 1e-8);
      if (count > 2) {
        expect(measureSites(changed, ordered.slice(-2))).to.be.closeTo(1, 1e-8);
      }
      expect(measureSites(molecule, ids)).to.be.closeTo(0, 1e-8);
      expect([...resolveMouseEdit(molecule, edit)]).to.deep.equal([...points]);
    });
  }

  it('bends a linear triple deterministically, rejecting undefined torsions', () => {
    const source = parseStructure('a.xyz', '4\nLine\nH -1 0 0\nO 0 0 0\nC 1 0 0\nN 1 1 0\n');
    const ordered = source.atoms.map(site => site.id);
    const bent = resolveMouseEdit(source, { ids: ordered.slice(0, 3), kind: 'angle', delta: [-30, 0, 0], snap: 'none' });
    expect(bent.get(ordered[2])?.[0]).to.be.closeTo(Math.sqrt(3) / 2, 1e-9);
    expect(() => resolveMouseEdit(source, { ids: ordered, kind: 'dihedral', delta: [5, 0, 0], snap: 'none' })).to.throw();
  });

  it('rejects missing and duplicate sites, invalid values, impossible lengths and overlaps', () => {
    const base: MouseEdit = { ids: ids.slice(0, 2), kind: 'distance', delta: [0.5, 0, 0], snap: 'none' };
    for (const patch of [
      { ids: [] }, { ids }, { ids: [ids[0], ids[0]] }, { ids: [ids[0], 'missing'] },
      { delta: [Infinity, 0, 0] }, { delta: [-1, 0, 0] }, { delta: [0, 0, NaN] },
      { kind: 'angle', ids: ids.slice(0, 3), delta: [101, 0, 0] },
      { kind: 'move', ids: [ids[0]], delta: [-1, 0, 0] },
    ]) {
      expect(() => resolveMouseEdit(molecule, { ...base, ...patch } as MouseEdit)).to.throw();
    }
  });
});
