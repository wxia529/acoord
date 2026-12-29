"""Pinhole geometry and agreement of the color, picking and depth passes."""

import json
import os
import sys
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from ase import Atoms
from ase.io import write
from render_checks import assert_same_render

from acoord import Camera, Grid, annotate, load, render, render_layers, render_many
from acoord.cli import main


def camera():
    # 100 px focal length and 20 px/Å at z=0 put the eye at z=5 Å.
    return Camera(
        (301, 201),
        (0, 0, 0),
        np.eye(3),
        20,
        4,
        projection="perspective",
        fov=float(np.degrees(2 * np.arctan(201 / 200))),
    )


class Lens(unittest.TestCase):
    def test_projection_and_inverse_with_offset(self):
        c = replace(camera(), offset=(3, -5))
        p = np.array([[1, 0.5, 2.5], [1, 0.5, 0], [1, 0.5, -3]])
        xy = [[193.5, 75.5], [173.5, 85.5], [166, 89.25]]
        np.testing.assert_allclose(c.project(p), xy)
        np.testing.assert_allclose(c.unproject(xy, c.depth(p)), p)
        np.testing.assert_allclose(c.unproject(xy[0], -2.5), p[0])
        self.assertTrue(c.contains(p).all())
        self.assertFalse(c.contains([0, 0, 6]))
        self.assertTrue(np.isnan(c.project([0, 0, 6])).all())
        with self.assertRaisesRegex(ValueError, "eye"):
            c.unproject(xy[0], -6)
        self.assertEqual(Camera(**json.loads(json.dumps(c.to_dict()))), c)

    def test_defaults_legacy_and_invalid_lenses(self):
        s = load(Atoms("C"))
        self.assertEqual((s.view.view, s.view.projection), ("top", "orthographic"))
        c = Camera.fit([s])
        old = c.to_dict()
        del old["projection"], old["fov"]
        self.assertEqual(Camera(**old), c)
        for params in [{"projection": "fish"}] + [
            {"fov": angle} for angle in (True, 0, -35, 180, np.nan, np.inf, "40")
        ]:
            with self.subTest(params=params), self.assertRaises(ValueError):
                s.configure(**params)
            with self.assertRaises(ValueError):
                replace(c, **params)
        with self.assertRaisesRegex(ValueError, "eye"):
            replace(camera(), half_depth=6)
        with self.assertRaisesRegex(ValueError, "Locked camera"):
            render(s, camera=c, projection="perspective")
        with self.assertRaisesRegex(ValueError, "pixels_per_angstrom"):
            render(s, size=(100, 100), projection="perspective", pixels_per_angstrom=1000)

    def test_locked_fit_contains_long_rotated_structure(self):
        scene = load(Atoms("He2", positions=[[-5, 1, 15], [12, -2, -24]]))
        other = load(Atoms("H", positions=[[10, 3, 20]]))
        opts = {"projection": "perspective", "rotate": (5, 12, -16), "size": (330, 190), "fov": 63}
        c = Camera.fit(iter([scene, other]), **opts)
        self.assertEqual(c.projection, "perspective")
        for s in (scene, other):
            for point, radius in zip(s.positions, s.radii):
                for sign in (1, -1):
                    self.assertTrue(c.contains(point + sign * radius * np.eye(3)).all())

    def test_later_frame_can_reserve_axes_space(self):
        tall = load(Atoms("He2", positions=[[0, -10, 0], [0, 10, 0]]))
        axes = load(Atoms("He")).configure(axes=True)
        c = Camera.fit(iter([tall, axes]), size=(400, 300), projection="perspective")
        self.assertLess(c.offset[1], 0)
        self.assertTrue(c.contains(tall.positions).all())

    def test_cli_persists_projection_without_gl(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "carbon.xyz"
            out = path.with_suffix(".json")
            write(path, Atoms("C"))
            args = [
                "acoord",
                str(path),
                "--projection",
                "perspective",
                "--fov",
                "37",
                "--save-scene",
                str(out),
            ]
            with patch.object(sys, "argv", args):
                main()
            view = load(out).view
            self.assertEqual((view.view, view.projection, view.fov), ("top", "perspective", 37))


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL and VTK")
class PerspectiveImages(unittest.TestCase):
    def test_sphere_silhouettes_depth_and_picking(self):
        s = load(Atoms("He2", positions=[[0, 0, 2.5], [3, 0, -2.5]]))
        s.style(element="He", radius=0.4)
        r = render(
            s,
            camera=camera(),
            return_result=True,
            atom_id_map=True,
            depth_map=True,
            ss=1,
            transparent=True,
        )
        self.assertFalse(r.clipped)
        np.testing.assert_allclose(r.centers, [[150.5, 100.5], [190.5, 100.5]])
        np.testing.assert_allclose(r.radii_px, [16, 16 / 3])
        for i, x in enumerate((150, 190)):
            self.assertEqual(r.pick(x, 100).site, i)
            self.assertAlmostEqual(np.sum(r.atom_id_map[:, x] == i), r.radii_px[i] * 2, delta=1)
            hit = r.position_at(x, 100)
            self.assertAlmostEqual(np.linalg.norm(hit - s.positions[i]), 0.4, delta=0.002)
        self.assertAlmostEqual(r.depth_at(150, 100), -2.9, delta=1e-4)
        np.testing.assert_array_equal(np.asarray(r.image)[..., 3] > 0, np.isfinite(r.depth_map))
        with self.assertRaisesRegex(ValueError, "orthographic"):
            annotate(r, scale_bar=1)

    def test_perspective_replay_shared_scale_and_orthographic_reset(self):
        s = load(Atoms("CC", positions=[[0, 0, 0], [1.4, 0, 0]]))
        t = load(Atoms("He", positions=[[0, 3, 1]]))
        opts = {"ss": 1, "size": (230, 172), "return_result": True}
        default = render(s, **opts)
        with TemporaryDirectory() as folder:
            path = Path(folder) / "tube.json"
            r = render(s, projection="perspective", fov=54, save_scene=path, **opts)
            saved = load(path)
            self.assertEqual(saved.camera, r.camera)
            assert_same_render(render(saved), r.image)
            assert_same_render(render(saved, projection="orthographic"), default.image)
            first, last = render_many([saved, s.configure(size=opts["size"])], ss=1)
            assert_same_render(first, r.image)
            assert_same_render(last, default.image)
        for mode in ("locked", "shared"):
            a, b = render_many([s, t], camera=mode, projection="perspective", **opts)
            self.assertAlmostEqual(a.camera.pixels_per_angstrom, b.camera.pixels_per_angstrom)
            self.assertFalse(a.clipped or b.clipped)
            if mode == "locked":
                self.assertEqual(a.camera, b.camera)

    def test_grid_depth_and_cell_edges(self):
        grid = Grid(np.broadcast_to(np.arange(9) * 0.25, (9, 9, 9)), np.eye(3) * 0.25)
        plane = load(grid, iso=1.625)
        c = replace(camera(), center=(1, 1, 1))
        result = render(
            plane, camera=c, opacity=1, cell=False, ss=1, return_result=True, depth_map=True
        )
        self.assertAlmostEqual(result.depth_at(150, 100), -0.625, delta=1e-5)
        # f / (D - z) = 100 / 4.375. The edge lies 22.86 pixels from center.
        self.assertIsNotNone(result.depth_at(172, 100))
        self.assertIsNone(result.depth_at(173, 100))
        cell = load(Atoms("He", positions=[[1, 1, 1]], pbc=True, cell=[2] * 3))
        r = render(cell, camera=c, ss=1, depth_map=True, return_result=True)
        self.assertLess(r.depth_at(175, 100), -1)  # near vertical edge
        self.assertIsNone(r.depth_at(178, 100))
        layers = render_layers([plane, cell], camera=c, ss=1, opacity=0.5, cell=False)
        self.assertEqual(layers.size, c.size)
