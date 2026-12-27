# ACoord performance and acceptance checks

Run from the workspace root with Node 22 and the workspace dependencies installed.

```bash
node --expose-gc --import tsx benchmarks/host.mts
TRAJECTORY_ONLY=1 FRAMES=10000 node --expose-gc --import tsx benchmarks/host.mts
node --import tsx benchmarks/periodic.mts
npm run build
SNAPSHOT_DIR=/tmp/acoord-images node benchmarks/browser.mjs
```

The browser check needs Playwright with Chromium installed. Set
`PLAYWRIGHT_PATH` to the absolute directory of an existing Playwright Node
package if it is outside the workspace. The script starts headless Chromium,
renders generated structures with the engine, and exercises the compiled
Webview with a recording VS Code bridge. It checks selection, mouse rotation,
Escape cancellation, trajectory navigation, virtual scrolling, PNG dimensions,
transparency, and cleanup. Set `SNAPSHOT_DIR` to retain the PNG for comparison
across runs on the same Chromium build and graphics driver.

## Local measurements

Single-run samples from Node 22.24 and headless Chromium with software WebGL.
Timing varies with load, GC, and graphics hardware. The 100k host case may
need over 1 GB of process memory. No hard timing thresholds are enforced.

| Workload | Before | After |
| --- | ---: | ---: |
| Nonperiodic bonds, 10,000 C | 905 ms | 199 ms |
| Nonperiodic bonds, 100,000 C | 12,568 ms | 2,279 ms |
| Periodic bonds, 1,000 C | 395 ms | 45 ms |
| Periodic bonds, 97,336 C | unmeasured | 3,218 ms |
| Serialized render message, 100k C and 293,501 bonds | 233.8 MB | 116.9 MB |
| XYZ index/open, 200 frames × 1,000 atoms | 462 ms | 31 ms |
| Same XYZ, retained JS heap delta after reading 100 frames | 149 MB | 7.2 MB |
| Picking, 10,000 atoms, mean of 30 queries | 0.89 ms | 0.29–0.51 ms |

The 10,000-frame XYZ case took 225 ms to index and open. The first 100
sequential frame changes averaged 1.86 ms each before rendering. Heap delta
was 132 MB. The source string is generated before timing. Heap delta includes
any flattening of that string, excludes native buffers and is not peak RSS.

Browser scene setup measures CPU submission. Only the rotation probe waits
for actual WebGL readback. At 10,000 atoms, five synchronized rotations
measured 1.18 fps with 16 × 12 spheres and 3.36 fps with 8 × 6 spheres.
These are software-rendered, atom-only samples at a 550 × 400 viewport.
The 50k and 100k browser cases measure setup and picking only. The dense
interactive view uses lower sphere detail starting at 5,000 selectable
atoms. PNG exports restore full sphere detail.

## Scope and safety

- Editor inputs of at least 1,048,576 JS string units use indexed frame
  access for XYZ, XDATCAR, OUTCAR and QE. XYZ indexes text offsets.
  The other readers scan coordinate blocks up front and defer creation of
  atom models. The source remains in memory. Six unedited frames are cached,
  and edited frames stay resident. Full exports still visit every frame.
- Periodic bond detection searches the same 27 translations as the original
  implementation. It uses Cartesian grid queries and preserves the nearest
  matching image. The periodic benchmark verifies three bonds per site on
  a simple cubic lattice. A separate test checks a skew cell against exhaustive
  enumeration.
- The 6 × 6 conversion matrix checks the water fixtures across XYZ, CIF,
  POSCAR, STRU, QE input and PDB. It supplies a box for isolated molecules
  and checks atom counts, element/coordinate matching modulo periodic images
  and the first lattice length. Separate tests cover constraints, metadata,
  indexed edits, hot-exit recovery and cross-frame history.
- The recording bridge does not start VS Code. Native file dialogs, the
  host undo command stack and physical GPU performance require separate
  verification in an Extension Development Host.
