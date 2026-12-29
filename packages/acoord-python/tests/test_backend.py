import os
import unittest
from pathlib import Path
from unittest.mock import call, patch

import numpy as np
from ase import Atoms
from PIL import Image

from acoord import Grid, render
from acoord.backend import doctor, open_context

ROOT = Path(__file__).resolve().parent


@patch("acoord.backend.moderngl.create_standalone_context")
class BackendTests(unittest.TestCase):
    def test_native(self, create):
        for system in ("Windows", "Darwin"):
            with patch("platform.system", return_value=system):
                self.assertIs(open_context(), create.return_value)
                create.assert_called_once_with()
                create.reset_mock()

    @patch("platform.system", return_value="Linux")
    def test_fallback(self, system, create):
        create.side_effect = [Exception("no EGL"), object()]
        open_context()
        self.assertEqual(create.call_args_list, [call(backend="egl"), call()])

    @patch("platform.system", return_value="Linux")
    def test_headless_error(self, system, create):
        create.side_effect = [ImportError("missing"), Exception("no display")]
        with self.assertRaisesRegex(RuntimeError, "EGL.*missing.*X11.*no display.*doctor"):
            open_context()

    def test_explicit(self, create):
        with self.assertRaises(ValueError):
            open_context("bogus")
        create.assert_not_called()
        create.side_effect = ImportError("cannot import name 'egl'")
        for name, args in (("egl", {"backend": "egl"}), ("default", {})):
            with self.assertRaisesRegex(RuntimeError, "cannot import"):
                open_context(name)
            create.assert_called_once_with(**args)
            create.reset_mock()

    @patch("builtins.print")
    def test_doctor_failure_releases_context(self, output, create):
        create.return_value.program.side_effect = Exception("compile failed")
        self.assertEqual(doctor(), 1)
        create.return_value.release.assert_called_once()
        output.assert_called_with("Structure shaders: FAIL - compile failed")


def samples():
    # Historical baselines isolate structure and surface shading without the compass.
    yield "structure", render(ROOT.parent / "examples/1527821.cif", size=(256, 256), ss=2, axes=False, preset="vesta")
    x, y, z = np.mgrid[-1:1:25j, -1:1:25j, -1:1:25j]
    field = Grid(x * np.exp(-5 * (x*x + y*y + z*z)), np.eye(3) / 6)
    for mode in ("front", "back"):
        yield mode, render(field, iso=0.08, mode=mode, size=(256, 256), ss=2, axes=False, preset="vesta")


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL and VTK")
class ImageRegression(unittest.TestCase):
    def test_rgb_background(self):
        scene = Atoms("He")
        for color, expected in [("#343B47", (52, 59, 71)), ("black", (0, 0, 0))]:
            image = render(scene, size=(64, 64), ss=1, axes=False, background=color)
            self.assertEqual(image.getpixel((0, 0)), expected)
            self.assertNotEqual(image.getpixel((32, 32)), expected)
        with self.assertRaises(ValueError):
            render(scene, background="#11223344")

    def test_render(self):
        for name, image in samples():
            with self.subTest(name=name):
                with Image.open(ROOT / "reference" / f"{name}.png") as reference:
                    delta = np.abs(np.asarray(image, float) - np.asarray(reference))
                self.assertLess(delta.mean(), 1.5)
                self.assertLess((delta.max(axis=2) > 24).mean(), 0.015)
