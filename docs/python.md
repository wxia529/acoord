# ACoord Python

Render a structure from a file or an ASE object. For a figure you can reproduce without downloading any data, start with the silicon example.

## Install

Use a Python 3.10+ virtual environment. The published package supports the silicon example.

```sh
python -m pip install acoord==0.3.0
python -m acoord doctor
```

Rendering requires OpenGL 3.3. Windows and macOS use the native backend. Linux tries EGL first, then X11. Leave `--backend auto` enabled unless you need to diagnose a specific driver.

## Render silicon

Save this as `demo.py` and run `python demo.py`. Open `silicon.png` in the same directory.

```python
from ase.build import bulk
from acoord import load, render

scene = load(bulk("Si", "diamond", a=5.43, cubic=True))
print(scene.counts)

render(scene, "silicon.png", size=(800, 800), ss=2)
```

If you already have a VASP structure, run `python -m acoord CONTCAR -o structure.png` instead.

## Choose a task

The detailed Python guides are in Chinese. The [Gallery](/gallery/) has seven runnable examples with English instructions.

- [Select sites, periodic images and bonds](/python/structures)
- [Change colors, radii and fog](/python/style)
- [Set the camera, export TIFF or PDF and choose DPI](/python/camera)
- [Measure distances, label atoms and compare figures](/python/figures)
- [Render trajectories, GIFs and MP4 videos](/python/trajectory)
- [Plot isosurfaces, slices and planar averages](/python/fields)
- [Project coordinates and pick visible atoms](/python/pixels)

## Reproduce the Gallery

The [Gallery setup](/gallery/) installs the package from the same checkout as the examples. That build adds depth fog to the default ACoord preset. The published 0.3.0 wheel predates this setting. To keep every atom clear in the checkout build, use `render(scene, "clear.png", appearance=Style(fog="none"))` after importing `Style` and `render` from `acoord`.

## Troubleshooting

- `python -m acoord doctor` tests the backend, shaders and pixel readback. A failed check returns exit code 1.
- Force the native backend with `--backend default` or EGL with `--backend egl`. Explicit choices disable fallback. Headless Linux needs EGL drivers. To try Mesa software rendering, set `LIBGL_ALWAYS_SOFTWARE=1`. X11 requires a working `DISPLAY`.
- To check parsing without OpenGL, run `python -m acoord CONTCAR --save-scene scene.json`.
- Install `python -m pip install "acoord[grids,iso]"` for grid adapters and VTK. The `--volume` option uses VTK’s own rendering backend.
