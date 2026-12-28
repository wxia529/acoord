import { describe, it } from 'mocha';
import { expect } from 'chai';
import { SIESTAParser } from '../../../io/parsers/siestaParser.js';
import { BOHR_TO_ANGSTROM } from '../../../utils/constants.js';

const parser = new SIESTAParser();
const vectors = `%block LatticeVectors
2 0 0
0 3 0
0 0 4
%endblock LatticeVectors`;
const parameters = `%block LatticeParameters
# a b c alpha beta gamma
2 3 4 90 90 90
%endblock LatticeParameters`;

function input(format: string, cell: string): string {
  return `LatticeConstant 2 Ang
${format}
${cell}
%block ChemicalSpeciesLabel
1 6 C
%endblock ChemicalSpeciesLabel
%block AtomicCoordinatesAndAtomicSpecies
0.5 0.25 1 1
%endblock AtomicCoordinatesAndAtomicSpecies`;
}

describe('SIESTA 5.4.2 cell and coordinate conventions', () => {
  for (const [format, scale] of [
    ['', BOHR_TO_ANGSTROM],
    ['AtomicCoordinatesFormat Ang', 1],
    ['AtomicCoordinatesFormat LatticeConstant', 2],
    ['AtomicCoordinatesFormat ScaledByLatticeVectors', 4],
  ] as const) {
    it(`round-trips ${format || 'default Bohr'} with a non-unit lattice constant`, () => {
      const structure = parser.parse(input(format, vectors));
      for (const model of [structure, parser.parse(parser.serialize(structure))]) {
        expect(model.atoms[0].x).to.be.closeTo(0.5 * scale, 1e-8);
        expect(model.unitCell?.getParameters()[0]).to.be.closeTo(4, 1e-8);
      }
    });
  }

  it('reads the six values from a LatticeParameters block', () => {
    const model = parser.parse(input('AtomicCoordinatesFormat Fractional', parameters));
    expect(model.unitCell?.getParameters().slice(0, 3)).to.deep.equal([4, 6, 8]);
    expect(model.atoms[0].z).to.be.closeTo(8, 1e-8);
  });

  it('rejects incomplete LatticeParameters blocks', () => {
    expect(() => parser.parse(input('', parameters.replace('90 90 90', '90 90')))).to.throw('expected six numbers');
  });

  it('rejects simultaneous cell blocks', () => {
    expect(() => parser.parse(input('', vectors + '\n' + parameters))).to.throw('either LatticeVectors or LatticeParameters');
  });

  it('rejects an unknown coordinate format', () => {
    expect(() => parser.parse(input('AtomicCoordinatesFormat Unknown', vectors))).to.throw('unknown AtomicCoordinatesFormat');
  });
});
