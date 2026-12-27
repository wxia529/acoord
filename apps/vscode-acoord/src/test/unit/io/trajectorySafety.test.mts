import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { FileManager } from '../../../io/fileManager.js';
import { FrameIndex } from '../../../io/frameIndex.js';
import { decodeBackup, encodeBackup } from '../../../io/editorBackup.js';
import { XYZParser, XDATCARParser, OUTCARParser, QEParser } from '../../../io/parsers/index.js';
import { TrajectoryManager } from '../../../providers/trajectoryManager.js';
import { UndoManager } from '../../../providers/undoManager.js';
import { RenderMessageBuilder } from '../../../renderers/renderMessageBuilder.js';
import { UnitCell } from '../../../models/unitCell.js';

function fixture(ext: string): string {
  return readFileSync(new URL('../../fixtures/water.' + ext, import.meta.url), 'utf8');
}

describe('Format conversion matrix', () => {
  for (const source of ['xyz','cif','vasp','stru','qe.in','pdb']) {
    for (const format of ['xyz','cif','vasp','stru','in','pdb']) {
      it(source + ' to ' + format + ' preserves atomic geometry', () => {
        const original = FileManager.loadStructure('water.' + source, fixture(source));
        // Supply the required simulation box for isolated molecules.
        if (!original.unitCell) { original.unitCell = new UnitCell(10,10,10); original.isCrystal = true; }
        const result = FileManager.loadStructure('new.' + format, FileManager.saveStructure(original, format));
        expect(result.atoms).to.have.length(original.atoms.length);
        expect(result.unitCell?.a).to.be.closeTo(original.unitCell.a, 1e-3);
        const remaining = [...result.atoms];
        for (const atom of original.atoms) {
          const index = remaining.findIndex(other => {
            if (other.element !== atom.element) { return false; }
            const delta = original.unitCell?.cartesianToFractional(other.x-atom.x, other.y-atom.y, other.z-atom.z);
            return delta?.every(v => Math.abs(v-Math.round(v)) < 1e-4);
          });
          expect(index).to.be.at.least(0);
          remaining.splice(index,1);
        }
      });
    }
  }
});

describe('Editor indexing and recovery', () => {
  const text = Array.from({length:10}, (_,i) => '1\nenergy=-'+i+'\nC '+i+' 0 0\n').join('');
  it('keeps edits across eviction, serialization, backup and recovery', () => {
    const store = new FrameIndex(2, text);
    const frames = new XYZParser().parseTrajectory(text,store);
    const traj = new TrajectoryManager(frames);
    expect(store.resident.length).to.equal(1);
    expect(traj.energies[5]).to.equal(-5);
    traj.beginEdit().atoms[0].x = 42;
    traj.commitEdit();
    traj.setActiveIndex(4);
    const active = traj.activeStructure;
    const saved = FileManager.serializeDocument('a.xyz', active, frames);
    expect(new XYZParser().parseTrajectory(saved)[0].atoms[0].x).to.equal(42);
    expect(store.resident.length).to.be.at.most(3);
    expect(traj.activeStructure).to.equal(active);
    const restored = decodeBackup('a.xyz',encodeBackup(frames,4));
    expect(restored.activeIndex).to.equal(4);
    expect(restored.frames[0].atoms[0].x).to.equal(42);
    expect(restored.frames[9].atoms[0].x).to.equal(9);
  });

  it('does not lose the displayed frame when another frame is corrupt', () => {
    const frames = new XYZParser().parseTrajectory(text+'1\nbad\nC x y z\n',new FrameIndex());
    const traj = new TrajectoryManager(frames);
    expect(() => traj.setActiveIndex(10)).to.throw(/valid atom/);
    expect(traj.activeIndex).to.equal(0);
    expect(() => FileManager.serializeDocument('a.xyz',frames[0],frames)).to.throw();
  });

  it('preserves STRU maps and reads old backups', () => {
    const frame = FileManager.loadStructure('water.stru',fixture('stru'));
    const restored = decodeBackup('water.stru',encodeBackup([frame],0));
    expect(restored.frames[0].metadata.get('struAtomExtras')).to.deep.equal(frame.metadata.get('struAtomExtras'));
    expect(decodeBackup('a.xyz',JSON.stringify([frame.toJSON()])).frames[0].atoms.length).to.equal(3);
    expect(() => decodeBackup('a.xyz','{}')).to.throw();
  });

  for (const [name, parser, data] of [
    ['XDATCAR',new XDATCARParser(),fixture('xdatcar')],
    ['OUTCAR',new OUTCARParser(),fixture('outcar')+'\nfree energy TOTEN = -20 eV\n'],
    ['QE',new QEParser(),'Program PWSCF\nnumber of atoms/cell = 1\nATOMIC_POSITIONS (angstrom)\nH 0 0 0\n\n! total energy = -1 Ry\n'],
  ] as const) {
    it(name+' index agrees with eager frames', () => {
      const eager = parser.parseTrajectory(data);
      const store = new FrameIndex();
      const frames = parser.parseTrajectory(data,store);
      expect(store.resident.length).to.equal(0);
      expect(frames.length).to.equal(eager.length);
      frames.forEach((f,i) => {
        expect(f.atoms.map(a=>[a.element,a.x,a.y,a.z])).to.deep.equal(eager[i].atoms.map(a=>[a.element,a.x,a.y,a.z]));
        expect(f.metadata.get('energyEv')).to.equal(eager[i].metadata.get('energyEv'));
      });
    });
  }

  it('restores the correct frame on consecutive undo and redo', () => {
    const traj = new TrajectoryManager(new XYZParser().parseTrajectory(text,new FrameIndex(2)));
    const renderer = new RenderMessageBuilder(traj.activeStructure);
    const history = new UndoManager(10,5000,traj);
    for (const i of [0,2]) {
      traj.setActiveIndex(i);
      history.push(traj.beginEdit());
      traj.activeStructure.atoms[0].x += 10;
      traj.commitEdit();
    }
    traj.setActiveIndex(7);
    for (const index of [2,0]) {
      history.applyUndo(traj,renderer,()=>{});
      expect(traj.activeIndex).to.equal(index);
      expect(traj.activeStructure.atoms[0].x).to.equal(index);
    }
    for (const index of [0,2]) {
      history.applyRedo(traj,renderer,()=>{});
      expect(traj.activeIndex).to.equal(index);
      expect(traj.activeStructure.atoms[0].x).to.equal(index+10);
    }
    expect(traj.frames[7].atoms[0].x).to.equal(7);
  });

  it('warns only for populated fields and unsupported representations', () => {
    const frame = FileManager.loadStructure('water.stru',fixture('stru'));
    frame.atoms[0].fixed = true;
    expect(FileManager.exportWarnings([frame],'stru')).to.deep.equal([]);
    expect(FileManager.exportWarnings([frame],'xyz').join(' ')).to.match(/ABACUS.*constraints/);
    expect(FileManager.exportWarnings([frame],'inp')).to.include('Periodic unit cell');
  });

  it('only omits duplicated IPC geometry in unreplicated cells', () => {
    const frame = FileManager.loadStructure('water.stru',fixture('stru'));
    const builder = new RenderMessageBuilder(frame);
    expect(builder.getRenderMessage(true).reuseBaseGeometry).to.equal(true);
    frame.supercell = [2,1,1];
    const expanded = builder.getRenderMessage(true);
    expect(expanded.reuseBaseGeometry).to.be.undefined;
    expect(expanded.data.renderAtoms).to.have.length(6);
  });
});
