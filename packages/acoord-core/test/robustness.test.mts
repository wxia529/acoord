import { expect } from 'chai';
import { describe, it } from 'mocha';
import { readFileSync, readdirSync } from 'node:fs';
import { FileManager as files, parseStructure, serializeStructure } from '../src/index.js';
import { BOHR_TO_ANGSTROM as bohr } from '../src/utils/constants.js';
import * as parsers from '../src/io/parsers/index.js';

const cell = '5 0 0\n1 6 0\n0 0 7';
const win = `begin unit_cell_cart\nang\n${cell}\nend unit_cell_cart\nbegin atoms_frac\nO 0 0 0\nH .2 .1 0\nend atoms_frac`;
const cases = [
  ['a.gen', `2 F\nO H\n1 1 0 0 0\n2 2 .2 .1 0\n0 0 0\n${cell}`],
  ['geometry.in', 'lattice_vector 5 0 0\nlattice_vector 1 6 0\nlattice_vector 0 0 7\natom 0 0 0 O\natom_frac .2 .1 0 H\nconstrain_relaxation x'],
  ['a.win', win],
  ['coord', `$coord frac\n0 0 0 o\n.2 .1 0 h f\n$periodic 3\n$lattice angs\n${cell}\n$end`],
  ['a.qchem', '$molecule\n-1 2\nO 0 0 0\nH 1.1 0.6 0\n$end'],
];

describe('Geometry readers and shared format dispatch', () => {
  for (const [name, text] of cases) {
    it('round-trips ' + name + ' in a second client', () => {
      const original = parseStructure(name, text.replaceAll('\n', '\r\n'));
      const restored = files.loadStructure(name, serializeStructure(name, original));
      for (const model of [original, restored]) {
        expect(model.atoms.map(a => a.element)).to.deep.equal(['O', 'H']);
        expect(model.atoms[1].x).to.be.closeTo(1.1, 1e-6);
        expect(model.atoms[1].y).to.be.closeTo(.6, 1e-6);
        expect(model.atoms[1].z).to.be.closeTo(0, 1e-6);
        for (const atom of model.atoms) {
          expect(atom.radius).to.be.greaterThan(0);
          expect(atom.color).to.match(/^#[a-f\d]{6}$/i);
        }
        if (name === 'a.qchem') {
          expect(model.metadata.get('qchem.charge')).to.equal(-1);
          expect(model.metadata.get('qchem.multiplicity')).to.equal(2);
        } else {
          expect(model.unitCell?.getVolume()).to.be.closeTo(210, 1e-6);
        }
        if (name === 'coord') expect(model.atoms[1].fixed).to.equal(true);
        if (name === 'geometry.in') expect(model.atoms[1].selectiveDynamics).to.deep.equal([false,true,true]);
      }
    });
  }

  it('disambiguates program inputs without overwriting calculation settings', () => {
    for (const [name, text, fmt] of [
      ['a.inp', '&FORCE_EVAL\n&SUBSYS\n&COORD\nH 0 0 0\n&END COORD\n&END SUBSYS\n&END FORCE_EVAL', 'cp2k'],
      ['a.inp', cases[4][1], 'qchem'],
      ['geometry.in', cases[1][1], 'aims'],
      ['a.in', 'geometry units angstrom\nH 1 0 0\nend', 'nw'],
      ['a.in', 'natom 1\nznucl 1\ntypat 1\nacell 3*5\nxred 0 0 0', 'abi'],
    ]) {
      const frame = files.loadEditorFrames(name, text)[0];
      expect(frame.metadata.get('geometrySource')).to.equal(fmt);
      expect(() => files.serializeDocument(name, frame, [frame])).to.throw(/Save As/);
      expect(files.saveStructure(frame, 'acoord')).to.include('"atoms"');
    }
    expect(files.detectFormat('a.inp', '* xyz 0 1')).to.equal('inp');
    expect(files.detectFormat('a.in', '&SYSTEM\n/')).to.equal('in');
    expect(files.detectFormat('a.json', '{"chemicalJson":1}')).to.equal('cjson');
    expect(() => files.loadStructure('random.json', '{}')).to.throw(/Unsupported/);
  });

  it('honors OpenMX AU independently for atom and lattice blocks', () => {
    const input = `Atoms.Number 1
Atoms.SpeciesAndCoordinates.Unit AU
<Atoms.SpeciesAndCoordinates
1 O 2D0 0 0 3 3
Atoms.SpeciesAndCoordinates>
Atoms.UnitVectors.Unit Ang
<Atoms.UnitVectors
${cell}
Atoms.UnitVectors>`;
    const s = files.loadStructure('a.dat', input);
    expect(s.atoms[0].x).to.be.closeTo(2 * bohr, 1e-8);
    expect(s.unitCell?.a).to.equal(5);
    expect(files.loadStructure('a.dat', files.saveStructure(s,'dat')).atoms[0].x).to.be.closeTo(2 * bohr, 1e-6);
    expect(() => files.loadStructure('a.dat', input.replace('Atoms.UnitVectors>', ''))).to.throw(/missing end/);
    expect(() => files.loadStructure('a.dat', input.replace('AU', 'junk'))).to.throw(/unsupported/);
  });

  it('rejects empty and non-structure input in every registered reader', () => {
    for (const [name, Parser] of Object.entries(parsers)) {
      if (Parser === parsers.StructureParser) continue;
      for (const bad of ['', 'not a structure\nNaN ****']) {
        expect(() => new Parser().parseTrajectory(bad), name).to.throw();
      }
    }
  });

  it('rejects truncated and invalid blocks including oversized counts', () => {
    for (const [name, text] of [
      ['a.gen', '999999999999 F\nC\n1 1 0 0 0'], ['a.gen', '1 C\nC\n1 2 0 0 0'],
      ['a.win', win.slice(0, -6)], ['a.win', win.replace('.2', 'NaN')],
      ['coord', '$coord frac\n0 0 0 H\n$end'], ['geometry.in', 'atom 0 0 ?? H'],
      ['a.qchem', '$molecule\n0 1\nH 0 0 0'], ['a.abi', 'natom 1e12\nznucl 1'],
      ['a.gro', 'bad\n9007199254740990\n'], ['a.xyz','9999999999\nbad\nH 0 0 0'],
    ]) expect(() => files.loadStructures(name,text), name).to.throw();
  });

  it('parses 10,000 sites and indexes 1,000 frames without dropping the final site', () => {
    const sites = Array.from({length:10000}, (_,i) => `C ${i} 0 0`);
    const frame = files.loadStructure('many.xyz', ['10000','stress', ...sites].join('\n'));
    expect(frame.atoms).to.have.length(10000);
    expect(frame.getAtom(frame.atoms[9999].id)?.x).to.equal(9999);
    const trajectory = Array.from({length:1000}, (_,i) => `1\n${'x'.repeat(1050)}\nC ${i} 0 0\n`).join('');
    const frames = files.loadEditorFrames('long.xyz', trajectory);
    expect(frames).to.have.length(1000);
    for (const index of [999, 0, 555, 17, 99, 1, 300, 999]) expect(frames[index].atoms[0].x).to.equal(index);
  });

  it('keeps application and platform imports outside the shared core', () => {
    const root = new URL('../src/', import.meta.url);
    for (const file of readdirSync(root, {recursive:true})) {
      if (!file.endsWith('.ts')) continue;
      const source = readFileSync(new URL(file, root), 'utf8');
      expect(source,file).not.to.match(/(?:from\s+|import\()['"](?:.*\/apps\/|vscode|@tauri-apps\/|node:)/);
    }
  });
});
