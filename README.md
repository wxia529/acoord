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

## Choose where to start

| Task | Install | First steps |
|---|---|---|
| Build a slab, place an adsorbate or compare models | [Desktop downloads](https://github.com/wxia529/acoord/releases/tag/desktop-v0.3.0) | [Preview a surface](docs/desktop.md) |
| Edit a calculation input or inspect a relaxation | [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=wxia529.acoord) · [VSIX](https://github.com/wxia529/acoord/releases/tag/v0.6.2) | [Open a structure](docs/guide/getting-started.md) |
| Render figures or process a batch of structures | [Python on PyPI](https://pypi.org/project/acoord/) | [Python quick start](packages/acoord-python/README.md) |

## Render your first figure

Install `python -m pip install acoord` in a Python 3.10+ virtual environment. This example builds a silicon crystal locally and writes `silicon.png`. Rendering requires OpenGL 3.3.

```python
from ase.build import bulk
from acoord import render

render(bulk("Si", "diamond", a=5.43, cubic=True), "silicon.png", size=(800, 800), ss=2)
```

Already have a VASP structure? Run `python -m acoord CONTCAR -o structure.png` in the calculation directory. For the exact Gallery settings, follow the [checkout instructions](docs/gallery/index.md).

## Work with simulation data

- [Check format and save support](docs/guide/file-formats.md) before converting a file.
- [Play a trajectory](docs/tutorials/working-with-trajectories.md) or [prepare ABACUS inputs](docs/guide/abacus-workflows.md).
- [Compare grids and export profiles](docs/volumes.md) or [share VESTA settings across all three tools](docs/vesta.md).

## Development

Start on `dev`. The [contribution guide](CONTRIBUTING.md) covers local checks, preview builds and releases. The [documentation site](https://wxia529.github.io/acoord/overview.html) deploys from `main`.

[Desktop](apps/acoord-desktop/README.md) · [VS Code](apps/vscode-acoord/DEVELOPMENT.md) · [Python](packages/acoord-python/) · [Structure parsers](packages/acoord-core/README.md) · [Three.js renderer](packages/acoord-3d/) · [Benchmarks](benchmarks/README.md)

## License

[MIT](LICENSE)
