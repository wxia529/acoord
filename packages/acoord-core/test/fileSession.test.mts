import { describe, it } from 'mocha';
import { expect } from 'chai';
import { groupInputs, isField } from '../src/io/fileSession.js';
import { VolumeSession } from '../src/volume/session.js';
import type { WireVolumeOptions } from '../src/shared/protocol.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const cube =
  'H2\nexample\n2 0 0 0\n-2 1 0 0\n-2 0 1 0\n-2 0 0 1\n1 0 0 0 0\n1 0 0.65 0 0\n-2 1 0 1 1 0 2 1\n';
const options: WireVolumeOptions = {
  channel: 0,
  secondary: 0,
  levels: [0.1],
  positive: true,
  negative: true,
  repeats: [1, 1, 1],
  bohr: false,
  operation: 'source',
  view: 'surface',
  hkl: [0, 0, 1],
  axis: 2,
  window: 1,
  offset: 0,
};

describe('Open file routing and transient fields', () => {
  it('separates field headers from ordinary structures', () => {
    const cell = 'H\n1\n4 0 0\n0 4 0\n0 0 4\nH\n1\nDirect\n0 0 0\n';
    expect(isField('POSCAR', bytes(cell))).to.equal(false);
    expect(isField('renamed', bytes(cell + '\n2 2 2\n1 0 1 0\n'))).to.equal(true);
    expect(isField('m.xsf', bytes('CRYSTAL\nPRIMVEC'))).to.equal(false);
    expect(isField('m.xsf', bytes('CRYSTAL\nBEGIN_BLOCK_DATAGRID_3D'))).to.equal(true);
    expect(isField('field', bytes(cube))).to.equal(true);
    expect(isField('m.xyz', bytes('5\nabc\n1 2 3 4\n1 4 5 6\n1 1 2 3\n1 2 1 1\n1 0 1 1'))).to.equal(false);
    expect(isField('FIELD.MRC', new Uint8Array([255]))).to.equal(true);
  });
  it('keeps unrelated files when pairing VASP inputs', () => {
    expect(groupInputs(['vaspout.h5', 'a.xyz', 'vaspwave.h5'], (x) => x)).to.deep.equal([
      ['a.xyz'],
      ['vaspwave.h5', 'vaspout.h5'],
    ]);
  });
  it('suggests levels, builds visible bonds, and exports geometry after a failed replacement', () => {
    const session = new VolumeSession();
    const open = (s: string) =>
      session.handle({ command: 'openGrid', second: false, name: 'renamed', data: bytes(s).buffer });
    const ready = open(cube);
    expect(ready.command).to.equal('gridReady');
    if (ready.command === 'gridReady') expect(ready.channels[0]).to.include({ suggested: 0.2, signed: true });
    expect(open('broken').command).to.equal('gridError');
    const view = session.handle({ command: 'drawGrid', options });
    expect(view.command).to.equal('gridView');
    if (view.command === 'gridView') expect(view.bonds).to.have.length(1);
    const result = session.handle({ command: 'exportGrid', format: 'xyz', options });
    expect(result.command).to.equal('gridFile');
    if (result.command === 'gridFile') expect(result.text).to.contain('H 0.65 0 0');
  });
});
