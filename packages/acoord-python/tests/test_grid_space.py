"""Independent screen and world coordinates for offset grids."""

import os
import unittest
from dataclasses import replace

import numpy as np
from PIL import Image
from render_checks import assert_render_changed, assert_same_render

from acoord import Camera, Grid, RenderResult, render


class GridAlignment(unittest.TestCase):
    def setUp(self):
        # Looking down x. Each Å along y goes two pixels right, z goes up.
        camera = Camera((7, 7), (0, 0, 0), ((0, 0, 1), (1, 0, 0), (0, 1, 0)), 2, 5)
        self.base = RenderResult(
            Image.new("RGB", camera.size),
            camera,
            (),
            (10, 20, 30),
            False,
            depth_map=np.zeros((7, 7), dtype=np.float32),
        )
        depth = np.full((7, 7), np.inf, dtype=np.float32)
        depth[3, 3] = 0.5
        self.layer = replace(
            self.base,
            image=Image.new("RGB", camera.size, "red"),
            depth_map=depth,
            origin=(11, 21, 31),
        )

    def test_positions_and_projection(self):
        layer = self.layer
        np.testing.assert_allclose(layer.position_at(3, 3), [-0.5, 0, 0])
        world = layer.position_at(3, 3, space="absolute")
        np.testing.assert_allclose(world, [10.5, 21, 31])
        np.testing.assert_allclose(layer.project(world, space="absolute"), [3.5, 3.5])
        np.testing.assert_allclose(self.base.project(world, space="absolute"), [5.5, 1.5])
        self.assertIsNone(layer.position_at(1, 1, space="absolute"))
        for bad in ("grid", None, True):
            with self.assertRaises(ValueError):
                layer.position_at(0, 0, space=bad)
            with self.assertRaises(ValueError):
                layer.project(world, space=bad)
        with self.assertRaises(ValueError):
            layer.project([1], space="absolute")

    def test_explicit_alignment_and_depth(self):
        base, layer = self.base, self.layer
        with self.assertRaisesRegex(ValueError, "origins"):
            base.composite(layer)
        self.assertIsNone(base.composite(layer, space="scene").getbbox())
        self.assertEqual(base.composite(layer, space="absolute").getbbox(), (5, 1, 6, 2))
        for origin, expected in (
            ((11, 19, 29), (1, 5, 2, 6)),  # Opposite screen translation
            ((10, 19, 29), None),  # Behind the opaque base
            ((11, 23, 30), None),  # No edge wraparound
            ((21, 20, 30), None),  # Outside the camera's near plane
        ):
            result = base.composite(replace(layer, origin=origin), space="absolute")
            self.assertEqual(result.getbbox(), expected)
        self.assertEqual(layer.depth_at(3, 3), 0.5)
        with self.assertRaises(ValueError):
            base.composite(layer, space="unknown")
        with self.assertRaises(ValueError):
            base.composite(layer.image, depth=0, space="absolute")

    def test_subpixel_alignment_requires_reprojection(self):
        layer = replace(self.layer, origin=(10, 20.125, 30))
        with self.assertRaisesRegex(ValueError, "camera_for_origin"):
            self.base.composite(layer, space="absolute")
        target = self.base.camera_for_origin(layer.origin)
        np.testing.assert_allclose(target.center, [0, -0.125, 0])
        with self.assertRaisesRegex(ValueError, "camera"):
            self.base.composite(
                replace(layer, camera=replace(target, pixels_per_angstrom=1)), space="absolute"
            )
        for invalid in ([0, 0], [0, np.inf, 0]):
            with self.assertRaises(ValueError):
                self.base.camera_for_origin(invalid)

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires GL and VTK")
    def test_rendered_grid_matches_world_camera(self):
        # Compare the translated surface with an independent world-camera render.
        values = np.broadcast_to(np.arange(9) * 0.25, (9, 9, 9))
        grid = Grid(values, np.eye(3) * 0.25, origin=(7, -4, 3))
        camera = Camera((161, 161), (1, 1, 1), np.eye(3), 40, 4)
        opts = {
            "iso": 1.625,
            "opacity": 1,
            "cell": False,
            "ss": 1,
            "depth_map": True,
            "return_result": True,
        }
        base = render(grid, camera=camera, colors={"positive": "#ff0000"}, **opts)
        np.testing.assert_allclose(
            base.position_at(80, 80, space="absolute"), [8, -3, 4.625], atol=1e-5
        )
        moved = replace(grid, origin=(7.5, -4.25, 3.5))
        local = render(moved, camera=camera, **opts)
        aligned = render(moved, camera=base.camera_for_origin(moved.origin), **opts)
        image = base.composite(local, space="absolute")
        assert_same_render(image, base.composite(aligned, space="absolute"))
        assert_render_changed(image, base.image)
