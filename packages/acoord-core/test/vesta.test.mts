import { readFileSync } from 'node:fs';
import { expect } from 'chai';
import { describe, it } from 'mocha';
import { defaultDisplay, decodeDisplayPreset } from '../src/display.js';
import { parseStructure, RenderMessageBuilder } from '../src/index.js';
import { vestaFigure, vestaScene, validateFigure } from '../src/vesta.js';
import type { WireFigureOptions } from '../src/shared/protocol.js';

const examples = new URL('../../acoord-python/examples/', import.meta.url);
const crystal = parseStructure('1527821.cif', readFileSync(new URL('1527821.cif', examples), 'utf8'));
const options: WireFigureOptions = {
  format: 'acoord.style/1',
  preset: 'vesta',
  boundary: 'complete',
  view: 'top',
  style: 'ball-stick',
  cell: true,
  rotate: [0, 0, 0],
};
describe('VESTA figure', () => {
  it('matches the ASE YVO4 boundary counts and maps every image to one of 24 sites', () => {
    const original = crystal.toJSON();
    for (const [boundary, n, m] of [
      ['cell', 24, 28],
      ['closed', 47, 64],
      ['complete', 107, 144],
    ] as const) {
      const scene = vestaScene(crystal, { ...options, boundary });
      expect(scene.counts).to.deep.equal([24, Math.min(n, 47), n]);
      expect(scene.bonds).to.have.length(m);
      expect(new Set(scene.site_ids).size).to.equal(24);
      scene.positions.forEach((p, i) => {
        const atom = crystal.atoms[scene.site_ids[i]];
        expect(scene.symbols[i]).to.equal(atom.element);
        const [x, y, z] = atom.getPosition();
        for (const f of crystal.unitCell?.cartesianToFractional(p[0] - x, p[1] - y, p[2] - z) ?? [])
          expect(f).to.be.closeTo(Math.round(f), 1e-7);
      });
    }
    expect(crystal.toJSON()).to.deep.equal(original);
  });
  it('retains calibrated colors and physical radii across model and style switches', () => {
    const scene = vestaScene(crystal, options);
    const v = scene.symbols.indexOf('V'),
      y = scene.symbols.indexOf('Y');
    const base = vestaFigure(crystal, options);
    expect(base.colors[v]).to.deep.equal([0.9, 0.1, 0]);
    expect(base.radii[y]).to.be.closeTo(0.728, 1e-9);
    const fill = vestaFigure(crystal, { ...options, style: 'spacefill' });
    expect(fill.radii[y]).to.equal(1.82);
    expect(fill.bonds).to.be.empty;
    const custom = vestaFigure(
      crystal,
      JSON.parse(readFileSync(new URL('yvo4.acoord-style.json', examples), 'utf8')),
    );
    expect(custom.radii[y]).to.be.closeTo(1.274, 1e-9);
    expect(custom.colors[v]).to.deep.equal([52 / 255, 122 / 255, 187 / 255]);
    expect(custom.bonds).to.deep.equal(base.bonds);
  });
  it('keeps long O-H contacts dashed and does not extend them', () => {
    const s = parseStructure('POSCAR', 'Cell\n1\n8 0 0\n1 8 0\n0 0 8\nO H\n1 1\nCartesian\n3 3 3\n4.8 3 3\n');
    expect(vestaScene(s, options).bonds).to.deep.equal([[0, 1, true]]);
  });
  it('rejects malformed settings and nonperiodic input', () => {
    for (const extra of [
      { style: 'x' },
      { rotate: [0, NaN, 0] },
      { elements: { V: { scale: 0 } } },
      { elements: { C: { color: 'red' } } },
      { extraneous: true },
    ]) {
      expect(() => validateFigure({ ...options, ...extra } as WireFigureOptions)).to.throw();
    }
    expect(() => vestaFigure(parseStructure('a.xyz', '1\natom\nC 0 0 0\n'), options)).to.throw('periodic');
  });
  it('expands only display sites and preserves editable identities and coordinates', () => {
    const builder = new RenderMessageBuilder(crystal);
    const base = builder.getRenderMessage().data;
    builder.setViewportStyle(options);
    const { data, reuseBaseGeometry } = builder.getRenderMessage(true);
    expect(reuseBaseGeometry).to.equal(undefined);
    expect(data.atoms).to.deep.equal(base.atoms);
    expect(data.bonds).to.deep.equal(base.bonds);
    expect(data.vesta?.siteIds).to.have.length(107);
    expect(new Set(data.vesta?.siteIds)).to.deep.equal(new Set(base.atoms.map(a => a.id)));
    expect(data.renderBonds).to.have.length(144);
    for (const bond of data.renderBonds) {
      expect(bond.displayOnly || data.bonds.some(b => b.key === bond.key)).to.equal(true);
    }
    builder.setViewportStyle({ ...options, style: 'spacefill' });
    expect(builder.getRenderMessage().data.renderBonds).to.be.empty;
    expect(builder.getRenderMessage().data.bonds).to.deep.equal(base.bonds);
  });

  it('validates saved viewport options before restoring a preset', () => {
    const preset = { ...defaultDisplay, vesta: options };
    expect(decodeDisplayPreset(JSON.stringify(preset))?.vesta).to.deep.equal(options);
    expect(decodeDisplayPreset(JSON.stringify({ ...preset, vesta: {} }))).to.equal(undefined);
  });
});
