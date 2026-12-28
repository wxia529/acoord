import { expect } from 'chai';
import { describe, it } from 'mocha';
import { parseAdditional } from '../src/volume/additional.js';

describe('additional volumetric formats', () => {
  it('decodes one-based CASTEP grid indices and header units', () => {
    const header = [
      'BEGIN header',
      'Real Lattice(A) Lattice parameters(A) Cell Angles',
      '2 0 0 a = 2',
      '0 2 0 b = 2',
      '0 0 2 c = 2',
      '1 ! nspins',
      '2 2 2 ! fine FFT grid along <a,b,c>',
      'END header: data is "<a b c> V" in units of eV',
    ];
    const rows = Array.from({ length: 8 }, (_, i) =>
      [1 + (i % 2), 1 + ((i >> 1) % 2), 1 + (i >> 2), i].join(' '),
    ).reverse();
    const data = new TextEncoder().encode([...header, ...rows].join('\n')).buffer;
    const grid = parseAdditional(data, 'sample.pot_fmt');
    expect(grid?.channels[0].unit).to.equal('eV');
    expect(Array.from(grid?.channels[0].values ?? [])).to.deep.equal([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(() => parseAdditional(data.slice(0, -8), 'sample.den_fmt')).to.throw();
  });

  it('transposes ULM density and handles ASE cell lists', () => {
    const metadata = new TextEncoder().encode(
      JSON.stringify({
        'atoms.': {
          cell: [
            [2, 0, 0],
            [0, 2, 0],
            [0, 0, 2],
          ],
          pbc: [true, true, true],
        },
        'density.': { 'density.': { ndarray: [[1, 2, 2, 2], 'float64', 56] } },
      }),
    );
    const data = new ArrayBuffer(128 + metadata.length);
    const view = new DataView(data);
    new Uint8Array(data).set(new TextEncoder().encode('- of Ulm'));
    [3, 1, 48, 120].forEach((v, i) => view.setBigInt64(24 + 8 * i, BigInt(v), true));
    for (let i = 0; i < 8; i++) {
      view.setFloat64(56 + i * 8, i, true);
    }
    view.setBigInt64(120, BigInt(metadata.length), true);
    new Uint8Array(data, 128).set(metadata);
    const grid = parseAdditional(data, 'sample.gpw');
    expect(Array.from(grid?.channels[0].values ?? [])).to.deep.equal([0, 4, 2, 6, 1, 5, 3, 7]);
    expect(grid?.steps[1]).to.deep.equal([0, 1, 0]);
    expect(() => parseAdditional(data.slice(0, -1), 'sample.gpw')).to.throw();
  });

  it('reads a SciPy-generated NetCDF 64-bit offset ETSF lattice', () => {
    const fixture = [
      'Q0RGAgAAAAAAAAAKAAAABAAAAAFkAAAAAAAAAwAAAB1udW1iZXJfb2ZfZ3JpZF9wb2ludHNfdmVjdG9yMwAAAAAAAA',
      'IAAAAdbnVtYmVyX29mX2dyaWRfcG9pbnRzX3ZlY3RvcjIAAAAAAAACAAAAHW51bWJlcl9vZl9ncmlkX3BvaW50c192',
      'ZWN0b3IxAAAAAAAAAgAAAAAAAAAAAAAACwAAAAIAAAARcHJpbWl0aXZlX3ZlY3RvcnMAAAAAAAACAAAAAAAAAAAAAA',
      'AAAAAAAAAAAAYAAABIAAAAAAAAATQAAAAHZGVuc2l0eQAAAAADAAAAAQAAAAIAAAADAAAADAAAAAEAAAAFdW5pdHMA',
      'AAAAAAACAAAADGF0b21pYyB1bml0cwAAAAYAAABAAAAAAAAAAXxAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'AAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAD/wAAAAAAAAQAAAAAAAAABA',
      'CAAAAAAAAEAQAAAAAAAAQBQAAAAAAABAGAAAAAAAAEAcAAAAAAAA',
    ].join('');
    const data = Uint8Array.from(Buffer.from(fixture, 'base64')).buffer;
    const grid = parseAdditional(data, 'test_DEN.nc');
    expect(grid?.steps[0][0]).to.be.closeTo(0.529177, 1e-6);
    expect(Array.from(grid?.channels[0].values ?? [])).to.deep.equal([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(() => parseAdditional(data.slice(0, -1), 'test_DEN.nc')).to.throw();
  });
});
