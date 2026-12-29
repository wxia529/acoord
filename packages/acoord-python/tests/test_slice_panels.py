"""Optional Matplotlib example for comparable physical sections."""

import runpy
import unittest
from dataclasses import replace
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image

example = runpy.run_path(str(Path(__file__).resolve().parents[1] / "examples" / "slice_panels.py"))
section, compare = example["section"], example["compare"]


@unittest.skipUnless(find_spec("matplotlib"), "requires optional Matplotlib")
class SlicePanels(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.grid = example["synthetic_field"]()
        cls.mapping = {
            "quantity": "Electron density difference",
            "cmap": "RdBu_r",
            "limits": (-0.1, 0.1),
        }
        cls.first = section(cls.grid, 0.5, **cls.mapping)

    def test_shared_color_and_distance_scales(self):
        second = section(self.grid, 0.75, **self.mapping)
        np.testing.assert_allclose(self.first[1][..., 2], 0)
        np.testing.assert_allclose(second[1][..., 2], 1)
        self.assertGreater(self.first[2].max(), second[2].max())
        a, b, bar = compare(self.first, second).axes
        left, right = a.collections[0], b.collections[0]
        self.assertIs(left.norm, right.norm)
        self.assertEqual(left.get_clim(), (-0.1, 0.1))
        self.assertEqual(left.cmap.name, right.cmap.name)
        self.assertIn(self.grid.unit, bar.get_ylabel())
        self.assertIn(self.mapping["quantity"], bar.get_ylabel())
        for ax in (a, b):
            self.assertEqual(ax.get_aspect(), 1)
            np.testing.assert_allclose(ax.get_xlim(), (-3, 3))
            np.testing.assert_allclose(ax.get_ylim(), (-3, 3))

    def test_incompatible_mapping_and_clipping(self):
        for change in ({"quantity": "Spin density"}, {"cmap": "viridis"}, {"limits": (-1, 1)}):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "Shared colors"):
                compare(self.first, section(self.grid, 0.75, **(self.mapping | change)))
        for unit in ("e/bohr³", "unknown"):
            other = section(replace(self.grid, unit=unit), 0.75, **self.mapping)
            with self.assertRaisesRegex(ValueError, "known unit"):
                compare(self.first, other)
        narrow = section(self.grid, 0.5, **(self.mapping | {"limits": (-0.02, 0.02)}))
        with self.assertRaisesRegex(ValueError, "cover both"):
            compare(narrow, narrow)

    def test_png(self):
        with TemporaryDirectory() as folder:
            example["main"](Path(folder))
            with Image.open(Path(folder) / "slice-panels.png") as image:
                self.assertGreater(image.width, image.height)
                image.verify()
