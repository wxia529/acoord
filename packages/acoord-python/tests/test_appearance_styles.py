"""Portable appearance contract and GPU regression tests."""

import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from jsonschema import Draft202012Validator
from render_checks import assert_render_changed, assert_same_render

from acoord import Grid, Style, list_presets, load, load_figure, render
from acoord.appearance import resolve
from acoord.styles import VALIDATOR, apply, surface_layers

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"
CIF = EXAMPLES / "1527821.cif"


class AppearanceTests(unittest.TestCase):
    def test_registry(self):
        Draft202012Validator.check_schema(VALIDATOR.schema)
        for name in list_presets():
            s = Style(name)
            for attrs in s.resolve()["atoms"].values():
                self.assertEqual(len(attrs["elements"]), 118)
            self.assertEqual(Style.from_dict(s.document(frozen=True)).resolve(), s.resolve())
        s = Style("vesta")
        s.atoms.colors = "jmol"
        self.assertEqual(s.resolve(), Style("jmol").resolve())

    def test_names_and_reset(self):
        s = Style()
        s.lighting.use("vesta")
        s.lighting.ambient = 0.48
        s.atoms.colors = {"use": "nature", "elements": {"C": "#333333"}}
        s.atoms.colors.elements["O"] = "#ffffff"
        self.assertEqual(s.atoms.colors.elements.C, "#333333")
        self.assertEqual(s.lighting.model, "vesta")
        self.assertEqual(s.lighting.ambient, 0.48)
        s.lighting.reset()
        self.assertNotIn("lighting", s.diff())
        self.assertEqual(s.lighting.ambient, 0.42)
        s.reset()
        self.assertEqual(s.diff(), {})

    def test_failure_is_atomic(self):
        s = Style()
        for invalid in (False, 0, -1, float("nan"), float("inf")):
            with self.assertRaises(ValueError):
                s.bonds.radius = invalid
        for rule in (
            {"element": "Xx", "color": "#123456"},
            {"index": -1, "visible": False},
            {"site": 0, "image": [1, 2], "radius": 0.5},
            {"bond": 0},
            {"index": 1, "scale": 1, "radius": 2},
        ):
            with self.assertRaises(ValueError):
                s.override(**rule)
        with self.assertRaises(ValueError):
            s.isosurface.material = "unknown"
        with self.assertRaises(ValueError):
            s.axes.sclae = 3
        with self.assertRaises(ValueError):
            s.lighting.direction = [0, 0, 0]
        with self.assertRaises(ValueError):
            s.layer(index=0, opacity=1.01)
        self.assertEqual(s.diff(), {})
        doc = s.document(frozen=True)
        del doc["frozen"]["atoms"]["radii"]["elements"]["C"]
        with self.assertRaises(ValueError):
            Style.from_dict(doc)

    def test_priority_and_topology(self):
        scene = load(CIF)
        site = int(scene.site_ids[0])
        scene.add_image(site, (3, 0, 0))
        s = (
            Style()
            .override(index=0, color="#ffffff")
            .override(site=site, image=[3, 0, 0], color="#00ff00")
        )
        s.override(site=site, color="#ff0000").override(element=scene.symbols[0], color="#000000")
        s.override(bond=0, radius=0.12).override(bond=0, visible=False)
        styled = apply(scene, s.resolve())
        self.assertIs(scene.bonds, styled.bonds)
        self.assertEqual(scene.rules, [])
        self.assertEqual(styled.bond_styles[0], {"bond": 0, "radius": 0.12, "visible": False})
        colors = resolve(styled, "ball-stick")[0]
        np.testing.assert_array_equal(colors[[0, -1]], [[1, 1, 1], [0, 1, 0]])

    def test_legacy_and_files(self):
        old = EXAMPLES / "yvo4.acoord-style.json"
        s = Style.load(old)
        named = Style(name="Paper")
        self.assertEqual(Style.from_dict(named.document()).name, "Paper")
        self.assertEqual(s.preset, "vesta")
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "style.json"
            for frozen in (False, True):
                s.save(path, frozen=frozen)
                self.assertIn("frozen" if frozen else "changes", json.loads(path.read_text()))
                restored = Style.load(path)
                self.assertEqual(restored.resolve(), s.resolve())
                scene = load_figure(CIF, path)
                scene.save(Path(tmp) / "scene.json")
                self.assertEqual(load(Path(tmp) / "scene.json").appearance_doc, s.document(frozen=True))

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires GL")
    def test_preset_parity_and_custom_render(self):
        scene = load(CIF)
        opts = {"size": (180, 160), "ss": 1, "axes": False, "rotate": (20, 30, 0)}
        for name in list_presets():
            with self.subTest(preset=name):
                assert_same_render(
                    render(scene, preset=name, **opts),
                    render(scene, appearance=Style(name), **opts),
                )
        s = Style(background="#080808")
        s.axes.scale = 0.85
        s.cell.visible = False
        s.bonds.visible = False
        s.override(bond=1, color="#ffffff", radius=0.23)
        s.lighting.direction = [1, 0, 1]
        opts.update(axes=True, size=(420, 320))
        self.assertEqual(render(scene, appearance=s, **opts).getpixel((0, 0)), (8, 8, 8))
        self.assertIsNone(scene.appearance_doc)

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires GL and VTK")
    def test_independent_materials_and_snapshot(self):
        field = Grid(np.broadcast_to((-1.0) ** np.arange(7), (5, 5, 7)), np.eye(3))
        scene = load(field, iso=[0.3, 0.6], colors={"positive": "#123456"})
        s = Style()
        s.layer(index=0, opacity=0.25, material="vesta", blend="p1")
        s.layer(sign="positive", opacity=0.12)
        s.layer(index=1, visible=False)
        s.layer(index=3, color="#ffaa00", material={"rim": 0.1})
        layers = list(surface_layers(scene, s.resolve(), None, True))
        self.assertEqual(len(layers), 3)
        self.assertEqual([x["opacity"] for _, x in layers], [0.25, 0.12, 0.40])
        self.assertEqual(layers[0][1]["material"]["model"], "vesta")
        self.assertEqual(layers[2][1]["material"]["rim"], 0.1)
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "scene.json"
            im = render(
                scene, appearance=s, cell=False, axes=False, ss=1, size=(96, 96), save_scene=path
            )
            assert_same_render(im, render(path))
            assert_render_changed(im, render(path, preset="acoord"))
