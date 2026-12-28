import { describe, it } from 'mocha';
import { expect } from 'chai';
import { parseNative } from '../src/volume/native.js';
import { BOHR_TO_ANGSTROM } from '../src/utils/constants.js';

function density(little: boolean): ArrayBuffer {
  const data = new ArrayBuffer(104 + 4 * 16);
  const view = new DataView(data);
  let offset = 0;
  const int = (value: number): void => {
    view.setInt32(offset, value, little);
    offset += 4;
  };
  int(72);
  for (const value of [2, 1, 0, 0, 4, 0, 0, 0, 1]) {
    view.setFloat64(offset, value, little);
    offset += 8;
  }
  [72, 16, 2, 2, 1, 2, 16].forEach(int);
  for (let i = 0; i < 4; i++) {
    int(8);
    view.setFloat32(offset, i * 2 + 1, little);
    view.setFloat32(offset + 4, i * 2 + 2, little);
    offset += 8;
    int(8);
  }
  return data;
}

const plot = `QE
3 3 2 2 2 2 1 1
0 2 0 0 0 0 0
1 0 0
0.5 1 0
0 0 1
1 2 3 0
1 O 6.0
1 1 0 0 1
1D0 2 0 3 4 0 0 0 0
5 6 0 7 8 0 0 0 0
`;

describe('Native volume readers', () => {
  for (const little of [true, false]) {
    it('reads spin records with little endian ' + little, () => {
      const data = parseNative(density(little), 'system.RHO');
      expect(data?.shape).to.deep.equal([2, 2, 1]);
      expect(data?.steps[0]).to.deep.equal([BOHR_TO_ANGSTROM, BOHR_TO_ANGSTROM / 2, 0]);
      expect(data?.channels.length).to.equal(2);
      expect(data?.channels[1].values[2]).to.be.closeTo(7 / BOHR_TO_ANGSTROM ** 3, 1e-5);
    });
  }
  it('checks SIESTA record boundaries', () => {
    const bad = density(true);
    new DataView(bad).setInt32(116, 12, true);
    expect(() => parseNative(bad, 'a.rho')).to.throw(/record/);
    expect(() => parseNative(bad.slice(0, -1), 'a.rho')).to.throw(/size/);
  });
  const read = (input: string) => parseNative(new TextEncoder().encode(input).buffer, 'calc.pp');
  it('removes QE padding, converts density and scales atomic positions', () => {
    const data = read(plot);
    expect(data?.atoms[0]).to.deep.equal({ element: 'O', position: [BOHR_TO_ANGSTROM * 2, 0, 0] });
    expect(data?.steps[1]).to.deep.equal([BOHR_TO_ANGSTROM / 2, BOHR_TO_ANGSTROM, 0]);
    expect(data?.channels[0].unit).to.equal('e/angstrom^3');
    data?.channels[0].values.forEach((value, i) =>
      expect(value).to.be.closeTo((i + 1) / BOHR_TO_ANGSTROM ** 3, 1e-5),
    );
  });
  it('retains potential in Ry for a cubic lattice', () => {
    const data = read(
      plot.replace('0 2 0 0 0 0 0\n1 0 0\n0.5 1 0\n0 0 1\n1 2 3 0', '1 2 0 0 0 0 0\n1 2 3 1'),
    );
    expect(data?.channels[0].unit).to.equal('Ry');
    expect(data?.channels[0].values[7]).to.equal(8);
  });
  it('rejects malformed QE files and defers other formats', () => {
    for (const bad of [plot.slice(0, -4), plot.replace('3 3 2', '1 3 2'), plot.replace('1D0', 'NaN')]) {
      expect(() => read(bad)).to.throw();
    }
    expect(parseNative(new ArrayBuffer(0), 'a.cube')).to.equal(undefined);
  });
});
