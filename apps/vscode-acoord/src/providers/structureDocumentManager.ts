import { FileRevision } from './fileRevision.js';
import * as vscode from 'vscode';
import * as path from 'path';
import { Structure } from '../models/structure.js';
import { FileManager, type StructureSaveOptions } from '../io/fileManager.js';
import type { QEPositionUnit } from '../io/parsers/qeParser.js';
import type { POSCARCoordinateMode } from '../io/parsers/poscarParser.js';

/**
 * Handles all file I/O for structure documents: loading, saving in-place, and
 * saving to a user-chosen destination.
 */
export class StructureDocumentManager {
  private static readonly revisions = new FileRevision();

  /**
   * Read and parse a structure file.  Returns every frame found in the file.
   * Throws if the file cannot be read or parsed.
   */
  static async load(uri: vscode.Uri): Promise<Structure[]> {
    const raw = await vscode.workspace.fs.readFile(uri);
    const content = new TextDecoder().decode(raw);
    const frames = FileManager.loadEditorFrames(uri.fsPath, content);
    this.revisions.remember(frames, raw);
    return frames;
  }

  /**
   * Write the current structure (or all frames for multi-frame formats) back
   * to its original file path.
   */
  static async save(
    fsPath: string,
    structure: Structure,
    frames: Structure[]
  ): Promise<void> {
    if (FileManager.isReadOnlyFormat(fsPath)) {
      const ext = path.extname(fsPath).slice(1).toLowerCase() || path.basename(fsPath);
      throw new Error(
        `Cannot save to read-only format (${ext}). Use "Save As..." to export to a different format.`
      );
    }
    const content = FileManager.serializeDocument(fsPath, structure, frames);
    const uri = vscode.Uri.file(fsPath);
    const bytes = new TextEncoder().encode(content);
    this.revisions.check(frames, await vscode.workspace.fs.readFile(uri));
    await vscode.workspace.fs.writeFile(uri, bytes);
    this.revisions.remember(frames, bytes);
  }

/**
   * Write frames to a user-chosen destination URI.
   * For multi-frame formats (xyz, xdatcar) the caller should already have
   * resolved which frames to export.
   * @param destination - The target URI to save to
   * @param exportFrames - The frames to save
   * @param format - The explicit format to use (e.g., 'xyz', 'poscar', 'cif')
   */
  static async saveAs(
    destination: vscode.Uri,
    exportFrames: Structure[],
    format: string,
    options?: StructureSaveOptions
  ): Promise<void> {
    if (FileManager.isReadOnlyFormat(destination.fsPath)) {
      const ext = path.extname(destination.fsPath).slice(1).toLowerCase() || path.basename(destination.fsPath);
      throw new Error(
        `Cannot save to read-only format (${ext}). Choose a different format.`
      );
    }
    const resolvedFormat = FileManager.resolveFormat(format, 'xyz');
    if (!await this.confirmExport(exportFrames, resolvedFormat)) { throw new Error('Save As cancelled.'); }
    const content = FileManager.saveStructures(exportFrames, resolvedFormat, options);

    await vscode.workspace.fs.writeFile(
      destination,
      new TextEncoder().encode(content)
    );
  }

  /** Warn before writing a representation that omits source properties. */
  static async confirmExport(frames: Structure[], format: string): Promise<boolean> {
    const losses = FileManager.exportWarnings(frames, format);
    if (!losses.length) { return true; }
    return await vscode.window.showWarningMessage(
      `Export to ${format.toUpperCase()} may lose information`,
      { modal: true, detail: losses.map(item => '• ' + item).join('\n') }, 'Export'
    ) === 'Export';
  }

  /** Ask which coordinate representation to use for a QE input export. */
  static async pickQEPositionUnit(structure: Structure): Promise<QEPositionUnit | null> {
    const choices: Array<{
      id: QEPositionUnit;
      label: string;
    }> = [];
    if (structure.unitCell) {
      choices.push({
        id: 'crystal',
        label: 'Fractional coordinates — crystal',
      });
    }
    choices.push({
      id: 'angstrom',
      label: 'Cartesian coordinates — angstrom',
    });
    const selected = await vscode.window.showQuickPick(choices, {
      placeHolder: 'Select ATOMIC_POSITIONS coordinate type for QE export',
      ignoreFocusOut: true,
    });
    return selected?.id ?? null;
  }

  /** Ask which coordinate representation to use for a VASP export. */
  static async pickVASPCoordinateMode(structure: Structure): Promise<POSCARCoordinateMode | null> {
    const choices: Array<{
      id: POSCARCoordinateMode;
      label: string;
    }> = [];
    if (structure.unitCell) {
      choices.push({ id: 'direct', label: 'Fractional coordinates — Direct' });
    }
    choices.push({ id: 'cartesian', label: 'Cartesian coordinates — Cartesian' });
    const selected = await vscode.window.showQuickPick(choices, {
      placeHolder: 'Select coordinate type for VASP export',
      ignoreFocusOut: true,
    });
    return selected?.id ?? null;
  }

  /**
   * Show a quick-pick asking the user whether to export the current frame or
   * the whole trajectory.  Returns `null` if the user cancelled.
   */
  static async pickTrajectoryExportFrames(
    frames: Structure[],
    currentStructure: Structure,
    currentIndex: number,
    formatLabel: string
  ): Promise<Structure[] | null> {
    if (frames.length <= 1) {
      return [currentStructure];
    }
    const selected = await vscode.window.showQuickPick(
      [
        {
          id: 'current',
          label: `Current Frame (${currentIndex + 1}/${frames.length})`,
        },
        {
          id: 'all',
          label: `Whole Trajectory (${frames.length} frames)`,
        },
      ],
      {
        placeHolder: `Select ${formatLabel} export scope`,
        ignoreFocusOut: true,
      }
    );
    if (!selected) {
      return null;
    }
    return selected.id === 'all' ? frames : [currentStructure];
  }

  /** Return the default file name (without directory) for "Save As". */
  static defaultSaveAsFileName(sourceFsPath: string, format: string): string {
    const baseName = path.basename(sourceFsPath, path.extname(sourceFsPath));
    const noExtensionFormats = ['poscar', 'vasp', 'stru'];
    const isNoExtensionFormat = noExtensionFormats.includes(format.toLowerCase());
    return isNoExtensionFormat
      ? baseName || 'structure'
      : `${baseName || 'structure'}.${format}`;
  }
}
