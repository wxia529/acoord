"""Camera inverses, depth-tested compositing and map resource limits."""

import os
import unittest
import weakref
from dataclasses import replace
from unittest.mock import patch

import numpy as np
from ase import Atoms
from PIL import Image
from render_checks import assert_same_depth, assert_same_render

from acoord import Camera, RenderResult, load, render, render_many, renderer


class SurfaceQueries(unittest.TestCase):
    def setUp(self):
        self.camera = Camera(
            (3, 2), (11, 8, -2), ((0, 0, -1), (1, 0, 0), (0, -1, 0)), 2, 5, (1, -1)
        )
        self.image = Image.new("RGB", self.camera.size, "black")
        self.depth = np.array([[-2, 0, np.inf], [1, -1, 2]], np.float32)
        self.result = RenderResult(
            self.image, self.camera, (), (4, 5, 6), False, depth_map=self.depth
        )

    def test_unproject_and_surface_query(self):
        c = self.camera
        points = np.array([[10, 8, -3], [11, 8, -2], [12, 6, 0]])
        np.testing.assert_allclose(c.unproject(c.project(points), c.depth(points)), points)
        np.testing.assert_allclose(
            c.unproject(c.project(points[:1]), [-1, 0, 1])[:, 0], [10, 11, 12]
        )
        self.assertEqual(self.result.depth_at(0, 0), -2)
        # Pixel (0,0) samples (0.5,0.5), including the camera's integer shift.
        np.testing.assert_allclose(self.result.position_at(0, 0), [9, 7, -1.75])
        self.assertIsNone(self.result.position_at(2, 0))
        self.assertIsNone(self.result.depth_at(2, 0))
        for xy, depth in [([1], 1), ([0, np.nan], 0), ([0, 1], np.inf), ([[0, 0]] * 2, [0, 1, 2])]:
            with self.assertRaises(ValueError):
                c.unproject(xy, depth)
        with self.assertRaises(TypeError):
            self.result.depth_at(0.5, 0)
        with self.assertRaises(IndexError):
            self.result.position_at(-1, 1)

    def test_depth_mask_and_rgba(self):
        front = [[False, False, True], [True, False, True]]
        np.testing.assert_array_equal(self.result.depth_mask(0), front)
        rgba = Image.new("RGBA", self.image.size, (255, 50, 0, 128))
        rgba.putpixel((2, 1), (0, 0, 255, 0))
        output = self.result.composite(rgba, depth=0)
        self.assertEqual(output.mode, "RGB")
        self.assertEqual(output.getpixel((2, 0)), (128, 25, 0))
        self.assertEqual(output.getpixel((0, 1)), (128, 25, 0))
        for xy in ((0, 0), (1, 0), (2, 1)):
            self.assertEqual(output.getpixel(xy), (0, 0, 0))
        self.assertIsNone(self.image.getbbox())
        self.assertEqual(rgba.getpixel((2, 0)), (255, 50, 0, 128))

    def test_per_pixel_depth_and_result_composition(self):
        pixels = Image.new("RGB", self.image.size, "red")
        other = np.array([[-3, 0, np.inf], [np.nan, -np.inf, 3]])
        r = self.result
        composed = r.composite(pixels, depth=other)
        self.assertEqual(composed.getbbox(), (0, 0, 1, 1))
        self.assertEqual(composed.getpixel((0, 0)), (255, 0, 0))
        layer = replace(r, image=pixels, depth_map=other)
        self.assertEqual(r.composite(layer).tobytes(), composed.tobytes())
        with self.assertRaisesRegex(ValueError, "camera"):
            r.composite(replace(layer, camera=replace(self.camera, offset=(0, 1))))
        with self.assertRaises(ValueError):
            r.composite(layer, depth=0)

    def test_absent_map_and_invalid_input(self):
        r = self.result
        plain = replace(r, depth_map=None)
        self.assertEqual(plain.map_nbytes, 0)
        for lookup in (plain.position_at, plain.depth_at):
            with self.assertRaisesRegex(ValueError, "depth_map"):
                lookup(0, 0)
        for base, layer in ((r, plain), (plain, r)):
            with self.assertRaisesRegex(ValueError, "depth_map"):
                base.composite(layer)
        for bad in (np.nan, np.inf, np.zeros((3, 2)), True, "0", 1j):
            with self.subTest(depth=bad), self.assertRaises((TypeError, ValueError)):
                r.composite(self.image, bad)
        with self.assertRaises(ValueError):
            r.composite(self.image)
        with self.assertRaises(ValueError):
            r.composite(Image.new("RGB", (1, 1)), 1)
        with self.assertRaises(TypeError):
            r.composite(Image.new("L", self.camera.size), 1)


class MapBudget(unittest.TestCase):
    def test_preflight(self):
        def never_scan():
            raise AssertionError("Scanned an over-budget sequence")

        with patch("acoord.renderer.open_context", side_effect=AssertionError):
            with self.assertRaisesRegex(ValueError, "return_result"):
                render(Atoms("He"), depth_map=True)
            for policy in ("first", "shared", "locked", "independent"):
                with self.assertRaisesRegex(ValueError, "return_result"):
                    next(render_many([Atoms("He")], camera=policy, depth_map=True))
            with self.assertRaisesRegex(TypeError, "boolean"):
                render(Atoms("He"), depth_map=1, return_result=True)
            for budget in (-1, 1.1, True, "10000"):
                with (
                    self.subTest(budget=budget),
                    self.assertRaisesRegex(ValueError, "max_map_bytes"),
                ):
                    render(Atoms("He"), depth_map=True, return_result=True, max_map_bytes=budget)
            for flags, required in [
                ({"atom_id_map": True}, 24000),
                ({"depth_map": True}, 24000),
                ({"atom_id_map": True, "depth_map": True}, 48000),
            ]:
                opts = dict(
                    size=(100, 60), ss=3, return_result=True, max_map_bytes=required - 1, **flags
                )
                with self.assertRaisesRegex(ValueError, f"{required} bytes"):
                    render(Atoms("He"), **opts)
                with self.assertRaisesRegex(ValueError, f"{required} bytes"):
                    next(render_many(never_scan, camera="locked", **opts))
            scene = load(Atoms("He")).configure(size=(257, 100))
            with self.assertRaisesRegex(ValueError, "102800 bytes"):
                render(scene, depth_map=True, return_result=True, max_map_bytes=102799)

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_exact_budget_and_single_pass(self):
        atom = Atoms("He")
        nbytes = 123 * 95 * 4
        opts = {"size": (123, 95), "ss": 2, "return_result": True}
        with patch("acoord.renderer._pick_atoms", wraps=renderer._pick_atoms) as draw:
            plain = render(atom, **opts)
            self.assertIsNone(plain.depth_map)
            self.assertEqual(plain.map_nbytes, 0)
            draw.assert_not_called()
            r = render(atom, atom_id_map=True, depth_map=True, max_map_bytes=nbytes * 2, **opts)
            draw.assert_called_once()
        self.assertEqual(r.map_nbytes, 2 * nbytes)
        assert_same_render(plain.image, r.image)
        for mode in ("first", "locked", "shared", "independent"):
            frames = render_many(
                [atom, atom], depth_map=True, max_map_bytes=nbytes, camera=mode, **opts
            )
            self.assertEqual([f.map_nbytes for f in frames], [nbytes, nbytes])

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_batch_drops_consumed_maps(self):
        def sources():
            yield Atoms("He")
            self.assertIsNone(first())
            yield Atoms("Ne")

        batch = render_many(sources(), size=(64, 64), ss=1, return_result=True, depth_map=True)
        first = weakref.ref(next(batch).depth_map)
        self.assertEqual(len(list(batch)), 1)

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_composite_matches_joint_render(self):
        # Avoid AO and distance fog. Each source uses the same camera and lighting.
        camera = Camera((161, 121), (0, 0, 0), np.eye(3), 40, 5)
        opts = {"camera": camera, "ss": 1, "return_result": True, "depth_map": True}
        points = [[-0.25, 0, 1], [0.25, 0, -1]]
        scene = load(Atoms("HeNe", positions=points), preset="vesta")
        scene.style(element=["He", "Ne"], radius=0.6)
        joint = render(scene, **opts)
        scene.style(site=1, visible=False)
        front = render(scene, **opts)
        scene.style(site=1, visible=True).style(site=0, visible=False)
        back = render(scene, **opts)
        assert_same_render(front.composite(back), joint.image)
        assert_same_render(back.composite(front), joint.image)
        assert_same_depth(np.minimum(front.depth_map, back.depth_map), joint.depth_map)
        xyz = joint.position_at(80, 60)
        np.testing.assert_allclose(camera.project(xyz), [80.5, 60.5])
        self.assertAlmostEqual(camera.depth(xyz), joint.depth_at(80, 60))
