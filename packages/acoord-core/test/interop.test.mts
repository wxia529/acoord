import { readFileSync } from 'node:fs';
import { expect } from 'chai';
import { FileManager } from '../../../apps/vscode-acoord/src/io/fileManager.js';
import { desktopFormat, editAtom, exportOptions, parseStructure, serializeStructure } from '../src/index.js';
import type { Structure } from '../src/index.js';

const fixtures = new URL('../../../apps/vscode-acoord/src/test/fixtures/', import.meta.url);

function compareWater(actual: Structure, expected: Structure): void {
  expect(actual.atoms.map(atom => atom.element)).to.deep.equal(['O', 'H', 'H']);
  actual.atoms.forEach((atom, i) => {
    expect(actual.getAtom(atom.id)).to.equal(atom);
    expect(atom.distanceTo(expected.atoms[i])).to.be.lessThan(1e-6);
    expect(atom.color).to.match(/^#[\da-f]{6}$/i);
    expect(atom.radius).to.be.greaterThan(0);
  });
  if (expected.unitCell) {
    expect(actual.unitCell?.getVolume()).to.be.closeTo(expected.unitCell.getVolume(), 1e-6);
  }
}

describe('Desktop and extension interchange', () => {
  for (const suffix of ['castep','cell','cif','dat','fdf','gjf','orca','outcar','pdb','qe.in','stru','vasp','xdatcar','xyz']) {
    const name = 'water.' + suffix;
    it(`checks both paths for ${name}`, () => {
      const input = readFileSync(new URL(name, fixtures), 'utf8');
      expect(() => parseStructure(name, '')).to.throw();
      const frames = FileManager.loadEditorFrames(name, input);
      if (frames.length > 1) {
        expect(() => parseStructure(name, input)).to.throw(/single structure frame/);
        const reread = FileManager.loadStructures(name, FileManager.saveStructures(frames, name));
        expect(reread).to.have.length(frames.length);
        reread.forEach((frame, i) => compareWater(frame, frames[i]));
      }
      const desktop = parseStructure(name, frames.length > 1 ? FileManager.saveStructure(frames[0], name) : input);
      compareWater(desktop, frames[0]);
      expect(exportOptions(desktop).map(option => option.id)).to.include(desktopFormat(name));
      const target = FileManager.isReadOnlyFormat(name) ? 'snapshot.acoord' : name;
      const saved = serializeStructure(target, desktop);
      compareWater(FileManager.loadEditorFrames(target, saved)[0], frames[0]);
      compareWater(parseStructure(target, FileManager.saveStructure(frames[0], target)), frames[0]);
    });
  }

  it('retains explicit styles, bonds and constraints after desktop edits', () => {
    const source = parseStructure('two.xyz', '2\nTest\nC 0 0 0\nH 5 0 0');
    const [carbon, hydrogen] = source.atoms;
    carbon.color = '#102030';
    carbon.radius = 0.72;
    carbon.sourceLabel = 'C1';
    carbon.selectiveDynamics = [true, false, true];
    source.addBond(carbon.id, hydrogen.id, { radius: 0.11, color: '#abcdef' });
    const desktop = parseStructure('two.acoord', FileManager.saveStructure(source, 'acoord'));
    const edited = editAtom(desktop, hydrogen.id, 'H', [6, 0, 0]);
    const restored = FileManager.loadStructure('two.acoord', serializeStructure('two.acoord', edited));
    expect(restored.getAtom(carbon.id)).to.deep.include({
      color: '#102030', radius: 0.72, sourceLabel: 'C1', selectiveDynamics: [true, false, true],
    });
    expect(restored.bonds).to.have.length(1);
    expect(restored.bonds[0]).to.include({ radius: 0.11, color: '#abcdef' });
    expect(restored.getAtom(hydrogen.id)?.x).to.equal(6);
  });
});
