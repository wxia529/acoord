import { expect } from 'chai';
import { describe, it } from 'mocha';
import { parseStructure, RenderMessageBuilder } from '../src/index.js';
import {
  appearance, decodeDisplayPreset, coordinationShells, crystalGuides, defaultDisplay, pairKey, periodicOffsets, styleGeometry,
} from '../src/display.js';

const pair = parseStructure('pair.xyz', '2\nCO\nC 0 0 0\nO 2.5 0 0\n');
const cubic = parseStructure('POSCAR', 'Cubic\n1\n3 0 0\n0 3 0\n0 0 3\nC\n1\nDirect\n0 0 0\n');
const skew = parseStructure('POSCAR', 'Cell\n1\n4 0 0\n2 3 0\n0 0 5\nC\n1\nDirect\n0 0 0\n');

describe('Scientific display geometry', () => {
  it('combines element and per-site overrides without modifying the stored atom', () => {
    const atom = pair.atoms[0];
    const settings = {
      ...defaultDisplay,
      byElement: { C: { color: '#123456', radius: 0.6, hidden: true } },
      byId: { [atom.id]: { color: '#0000ff', opacity: 0.3, hidden: false } },
    };
    const style = appearance(atom, settings);
    expect(style).to.include({ color: '#0000ff', radius: 0.6, hidden: false, opacity: 0.3 });
    expect(atom.color).not.to.equal(style.color);
    const { data } = new RenderMessageBuilder(pair).getRenderMessage(true);
    styleGeometry(pair, data, { ...settings, byId: {} }, true, true);
    expect(data.renderAtoms.map(site => site.element)).to.deep.equal(['O']);
    expect(data.atoms).to.have.length(2);
    expect(appearance(atom, { ...defaultDisplay, mode: 'Space filling' }).radius).to.be.greaterThan(atom.radius);
  });

  it('replaces a pair threshold, hides incident bonds, and leaves the topology alone', () => {
    const { data } = new RenderMessageBuilder(pair).getRenderMessage(true);
    const key = pairKey('O', 'C');
    expect(key).to.equal(pairKey('C', 'O'));
    const settings = { ...defaultDisplay, cutoffs: { [key]: 2.5 } };
    styleGeometry(pair, data, settings, true, false);
    expect(data.renderBonds).to.have.length(1);
    expect(pair.bonds).to.have.length(0);
    for (const delta of [
      { cutoffs: { [key]: 0 } },
      { mode: 'Balls' as const },
      { byElement: { O: { hidden: true } } },
    ]) {
      styleGeometry(pair, data, { ...settings, ...delta }, true, false);
      expect(data.renderBonds).to.have.length(0);
    }
    expect(() => styleGeometry(pair, data, { ...settings, cutoffs: { [key]: -1 } }, true, true)).to.throw();
  });

  it('includes self-image ligands in cubic coordination and draws each boundary stub once', () => {
    const shells = coordinationShells(cubic, { center: 'C', ligand: 'C', cutoff: 3, color: '#ff0000', opacity: 0.3 });
    expect(shells).to.have.length(1);
    expect(shells[0]).to.have.length(6);
    const { data } = new RenderMessageBuilder(cubic).getRenderMessage(true);
    const settings = { ...defaultDisplay, cutoffs: { [pairKey('C', 'C')]: 3 } };
    styleGeometry(cubic, data, settings, true, true);
    expect(data.renderBonds).to.have.length(6);
    for (const bond of data.renderBonds) { expect(Math.hypot(...bond.end)).to.be.closeTo(1.5, 1e-8); }
    styleGeometry(cubic, data, settings, true, false);
    expect(data.renderBonds).to.have.length(0);
  });

  it('clips a reciprocal plane and uses direct vectors for directions in a skew cell', () => {
    const cell = skew.unitCell;
    if (!cell) throw new Error('Missing unit cell');
    const { plane, arrow } = crystalGuides(cell, {
      ...defaultDisplay,
      plane: { indices: [1, 0, 0], offset: 0.25, color: '#111111' },
      direction: { indices: [0, 1, 0], color: '#222222' },
    });
    expect(plane).to.have.length(4);
    for (const vertex of plane ?? []) {
      expect(cell.cartesianToFractional(...vertex)[0]).to.be.closeTo(0.25, 1e-9);
    }
    if (!arrow) throw new Error('Missing arrow');
    expect(arrow[1][0] / arrow[1][1]).to.be.closeTo(2 / 3, 1e-8);
    expect(periodicOffsets(cell, [1, 2, 0])).to.have.length(14);
    expect(periodicOffsets(cell, [0, 1, 0])).to.deep.include([2, 3, 0]);
    expect(() => periodicOffsets(cell, [1, 1.5, 0])).to.throw();
    expect(() => crystalGuides(cell, { ...defaultDisplay, direction: { indices: [0, 0, 0], color: '#111111' } })).to.throw();
  });
});

describe('Display preset boundaries', () => {
  const full = {
    ...defaultDisplay,
    byElement: { C: { color: '#0099cc', hidden: true, radius: 1.2, opacity: 0.45, mode: 'Balls' } },
    cutoffs: { [pairKey('O', 'C')]: 2.5 },
    polyhedra: { center: 'C', ligand: 'O', cutoff: 2.5, opacity: 0.5, color: '#5585bf' },
    plane: { indices: [1, 1, 0], offset: 0.25, color: '#123456' },
    direction: { indices: [1, 0, 0], color: '#112233' },
  };

  it('accepts the complete persisted settings and rejects damaged JSON or invalid nested values', () => {
    expect(decodeDisplayPreset(JSON.stringify(full))).to.deep.equal(full);
    expect(decodeDisplayPreset(null)).to.equal(undefined);
    expect(decodeDisplayPreset('{')).to.equal(undefined);
    expect(decodeDisplayPreset(JSON.stringify(full).replace('2.5', '1e400'))).to.equal(undefined);
    for (const patch of [
      { byElement: { C: null } }, { byElement: { C: { opacity: '1' } } },
      { byElement: { C: { color: '#xyzxyz' } } }, { byElement: { C: { radius: -1 } } },
      { byId: { stale: { hidden: true } } }, { range: [1, 2, 3.1] }, { range: [0, 0, 50000] },
      { cutoffs: { [pairKey('C', 'O')]: 500 } }, { cutoffs: { bad: 1 } },
      { plane: null }, { quality: 1 }, { direction: { ...full.direction, indices: [0, 0, 0] } },
      { polyhedra: { ...full.polyhedra, cutoff: 1e30 } }, { polyhedra: { ...full.polyhedra, center: 'constructor' } },
      { ambient: Infinity }, { shininess: -1 },
    ]) {
      expect(decodeDisplayPreset(JSON.stringify({ ...full, ...patch }))).to.equal(undefined);
    }
  });

  it('rejects excessive periodic shell searches and coplanar ligands', () => {
    const poly = full.polyhedra;
    const tiny = parseStructure('POSCAR', 'Small\n1\n0.1 0 0\n0 0.1 0\n0 0 0.1\nC\n1\nDirect\n0 0 0\n');
    expect(() => coordinationShells(tiny, { ...poly, ligand: '', cutoff: 8 })).to.throw(/smaller cutoff/);
    expect(() => coordinationShells(cubic, { ...poly, cutoff: 1e12 })).to.throw();
    const planar = parseStructure('a.xyz', '5\nFlat\nC 0 0 0\nO 1 0 0\nO 0 1 0\nO -1 0 0\nO 0 -1 0\n');
    expect(coordinationShells(planar, poly)).to.deep.equal([]);
  });
});
