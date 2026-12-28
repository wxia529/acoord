import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import { Structure } from '../models/structure.js';
import { RenderMessageBuilder } from '../renderers/renderMessageBuilder.js';
import { ColorSchemeManager } from '../config/colorSchemeManager.js';
import { DisplaySettings } from '../config/types.js';
import { getDefaultDisplaySettings } from '../config/defaults.js';
import { decodeBackup, encodeBackup } from '../io/editorBackup.js';
import { FileManager } from '../io/fileManager.js';
import { UndoManager } from './undoManager.js';
import { TrajectoryManager } from './trajectoryManager.js';
import { StructureDocumentManager } from './structureDocumentManager.js';
import { SelectionService } from '../services/selectionService.js';
import { BondService } from '../services/bondService.js';
import { AtomEditService } from '../services/atomEditService.js';
import { UnitCellService } from '../services/unitCellService.js';
import { MessageRouter } from '../services/messageRouter.js';
import { DisplayConfigService } from '../services/displayConfigService.js';
import { DocumentService } from '../services/documentService.js';
import { ClipboardService } from '../services/clipboardService.js';
import { captureMutation, isDocumentMutationMessage } from './documentChangePolicy.js';

import type { ExtensionToWebviewMessage, WebviewToExtensionMessage } from '../shared/protocol.js';

export class StructureDocument implements vscode.CustomDocument {
  /** Frames restored from a hot-exit backup, if one was present at open time. */
  backupFrames?: Structure[];
  backupActiveIndex?: number;

  constructor(readonly uri: vscode.Uri) {}

  dispose(): void {
    // No additional resources to release beyond what the provider tracks
  }
}

class EditorSession {
  messageRouter!: MessageRouter;
  
  constructor(
    readonly key: string,
    readonly document: StructureDocument,
    readonly webviewPanel: vscode.WebviewPanel,
    readonly renderer: RenderMessageBuilder,
    readonly trajectoryManager: TrajectoryManager,
    readonly undoManager: UndoManager,
    readonly selectionService: SelectionService,
    readonly bondService: BondService,
    readonly atomEditService: AtomEditService,
    readonly unitCellService: UnitCellService,
    readonly documentService: DocumentService,
    readonly displayConfigService: DisplayConfigService,
    displaySettings?: DisplaySettings
  ) {
    this.displaySettings = displaySettings;
  }

  displaySettings?: DisplaySettings;
  energySource?: Structure[];
  dragging = false;
  localEdits = 0;
  
  getColorScheme() {
    return this.renderer.getColorScheme();
  }
}

export class StructureEditorProvider implements vscode.CustomEditorProvider<StructureDocument> {
  private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<
    vscode.CustomDocumentEditEvent<StructureDocument> |
      vscode.CustomDocumentContentChangeEvent<StructureDocument>
  >();
  readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;
  private sessions = new Map<string, EditorSession>();
  private nextSessionId = 0;
  private readonly clipboardService: ClipboardService;

  constructor(
    private context: vscode.ExtensionContext,
    private colorSchemeManager: ColorSchemeManager
  ) {
    this.clipboardService = new ClipboardService();
  }

  /**
   * Structure currently held by the open editor session for `uri`.
   *
   * Commands such as the BSSE generator must see the in-memory (possibly
   * unsaved) structure, not the stale file on disk.
   */
  getStructureForUri(uri: vscode.Uri): Structure | undefined {
    const target = uri.toString();
    for (const session of this.sessions.values()) {
      if (session.document.uri.toString() === target) {
        return session.trajectoryManager.activeStructure;
      }
    }
    return undefined;
  }

  async openCustomDocument(
    uri: vscode.Uri,
    openContext: vscode.CustomDocumentOpenContext,
    _token: vscode.CancellationToken
  ): Promise<StructureDocument> {
    const document = new StructureDocument(uri);
    if (openContext.backupId) {
      try {
        const backupUri = vscode.Uri.parse(openContext.backupId);
        const raw = await vscode.workspace.fs.readFile(backupUri);
        const backup = decodeBackup(uri.fsPath, new TextDecoder().decode(raw));
        document.backupFrames = backup.frames;
        document.backupActiveIndex = backup.activeIndex;
      } catch (error) {
        throw new Error(`Could not restore unsaved edits: ${String(error)}`);
      }
    }
    return document;
  }

  async resolveCustomEditor(
    document: StructureDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    let frames: Structure[];
    try {
      frames = document.backupFrames ?? await StructureDocumentManager.load(document.uri);
    } catch (error) {
      vscode.window.showErrorMessage(
        `Failed to load structure: ${error instanceof Error ? error.message : String(error)}`
      );
      return;
    }
    if (!frames || frames.length === 0) {
      vscode.window.showErrorMessage('Failed to load structure: no frame found.');
      return;
    }
    const initialFrameIndex = document.backupActiveIndex ?? TrajectoryManager.defaultFrameIndex(frames);

    const key = `session_${++this.nextSessionId}`;
    const traj = new TrajectoryManager(frames, initialFrameIndex);
    const renderer = new RenderMessageBuilder(traj.activeStructure);
    renderer.setTrajectoryFrameInfo(traj.activeIndex, traj.frameCount);

    const undoMaxDepth = vscode.workspace
      .getConfiguration('acoord')
      .get<number>('undoMaxDepth', 100);
    const undoManager = new UndoManager(undoMaxDepth, undefined, traj);
    const selectionService = new SelectionService(renderer);
    const bondService = new BondService(renderer, traj, undoManager, selectionService);
    const atomEditService = new AtomEditService(renderer, traj, undoManager);
    const unitCellService = new UnitCellService(renderer, traj, undoManager);
    const documentService = new DocumentService();
    const displayConfigService = new DisplayConfigService();
    const displaySettings = getDefaultDisplaySettings();

    // Create session without messageRouter first to avoid circular dependency
    const session = new EditorSession(
      key,
      document,
      webviewPanel,
      renderer,
      traj,
      undoManager,
      selectionService,
      bondService,
      atomEditService,
      unitCellService,
      documentService,
      displayConfigService,
      displaySettings
    );

    if (document.backupFrames) { session.localEdits = 1; }

    // Set up displayConfigService session ref
    displayConfigService.setSessionRef(session);

    // Set up atomEditService session ref for applyDisplaySettings
    atomEditService.setSessionRef(session);

    // Create messageRouter with all required dependencies
    const messageRouter = new MessageRouter(
      renderer,
      traj,
      undoManager,
      selectionService,
      bondService,
      atomEditService,
      unitCellService,
      documentService,
      displayConfigService,
      this.clipboardService,
      this.colorSchemeManager,
      key,
      document.uri.fsPath,
      webviewPanel,
      () => this.renderStructure(session),
      () => selectionService.clearSelection(),
    );

    // Set messageRouter in session after construction (messageRouter depends on session callbacks)
    session.messageRouter = messageRouter;

    this.sessions.set(key, session);

    webviewPanel.webview.options = {
      enableScripts: true,
    };

    webviewPanel.webview.html = await this.getWebviewContent(webviewPanel.webview);

    webviewPanel.webview.onDidReceiveMessage(
      (message) => this.handleWebviewMessage(message, session),
      undefined,
      this.context.subscriptions
    );

    const saveListener = vscode.workspace.onDidSaveTextDocument(
      async (savedDoc) => {
        if (savedDoc.uri.fsPath !== session.document.uri.fsPath) {
          return;
        }
        try {
          if (session.localEdits || session.dragging) {
            void vscode.window.showWarningMessage('Source changed. ACoord kept your edits. Save As or reload the source.');
            return;
          }
          const updatedFrames = await StructureDocumentManager.load(savedDoc.uri);
          if (session.localEdits || session.dragging) { return; }
          if (!updatedFrames || updatedFrames.length === 0) {
            return;
          }
          const idx = TrajectoryManager.defaultFrameIndex(updatedFrames);
          session.trajectoryManager.set(updatedFrames, idx);
          session.undoManager.clear();
          renderer.setStructure(updatedFrames[idx]);
          renderer.setShowUnitCell(!!updatedFrames[idx].unitCell);
          renderer.setTrajectoryFrameInfo(idx, updatedFrames.length);
          selectionService.clearSelection();
          this.renderStructure(session);
        } catch (error) {
          vscode.window.showErrorMessage(
            `Failed to reload structure: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    );

    this.renderStructure(session);

    webviewPanel.onDidDispose(() => {
      this.sessions.delete(key);
      saveListener.dispose();
    });
  }

  private async handleWebviewMessage(
    message: WebviewToExtensionMessage,
    session: EditorSession
  ) {
    const { messageRouter } = session;

    if (message.command === 'saveStructure') {
      await vscode.commands.executeCommand('workbench.action.files.save');
      return;
    }

    if (message.command === 'undo' || message.command === 'redo') {
      await vscode.commands.executeCommand(message.command);
      return;
    }

    const isPreviewDrag =
      (message.command === 'mouseEdit' && !message.finish) ||
      (message.command === 'moveAtom' && message.preview === true) ||
      (message.command === 'moveGroup' && message.preview === true) ||
      (message.command === 'setAtomsPositions' && message.preview === true);
    const isMutation = !isPreviewDrag && isDocumentMutationMessage(message)
      && !(message.command === 'setAtomsPositions' && session.dragging);
    // clearBonds is the only operation that also edits inactive frames.
    const clearingOtherFrames = message.command === 'clearBonds' &&
      session.trajectoryManager.residentFrames.some(frame => frame.bonds.length > 0 || frame.periodicBondImages.size > 0);
    const before = isMutation
      ? captureMutation(session.trajectoryManager.activeStructure, message)
      : undefined;
    if (message.command === 'beginDrag') {
      session.dragging = true;
    }
    if (session.dragging && message.command === 'setTrajectoryFrame') {
      this.renderStructure(session);
      return;
    }
    const original = message.command === 'endDrag' && session.dragging
      ? session.trajectoryManager.editSnapshot : null;
    const handled = await messageRouter.route(message);

    if (handled) {
      if (message.command === 'setSelection' || message.command === 'selectAtom' ||
          message.command === 'selectBond' || message.command === 'setBondSelection') {
        await session.webviewPanel.webview.postMessage({
          command: 'selectionChanged',
          ...session.selectionService.getState(),
        } satisfies ExtensionToWebviewMessage);
        return;
      }
      if (message.command === 'getState') {
        session.energySource = undefined;
      }
      if (['requestFigure', 'saveFigureStyle', 'copySelection', 'saveRenderedImage', 'saveStructureAs', 'openSource', 'reloadStructure', 'loadColorScheme'].includes(message.command)) {
        return;
      }
      if (message.command === 'endDrag') {
        session.dragging = false;
        if (message.cancelled) {
          this.renderStructure(session);
        } else if (original && !isDeepStrictEqual(original.toJSON().atoms,
          session.trajectoryManager.activeStructure.toJSON().atoms)) {
          session.undoManager.push(original);
          this.notifyDocumentChanged(session, 'Drag');
        }
        return;
      } else if (message.command !== 'beginDrag') {
        // Preview drag messages update the extension model but must NOT trigger
        // a renderStructure() round-trip back to the webview.  The webview
        // maintains its own local visual via renderer.updateAtomPosition() which
        // already updates bond cylinders incrementally.  Sending a full render
        // message on every pointermove frame would cause the IPC latency to
        // fight the local preview, producing the drag-stutter bug.
        // See DEVELOPMENT.md §12.3 and §15.3.
        if (!isPreviewDrag) {
          if (isMutation && (clearingOtherFrames || !isDeepStrictEqual(before, captureMutation(session.trajectoryManager.activeStructure, message)))) {
            this.notifyDocumentChanged(session, `Command: ${message.command}`);
          }
          this.renderStructure(session);
        }
      }
      return;
    }
  }

  private undoLastEdit(session: EditorSession) {
    const { renderer, trajectoryManager: traj, undoManager: undo, selectionService } = session;
    const applied = undo.applyUndo(traj, renderer, () => selectionService.clearSelection());
    if (applied) {
      this.renderStructure(session);
    }
  }

  private redoLastEdit(session: EditorSession) {
    const { renderer, trajectoryManager: traj, undoManager: undo, selectionService } = session;
    const applied = undo.applyRedo(traj, renderer, () => selectionService.clearSelection());
    if (applied) {
      this.renderStructure(session);
    }
  }

  private renderStructure(session: EditorSession) {
    const { renderer, trajectoryManager: traj, webviewPanel } = session;
    renderer.setTrajectoryFrameInfo(traj.activeIndex, traj.frameCount);

    // Sync display settings to the renderer so getAtomGeometry/getBondGeometry
    // can use them for color resolution via getColorForElement().
    if (session.displaySettings) {
      renderer.setOptions({ displaySettings: session.displaySettings });
    }

    const message = renderer.getRenderMessage(true);
    if (session.energySource !== traj.frames) {
      session.energySource = traj.frames;
      const values = traj.energies;
      let minIndex = -1;
      let min = Infinity;
      let max = -Infinity;
      values.forEach((value, index) => {
        if (value === null) { return; }
        if (value < min) { min = value; minIndex = index; }
        max = Math.max(max, value);
      });
      message.energySeries = minIndex < 0 ? { values: [], minIndex, max: 0 } : { values, minIndex, max };
    }

    if (session.displaySettings) {
      message.displaySettings = session.displaySettings;
    }

    webviewPanel.webview.postMessage(message);
  }

  private notifyDocumentChanged(session: EditorSession, label: string = 'Structure modified'): void {
    session.localEdits++;
    this._onDidChangeCustomDocument.fire({
      document: session.document,
      undo: async () => {
        this.undoLastEdit(session);
      },
      redo: async () => {
        this.redoLastEdit(session);
      },
      label,
    });
  }

  private async getWebviewContent(webview: vscode.Webview): Promise<string> {
    const csp = `default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'unsafe-eval'; connect-src 'none'; worker-src 'none'; font-src 'none'; object-src 'none';`;
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'media', 'webview', 'styles.css')
    );
    const webviewUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'out', 'webview', 'webview.js')
    );

    const templateUri = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'webview', 'index.html');
    const templateBytes = await vscode.workspace.fs.readFile(templateUri);
    let html = Buffer.from(templateBytes).toString('utf8');
    html = html.replace(/\{\{csp\}\}/g, csp);
    html = html.replace(/\{\{stylesUri\}\}/g, styleUri.toString());
    html = html.replace(/\{\{webviewUri\}\}/g, webviewUri.toString());
    return html;
  }

  saveCustomDocument(
    document: StructureDocument,
    _cancellationToken: vscode.CancellationToken
  ): Thenable<void> {
    const session = this.findSessionByDocument(document);
    if (session) {
      const revision = session.localEdits;
      return session.documentService.saveStructure(session.document.uri.fsPath, session.trajectoryManager.activeStructure,
        session.trajectoryManager.frames).then(() => {
        if (session.localEdits === revision) { session.localEdits = 0; }
      });
    }
    return Promise.resolve();
  }

  private findSessionByDocument(document: StructureDocument): EditorSession | undefined {
    for (const session of this.sessions.values()) {
      if (session.document === document) {
        return session;
      }
    }
    return undefined;
  }

  async saveCustomDocumentAs(
    document: StructureDocument,
    destination: vscode.Uri,
    _cancellationToken: vscode.CancellationToken
  ): Promise<void> {
    const session = this.findSessionByDocument(document);
    if (!session) {
      return;
    }
    const traj = session.trajectoryManager;
    const format = FileManager.resolveFormat(destination.fsPath, 'xyz');
    try {
      let exportFrames: Structure[] = [traj.activeStructure];
      if (FileManager.supportsTrajectoryExport(format) && traj.frameCount > 1) {
        const chosen = await StructureDocumentManager.pickTrajectoryExportFrames(
          traj.frames,
          traj.activeStructure,
          traj.activeIndex,
          format.toUpperCase()
        );
        if (!chosen) {
          throw new Error('Save As cancelled.');
        }
        exportFrames = chosen;
      }
      const qePositionUnit = format === 'in' || format === 'pwi'
        ? await StructureDocumentManager.pickQEPositionUnit(exportFrames[0])
        : undefined;
      if ((format === 'in' || format === 'pwi') && !qePositionUnit) {
        throw new Error('Save As cancelled.');
      }
      const vaspCoordinateMode = format === 'poscar' || format === 'vasp'
        ? await StructureDocumentManager.pickVASPCoordinateMode(exportFrames[0])
        : undefined;
      if ((format === 'poscar' || format === 'vasp') && !vaspCoordinateMode) {
        throw new Error('Save As cancelled.');
      }
      if (document.uri.toString() === destination.toString() && exportFrames.length < traj.frameCount) {
        throw new Error('Choose another file to export a subset of the trajectory.');
      }
      await StructureDocumentManager.saveAs(destination, exportFrames, format, {
        qePositionUnit: qePositionUnit ?? undefined,
        vaspCoordinateMode: vaspCoordinateMode ?? undefined,
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'Save As cancelled.') {
        throw error;
      }
      vscode.window.showErrorMessage(
        `Failed to export structure: ${error instanceof Error ? error.message : String(error)}`
      );
      throw error;
    }
  }

  async revertCustomDocument(
    document: StructureDocument,
    _cancellationToken: vscode.CancellationToken
  ): Promise<void> {
    const session = this.findSessionByDocument(document);
    if (!session) {
      return;
    }

    try {
      const updatedFrames = await StructureDocumentManager.load(document.uri);
      if (!updatedFrames || updatedFrames.length === 0) {
        vscode.window.showErrorMessage('Failed to reload structure: no frame found.');
        return;
      }
      const idx = TrajectoryManager.defaultFrameIndex(updatedFrames);
      session.trajectoryManager.set(updatedFrames, idx);
      session.localEdits = 0;
      session.undoManager.clear();
      session.renderer.setStructure(updatedFrames[idx]);
      session.renderer.setShowUnitCell(!!updatedFrames[idx].unitCell);
      session.renderer.setTrajectoryFrameInfo(idx, updatedFrames.length);
      session.selectionService.clearSelection();
      this.renderStructure(session);
    } catch (error) {
      vscode.window.showErrorMessage(
        `Failed to revert document: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  async backupCustomDocument(
    document: vscode.CustomDocument,
    context: vscode.CustomDocumentBackupContext,
    _cancellationToken: vscode.CancellationToken
  ): Promise<vscode.CustomDocumentBackup> {
    const backupUri = context.destination;
    const session = this.findSessionByDocument(document as StructureDocument);
    if (session) {
      const data = encodeBackup(session.trajectoryManager.frames, session.trajectoryManager.activeIndex);
      await vscode.workspace.fs.writeFile(backupUri, Buffer.from(data));
    }
    return {
      id: backupUri.toString(),
      delete: async () => {
        try {
          await vscode.workspace.fs.delete(backupUri, { useTrash: false });
        } catch {
          // Ignore delete errors for missing or already-removed backups.
        }
      },
    };
  }

  async getCurrentDisplaySettings(): Promise<DisplaySettings | null> {
    for (const session of this.sessions.values()) {
      if (session.displaySettings) {
        return session.displaySettings;
      }
    }
    return null;
  }
}
