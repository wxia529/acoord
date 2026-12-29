"""Check actual alpha coverage independently of any background color."""

import os
import tempfile
import unittest
from pathlib import Path

import numpy as np
from ase import Atoms
from PIL import Image
from render_checks import assert_same_depth, assert_same_render

from acoord import (
    Camera,
    Grid,
    RenderResult,
    annotate,
    load,
    render,
    render_frames,
    render_video,
)


class AlphaCompositing(unittest.TestCase):
    def test_depth_mask_does_not_square_alpha(self):
        camera = Camera((3, 1), (0, 0, 0), np.eye(3), 10, 4)
        base = Image.new("RGBA", camera.size)
        base.putpixel((1, 0), (0, 0, 255, 128))
        result = RenderResult(
            base, camera, (), (0, 0, 0), False, depth_map=np.array([[np.inf, 1.0, 0.0]])
        )
        red = Image.new("RGBA", camera.size, (255, 0, 0, 128))
        output = result.composite(red, depth=0)
        self.assertEqual(output.getpixel((0, 0)), (255, 0, 0, 128))
        self.assertEqual(output.getpixel((1, 0)), (170, 0, 85, 192))
        self.assertEqual(output.getpixel((2, 0)), (0, 0, 0, 0))
        self.assertEqual(red.getpixel((2, 0)), (255, 0, 0, 128))

    def test_video_preflight(self):
        with self.assertRaisesRegex(ValueError, "transparent"):
            render_video([], "unused.gif", transparent=True)


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
class TransparentPNG(unittest.TestCase):
    def test_edges_on_dark_and_light_backgrounds(self):
        scene = load(Atoms("Ne"))
        camera = Camera((181, 143), (0, 0, 0), np.eye(3), 120, 4, (4, -7))
        opts = {"camera": camera, "ss": 3}
        image = render(scene, transparent=True, background="#ff00ff", **opts)
        rgba = np.asarray(image)
        alpha = rgba[:, :, 3]
        partial = (alpha > 0) & (alpha < 255)
        self.assertGreater(partial.sum(), 100)
        self.assertFalse(rgba[alpha == 0].any())
        self.assertEqual(alpha[64, 94], 255)
        for color in ("#000000", "#19334c", "#ffffff"):
            rgb = render(scene, background=color, **opts)
            mixed = Image.alpha_composite(Image.new("RGBA", camera.size, color), image)
            error = np.abs(np.asarray(mixed, int)[:, :, :3] - np.asarray(rgb, int))
            # Finite precision and Lanczos clipping affect a narrow contour.
            self.assertLess(np.mean(error[partial]), 3)
            self.assertLess(np.quantile(error[partial], 0.99), 16)

    def test_crystal_axes_png_maps_and_replay(self):
        scene = load(Atoms("Cu", positions=[[1.5] * 3], cell=[3] * 3, pbc=True))
        opts = {"return_result": True, "atom_id_map": True, "depth_map": True}
        with tempfile.TemporaryDirectory() as folder:
            output, saved = Path(folder) / "result.png", Path(folder) / "scene.json"
            result = render(
                scene,
                output,
                size=(256, 224),
                ss=2,
                transparent=True,
                save_scene=saved,
                background="#123456",
                **opts,
            )
            with Image.open(output) as png:
                self.assertEqual(png.mode, "RGBA")
                np.testing.assert_array_equal(png, result.image)
            replay = render(saved)
            assert_same_render(replay, result.image)
            self.assertEqual(replay.getpixel((0, 0)), (0, 0, 0, 0))
            opaque = render(saved, transparent=False, **opts)
            self.assertEqual(opaque.image.getpixel((0, 0)), (18, 52, 86))
            np.testing.assert_array_equal(result.atom_id_map, opaque.atom_id_map)
            assert_same_depth(result.depth_map, opaque.depth_map)
            no_axes = render(saved, axes=False)
            self.assertGreater(np.count_nonzero(np.asarray(replay) != np.asarray(no_axes)), 100)
            self.assertEqual(annotate(result, scale_bar=1).mode, "RGBA")

    def test_single_plane_coverage(self):
        values = np.broadcast_to(np.arange(9) * 0.25, (9, 9, 9))
        field = Grid(values, np.eye(3) * 0.25)
        for mode in ("front", "back"):
            image = render(
                field,
                iso=1.625,
                size=(133, 133),
                ss=1,
                cell=False,
                axes=False,
                opacity=0.5,
                mode=mode,
                transparent=True,
            )
            self.assertAlmostEqual(image.getpixel((66, 66))[3], 127.5, delta=1)

    def test_trajectory_pngs(self):
        with tempfile.TemporaryDirectory() as folder:
            frames = [Atoms("He"), Atoms("He", positions=[[0.2, 0, 0]])]
            count = render_frames(frames, folder, size=(80, 80), ss=2, transparent=True)
            self.assertEqual(count, 2)
            for path in Path(folder).glob("*.png"):
                with Image.open(path) as png:
                    self.assertEqual(png.mode, "RGBA")
                    self.assertEqual(png.getpixel((0, 0))[3], 0)
