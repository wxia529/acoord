# ACoord for VS Code

Install [ACoord from the Marketplace](https://marketplace.visualstudio.com/items?itemName=wxia529.acoord) or [install a downloaded VSIX](/guide/installation). Open your calculation folder in VS Code.

| Input | Open it with | Next step |
|---|---|---|
| CIF, XYZ, POSCAR, STRU | `ACoord: Open Structure Editor` | [Inspect and save a structure](/guide/getting-started) |
| XDATCAR, OUTCAR, multi-frame XYZ | Structure Editor → Trajectory | [Play or extract a frame](/tutorials/working-with-trajectories) |
| CHGCAR, Cube, DX, MRC | Open the file directly | [Choose a channel and plot a field](/volumes) |
| XSF or HDF5 with a grid | `ACoord: Volume Explorer` | [Compare two grids](/volumes) |

For an input that opens as text, use **Reopen Editor With…** or run the ACoord command from the Command Palette.

## Before saving

Check [read and write support](/guide/file-formats). Use **Save As** to extract a single frame or convert a read-only calculation output. Keep the original input when exporting geometry alone.

[Editing tools](/tutorials/) · [Mouse controls](/features/3d-visualization) · [ABACUS workflows](/guide/abacus-workflows)
