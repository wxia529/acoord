import { describe, it } from 'mocha';
import { expect } from 'chai';
import { StructureRenderer } from '../../src/renderer/renderer.js';
import { getDisplayStore, getLightingStore, getStructureStore } from '../../src/state/provider.js';
import { createRenderer } from '../../src/renderer/factory.js';

const handlers = { setError: () => {}, setStatus: () => {} };

describe('Independent renderer lifetimes', () => {
  it('isolates picking targets, scratch meshes and nested display settings', () => {
    const a = new StructureRenderer(handlers);
    const b = new StructureRenderer(handlers);
    try {
      expect(a.getAtomTargets()).not.to.equal(b.getAtomTargets());
      expect(a.getAtomMeshes()).not.to.equal(b.getAtomMeshes());
      expect(a.getAtomInstances()).not.to.equal(b.getAtomInstances());
      expect(a.getBondMeshes()).not.to.equal(b.getBondMeshes());
      a.getDisplayStore().viewZoom = 4;
      a.getDisplayStore().currentColorByElement.O = '#abcdef';
      a.getLightingStore().keyLight.intensity = 3;
      expect(b.getDisplayStore().viewZoom).to.equal(getDisplayStore().viewZoom);
      expect(b.getDisplayStore().currentColorByElement.O).not.to.equal('#abcdef');
      expect(b.getLightingStore().keyLight.intensity).to.equal(getLightingStore().keyLight.intensity);
      b.dispose();
      b.dispose();
      expect(a.getDisplayStore().viewZoom).to.equal(4);
    } finally {
      a.dispose();
      b.dispose();
    }
  });

  it('keeps injected providers live without redirecting the global stores or sibling providers', () => {
    const defaults = getDisplayStore();
    const providers = {
      structure: getStructureStore(),
      display: structuredClone(defaults),
      lighting: structuredClone(getLightingStore()),
    };
    const a = createRenderer({
      canvas: document.createElement('canvas'), providers, onError: handlers.setError,
    });
    const b = createRenderer({ canvas: document.createElement('canvas'), onError: handlers.setError });
    try {
      expect(a.getDisplayStore()).to.equal(providers.display);
      expect(a.getLightingStore()).to.equal(providers.lighting);
      providers.display.backgroundColor = '#997755';
      expect(a.getDisplayStore().backgroundColor).to.equal('#997755');
      expect(b.getDisplayStore().backgroundColor).to.equal(defaults.backgroundColor);
      expect(getDisplayStore()).to.equal(defaults);
    } finally {
      a.dispose();
      b.dispose();
    }
  });
});
