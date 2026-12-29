"""Batch projection data has the same display order and units as ProjectedAtom."""

import os
import tempfile
import unittest
from pathlib import Path

import numpy as np
from ase import Atoms
from PIL import Image

from acoord import Camera, RenderResult, load, render


def capture(scene):
    camera = Camera((64, 32), (1, 0, 1), np.eye(3), 8, 4, (1, -1))
    return RenderResult._capture(
        Image.new("RGB", camera.size),
        camera,
        scene,
        scene.radii,
        np.ones(len(scene.symbols)),
        False,
    )


class ResultArrays(unittest.TestCase):
    def test_display_order_periodic_copies_and_projection(self):
        atoms = Atoms("HeNe", positions=[[1, 1, 1], [2, 2, 3]], cell=[6] * 3, pbc=True)
        atoms.new_array("id", np.array(["A", "long-id"]))
        scene = load(atoms, boundary="cell").add_image(1, (-1, 0, 0))
        r = capture(scene)
        np.testing.assert_array_equal(r.elements, ["He", "Ne", "Ne"])
        np.testing.assert_array_equal(r.source_ids, ["A", "long-id", "long-id"])
        np.testing.assert_array_equal(r.site_ids, [0, 1, 1])
        np.testing.assert_array_equal(r.images, scene.images)
        np.testing.assert_allclose(r.positions, scene.positions)
        np.testing.assert_allclose(r.centers, [[33, 7], [41, -1], [-7, -1]])
        np.testing.assert_allclose(r.depths, [0, -2, -2])
        np.testing.assert_allclose(r.radii_px, scene.radii * 8)
        self.assertIsNone(r.visible_mask)
        for array in (
            r.elements,
            r.source_ids,
            r.site_ids,
            r.images,
            r.positions,
            r.centers,
            r.depths,
            r.radii_px,
        ):
            self.assertFalse(array.flags.writeable)
        scene.positions[:] = 0
        np.testing.assert_allclose(r.positions[0], [1, 1, 1])

    def test_integer_ids_keep_precision_and_legacy_identity_is_unknown(self):
        atoms = Atoms("He2", positions=[[1, 1, 1], [2, 2, 3]])
        atoms.new_array("id", np.array([1, 2**64 - 1], dtype=np.uint64))
        scene = load(atoms)
        self.assertEqual(capture(scene).source_ids.tolist(), [1, 2**64 - 1])
        scene.source_ids = None
        self.assertIsNone(capture(scene).source_ids)

    def test_large_ids_stay_distinct_during_selection_and_replay(self):
        atoms = Atoms("He3", positions=np.eye(3))
        ids = [1, 2**64 - 1, 2**64 - 2]
        atoms.new_array("id", np.array(ids, dtype=np.uint64))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "ids.json"
            load(atoms).save(path)
            scene = load(path)
        self.assertEqual(capture(scene).source_ids.tolist(), ids)
        np.testing.assert_array_equal(scene.select(source_id=ids[:2]), [0, 1])
        with self.assertRaisesRegex(ValueError, "source_id"):
            scene.select(source_id=[ids[0], ids[1] - 2])

    def test_empty_surface_only_result_preserves_array_shapes(self):
        camera = Camera((8, 4), (0, 0, 0), np.eye(3), 1, 4)
        r = RenderResult(
            Image.new("RGB", camera.size), camera, (), (0, 0, 0), False, np.full((4, 8), -1)
        )
        self.assertEqual(r.positions.shape, (0, 3))
        self.assertEqual(r.images.shape, (0, 3))
        self.assertEqual(r.centers.shape, (0, 2))
        for array in (r.depths, r.radii_px, r.elements, r.site_ids, r.source_ids, r.visible_mask):
            self.assertEqual(array.shape, (0,))
            self.assertFalse(array.flags.writeable)

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_visibility_and_styled_radii_in_final_pixels(self):
        scene = load(Atoms("He3", positions=[[0, 0, -1], [0, 0, 1], [1, 0, 0]]))
        scene.style(radius=0.5).style(site=2, visible=False)
        r = render(
            scene,
            size=(128, 96),
            ss=2,
            pixels_per_angstrom=24,
            atom_id_map=True,
            return_result=True,
        )
        np.testing.assert_array_equal(r.visible_mask, [False, True, False])
        self.assertEqual(r.visible_mask.dtype, bool)
        self.assertFalse(r.visible_mask.flags.writeable)
        np.testing.assert_array_equal(r.source_ids[r.visible_mask], [1])
        np.testing.assert_allclose(r.radii_px, [12, 12, 12])
        np.testing.assert_allclose(r.centers, r.camera.project(r.positions))
        np.testing.assert_allclose(r.depths, r.camera.depth(r.positions))
