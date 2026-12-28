# ACoord Python


With Python 3.10+ and Git, run in a virtual environment:

```bash
python -m pip install "acoord @ git+https://github.com/wxia529/acoord.git@main#subdirectory=packages/acoord-python"
python -m acoord --list-presets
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
PNG export needs OpenGL 3.3 (Linux EGL by default). See the
[Python guide](https://github.com/wxia529/acoord/tree/main/packages/acoord-python) for backend options, charge density,
and shared styles. A local checkout also supports `python -m pip install ./packages/acoord-python`
from the repository root.

See [VESTA figures](/vesta) to share styles with the GUI.
