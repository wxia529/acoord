import { describe, it } from 'mocha';
import { expect } from 'chai';
import { parseVolume, serializeVolume } from '../src/volume/formats.js';

const header = `Fe
2
1 0 0
0.5 1 0
0 0 1
Fe
1
Selective dynamics
Direct
0.5 0.5 0 T F T

`;
const grid = '2 1 2\n8 16 24 32\n';
const spin = 'augmentation occupancies 1 3\n1 2\n3\n2 1 2\n-8 0 8 16\n';
const cube = `test
orbitals
-1 1 2 3
-2 1 0 0
-1 0 1 0
-2 0 0 1
8 0 1 2 3
2 7
9
1 -1 3 -3 2 -2 4 -4`;
const xsf = `BEGIN_DATAGRID_3D_up
2 1 2
1 2 3
1 0 0
0 1 0
0 0 1
1 2 3 4
END_DATAGRID_3D`;

describe('Volume formats', () => {
  it('reads VASP charge and magnetization across augmentation records', () => {
    const data = parseVolume(header + grid + spin, 'CHGCAR');
    expect(data.atoms).to.deep.equal([{ element: 'Fe', position: [1.5, 1, 0] }]);
    expect(data.steps[1]).to.deep.equal([1, 2, 0]);
    expect([...data.channels[0].values]).to.deep.equal([1, 2, 3, 4]);
    expect([...data.channels[1].values]).to.deep.equal([-1, 0, 1, 2]);
    expect(data.channels[1].name).to.equal('Magnetization');
    expect(parseVolume(header + grid + spin.repeat(3), 'CHGCAR').channels.map((c) => c.name)).to.deep.equal([
      'Charge density',
      'Magnetization X',
      'Magnetization Y',
      'Magnetization Z',
    ]);
  });

  for (const file of [
    'PARCHG.0001',
    'CHG',
    'AECCAR0',
    'AECCAR2',
    'DELTA_CHG',
    'LOCPOT',
    'ELFCAR',
    'unknown.vasp',
  ]) {
    it('reads ' + file + ' with quantity-specific scaling', () => {
      const field = parseVolume(header.replace('2\n', '-8\n') + grid, file).channels[0];
      const unit =
        file === 'LOCPOT' ? 'eV' : file === 'ELFCAR' ? '1' : file === 'unknown.vasp' ? '' : 'e/angstrom^3';
      expect(field.unit).to.equal(unit);
      expect(field.values[0]).to.equal(unit === 'e/angstrom^3' ? 1 : 8);
    });
  }

  it('deinterleaves Cube orbital IDs and NVAL fields', () => {
    for (const input of [cube, cube.replace('-1 1 2 3', '1 1 2 3 2').replace('2 7\n9\n', '')]) {
      const data = parseVolume(input, 'density.cube');
      expect(data.origin).to.deep.equal([1, 2, 3]);
      expect(data.atoms[0].element).to.equal('O');
      expect([...data.channels[1].values]).to.deep.equal([-1, -2, -3, -4]);
      expect(data.channels[0].unit).to.equal('');
    }
  });

  it('loads matching XSF fields in column-major order', () => {
    const data = parseVolume('ATOMS\nO 0 0 0\n' + xsf + '\n' + xsf.replace('_up', '_down'), 'a.xsf');
    expect(data.channels.map((c) => c.name)).to.deep.equal(['up', 'down']);
    expect([...data.channels[0].values]).to.deep.equal([1, 2, 3, 4]);
    expect(data.atoms[0].element).to.equal('O');
  });

  for (const format of ['cube', 'xsf', 'dx'] as const) {
    it('round trips ' + format + ' with a selected channel and skew axes', () => {
      const input = parseVolume(header + grid + spin, 'CHGCAR');
      input.origin = [1, 2, 3];
      const data = parseVolume(serializeVolume(input, format, 1), 'out.' + format);
      expect(data.shape).to.deep.equal(input.shape);
      expect(data.channels[0].values).to.deep.equal(input.channels[1].values);
      expect(data.channels[0].unit).to.equal('e/angstrom^3');
      data.steps.flat().forEach((v, i) => expect(v).to.be.closeTo(input.steps.flat()[i], 1e-6));
      data.origin.forEach((v, i) => expect(v).to.be.closeTo(input.origin[i], 1e-6));
      if (format !== 'dx') expect(data.atoms[0].element).to.equal('Fe');
    });
    it('rejects empty and malformed ' + format, () => {
      expect(() => parseVolume('', 'out.' + format)).to.throw();
      const input = serializeVolume(parseVolume(header + grid, 'CHGCAR'), format);
      expect(() =>
        parseVolume(
          input
            .replace('1 3 2 4', '1 NaN 2 4')
            .replace('1 2 3 4', '1 NaN 3 4')
            .replace('1 3 2\n4', '1 NaN 2\n4'),
          'out.' + format,
        ),
      ).to.throw();
    });
  }
  it('rejects invalid VASP grids', () => {
    for (const input of [
      '',
      header,
      header + grid.slice(0, -4),
      header + grid + '1 2 1',
      header + '999999999 1 1',
    ]) {
      expect(() => parseVolume(input, 'CHGCAR')).to.throw();
    }
  });
});

describe('Large volume input', () => {
  it('preserves tokens across UTF-8 decoder blocks', () => {
    const prefix = 'H\n1\n2 0 0\n0 2 0\n0 0 2\nH\n1\nDirect\n0 0 0\n2 2 2\n';
    const input = prefix.padEnd(1024 * 1024 - 2, ' ') + '8E+0 0 0 0 0 0 0 0';
    expect(parseVolume(new TextEncoder().encode(input), 'CHGCAR').channels[0].values[0]).to.equal(1);
  });
});
