<img src="branding/ACoord-icon.svg" width="72" alt="ACoord" />

# ACoord

ACoord is an open-source toolkit for atomistic modeling, simulation data analysis and scientific visualization on Desktop, in VS Code and with Python.

<p align="center">
  <a href="docs/gallery/index.md#carbon-nanotube"><img src="docs/gallery/nanotube.webp" width="36%" alt="Perspective view of an open carbon nanotube with orange rims" /></a>
  <a href="docs/gallery/index.md#rutile"><img src="docs/gallery/rutile.webp" width="30%" alt="Rutile TiO₂ crystal and unit cell" /></a>
  <a href="docs/gallery/index.md#benzene"><img src="docs/gallery/benzene.webp" width="30%" alt="Benzene with signed isosurfaces of a model π field" /></a>
</p>

<p align="center">
  <a href="docs/gallery/index.md#gold-cluster"><img src="docs/gallery/gold.webp" width="24%" alt="Space-filling Au₅₅ cluster" /></a>
  <a href="docs/gallery/index.md#copper-framework"><img src="docs/gallery/cumof.webp" width="24%" alt="Copper framework with periodic bonds" /></a>
  <a href="docs/gallery/index.md#molybdenum-disulfide"><img src="docs/gallery/mos2.webp" width="24%" alt="Side view of a MoS₂ bilayer" /></a>
  <a href="docs/gallery/index.md#graphene"><img src="docs/gallery/graphene.webp" width="24%" alt="Graphene supercell viewed from above" /></a>
</p>

<p align="center">
  Carbon nanotube · Rutile TiO₂ · Benzene π model · Au₅₅ · Cu-MOF · MoS₂ · Graphene<br>
  <strong><a href="docs/gallery/index.md">View the full gallery and Python examples →</a></strong>
</p>

| I want to… | Start here |
|---|---|
| Build a slab, choose a termination, add defects or place an adsorbate | [Desktop](docs/desktop.md) · [Build and run](apps/acoord-desktop/README.md) |
| Edit simulation inputs, measure geometry or step through a trajectory | [VS Code guide](docs/guide/getting-started.md) · [Marketplace](https://marketplace.visualstudio.com/items?itemName=wxia529.acoord) |
| Compare density grids, map a potential or export a planar average | [Volume Explorer and Python grid tools](docs/volumes.md) |
| Automate figures and field analysis with ASE and Python | [Python guide](packages/acoord-python/README.md) · [PyPI](https://pypi.org/project/acoord/) |

Desktop and VS Code share [structure parsers](packages/acoord-core/README.md) and a [Three.js renderer](packages/acoord-3d). Python uses ASE and ModernGL. All three support [shared VESTA figure settings](docs/vesta.md). Run energy calculations and structural relaxations in your simulation software.

[Documentation](https://wxia529.github.io/acoord/) · [VS Code extension](apps/vscode-acoord)

## Python quick start

Install the published package in a Python 3.10+ virtual environment.

```bash
python -m pip install acoord==0.3.0
python -m acoord --list-presets
```

For grid analysis and isosurfaces, install `python -m pip install "acoord[grids,iso]"`. With a VASP potential file in the working directory, export a planar average along the normal to the ab plane and a moving average over five samples.

```bash
acoord LOCPOT --average c --window 5 --csv profile.csv
```

Render a crystal without downloading a structure file:

```python

from ase.build import bulk
from acoord import load, render

scene = load(bulk("Si", "diamond", a=5.43, cubic=True))
print(scene.counts)

render(scene, "silicon.png", size=(800, 800), ss=2)
```

For VASP files, run `python -m acoord CONTCAR -o structure.png` in the calculation directory.
Structure and isosurface PNG export requires OpenGL 3.3. ACoord 0.2.1 adds automatic selection and `acoord doctor`. It uses the native backend on Windows and macOS and tries EGL before X11 on Linux. See the
[Python guide](packages/acoord-python/README.md) for backend options, charge density,
and shared styles. A local checkout also supports `python -m pip install ./packages/acoord-python`
from the repository root.

## VS Code extension features

- Open common molecular, crystallographic, and simulation formats directly in
  VS Code.
- Inspect structures with an interactive Three.js viewer: rotate, pan, zoom,
  select atoms, measure distances, angles, and dihedrals.
- Edit atom positions, elements, colors, bonds, fixed states, and unit cells.
- Pull new atoms from existing atoms with the directional toolbar brush and a configurable maximum length.
- Insert H-basis ghost atoms at a selection's geometric center or center of
  mass, with an optional signed plane-normal offset.
- Read, edit, and write ABACUS "empty" (`X_empty`) atoms, and generate a complete
  BSSE (counterpoise) calculation set plus geometry / variable-cell relaxation
  `INPUT` files from the command palette.
- Navigate trajectories from formats such as XYZ, XDATCAR, OUTCAR, QE output,
  and CASTEP output.
- Save edited inputs while preserving format-specific calculation sections where
  supported.
- Export structures to other writable formats with **Save As**.

## Structure editor formats

| Format | Read | Write | Notes |
|---|---:|---:|---|
| XYZ | yes | yes | Single structures and multi-frame trajectories |
| CIF | yes | yes | Unit cells and symmetry-expanded atoms |
| POSCAR / CONTCAR / VASP | yes | yes | Unit cells, selective dynamics, Direct/Cartesian export |
| XDATCAR | yes | yes | VASP trajectory, including repeated cell headers |
| OUTCAR | yes | no | VASP output structures |
| PDB | yes | yes | `CRYST1`, `ATOM`, and `HETATM` records |
| Gaussian input | yes | yes | Preserves route/header metadata |
| ORCA input | yes | yes | Preserves input header and blocks |
| Quantum ESPRESSO input | yes | yes | `pw.x` lattices/units; preserves namelists and structure cards |
| Quantum ESPRESSO output | yes | no | Multi-frame output parsing |
| ABACUS STRU | yes | yes | Preserves species, orbitals, magnetism, velocity, spin extras, `X_empty` ghost species |
| CP2K, ABINIT, NWChem, Q-Chem, Wannier90 | yes | geometry | Save to a new file and retain source calculation settings |
| GROMACS GRO, LAMMPS data and dump | yes | geometry | GRO and dump can carry multiple frames |
| DFTB+ GEN, FHI-aims, xTB coord, XSF | yes | geometry | See core format notes for units and periodicity |
| MOL/SDF V2000, MOL2, Cube | yes | no | Explicit connectivity for molecules. Open Cube fields in [Volume Explorer](docs/volumes.md) |
| QCSchema, Chemical JSON, pymatgen JSON | yes | no | Selected molecular and ordered periodic geometries |
| OpenMX DAT | yes | yes | Preserves calculation parameters and species rows |
| CASTEP cell | yes | yes | Lattice, positions, constraints, spin/label metadata |
| CASTEP output | yes | no | Geometry optimization and trajectory output |
| SIESTA FDF | yes | yes | Preserves non-structure parameters |
| ACoord native | yes | yes | JSON format for ACoord-specific metadata |

Read-only output formats can still be opened, inspected, edited in memory, and
exported to a writable format.

## ABACUS Workflows

Three commands turn a structure into runnable ABACUS inputs:

| Command | What it does |
|---|---|
| `ACoord: Generate BSSE (Counterpoise) Set` | Writes `STRU_0..N` + `INPUT_0..N` (each with its own `ntype`), `run_bsse.sh`, `bsse_index.json`, `KPT`, and a README. Fragments can be molecules, elements, or single atoms. |
| `ACoord: Collect BSSE Energies` | Reads the run logs (or `energies.txt`) and writes `bsse_result.md` with `E_total - ΣE_i`. |
| `ACoord: Generate ABACUS INPUT (SCF / Relax / Cell-Relax)` | Adds `relax_nmax`, `relax_method`, `force_thr_ev`, `cal_force`, `cal_stress`, `stress_thr`, or MD keywords to the existing `INPUT`, keeping everything else. |

Empty atoms (`H_empty`, `O_empty`, ...) are parsed as ghosts, rendered as
translucent wireframe shells, excluded from bonds and move flags, and written
back with their original label. See the
[ABACUS BSSE & Relaxation guide](docs/guide/abacus-workflows.md).

## Install and Use

### From VS Code Marketplace

1. Open VS Code.
2. Open the Extensions view.
3. Search for `ACoord`.
4. Install **ACoord** by `wxia529`.

### From Source

```bash
git clone https://github.com/wxia529/acoord.git
cd acoord
npm install
npm run build
```

Open the repository in VS Code and press `F5` to launch an Extension
Development Host.

### Open a Structure

1. Open a supported file such as `structure.cif`, `water.xyz`, `POSCAR`, or
   `STRU`.
2. Click the ACoord preview icon in the editor title bar, or run
   `ACoord: Open Structure Editor` from the Command Palette.
3. Use the 3D canvas and side panels to inspect or edit the structure.

Common controls:

| Action | Control |
|---|---|
| Rotate | Left-drag empty canvas |
| Pan | Right-drag or middle-drag |
| Zoom | Mouse wheel |
| Select atom | Click atom |
| Multi-select | Ctrl/Cmd-click |
| Box select | Shift-drag empty canvas |
| Delete selected atoms | Delete / Backspace |
| Save | Ctrl/Cmd-S |
| Atom brush | Choose an element, toggle **Brush**, then drag from an existing atom |

## Editing and Save Behavior

ACoord keeps domain logic in the VS Code extension host. Parsing, bond
detection, color/radius assignment, edit history, and serialization happen in
TypeScript outside the webview; the webview focuses on rendering and user input.

Supported edits include:

- Add, delete, move, copy, paste, and change atoms.
- Edit Cartesian and fractional coordinates.
- Create, delete, and recalculate bonds.
- Edit unit cell parameters and generate supercells.
- Mark atoms as fixed or free for geometry optimization workflows.
- Apply built-in or custom color schemes.
- Insert Gaussian/ORCA dummy and ghost centers while preserving their distinct
  computational semantics.

When saving an existing input file, ACoord tries to update only structural data
and preserve calculation settings:

- Gaussian, ORCA, QE, STRU, OpenMX, SIESTA, and related formats preserve
  non-structure sections where the parser supports round-trip metadata.
- QE Save As asks whether to write `ATOMIC_POSITIONS crystal` or `angstrom`;
  VASP/POSCAR Save As similarly asks for `Direct` or `Cartesian` coordinates.
- Fixed-atom or selective-dynamics flags are written only when there is a real
  constraint. If all atoms are unconstrained, writable formats omit the redundant
  fixed/free flags where the format allows it.
- Ordinary saves preserve all XYZ and XDATCAR frames. Use **Save As** to export
  one frame to a separate file. OUTCAR, QE output and CASTEP output are read-only.

## Analysis and image export

- **ACoord: Compare Structures** reads two saved files and prompts for frames.
  The report lists Cartesian displacement vectors, RMSD, maximum displacement
  and volume change. Check that atom order matches. Periodic mode maps the
  reference fractional coordinates into the target cell before finding the
  nearest image. Neither mode fits a rotation or translation.
- **ACoord: ABACUS Preflight** checks a saved calculation directory. Open
  **Problems** for INPUT and STRU diagnostics. Checks include declared species,
  ntype, cell volume, KPT, pseudopotential paths and LCAO orbital entries.
  It does not run ABACUS or validate the contents of pseudopotentials.
- In **Trajectory**, click the energy trace or jump to its minimum. Values
  are original calculation energies in eV. Sources are VASP TOTEN, QE total
  energy converted from Ry, CASTEP final energy and XYZ comments with
  energy= or energy_ev= (unitless values assumed eV). Gaps indicate missing data.
- **Export** saves a PNG with optional transparency at 2× or 4× viewport size,
  or a long edge of 3840 or 7680 pixels, subject to the GPU limit.

## Monorepo Layout

```text
acoord/
├── apps/
│   └── vscode-acoord/      # VS Code extension, parsers, services, webview
├── packages/
│   └── acoord-3d/          # Three.js rendering engine package
├── docs/                   # VitePress user documentation
├── nx.json                 # Nx task graph configuration
├── package.json            # Workspace scripts and dependencies
└── package-lock.json
```

### `apps/vscode-acoord`

The extension contains the file parsers, structure model, edit services, custom
editor provider, webview UI, tests, and VS Code package metadata.

Key paths:

- `src/io/parsers/` - format parsers and serializers
- `src/models/` - atoms, bonds, structures, unit cells
- `src/services/` - edit, selection, bond, clipboard, display services
- `src/shared/protocol.ts` - typed extension-host/webview messages
- `media/webview/` - browser UI and interaction code

### `packages/acoord-3d`

The renderer package exposes the Three.js rendering engine used by the VS Code
webview. It owns the low-level scene, atom/bond rendering, camera, lighting, and
selection visuals.

## Development

### Prerequisites

- Node.js compatible with the workspace lockfile
- npm
- VS Code 1.90 or later for extension debugging

### Root Commands

```bash
npm install              # Install workspace dependencies
npm run build            # Build all projects
npm run test             # Run all tests through Nx
npm run watch            # Watch all projects
npm run lint             # Lint all projects
npm run package          # Build the VS Code extension VSIX
npm run docs:dev         # Run the VitePress docs site
```

### Project Commands

```bash
npx nx run acoord-3d:build
npx nx run acoord-3d:test
npx nx run vscode-acoord:build
npx nx run vscode-acoord:test
npx nx run vscode-acoord:lint
npx nx graph
```

Single parser test example:

```bash
cd apps/vscode-acoord
npx mocha src/test/unit/parsers/qe.test.mts
```

Before opening a pull request or publishing a build, run:

```bash
npm --workspace acoord run lint
npm --workspace acoord run test:unit
npm --workspace acoord run compile
npm run build
```

## Architecture Notes

The main design rule is that the extension host owns computation and the webview
is a renderer:

| Extension host | Webview |
|---|---|
| Parser and serializer logic | Three.js canvas |
| Bond detection | Mouse and keyboard input |
| Color/radius calculation | Rendering received data |
| Structure edits and undo/redo | Sending typed messages |
| File save/export behavior | Display controls |

This keeps file-format behavior testable in Node and avoids duplicating domain
logic in browser code.

## Documentation

- [User Documentation](https://wxia529.github.io/acoord/)
- [File Format Guide](docs/guide/file-formats.md)
- [Editing Tutorial](docs/tutorials/editing-atoms.md)
- [Extension Development Guide](apps/vscode-acoord/DEVELOPMENT.md)
- [Renderer Package Guide](packages/acoord-3d/README.md)

## Publishing

- VS Code extension package: `npm run package`
- Documentation site: VitePress content in `docs/`, deployed by GitHub Pages
  workflow on pushes to `main`

## License

MIT License. See [LICENSE](LICENSE).

## Performance and regression tests

Large trajectories use an editor frame cache. Save As warns when the target
format may omit populated properties such as constraints, ghost centers or
calculation settings. See [benchmarks and validation](benchmarks/README.md)
for reproducible host and Chromium checks, workload definitions and limitations.

## Development

Use [dev](https://github.com/wxia529/acoord/tree/dev) for ongoing work. See [the contribution guide](CONTRIBUTING.md) for branch conventions, CI checks and downloadable development builds.

## Tagged builds

Push a stable tag matching the corresponding package version to run its workflow. Check the release commit before pushing a tag. The following examples identify three separate release channels.

| Tag example | Output |
|---|---|
| `v0.6.2` | VS Code extension packaged as a VSIX on GitHub Releases. Marketplace publication is separate. |
| `desktop-v0.3.0` | Windows x64 portable ZIP and NSIS installer, Linux x86_64 AppImage, DEB and RPM, and a universal macOS ZIP. CI verifies both Intel and Apple Silicon slices. The build uses an ad hoc signature and has no Apple notarization. |
| `python-v0.3.0` | Python wheel and source distribution published through TestPyPI and PyPI. |

The [product website](https://wxia529.github.io/acoord/) and [documentation](https://wxia529.github.io/acoord/overview.html) deploy together on updates to main. Preview both with `npm run docs:dev`.
