# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.6.1]

- Explore volumetric grids, isosurfaces, Miller sections and planar averages with ACoord: Volume Explorer.

## [0.6.0]

### Added

- A compact tool rail and a resizable inspector with Atoms, Structure, Style, and View sections. In narrow editors the inspector opens as a drawer.
- A timeline for multi-frame files with playback controls and an interactive energy plot when energies are available.
- Compare Structures and ABACUS Preflight commands.
- High-resolution PNG export with adjustable size and optional transparency.

- **ABACUS empty (`X_empty`) species**: STRU parsing and serialization now handle basis-only atoms such as `H_empty`, `O_empty`, and numbered variants like `H_empty_2`. Empty atoms keep their file label, inherit the parent element's mass and pseudopotential row, render as translucent wireframe shells, and never receive moving flags.
- **BSSE (counterpoise) generator**: `ACoord: Generate BSSE (Counterpoise) Set` writes `STRU_0..N` and `INPUT_0..N` (each with an explicit `ntype`), `run_bsse.sh`, `bsse_index.json`, a Gamma-only `KPT`, and a README describing the formula. Fragments can be molecules (bonded components), elements, or single atoms.
- **Any structure format as BSSE input**: the wizard reads `STRU` (whatever the file is called), `xyz`, `cif`, `POSCAR`, `pdb`, `fdf`, `cell`, `gjf`, QE `in`/`pwi`, ORCA `inp`, and `.acoord`. Cell-free files are wrapped into a cubic box with 15 angstrom of vacuum so ABACUS always receives `LATTICE_VECTORS`; when only one fragment is detected the wizard offers the per-atom / per-element fallback instead of writing a meaningless set.
- **Editor title bar and context menu entry points**: the BSSE and `INPUT` wizards are one click away on every supported structure file, not only on `STRU`.
- **User-defined fragments**: a new `Pick the fragments by hand` mode selects the atoms of every fragment from a list, and a `One fragment per species label` mode groups by the labels written in the file (`O_water`, `H_water`, `Cu_surf`). Empty species inherit the pseudopotential *and* numerical orbital row of their parent label (`H_water` -> `H_water_empty`).
- **Species labels survive a round trip**: real atoms keep the label they were read with (`O_water` is no longer rewritten as `O`), while structures that only use element symbols behave exactly as before.
- **BSSE energy collection**: `ACoord: Collect BSSE Energies` reads `energies.txt` or ABACUS logs (`!FINAL_ETOT_IS`) and writes `bsse_result.md` with `E_total - sum(E_i)`.
- **ABACUS INPUT generation**: `ACoord: Generate ABACUS INPUT (SCF / Relax / Cell-Relax)` updates an existing `INPUT` for single-point, fixed-cell relaxation, variable-cell relaxation (`cal_stress 1`, `stress_thr`), or MD, preserving unrelated parameters and comments. Fixed atoms can be written to STRU as `0 0 0` move flags.
- **ABACUS INPUT reader/writer**: Order-preserving `INPUT` parser/serializer used by the wizards.

### Changed

- Improved atom picking, selection updates, and camera framing when the editor changes size.
- Improved trajectory loading, undo handling, and recovery of unsaved edits.

- **Ghost display labels**: ABACUS empty atoms keep their `X_empty` label instead of the Gaussian-style `Bq` label.
- **Ghost move flags**: Empty centres are excluded from movement constraints and are written as `0 0 0`.

## [0.5.0]

### Added

- **Quantum ESPRESSO `pw.x` structure parsing**: Supports order-independent structure cards, documented explicit `ibrav` variants, `alat`/`bohr`/`angstrom`/`crystal` coordinates, algebraic coordinate expressions, and distinct species labels with their original masses and pseudopotentials.
- **Coordinate-mode export selection**: QE exports prompt for `crystal` or `angstrom`, while VASP/POSCAR exports prompt for `Direct` or `Cartesian` coordinates.

### Fixed

- **QE crystal-coordinate parsing**: `ATOMIC_POSITIONS crystal` now parses correctly when `CELL_PARAMETERS` appears later in the standard `pw.x` card order.
- **QE coordinate round trips**: Saving fractional or Bohr-based inputs no longer retains an incompatible unit header around Cartesian Å values.

## [0.4.4]

### Added

- **ORCA point charges**: Parses and round-trips `Q charge x y z` entries while preserving their charge values.
- **ORCA inline ghost basis definitions**: Preserves coordinate-line suffixes such as `NewGTO S 1 1 1e6 1 end` on ghost atoms when coordinates are rewritten.

### Fixed

- **Gaussian ghost labels**: Explicit labels such as `H-Bq`, `C-Bq`, and `O-Bq` are preserved on save, while newly inserted H-basis ghosts still default to `Bq`.

## [0.4.3]

### Changed

- **Ghost insertion selection**: Inserting a ghost atom now preserves the current atom selection instead of automatically selecting the newly created ghost.

## [0.4.2]

### Added

- **Selected atom indices**: The Properties sidebar now shows copyable 1-based and 0-based atom-index expressions, compacting runs of three or more consecutive atoms into ranges such as `1,2,5-8,9`.

### Changed

- **Compact coordinate clipboard output**: Cartesian coordinates copied from Properties now use the `x,y,z` format without spaces.

## [0.4.1]

### Changed

- **Best-fit ghost plane**: Four or more selected atoms now use a PCA least-squares plane, with RMS non-planarity warnings above `0.1 Å`; three atoms retain an exact plane.
- **Aligned coordinate output**: Writable free-form formats now use stable right-aligned X, Y, and Z columns; PDB retains its standard fixed-width columns and `.acoord` remains structured JSON.

## [0.4.0]

### Added

- **Gaussian and ORCA ghost atoms**: Distinguishes real, dummy, and ghost atom roles; supports Gaussian `Bq`/`C-Bq` and ORCA `H:`/`C:` parsing and round-trip serialization.
- **Ghost atom insertion**: Inserts an H-basis ghost at the geometric center or center of mass of selected atoms, with an optional signed plane-normal offset.
- **Ghost visualization**: Ghost centers use selectable translucent wireframe shells and dedicated `Bq`/element-basis labels.
- **Directional atom brush**: Pulls one new atom from an existing atom with a live direction/endpoint preview, activation threshold, and a default `1.54 Å` maximum length.
- **Coordinate clipboard action**: Copies a selected atom's Cartesian coordinates as plain `x, y, z` text without brackets.

### Changed

- **Coordinate precision**: The status bar now displays Cartesian coordinates with six decimals and fractional coordinates with eight decimals.
- **Native atom metadata**: `.acoord`, clipboard, clone, supercell, and renderer wire paths preserve dummy/ghost roles and source labels.

## [0.3.22]

### Changed

- **Compact ORCA Cartesian constraints**: Consecutive fixed atom indices are now serialized as ORCA ranges such as `{ C 2:5 C }`, including axis-specific Cartesian constraints.

## [0.3.21]

### Added

- **Gaussian fixed atoms**: GJF parsing and serialization now support Gaussian freeze codes, mapping `-1` to fixed atoms and preserving explicit freeze-code columns.
- **ORCA Cartesian constraints**: ORCA parsing and serialization now support full and axis-specific Cartesian atom constraints in `%geom Constraints`, including atom ranges, while preserving unrelated geometry constraints.

## [0.3.20]

### Changed

- **Constraint export cleanup**: POSCAR, QE, ABACUS STRU, and native `.acoord` exports now omit fixed-atom or selective-dynamics flags when all atoms are unconstrained, while preserving real full or partial movement constraints.

## [0.3.19]

### Changed

- **Editable fractional coordinates**: Fractional coordinates in the selected atom Properties panel can now be edited and applied independently using dedicated Cartesian and fractional Apply buttons. The status bar also shows both coordinate forms for the selected atom.

### Fixed

- **Text context menus**: Right-clicking the sidebar, status-bar coordinates, or input fields now opens the native context menu so values can be copied.
- **Status-bar text selection**: Coordinate values in the status bar can now be selected by dragging without status updates clearing the selection.

## [0.3.18]

### Added

- **Selected atom fractional coordinates**: The Properties panel now displays read-only fractional coordinates next to Cartesian coordinates when the selected atom belongs to a structure with a unit cell.

## [0.3.17]

### Added

- **ABACUS STRU metadata support**: STRU parsing now preserves ABACUS species, numerical orbital, lattice, magnetism, velocity, and spin-constraint metadata while keeping rendering data focused on structure coordinates.

### Changed

- **ABACUS STRU save behavior**: Saving edited STRU files now updates only coordinates, fixed-atom flags, atom counts, and species/orbital rows needed by element additions or removals. Existing pseudo, orbital, magnetism, velocity, and spin-constraint text is preserved.
- **ABACUS defaults**: New STRU exports now use APNS v1 pseudopotential defaults and APNS efficiency orbital defaults, with precision orbital defaults prepared for future use.

### Fixed

- **ABACUS STRU validation**: STRU parsing now rejects malformed numeric tokens, missing lattice values, and unsupported coordinate modes with line-specific errors.
- **Context menu positioning**: Right-click menus now stay within the webview viewport near the bottom or right edge.
- **Context menu conflicts**: Right-click no longer opens both the ACoord menu and the VS Code default menu, and right-click release no longer leaves camera dragging stuck.

## [0.3.16]

### Fixed

- **OpenMX fixed constraints after atom deletion**: Saving an edited `.dat` file after deleting atoms now writes exactly one updated `MD.Fixed.XYZ` block with current atom indices.

## [0.3.15]

### Fixed

- **OpenMX species preservation**: Saving edited `.dat` files now updates `Species.Number` and `Definition.of.Atomic.Species` from the current atom species while preserving existing species rows, adding defaults for new species, and removing species no longer present.

## [0.3.14]

### Added

- **OpenMX input support**: Added `.dat` parsing and export for OpenMX input files, including lattice vectors, Cartesian/fractional atomic coordinates, `MD.Fixed.XYZ` constraints, and default OpenMX SCF/MD/DOS export parameters.

### Fixed

- **Save As format list**: Save As from the custom editor now uses ACoord's export flow instead of VS Code's generic custom-document Save As dialog, so only relevant export formats are shown.
- **Export dialog format filter**: The `ACoord: Export Structure` save dialog now filters to the format selected in the export picker instead of showing unrelated structure formats.
- **OpenMX parameter preservation**: Saving an edited `.dat` file now preserves existing OpenMX calculation parameters and only updates structure-related sections.

## [0.3.13]

### Added

- **GitHub Pages documentation**: Added a VitePress GitHub Pages deployment workflow and root-level documentation scripts.
- **ACoord native editor registration**: Registered `.acoord` files with the custom editor and editor-title preview action.

### Changed

- **Documentation refresh**: Updated README and guide content to match the current monorepo, build commands, VS Code compatibility, source installation flow, and supported features.
- **Extension manifest cleanup**: Removed stale command and view contributions that were not backed by registered extension commands, and exposed implemented color-scheme commands instead.

### Fixed

- **Custom editor dirty state**: Opening a structure in preview no longer marks the document dirty when no structural edit occurred.
- **Custom editor save state**: Save and Save As now use VS Code's custom document save flow so the editor dirty indicator clears after saving.
- **Custom editor save failures**: Failed or cancelled custom-editor saves now propagate back to VS Code instead of being reported as successful.
- **Supercell dirty state**: Changing supercell dimensions now participates in undo and correctly marks the custom document dirty.
- **VS Code debug task**: Local extension debug tasks now invoke npm directly instead of being affected by user-level package manager settings such as Yarn.

## [0.3.11]

### Changed

- **Monorepo Migration**: Migrated the entire project to a monorepo structure. Both the VS Code extension (`vscode-acoord`) and the 3D rendering engine (`acoord-3d`) are now unified under `https://github.com/wxia529/acoord`
- **Consolidated Export Formats**: Merged the "VASP" and "POSCAR" options in the "Save As" menu into a single "VASP POSCAR / .vasp" entry to simplify the user interface

### Added

- **Lazy Trajectory Bonds**: Implemented just-in-time bond calculation for molecular dynamics trajectories. Bonds are now calculated only when a frame is viewed for the first time and then cached, preventing UI freezes when loading or playing back large trajectories (1000+ frames)

### Fixed

- **Context Menu Accessibility**: Fixed a bug where the right-click context menu would fail to open because subtle mouse micro-movements were incorrectly detected as camera drags

## [0.3.10]

### Added

- **Fixed atoms feature**: Right-click on atoms to mark them as fixed (constrained during geometry optimization). Fixed atoms display a white 3D cross marker on their surface, visible from any angle with proper depth occlusion. The fixed state is synced with selective dynamics flags in VASP POSCAR files

### Fixed

- New atoms added to VASP POSCAR files with selective dynamics now default to `[T T T]` (fully unconstrained) instead of having no selective dynamics flag

## [0.3.9]

### Changed

- Migrated webview UI to `@vscode/webview-ui-toolkit` for native VS Code look and feel
- Redesigned color scheme from custom green/yellow to VS Code native blue (#0078d4)
- All UI components now use VS Code theme variables for automatic light/dark theme adaptation
- Simplified button and panel styling: removed gradients, unified border radius to 2-4px
- Replaced custom fonts with VS Code system font stack

## [0.3.8]

### Added

- SIESTA fdf format support

### Fixed

- File extension detection priority for files with special keywords (e.g., `STRU_NOW.cif`, `POSCAR.vasp`, `STRU.cell`). Previously, files containing keywords like "STRU", "POSCAR", "XDATCAR", "OUTCAR" were incorrectly matched by substring regardless of their actual extension. Now files with explicit extensions (e.g., `.cif`, `.cell`, `.vasp`) are correctly identified by their extension, while extension-less filenames (e.g., `POSCAR`, `STRU`) still use keyword matching
- Save As format selection now respects user's choice instead of inferring from file extension. Previously, selecting "POSCAR" format but entering "1.xyz" as filename would incorrectly save as XYZ format. Now the selected format is always used, with an information message shown when the file extension doesn't match the selected format


## [0.3.7]

### Fixed

- File extension detection for paths containing dots (e.g., `OUT.cell-relax/STRU_ION10_D`). Previously, `split('.')` incorrectly extracted `cell-relax/STRU_ION10_D` as the extension, now correctly identifies it as ABACUS STRU format

## [0.3.6]

### Changed

- Minimum VS Code version requirement lowered from 1.109.0 to 1.90.0 for broader compatibility

## [0.3.5]

### Added

- CASTEP .cell format support:
  - Parse LATTICE_CART and LATTICE_ABC blocks
  - Parse POSITIONS_ABS (Cartesian) and POSITIONS_FRAC (fractional) blocks
  - Support custom species notation (e.g., Fe:1, O:custom)
  - Parse IONIC_CONSTRAINTS block and map to selectiveDynamics/fixed flags
  - Preserve SPIN, LABEL, and SPECIES_MASS metadata
  - Unit conversion (bohr, nm, pm, cm, m) with CODATA2002 standard
  - Round-trip serialization preserving all metadata
- CASTEP .castep output format support:
  - Parse lattice from "Unit Cell" block
  - Parse atomic positions from "Fractional coordinates of atoms" block
  - Trajectory extraction from BFGS geometry optimization and MD iterations

## [0.3.4]

### Fixed

- Right-drag rotation now correctly persists atom positions after the rotation operation completes. Previously, rotated atoms would snap back to their original positions when the canvas was clicked. The fix adds a proper `onSetAtomsPositions` callback to the interaction handlers, following the existing callback pattern used by other drag operations.

## [0.3.3]

### Changed

- File name recognition for POSCAR, CONTCAR, XDATCAR, OUTCAR, and STRU files now uses substring matching instead of exact match. Files containing these keywords (e.g., `POSCAR_001`, `STRU_relaxed`, `backup_CONTCAR`) are now automatically recognized and opened with ACoord

### Fixed

- Image export default directory now uses the document's location instead of home directory

## [0.3.2]

### Fixed

- XYZ file atom count not updating when saving after adding or removing atoms
- QE input file format preservation issues:
  - `parseTrajectory()` not preserving raw content, causing custom namelist parameters to be lost on save
  - Pseudopotential filenames being replaced with default values
  - Regex pattern in ATOMIC_SPECIES block incorrectly matching QE keywords (CELL_PARAMETERS, ATOMIC_POSITIONS, K_POINTS) as element symbols, causing coordinate data loss
  - `ntyp` not updating to reflect actual number of element types in structure

## [0.3.1]

### Added

- Periodic table element picker: interactive UI for element selection with hover tooltips showing element details (accessible from context menu)
- Read-only format support for specific file formats to preserve original content while allowing visualization

### Fixed

- Bond size settings not persisting across sessions
- Atom dragging behavior for smoother interaction
- View-related rendering issues
- DOM event handling issues

## [0.3.0]

### Added

- Right-click context menu in 3D canvas with atom operations, bond operations, and element selection submenus
- ACoord native format (`.acoord`): JSON-based format preserving all atom properties including user-specified colors and radii
- Enhanced axis indicator showing X/Y/Z orientation with real-time camera view updates
- Brush panel for applying color schemes to selected atoms
- Enhanced atom size and style controls with improved UI and real-time preview
- Interactive rotation tool for selected atoms with axis selection and angle control

### Changed

- Simplified configuration architecture: removed ConfigManager, ConfigStorage, and ConfigValidator; configuration now managed directly in services
- Streamlined DisplayConfigService with direct preset management

### Internal

- Added `bondSchemes.ts` with predefined bond color schemes

## [0.2.2]

### Added

- Clipboard copy/paste: `Ctrl+C` (copy selection), `Ctrl+V` (paste) with configurable offset (default 0.5Å)
- Keyboard shortcuts: `Ctrl+Y` (redo), `A` (focus add atom form)
- Format preservation on save for GJF, XYZ, ORCA, QE, and ABACUS STRU files (only coordinate data updated, original content preserved)

### Fixed

- Periodic bond detection for atoms with fractional coordinates outside `[0, 1)`: algorithm now properly filters atoms by fractional position before building spatial hashes
- Multi-atom drag plane normal calculation
- Camera controls remaining disabled after cancelled drag operations
- Atom color not updating immediately when element changes
- Duplicate "Change Element" panel removed; element changes now performed exclusively via "Selected Atom" panel

### Internal

- Added ColorScheme support

## [0.2.1]

### Fixed

- Periodic boundary condition bond detection: cross-boundary bond generation now checks if origin atom is inside unit cell to prevent duplicate bonds

## [0.2.0]

### Added

- Two-process architecture: extension host (Node.js) and webview (sandboxed browser) with strict separation
- Protocol-first design: all IPC messages defined in `src/shared/protocol.ts` with full TypeScript typing
- Dedicated services: `AtomEditService`, `BondService`, `SelectionService`, `UnitCellService`, `DocumentService`, `DisplayConfigService`
- Centralized message routing via `MessageRouter` for all webview-to-extension commands
- Configuration system with ConfigManager, ConfigStorage, and ConfigValidator
- Display settings presets (default, white) with import/export support
- JSON schema validation for user configurations with versioned migrations
- Unit test framework (Mocha) with `.mts` test files
- Parser round-trip tests for 11 file formats (XYZ, CIF, POSCAR, XDATCAR, OUTCAR, QE, PDB, GJF, ORCA, STRU)

### Changed

- Webview rewritten from JavaScript to TypeScript with strict type checking
- Modular webview architecture: `app.ts`, `renderer.ts`, `state.ts`, `interaction.ts`, and panel-specific modules
- Message dispatch uses `_exhaustive: never` pattern for compile-time completeness

### Fixed

- Proper disposal of event listeners, `requestAnimationFrame` IDs, Three.js geometries, materials, and textures

### Internal

- Optimized rendering using `THREE.InstancedMesh` for atoms and bonds
- Spatial hash-based bond detection for O(n) amortized performance
- Debounced trajectory slider and display settings controls
- Local preview updates during atom dragging

## [0.1.11]

### Added

- Keyboard shortcuts: Delete/Backspace (delete selected), Ctrl/Cmd+Z (undo), Ctrl/Cmd+S (save), Ctrl/Cmd+Shift+S (save as)
- Canvas-based light direction picking for Key/Fill/Rim lights
- Light color controls for ambient/key/fill/rim lights
- Surface shininess control for atom/bond material gloss
- Inline numeric edit for slider values (double-click value label, press Enter to apply)

### Changed

- Key Light default direction to (0, 0, 10)
- Lighting defaults: Ambient Intensity to 0.4, Key Light Intensity to 0.7
- Default Key Light color to #CCCCCC

### Fixed

- Lighting defaults/updates not preserving zero values for X/Y/Z and intensity controls

## [0.1.10]

### Added

- Axis display toggle switch
- Atomic radius display settings

## [0.1.9]

### Fixed

- XDATCAR trajectory parsing for files with `Direct configuration=     N` frame markers

## [0.1.8]

### Added

- HD PNG export from 3D view
- Quantum ESPRESSO input/output parsing and IO support (`.in/.pwi/.out/.pwo/.log`) with trajectory extraction
- Trajectory IO for XYZ/EXTXYZ (read, display, export)
- Trajectory playback with adjustable speed (newly opened trajectories default to last frame)
- Adaptive multi-row tab layout for sidebar when width is limited
- Unit-cell display controls for lattice thickness and solid/dashed line style
- XDATCAR trajectory read/write support
- OUTCAR trajectory read support

### Changed

- Improved POSCAR read/write compatibility (VASP 4/5 style headers, scaling factors, selective dynamics)
- Improved playback stability by disposing WebGL resources during re-render

## [0.1.7]

### Added

- Bond thickness control in Display Scale panel with real-time rendering updates

### Changed

- Sidebar reorganized into 4 tabs (Edit, Lattice, Display, Tools)
- Atom Color moved to top of Display tab; Copy/Delete actions restored to top toolbar
- Atom size slider precision refined (step 0.05, 2 decimal places display)
- Atom size slider maximum reduced from 20 to 3

### Fixed

- CIF I/O handling

## [0.1.6]

### Added

- Atom color editing for selected atoms (bond colors synchronized)
- Bond editing workflow: select bond in canvas, create bond from selected atoms, delete selected bond
- `Recalculate All Bonds` action to rebuild auto bonds from current positions
- Click-empty-space behavior to clear current atom/bond selection
- Atom color preview in Atom Color panel based on current selection
- Copy selected atoms action in toolbar (duplicate with offset)
- Display settings panel for background color and unit-cell color
- Full lighting controls (ambient/key/fill/rim) with reset action
- Toolbar actions to open source text and reload structure from disk

## [0.1.5]

### Changed

- ABACUS STRU export to use ONCV pseudopotentials and include NUMERICAL_ORBITAL defaults

## [0.1.4]

### Added

- Box selection for atoms (Shift-drag to select in screen space)
- Bottom status bar showing render status and selected atom coordinates

### Changed

- Multi-select dragging to keep movement in the view plane

## [0.1.3]

### Added

- Lattice editing panel with apply/remove and center-to-cell actions
- Orthographic projection option with view controls
- Supercell display and periodic bond rendering

### Changed

- Export naming defaults
- CIF export validation

## [0.1.2]

### Fixed

- Various bug fixes

## [0.1.1]

### Added

- Undo support for rotation
- 0-360 degree rotation support

### Changed

- Improved rotation preview rendering performance

## [0.1.0]

### Added

- Initial release
