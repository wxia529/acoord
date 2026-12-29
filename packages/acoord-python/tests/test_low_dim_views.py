"""Camera, real cell edges and image output for tilted wires and sheets."""

import io
import os
import unittest
from contextlib import redirect_stdout
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from ase import Atoms
from ase.io import write
from render_checks import assert_same_render

from acoord import Camera, load, render
from acoord._framing import cell_edges, edges, nodes
from acoord.cli import main


def sample(rows):
    cell = np.zeros((3, 3))
    cell[list(rows)] = [[3, 1, 2], [2, 4, -1]][: len(rows)]
    return load(Atoms("He", positions=[cell.sum(axis=0) / 2], cell=cell, pbc=cell.any(axis=1)))


class LowDimensionalViews(unittest.TestCase):
    def test_real_edges_and_default_orientation(self):
        for rows in ((0,), (1,), (2,), (0, 1), (0, 2), (1, 2)):
            with self.subTest(rows=rows), np.errstate(invalid="raise", divide="raise"):
                scene = sample(rows)
                camera = Camera.fit([scene], size=(256, 224))
                points = np.array(list(product((0, 1), repeat=3))) @ scene.cell
                box = camera.transform(points)
                np.testing.assert_allclose(box[:, 2], 0, atol=1e-12)
                start, end = camera.project([np.zeros(3), scene.cell[rows[0]]])
                self.assertGreater(end[0], start[0])
                self.assertAlmostEqual(end[1], start[1])
                self.assertEqual(len(nodes(box, 20)), 2 ** len(rows))
                count = 1 if len(rows) == 1 else 4
                self.assertEqual(len(list(cell_edges(box))), count)
                self.assertEqual(len(list(edges(box, 20))), count)
                for view in ("side", "end"):
                    other = Camera.fit([scene], view=view)
                    self.assertAlmostEqual(np.linalg.det(other.rotation), 1)
                direct = Camera.fit([scene], direction=np.eye(3)[rows[0]])
                a, b = direct.project([np.zeros(3), scene.cell[rows[0]]])
                np.testing.assert_allclose(a, b)

    def test_plane_normal_and_missing_directions(self):
        for gap in range(3):
            sheet = sample(tuple(i for i in range(3) if i != gap))
            top = Camera.fit([sheet])
            sign = -1 if gap == 1 else 1
            normal = Camera.fit([sheet], normal=sign * np.eye(3)[gap])
            np.testing.assert_allclose(normal.rotation, top.rotation, atol=1e-12)
            for key in ("up", "direction"):
                with self.assertRaisesRegex(ValueError, "missing"):
                    Camera.fit([sheet], **{key: (1, 1, 1)})
            with self.assertRaisesRegex(ValueError, "normal"):
                sheet.configure(normal=(1, 1, 1))
        with self.assertRaisesRegex(ValueError, "normal"):
            Camera.fit([sample((1,))], normal=(0, 0, 1))

    def test_cli_lists_cartesian_coordinates(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "wire.extxyz"
            write(path, Atoms("He", positions=[[7, 2, 9]], cell=[0, 4, 0], pbc=[0, 1, 0]))
            with (
                patch("sys.argv", ["acoord", str(path), "--list-atoms"]),
                redirect_stdout(io.StringIO()) as listing,
            ):
                main()
            lines = listing.getvalue().splitlines()
            self.assertIn("x_A y_A z_A", lines[0])
            self.assertEqual(list(map(float, lines[1].split()[3:6])), [7, 2, 9])

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_cell_axes_depth_and_replay(self):
        options = {"size": (256, 192), "ss": 2, "transparent": True, "return_result": True}
        with TemporaryDirectory() as directory, np.errstate(invalid="raise", divide="raise"):
            path = Path(directory) / "replay.json"
            for rows in ((2,), (0, 2)):
                for preset in ("acoord", "vesta", "jmol"):
                    scene = sample(rows).with_preset(preset)
                    result = render(
                        scene, save_scene=path, depth_map=True, atom_id_map=True, **options
                    )
                    self.assertTrue(result.camera.axes and result.atoms[0].visible)
                    self.assertFalse(result.clipped)
                    self.assertTrue(np.isfinite(result.depth_map).any())
                    assert_same_render(render(path), result.image)
                    np.testing.assert_array_equal(load(path).cell, scene.cell)
                    # The open axis has no preferred origin when the cell is off.
                    scene.positions += 600
                    floating = render(scene, cell=False, **options)
                    self.assertTrue(floating.atoms[0].in_frame)
                    self.assertGreater(floating.atoms[0].radius_px, 20)
