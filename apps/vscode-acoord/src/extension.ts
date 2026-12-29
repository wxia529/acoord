import { fieldName, isField } from 'acoord-core/io/fileSession.js';
import { registerVolume } from './commands/volume.js';
/**
 * ACoord - Atomic Coordinates
 * Main extension activation and command registration
 */

import * as vscode from 'vscode';
import { StructureEditorProvider } from './providers/structureEditorProvider.js';
import { Structure } from './models/structure.js';
import { Atom } from './models/atom.js';
import { UnitCell } from './models/unitCell.js';
import { FileManager } from './io/fileManager.js';
import { ColorSchemeManager } from './config/colorSchemeManager.js';
import { ConfigMigration } from './config/configMigration.js';
import { StructureDocumentManager } from './providers/structureDocumentManager.js';
import { registerAnalysisCommands } from './commands/analysisCommands.js';
import { registerAbacusCommands } from './commands/abacusCommands.js';

export function activate(context: vscode.ExtensionContext) {
  console.log('ACoord extension is now active!');

  const configMigration = new ConfigMigration(context);
  configMigration.run().catch(console.error);

  const colorSchemeManager = new ColorSchemeManager(context);
  
  const editorProvider = new StructureEditorProvider(context, colorSchemeManager);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      'acoord.structureEditor',
      editorProvider,
      {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
        supportsMultipleEditorsPerDocument: true,
      }
    )
  );
  
  registerAnalysisCommands(context);
  registerVolume(context);
  registerAbacusCommands(context, editorProvider);

  colorSchemeManager.initialize().catch(console.error);
  
  context.subscriptions.push({
    dispose: () => colorSchemeManager.dispose()
  });

  // Command: Create new molecule
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'acoord.createNewMolecule',
      async () => {
        const name = await vscode.window.showInputBox({
          prompt: 'Enter molecule name',
          value: 'molecule',
        });

        if (!name) {return;}

        const structure = new Structure(name, false);
        const content = FileManager.saveStructure(structure, 'xyz');

        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        if (!workspaceFolder) {
          vscode.window.showErrorMessage('No workspace folder open');
          return;
        }

        const fileName = `${name}.xyz`;
        const fileUri = vscode.Uri.joinPath(workspaceFolder.uri, fileName);

        await vscode.workspace.fs.writeFile(
          fileUri,
          new TextEncoder().encode(content)
        );

        const doc = await vscode.workspace.openTextDocument(fileUri);
        await vscode.window.showTextDocument(doc, {
          viewColumn: vscode.ViewColumn.One,
        });
      }
    )
  );

  // Command: Create new crystal
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'acoord.createNewCrystal',
      async () => {
        const name = await vscode.window.showInputBox({
          prompt: 'Enter crystal name',
          value: 'crystal',
        });

        if (!name) {return;}

        const structure = new Structure(name, true);
        structure.unitCell = new UnitCell(5.0, 5.0, 5.0, 90, 90, 90);

        // Add some example atoms
        structure.addAtom(new Atom('C', 0.0, 0.0, 0.0));
        structure.addAtom(new Atom('C', 0.5, 0.5, 0.0));
        structure.addAtom(new Atom('C', 0.5, 0.0, 0.5));
        structure.addAtom(new Atom('C', 0.0, 0.5, 0.5));

        const content = FileManager.saveStructure(structure, 'cif');

        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        if (!workspaceFolder) {
          vscode.window.showErrorMessage('No workspace folder open');
          return;
        }

        const fileName = `${name}.cif`;
        const fileUri = vscode.Uri.joinPath(workspaceFolder.uri, fileName);

        await vscode.workspace.fs.writeFile(
          fileUri,
          new TextEncoder().encode(content)
        );

        const doc = await vscode.workspace.openTextDocument(fileUri);
        await vscode.window.showTextDocument(doc, {
          viewColumn: vscode.ViewColumn.One,
        });
      }
    )
  );

  // Command: Export structure
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'acoord.exportStructure',
      async (fileUri?: vscode.Uri) => {
        if (!fileUri && vscode.window.activeTextEditor) {
          fileUri = vscode.window.activeTextEditor.document.uri;
        }

        if (!fileUri) {
          vscode.window.showErrorMessage('No file open to export');
          return;
        }

        const formats = FileManager.getSupportedFormats();
        const selectedFormat = await vscode.window.showQuickPick(formats, {
          placeHolder: 'Select export format',
        });

        if (!selectedFormat) {return;}

        const fileContent = await vscode.workspace.fs.readFile(fileUri);
        const content = new TextDecoder().decode(fileContent);

        try {
          const structures = FileManager.loadStructures(
            fileUri.fsPath,
            content
          );
          const primaryStructure = structures[structures.length - 1];
          let exportStructures: Structure[] = [primaryStructure];
          if (FileManager.supportsTrajectoryExport(selectedFormat) && structures.length > 1) {
            const scope = await vscode.window.showQuickPick(
              [
                { id: 'current', label: 'Current Frame (last frame)' },
                { id: 'all', label: `Whole Trajectory (${structures.length} frames)` },
              ],
              {
                placeHolder: `Select ${selectedFormat.toUpperCase()} export scope`,
                ignoreFocusOut: true,
              }
            );
            if (!scope) {
              return;
            }
            exportStructures = scope.id === 'all' ? structures : [primaryStructure];
          }
          const qePositionUnit = selectedFormat === 'in' || selectedFormat === 'pwi'
            ? await StructureDocumentManager.pickQEPositionUnit(primaryStructure)
            : undefined;
          if ((selectedFormat === 'in' || selectedFormat === 'pwi') && !qePositionUnit) {
            return;
          }
          const vaspCoordinateMode = selectedFormat === 'poscar' || selectedFormat === 'vasp'
            ? await StructureDocumentManager.pickVASPCoordinateMode(primaryStructure)
            : undefined;
          if ((selectedFormat === 'poscar' || selectedFormat === 'vasp') && !vaspCoordinateMode) {
            return;
          }
          if (!await StructureDocumentManager.confirmExport(exportStructures, selectedFormat)) { return; }
          const exportContent =
            FileManager.supportsTrajectoryExport(selectedFormat) && exportStructures.length > 1
              ? FileManager.saveStructures(exportStructures, selectedFormat)
              : FileManager.saveStructure(exportStructures[0], selectedFormat, {
                qePositionUnit: qePositionUnit ?? undefined,
                vaspCoordinateMode: vaspCoordinateMode ?? undefined,
              });

          const originalName =
            fileUri.fsPath.split(/[\\/]/).pop()?.split('.')[0] || 'structure';
          const isPoscarFormat = ['poscar', 'vasp'].includes(selectedFormat.toLowerCase());
          const defaultFileName = isPoscarFormat
            ? `${originalName}_export`
            : `${originalName}_export.${selectedFormat}`;

          const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
          if (!workspaceFolder) {
            vscode.window.showErrorMessage('No workspace folder open');
            return;
          }

          const saveOptions: vscode.SaveDialogOptions = {
            saveLabel: 'Export Structure As',
            defaultUri: vscode.Uri.joinPath(workspaceFolder.uri, defaultFileName),
          };
          if (!isPoscarFormat) {
            saveOptions.filters = {
              'Structure Files': [selectedFormat],
            };
          }

          const exportUri = await vscode.window.showSaveDialog(saveOptions);
          if (!exportUri) {
            return;
          }

          if (FileManager.isReadOnlyFormat(exportUri.fsPath)) {
            throw new Error('Choose a writable destination format.');
          }
          if (exportUri.toString() === fileUri.toString() && exportStructures.length < structures.length) {
            throw new Error('Choose another file to export a subset of the trajectory.');
          }
          await vscode.workspace.fs.writeFile(
            exportUri,
            new TextEncoder().encode(exportContent)
          );

          vscode.window.showInformationMessage(
            `Structure exported to ${exportUri.fsPath.split(/[\\/]/).pop()}`
          );
        } catch (error) {
          vscode.window.showErrorMessage(
            `Export failed: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    )
  );

  // Command: Open structure editor preview
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'acoord.openStructureEditor',
      async (fileUri?: vscode.Uri, selection?: vscode.Uri[]) => {
        const current = vscode.window.activeTextEditor?.document;
        const uri = fileUri ?? current?.uri;
        if (!uri) {
          vscode.window.showErrorMessage('No structure file open');
          return;
        }
        const files = selection?.length ? selection : [uri];
        const grids: vscode.Uri[] = [];
        for (const file of files) {
          const name = file.path.split('/').pop() ?? '';
          try {
            const text = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === file.toString());
            const grid = fieldName(name) || (text
              ? isField(name, new TextEncoder().encode(text.getText(new vscode.Range(0, 0, 4096, 0))))
              : (await vscode.workspace.fs.stat(file)).size < 32 * 1024 * 1024 &&
                isField(name, await vscode.workspace.fs.readFile(file)));
            if (grid) {
              grids.push(file);
            } else {
              await vscode.commands.executeCommand('vscode.openWith', file, 'acoord.structureEditor',
                { viewColumn: vscode.ViewColumn.Beside, preview: false });
            }
          } catch (error) {
            void vscode.window.showErrorMessage(name + ' · ' + String(error));
          }
        }
        if (grids.length) {
          await vscode.commands.executeCommand('acoord.volume', grids[0], grids);
        }
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('acoord.addAtom', () => {
      vscode.window.showInformationMessage(
        'Use the ACoord editor to add atoms'
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('acoord.deleteAtom', () => {
      vscode.window.showInformationMessage(
        'Use the ACoord editor to delete atoms'
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('acoord.exportColorScheme', async () => {
      await colorSchemeManager.initialize();
      const schemes = await colorSchemeManager.listSchemes();
      
      const userSchemes = schemes.filter(s => !s.isPreset);
      if (userSchemes.length === 0) {
        vscode.window.showInformationMessage('No user color schemes to export');
        return;
      }
      
      const items = userSchemes.map(s => ({
        label: s.name,
        description: s.id,
        picked: true
      }));
      
      const selected = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select color schemes to export',
        canPickMany: true
      });
      
      if (!selected || selected.length === 0) {
        return;
      }
      
      const schemeIds = selected
        .map(s => s.description)
        .filter((desc): desc is string => desc !== undefined);
      const packageData = await colorSchemeManager.exportSchemes(schemeIds);
      
      const uri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(`acoord-color-schemes-${new Date().toISOString().split('T')[0]}.json`),
        filters: {
          'ACoord Color Schemes': ['json']
        }
      });
      
      if (uri) {
        await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(packageData, null, 2)));
        vscode.window.showInformationMessage(`Exported ${schemeIds.length} color scheme(s)`);
      }
    })
  );

  // Command: Import color scheme
  context.subscriptions.push(
    vscode.commands.registerCommand('acoord.importColorScheme', async () => {
      const uris = await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: {
          'ACoord Color Schemes': ['json']
        }
      });
      
      if (!uris || uris.length === 0) {
        return;
      }
      
      const content = await vscode.workspace.fs.readFile(uris[0]);
      const packageData = JSON.parse(content.toString());
      
      if (!packageData.colorSchemes || !Array.isArray(packageData.colorSchemes)) {
        vscode.window.showErrorMessage('Invalid color scheme file');
        return;
      }
      
      await colorSchemeManager.importSchemes({
        version: packageData.version,
        exportedAt: packageData.exportedAt,
        exportedFrom: packageData.exportedFrom,
        colorSchemes: packageData.colorSchemes
      });
      
      vscode.window.showInformationMessage(`Imported ${packageData.colorSchemes.length} color scheme(s)`);
    })
  );

  // Command: Manage color schemes
  context.subscriptions.push(
    vscode.commands.registerCommand('acoord.manageColorSchemes', async () => {
      await colorSchemeManager.initialize();
      const schemes = await colorSchemeManager.listSchemes();
      
      interface SchemeItem extends vscode.QuickPickItem {
        id: string;
        isPreset: boolean;
      }
      
      const items: SchemeItem[] = schemes.map(s => ({
        label: s.name,
        description: s.isPreset ? 'Preset' : 'User',
        id: s.id,
        isPreset: s.isPreset
      }));
      
      const selected = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select a color scheme to manage'
      });
      
      if (!selected) {
        return;
      }
      
      if (selected.isPreset) {
        vscode.window.showInformationMessage(`"${selected.label}" is a read-only preset`);
        return;
      }
      
      const action = await vscode.window.showQuickPick([
        { label: 'Delete', description: 'Delete this color scheme' },
        { label: 'Export', description: 'Export this color scheme' }
      ], {
        placeHolder: 'Select action'
      });
      
      if (action?.label === 'Delete') {
        const confirm = await vscode.window.showWarningMessage(
          `Delete "${selected.label}"?`,
          { modal: true },
          'Delete'
        );
        
        if (confirm === 'Delete') {
          try {
            await colorSchemeManager.deleteScheme(selected.id);
            vscode.window.showInformationMessage(`Deleted: ${selected.label}`);
          } catch (error) {
            vscode.window.showErrorMessage(`Failed to delete: ${error}`);
          }
        }
      } else if (action?.label === 'Export') {
        const packageData = await colorSchemeManager.exportSchemes([selected.id]);
        
        const uri = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.file(`${selected.label.replace(/\s+/g, '_')}.json`),
          filters: {
            'ACoord Color Schemes': ['json']
          }
        });
        
        if (uri) {
          await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(packageData, null, 2)));
          vscode.window.showInformationMessage(`Exported: ${selected.label}`);
        }
      }
    })
  );

  console.log('ACoord commands registered successfully');
}

/**
 * Extension deactivation
 */
export function deactivate() {
  console.log('ACoord extension deactivated');
}
