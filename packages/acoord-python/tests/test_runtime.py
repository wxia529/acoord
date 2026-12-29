"""Bound the work and live data of rendering without imposing machine-specific timeouts."""

import gc
import os
import unittest
import weakref
from collections import Counter, deque
from contextlib import ExitStack, closing
from unittest.mock import patch

import moderngl as gl
import numpy as np
from ase import Atoms
from ase.build import molecule
from PIL import Image
from render_checks import assert_render_changed, assert_same_depth, assert_same_render

from acoord import Camera, load, render, render_many


def all_released(refs):
    """Check reachability even if traceback cycles are waiting for collection."""
    if any(ref() is not None for ref in refs):
        gc.collect()
    return all(ref() is None for ref in refs)


class RenderComparisons(unittest.TestCase):
    def test_rgb_rounding_cannot_hide_alpha_or_image_changes(self):
        baseline = np.zeros((40, 50, 4), dtype=np.uint8)
        frame = baseline.copy()
        frame[1, 1, :3] = 1
        assert_same_render(frame, baseline)
        with self.assertRaises(AssertionError):
            assert_render_changed(frame, baseline)
        for channel, value in ((3, 1), (0, 2)):
            changed = baseline.copy()
            changed[1, 1, channel] = value
            with self.assertRaises(AssertionError):
                assert_same_render(changed, baseline)
        frame[:, :, 0] = 1
        with self.assertRaises(AssertionError):
            assert_same_render(frame, baseline)
        frame[1, 1, 0] = 2
        assert_render_changed(frame, baseline)

    def test_depth_rounding_cannot_hide_missing_or_moved_geometry(self):
        baseline = np.array([[1, np.inf]], dtype=np.float32)
        assert_same_depth(baseline + 1e-6, baseline)
        for value in (1.0001, np.inf, np.nan, -np.inf):
            changed = baseline.copy()
            changed[0, 0] = value
            with self.assertRaises(AssertionError):
                assert_same_depth(changed, baseline)
        with self.assertRaises(AssertionError):
            assert_same_depth(-baseline, -baseline)


class PreflightMemory(unittest.TestCase):
    def test_camera_scan_does_not_retain_scenes(self):
        recent = deque(maxlen=4)

        def scenes():
            for i in range(80):
                if len(recent) == recent.maxlen:
                    self.assertTrue(all_released((recent[0],)))
                scene = load(Atoms("He", positions=[[i, 0, 0]]))
                recent.append(weakref.ref(scene.positions))
                yield scene

        for fit in (Camera.fit, Camera.shared_scale):
            with self.subTest(fit=fit.__name__):
                fit(scenes(), size=(96, 80))
                self.assertTrue(all_released(recent))


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
class RenderRuntime(unittest.TestCase):
    def test_steady_batch_reuses_gl_and_releases_cpu_arrays(self):
        # Count construction rather than elapsed time. Mock call histories would
        # themselves retain live buffers and change the property under test.
        allocations = Counter()

        def count(name):
            allocate = getattr(gl.Context, name)

            def tracked(*args, **kwargs):
                allocations[name] += 1
                return allocate(*args, **kwargs)

            return tracked

        previous = ()

        def sources():
            for _ in range(12):
                # A consumed frame must be gone before the next input is read.
                self.assertTrue(all_released(previous))
                yield molecule("H2O")

        options = {
            "size": (96, 80),
            "ss": 1,
            "return_result": True,
            "atom_id_map": True,
            "depth_map": True,
        }
        with ExitStack() as stack:
            for name in ("program", "buffer", "vertex_array", "framebuffer"):
                stack.enter_context(patch.object(gl.Context, name, count(name)))
            frames = stack.enter_context(closing(render_many(sources(), **options)))
            for i in range(12):
                result = next(frames)
                self.assertEqual(result.map_nbytes, 96 * 80 * 8)
                previous = tuple(
                    map(weakref.ref, (result.image, result.depth_map, result.atom_id_map))
                )
                del result
                if i == 0:
                    self.assertEqual(len(allocations), 4)
                    warmed = allocations.copy()
                else:
                    self.assertEqual(allocations, warmed)
        self.assertTrue(all_released(previous))

    def _check_cropped_maps(self, scene, camera, *, ids):
        # Read each attachment once in full before the first strip of the same
        # frame. A second draw can round differently even on the same driver.
        full = {}
        transferred = Counter()
        read_into = gl.Framebuffer.read_into

        def inspect(target, buffer, *args, **kwargs):
            self.assertLessEqual(memoryview(buffer).nbytes, 1 << 20)
            attachment = kwargs["attachment"]
            if attachment not in full:
                dtype = "f4" if attachment == -1 else "u4"
                raw = target.read(components=1, attachment=attachment, dtype=dtype)
                full[attachment] = np.frombuffer(raw, dtype).reshape(target.size[::-1])[::-1]
            _, _, width, height = kwargs["viewport"]
            transferred[attachment] += width * height
            return read_into(target, buffer, *args, **kwargs)

        with patch.object(gl.Framebuffer, "read_into", inspect):
            result = render(
                scene, camera=camera, ss=1, return_result=True, atom_id_map=ids, depth_map=True
            )
        w, h = camera.size
        dx, dy = camera.offset
        area = (w - abs(dx)) * (h - abs(dy))
        self.assertEqual(transferred, {-1: area, 0: area} if ids else {-1: area})

        # Use Pillow's clipped paste as an independent reference for the offset.
        # Both cameras are orthographic. Convert the full GL depth range to Å.
        z = full[-1]
        depth = np.where(z == 1, np.float32(np.inf), (z * 2 - 1) * np.float32(camera.half_depth))
        expected = Image.new("F", camera.size, float("inf"))
        expected.paste(Image.fromarray(depth), camera.offset)
        np.testing.assert_array_equal(result.depth_map, np.asarray(expected))
        if ids:
            expected = Image.new("I", camera.size, -1)
            expected.paste(Image.fromarray(full[0].astype(np.int32) - 1), camera.offset)
            np.testing.assert_array_equal(result.atom_id_map, np.asarray(expected))
        return result

    def test_cropped_map_strips_match_same_frame(self):
        # 1024 × 540 surviving pixels need at least three transfers at a 1 MiB limit.
        # He crosses the seam between the second strip and the short last one.
        camera = Camera((1031, 551), (0, 0, 0), np.eye(3), 190, 3, (7, -11))
        atoms = Atoms("HeNeAr", positions=[[-0.9, -1.34, 0.3], [1.1, 0.9, -0.5], [0, -0.4, 0.8]])
        scene = load(atoms).style(radius=0.08)
        result = self._check_cropped_maps(scene, camera, ids=True)
        self.assertEqual(set(np.unique(result.atom_id_map)), {-1, 0, 1, 2})
        self.assertEqual(result.pick(351, 519).site, 0)

    def test_clipped_depth_only_matches_same_frame(self):
        camera = Camera((151, 111), (0, 0, 0), np.eye(3), 40, 3, (-68, 49))
        scene = load(Atoms("He")).style(site=0, radius=0.5)
        with self.assertWarnsRegex(UserWarning, "outside"):
            result = self._check_cropped_maps(scene, camera, ids=False)
        self.assertTrue(result.clipped)
        self.assertAlmostEqual(result.depth_map[104, 7], -0.5, delta=1e-4)
