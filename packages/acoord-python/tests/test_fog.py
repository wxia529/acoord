"""Depth cueing, portable styles and compatibility with pre-depth snapshots."""

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from ase.build import molecule
from render_checks import assert_same_render

from acoord import Style, load, render
from acoord._views import _prepare
from acoord.renderer import _depth_weights, _diameter


class FogTests(unittest.TestCase):
    def test_generated_style_assets(self):
        generator = Path(__file__).resolve().parents[2] / "acoord-style" / "build.py"
        if not generator.is_file():
            self.skipTest("Style generator is only available in the monorepo")
        subprocess.run([sys.executable, str(generator), "--check"], check=True)

    def test_components(self):
        style = Style()
        self.assertEqual(
            (style.fog.mode, style.fog.strength, style.fog.clear_zone),
            ("depth", 0.5, 0.15),
        )
        for name in ("vesta", "jmol"):
            fog = Style(name).fog
            self.assertEqual(
                (fog.mode, fog.strength, fog.start), ("classic", 0.30, 0.428)
            )
            self.assertEqual((fog.volume_strength, fog.volume_start), (0.012, 0.5))
        style.lighting.use("vesta")
        self.assertEqual(style.fog.mode, "depth")
        style.fog.use("none")
        style.fog.mode = "depth"
        self.assertEqual(style.fog.strength, 0.5)
        style.fog.strength = 0.7
        for frozen in (False, True):
            restored = Style.from_dict(style.document(frozen=frozen))
            self.assertEqual(restored.resolve(), style.resolve())
        for field, value in (
            ("clear_zone", 1.1),
            ("strength", -1),
            ("mode", "unknown"),
        ):
            with self.assertRaises(ValueError):
                setattr(style.fog, field, value)
        style.fog.reset()
        self.assertEqual(style.fog.strength, 0.5)

    def test_visibility_and_clear_zone(self):
        config = Style().resolve()
        pos = np.zeros((5, 3))
        pos[:, 2] = [100, 20, 17, 10, 0]
        visible = np.array([False, True, True, True, True])
        np.testing.assert_allclose(
            _depth_weights(pos, visible, config), [0, 0, 0, 0.175, 0.425]
        )
        for mask in (np.zeros(5, bool), np.arange(5) == 2):
            np.testing.assert_array_equal(
                _depth_weights(pos, mask, config), np.zeros(5)
            )
        pos[:, 2] = 3
        np.testing.assert_array_equal(_depth_weights(pos, visible, config), np.zeros(5))

    def test_large_sheet(self):
        x, y = np.indices((40, 40))
        points = np.column_stack((x.ravel(), y.ravel(), np.zeros(x.size)))
        self.assertAlmostEqual(_diameter(points), 39 * np.sqrt(2))
        self.assertAlmostEqual(_diameter(points[:, [0, 2, 2]]), 39)

    def test_legacy(self):
        doc = Style().document(frozen=True)
        del doc["frozen"]["fog"]
        old = Style.from_dict(doc)
        self.assertEqual((old.fog.mode, old.fog.strength), ("classic", 0))
        self.assertEqual(Style(lighting={"fog_rate": 0.2}).fog.strength, 0.2)
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "scene.json"
            load(molecule("H2O")).save(path)
            self.assertEqual(_prepare(load(path))[3]["fog"]["mode"], "depth")
            saved = json.loads(path.read_text())
            del saved["fog"]
            path.write_text(json.dumps(saved))
            scene = load(path)
            self.assertEqual(_prepare(scene)[3]["fog"]["mode"], "classic")
            self.assertEqual(
                _prepare(scene, preset="acoord")[3]["fog"]["mode"], "depth"
            )

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires GL")
    def test_planar_and_tilted(self):
        ring = molecule("C6H6")
        for angle in (0, 55):
            opts = {"size": (240, 240), "ss": 1, "rotate": (angle, 0, 0)}
            result = render(ring, return_result=True, atom_id_map=True, **opts)
            depth = np.asarray(result.image)
            clear = np.asarray(render(ring, appearance=Style(fog="none"), **opts))
            if not angle:
                assert_same_render(depth, clear)
                continue
            # White fog can only brighten. Measure the near and far atoms
            # separately so a uniform brightening cannot pass this check.
            assert_same_render(np.maximum(depth, clear), depth)
            near = result.atom_id_map == np.argmin(result.depths)
            far = result.atom_id_map == np.argmax(result.depths)
            self.assertTrue(near.any() and far.any())
            assert_same_render(depth[near], clear[near])
            self.assertGreater(depth[far].mean() - clear[far].mean(), 1)
