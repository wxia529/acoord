import { resolveMouseEdit } from 'acoord-core/mouseEdit.js';
import type { MouseEditMessage, MousePreviewMessage } from '../shared/protocol.js';
import type { TrajectoryManager } from '../providers/trajectoryManager.js';
import type { UndoManager } from '../providers/undoManager.js';
import type { AtomEditService } from './atomEditService.js';

/** Resolve absolute positions on the unmodified frame; create one undo entry only on release. */
export function dispatchMouseEdit(
  trajectory: Pick<TrajectoryManager, 'activeStructure' | 'commitEdit' | 'isEditing'>,
  undo: Pick<UndoManager, 'push'>,
  atoms: Pick<AtomEditService, 'setAtomPositions'>,
  message: MouseEditMessage,
): MousePreviewMessage | undefined {
  const { request, edit, finish } = message;
  try {
    const structure = trajectory.activeStructure;
    if (!Array.isArray(edit?.ids) || !edit.ids.every(id => typeof id === 'string')) {
      throw new Error('Expected atom IDs.');
    }
    const positions = resolveMouseEdit(structure, edit);
    const atomPositions = Array.from(positions, ([id, [x, y, z]]) => ({ id, x, y, z }));
    if (finish !== true) { return { command: 'mousePreview', request, atomPositions }; }
    const changed = atomPositions.some(({id, x, y, z}) => {
      const atom = structure.getAtom(id);
      return atom && (atom.x !== x || atom.y !== y || atom.z !== z);
    });
    if (!changed) { return; }
    undo.push(structure);
    const editing = trajectory.isEditing;
    atoms.setAtomPositions(atomPositions);
    if (!editing) { trajectory.commitEdit(); }
    return undefined;
  } catch (error) {
    return { command: 'mousePreview', request, atomPositions: [], error: error instanceof Error ? error.message : String(error) };
  }
}
