"""Run with python -m unittest discover -s tests."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from ase.data import chemical_symbols

from acoord import list_presets, load, render
from acoord.appearance import resolve
from acoord.presets import get_preset

CIF = Path(__file__).resolve().parents[1] / "examples" / "1527821.cif"


class Presets(unittest.TestCase):
    def test_default_without_local_settings(self):
        with tempfile.TemporaryDirectory() as home:
            folder = Path(home) / "soft" / "VESTA-gtk3"
            folder.mkdir(parents=True)
            for name in ("elements.ini", "style.ini"):
                (folder / name).write_text("invalid")
            with patch.dict(os.environ, HOME=home, VESTA_DIR=str(folder)):
                scene = load(CIF)
        self.assertEqual(scene.preset, "vesta")
        self.assertEqual(scene.counts, (24, 47, 107))
        self.assertEqual(len(scene.bonds), 144)
        self.assertEqual(scene.material.gloss, 0.8)
        np.testing.assert_array_equal(scene.colors[0], [0.9, 0.1, 0.0])

    def test_calibrated_material_and_legacy_snapshots(self):
        s = load(CIF)
        self.assertGreater(s.material.curvature, 0)
        self.assertGreater(s.material.bond_shininess, s.material.shininess)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "scene.json"
            s.save(path)
            self.assertEqual(load(path).material, s.material)
            doc = json.loads(path.read_text())
            for field in ("curvature", "bond_gloss", "bond_shininess"):
                del doc["material"][field]
            path.write_text(json.dumps(doc))
            legacy = load(path).material
            self.assertEqual(legacy.curvature, 0)
            self.assertEqual(legacy.bond_gloss, 0)
        for scale in (False, 0, float("nan"), -1):
            with self.assertRaisesRegex(ValueError, "pixel scale"):
                render(s, pixels_per_angstrom=scale)

    def test_all_elements(self):
        symbols = chemical_symbols[1:]
        for name in list_presets():
            radius, color = get_preset(name).elements(symbols)
            self.assertEqual(color.shape, (118, 3))
            self.assertTrue(((color >= 0) & (color <= 1)).all())
            self.assertTrue((radius > 0).all())

    def test_switch_keeps_topology_and_local_rules(self):
        s = load(CIF).style(index=0, color="#ff0000", radius=0.7)
        t = s.with_preset("jmol")
        self.assertEqual(s.preset, "vesta")
        self.assertEqual(t.preset, "jmol")
        self.assertFalse(np.array_equal(t.colors, s.colors))
        self.assertIs(s.bonds, t.bonds)
        self.assertIs(s.positions, t.positions)
        self.assertEqual(s.bonds, load(CIF, preset="jmol").bonds)
        colors, radii, _, _ = resolve(t, "ball-stick")
        np.testing.assert_array_equal(colors[0], [1, 0, 0])
        self.assertEqual(radii[0], 0.7)
        t.style(index=1, visible=False)
        self.assertEqual(len(s.rules), 1)
        s.configure(preset="JMOL")
        np.testing.assert_array_equal(s.colors, t.colors)
        with self.assertRaises(ValueError):
            s.configure(preset="missing")
        self.assertEqual(s.preset, "jmol")

    def test_standalone_scene(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "scene.json"
            s = load(CIF, preset="jmol")
            s.save(f)
            with patch("acoord.scene.get_preset", side_effect=AssertionError):
                t = load(f)
            np.testing.assert_array_equal(s.colors, t.colors)
            self.assertEqual(s.material, t.material)
            self.assertEqual(t.preset, "jmol")
            self.assertEqual(load(f, preset="vesta").preset, "vesta")
            doc = json.loads(f.read_text())
            del doc["preset"], doc["material"]
            f.write_text(json.dumps(doc))
            self.assertEqual(load(f).preset, "embedded")
