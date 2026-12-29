# Install ACoord for VS Code

Use VS Code 1.90 or later on Windows, macOS or Linux. The 3D editor requires WebGL.

## Marketplace

In **Extensions**, search for `wxia529.acoord` and choose **Install**. You can also [open the Marketplace listing](https://marketplace.visualstudio.com/items?itemName=wxia529.acoord).

## Install a VSIX

1. Download the `.vsix` from a [VS Code release](https://github.com/wxia529/acoord/releases/tag/v0.6.2).
2. Open **Extensions → … → Install from VSIX…** and select the file.
3. [Open a test structure](/guide/getting-started) to check the installation.

For a local build, see the [development guide](https://github.com/wxia529/acoord/blob/main/apps/vscode-acoord/DEVELOPMENT.md).

## Troubleshooting

| Symptom | Check |
|---|---|
| No ACoord commands | Verify the extension is enabled and run `Developer: Reload Window`. |
| A file opens as text | Check the [format list](/guide/file-formats), then run `ACoord: Open Structure Editor`. |
| Empty 3D view | Check WebGL availability and graphics drivers. Look for errors in the Output panel. |

To remove the extension, open **Extensions → ACoord → Uninstall**.
