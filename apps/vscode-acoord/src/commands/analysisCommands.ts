import * as vscode from 'vscode';
import * as path from 'node:path';
import { FileManager } from '../io/fileManager.js';
import { compareStructures } from '../services/structureComparison.js';
import { checkAbacus } from '../services/abacusPreflight.js';
import type { Structure } from '../models/structure.js';

async function read(uri: vscode.Uri): Promise<string> {
  return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
}

async function pickStructure(title: string): Promise<{ structure: Structure; name: string } | undefined> {
  const [uri] = await vscode.window.showOpenDialog({ title, canSelectMany: false }) ?? [];
  if (!uri) { return; }
  const frames = FileManager.loadStructures(uri.fsPath, await read(uri));
  let index = 0;
  if (frames.length > 1) {
    const frame = await vscode.window.showInputBox({
      title: `${title} · Frame 1–${frames.length}`, value: String(frames.length),
      validateInput: s => Number.isInteger(+s) && +s >= 1 && +s <= frames.length ? null : 'Invalid frame',
    });
    if (!frame) { return; }
    index = Number(frame) - 1;
  }
  return { structure: frames[index], name: `${uri.fsPath} · frame ${index + 1}` };
}

async function compare(): Promise<void> {
  const a = await pickStructure('Reference structure');
  if (!a) { return; }
  const b = await pickStructure('Target structure');
  if (!b) { return; }
  const modes = ['Cartesian · raw coordinates'];
  if (a.structure.unitCell && b.structure.unitCell) {
    modes.unshift('Periodic · nearest image in target cell, excluding homogeneous strain');
  }
  const mode = await vscode.window.showQuickPick(modes, {
    title: 'Match by row · verify identical atom order · no rigid alignment',
  });
  if (!mode) { return; }
  const result = compareStructures(a.structure, b.structure, mode.startsWith('Periodic'));
  const fmt = (n: number): string => n.toFixed(6);
  const rows = [
    'ACoord · Target − reference (Å)', a.name, b.name, mode,
    'Matched by row and element/role. No rigid alignment or permutation search.',
    `RMSD ${fmt(result.rmsd)} Å    Max ${fmt(result.maximum)} Å    ΔV ${result.volumeChange === undefined ? '—' : fmt(result.volumeChange) + ' Å³'}`,
    '', 'Row\tAtom\tdx\tdy\tdz\t|d|\tRelative displacement',
    ...result.rows.sort((x, y) => y.distance - x.distance).map(row =>
      [row.index, row.element, ...row.vector.map(fmt), fmt(row.distance),
        '█'.repeat(Math.round(24 * row.distance / (result.maximum || 1)))].join('\t')),
  ];
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: rows.join('\n') }));
}

async function preflight(collection: vscode.DiagnosticCollection): Promise<void> {
  const [folder] = await vscode.window.showOpenDialog({
    title: 'ABACUS calculation directory', canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
  }) ?? [];
  if (!folder) { return; }
  collection.clear();
  const resolve = (file: string): vscode.Uri => path.isAbsolute(file)
    ? folder.with({ path: vscode.Uri.file(file).path }) : vscode.Uri.joinPath(folder, file);
  const input = await read(resolve('INPUT'));
  const struUri = resolve(input.match(/^\s*stru_file\s+([^\s#]+)/m)?.[1] ?? 'STRU');
  const stru = await read(struUri);
  const issues = await checkAbacus(input, stru, async file => {
    try { return !!((await vscode.workspace.fs.stat(resolve(file))).type & vscode.FileType.File); }
    catch { return false; }
  });
  for (const file of ['INPUT', 'STRU'] as const) {
    const uri = file === 'INPUT' ? resolve(file) : struUri;
    collection.set(uri, issues.filter(issue => issue.file === file).map(issue => {
      const line = Math.max(0, issue.line);
      return new vscode.Diagnostic(new vscode.Range(line, 0, line, 1), issue.message, vscode.DiagnosticSeverity.Warning);
    }));
  }
  if (issues.length) { await vscode.commands.executeCommand('workbench.actions.view.problems'); }
  else { void vscode.window.showInformationMessage('ABACUS: no issues found by basic input and file checks.'); }
}

/** Register read-only analysis commands and their diagnostic lifetime. */
export function registerAnalysisCommands(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection('ACoord ABACUS');
  const register = (name: string, action: () => Promise<void>): vscode.Disposable =>
    vscode.commands.registerCommand(name, async () => {
      try { await action(); }
      catch (error) { void vscode.window.showErrorMessage(`ACoord: ${error instanceof Error ? error.message : String(error)}`); }
    });
  context.subscriptions.push(diagnostics, register('acoord.compareStructures', compare),
    register('acoord.abacusPreflight', () => preflight(diagnostics)));
}
