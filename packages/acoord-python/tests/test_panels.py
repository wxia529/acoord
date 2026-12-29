"""Keep panel assembly usable as a standalone Pillow example."""

import os
import runpy
import tempfile
import unittest
from pathlib import Path

import numpy as np
from ase.build import molecule
from PIL import Image

from acoord import iter_frames

example = runpy.run_path(str(Path(__file__).resolve().parents[1] / "examples" / "panels.py"))
grid = example["grid"]


class PanelGrid(unittest.TestCase):
    def test_pixels_blanks_gutters_and_alpha(self):
        original = Image.fromarray(np.arange(36, dtype=np.uint8).reshape(3, 4, 3))
        overlay = Image.new("RGBA", (2, 1), (255, 0, 0, 128))
        sheet = grid([original, None, overlay], columns=2, rows=2, gutter=2, background="black")
        self.assertEqual(sheet.size, (14, 12))
        expected = Image.new("RGB", sheet.size, "black")
        expected.paste(original, (2, 2))
        expected.paste((128, 0, 0), (3, 8, 5, 9))
        self.assertEqual(expected.tobytes(), sheet.tobytes())

    def test_header_reserves_space_and_keeps_scale(self):
        source = Image.new("RGB", (300, 20), "red")
        sheet = grid([source], columns=1, gutter=0, titles=["H"], scale=(22.6, 2))
        np.testing.assert_array_equal(np.asarray(sheet)[-20:], np.asarray(source))
        # Sample the right-aligned bar, excluding the label to its left.
        bar = np.asarray(sheet)[23, -50:]
        np.testing.assert_array_equal(np.any(bar != 255, axis=1), np.arange(50) >= 5)

    def test_invalid_layout(self):
        image = Image.new("RGB", (200, 10))
        for images, options in [
            ([], {}),
            ([None], {}),
            ([image], {"columns": 0}),
            ([image, image], {"rows": 1}),
            ([image], {"gutter": -1}),
            ([image], {"titles": []}),
            ([image], {"scale": (12, 0)}),
            ([image], {"scale": (225, 1)}),
        ]:
            with self.subTest(options=options), self.assertRaises(ValueError):
                grid(images, **{"columns": 1, **options})

    def test_synthetic_rotation_preserves_oxygen_and_source_indices(self):
        water = molecule("H2O")
        positions = water.positions.copy()
        frames = list(iter_frames(example["rotation"](water), start=0, stop=10, step=3))
        self.assertEqual([i for i, scene in frames], [0, 3, 6, 9])
        np.testing.assert_array_equal(water.positions, positions)
        for i, scene in frames:
            np.testing.assert_allclose(scene.positions[0], positions[0])
            if i:
                self.assertFalse(np.allclose(scene.positions[1], positions[1]))

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_real_rendered_panels(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / "figures"
            example["main"](folder)
            for name, width, height, count in [
                ("molecules", 490, 480, 2),
                ("cumof", 540, 540, 3),
                ("synthetic-rotation", 336, 320, 4),
            ]:
                with self.subTest(name=name), Image.open(folder / f"{name}.png") as sheet:
                    self.assertEqual(sheet.size, ((width + 24) * count + 24, height + 108))
                    pixels = np.asarray(sheet)
                    bars = []
                    for i in range(count):
                        x = 24 + i * (width + 24)
                        panel = pixels[84:-24, x : x + width]
                        self.assertTrue(np.any(panel < 200))
                        # Count consecutive foreground pixels from the right of the header.
                        ink = np.any(pixels[47, x : x + width] != 255, axis=1)
                        bars.append(np.argmax(~ink[::-1]))
                    self.assertGreater(bars[0], 0)
                    self.assertEqual(len(set(bars)), 1)
