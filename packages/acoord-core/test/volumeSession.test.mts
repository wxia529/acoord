import { expect } from 'chai';
import { describe, it } from 'mocha';
import { VolumeSession } from '../src/volume/session.js';
import { parseVolume } from '../src/volume/formats.js';
import { parseMrc } from '../src/volume/mrc.js';
import type { WireVolumeOptions } from '../src/shared/protocol.js';

const options: WireVolumeOptions = {
  view: 'surface',
  operation: 'source',
  positive: true,
  negative: true,
  levels: [0.5],
  repeats: [1, 1, 1],
  bohr: false,
  channel: 0,
  secondary: 0,
  hkl: [0, 0, 1],
  offset: 0.5,
  axis: 2,
  window: 1,
};
const charge = 'H\n1\n2 0 0\n0 2 0\n0 0 2\nH\n1\nDirect\n0 0 0\n\n2 2 2\n-8 8 8 8 8 -8 -8 -8\n';
function open(session: VolumeSession, second = false, name = 'CHGCAR', source = charge) {
  return session.handle({
    command: 'openGrid',
    second,
    name,
    data: new TextEncoder().encode(source).buffer,
  });
}
describe('Volume panel dispatch', () => {
  it('preserves the last valid grid across invalid input, supports signed meshes, mapping and plots', () => {
    const session = new VolumeSession();
    const draw = (changes: Partial<WireVolumeOptions> = {}) =>
      session.handle({
        command: 'drawGrid',
        options: { ...options, ...changes },
      });
    expect(draw().command).to.equal('gridError');
    expect(open(session).command).to.equal('gridReady');
    expect(open(session, false, 'bad.cube', 'malformed').command).to.equal('gridError');
    const mesh = draw();
    expect(mesh.command).to.equal('gridView');
    if (mesh.command === 'gridView') expect(mesh.meshes.map((m) => m.negative)).to.deep.equal([false, true]);
    expect(draw({ operation: 'map' }).command).to.equal('gridError');
    open(session, true, 'LOCPOT');
    const mapped = draw({ operation: 'map' });
    expect(mapped.command).to.equal('gridView');
    if (mapped.command === 'gridView')
      expect(mapped.meshes[0].colors?.length).to.equal(mapped.meshes[0].positions.length);
    expect(draw({ operation: 'subtract' }).command).to.equal('gridError');
    expect(draw({ view: 'average' })).to.have.deep.property('average', [
      [0, 0.5, 0.5],
      [1, -0.5, -0.5],
    ]);
    expect(draw({ view: 'slice' })).to.have.property('slice');
    expect(draw({ view: 'volume' })).to.have.property('volume');
    const invalid = {
      repeats: [0, 0, 0] as [number, number, number],
      levels: [NaN],
    };
    expect(draw({ ...invalid, view: 'average' })).to.have.property('average');
    expect(draw({ view: 'average', window: 0 }).command).to.equal('gridError');
    expect(draw({ view: 'volume', repeats: invalid.repeats })).to.have.property('volume');
    expect(draw({ view: 'slice', repeats: invalid.repeats })).to.have.property('slice');
    expect(draw({ positive: false, negative: false }).command).to.equal('gridError');
    expect(draw({ levels: [NaN] }).command).to.equal('gridError');
    expect(draw({ repeats: [1, 1, 50] }).command).to.equal('gridError');
    expect(draw({ bohr: true, levels: [0.5 * 0.529177210903 ** 3] })).to.deep.equal(mesh);
  });
  it('exports resized or subtracted fields and restores periodicity and units', () => {
    const session = new VolumeSession();
    open(session);
    open(session, true);
    for (const format of ['cube', 'xsf', 'dx'] as const) {
      for (const operation of ['resize', 'subtract'] as const) {
        const file = session.handle({
          command: 'exportGrid',
          options: { ...options, operation, shape: [4, 4, 4] },
          format,
        });
        expect(file.command).to.equal('gridFile');
        if (file.command !== 'gridFile') continue;
        const field = parseVolume(file.text, file.name);
        expect(field.periodic).to.deep.equal([true, true, true]);
        expect(field.channels[0].unit).to.equal('e/angstrom^3');
        if (operation === 'resize') expect(field.shape).to.deep.equal([4, 4, 4]);
        else expect(field.channels[0].values.every((v) => v === 0)).to.equal(true);
      }
    }
  });
  for (const le of [true, false])
    it('reads MRC with axis permutation, extended header and endian ' + le, () => {
      const data = new ArrayBuffer(1024 + 16 + 32);
      const v = new DataView(data);
      v.setUint32(208, 0x4d415020);
      v.setUint8(212, le ? 0x44 : 0x11);
      [2, 2, 2, 2, 1, 0, 0, 2, 2, 2, 4, 6, 8, 90, 90, 90, 2, 1, 3, 0, 0, 0, 1, 16].forEach((n, i) => {
        if (i >= 10 && i < 16) v.setFloat32(4 * i, n, le);
        else v.setInt32(4 * i, n, le);
      });
      v.setFloat32(1040, 3.25, le);
      const field = parseMrc(data);
      expect(field.origin[1]).to.equal(3);
      expect(field.channels[0].values[0]).to.equal(3.25);
      expect(() => parseMrc(data.slice(0, 1060))).to.throw('truncated');
    });
});
