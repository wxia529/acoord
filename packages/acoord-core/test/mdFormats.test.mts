import { expect } from 'chai';
import { describe, it } from 'mocha';
import { LammpsDataParser } from '../src/io/parsers/lammpsDataParser.js';
import { LammpsDumpParser } from '../src/io/parsers/lammpsDumpParser.js';
import { GROParser } from '../src/io/parsers/groParser.js';
import { FrameIndex } from '../src/io/frameIndex.js';

const data = `Tilted
2 atoms
2 atom types
-2 8 xlo xhi
1 9 ylo yhi
0 6 zlo zhi
-2 1 0.5 xy xz yz

Masses

1 12.011 # C
2 15.999 # O

Atoms # full

1 1 1 -0.5 2.5 5.25 3 0 0 0
2 1 2 0.5 3.5 5.25 3
`;
const dump = `ITEM: TIMESTEP
10
ITEM: NUMBER OF ATOMS
2
ITEM: BOX BOUNDS xy xz yz pp pp pp
-4 9 -2
1 9.5 1
0 6 0.5
ITEM: ATOMS type zs id xs element ys
2 0.5 2 0.6 O 0.5
1 0.5 1 0.5 C 0.5
`;
const gro = `Frame t=0
2
    1MOL      C    1   0.250   0.525   0.300  0.0000  0.0000  0.0000
    1MOL      O    2   0.350   0.525   0.300
1 0.8 0.6 0 0 -0.2 0 0.1 0.05
`;

describe('MD geometry interchange', () => {
  for (const [name, parser, source] of [
    ['LAMMPS data', new LammpsDataParser(), data],
    ['LAMMPS dump', new LammpsDumpParser(), dump],
    ['GRO', new GROParser(), gro],
  ] as const) {
    it(`round trips ${name} in Å with the correct tilted basis`, () => {
      const original = parser.parse(source);
      const saved = parser.parse(parser.serialize(original));
      for (const frame of [original, saved]) {
        expect(frame.atoms.map(atom => atom.element)).to.deep.equal(['C', 'O']);
        expect(frame.unitCell?.getLatticeVectors()).to.deep.equal([[10, 0, 0], [-2, 8, 0], [1, 0.5, 6]]);
        frame.atoms.forEach((atom, i) => {
          expect(atom.color).to.match(/^#[\da-f]{6}$/i);
          expect(atom.radius).to.be.greaterThan(0);
          expect(atom.x).to.be.closeTo(2.5 + i, 1e-6);
          expect(atom.y).to.be.closeTo(5.25, 1e-6);
          expect(atom.z).to.be.closeTo(3, 1e-6);
        });
      }
      expect(() => parser.parse('')).to.throw();
      expect(() => parser.parse(source.slice(0, source.length / 2))).to.throw();
    });
  }

  it('preserves unresolved labels without inferring elements from masses or atom names', () => {
    for (const [parser, source, label] of [
      [new LammpsDataParser(), data.replace('# C', ''), '1'],
      [new LammpsDumpParser(), dump.replace('element', 'other'), '1'],
      [new GROParser(), gro.replace('    C', '   CA'), 'CA'],
    ] as const) {
      const frame = parser.parse(source);
      expect(frame.atoms[0].element).to.equal('X');
      expect(frame.atoms[0].role).to.equal('dummy');
      expect(frame.atoms[0].sourceLabel).to.equal(label);
      expect(() => parser.serialize(frame)).to.throw(/Assign an element/);
    }
  });

  it('reads full-precision GRO with adjacent negative coordinates and no box', () => {
    const frame = new GROParser().parse('Test\n1\n    1MOL      C    1  0.012345-12.345678  0.020000\n0 0 0');
    expect(frame.unitCell).to.equal(undefined);
    expect(frame.atoms[0].x).to.be.closeTo(0.12345, 1e-8);
    expect(frame.atoms[0].y).to.be.closeTo(-123.45678, 1e-8);
  });

  it('accepts a general triclinic dump with unwrapped fractional coordinates', () => {
    const general = dump.replace(/xy xz yz[^]*?ITEM: ATOMS/, 'abc origin pp pp pp\n10 0 0 -2\n-2 8 0 1\n1 0.5 6 0\nITEM: ATOMS')
      .replace('zs id xs element ys', 'zsu id xsu element ysu');
    const frame = new LammpsDumpParser().parse(general);
    expect(frame.atoms[0].getPosition()).to.deep.equal([2.5, 5.25, 3]);
    expect(frame.metadata.get('timestep')).to.equal(10);
  });

  it('rejects unmarked ambiguous charge and molecular records', () => {
    const input = data.replace('Atoms # full', 'Atoms').replace('1 1 1 -0.5', '1 1 1');
    expect(() => new LammpsDataParser().parse(input)).to.throw(/style/);
  });

  it('rejects explicitly incompatible length units', () => {
    const parser = new LammpsDumpParser();
    expect(() => parser.parse('ITEM: UNITS\nlj\n' + dump)).to.throw(/unsupported units/);
    expect(parser.parse('ITEM: UNITS\nreal\n' + dump).atoms).to.have.length(2);
  });

  for (const [parser, source] of [[new GROParser(), gro], [new LammpsDumpParser(), dump]] as const) {
    it(`indexes and exports multiple ${parser.constructor.name} frames`, () => {
      const frames = parser.parseTrajectory(source + source, new FrameIndex());
      expect(frames).to.have.length(2);
      frames[1].atoms[0].x = 4;
      const result = parser.parseTrajectory(parser.serializeTrajectory(frames));
      expect(result[0].atoms[0].x).to.be.closeTo(2.5, 1e-6);
      expect(result[1].atoms[0].x).to.be.closeTo(4, 1e-6);
    });
  }
});
