import { expect } from 'chai';
import { describe, it } from 'mocha';
import { parseStructure } from '../src/index.js';
import { buildSlab, surfaceTerminations } from '../src/slab.js';

const input = parseStructure('POSCAR', 'Oblique\n1\n4 0 0\n1 3 0\n1 1 5\nC\n1\nDirect\n-1 2 1\n');

describe('Surface slab', () => {
  for (const axis of ['a', 'b', 'c'] as const) {
    it(`centers repeats normal to the opposing plane for ${axis}`, () => {
      const slab = buildSlab(input, axis, 2, 10);
      const [one, two] = slab.atoms;
      const cell = slab.unitCell;
      if (!cell) { throw new Error('Missing slab cell'); }
      expect(one.z).to.be.closeTo(cell.c - two.z, 1e-8);
      expect(one.id).to.not.equal(two.id);
      expect(cell.getVolume()).to.be.closeTo(120 + 10 * cell.getVolume() / cell.c, 1e-7);
      expect(input.atoms).to.have.length(1);
      for (const atom of slab.atoms) {
        for (const value of cell.cartesianToFractional(...atom.getPosition())) {
          expect(value).to.be.within(-1e-9, 1);
        }
      }
      if (axis === 'c') {
        expect(cell.c).to.equal(20);
        expect(two.x).to.be.closeTo(1, 1e-8);
        expect(two.y).to.be.closeTo(1, 1e-8);
        expect(two.z).to.be.closeTo(12.5, 1e-8);
      }
    });
  }
  it('rejects invalid sizes and missing cells', () => {
    for (const size of [0, -1, 1.5, Infinity, 100001]) {
      expect(() => buildSlab(input, 'a', size, 1)).to.throw();
    }
    expect(() => buildSlab(input, 'b', 1, -1)).to.throw();
    expect(() => buildSlab(parseStructure('a.xyz', '1\nx\nO 0 0 0'), 'c', 1, 0)).to.throw();
  });
});

describe('Miller surfaces', () => {
  const binary = parseStructure('POSCAR', 'Binary\n1\n4 0 0\n0 4 0\n0 0 4\nZn S\n1 1\nDirect\n0 0 0\n0.25 0.25 0.25\n');

  it('preserves primitive cell content, lateral registry and interplanar spacing on (111)', () => {
    const slab = buildSlab(binary, [1, 1, 1], 3, 12);
    const cell = slab.unitCell;
    if (!cell) { throw new Error('Missing unit cell'); }
    expect(cell.c).to.be.closeTo(12 + 12 / Math.sqrt(3), 1e-8);
    expect(cell.getVolume() / cell.c).to.be.closeTo(16 * Math.sqrt(3), 1e-8);
    expect(slab.atoms).to.have.length(6);
    expect(new Set(slab.atoms.map(atom => atom.id)).size).to.equal(6);
    const [first, second] = slab.atoms;
    const frac = cell.cartesianToFractional(second.x - first.x, second.y - first.y, second.z - first.z);
    const delta = cell.fractionalToCartesian(frac[0] - Math.round(frac[0]), frac[1] - Math.round(frac[1]), frac[2]);
    expect(Math.hypot(...delta)).to.be.closeTo(4, 1e-8);
    expect(binary.atoms[1].z).to.equal(1);
  });

  it('changes the exposed species when selecting another cut or reversing the normal', () => {
    const layers = surfaceTerminations(binary, [1, 1, 1]);
    expect(layers.map(layer => layer.elements)).to.deep.equal([['Zn'], ['S']]);
    expect(layers[1].offset).to.be.closeTo(0.75, 1e-8);
    const slab = buildSlab(binary, [1, 1, 1], 1, 10, layers[1].offset);
    const [zn, sulfur] = slab.atoms;
    expect(sulfur.z).to.be.lessThan(zn.z);
    expect(zn.z - sulfur.z).to.be.closeTo(1 / Math.sqrt(3), 1e-8);
    expect(surfaceTerminations(binary, [-1, -1, -1])[1].offset).to.be.closeTo(0.25, 1e-8);
  });

  it('handles signed high-index cuts in a skew cell and reduces common factors', () => {
    const cell = input.unitCell;
    if (!cell) { throw new Error('Missing unit cell'); }
    const [x, y, z] = [cell.cartesianToFractional(1, 0, 0), cell.cartesianToFractional(0, 1, 0), cell.cartesianToFractional(0, 0, 1)];
    const project = ([a, b, c]: [number, number, number]): number => 6 * a - 10 * b + 15 * c;
    const spacing = 1 / Math.hypot(project(x), project(y), project(z));
    const slab = buildSlab(input, [12, -20, 30], 3, 9);
    expect(slab.unitCell?.c).to.be.closeTo(3 * spacing + 9, 1e-8);
    expect(slab.atoms).to.have.length(3);
    expect(slab.unitCell?.getVolume()).to.be.closeTo(60 * (3 + 9 / spacing), 1e-6);
    expect(slab.atoms[2].z - slab.atoms[0].z).to.be.closeTo(2 * spacing, 1e-8);
  });

  it('rejects invalid normals and invalid cut offsets', () => {
    for (const invalid of [0, 1.2, Infinity, NaN]) {
      expect(() => buildSlab(binary, [0, 0, invalid], 1, 2)).to.throw();
    }
    for (const offset of [-1, 1, Infinity, NaN]) {
      expect(() => buildSlab(binary, [1, 1, 1], 1, 2, offset)).to.throw();
    }
  });
});
