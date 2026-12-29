import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np
from ase import Atoms

from acoord import Grid, load
from acoord.appearance import resolve
from acoord.cli import main

CRYSTAL = Path(__file__).resolve().parents[1] / "examples/1527821.cif"


class ImageTests(unittest.TestCase):
    def test_independent_style_and_boundary(self):
        scene = load(CRYSTAL)
        key = dict(site=15, image=(-1, 0, 0))
        ids = scene.select(**key)
        self.assertEqual(len(ids), 1)
        self.assertGreater(len(scene.select(site=15)), 1)
        scene.style(**key, visible=False)
        np.testing.assert_array_equal(np.flatnonzero(~resolve(scene, scene.view.style)[3]), ids)
        scene.add_image(**key)
        self.assertEqual(scene.counts, (24, 47, 107))
        self.assertEqual(scene.select(**key, element="V").size, 0)
        cell = load(CRYSTAL, boundary="cell")
        self.assertEqual(cell.select(**key).size, 0)
        cell.add_image(**key)
        np.testing.assert_allclose(cell.positions[-1], scene.positions[ids[0]], atol=1e-10)

    def test_skew_cell_bonds_and_snapshot(self):
        atoms = Atoms("CC", scaled_positions=[[0.1, .5, .5], [.9, .5, .5]],
                      cell=[[6, 1, 0], [0, 5, 1], [0, 0, 6]], pbc=True)
        original = load(atoms, boundary="cell")
        scene = original.with_preset("jmol")
        scene.add_image(1, (-1, 0, 0)).add_image(1, [-1, 0, 0])
        self.assertEqual(scene.bonds, [(0, 2, False)])
        self.assertEqual(original.bonds, [])
        self.assertEqual(len(original.symbols), 2)
        self.assertEqual(scene.counts, (2, 2, 3))
        scene.add_image(1, (2, -1, 1))
        self.assertEqual(len(scene.bonds), 1)
        np.testing.assert_allclose(scene.positions[-1], atoms.positions[1] + [2,-1,1] @ scene.cell)
        scene.style(site=1, image=(2, -1, 1), color="#ff0000")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "scene.json"
            scene.save(path)
            restored = load(path)
        np.testing.assert_array_equal(restored.images, scene.images)
        np.testing.assert_array_equal(restored.select(site=1, image=(2,-1,1)), [3])
        np.testing.assert_array_equal(resolve(restored, restored.view.style)[0][3], [1,0,0])
        restored.add_image(1, (2,-1,1))
        self.assertEqual(restored.counts, (2,2,4))

    def test_invalid_images_and_open_axes(self):
        grid = Grid(np.zeros((4,4,4)), np.eye(3), periodic=(True,True,False),
                    atoms=Atoms("C", positions=[[1,1,-1]]))
        scene = load(grid, boundary="cell")
        for site, image in [(0, (1,2)), (0, (1.5,0,0)), (0, (True,0,0)),
                            (0, (0,0,1)), (3, (1,0,0)), (False, (1,0,0))]:
            with self.assertRaises(ValueError):
                scene.add_image(site, image)
        with self.assertRaises(ValueError):
            scene.style(site=0, image=(1,0,0), visible=False)
        self.assertEqual(scene.counts, (1,1,1))
        scene.add_image(0, (1,0,0))
        np.testing.assert_array_equal(scene.images, [[0,0,0],[1,0,0]])

    def test_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "out.json"
            args = ["acoord", str(CRYSTAL), "--boundary", "cell", "--list-atoms",
                    "--add-image", "15", "-1", "0", "0", "--save-scene", str(path),
                    "--set", '{"site":15,"image":[-1,0,0],"visible":false}']
            with patch("sys.argv", args), redirect_stdout(io.StringIO()) as output:
                main()
            self.assertIn("image_a image_b image_c", output.getvalue())
            scene = load(path)
            self.assertFalse(resolve(scene, scene.view.style)[3][-1])
