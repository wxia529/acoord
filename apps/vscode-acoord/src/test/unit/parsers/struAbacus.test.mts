import { expect } from 'chai';
import { describe, it } from 'mocha';
import { STRUParser } from '../../../io/parsers/struParser.js';

const parser = new STRUParser();

function fixture(axes: string, extras = ''): string {
  return `ATOMIC_SPECIES
Si 28 Si.upf

LATTICE_CONSTANT
1.889726

LATTICE_VECTORS
4 0 0
2 6 0
2 2 8

ATOMIC_POSITIONS
Cartesian_angstrom_center_${axes}
Si
0
1
1 2 3 ${extras}
`;
}

describe('ABACUS 3.11.0-beta15 STRU reader compatibility', () => {
  for (const [axes, expected] of Object.entries({
    xy: [5, 6, 3],
    xz: [5, 2, 7],
    yz: [1, 6, 7],
    xyz: [5, 6, 7],
  })) {
    it(`centers Cartesian ${axes} components in a skew cell`, () => {
      const original = parser.parse(fixture(axes));
      const restored = parser.parse(parser.serialize(original));
      for (const structure of [original, restored]) {
        const atom = structure.atoms[0];
        expect(structure.atoms).to.have.length(1);
        expect(atom.element).to.equal('Si');
        expect(atom.radius).to.be.greaterThan(0);
        expect(atom.color).to.match(/^#[\da-f]{6}$/i);
        atom.getPosition().forEach((value, i) => expect(value).to.be.closeTo(expected[i], 1e-6));
      }
    });
  }

  for (const keyword of ['f', 'force', 'forces']) {
    it(`retains ${keyword} output separately from constraints and magnetization`, () => {
      const extras = `m 1 0 1 mag 2 ${keyword} 0 0 0 v 0 1 -2`;
      const structure = parser.parse(fixture('xyz', extras));
      const text = parser.serialize(structure);
      expect(text).to.include(extras);
      expect(parser.parse(text).atoms[0].selectiveDynamics).to.deep.equal([true, false, true]);
      expect(() => parser.parse(fixture('xy', `${keyword} 1 2`))).to.throw(/requires 3 values/);
    });
  }
});
