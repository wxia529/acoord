import { describe, it } from 'mocha';
import { expect } from 'chai';
import { XSFParser } from '../src/io/parsers/xsfParser.js';
import { CubeParser } from '../src/io/parsers/cubeParser.js';
import { BOHR_TO_ANGSTROM } from '../src/utils/constants.js';

const xsf = `# geometry
SLAB
PRIMVEC
4 0 0
1 5 0
0 0 6
CONVVEC
8 0 0
0 10 0
0 0 12
PRIMCOORD
2 1
8 1 2 3 0.5 0 0
H 1 2 4
BEGIN_BLOCK_DATAGRID_3D
density`;
const cube = `Geometry
second comment
-2 1 2 3 1
4 1 0 0
5 0.2 1 0
6 0 0 1
8 7.99 1 2 3
1 0.0 1 2 4
1 42
0.0 0.1 0.2`;

describe('XSF geometry', () => {
  const parser = new XSFParser();
  for (const input of [xsf, 'ATOMS\nO 1 2 3\n1 1 2 4\nBEGIN_BLOCK_DATAGRID_3D']) {
    it(`round trips ${input.includes('SLAB') ? 'periodic' : 'isolated'} positions without reading grid data`, () => {
      const frame = parser.parse(input);
      const output = parser.serialize(frame);
      expect(output).not.to.contain('DATAGRID');
      for (const structure of [frame, parser.parse(output)]) {
        expect(structure.atoms.map(atom => atom.element)).to.deep.equal(['O', 'H']);
        expect(structure.atoms[0].getPosition()).to.deep.equal([1, 2, 3]);
        expect(structure.atoms[1].z).to.be.closeTo(4, 1e-6);
        expect(structure.atoms[0].color).to.match(/^#[0-9a-f]{6}$/i);
        expect(structure.atoms[1].radius).to.be.greaterThan(0);
        if (input === xsf) {
          expect(structure.metadata.get('xsfMode')).to.equal('SLAB');
          expect(structure.unitCell?.getLatticeVectors()[1]).to.deep.equal([1, 5, 0]);
        } else {
          expect(structure.unitCell).to.equal(undefined);
        }
      }
    });
  }

  it('rejects truncated and multi-frame geometry', () => {
    expect(() => parser.parse('')).to.throw();
    expect(() => parser.parse(xsf.replace('2 1\n8', '3 1\n8'))).to.throw(/incomplete/);
    expect(() => parser.parse('ANIMSTEPS 2\n' + xsf)).to.throw(/single-frame/);
    expect(() => parser.parse('ATOMS\nC NaN 0 0')).to.throw();
  });
});

describe('Cube geometry', () => {
  const parser = new CubeParser();
  it('separates the origin, grid steps, orbital labels and positions in bohr', () => {
    const frame = parser.parse(cube);
    expect(frame.name).to.equal('Geometry');
    expect(frame.metadata.get('cubeOrigin')).to.deep.equal([1, 2, 3].map(n => n * BOHR_TO_ANGSTROM));
    expect(frame.atoms.map(atom => atom.element)).to.deep.equal(['O', 'H']);
    expect(frame.atoms[1].z).to.be.closeTo(4 * BOHR_TO_ANGSTROM, 1e-6);
    expect(frame.atoms[0].radius).to.be.greaterThan(0);
    expect(frame.atoms[1].color).to.match(/^#[0-9a-f]{6}$/i);
    expect(frame.unitCell?.getLatticeVectors()[1][0]).to.be.closeTo(BOHR_TO_ANGSTROM, 1e-6);
    expect(() => parser.serialize(frame)).to.throw(/read-only/);
  });

  it('accepts signed Å counts and CASTEP repeated grid endpoints', () => {
    const angstrom = cube.replace(/^(4|5|6) /gm, '-$1 ');
    expect(parser.parse(angstrom).atoms[1].z).to.equal(4);
    const castep = cube.replace('second comment', 'castep2cube');
    expect(parser.parse(castep).unitCell?.a).to.be.closeTo(3 * BOHR_TO_ANGSTROM, 1e-6);
  });

  it('rejects mixed units, invalid elements and missing sites', () => {
    expect(() => parser.parse('')).to.throw();
    expect(() => parser.parse(cube.replace('4 1 0 0', '-4 1 0 0'))).to.throw(/mixed/);
    expect(() => parser.parse(cube.replace('8 7.99', '999 7.99'))).to.throw(/element/);
    expect(() => parser.parse(cube.split('1 0.0')[0])).to.throw(/incomplete/);
  });
});
