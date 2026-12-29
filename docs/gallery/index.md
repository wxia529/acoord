---
sidebar: false
---

# Gallery

All seven figures use ACoord Python’s default depth fog. Compare the two orange rims of the nanotube with the orange boundary atoms in the top view of graphene. The far rim fades with distance, while the flat sheet stays clear.

Expand the Python example below each preview to render a PNG.

<details>
<summary>Run the examples locally</summary>

Use Python 3.10+ and OpenGL 3.3. To match these previews, install the Python package from the same checkout as this page. Run the commands below in a virtual environment from the repository root. The benzene example uses the optional `iso` extra for surface extraction.

```sh
python -m pip install "./packages/acoord-python[iso]"
python -m acoord doctor
```

Run the examples from the repository root so the Cu-MOF input and nanotube script are available. For a larger export, increase both values in `size` by the same factor.

</details>

<div class="figure-gallery">

<article>

## Carbon nanotube

![Oblique view into an open carbon nanotube with orange atoms along both rims and a hexagonal lattice receding into the distance](./nanotube.webp)

**Perspective projection** · A 38° vertical field of view reveals the hexagons along the wall of an (8, 8) armchair nanotube. Orange marks the 32 carbon atoms with two bonds at the open ends.

<details>
<summary>Show Python for the nanotube</summary>

```python
from ase.build import nanotube
from acoord import Style, load, render

atoms = nanotube(8, 8, length=13, bond=1.42)
atoms.wrap()  # Align the end rings before cutting the periodic tube.
atoms.pbc = False
tube = load(atoms)
tube.style(element="C", color="#344357", radius=0.295)
tube.style(coordination=2, color="#F47C37", radius=0.345)
render(
    tube, "nanotube.png", projection="perspective", fov=38,
    rotate=(0, -45, 22), size=(1920, 1280), ss=2,
    appearance=Style(bonds={"radius": 0.093}),
)
```

Run `python packages/acoord-python/examples/nanotube.py` to save both this view and a view down the tube, along with the two scene files.

</details>
</article>

<article>

## Rutile

![Rutile with silver titanium and red oxygen sites inside a tilted unit cell](./rutile.webp)

**Crystal structure** · Two TiO₂ cells stacked along **c**. The closed boundary includes the atoms on the outer faces. Dashed lines mark the rear edges.

<details>
<summary>Show Python for rutile</summary>

```python
from ase.spacegroup import crystal
from acoord import load, render

rutile = crystal(
    ["Ti", "O"], [(0, 0, 0), (0.305, 0.305, 0)],
    spacegroup=136, cellpar=[4.594, 4.594, 2.959, 90, 90, 90],
)
scene = load(rutile, repeat=(1, 1, 2), boundary="closed")
render(scene, "rutile.png", rotate=(25, -32, 6), size=(960, 768), ss=2)
```

</details>
</article>

<article>

## Benzene

![A benzene ring with translucent violet and mint lobes above and below the molecular plane](./benzene.webp)

**Signed isosurfaces** · Violet and mint mark opposite signs of a model π field. The example sums Gaussian lobes centered on the carbon atoms, with no electronic structure calculation.

<details>
<summary>Show Python for benzene</summary>

```python
import numpy as np
from ase.build import molecule
from acoord import Grid, load, render

ring = molecule("C6H6")
x, y, z = np.ogrid[-4:4:81j, -4:4:81j, -4:4:81j]
field = sum(
    a * z * np.exp(-1.7 * ((x - a)**2 + (y - b)**2 + z**2))
    for a, b, _ in ring.positions[ring.numbers == 6]
)
grid = Grid(field, np.eye(3) * 0.1, origin=(-4, -4, -4), atoms=ring)
scene = load(grid, iso=0.30 * field.max())
render(scene, "benzene.png", cell=False, axes=False, opacity=0.54,
       rotate=(38, -19, 28), size=(960, 768), ss=2)
```

</details>
</article>

<article>

## Gold cluster

![Space-filling model of an icosahedral cluster of 55 gold atoms](./gold.webp)

**Space filling** · The 55 gold atoms form an icosahedron. The space-filling view reveals the outer shell and the triangular facets without drawing bonds.

<details>
<summary>Show Python for gold</summary>

```python
from ase.cluster.icosahedron import Icosahedron
from acoord import render

cluster = Icosahedron("Au", 3)
render(cluster, "gold.png", style="spacefill",
       rotate=(31.717, 0, 18), size=(960, 768), ss=2)
```

</details>
</article>

<article>

## Copper framework

![Plan view of a copper framework with blue nitrogen atoms bonded across the cell boundary](./cumof.webp)

**Periodic bonds** · Follow the Cu–N bonds across the edges of the Cu‑MOF cell. ACoord adds neighboring images to complete the coordination of the copper sites.

<details>
<summary>Show Python for Cu-MOF</summary>

```python
from acoord import render

render("packages/acoord-python/examples/cumof.cif", "cumof.png",
       boundary="complete", size=(960, 768), ss=2)
```

The input is the repository's `packages/acoord-python/examples/cumof.cif`. You can also open the CIF directly in Desktop or VS Code.

</details>
</article>

<article>

## Molybdenum disulfide

![Side view of two MoS₂ sheets, each with a row of teal molybdenum atoms between two rows of yellow sulfur atoms](./mos2.webp)

**Layered materials** · Viewed edge-on, each MoS₂ sheet shows an S–Mo–S stack. In this finite model, the two molybdenum planes are 6.15 Å apart and the upper sheet is rotated by 180°.

<details>
<summary>Show Python for MoS₂</summary>

```python
from ase.build import mx2
from acoord import render

flake = mx2("MoS2", size=(4, 3, 1))
flake.pbc = False
top = flake.copy()
top.rotate(180, "z", center="COP")
top.translate((0, 0, 6.15))
render(flake + top, "mos2.png", view="side", rotate=(0, 30, 0),
       size=(960, 768), ss=2)
```

</details>
</article>

<article>

## Graphene

![Top view of graphene with a 4 × 4 supercell outline, a and b axes, navy carbon atoms and orange boundary images](./graphene.webp)

**Selection by coordination** · The outline marks a 4 × 4 supercell seen from above. Navy carbon atoms have three displayed bonds. Orange atoms have fewer because the displayed network ends there. The periodic sheet has no vacancies.

<details>
<summary>Show Python for graphene</summary>

```python
from ase.build import graphene
from acoord import load, render

sheet = load(graphene(a=2.46), repeat=(4, 4, 1))
sheet.style(coordination=3, color="#263E60")
sheet.style(coordination=(0, 2), color="#F06D37")
render(sheet, "graphene.png", view="top", cell=True, axes=True,
       size=(960, 768), ss=2)
```

</details>
</article>

</div>
