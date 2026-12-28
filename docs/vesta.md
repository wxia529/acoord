# Interactive VESTA viewport and shared figures

## Edit a periodic structure

In either Desktop or the VS Code structure editor, open a crystal and choose **Classic → VESTA** at the top right of the main viewport. Select **Complete**, **Closed** or **Cell**, then choose **Ball and stick** or **Space filling**. The site counter includes displayed images. The document atom count stays unchanged. Switching back to Classic restores the normal display controls and replication settings.

Hover over an image to see its displayed coordinates and source atom number. Click it to select every copy of the same atom. Region selection deduplicates source IDs. Shift+Alt+right-drag previews motion of all copies and attached rods. Escape cancels the gesture. Releasing commits one edit and recomputes the periodic images, so a site that leaves a cell face can have fewer visible copies. Saving writes the source atoms only.

Choose **Use in viewport** in the figure dialog to transfer the model, boundary and element overrides. The working view uses its own camera and unit-cell visibility controls. The figure dialog remains available for precise orientation and supersampled output.

## Export a figure

Open a periodic structure. In Desktop, choose **Display style → VESTA figure**. In the VS Code editor, choose **VESTA** in the toolbar. The figure has its own white canvas. Closing it leaves the working camera, structure, editor theme and undo history intact.

The two clients share a figure dialog and export 1440 × 1440 PNGs. They request 3× supersampling, reducing the factor if limited by the GPU. The preview uses 960 pixels. For layers over 2,000 instances the WebGL adapter reduces mesh tessellation to 24 segments. The Python path always uses 96. Very large expansions can reach the core's neighbor or image limits.

## Reuse the settings

Choose **Save style** in either client. Open the file with **Load style** in the other client. The example [YVO₄ style](https://github.com/wxia529/acoord/blob/HEAD/packages/acoord-python/examples/yvo4.acoord-style.json) recolors V and enlarges Y. Element overrides can be written in JSON. This first version exposes boundary, representation, cell visibility, view and rotation in the dialog. It supports only VESTA. Jmol remains available through the original Python API.

From the repository root, install the [Python package](https://github.com/wxia529/acoord/blob/HEAD/packages/acoord-python/README.md) and render the same crystal.

```bash
python -m pip install ./packages/acoord-python
cd packages/acoord-python/examples
acoord 1527821.cif --config yvo4.acoord-style.json --size 1440 1440 --ss 3 -o custom.png
```

The portable file has format `acoord.style/1`. It contains no atom positions. The Python `acoord/1` snapshot stores a resolved scene and remains a separate file type. The GUI loads styles on top of its current structure. Density meshes and arbitrary Python per-site rules remain Python features.

## Rendering contract

* The Python package owns `vesta.json`, `geometry.json`, `vertex.glsl` and `fragment.glsl`. TypeScript bundles those files at build time. Desktop and VS Code do not require a Python runtime.
* The extension host and Desktop use `acoord-core/src/vesta.ts` to generate the finite set of sites and directed coordination extensions defined by Python. Display bonds come from those rules, independent of editable bonds. Sites carry original atom indices. Both the interactive VESTA layer and the figure use expanded coordinates. Only the original atom IDs are editable.
* The three directions follow the oriented face normals a × b, a × c and b × c. Rotations are active X, Y and Z turns in degrees. Size and fog use ångströms in the centered view. Projection is orthographic. RGB values are passed directly to the shared shader. Both export paths use separable Lanczos-3 filtering.
* For COD 1527821 the cell, closed and complete scenes have 24, 47 and 107 sites and 28, 64 and 144 bond records. A space-filling view suppresses all rods.

## Reproduce the comparison

Build the renderer, desktop frontend and extension first. Set PLAYWRIGHT_PATH if Playwright is installed outside the workspace. Run with a Chromium installation and an OpenGL 3.3 EGL environment.

```bash
npm --workspace acoord-3d run build
npm --workspace acoord-desktop run build
npm --workspace acoord run compile
export SNAPSHOT_DIR="$(mktemp -d)"
(cd apps/acoord-desktop && node test/viewportVesta.mjs && node test/figure.mjs)
(cd apps/vscode-acoord && node --import tsx build/viewportSmoke.cjs && node --import tsx build/figureSmoke.cjs)
python packages/acoord-python/tests/compare_figures.py "$SNAPSHOT_DIR"
```

The comparison checks decoded RGB equality between the two Chromium clients. For Python versus WebGL it checks a mean absolute channel error up to 0.1 on the 0–255 scale and at most 0.3% of pixels exceeding 5 in any channel. To also compare against the original article PNGs, pass `--reference /path/to/figures`. These thresholds are regression checks for this fixture. Different GPU drivers may vary.

## FeCu calibration

The active VESTA material uses position-dependent highlights and separate bond and sphere exponents. Fog depth and the highlight direction use the longest lattice vector as the length scale. These are estimates from two VESTA exports. The article comparison uses the original fixed-light material for the historical PNGs. The browser comparison always uses the current material.

To repeat the reference check, place the original CONTCAR, FeCu.png and FeCu-f.png together in a local folder. The script renders both views at 117.2 pixels/Å, compares foreground RGB values, and checks the frame for unexpected geometry. The left margin containing the orientation legend is excluded.

```bash
python packages/acoord-python/tests/compare_fecu.py /path/to/references /tmp/acoord-fecu
```
