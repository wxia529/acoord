import { expect } from 'chai';
import { describe, it } from 'mocha';
import { CP2KParser } from '../src/io/parsers/cp2kParser.js';
import { ABINITParser } from '../src/io/parsers/abinitParser.js';
import { NWChemParser } from '../src/io/parsers/nwchemParser.js';

const cp2k = `&FORCE_EVAL
 &SUBSYS
 &KIND waterO
   ELEMENT O
 &END KIND
 &CELL
   A 4 0 0
   B 2 4 0
   C 0 0 5
 &END CELL
 &COORD
   SCALED T
   waterO 0.5 0.5 0
   H 0.5 0.5 0.2
 &END COORD
 &END SUBSYS
&END FORCE_EVAL`;

const abinit = `natom 2 ntypat 2
typat 2 1
znucl 1 8
acell 2*4 5 angstrom
rprim 1 0 0
      0.5 1 0
      0 0 1
xred 1/2 1/2 0
     0.5 0.5 0.2
ecut 20`;

const nwchem = `start molecule
geometry units pm nocenter
 O1 300 200 0
 H2 3d2 200 100
end
task scf energy`;

describe('Inline quantum input geometry', () => {
  for (const [parser, input] of [
    [new CP2KParser(), cp2k],
    [new ABINITParser(), abinit],
    [new NWChemParser(), nwchem],
  ] as const) {
    it(`round-trips ${parser.constructor.name} geometry`, () => {
      const source = parser.parse(input);
      const restored = parser.parse(parser.serialize(source));
      for (const structure of [source, restored]) {
        expect(structure.atoms.map(atom => atom.element)).to.deep.equal(['O', 'H']);
        structure.atoms.forEach((atom, index) => {
          expect(atom.color).to.match(/^#[\da-f]{6}$/i);
          expect(atom.radius).to.be.greaterThan(0);
          expect(atom.x).to.be.closeTo(3, 1e-6);
          expect(atom.y).to.be.closeTo(2, 1e-6);
          expect(atom.z).to.be.closeTo(index, 1e-6);
        });
        if (parser instanceof NWChemParser) {
          expect(structure.unitCell).to.be.undefined;
        } else {
          expect(structure.unitCell?.getVolume()).to.be.closeTo(80, 1e-6);
          expect(structure.unitCell?.getLatticeVectors()[1][0]).to.be.closeTo(2, 1e-6);
        }
      }
      expect(() => parser.parse('')).to.throw();
      expect(() => parser.parse(input + '\n' + input)).to.throw();
    });
  }

  it('reads CP2K cell angles and explicit bohr units', () => {
    const structure = new CP2KParser().parse('&CELL\nABC [bohr] 2 3 4\nALPHA_BETA_GAMMA 90 90 120\n&END\n&COORD\nUNIT bohr\nC 1 0 0\n&END');
    expect(structure.unitCell?.gamma).to.equal(120);
    expect(structure.unitCell?.a).to.be.closeTo(1.05835442, 1e-6);
    expect(structure.atoms[0].x).to.be.closeTo(0.52917721, 1e-6);
    expect(() => new CP2KParser().parse('&COORD\nSCALED T\nH 1 2 3\n&END')).to.throw();
  });

  it('checks ABINIT counts, species indices and default bohr units', () => {
    const parser = new ABINITParser();
    const input = 'natom 1 znucl 6 acell 3*10 xcart 2 0 0';
    expect(parser.parse(input).atoms[0].x).to.be.closeTo(1.05835442, 1e-6);
    expect(() => parser.parse(input + ' typat 2')).to.throw();
    expect(() => parser.parse(input + ' xred 3*0')).to.throw();
    expect(() => parser.parse(input + ' ndtset 2')).to.throw();
    expect(() => parser.parse(input.replace('2 0 0', '1 2'))).to.throw();
  });

  it('checks NWChem units and rejects non-Cartesian input', () => {
    const parser = new NWChemParser();
    expect(parser.parse('geometry units bohr\nH 1 0 0\nend').atoms[0].x).to.be.closeTo(0.52917721, 1e-6);
    expect(() => parser.parse('geometry\nzmatrix\nO\nend\nend')).to.throw();
    expect(() => parser.parse('geometry units invalid\nC 0 0 0\nend')).to.throw();
    expect(() => parser.parse('geometry\nC 0 0 0')).to.throw();
  });
});
