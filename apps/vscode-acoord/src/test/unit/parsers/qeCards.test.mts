import { expect } from 'chai';
import { describe, it } from 'mocha';
import { QEParser } from '../../../io/parsers/qeParser.js';
import { BOHR_TO_ANGSTROM } from '../../../utils/constants.js';

function input(parameters: string, cellUnit: string, positionUnit = ''): string {
  return `&SYSTEM ibrav=0, nat=1, ntyp=1, ${parameters} /
ATOMIC_SPECIES
C 12 C.UPF
CELL_PARAMETERS ${cellUnit}
2 0 0
0 2 0
0 0 2
ATOMIC_POSITIONS ${positionUnit}
C 0.5 0 0
K_POINTS gamma
`;
}

describe('Quantum ESPRESSO 7.6 pw.x card units', () => {
  const parser = new QEParser();

  it('uses case-insensitive SYSTEM a and the same scale for implicit alat positions', () => {
    const crystal = parser.parse(input('a=3.5', '{alat}'));
    expect(crystal.unitCell?.a).to.be.closeTo(7, 1e-8);
    expect(crystal.atoms[0].x).to.be.closeTo(1.75, 1e-8);
    const roundTrip = parser.parse(parser.serialize(crystal));
    expect(roundTrip.unitCell?.a).to.be.closeTo(7, 1e-8);
    expect(roundTrip.atoms[0].x).to.be.closeTo(1.75, 1e-8);
  });

  it('distinguishes an omitted cell unit from explicit alat', () => {
    const unscaled = parser.parse(input('', ''));
    expect(unscaled.unitCell?.a).to.be.closeTo(2 * BOHR_TO_ANGSTROM, 1e-8);
    expect(unscaled.atoms[0].x).to.be.closeTo(BOHR_TO_ANGSTROM, 1e-8);
    const scaled = parser.parse(input('celldm(1)=5', ''));
    expect(scaled.unitCell?.a).to.be.closeTo(10 * BOHR_TO_ANGSTROM, 1e-8);
    expect(() => parser.parse(input('', 'alat'))).to.throw(/requires celldm/);
  });

  it('rejects conflicting scales on explicit length cards', () => {
    expect(() => parser.parse(input('A=3', 'bohr'))).to.throw(/specified twice/);
    expect(() => parser.parse(input('celldm(1)=5', 'angstrom'))).to.throw(/specified twice/);
  });

  it('guards symmetry-reduced and unknown positions against silent misinterpretation', () => {
    expect(() => parser.parse(input('', 'angstrom', '(crystal_sg)'))).to.throw(/symmetry expansion/);
    expect(() => parser.parse(input('', 'angstrom', 'fractional'))).to.throw(/unknown ATOMIC_POSITIONS/);
  });
});
