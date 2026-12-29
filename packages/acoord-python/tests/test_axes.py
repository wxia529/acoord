"""Independent cell and orientation visibility in the Python renderer."""
import os
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops

from acoord._framing import C1, compass, fixed_axes, _translation

from acoord import list_presets, load, render


CIF = Path(__file__).resolve().parents[1] / "examples" / "cumof.cif"


class Axes(unittest.TestCase):
    def test_persistent_axes(self):
        scene = load(CIF, preset="acoord")
        self.assertIsNone(scene.view.axes)
        with self.assertRaises(ValueError):
            scene.configure(axes="false")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "figure.json"
            scene.configure(axes=False).save(path)
            restored = load(path)
            self.assertIs(restored.view.axes, False)
            self.assertIs(restored.view.cell, True)

    @unittest.skipUnless(os.environ.get("ACOORD_RENDER_TESTS"), "needs OpenGL")
    def test_axes_and_cell(self):
        scene = load(CIF, preset="acoord").configure(size=(464, 362), ss=2)
        images = {}
        for cell in (True, False):
            images[cell] = render(scene, cell=cell, axes=False)
            default = render(scene, cell=cell)
            self.assertEqual(default.tobytes(), render(scene, cell=cell, axes=True).tobytes())
            diff = ImageChops.difference(default, images[cell]).getbbox()
            self.assertIsNotNone(diff)
            self.assertLess(diff[2], 100)
            self.assertGreater(diff[1], 260)
        self.assertNotEqual(images[True].tobytes(), images[False].tobytes())
        self.assertIsNone(scene.view.axes)

    def test_minimum_two_axis_pan(self):
        delta = Image.new("RGB", (724, 724))
        delta.paste("white", (40, 650, 43, 653))
        mask = np.ones((4, 4), dtype=bool)
        mask[:3, 2:] = False
        self.assertEqual(_translation(delta, mask, (39, 649), True), (1, 1))
        self.assertIsNone(_translation(delta, mask, (39, 649), False))

    def test_c1_fixed_size_and_scale(self):
        size = (724, 724)
        basis = np.eye(3)
        icon = compass(basis, size, C1)
        calls = []

        def draw(fit):
            calls.append(fit)
            image = Image.new("RGB", size, "white")
            if fit == 90:
                image.paste("black", (0, 520, 200, 724))
            return image

        image = fixed_axes(draw, basis, size, "white", True)
        self.assertEqual(calls, [90, 88])
        expected = Image.new("RGB", size, "white")
        expected.paste(icon, (22, 702-icon.height), icon)
        self.assertEqual(image.tobytes(), expected.tobytes())
        calls.clear()
        fixed_axes(draw, basis, size, "white", False)
        self.assertEqual(calls, [90])

    @unittest.skipUnless(os.environ.get("ACOORD_RENDER_TESTS"), "needs OpenGL")
    def test_all_presets_share_c1(self):
        from unittest.mock import patch
        scene = load(CIF).configure(size=(540, 320), ss=1)
        for name in list_presets():
            with self.subTest(preset=name):
                with patch("acoord._framing.fixed_axes", wraps=fixed_axes) as shared:
                    default = render(scene, preset=name)
                    shared.assert_called_once()
                    self.assertTrue(shared.call_args.args[-1])
                    hidden = render(scene, preset=name, axes=False)
                    shared.assert_called_once()
                self.assertNotEqual(default.tobytes(), hidden.tobytes())
                self.assertEqual(default.tobytes(), render(scene, preset=name, axes=True).tobytes())
