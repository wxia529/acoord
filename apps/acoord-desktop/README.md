<img src="src-tauri/icons/icon.png" width="72" alt="ACoord" />

# ACoord Desktop 0.3.0

Open a structure, field or trajectory by dropping it into the window. Each file opens in a tab. To start without a file, create a crystal, add an atom or build a nanotube from the welcome screen.

[Install](#install-from-github-releases) · [Mouse controls](#shared-mouse-controls) · [Build a model](#modeling) · [Run from source](#build-and-run)

## Install from GitHub Releases

Choose a [Desktop release](https://github.com/wxia529/acoord/releases) tagged `desktop-v*`. Verify downloads against the attached SHA256SUMS.txt.

- Windows x64 offers a portable ZIP and a setup executable. Extract the ZIP before running the app. The portable build needs the WebView2 runtime.
- On macOS, extract the universal ZIP for Intel or Apple Silicon. The app is ad hoc signed and has no Apple notarization.
- Linux x86_64 offers DEB, RPM and AppImage. For AppImage, make the downloaded file executable before launching it.

## Viewing fields

Open CHGCAR, Cube, DX or MRC directly. Drop a second grid on **Grid B** for arithmetic or mapping. **Apply** remembers the current controls in memory. **Revert** restores them. Save a scalar field as Cube, XSF or DX, or choose XYZ for coordinates only. Closing the tab stops the worker.

## Workspace

**Save as** lets you select a format before choosing the destination. **Export PNG** captures the current view at twice the canvas resolution. The browser preview uses upload and download controls.

Open files in separate tabs. Each tab keeps its own history, camera, selected atom, display options and recovery copy. Ctrl+N returns to the start screen without closing tabs. Ctrl+W closes the active document. Ctrl+Tab and Ctrl+Shift+Tab cycle through documents. Closing the native window checks all unsaved tabs.

Use Ctrl+Shift+O to browse a folder. The desktop stores the last eight recent file entries locally. The browser preview keeps recent files only for the session. Clear the list from the start screen.

- Press Ctrl+Shift+P to search commands in English or, with the Chinese interface, Chinese. Use the language button in the title bar to switch.
- Alt+left-drag to pan, Shift+right-drag to rotate and scroll to zoom. Right-click an atom in the list or viewport for editing actions.
- Press Ctrl+J for the coordinate table. Enter or leaving a field applies one change. Escape cancels it. Fractional coordinates require a unit cell.
- Drag pane dividers to resize. Ctrl+B and Ctrl+Shift+B toggle the side panes. The layout, theme and language persist locally when storage is available. Choose Tools → Reset layout to restore default pane sizes.

### Windows title bar


On Windows the toolbar includes the window controls. Drag the logo or empty title bar space to move the window. Double-click these areas to maximize or restore. The close button next to a filename closes the structure. The far-right close button requests application exit and checks for unsaved edits.

## Shared mouse controls

Choose Select and open **Mouse** in the lower right of the canvas. ACoord Desktop and the extension use the same gesture defaults. Each host stores preferences locally.

- Double-click an atom to focus it. Press P to pick a pivot, or use **Center on selection**. Use the cube to align the camera. The arrows and [ / ] keys revisit camera poses independently of geometry undo.
- Left-drag with Box, Lasso, Brush or Sphere. Shift or Ctrl/Cmd adds to the selection and Shift+Alt+left subtracts. Alt+left pans and Shift+right rotates. Visible centers checks whether another atom covers the projected center. Sphere uses a 3D radius around the starting point.
- Hold Shift+Alt before dragging with the right button to move an atom. Drag from empty space to move the current selection without rotating the camera. Snap to a 0.1 Å grid or a lattice point, or use 15° angle steps. Release to commit once. Escape cancels.
- Click a bond to select its endpoints. Use the bond button to create or remove a bond. Select two to four sites in order and drag the distance, angle or dihedral handle horizontally to move the last atom. Check nearby bonds before saving.
- Trackpad mode maps scrolling to pan. Pinch zoom, touch rotation and six-axis controllers depend on the host input APIs. Supported controllers use Gamepad or an explicitly authorized WebHID connection.

## Tool windows and views

Build, selection and measurement tools stay open alongside the canvas. Double-click a title bar to float a tool or return it to the right dock. Drag it to any edge or use its dock menu. Resize a floating window at the lower right, pin it above other tools or collapse it. Tools sharing an edge appear as tabs. The app remembers placement per tool. Window offers modeling, analysis, surface and presentation layouts. Reset layout closes tool windows and clears their placement preferences.

- Each document retains its open forms while switching tabs. The most recently focused visible geometry tool controls the preview. Switching tools suspends the previous preview. **Apply and continue** commits a single edit and keeps the source form open. The next preview uses the updated structure. Choose the current document, a new document or preview only. Reset restores defaults. Escape closes the front tool. Saving always uses the committed structure.
- Window → History navigates the document snapshots. The revision number advances on every structural change, including undo and redo. Detached coordinate edits carry the source revision. An outdated edit is rejected and the current geometry is sent back.
- Window → Side by side, Stacked views or Four views keeps the main canvas and adds independent views. Secondary panes can compare other documents read-only. Use Link cameras for synchronized orientation and zoom. Fit, axis commands and PNG export target the active pane.
- Window → Detach coordinates or Detach viewport opens an independent OS window tied to its original document. The source tab can be in the background. Closing it closes the attached windows. Use the monitor selector to move a window. Browser previews require pop-ups and may restrict monitor access.

## Display style

View → Display style offers ball and stick, space filling, sticks, wireframe and balls. Adjust lighting, quality, bond width and atom scale. Element and atom overrides control individual styles, color, radius, opacity and visibility. The custom preset slot saves settings except per-atom overrides. The settings and visual images do not alter the saved coordinates or the atom count.

Pair cutoffs affect displayed bonds. Periodic images extend up to four repeats per side along each lattice vector. Coordination polyhedra use convex hulls of nearby sites within the chosen cutoff. These are geometric aids. Inspect crystal planes and directions using signed Miller indices and a fractional plane offset. Very large image ranges or neighbor searches are limited to keep the editor responsive.

## Modeling

- **Build crystal** opens a new tab with a conventional cubic template. Specify one or two elements and a lattice constant. Diamond defaults to silicon. The templates generate explicit sites with no live symmetry constraints.
- **Add atom** accepts Cartesian coordinates in Å or fractional coordinates in a periodic cell. Translated duplicates are rejected. Pick a site in the viewer or list to edit its element and coordinates or delete it.
- **Lattice parameters** can hold fractional coordinates fixed or preserve the current Cartesian positions. On a molecule this creates a periodic cell.
- **Supercell** creates independent replicas along all three lattice vectors. Removing periodicity produces a finite structure.
- **Surface slab** accepts signed Miller indices. The indices are reduced to coprime integers, each at most 10000 in magnitude. The plane normal becomes Z. Pick an occupied layer as the bottom termination. The corresponding top layer follows from stacking complete periods. This preserves stoichiometry and does not compensate polar surfaces. The new height is the number of periods times the reduced plane spacing plus added vacuum. Outer nuclei are centered, so the total gap between periodic replicas can exceed the added vacuum.
- **Nanocluster** takes a sphere, cube or octahedron centered on the current cell from the repeated crystal. The output is finite. Radius means half the edge length for cubes.
- **Carbon nanotube** rolls a graphene sheet with indices n ≥ m ≥ 0. The bond length refers to the flat sheet. Choose an open finite tube or an axially periodic cell with a 15 Å lateral gap.

Use Ctrl/Cmd+O to open, Ctrl/Cmd+S to save as, Ctrl/Cmd+Z to undo and Ctrl/Cmd+Shift+Z to redo. Up to 30 recent snapshots are retained. The bond count includes periodic connections. **Boundary bonds** shows the short segments that cross cell faces.

## Scope

The desktop and extension share 33 parsers through [ACoord Core](../../packages/acoord-core/README.md). Use the playback slider for trajectories. **Save as** exports the displayed frame. **Extract frame** creates a separate editable tab. Read-only output files default to Save as .acoord. See [parser verification and limits](PARSER_ALIGNMENT.md). The desktop targets geometry editing. Keep source files for auxiliary simulation settings, occupancies and symmetry metadata. CIF output uses explicit P1 sites. Exporting formats can lose constraints or metadata. Bonds are distance-based estimates. Generated structures have no energy minimization or termination passivation.

## Interactive modeling

Open an existing structure and choose a builder. The right panel previews geometry in the 3D viewport while leaving the source snapshot unchanged. Drag the termination, repeats or vacuum slider in Surface slab. Use Fit after a large change in cell dimensions. Build commits the displayed draft in one edit. Escape discards it. Crystal templates and nanotubes default to their own tabs.

- Left-drag in the viewport to select all projected atom centers within a rectangle, including occluded sites. Shift or Ctrl/Cmd-click adds atoms. Ctrl+A selects all and Ctrl+I inverts. Select by condition uses element, one-based index, Cartesian coordinate, fixed flag or bond count.
- Pick two, three or four atoms in sequence for distance, angle or signed dihedral. Geometry uses the displayed Cartesian positions without minimum-image wrapping. Create a supercell for bonds crossing a unit-cell boundary.
- M translates, R rotates about the selection centroid and Delete removes selected atoms. Ctrl+C and Ctrl+V use an in-app atom clipboard.
- Crystal symmetry runs [Moyo](https://github.com/spglib/moyo) locally in a Web Worker. Adjust the positional tolerance in Å. Inspect the space group, Wyckoff labels and operations, then preview a symmetry operation or a standardized primitive or conventional cell. Standardization regenerates sites and drops per-site metadata.
- Adsorption searches for top, bridge and hollow sites on the positive a × b surface. This geometric search takes up to 512 surface atoms, using a top layer depth of 0.25 Å. Place an atom or a fragment from another tab with its first atom as the anchor. Check vacuum and periodic images before further calculation.
- Heterostructure takes a second periodic tab. Matching compares 1–6 diagonal repeats per in-plane direction and requires in-plane angles within 0.1°. The upper layer takes the reported strain. Choose the gap, lateral shift and additional vacuum. There is no twist-angle or general integer-matrix search.
- Defects creates vacancies, substitutions and dopants by selection or species in input order. Interstitials use fractional positions.

These builders generate starting geometries. They do not relax structures, rank adsorption energies or determine defect charge states.

React owns editing history and the viewport. The Rust shell handles native dialogs and same-directory atomic writes. The private `acoord-core` package owns the platform-independent models, parsers and modeling operations. Input text of at least 262144 UTF-16 code units is parsed in a cancellable worker. Reading the file, transferring the result and creating the viewport still require memory and time.

## Direct viewport tools

The vertical toolbar is inside the left edge of the viewport. Choose the same tool again or press Escape to return to selection.

- Select one or more atoms and drag a colored arrow to translate along X, Y or Z. With two or more atoms, drag a rotation ring to rotate the group about its centroid. Release to commit one undoable change. Escape during a drag cancels the gesture. The numeric M and R dialogs remain available.
- The ruler adds sites in click order. Two sites draw a distance, three an angle arc, and four a signed dihedral with two shaded planes. Click another site to start over. These annotations track the camera and appear in PNG exports.
- In Surface slab, enable **Show cut on original cell**. Drag the translucent plane or its center handle, then release to snap to an occupied layer. Turn the option off to inspect the resulting slab. In Adsorption, click a colored marker to change the surface site.
- Choose **Draw** on the start screen or in the viewport. The atom tool replaces a picked element or places one on a camera-facing plane through the last selected atom, falling back to the camera target. The bond tool toggles one connection between two clicked endpoints. The fragment tool places a template or another open document using its first atom as the anchor, with an optional rotation around Cartesian Z. Enable **Link to selection** to connect the anchor to a single selected host atom. These edits switch connectivity to explicit bonds. Save as .acoord to retain them.
- **Overlay structures** displays other open tabs at their original Cartesian coordinates. Check each reference and adjust its opacity. Use Fit for larger reference models. The overlays stay visible when the panel closes. Clear them before exporting a single-structure image. The model file, selection, measurement and editing tools operate on the active document only.

## Recovery

Unsaved edits are copied to local storage. At startup, select **Recover** or **Discard** for each pending copy. Explicitly saving, undoing to the saved revision or confirming a close clears the active copy. A failed storage write displays a warning. Storage quotas, private browsing, removal of application data and abrupt termination before the write completes can prevent recovery. This snapshot does not include the undo history. Native file dialogs check previously opened files for external changes before replacement. Dragged files do not expose the original path to this check.

## Build and run

Use Node 22+, npm, stable Rust, and the native build dependencies for Tauri 2. Linux builds need GTK 3 and WebKitGTK 4.1 development files, a C toolchain and pkg-config. Run from the monorepo root.

```sh
npm ci
npm run desktop
# Browser preview without Rust
npm run desktop:web
# Native application and platform bundles
npm run desktop:build
# Linux Debian package only, after building acoord-3d
npm --workspace acoord-desktop run tauri -- build --bundles deb
```

The executable and packages are under `apps/acoord-desktop/src-tauri/target/release/`. On Linux, a WebGL2-capable WebKitGTK runtime is required. If a driver shows a blank canvas, try launching once with `WEBKIT_DISABLE_DMABUF_RENDERER=1`.

## Verification

```sh
npm --workspace acoord-core test
npm run build
cd apps/acoord-desktop
node test/desktop.mjs
node test/recovery.mjs
node test/project.mjs
node test/workspace.mjs
node test/selection.mjs
node test/crystals.mjs
node test/materials.mjs
node test/gizmo.mjs
node test/guides.mjs
node test/drawing.mjs
node test/annotations.mjs
node test/windows.mjs
node test/mouse.mjs
node test/altDrag.mjs
node test/navigation.mjs
node test/devices.mjs
(cd ../vscode-acoord && node --import tsx build/mouseSmoke.cjs)
node test/nativeWindows.mjs
node test/multiview.mjs
node test/display.mjs
node --import tsx test/symmetry.mts
```

The UI smoke test uses a local Playwright installation and Chromium. Set `PLAYWRIGHT_PATH` to the module directory if it is installed elsewhere. Set `SNAPSHOT_DIR` to an existing output directory to retain screenshots.
