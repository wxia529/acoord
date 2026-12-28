import { describe, it } from 'mocha';
import { expect } from 'chai';
import { parseStructure } from '../src/index.js';
import { buildCluster } from '../src/cluster.js';

const lattice = parseStructure('POSCAR', 'Carbon\n1\n1.5 0 0\n0 1.5 0\n0 0 1.5\nC\n1\nDirect\n0.5 0.5 0.5\n');

describe('Finite clusters', () => {
  for (const [shape, count] of [['sphere', 33], ['cube', 125], ['octahedron', 25]] as const) {
    it(`includes boundary sites for ${shape}`, () => {
      const cluster = buildCluster(lattice, shape, 3);
      expect(cluster.atoms).to.have.length(count);
      expect(new Set(cluster.atoms.map(atom => atom.id)).size).to.equal(count);
      expect(cluster.unitCell).to.be.undefined;
      expect(cluster.isCrystal).to.equal(false);
      expect(cluster.getBonds().length).to.be.greaterThan(0);
      expect(lattice.atoms[0].x).to.equal(0.75);
    });
  }
  it('includes distant fractional translations in a skew lattice', () => {
    const skew = parseStructure('POSCAR', 'Skew\n1\n4 0 0\n20 2 0\n0 0 5\nC\n1\nDirect\n-0.5 1.5 0.5\n');
    const cluster = buildCluster(skew, 'sphere', 2);
    expect(cluster.atoms).to.have.length(3);
    expect(cluster.atoms.map(atom => Math.round(atom.y))).to.have.members([-2, 0, 2]);
  });
  it('rejects invalid, empty and oversized cuts', () => {
    for (const radius of [0, -1, NaN, Infinity, 1e9]) {
      expect(() => buildCluster(lattice, 'sphere', radius)).to.throw();
    }
    const shifted = lattice.clone();
    shifted.atoms[0].setPosition(0, 0, 0);
    expect(() => buildCluster(shifted, 'cube', 0.1)).to.throw(/no atoms/);
    expect(() => buildCluster(parseStructure('a.xyz', '1\nx\nC 0 0 0'), 'cube', 2)).to.throw();
  });
});
