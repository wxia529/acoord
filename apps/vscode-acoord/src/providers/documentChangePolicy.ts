import type { Structure } from '../models/structure.js';
import type { WebviewToExtensionMessage } from '../shared/protocol.js';

type WebviewCommand = WebviewToExtensionMessage['command'];

const DOCUMENT_MUTATION_COMMANDS = new Set<WebviewCommand>([
  'addAtom',
  'insertDummyAtom',
  'insertGhostAtom',
  'applyDisplaySettings',
  'calculateBonds',
  'centerToUnitCell',
  'changeAtoms',
  'clearBonds',
  'clearUnitCell',
  'copyAtoms',
  'createBond',
  'deleteAtom',
  'deleteAtoms',
  'deleteBond',
  'moveAtom',
  'moveGroup',
  'pasteSelection',
  'rotateGroup',
  'setAtomColor',
  'setAtomFixed',
  'setAtomRadius',
  'setAtomsPositions',
  'setBondColor',
  'setBondLength',
  'setBondRadius',
  'setCovalentRadius',
  'setGlobalBondRadius',
  'setSupercell',
  'setUnitCell',
  'toggleUnitCell',
  'updateAtom',
]);

/**
 * Returns true when a webview command is allowed to mark the custom document
 * dirty in VS Code.
 */
export function isDocumentMutationMessage(message: WebviewToExtensionMessage): boolean {
  if (message.command === 'mouseEdit') { return message.finish === true; }
  return DOCUMENT_MUTATION_COMMANDS.has(message.command);
}

/** Capture just the affected rows for edits that cannot change topology. */
export function captureMutation(frame: Structure, message: WebviewToExtensionMessage): unknown {
  switch (message.command) {
    case 'mouseEdit':
      return message.edit.ids.map(id => frame.getAtom(id)?.toJSON());
    case 'moveAtom':
      return frame.getAtom(message.atomId)?.toJSON();
    case 'setAtomsPositions':
      return message.atomPositions.map(({ id }) => frame.getAtom(id)?.toJSON());
    case 'moveGroup':
    case 'rotateGroup':
    case 'setAtomRadius':
    case 'setAtomColor':
      return message.atomIds.map(id => frame.getAtom(id)?.toJSON());
    default:
      return frame.toJSON();
  }
}
