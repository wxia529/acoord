import { expect } from 'chai';
import { describe, it } from 'mocha';
import * as THREE from 'three';
import { Hits, insideLasso } from '../../src/pickIndex.js';
import type { AtomTarget, RendererApi } from '../../src/renderer/types.js';

describe('Projected picking', () => {
  it('chooses the front sphere and reuses the index over 100,000 targets', function () {
    this.timeout(10000);
    const camera = new THREE.OrthographicCamera(-500, 500, 500, -500, 0.1, 200);
    camera.position.z = 100;
    const targets = new Map<string, AtomTarget>();
    for (let i = 0; i < 100000; i++) {
      const id = 'atom_' + i;
      targets.set(id, {
        id,
        position: new THREE.Vector3((i % 500) - 250, Math.floor(i / 500) - 100, 0),
        radius: 0.4,
        initialRadius: 0.4,
        initialScale: 1,
      });
    }
    targets.set('front', {
      id: 'front',
      position: new THREE.Vector3(0, 0, 4),
      radius: 0.45,
      initialRadius: 0.45,
      initialScale: 1,
    });
    let scans = 0;
    const renderer = {
      getCamera: () => camera,
      getAtomTargets: () => {
        scans++;
        return targets;
      },
    };
    const hits = new Hits(
      renderer as unknown as RendererApi,
      { clientWidth: 1000, clientHeight: 1000 } as HTMLCanvasElement,
    );
    for (let i = 0; i < 100; i++) {
      hits.refresh();
      expect(hits.atom({ x: 500, y: 500 })?.target.id).to.equal('front');
    }
    expect(scans).to.equal(1);
    camera.position.x = 10;
    hits.refresh();
    expect(scans).to.equal(2);
    expect(hits.atom({ x: 490, y: 500 })?.target.id).to.equal('front');
    expect(hits.atom({ x: 100, y: 100 })).to.equal(undefined);
  });

  it('handles a concave lasso and empty paths', () => {
    const shape = [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 2, y: 2 },
      { x: 5, y: 5 },
      { x: 0, y: 5 },
    ];
    expect(insideLasso({ x: 1, y: 2 }, shape)).to.equal(true);
    expect(insideLasso({ x: 4, y: 2 }, shape)).to.equal(false);
    expect(insideLasso({ x: 0, y: 0 }, [])).to.equal(false);
  });
});
