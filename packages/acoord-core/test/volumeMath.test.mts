import { expect } from 'chai';
import { describe, it } from 'mocha';
import type { VolumeData } from '../src/volume/types.js';
import {
  combineVolumes,
  extractIsosurface,
  macroscopicAverage,
  millerSlice,
  planarAverage,
  resampleVolume,
  sampleVolume,
} from '../src/volume/math.js';

const grid: VolumeData = {
  shape: [3, 3, 3],
  origin: [0, 0, 0],
  steps: [
    [1, 0, 0],
    [0.5, 1, 0],
    [0, 0, 1],
  ],
  periodic: [false, false, false],
  format: 'test',
  atoms: [],
  channels: [{ name: 'x', unit: 'V', values: Float32Array.from({ length: 27 }, (_, i) => (i % 3) - 1) }],
};

describe('volume math', () => {
  it('maps a signed lobe on a skew grid and orients its normals', () => {
    for (const level of [-0.5, 0.5]) {
      const mesh = extractIsosurface(grid, level, { potential: grid });
      expect(mesh.indices.length).to.be.greaterThan(0);
      expect(mesh.values?.length).to.equal(mesh.positions.length / 3);
      mesh.values?.forEach((v) => expect(v).to.be.closeTo(level, 1e-6));
      expect(mesh.normals[0]).to.be.closeTo(-Math.sign(level) / Math.sqrt(1.25), 1e-6);
    }
    expect(extractIsosurface(grid, 2).indices.length).to.equal(0);
  });

  it('orients two-point periodic planes and shares vertices across slabs', () => {
    const periodic: VolumeData = {
      ...grid,
      shape: [2, 3, 3],
      periodic: [true, false, false],
      steps: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      channels: [{ name: 'density', unit: 'e', values: Float32Array.from({ length: 18 }, (_, i) => i % 2) }],
    };
    const mesh = extractIsosurface(periodic, 0.5);
    expect(mesh.positions.length / 3).to.equal(2 * 5 * 5);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      expect(mesh.normals[i]).to.equal(mesh.positions[i] < 1 ? -1 : 1);
    }
  });

  it('closes and tiles periodic voxels', () => {
    const periodic: VolumeData = { ...grid, periodic: [true, false, false] };
    expect(sampleVolume(periodic, [-0.5, 0, 0])).to.equal(0);
    const mesh = extractIsosurface(periodic, 0.5, { repeats: [2, 1, 1] });
    expect(Math.max(...mesh.positions)).to.be.closeTo(6.25, 1e-6);
    expect(() => extractIsosurface(grid, 0, { repeats: [2, 1, 1] })).to.throw();
  });

  it('samples oblique planes and emits world contour pairs', () => {
    const slice = millerSlice(grid, [1, 1, 1], 1.5, 31, [0.2]);
    expect(slice.mask.some(Boolean)).to.equal(true);
    const segments = slice.contours[0].segments;
    expect(segments.length % 6).to.equal(0);
    for (let i = 0; i < segments.length; i += 3) {
      expect(segments[i] + 0.5 * segments[i + 1] + segments[i + 2]).to.be.closeTo(3, 1e-5);
      expect(segments[i] - 0.5 * segments[i + 1]).to.be.closeTo(1.2, 1e-5);
    }
    expect(() => millerSlice(grid, [0, 0, 0], 0)).to.throw();
  });

  it('aligns different lattices before arithmetic and rejects extrapolation', () => {
    const target: VolumeData = { ...grid, shape: [2, 2, 2], origin: [0.5, 0, 0] };
    const aligned = resampleVolume(grid, target);
    expect(aligned.channels[0].values[0]).to.equal(-0.5);
    expect(combineVolumes(aligned, grid, 'subtract').channels[0].values.every((v) => v === 0)).to.equal(true);
    expect(combineVolumes(aligned, grid, 'add').channels[0].values[0]).to.equal(-1);
    expect(() => resampleVolume(aligned, grid)).to.throw();
  });

  it('averages planar samples and wraps or clips a moving window', () => {
    expect([...planarAverage(grid, 0)]).to.deep.equal([-1, 0, 1]);
    expect([...planarAverage(grid, 1)]).to.deep.equal([0, 0, 0]);
    expect([...macroscopicAverage([0, 3, 6], 3)]).to.deep.equal([3, 3, 3]);
    expect([...macroscopicAverage([0, 3, 6], 3, false)]).to.deep.equal([1.5, 3, 4.5]);
    expect(() => macroscopicAverage([], 0)).to.throw();
  });
});
