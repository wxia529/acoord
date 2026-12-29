"""Geometry, provenance and snapshot compatibility, without OpenGL."""

import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np
from ase import Atoms
from ase.build import molecule
from ase.io import write

from acoord import Camera, Grid, load
from acoord.cli import main


class Molecules(unittest.TestCase):
    def test_connectivity_and_no_cell_roundtrip(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "molecule.json"
            for atoms, count in [
                (Atoms("He"), 0),
                (molecule("CO2"), 2),
                (molecule("H2O"), 2),
                (molecule("C6H6"), 12),
            ]:
                with self.subTest(formula=str(atoms.symbols)):
                    original = atoms.positions.copy()
                    scene = load(atoms)
                    self.assertFalse(scene.has_cell)
                    self.assertFalse(scene.view.cell)
                    self.assertEqual(scene.counts, (len(atoms),) * 3)
                    self.assertEqual(len(scene.bonds), count)
                    np.testing.assert_array_equal(scene.positions, original)
                    np.testing.assert_array_equal(scene.images, 0)
                    scene.style(site=0, radius=0.7).save(path)
                    restored = load(path)
                    self.assertTrue(restored.molecular)
                    self.assertEqual(restored.rules, scene.rules)
                    np.testing.assert_allclose(restored.positions, original)
                    self.assertEqual(Camera.fit([restored]), Camera.fit([scene]))
                    np.testing.assert_array_equal(atoms.positions, original)
        a = molecule("H2O")
        b = a.copy()
        b.translate([15, 0, 0])
        self.assertEqual(len(load(a + b).bonds), 4)

    def test_open_boundaries_and_invalid_input(self):
        scene = load(Atoms("He"))
        for action in [
            lambda: scene.add_image(0, (1, 0, 0)),
            lambda: scene.select(image=(0, 1, 0)),
            lambda: scene.select(frac={"a": (0, 1)}),
            lambda: scene.configure(cell=True),
            lambda: load(Atoms("He"), repeat=(2, 1, 1)),
            lambda: load(Atoms("He", pbc=True)),
            lambda: load(Atoms()),
            lambda: load(Atoms("He", positions=[[0, np.nan, 0]])),
        ]:
            with self.assertRaises(ValueError):
                action()
        boxed = molecule("H2O")
        boxed.center(vacuum=10)
        scene = load(boxed)
        self.assertFalse(scene.view.cell)
        self.assertTrue(scene.has_cell)
        self.assertFalse(Camera.fit([scene]).axes)
        self.assertGreater(
            Camera.fit([scene]).pixels_per_angstrom,
            Camera.fit([scene.configure(cell=True)]).pixels_per_angstrom,
        )

    def test_xyz_and_cli(self):
        with tempfile.TemporaryDirectory() as folder:
            for ext in ("xyz", "extxyz"):
                path = Path(folder) / ("water." + ext)
                water = molecule("H2O")
                write(path, water, format=ext)
                scene = load(path)
                self.assertEqual(scene.symbols, water.get_chemical_symbols())
                np.testing.assert_allclose(scene.positions, water.positions, atol=1e-6)
                with (
                    patch("sys.argv", ["acoord", str(path), "--list-atoms"]),
                    redirect_stdout(io.StringIO()) as out,
                ):
                    main()
                self.assertIn("x_A y_A z_A", out.getvalue())

    def test_expansion_images_and_legacy(self):
        atoms = Atoms("H", positions=[[5.1, 2.0, 2.0]], cell=[4] * 3, pbc=True)
        atoms.new_array("id", np.array([80]))
        scene = load(atoms, repeat=(2, 1, 1), boundary="cell")
        self.assertEqual(scene.site_ids.tolist(), [0, 1])
        self.assertEqual(scene.repeat_offsets.tolist(), [[0, 0, 0], [1, 0, 0]])
        other = scene.with_preset("vesta").add_image(1, (0, -1, 0))
        self.assertEqual(len(scene.source_ids), 2)
        self.assertEqual(other.select(source_id=80).tolist(), [0, 1, 2])
        np.testing.assert_allclose(other.source_positions, np.repeat(atoms.positions, 3, axis=0))
        np.testing.assert_allclose(other.positions[-1], [1.1, -2.0, 2.0])
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "expanded.json"
            other.save(path)
            restored = load(path)
            for name in ("images", "source_ids", "source_positions", "repeat_offsets"):
                np.testing.assert_array_equal(getattr(restored, name), getattr(other, name))
            doc = json.loads(path.read_text())
            for name in ("source_ids", "source_positions", "repeat_offsets", "image_offsets"):
                del doc[name]
            path.write_text(json.dumps(doc))
            legacy = load(path)
            self.assertIsNone(legacy.source_ids)
            np.testing.assert_array_equal(legacy.images, other.images)

    def test_grid_origin_applied_once(self):
        field = Grid(
            np.zeros((3, 3, 3)),
            np.eye(3),
            origin=[8.0, 3.0, -4.0],
            atoms=Atoms("H", positions=[[9.0, 4.0, -3.0]]),
        )
        scene = load(field)
        np.testing.assert_allclose(scene.positions, [[1.0, 1.0, 1.0]])
        np.testing.assert_allclose(scene.source_positions, [[9.0, 4.0, -3.0]])
        np.testing.assert_allclose(
            scene.positions + scene.metadata["origin"], field.atoms.positions
        )
