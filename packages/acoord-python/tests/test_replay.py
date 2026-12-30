"""Round-trip the actual projection, independently of scene defaults."""

import json
import os
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import moderngl as gl
import numpy as np
from ase import Atoms
from ase.build import molecule
from ase.io import write
from io_checks import link_or_skip, run_cli
from PIL import Image
from render_checks import assert_same_render

from acoord import Camera, Grid, load, read_grids, render, write_grid


class SceneFiles(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.path = self.folder / "figure.json"

    def test_snapshot_rejects_ignored_structure_and_grid_options(self):
        atoms = Atoms("He", positions=[[2, 2, 2]], cell=[4] * 3, pbc=True)
        load(atoms).save(self.path)
        self.assertEqual(load(atoms, repeat=(2, 1, 1)).counts[0], 2)
        for options in (
            {"repeat": (2, 1, 1)},
            {"repeat": (1, 1, 1)},
            {"repeat": (-1, 0, 1)},
            {"boundary": "complete"},
            {"wrap": True},
            {"unit": "bohr"},
            {"sign": "both"},
            {"format": "cube"},
            {"dataset": "density"},
            {"channel": "spin"},
            {"potential": "potential.cube"},
            {"sign": "positive"},
            {"limit": 0.1},
            {"colors": {"positive": "#0000ff"}},
        ):
            with self.subTest(options=options), self.assertRaises(ValueError):
                load(self.path, **options)
        self.assertEqual(load(self.path, preset="jmol").preset, "jmol")

    def test_grid_options_apply_only_to_their_mode(self):
        grid = Grid(np.indices((3, 3, 3))[0], np.eye(3))
        for options in (
            {"channel": "spin"},
            {"format": "cube"},
            {"dataset": "data"},
            {"potential": "unused.dx"},
            {"unit": "bohr"},
            {"sign": "both"},
            {"iso": 1, "limit": 1},
            {"iso": 1, "colors": ["#444444"]},
            {"iso": 1, "potential": "unused.dx", "colors": {"positive": "#444444"}},
        ):
            with self.subTest(options=options), self.assertRaises(ValueError):
                load(grid, **options)
        with self.assertRaisesRegex(ValueError, "dataset"):
            read_grids(self.folder / "field.dx", dataset="unused")

    def test_legacy_scene_and_invalid_replay_metadata(self):
        scene = load(molecule("H2O")).configure(size=(160, 144), ss=1)
        scene.save(self.path)
        doc = json.loads(self.path.read_text())
        self.assertNotIn("camera", doc)
        self.assertNotIn("background", doc)
        self.path.write_text(json.dumps({**doc, "format": "crystalrender/1"}))
        self.assertEqual(load(self.path).view, scene.view)
        camera = Camera.fit([scene]).to_dict()
        for bad in (
            {"camera": {**camera, "half_depth": -1}},
            {"camera": {**camera, "size": (144, 160)}},
            {"background": "invalid"},
        ):
            self.path.write_text(json.dumps({**doc, **bad}))
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                load(self.path)

    def test_hard_links_checked_before_drawing_or_writing(self):
        source = self.folder / "source.xyz"
        write(source, molecule("H2O"))
        png = self.folder / "image.png"
        potential = self.folder / "potential.cube"
        grid = Grid(np.indices((3, 3, 3))[0], np.eye(3))
        write_grid(potential, grid)
        with patch("acoord.renderer.open_context", side_effect=AssertionError):
            for target, inputs, options in (
                (source, source, {}),
                (potential, grid, {"iso": 0.5, "potential": potential}),
                (png, source, {}),
            ):
                if target == png:
                    png.write_bytes(b"existing output")
                before = target.read_bytes()
                link_or_skip(self.path, target)
                with self.subTest(target=target), self.assertRaises(ValueError):
                    render(inputs, png, save_scene=self.path, **options)
                self.assertEqual(target.read_bytes(), before)
                if target != png:
                    self.assertFalse(png.exists())
                self.path.unlink()

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_fixed_scale_background_and_overrides(self):
        scene = load(molecule("H2O")).configure(size=(180, 156), ss=1)
        original = render(
            scene,
            background="#262626",
            pixels_per_angstrom=35,
            return_result=True,
            save_scene=self.path,
        )
        self.assertEqual(original.image.getpixel((0, 0)), (38, 38, 38))
        self.assertEqual(original.camera.pixels_per_angstrom, 35)
        replay = render(self.path, return_result=True)
        self.assertEqual(replay.camera, original.camera)
        assert_same_render(replay.image, original.image)
        saved = load(self.path)
        blue = render(saved, background="#001122", return_result=True)
        self.assertEqual(blue.camera, original.camera)
        self.assertEqual(blue.image.getpixel((0, 0)), (0, 17, 34))
        for opts in (
            {"view": "side"},
            {"rotate": (0, 0, 45)},
            {"size": (160, 120)},
            {"pixels_per_angstrom": 25},
        ):
            with self.subTest(opts=opts):
                changed = render(saved, return_result=True, **opts)
                if "view" in opts or "rotate" in opts:
                    self.assertEqual(changed.camera.rotation, Camera.fit([scene], **opts).rotation)
                if "size" in opts:
                    self.assertEqual(changed.image.size, opts["size"])
                if "pixels_per_angstrom" in opts:
                    self.assertEqual(changed.camera.pixels_per_angstrom, 25)
        # A one-off rendering must not change the source scene's own defaults.
        scene.save(self.path)
        plain = render(self.path, return_result=True)
        self.assertNotEqual(plain.camera.pixels_per_angstrom, 35)
        self.assertEqual(plain.image.getpixel((0, 0)), (255, 255, 255))

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_shifted_camera_and_axes_override(self):
        scene = load(molecule("H2O"))
        camera = replace(Camera.fit([scene], size=(240, 200), axes=True), offset=(6, -3))
        # Compare the translation to the RGB readback of each draw. Independent
        # GL contexts can disagree on a few shaded edge samples on macOS.
        read = gl.Framebuffer.read

        def check_frame(source, **options):
            frames = []

            def capture(target, *args, **kwargs):
                raw = read(target, *args, **kwargs)
                if target.size == camera.size and kwargs.get("components") == 3:
                    frames.append(np.frombuffer(raw, np.uint8).reshape(200, 240, 3)[::-1])
                return raw

            with patch.object(gl.Framebuffer, "read", capture):
                result = render(source, return_result=True, **options)
            self.assertEqual(result.camera, replace(camera, axes=False))
            self.assertEqual(len(frames), 1)
            expected = np.full_like(frames[0], (0, 0, 128))
            expected[:-3, 6:] = frames[0][3:, :-6]
            np.testing.assert_array_equal(result.image, expected)
            self.assertTrue(np.any(expected[100, 126] != (0, 0, 128)))
            return result

        original = check_frame(
            scene, camera=camera, axes=False, ss=1, background="navy", save_scene=self.path
        )
        saved = load(self.path)
        self.assertIs(saved.view.axes, False)
        self.assertEqual(saved.view.ss, 1)
        self.assertEqual(saved.background, "#000080")
        replay = check_frame(self.path)
        np.testing.assert_array_equal(replay.centers, original.centers)
        np.testing.assert_array_equal(replay.radii_px, original.radii_px)
        # Also check the actual atom colors, away from silhouette transitions.
        x, y = np.floor(original.centers).astype(int).T
        assert_same_render(np.asarray(replay.image)[y, x], np.asarray(original.image)[y, x])

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_cli_scene_replays_external_camera_with_offset_and_axes(self):
        source, cam, png = (self.folder / name for name in ("water.xyz", "cam.json", "out.png"))
        write(source, molecule("H2O"))
        fitted = Camera.fit([source], size=(260, 212), axes=True, rotate=(25, 35, 15))
        camera = replace(fitted, offset=(4, -3))
        cam.write_text(json.dumps(camera.to_dict()))
        run_cli(source, "--load-camera", cam, "--ss", 1, "--save-scene", self.path, "-o", png)
        # The saved figure must not depend on the original structure or camera file.
        source.unlink()
        cam.unlink()
        replay = render(load(self.path), return_result=True)
        self.assertEqual(replay.camera, camera)
        with Image.open(png) as image:
            self.assertEqual(image.size, camera.size)
            assert_same_render(image, replay.image)
