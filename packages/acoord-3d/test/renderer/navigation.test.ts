import { expect } from 'chai';
import { describe, it } from 'mocha';
import * as THREE from 'three';
import { focalPoint, navigateSixAxes, orient, shiftView, ViewHistory, zoomAt } from '../../src/renderer/cameraMotion.js';
import { decodeSpaceReport } from '../../src/renderer/spaceMouse.js';
import type { RendererApi } from '../../src/renderer/types.js';

function scene(perspective = false) {
  const camera = perspective ? new THREE.PerspectiveCamera(60, 2, 0.1, 100)
    : new THREE.OrthographicCamera(-10, 10, 5, -5, 0.1, 100);
  camera.position.z = 20;
  camera.updateMatrixWorld();
  const target = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const mouse = new THREE.Vector2();
  const renderer = {
    getCamera: () => camera, getCameraTarget: () => target,
    getDisplayStore: () => ({}), getRaycaster: () => raycaster, getMouse: () => mouse,
    markDirty: () => {}, setProjectionMode: () => {},
  } as unknown as RendererApi;
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => new window.DOMRect(10, 20, 800, 400);
  return { camera, target, renderer, canvas };
}

describe('Camera navigation', () => {
  for (const perspective of [false, true]) {
    it('preserves the cursor anchor for ' + (perspective ? 'perspective' : 'orthographic') + ' zoom', () => {
      const { camera, renderer, canvas } = scene(perspective);
      const point = focalPoint(renderer, canvas, 635, 175);
      zoomAt(renderer, canvas, 635, 175, 2);
      expect(camera.zoom).to.equal(2);
      expect(point?.distanceTo(focalPoint(renderer, canvas, 635, 175) ?? new THREE.Vector3())).to.be.lessThan(1e-8);
      zoomAt(renderer, canvas, 635, 175, NaN);
      expect(camera.zoom).to.equal(2);
    });
  }

  it('supports undo, redo and branching without moving the document', () => {
    const { renderer, camera, target } = scene();
    const history = new ViewHistory(renderer, () => {});
    history.record();
    shiftView(renderer, new THREE.Vector3(2, 5, -1));
    history.record();
    orient(renderer, new THREE.Vector3(1, 1, 1));
    history.step(-1);
    expect(camera.position.toArray()).to.deep.equal([2, 5, 19]);
    expect(target.toArray()).to.deep.equal([2, 5, -1]);
    history.step(-1);
    expect(target.toArray()).to.deep.equal([0, 0, 0]);
    history.step(1);
    expect(target.x).to.equal(2);
    orient(renderer, new THREE.Vector3(0, 1, 0));
    history.record();
    history.step(1);
    expect(camera.position.toArray()).to.deep.equal([2, 25, -1]);
    history.dispose();
  });

  it('decodes composite and split SpaceMouse reports with signed little-endian values', () => {
    const idle = [0, 0, 0, 0, 0, 0];
    const data = new DataView(new ArrayBuffer(12));
    [350, -175, 0, 35, -350, 70].forEach((value, i) => data.setInt16(i * 2, value, true));
    const translation = decodeSpaceReport(1, new DataView(data.buffer, 0, 6), idle);
    const both = decodeSpaceReport(2, new DataView(data.buffer, 6, 6), translation ?? idle);
    expect(both).to.deep.equal([1, -0.5, 0, 0.1, -1, 0.2]);
    expect(decodeSpaceReport(1, data, idle)).to.deep.equal(both);
    expect(decodeSpaceReport(3, data, idle)).to.equal(null);
    expect(decodeSpaceReport(2, new DataView(data.buffer, 0, 4), idle)).to.equal(null);
    expect(idle.every(value => value === 0)).to.equal(true);
  });

  it('filters controller noise, zooms and orbits around a translated center', () => {
    const { camera, target, renderer } = scene();
    navigateSixAxes(renderer, [0, 0.001, 0, 0, 0, 0], 0.03, 1);
    navigateSixAxes(renderer, [0, 1, 0, NaN, 0, 0], 0.03, 1);
    expect(camera.zoom).to.equal(1);
    navigateSixAxes(renderer, [1, -1, 0, 1, 0, 0], 0.03, 1);
    expect(target.x).to.be.lessThan(0);
    expect(camera.zoom).to.be.greaterThan(1);
    expect(camera.position.y).to.be.lessThan(0);
    expect(camera.position.distanceTo(target)).to.be.closeTo(20, 1e-7);
  });
});
