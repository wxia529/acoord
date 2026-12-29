"""Two perspective views of one finite, open (8, 8) carbon nanotube."""

import sys
from pathlib import Path

from ase.build import nanotube

from acoord import Style, load, render


def make_tube():
    atoms = nanotube(8, 8, length=13, bond=1.42)
    # Map equivalent sites to the same end before cutting the periodic tube.
    atoms.wrap()
    atoms.pbc = False
    scene = load(atoms)
    scene.style(element="C", color="#344357", radius=0.295)
    scene.style(coordination=2, color="#F47C37", radius=0.345)
    return scene.configure(
        projection="perspective",
        ss=2,
        appearance=Style(
            bonds={"radius": 0.093},
            lighting={"fog_rate": 0.78, "fog_start": 0.27},
        ),
    )


if __name__ == "__main__":
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("output/nanotube")
    folder.mkdir(parents=True, exist_ok=True)
    tube = make_tube()
    render(
        tube,
        folder / "nanotube.png",
        fov=38,
        rotate=(0, -45, 22),
        size=(1920, 1280),
        save_scene=folder / "nanotube.json",
    )
    render(
        tube,
        folder / "opening.png",
        fov=58,
        rotate=(0, -8, 20),
        size=(1280, 1280),
        save_scene=folder / "opening.json",
    )
