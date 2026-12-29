"""Grid image export keeps slice sampling and volume pixel dimensions independent of DPI."""

import os
import unittest
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from PIL import Image
from render_checks import assert_same_render

from acoord import Grid, save_image


class GridExports(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        field = np.zeros((20, 20, 20))
        field[3:8, 13:18, 5:15] = 1.0
        field[12:17, 3:8, 5:15] = -1.0
        self.grid = Grid(field, np.eye(3))

    def test_invalid_settings_fail_before_optional_rendering(self):
        for dpi in (0, -1, True, np.nan, np.inf):
            with self.subTest(dpi=dpi):
                with self.assertRaises(ValueError):
                    self.grid.plot_slice(self.root / "slice.tif", (0, 0, 1), dpi=dpi)
                with self.assertRaises(ValueError):
                    self.grid.render_volume(self.root / "volume.pdf", dpi=dpi)
        with self.assertRaises(ValueError):
            self.grid.render_volume(self.root / "wrong.xyz")
        with self.assertRaises(ValueError):
            self.grid.render_volume(self.root / "invalid.png", size=(20, 0))
        self.assertFalse(list(self.root.iterdir()))

    @unittest.skipUnless(find_spec("matplotlib"), "requires optional Matplotlib")
    def test_slice_native_output(self):
        from matplotlib import rc_context

        options = {"hkl": (0, 0, 1), "offset": 0.5, "size": 24, "levels": [-0.5, 0.5]}
        with rc_context({"figure.figsize": (4, 3), "savefig.dpi": 75, "savefig.bbox": None}):
            png = self.root / "default.png"
            self.grid.plot_slice(png, **options)
            with Image.open(png) as image:
                self.assertEqual(image.size, (300, 225))
            path = self.root / "plots" / "slice.tiff"
            self.grid.plot_slice(path, dpi=125, **options)
            with Image.open(path) as image:
                self.assertEqual(image.format, "TIFF")
                self.assertEqual(image.size, (500, 375))
                self.assertEqual(image.info["dpi"], (125, 125))
            pdf = self.root / "slice.pdf"
            self.grid.plot_slice(pdf, dpi=125, **options)
            data = pdf.read_bytes()
            self.assertTrue(data.startswith(b"%PDF-"))
            self.assertIn(b"/Font", data)

    @unittest.skipUnless(
        os.getenv("ACOORD_RENDER_TESTS") == "1" and find_spec("vtkmodules"),
        "requires VTK and offscreen EGL",
    )
    def test_volume_pixels_orientation_and_resolution(self):
        import vtkmodules.vtkRenderingOpenGL2 as gl

        if not hasattr(gl, "vtkEGLRenderWindow"):
            self.skipTest("VTK has no EGL render window")
        size = (143, 99)

        def raster(path, fmt, dpi):
            with patch("acoord.grid.save_image", wraps=save_image) as save:
                self.grid.render_volume(path, size=size, dpi=dpi)
            with Image.open(path) as image:
                self.assertEqual(image.format, fmt)
                self.assertEqual(image.size, size)
                if fmt == "TIFF":
                    self.assertEqual(image.info["dpi"], (dpi, dpi))
                else:
                    # PNG stores an integer number of pixels per metre.
                    np.testing.assert_allclose(image.info["dpi"], (dpi, dpi), atol=0.02)
                np.testing.assert_array_equal(image, save.call_args.args[0])
                return np.array(image)

        pixels = raster(self.root / "volume.png", "PNG", 150)
        # Top view: positive (yellow) in the upper left, negative (cyan) in the lower right.
        self.assertLess(pixels[:49, :71, 2].min(), 140)
        self.assertLess(pixels[50:, 72:, 0].min(), 140)
        assert_same_render(raster(self.root / "plots" / "volume.tif", "TIFF", 300), pixels)
        pdf = self.root / "volume.pdf"
        self.grid.render_volume(pdf, size=size, dpi=300)
        self.assertTrue(pdf.read_bytes().startswith(b"%PDF-"))
