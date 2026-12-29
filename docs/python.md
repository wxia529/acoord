# ACoord Python

Try the [carbon nanotube example](/gallery/#carbon-nanotube) to explore perspective projection, or browse the [gallery](/gallery/) for crystals, periodic bonds and signed isosurfaces.

The [Gallery setup instructions](/gallery/) use the repository checkout to match the figures. The default depth fog keeps nearby atoms clear and fades distant ones. To disable it, pass `appearance=Style(fog="none")` to `render` after importing `Style` from `acoord`.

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
[Python guide](https://github.com/wxia529/acoord/tree/main/packages/acoord-python) for backend options, charge density,
and shared styles. A local checkout also supports `python -m pip install ./packages/acoord-python`
from the repository root.

See [VESTA figures](/vesta) to share styles with the GUI.
