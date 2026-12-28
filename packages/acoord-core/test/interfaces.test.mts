import { expect } from 'chai';
import { describe, it } from 'mocha';
import { buildCrystal } from '../src/builders.js';
import { adsorptionSites, adsorb, buildDefect, interstitial, matchLattices, stackLayers } from '../src/interfaces.js';
import { UnitCell } from '../src/models/unitCell.js';

describe('Surface and defect builders', () => {
  const simple = buildCrystal('Simple cubic', 'Cu', '', 3);
  const diamond = buildCrystal('Diamond', 'Si', '', 5.4);

  it('includes periodic bridges and one fourfold hollow for a square surface', () => {
    const sites = adsorptionSites(simple);
    expect(sites.map(site => site.kind)).to.have.members(['Atop', 'Bridge', 'Bridge', 'Hollow']);
    const hollow = sites.find(site => site.kind === 'Hollow');
    if (!hollow) throw new Error('Missing hollow position');
    const next = adsorb(simple, hollow, 'H', 1.8);
    expect(next.atoms[1].x).to.be.closeTo(1.5, 1e-8);
    expect(next.atoms[1].y).to.be.closeTo(1.5, 1e-8);
    expect(next.atoms[1].z).to.be.closeTo(1.8, 1e-8);
    expect(next.unitCell?.c).to.be.closeTo(4.8, 1e-8);
    expect(simple.atoms.length).to.equal(1);
  });

  it('uses the oriented plane normal and distinguishes two trigonal hollows', () => {
    const hex = simple.clone();
    hex.unitCell = UnitCell.fromVectors([[0, 2, 0], [0, -1, Math.sqrt(3)], [10,0,0]]);
    const sites = adsorptionSites(hex);
    expect(sites.filter(site => site.kind === 'Hollow')).to.have.length(2);
    expect(sites.filter(site => site.kind === 'Bridge')).to.have.length(3);
    const result = adsorb(hex, sites[0], simple, 2);
    expect(result.atoms[1].x).to.be.closeTo(2, 1e-8);
    expect(result.atoms[1].id).not.to.equal(simple.atoms[0].id);
    expect(() => adsorb(hex, sites[0], 'H', 0)).to.throw('height');
  });

  it('matches 2 × 2 to 3 × 3 and separates the outer layers by vacuum', () => {
    const top = buildCrystal('Simple cubic', 'C', '', 2);
    const match = matchLattices(simple, top)[0];
    expect(match.bottom).to.deep.equal([2, 2]);
    expect(match.top).to.deep.equal([3, 3]);
    expect(match.strain).to.deep.equal([0, 0]);
    const result = stackLayers(simple, top, match, 3.4, 12, [0.25, 0]);
    expect(result.atoms.length).to.equal(13);
    expect(result.unitCell?.c).to.be.closeTo(15.4, 1e-8);
    expect(result.atoms[4].z - result.atoms[0].z).to.be.closeTo(3.4, 1e-8);
    expect(result.atoms[4].x).to.be.closeTo(1.5, 1e-8);
    expect(new Set(result.atoms.map(atom => atom.id)).size).to.equal(13);
    expect(() => stackLayers(simple, top, match, 0, 12, [0, 0])).to.throw('gap');
    top.unitCell = new UnitCell(2, 2, 8, 90, 90, 120);
    expect(() => matchLattices(simple, top)).to.throw('angles');
  });

  it('edits explicit sites without mutating the host structure', () => {
    const ids = diamond.atoms.slice(0, 2).map(atom => atom.id);
    const doped = buildDefect(diamond, ids, 'B');
    expect(doped.atoms.slice(0, 2).map(atom => atom.element)).to.deep.equal(['B', 'B']);
    expect(doped.atoms[0].id).to.equal(ids[0]);
    expect(doped.atoms[0].radius).to.be.greaterThan(0);
    expect(doped.atoms[0].color).to.match(/^#[a-f0-9]{6}$/i);
    expect(buildDefect(diamond, ids).atoms).to.have.length(6);
    expect(diamond.atoms[0].element).to.equal('Si');
    expect(() => buildDefect(simple, [simple.atoms[0].id])).to.throw('leave');
    expect(() => buildDefect(simple, [], 'B')).to.throw('sites');
    expect(() => buildDefect(diamond, ids, 'Bad')).to.throw('Unknown element');
  });

  it('refuses periodic overlaps and accepts free interstitials', () => {
    expect(() => interstitial(simple, 'H', [1, 0, 0])).to.throw('occupied');
    expect(interstitial(simple, 'H', [0.5, 0.5, 0.5]).atoms[1].getPosition()[2]).to.be.closeTo(1.5, 1e-8);
  });
});
