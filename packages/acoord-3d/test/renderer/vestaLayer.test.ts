import { describe, it } from 'mocha';
import { expect } from 'chai';
import * as THREE from 'three';
import { parseStructure, RenderMessageBuilder } from 'acoord-core';
import { VestaLayer } from '../../src/renderer/vestaLayer.js';
import type { AtomTarget } from '../../src/renderer/types.js';

describe('Interactive VESTA layer', () => {
  it('moves translated sites and incident rods from the unwrapped source without drift', () => {
    const frame = parseStructure('POSCAR',
      'Cube\n1\n5 0 0\n0 5 0\n0 0 5\nO H\n1 1\nCartesian\n5 0 0\n1 0 0\n');
    const builder = new RenderMessageBuilder(frame);
    builder.setViewportStyle({
      format: 'acoord.style/1', preset: 'vesta', boundary: 'closed',
      view: 'top', rotate: [0, 0, 0], style: 'ball-stick', cell: true,
    });
    const { data } = builder.getRenderMessage();
    if (!data.vesta) throw new Error('Expected a periodic viewport');
    const targets = new Map<string, AtomTarget>();
    const layer = new VestaLayer(data.vesta, data, 2, targets);
    const id = frame.atoms[0].id;
    expect(targets.size).to.equal(2);
    expect(targets.get(id)?.position.toArray()).to.deep.equal([10, 0, 0]);
    const images = layer.sites.filter(site => site.id === id);
    expect(images.length).to.equal(8);
    const initial = images.map(site => site.position.clone());
    const rods = layer.group.children[1] as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    rods.getMatrixAt(0, matrix);
    const start = matrix.clone();
    layer.select(id, true);
    expect(images.every(site => site.radius > site.initialRadius)).to.equal(true);
    for (let i = 0; i < 2; i++) layer.move(id, new THREE.Vector3(10, 1, 0));
    images.forEach((site, i) => expect(site.position.clone().sub(initial[i]).toArray()).to.deep.equal([0, 1, 0]));
    rods.getMatrixAt(0, matrix);
    expect(matrix.equals(start)).to.equal(false);
    layer.move(id, new THREE.Vector3(10, 0, 0));
    rods.getMatrixAt(0, matrix);
    expect(matrix.equals(start)).to.equal(true);
    layer.select(id, false);
    expect(images.every(site => site.radius === site.initialRadius)).to.equal(true);
    let disposed = false;
    rods.geometry.addEventListener('dispose', () => { disposed = true; });
    layer.dispose();
    expect(disposed).to.equal(true);
  });
});
