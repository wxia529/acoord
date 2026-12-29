"""Independent cell and orientation visibility in the Python renderer."""
import os
import tempfile
import unittest
from pathlib import Path

import numpy as np
from ase import Atoms
from PIL import Image, ImageChops
from render_checks import assert_render_changed, assert_same_render

from acoord import list_presets, load, render
from acoord._framing import C1, _translation, compass, fixed_axes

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

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "needs OpenGL")
    def test_shared_axes_and_independent_cell(self):
        # Leave the compass corner clear for all three cell styles.
        crystal = Atoms("He", positions=[[2, 4, 2]], cell=[4, 8, 4], pbc=True)
        scene = load(crystal).configure(size=(464, 362), ss=1)
        corner = (0, 262, 100, 362)
        reference = None
        hidden = {}
        for preset in list_presets():
            for cell in ((True, False) if preset == "acoord" else (True,)):
                with self.subTest(preset=preset, cell=cell):
                    opts = {"preset": preset, "cell": cell}
                    default = render(scene, **opts)
                    assert_same_render(default, render(scene, axes=True, **opts))
                    bare = render(scene, axes=False, **opts)
                    hidden[preset, cell] = bare
                    # Only the lower-left corner may change. Check the actual
                    # compass across presets without depending on a call path.
                    delta = ImageChops.difference(default, bare)
                    if reference is None:
                        reference = Image.new("RGB", default.size)
                        reference.paste(delta.crop(corner), corner)
                        self.assertGreater(np.asarray(reference).max(), 1)
                    assert_same_render(delta, reference)
        assert_render_changed(hidden["acoord", True], hidden["acoord", False])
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
