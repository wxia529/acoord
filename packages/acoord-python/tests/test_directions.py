"""Check real and reciprocal views against direct projections on a tilted cell."""

import io
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np
from ase import Atoms
from ase.io import write
from PIL import Image
from render_checks import assert_same_render

from acoord import Camera, load, render, render_frames, render_many
from acoord.cli import main

CELL = np.array([[4, 0, 0], [1, 3, 0], [2, 1, 5]], float)


def crystal():
    return load(Atoms("He", scaled_positions=[[0.5] * 3], cell=CELL, pbc=True))


class Directions(unittest.TestCase):
    def test_tilted_cell(self):
        scene = crystal()
        direct = Camera.fit([scene], direction=[1, 1, 1], up=[0, 1, 0])
        plane = Camera.fit([scene], normal=(1, 1, 1), up=(0, 1, 0))
        np.testing.assert_allclose(direct.project(CELL.sum(axis=0)), direct.project(np.zeros(3)))
        self.assertLess(direct.depth(CELL.sum(axis=0)), direct.depth(np.zeros(3)))
        # A (111) plane passes through the three lattice-vector endpoints.
        np.testing.assert_allclose(plane.depth(CELL), plane.depth(CELL[0]), atol=1e-12)
        self.assertGreater(np.ptp(direct.depth(CELL)), 1)
        for camera in (direct, plane):
            origin, up = camera.project([np.zeros(3), CELL[1]])
            self.assertAlmostEqual(origin[0], up[0])
            self.assertLess(up[1], origin[1])

    def test_named_views_and_screen_rotation(self):
        scene = crystal()
        for view, normal in [("top", (0, 0, 1)), ("side", (0, -1, 0)), ("end", (1, 0, 0))]:
            named = Camera.fit([scene], view=view)
            explicit = Camera.fit([scene], normal=normal)
            np.testing.assert_allclose(named.rotation, explicit.rotation, atol=1e-12)
        rolled = Camera.fit([scene], view="top", up=(1, 0, 0), rotate=(0, 0, -90))
        np.testing.assert_allclose(rolled.rotation, np.eye(3), atol=1e-12)

    def test_molecular_cartesian_and_scale_invariance(self):
        for cell in (None, CELL):
            scene = load(Atoms("He", cell=cell))
            camera = Camera.fit([scene], direction=(0, -1e200, 0), up=(0, 0, 1e-200))
            np.testing.assert_allclose(camera.rotation, [[1, 0, 0], [0, 0, -1], [0, 1, 0]])
        with self.assertRaisesRegex(ValueError, "cell"):
            Camera.fit([Atoms("He")], normal=(0, 0, 1))

    def test_invalid_and_conflicting_options(self):
        scene = crystal()
        axis = (0, 0, 1)
        camera = Camera.fit([scene])
        for key in ("direction", "normal", "up"):
            for invalid in ([0] * 3, [1, 2], [1, 0, np.nan], ["1", 1, 1], [True, 0, 1]):
                with (
                    self.subTest(key=key, invalid=invalid),
                    self.assertRaisesRegex(ValueError, key),
                ):
                    Camera.fit([scene], **{key: invalid})
            with self.assertRaisesRegex(ValueError, "Locked camera"):
                render(scene, camera=camera, **{key: axis})
        for options in (
            {"direction": axis, "normal": axis},
            {"view": "top", "direction": axis},
            {"direction": axis, "up": (0, 0, -4)},
            {"normal": (0, 0, 1), "up": (-5, -4, 12)},  # maps to Cartesian (0, 0, 60)
            {"transparent": 1},
        ):
            with self.subTest(options=options), self.assertRaises(ValueError):
                Camera.fit([scene], **options)

    def test_cli_snapshot_and_overrides(self):
        with tempfile.TemporaryDirectory() as folder, redirect_stdout(io.StringIO()):
            source = Path(folder) / "input.json"
            saved = Path(folder) / "view.json"
            crystal().configure(view="end").save(source)
            args = ["--normal", "1", "0", "1", "--up", "0", "-1", "1", "--transparent"]
            with patch("sys.argv", ["acoord", str(source), "--save-scene", str(saved), *args]):
                main()
            scene = load(saved)
            self.assertTrue(scene.view.transparent)
            self.assertEqual(scene.view.normal, (1, 0, 1))
            self.assertEqual(scene.view.up, (0, -1, 1))
            scene.camera = Camera.fit([scene])
            scene.configure(direction=(0, 1, 0))
            self.assertIsNone(scene.camera)
            self.assertIsNone(scene.view.normal)
            self.assertIsNone(scene.view.up)
            scene.configure(up=(0, 0, 1))
            self.assertEqual(scene.view.direction, (0, 1, 0))
            scene.configure(view="side")
            self.assertIsNone(scene.view.direction)
            self.assertIsNone(scene.view.up)

    def test_cli_preflight(self):
        for args, reason in (
            ("--load-camera missing.json --up 1 0 0 -o out.png", "--load-camera"),
            ("--view top --normal 1 0 0 -o out.png", "--normal"),
            ("--direction 0 0 0 -o out.png", "direction"),
            ("--miller 0 0 1 --transparent -o out.png", "--transparent"),
            ("--volume --transparent -o out.png", "--transparent"),
            ("--volume --normal 0 0 1 -o out.png", "--normal"),
            ("--video out.gif --transparent", "--transparent"),
            ("--list-atoms --transparent", "--transparent"),
        ):
            error = io.StringIO()
            with self.subTest(args=args), redirect_stderr(error):
                argv = ["acoord", "missing.xyz", *args.split()]
                with patch("sys.argv", argv), self.assertRaises(SystemExit):
                    main()
                self.assertIn(reason, error.getvalue().splitlines()[-1])
        args = ["acoord", "input.xyz", "--video", "out.gif", "--no-transparent"]
        with patch("sys.argv", args), patch("acoord.cli.render_video") as export:
            with redirect_stdout(io.StringIO()):
                main()
            self.assertIs(export.call_args.kwargs["transparent"], False)

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_batch_and_snapshot_camera(self):
        frames = [crystal(), crystal()]
        opts = {
            "direction": (1, 1, 0),
            "up": (0, 0, 1),
            "rotate": (5, 10, 15),
            "size": (160, 128),
            "ss": 1,
        }
        expected = Camera.fit(frames, **opts)
        for mode in ("locked", "first", "shared", "independent"):
            for item in render_many(frames, camera=mode, return_result=True, **opts):
                np.testing.assert_allclose(item.camera.rotation, expected.rotation)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "scene.json"
            image = render(frames[0], save_scene=path, **opts)
            assert_same_render(image, render(path))
            changed = render(path, view="top", rotate=(0, 0, 0), return_result=True)
            np.testing.assert_allclose(changed.camera.rotation, np.eye(3))

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_miller_png_and_custom_bond_frames(self):
        atoms = Atoms("He2", positions=[[1, 1, 1], [2, 2, 2]], cell=CELL, pbc=True)
        opts = {"normal": (1, 2, 3), "up": (0, 0, 1), "transparent": True, "size": (192, 160)}
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            source, png = folder / "tilted.extxyz", folder / "cli.png"
            write(source, atoms)
            args = ["--normal", "1", "2", "3", "--up", "0", "0", "1", "--transparent"]
            argv = ["acoord", str(source), "-o", str(png), *args, "--size", "192", "160"]
            with patch("sys.argv", argv), redirect_stdout(io.StringIO()):
                main()
            with Image.open(png) as im:
                self.assertEqual(im.mode, "RGBA")
                assert_same_render(im, render(atoms, **opts))
            rules = {("He", "He"): {"max_distance": 2.0}}
            render_frames([atoms], folder, bond_rules=rules, **opts)
            scene = load(atoms, bond_rules=rules)
            self.assertEqual(len(scene.bonds), 1)
            expected = render(scene, camera=Camera.fit([scene], **opts), transparent=True)
            with Image.open(folder / "frame_0000.png") as im:
                assert_same_render(im, expected)
