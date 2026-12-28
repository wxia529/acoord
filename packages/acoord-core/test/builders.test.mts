import { expect } from 'chai';
import { describe, it } from 'mocha';
import { buildCrystal, changeCell, checkSite, repeatCell, templates } from '../src/builders.js';
import type { Template, Triple } from '../src/builders.js';

describe('Crystal builders', () => {
  const compositions: Record<Template, Record<string, number>> = {
    'Zinc blende': { Zn: 4, S: 4 },
    Diamond: { Si: 8 },
    'Rock salt': { Na: 4, Cl: 4 },
    'Face-centered cubic': { Cu: 4 },
    'Body-centered cubic': { Fe: 2 },
    'Simple cubic': { Po: 1 },
  };
  for (const name of Object.keys(templates) as Template[]) {
    it(`builds the conventional ${name} cell`, () => {
      const [first, second, length] = templates[name];
      const crystal = buildCrystal(name, first, second, length);
      expect(crystal.isCrystal).to.equal(true);
      expect(crystal.unitCell?.getVolume()).to.be.closeTo(length ** 3, 1e-6);
      const counts: Record<string, number> = {};
      for (const atom of crystal.atoms) {
        counts[atom.element] = (counts[atom.element] ?? 0) + 1;
        expect(atom.color).to.match(/^#[\da-f]{6}$/i);
        expect(atom.radius).to.be.greaterThan(0);
        checkSite(crystal, atom.getPosition(), atom.id);
      }
      expect(counts).to.deep.equal(compositions[name]);
    });
  }

  it('supports custom species and rejects invalid elements and cells', () => {
    const crystal = buildCrystal('Diamond', 'C', '', 3.567);
    expect(crystal.atoms.every(atom => atom.element === 'C')).to.equal(true);
    expect(() => buildCrystal('Rock salt', 'Na', 'Bad', 5)).to.throw(/Unknown element/);
    expect(() => buildCrystal('Simple cubic', 'Cu', '', NaN)).to.throw();
    expect(() => changeCell(crystal, [1, 1, 1, 90, 90, 0], true)).to.throw();
    expect(() => changeCell(crystal, [1, 1, 1, 20, 20, 120], true)).to.throw();
  });

  it('preserves fractional or Cartesian positions through a nonorthogonal cell change', () => {
    const source = buildCrystal('Body-centered cubic', 'Fe', '', 4);
    const skew = changeCell(source, [4, 6, 8, 90, 90, 60], true);
    const center = skew.atoms[1];
    expect(center.x).to.be.closeTo(3.5, 1e-6);
    expect(center.y).to.be.closeTo(1.5 * Math.sqrt(3), 1e-6);
    expect(center.z).to.be.closeTo(4, 1e-6);
    const fixed = changeCell(skew, [8, 8, 8, 90, 90, 90], false);
    expect(fixed.atoms[1].getPosition()).to.deep.equal(center.getPosition());
    const scaled = changeCell(skew, [8, 8, 8, 90, 90, 90], true);
    for (const value of scaled.atoms[1].getPosition()) expect(value).to.be.closeTo(4, 1e-6);
    for (const value of source.atoms[1].getPosition()) expect(value).to.be.closeTo(2, 1e-6);
  });

  it('translates replicas along the lattice and preserves independent snapshots', () => {
    const source = buildCrystal('Simple cubic', 'C', '', 2);
    source.metadata.set('label', 'sample');
    const skew = changeCell(source, [2, 4, 3, 90, 90, 60], true);
    const repeated = repeatCell(skew, [1, 2, 3]);
    expect(repeated.unitCell?.getVolume()).to.be.closeTo(6 * 24 * Math.sin(Math.PI / 3), 1e-6);
    expect(repeated.atoms).to.have.length(6);
    expect(new Set(repeated.atoms.map(atom => atom.id)).size).to.equal(6);
    expect(repeated.atoms.some(atom => Math.hypot(atom.x - 2, atom.y - 2 * Math.sqrt(3), atom.z - 6) < 1e-6)).to.equal(true);
    expect(repeated.metadata.get('label')).to.equal('sample');
    expect(repeated.metadata).to.not.equal(skew.metadata);
    expect(skew.atoms).to.have.length(1);
  });

  it('removes periodicity for finite clusters and keeps internal bonds', () => {
    const source = buildCrystal('Simple cubic', 'C', '', 1.5);
    const cluster = repeatCell(source, [3, 1, 1], true);
    expect(cluster.isCrystal).to.equal(false);
    expect(cluster.unitCell).to.equal(undefined);
    expect(cluster.getBonds()).to.have.length(2);
    expect(source.isCrystal).to.equal(true);
    expect(() => repeatCell(cluster, [1, 1, 1])).to.throw(/crystal/);
    expect(() => checkSite(cluster, [4.5, 0, 0])).to.not.throw();
    expect(() => checkSite(cluster, [1.5, 0, 0])).to.throw(/occupied/);
  });

  it('rejects invalid repeat counts before creating replicas', () => {
    const source = buildCrystal('Diamond', 'Si', '', 5);
    const invalid: Triple[] = [[0, 1, 1], [1, 1.5, 1], [1, 1, 101], [100, 100, 2]];
    for (const repeats of invalid) expect(() => repeatCell(source, repeats)).to.throw();
  });

  it('detects translated duplicate sites and excludes only the edited atom', () => {
    const source = buildCrystal('Body-centered cubic', 'Fe', '', 4);
    const skew = changeCell(source, [4, 6, 8, 90, 90, 60], true);
    const originId = skew.atoms[0].id;
    const translated: Triple = [-1, 3 * Math.sqrt(3), 8];
    expect(() => checkSite(skew, translated)).to.throw(/occupied/);
    expect(() => checkSite(skew, translated, originId)).to.not.throw();
    expect(() => checkSite(skew, skew.atoms[1].getPosition(), originId)).to.throw(/occupied/);
    expect(() => checkSite(skew, [1, 0, 0])).to.not.throw();
  });
});
