<img src="media/acoord-icon.png" width="72" alt="ACoord" />

# ACoord

> **Note**: This extension is part of the [acoord monorepo](../../README.md). For development setup, see the monorepo root.

**License:** MIT  
**Repository:** https://github.com/wxia529/acoord  
**Marketplace:** https://marketplace.visualstudio.com/items?itemName=wxia529.acoord

ACoord for VS Code brings structure editing, trajectory inspection and grid analysis into your calculation directory. Open CHGCAR, Cube, DX or MRC directly to inspect a field. For ambiguous formats such as XSF, use **ACoord: Open Structure Editor** to detect the contents or **ACoord: Volume Explorer** to request a grid. Drop another field onto **Grid B** for comparison. **Apply** and **Revert** only affect the current preview. Export PNG, planar averages as CSV, fields as Cube/XSF/DX or coordinates as XYZ. See the [ACoord documentation](https://wxia529.github.io/acoord/) for Desktop modeling and Python automation.

![License](https://img.shields.io/badge/License-MIT-yellow.svg)

---

## Features

### Core Capabilities

- **Interactive 3D Viewer** — Real-time rendering with selection, measurement, and editing
- **Structure Formats** — XYZ, CIF, POSCAR, XDATCAR, OUTCAR, PDB, Gaussian, ORCA, Quantum ESPRESSO, ABACUS STRU, CASTEP, SIESTA, OpenMX, and more
- **Trajectory Visualization** — Frame-by-frame navigation for MD simulations and geometry optimizations
- **Crystal Structure Tools** — Lattice editing, supercell generation, periodic bond display
- **Advanced Display Controls** — Lighting, color schemes, projection modes, atom sizing

### Editing Features

- **Atom Manipulation** — Move, add, delete, copy/paste atoms
- **Atom Brush** — Drag from an existing atom to pull out one new atom with a capped distance
- **Ghost Atoms** — Insert H-basis ghost centers at geometric/mass centers with signed normal offsets
- **Bond Management** — Manual bond creation/deletion, automatic bond detection
- **Lattice Editing** — Modify unit cell parameters with optional atom scaling
- **Selection Tools** — Single-click, multi-select, box selection
- **Measurement** — Bond lengths, bond angles, dihedral angles
- **Fixed Atoms** — Mark atoms as fixed for geometry optimization (syncs with selective dynamics)

### Display & Visualization

- **Dual Projection Modes** — Orthographic and perspective camera
- **Lighting System** — Ambient, key, fill, and rim lights with interactive picker
- **Color Schemes** — Built-in presets (Bright, Jmol) and custom schemes
- **Axis Indicator** — Real-time 3D orientation overlay
- **HD Image Export** — High-resolution PNG export from any viewpoint
- **Supercell Display** — Visualize periodic boundaries with proper bond rendering

### Productivity

- **Format Preservation** — Save GJF, XYZ, ORCA, QE, STRU, OpenMX, and related input files while preserving headers and keywords
- **Undo/Redo** — Full undo/redo support for all structural edits
- **Keyboard Shortcuts** — Extensive keyboard bindings for efficient editing
- **Right-Click Context Menu** — Quick access to atom and bond operations
- **Element Picker** — Interactive periodic table for element selection
- **Clipboard Operations** — Copy/paste atoms within and across sessions

---

## Supported File Formats

### Full Support (Read + Write)

| Format | Extensions | Notes |
|--------|------------|-------|
| **XYZ** | `.xyz` | Trajectory support for multi-frame files |
| **CIF** | `.cif` | Full crystallographic data |
| **POSCAR** | `POSCAR`, `CONTCAR`, `.vasp` | Selective dynamics; Direct/Cartesian export choice |
| **PDB** | `.pdb` | Basic CRYST1 + ATOM/HETATM records |
| **Gaussian Input** | `.gjf` | Preserves route metadata; supports `X` dummy, `Bq` H-basis ghosts, and element ghosts such as `C-Bq` |
| **ORCA Input** | `.inp` | Preserves settings/blocks; supports `DA`/`X`/`Xx` dummy and `H:` ghost centers |
| **Quantum ESPRESSO Input** | `.in`, `.pwi` | `pw.x` lattices and coordinate units; preserves calculation sections |
| **ABACUS STRU** | `.STRU` | Preserves species, orbitals, movement flags, magnetism, velocity, and spin extras |
| **OpenMX Input** | `.dat` | Preserves calculation parameters; updates coordinates, lattice, species, and fixed constraints |
| **ACoord Native** | `.acoord` | JSON format preserving all atom properties |

### Trajectory Support (Read Only)

| Format | Extensions | Notes |
|--------|------------|-------|
| **XDATCAR** | `XDATCAR`, `.xdatcar` | VASP MD trajectories |
| **OUTCAR** | `OUTCAR`, `.outcar` | VASP output with POSITION blocks |
| **QE Output** | `.out`, `.pwo`, `.log` | Multiple ATOMIC_POSITIONS blocks |
| **CASTEP Output** | `.castep` | Geometry optimization and MD trajectories |

### Partial Support

| Format | Extensions | Notes |
|--------|------------|-------|
| **CASTEP Cell** | `.cell` | LATTICE_CART, POSITIONS_ABS/FRAC, constraints |
| **SIESTA FDF** | `.fdf` | LatticeVectors, AtomicCoordinates, preserves parameters |

---

## Installation

### From VS Code Marketplace

1. Open VS Code
2. Go to Extensions (Ctrl+Shift+X)
3. Search for "ACoord"
4. Click Install

### From Source (Monorepo)

```bash
# Clone the monorepo
git clone https://github.com/wxia529/acoord.git
cd acoord

# Install dependencies (from root)
npm install

# Build all projects
npm run build

# Launch from VS Code
# Press F5 to launch Extension Development Host
```

### Development

```bash
# From monorepo root
npm run watch          # Watch mode for all projects
npx nx run vscode-acoord:test  # Run unit tests
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for detailed architecture and contribution guidelines.

---

## Quick Start

### Opening a Structure File

1. Open any supported structure file in VS Code (e.g., `structure.cif`, `POSCAR`)
2. Click the **preview icon** in the editor title bar, or
3. Run `ACoord: Open Structure Editor` from Command Palette (Ctrl+Shift+P)

### Editor layout

- Choose **Select**, **Add**, or **Delete** on the left. The controls above the canvas change with the tool. Use **Fit** to recenter the structure.
- Use the **a**, **b**, and **c** buttons above the canvas to align the view.
- The right inspector groups controls under **Atoms**, **Structure**, **Style**, and **View**. Drag the divider or focus it and press the left or right arrow to resize it.
- Toggle the inspector from the top right. In narrow windows it opens over the canvas. Press Esc to close it.

### Basic Operations

| Action | Method |
|--------|--------|
| **Rotate view** | Shift+right drag |
| **Pan view** | Alt+left drag |
| **Zoom** | Mouse wheel at the pointer or middle drag |
| **Select atom** | Click an atom in the canvas |
| **Multi-select** | Shift or Ctrl/Cmd+click to add atoms |
| **Box select** | Left drag |
| **Move atoms** | Shift+Alt+right drag an atom or drag the XY, YZ or XZ handle |
| **Delete atoms** | Press Delete/Backspace |
| **Add atom** | Choose **Add** (`A`) and an element, or use **Quick Add** |
| **Pull out an atom** | Choose **Add**, then drag from an existing atom and release |

### Shared mouse controls

Choose Select and open **Mouse** in the lower right of the canvas. ACoord Desktop and the extension use the same gesture defaults. Each host stores preferences locally.

- Double-click an atom to focus it. Press P to pick a pivot, or use **Center on selection**. Use the cube to align the camera. The arrows and [ / ] keys revisit camera poses independently of geometry undo.
- Left-drag with Box, Lasso, Brush or Sphere. Shift or Ctrl/Cmd adds to the selection and Shift+Alt+left subtracts. Alt+left pans and Shift+right rotates. Visible centers checks whether another atom covers the projected center. Sphere uses a 3D radius around the starting point.
- Hold Shift+Alt before dragging with the right button to move an atom. Drag from empty space to move the current selection without rotating the camera. Snap to a 0.1 Å grid or a lattice point, or use 15° angle steps. Release to commit once. Escape cancels.
- Click a bond to select its endpoints. Use the bond button to create or remove a bond. Select two to four sites in order and drag the distance, angle or dihedral handle horizontally to move the last atom. Check nearby bonds before saving.
- Trackpad mode maps scrolling to pan. Pinch zoom, touch rotation and six-axis controllers depend on the host input APIs. Supported controllers use Gamepad or an explicitly authorized WebHID connection.

### Measurement

Select 2, 3, or 4 atoms to display:
- **2 atoms** — Bond length (Å)
- **3 atoms** — Bond angle (degrees)
- **4 atoms** — Dihedral angle (degrees)

### Saving and Export

1. Click **Save** (Ctrl+S) to save in current format
2. Click **Save As** (Ctrl+Shift+S) to choose format
3. Click **Export PNG** to save high-resolution PNG

When exporting QE input, choose fractional `crystal` or Cartesian `angstrom`
atomic positions. VASP/POSCAR export similarly offers `Direct` or `Cartesian`
coordinates.

When saving edited input files, ACoord preserves existing calculation
parameters where the format supports round-trip metadata and only updates
structure-related sections. Fixed-atom or selective-dynamics flags are omitted
when every atom is unconstrained, and are written only when a real full or
partial movement constraint exists.

---

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Delete` / `Backspace` | Delete selected atom(s) |
| `Ctrl+Z` | Undo |
| `Ctrl+Y` | Redo |
| `Ctrl+S` | Save structure |
| `Ctrl+Shift+S` | Save as |
| `Ctrl+C` | Copy selected atoms |
| `Ctrl+V` | Paste atoms |
| `A` | Toggle atom-add/brush mode |

---

## Display Controls

### Projection Modes

- **Orthographic** — Parallel projection, no perspective distortion (default)
- **Perspective** — Realistic perspective view

Toggle in the **View** panel or use keyboard shortcuts.

### Lighting

Adjust lighting in the **Lighting** panel:
- **Ambient** — Base illumination
- **Key Light** — Primary light source (drag picker in canvas)
- **Fill Light** — Secondary fill light
- **Rim Light** — Backlighting for depth
- **Shininess** — Surface specular highlight

### Color Schemes

Choose from built-in presets or create custom schemes:
- **Bright** — High-contrast colors (default)
- **JMol** — JMol-compatible colors

Apply to selected atoms using the **Apply** button.

---

## Advanced Features

### Trajectory Navigation

For multi-frame files (XDATCAR, trajectory XYZ, etc.):

1. The timeline appears automatically below the canvas.
2. Drag the slider, enter a frame number, or use the navigation buttons.
3. Click **Play** for automatic playback
4. Adjust playback speed (1–30 fps).
5. When original energies are available, click the trace to seek or choose **Go to minimum**.

### Supercell Generation

1. Open the **Lattice** panel
2. Set supercell dimensions (Nx, Ny, Nz)
3. Click **Apply Supercell**
4. Periodic bonds are automatically displayed

### Lattice Editing

1. Open the **Lattice** panel
2. Modify a/b/c parameters or alpha/beta/gamma angles
3. Optionally check **Scale atoms with lattice**
4. Click **Apply Lattice**

### Fixed Atoms

Mark atoms as fixed for geometry optimization:
1. Select atoms
2. Right-click → **Fix atom** (or **Unfix atom**)
3. Fixed atoms display with white 3D cross markers
4. Saved as format-native constraints in POSCAR, QE, STRU, OpenMX, CASTEP cell,
   and native `.acoord` where supported. If all atoms are free, redundant
   fixed/free flags are omitted when the format allows it.

---

## Native Format (.acoord)

ACoord includes a native JSON format that preserves all atom properties:

```json
{
  "version": "1.0",
  "atoms": [
    {
      "id": "atom_uuid",
      "element": "C",
      "x": 0.0,
      "y": 0.0,
      "z": 0.0,
      "color": "#333333",
      "radius": 0.77,
      "label": "C1",
      "fixed": false
    }
  ],
  "unitCell": {
    "a": 10.0, "b": 10.0, "c": 10.0,
    "alpha": 90, "beta": 90, "gamma": 90
  }
}
```

**What gets saved:**
- Atom positions, elements, colors, radii, labels
- Fixed flags and selective dynamics
- Unit cell parameters
- Manual bonds

**What is NOT saved:**
- Display settings (lighting, background, etc.) — these are per-session preferences

---

## Troubleshooting

### File Not Opening

- Check file extension is supported
- Verify file is not corrupted
- Check OUTPUT panel (View → Output → ACoord) for errors

### Rendering Issues

- Try toggling projection mode
- Reset camera with **Reset** button
- Check browser console (Help → Toggle Developer Tools → Console)

### Performance Problems

- Large structures (>5000 atoms) may be slow
- Disable supercell display for large structures
- Reduce bond detection complexity

---

## Development

For architecture details and contribution guidelines, see [DEVELOPMENT.md](DEVELOPMENT.md).

### Quick Start for Developers

```bash
# Install dependencies
npm install

# Start watch mode (auto-rebuild on save)
npm run watch

# Run unit tests
npx nx run vscode-acoord:test

# Run linting
npx nx run vscode-acoord:lint

# Launch Extension Development Host (F5 in VS Code)
```

---

## License

MIT License — see [LICENSE](../../LICENSE) for details.

## Acknowledgments

- **Three.js** — 3D rendering engine
- **VS Code** — Extension platform
- **Community** — File format specifications and test files

## Contact

- **Issues:** https://github.com/wxia529/acoord/issues
- **Discussions:** https://github.com/wxia529/acoord/discussions
