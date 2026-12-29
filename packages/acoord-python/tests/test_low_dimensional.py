"""True zero-row cells, including oblique chains and buckled sheets."""

import json
import unittest
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from ase import Atoms
from ase.build import graphene
from ase.io import write

from acoord import distance, iter_frames, load


class LowDimensionalCells(unittest.TestCase):
    def test_graphene_without_vacuum(self):
        scene = load(graphene(a=2.46))
        np.testing.assert_array_equal(scene.cell[2], 0)
        np.testing.assert_array_equal(scene.images[:, 2], 0)
        neighbors = scene.select(bonded_to=0)
        self.assertEqual(len(neighbors), 3)
        lengths = np.linalg.norm(scene.positions[neighbors] - scene.positions[0], axis=1)
        np.testing.assert_allclose(lengths, 2.46 / np.sqrt(3))
        np.testing.assert_array_equal(scene.select(coordination=3, image=(0, 0, 0)), [0, 4])

    def test_chain_in_every_lattice_slot(self):
        vector = np.array([3.0, 1.0, 2.0])
        offset = np.array([1.0, -3.0, 0.0])  # orthogonal to the wire
        original = offset + np.outer([1.9, 0.1], vector)
        for axis, key in enumerate("abc"):
            with self.subTest(axis=key):
                cell = np.zeros((3, 3))
                cell[axis] = vector
                atoms = Atoms("C2", positions=original, cell=cell, pbc=cell.any(axis=1))
                scene = load(atoms, bond_rules={("C", "C"): {"max_distance": 1}})
                self.assertEqual(scene.cell_rank, 1)
                self.assertTrue(scene.has_cell and scene.view.cell)
                self.assertFalse(scene.molecular)
                self.assertEqual(scene.counts, (2, 2, 4))
                self.assertEqual(len(scene.bonds), 2)
                np.testing.assert_array_equal(scene.cell, cell)
                np.testing.assert_array_equal(atoms.positions, original)
                np.testing.assert_array_equal(scene.source_positions, original[scene.site_ids])
                expected = offset + np.outer([0.9, 0.1], vector)
                np.testing.assert_allclose(
                    scene.positions, expected[scene.site_ids] + scene.images @ cell
                )
                self.assertEqual(set(scene.images[:, axis]), {0, 1, -1})
                self.assertFalse(scene.images[:, ~atoms.pbc].any())
                self.assertAlmostEqual(distance(scene, 0, 1, mic=True), 0.2 * np.sqrt(14))
                np.testing.assert_array_equal(scene.select(frac={key: (0.1, 0.1)}), [1])
                np.testing.assert_array_equal(scene.select(within=(0, 0.8), mic=True), range(4))
                self.assertEqual(load(atoms, boundary="cell").bonds, [])
                np.testing.assert_array_equal(load(atoms, wrap=False).positions, original)

    def test_sheet_edges_and_off_plane_heights(self):
        a, b = np.array([[6.0, 2, 1], [13, 8, 1]])
        normal = np.cross(a, b)
        normal /= np.linalg.norm(normal)
        positions = np.array([2 * a - 4 * normal, -0.25 * a + 1.4 * b + 1.2 * normal])
        for gap in range(3):
            with self.subTest(gap=gap):
                cell = np.insert([a, b], gap, np.zeros(3), axis=0)
                atoms = Atoms("He2", positions=positions, cell=cell, pbc=cell.any(axis=1))
                scene = load(atoms, boundary="closed")
                self.assertEqual(scene.cell_rank, 2)
                self.assertEqual(scene.counts, (2, 5, 5))
                self.assertFalse(scene.images[:, gap].any())
                np.testing.assert_allclose(scene.positions @ normal, [-4] * 4 + [1.2])
                np.testing.assert_allclose(scene.positions[-1], 0.75 * a + 0.4 * b + 1.2 * normal)
                delta = positions[1] - positions[0]
                shortest = min(
                    np.linalg.norm(delta + i * a + j * b)
                    for i, j in product(range(-8, 9), repeat=2)
                )
                self.assertAlmostEqual(distance(scene, 0, 1, mic=True), shortest)
                with self.assertRaises(ValueError):
                    scene.select(frac={"abc"[gap]: (0, 1)})

    def test_repeat_custom_image_and_legacy_replay(self):
        atoms = Atoms("He", positions=[[5.1, -3, 1.25]], cell=[4, 0, 0], pbc=[1, 0, 0])
        scene = load(atoms, repeat=(2, 1, 1), boundary="cell").add_image(1, (-1, 0, 0))
        np.testing.assert_array_equal(scene.cell, np.diag([8, 0, 0]))
        np.testing.assert_allclose(scene.positions[:, 0], [5.1, 1.1, -6.9])
        np.testing.assert_array_equal(scene.repeat_offsets[:, 0], [0, 1, 1])
        scene.style(frac={"a": (-1, 0)}, color="#abc")
        with TemporaryDirectory() as folder:
            path = Path(folder) / "wire.json"
            scene.save(path)
            for legacy in (False, True):
                if legacy:
                    doc = json.loads(path.read_text())
                    for key in (
                        "source_ids",
                        "source_positions",
                        "repeat_offsets",
                        "image_offsets",
                    ):
                        del doc[key]
                    path.write_text(json.dumps(doc))
                restored = load(path)
                np.testing.assert_array_equal(restored.cell, scene.cell)
                np.testing.assert_array_equal(restored.images, scene.images)
                np.testing.assert_array_equal(restored.positions, scene.positions)
                self.assertEqual(restored.rules, scene.rules)

    def test_extxyz_unwrap_changing_chain_and_open_axis_motion(self):
        frames = [
            Atoms("He", positions=[[x, y, z]], cell=[0, length, 0], pbc=[0, 1, 0])
            for x, y, z, length in [(7, 4.8, 2, 5), (-12, 0.1, 9, 5), (4, 0.6, -8, 10)]
        ]
        with TemporaryDirectory() as folder:
            path = Path(folder) / "wire.extxyz"
            write(path, frames)
            output = list(iter_frames(path, coordinates="unwrap", step=2))
            self.assertEqual([i for i, _ in output], [0, 2])
            final = output[-1][1]
            np.testing.assert_allclose(final.positions, [[4, 10.6, -8]])
            np.testing.assert_allclose(final.source_positions, [[4, 0.6, -8]])
            np.testing.assert_array_equal(final.cell, frames[-1].cell.array)

    def test_missing_or_dependent_vectors_rejected(self):
        for cell, periodic in (
            ([4, 0, 0], [True, True, False]),
            ([[1, 2, 3], [2, 4, 6], [0, 0, 0]], [True, True, False]),
            ([[1, 0, 0], [0, 1, 0], [1, 1, 0]], [True, True, False]),
        ):
            bad = Atoms("He", cell=cell, pbc=periodic)
            with self.subTest(cell=cell):
                with self.assertRaisesRegex(ValueError, "cell vector"):
                    load(bad)
                with self.assertRaisesRegex(ValueError, "Frame 0"):
                    list(iter_frames([bad], coordinates="unwrap"))
        atoms = Atoms("He", cell=[4, 0, 0], pbc=[1, 0, 0])
        scene = load(atoms)
        with self.assertRaisesRegex(ValueError, "nonperiodic"):
            scene.add_image(0, (0, 1, 0))
        with self.assertRaisesRegex(ValueError, "nonperiodic"):
            load(atoms, repeat=(1, 2, 1))
        with TemporaryDirectory() as folder:
            path = Path(folder) / "wire.json"
            scene.save(path)
            doc = json.loads(path.read_text())
            doc["metadata"]["periodic"][2] = True
            path.write_text(json.dumps(doc))
            with self.assertRaisesRegex(ValueError, "periodic axis"):
                load(path)
