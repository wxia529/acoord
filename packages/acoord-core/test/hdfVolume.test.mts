import { inflateSync } from 'node:zlib';
import { describe, it } from 'mocha';
import { expect } from 'chai';
import { parseHdf } from '../src/volume/hdf.js';

// Tiny h5py files compressed for inline use. The ACoord grid has shape (2,2,3),
// chunks=True, identity steps, Boolean periodic axes, UTF-8 unit and arange(12).
const fixtures = {
  test: 'eNrtmDFPwkAUx9+1BStiLNEEdLEJiXGTgcENiBQZiBDRxBEiRLsAAUzcZDHRb+Do6O7iaHTxIzj6EfwGeMe9g5YAGp2I75e+vLy73rvX5l2Tf2/z2dxyaCMEAtMEAyzw0kdKcX+s5ivoGfob9A+aGmeDuRiORzD/+H1Hh44j7u6PofZJGNKbQPxH8k6mJPwJxqpL3zT/fbVqt+rtx/wf92UQkrmYinel1+WA2l55fSweH9f5SRArI/YmyJa2IWpC9ArnA7zDxbyma0z2uy3XacZlYJRSw5QGDN+HfCNPERmfY71hSGPdAVjj2S4ablfE64wNVljDRzN95zgoKlv1n21B+aCYFSdanUNbp978DeJ7xyZ87xI/XG/H/fG0fjPoVRMEQRAEQRDE3BOGO9RmQa7rtqHTrbc6A12ZQm2WhuQSJPsoBJiUkx4dOtlLPlOzd/9+PoxKncECry8GzbZ75jZm1MfYjHomPX8F8y/CFs/fqrfdZs09VfMxTepWyxzp21ymUHYG2uvYUcJ22r4MV+3vFQvM88PBq48F9Z3X65fHUV3vK9SbBEEQBEEQBEEQBDGf9MT/jjS/uPW43XN75vbBDTIAFjebWyLzBWbAZWA=',
  wave: 'eNrr9HBx4+WS4mIAAQ4OBhYGAQZk8B8KJgih8mHyCVCaEUp3QOkVTDBxRrCcBFRcEGo+urqQIFdXkOr/aADuEKizOBhGwUgEHq6OASA6AjU5MJxgQlWXnJFYlJ6KSI8eFNrLyMAKMYsRxoeYyMgCEYBZj04z4xBHl2cG5gyQSYIK9tC07cBgws1g8h+qgBUoCpJnYmJihKR/SE5iZoRlhQNoLo6gaTzgys8RLBB+BRtx+dlDcDQ/j+ZnzPw8g422+XkU4AMf7KEMB2juhNICUFoESktAaRkorQCllaC0CpRWg9IaUFoLSutAaT0obQClDaG0EZQ2htImUNoUSptBaXOH0TgbBaNgFIyCUTAKSAfBfv4uoBY9rB1uwILan0dv148C4sJRgXk0TMgBAGGgVJU=',
  out: 'eNrr9HBx4+WS4mIAAQ4OBhYGAQZk8B8KOMRR+TD5BCjNCKU7oPQKJpg4I1hOAiouCDUfXV1IkKsrSPV/NAB3CNRZHAyjYCQCD1fHABAdAeXD0tMJJlR1mXklqUW5qSmZiSWpyOnSgUx7GRlYIWYwwvgQmxkZIQIw62E0M1AeJCOoYA9Nqw4MJtwMJv+ZIfKsQFGQPBMTEyMkPUPMY2aEJW0BNBd0DKp4wJWfI1gg/Ao24vJzhvBofh7Nz5j5eQYbWn7Oz4tPqcxLzM1MLqZOfsaefj0Eoe5gx+4+BShtwY5qXnFyYg6ooMlJLCnJTE6NL0tNLskvKoa702JIxMYHe9RghfMJqScgz0EomiiVHwWjYBSMglEwCkYBGSDYz98F1CKCtcMNWFD78+jt+lGAHRDq72wQGe3vjOYzRD77wIaaz9D7H6MAXzgywUdJfojiVw8LbwXm0bBD7Qejj2tBeqqMzKjjWsxoNC5x8se9BKBRNAHNhRl0DQ8AuC55LQ==',
  final:
    'eNrtWE9LwzAUT9r9KRNhw4llCBYR8bjDDrutwiY9qaiH3dwYhRXKKmsUjx715tGP4NGP4UfwY+zobbbLyzRhs2MbONn7XX59eY8kJC9N3u/JqZ9s5ko5EsMwSIrkyU8MAd092Rb+FjAFfgR+1UQ7HflMaC9A/2rc1UWjEUcPFYwnAtMyCGId4TSOz2NuyulA3jU5ru+Gtz4Lx/noLDguJWneFxU2z2RKeYMYXrAe+WNPwapBrtqkskEqQ53701Fr7Nc0jfJ85v3pVKR2XpnB40rtw7Tz3Exx+z4z23nubnE2MbXxPEc4An7JyHE3QegxL+iFY5u5Pea1feXeKS+Yv04B8jE7eX4WcDUr9xd22r4bsd9mzOu413duhwX97/9P9V/sxqAGH7ZiJ8Un+A07YeBF/QgEAoFAIObA5elZPX4Ribq6nJLfVeq7HjEZSfXOWxH1Czxn2nj/Bxn5nKn1h6hPTFOOs8FuldZ7HYVK8rn9e7xYb0vHHJTrYFXX4pUq1WVdS1d4Wvv8ulcetuhZmWF3JddDm7Ie2tLWwwClvfXH6zFZJ1H/P0n33kcJ7711xjTd/kG5v1jARpresnR79V1r7OBeIBCIWaDq4ULHzgMXgU3gXWALeB/4APjQ/gKf9J0G',
  large:
    'eNrr9HBx4+WS4mIAAQ4OBhYGAQZk8B8KKlhR+TD5BCjNCKU7oPQKJpg4I1hOAiouCDUfXV1IkKsrSPV/NACzx4AFQnMwjIKRCDxcHQNAdASUD0ulJ5hQ1aUkliQip0cPCu1lZGCFmMUI41tAaGZG1ARJJM0MzAkgnYIK8gyQJK3AIM7BIF4PVcYKVAiSZ2JmYoRoU4DoY2KBZQmQgAMUsyBcmkCXeAj283cB5WiYtxSYR9MmOQAAsTA3GA==',
};

function read(name: keyof typeof fixtures): ArrayBuffer {
  return Uint8Array.from(inflateSync(Buffer.from(fixtures[name], 'base64'))).buffer;
}

describe('HDF5 volume', () => {
  it('transposes ACoord x,y,z arrays while retaining metadata', () => {
    const data = parseHdf(read('test'), 'a.hdf5');
    expect(data?.shape).to.deep.equal([2, 2, 3]);
    expect(data?.periodic).to.deep.equal([true, false, true]);
    expect(data?.channels[0].unit).to.equal('e/Å³');
    expect(Array.from(data?.channels[0].values ?? [])).to.deep.equal([0, 6, 3, 9, 1, 7, 4, 10, 2, 8, 5, 11]);
  });
  it('reads component,z,y,x VASP grids with the final scaled lattice from vaspout', () => {
    const data = parseHdf(read('wave'), 'vaspwave.h5', read('out'));
    expect(data?.shape).to.deep.equal([3, 2, 2]);
    expect(data?.steps).to.deep.equal([
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ]);
    expect(data?.channels[1].values[1]).to.be.closeTo(13 / 96, 1e-6);
    expect(() => parseHdf(read('wave'), 'vaspwave.h5')).to.throw(/requires vaspout/);
  });
  it('retains VASP potential values in eV with results/positions lattice', () => {
    const data = parseHdf(read('final'), 'vaspout.h5');
    expect(data?.channels[0].unit).to.equal('eV');
    expect(data?.channels[0].values[11]).to.equal(11);
  });
  it('rejects invalid and oversized arrays before sample allocation', () => {
    expect(() => parseHdf(read('large'), 'large.h5')).to.throw(/samples/);
    expect(() => parseHdf(new ArrayBuffer(4), 'bad.h5')).to.throw(/HDF5/);
    expect(parseHdf(new ArrayBuffer(4), 'other.dx')).to.equal(undefined);
  });
});
