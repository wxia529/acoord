import { expect } from 'chai';
import { Atom } from '../../../models/atom.js';
import { Structure } from '../../../models/structure.js';
import { TrajectoryManager } from '../../../providers/trajectoryManager.js';
import { UndoManager } from '../../../providers/undoManager.js';
import { RenderMessageBuilder } from '../../../renderers/renderMessageBuilder.js';
import { AtomEditService } from '../../../services/atomEditService.js';
import { dispatchMouseEdit } from '../../../services/mouseEdit.js';
import { isDocumentMutationMessage, captureMutation } from '../../../providers/documentChangePolicy.js';
import { MouseBridge } from '../../../../media/webview/src/mouseBridge.js';
import type { MouseEditMessage, MousePreviewMessage } from '../../../shared/protocol.js';

function fixture(): {
  frame: Structure;
  undo: UndoManager;
  trajectory: TrajectoryManager;
  message: MouseEditMessage;
  send(message: MouseEditMessage): MousePreviewMessage | undefined;
} {
  const frame = new Structure('mouse');
  frame.addAtom(new Atom('C', 0, 0, 0));
  frame.addAtom(new Atom('O', 1.2, 0, 0));
  frame.addAtom(new Atom('H', 1.2, 1, 0));
  const trajectory = new TrajectoryManager([frame]);
  const undo = new UndoManager();
  const service = new AtomEditService(new RenderMessageBuilder(frame), trajectory, undo);
  const message: MouseEditMessage = {
    command: 'mouseEdit', request: 1, finish: false,
    edit: { ids: frame.atoms.slice(0,2).map(atom => atom.id), kind: 'distance', delta: [0.16,0,0], snap: 'grid' },
  };
  return { frame, undo, trajectory, message, send: message => dispatchMouseEdit(trajectory, undo, service, message) };
}

describe('VS Code mouse edit protocol', () => {
  it('previews against a stable frame, then commits one absolute snap and one undo snapshot', () => {
    const { frame, undo, trajectory, message, send } = fixture();
    expect(isDocumentMutationMessage(message)).to.equal(false);
    const pos = send(message);
    expect(pos?.command).to.equal('mousePreview');
    expect(pos?.request).to.equal(1);
    expect(pos?.atomPositions[0].x).to.be.closeTo(1.4, 1e-9);
    expect(send(message)).to.deep.equal(pos);
    expect(frame.atoms[1].x).to.equal(1.2);
    expect(undo.depth).to.equal(0);
    expect(trajectory.isEditing).to.equal(false);
    message.finish = true;
    expect(isDocumentMutationMessage(message)).to.equal(true);
    const before = captureMutation(frame, message);
    expect(send(message)).to.equal(undefined);
    expect(captureMutation(frame, message)).not.to.deep.equal(before);
    expect(trajectory.activeStructure.atoms[1].x).to.be.closeTo(1.4, 1e-9);
    expect(trajectory.isEditing).to.equal(false);
    expect(undo.depth).to.equal(1);
    expect(undo.pop()?.atoms[1].x).to.equal(1.2);
  });

  it('does not create history entries on a no-op, invalid gesture or invalid atom', () => {
    const { frame, undo, message, send } = fixture();
    message.finish = true;
    message.edit.delta = [0,0,0];
    expect(send(message)).to.equal(undefined);
    message.edit.delta[0] = Number.NaN;
    expect(send(message)?.error).to.be.a('string');
    message.edit.delta[0] = 1;
    message.edit.ids[0] = 'missing';
    expect(send(message)?.error).to.be.a('string');
    expect(undo.depth).to.equal(0);
    expect(frame.atoms[1].x).to.equal(1.2);
  });

  it('ignores stale replies, rolls back cancelled previews and drops old replies after render', () => {
    const { frame, message, send } = fixture();
    const requests: MouseEditMessage[] = [];
    const errors: string[] = [];
    const site = frame.atoms[1];
    let x = site.x;
    const bridge = new MouseBridge(request => requests.push(request), id => ({id, x, y:0, z:0}),
      positions => { x = positions[0].x; }, error => errors.push(error));
    bridge.edit(message.edit, false);
    bridge.edit({ ...message.edit, delta:[0.36,0,0] }, false);
    const old = send(requests[0]);
    const current = send(requests[1]);
    if (!old || !current) throw new Error('Missing preview reply');
    bridge.preview(current);
    bridge.preview(old);
    expect(x).to.be.closeTo(1.6, 1e-8);
    bridge.cancel();
    bridge.preview(current);
    expect(x).to.equal(1.2);
    bridge.edit(message.edit, false);
    bridge.preview({ command: 'mousePreview', request: requests[2].request, atomPositions: [], error: 'Invalid distance' });
    expect(errors).to.deep.equal(['Invalid distance']);
    bridge.reset();
    bridge.preview(old);
    expect(x).to.equal(1.2);
  });
});
