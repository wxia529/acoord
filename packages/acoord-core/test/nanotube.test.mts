import { expect } from 'chai';
import { describe, it } from 'mocha';
import { buildNanotube } from '../src/nanotube.js';

describe('Single-wall carbon nanotubes', () => {
  const bond = 1.42;
  const examples = [
    { n: 8, m: 0, count: 32, period: 3 * bond },
    { n: 6, m: 6, count: 24, period: Math.sqrt(3) * bond },
    { n: 7, m: 3, count: 316, period: 3 * Math.sqrt(79) * bond },
    { n: 8, m: 2, count: 56, period: Math.sqrt(21) * bond },
  ];

  for (const { n, m, count, period } of examples) {
    it(`rolls (${n},${m}) with the expected count, diameter, and axial period`, () => {
      const tube = buildNanotube(n, m, 2, bond, true);
      expect(tube.atoms).to.have.length(2 * count);
      expect(tube.isCrystal).to.equal(true);
      const cell = tube.unitCell;
      if (!cell) throw new Error('Missing nanotube cell');
      const diameter = bond * Math.sqrt(3 * (n ** 2 + n * m + m ** 2)) / Math.PI;
      expect(cell.a - diameter).to.be.closeTo(15, 1e-8);
      expect(cell.b).to.equal(cell.a);
      expect(cell.c).to.be.closeTo(2 * period, 1e-8);
      const positions = new Set<string>();
      for (const atom of tube.atoms) {
        expect(atom.element).to.equal('C');
        expect(atom.radius).to.be.greaterThan(0);
        expect(Math.hypot(atom.x - cell.a / 2, atom.y - cell.b / 2)).to.be.closeTo(diameter / 2, 1e-8);
        expect(atom.z).to.be.within(0, cell.c).and.lessThan(cell.c);
        positions.add(atom.getPosition().map(value => value.toFixed(7)).join(','));
      }
      expect(positions.size).to.equal(2 * count);
      expect(tube.atoms.filter(atom => atom.z < period)).to.have.length(count);
      const bonds = tube.getPeriodicBonds();
      expect(bonds).to.have.length(3 * count);
      expect(bonds.some(edge => edge.image?.[2])).to.equal(true);
      const degree = new Map<string, number>();
      for (const edge of bonds) {
        expect(edge.distance).to.be.within(0.97 * bond, bond + 1e-8);
        expect(edge.image?.[0] ?? 0).to.equal(0);
        expect(edge.image?.[1] ?? 0).to.equal(0);
        for (const id of [edge.atomId1, edge.atomId2]) degree.set(id, (degree.get(id) ?? 0) + 1);
      }
      expect(tube.atoms.every(atom => degree.get(atom.id) === 3)).to.equal(true);
    });
  }

  it('closes the circumference while leaving finite ends open', () => {
    const tube = buildNanotube(8, 0, 2, bond, false);
    expect(tube.isCrystal).to.equal(false);
    expect(tube.unitCell).to.equal(undefined);
    expect(tube.atoms).to.have.length(64);
    const bonds = tube.getBonds();
    expect(bonds).to.have.length(88);
    const seam = tube.atoms.reduce((first, atom) => atom.z < first.z ? atom : first);
    const neighbors = bonds
      .filter(edge => edge.atomId1 === seam.id || edge.atomId2 === seam.id)
      .map(edge => tube.getAtom(edge.atomId1 === seam.id ? edge.atomId2 : edge.atomId1));
    expect(neighbors).to.have.length(2);
    expect(neighbors.some(atom => atom && atom.y < seam.y)).to.equal(true);
    expect(neighbors.some(atom => atom && atom.y > seam.y)).to.equal(true);
  });

  it('rejects invalid dimensions, chirality and oversized tubes', () => {
    for (const [n, m, repeats, length] of [
      [0, 0, 1, bond], [5, -1, 1, bond], [4, 5, 1, bond], [2.5, 1, 1, bond],
      [5, 2, 0, bond], [5, 2, 1.5, bond], [5, 2, 1, 0], [5, 2, 1, Infinity],
      [5, 2, 1, NaN], [500, 1, 1, bond], [6, 6, 5000, bond],
    ]) {
      expect(() => buildNanotube(n, m, repeats, length, true)).to.throw();
    }
  });
});
