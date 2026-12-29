"""Bound the work and live data of rendering without imposing machine-specific timeouts."""

import gc
import os
import unittest
import weakref
from collections import Counter, deque
from contextlib import ExitStack, closing
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import moderngl as gl
import numpy as np
from ase import Atoms
from ase.build import molecule
from PIL import Image
from render_checks import assert_same_depth, assert_same_render

from acoord import Camera, load, render, render_many


class RenderComparisons(unittest.TestCase):
    def test_rgb_rounding_cannot_hide_alpha_or_image_changes(self):
        baseline = np.zeros((40, 50, 4), dtype=np.uint8)
        frame = baseline.copy()
        frame[1, 1, :3] = 1
        assert_same_render(frame, baseline)
        for channel, value in ((3, 1), (0, 2)):
            changed = baseline.copy()
            changed[1, 1, channel] = value
            with self.assertRaises(AssertionError):
                assert_same_render(changed, baseline)
        frame[:, :, 0] = 1
        with self.assertRaises(AssertionError):
            assert_same_render(frame, baseline)

    def test_depth_rounding_cannot_hide_missing_or_moved_geometry(self):
        baseline = np.array([[1, np.inf]], dtype=np.float32)
        assert_same_depth(baseline + 1e-6, baseline)
        for value in (1.0001, np.inf, np.nan):
            changed = baseline.copy()
            changed[0, 0] = value
            with self.assertRaises(AssertionError):
                assert_same_depth(changed, baseline)


class PreflightMemory(unittest.TestCase):
    def test_camera_scan_does_not_retain_scenes(self):
        recent = deque(maxlen=4)

        def scenes():
            for i in range(80):
                if len(recent) == recent.maxlen:
                    self.assertIsNone(recent[0]())
                scene = load(Atoms("He", positions=[[i, 0, 0]]))
                recent.append(weakref.ref(scene.positions))
                yield scene

        for fit in (Camera.fit, Camera.shared_scale):
            with self.subTest(fit=fit.__name__):
                fit(scenes(), size=(96, 80))
                self.assertTrue(all(ref() is None for ref in recent))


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

        sources = (molecule("H2O") for _ in range(12))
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
            frames = stack.enter_context(closing(render_many(sources, **options)))
            previous = ()
            for i in range(12):
                result = next(frames)
                self.assertTrue(all(ref() is None for ref in previous))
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
        # Closing before StopIteration may leave a GeneratorExit traceback cycle.
        gc.collect()
        self.assertTrue(all(ref() is None for ref in previous))

    def test_cropped_map_strips_and_portable_output(self):
        # Both maps exceed 2 MiB, with a short final strip and asymmetric crop.
        camera = Camera((1031, 551), (0, 0, 0), np.eye(3), 190, 3)
        # Place one atom in each strip, with He crossing the last seam.
        atoms = Atoms("HeNeAr", positions=[[-0.9, -1.34, 0.3], [1.1, 0.9, -0.5], [0, -0.4, 0.8]])
        scene = load(atoms).style(radius=0.08)
        options = {
            "ss": 1,
            "return_result": True,
            "atom_id_map": True,
            "depth_map": True,
            "transparent": True,
        }
        base = render(scene, camera=camera, **options)
        reads = Counter()
        read_into = gl.Framebuffer.read_into

        def inspect(target, buffer, *args, **kwargs):
            self.assertLessEqual(memoryview(buffer).nbytes, 1 << 20)
            reads[kwargs["attachment"]] += 1
            return read_into(target, buffer, *args, **kwargs)

        shifted = replace(camera, offset=(7, -11))
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "space α" / "晶格.TIF"
            with patch.object(gl.Framebuffer, "read_into", inspect):
                result = render(scene, path, camera=shifted, dpi=300, **options)
            with Image.open(path) as output:
                self.assertEqual(output.size, shifted.size)
                self.assertEqual(output.mode, "RGBA")
                self.assertEqual(output.tobytes(), result.image.tobytes())
        self.assertGreaterEqual(reads[-1], 3)
        self.assertGreaterEqual(reads[0], 3)
        for original, actual, fill in (
            (base.depth_map, result.depth_map, np.inf),
            (base.atom_id_map, result.atom_id_map, -1),
        ):
            expected = np.full_like(original, fill)
            expected[:-11, 7:] = original[11:, :-7]
            if original is base.depth_map:
                assert_same_depth(actual, expected)
            else:
                np.testing.assert_array_equal(actual, expected)
        self.assertEqual(set(np.unique(result.atom_id_map)), {-1, 0, 1, 2})
        self.assertEqual(result.pick(351, 519).site, 0)
