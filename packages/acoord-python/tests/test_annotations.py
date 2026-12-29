"""3D measurements, explicit periodic anchors and pixel-space overlays."""

import os
import unittest
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.build import molecule

from acoord import load, render
from acoord.annotations import angle, annotate, dihedral, distance

CIF = Path(__file__).resolve().parents[1] / "examples" / "cumof.cif"


class Measurements(unittest.TestCase):
    def test_molecule_and_signed_torsion(self):
        water = molecule("H2O")
        scene = load(water)
        self.assertAlmostEqual(distance(scene, 0, 1), water.get_distance(0, 1))
        self.assertAlmostEqual(angle(scene, 1, 0, 2), water.get_angle(1, 0, 2))
        with self.assertRaisesRegex(ValueError, "periodic"):
            distance(scene, 0, 1, mic=True)
        for z in (-1, 1):
            atoms = Atoms("H4", positions=[[0, 1, 0], [0, 0, 0], [1, 0, 0], [1, 0, z]])
            self.assertAlmostEqual(dihedral(load(atoms), 0, 1, 2, 3), z * 90)

    def test_cumof_distinct_images_and_minimum_image(self):
        scene = load(CIF)
        neighbor = (51, (0, -1, 0))
        self.assertAlmostEqual(distance(scene, 43, 51), 14.501670, places=5)
        self.assertAlmostEqual(distance(scene, 43, neighbor), 1.955695, places=5)
        self.assertAlmostEqual(distance(scene, 43, 51, mic=True), distance(scene, 43, neighbor))
        self.assertAlmostEqual(distance(scene, 51, neighbor), np.linalg.norm(scene.cell[1]))
        with self.assertRaisesRegex(ValueError, "explicit"):
            distance(scene, 43, neighbor, mic=True)
        with self.assertRaisesRegex(ValueError, "one instance"):
            distance(scene, 43, (51, (8, 8, 8)))

    def test_mic_follows_bonds_and_preserves_nonperiodic_axes(self):
        scene = load(
            Atoms(
                "He4",
                positions=[[8, 6, 0], [9, 5, 0], [0, 5, 0], [0, 5, 9]],
                cell=[10] * 3,
                pbc=[True, True, False],
            )
        )
        self.assertAlmostEqual(distance(scene, 2, 3, mic=True), 9)
        self.assertAlmostEqual(angle(scene, 0, 1, 2), 45)
        self.assertAlmostEqual(angle(scene, 0, 1, 2, mic=True), 135)
        self.assertAlmostEqual(dihedral(scene, 0, 1, 2, 3), -90)
        self.assertAlmostEqual(dihedral(scene, 0, 1, 2, 3, mic=True), 90)
        for site in (2, 3):
            scene.add_image(site, (1, 0, 0))
        self.assertAlmostEqual(dihedral(scene, 0, 1, (2, (1, 0, 0)), (3, (1, 0, 0))), 90)
        self.assertAlmostEqual(angle(scene, 0, 1, 3, mic=True), angle(scene, 0, 1, (3, (1, 0, 0))))
        with self.assertRaisesRegex(ValueError, "nonperiodic"):
            distance(scene, 0, (2, (0, 0, 1)))

    def test_invalid_anchors_and_degeneracy(self):
        scene = load(Atoms("He4", positions=[[0, 0, 0], [1, 1, 1], [2, 2, 2], [2, 2, 0]]))
        for ref in (True, -1, 4, 1.4, (1,), (1, None), (1, (0, 0.1, 0))):
            with self.subTest(ref=ref), self.assertRaises((TypeError, ValueError)):
                distance(scene, 0, ref)
        self.assertAlmostEqual(angle(scene, 0, 1, 2), 180)
        with self.assertRaisesRegex(ValueError, "distinct"):
            distance(scene, 0, 0)
        with self.assertRaisesRegex(ValueError, "distinct"):
            angle(scene, 0, 1, 0)
        with self.assertRaisesRegex(ValueError, "collinear"):
            dihedral(scene, 0, 1, 2, 3)
        scene.positions[1, 0] = np.nan
        with self.assertRaisesRegex(ValueError, "finite"):
            distance(scene, 0, 1)


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
class AnnotationImages(unittest.TestCase):
    def test_skip_occluded_site_only_when_visibility_was_requested(self):
        scene = load(Atoms("He2", positions=[[0, 0, -1], [0, 0, 1]]))
        opts = {
            "view": "top",
            "size": (320, 200),
            "pixels_per_angstrom": 100,
            "ss": 1,
            "return_result": True,
        }
        back = [(0, "Back", (90, 0))]
        front = [(1, "Front", (-90, 0))]
        plain = render(scene, **opts)
        tested = render(scene, **opts, atom_id_map=True)
        self.assertIsNone(plain.atom(site=0).visible)
        self.assertIs(tested.atom(site=0).visible, False)
        self.assertIs(tested.atom(site=1).visible, True)
        self.assertNotEqual(annotate(plain, labels=back).tobytes(), plain.image.tobytes())
        self.assertEqual(annotate(tested, labels=back).tobytes(), tested.image.tobytes())
        self.assertNotEqual(annotate(tested, labels=front).tobytes(), tested.image.tobytes())

    def test_rotated_label_and_scale_in_final_pixels(self):
        scene = load(molecule("H2O"))
        result = render(
            scene,
            view="end",
            rotate=(14, 33, 10),
            size=(520, 400),
            ss=2,
            pixels_per_angstrom=100,
            return_result=True,
        )
        before = result.image.tobytes()
        pixel_length = np.linalg.norm(
            np.subtract(result.atom(site=1).center, result.atom(site=0).center)
        )
        self.assertNotAlmostEqual(pixel_length, distance(scene, 0, 1) * 100)
        image = annotate(result, labels=[(1, "H", (110, 0))], scale_bar=1.25, color="#FF00FF")
        self.assertEqual(before, result.image.tobytes())
        self.assertEqual(image.size, (520, 400))
        # Measure painted pixels independently of font and supersampling.
        ink = np.all(np.asarray(image)[:, :, :3] == (255, 0, 255), axis=2)
        x, y = np.floor(result.atom(site=1).center).astype(int)
        self.assertTrue(ink[y, x + 50 : x + 75].all())
        rows = np.flatnonzero(ink.any(axis=1))
        self.assertEqual(np.count_nonzero(ink[rows[-1]]), 125)

    def test_only_requested_image_is_annotated(self):
        scene = load(Atoms("N", positions=[[2, 4, 2]], cell=[5] * 3, pbc=True))
        scene.add_image(0, (0, -1, 0))
        result = render(scene, size=(320, 320), ss=1, axes=False, return_result=True)
        image = annotate(result, labels=[((0, (0, -1, 0)), "N", (50, 0))])
        changed = np.any(np.asarray(result.image) != np.asarray(image), axis=2)
        self.assertFalse(changed[:160].any())
        self.assertTrue(changed[160:].any())

    def test_disabled_offscreen_and_errors(self):
        scene = load(molecule("H2O")).style(site=1, visible=False)
        result = render(scene, size=(280, 200), ss=1, return_result=True)
        labels = [(1, "H", (30, 30))]
        self.assertEqual(annotate(result, labels=labels).tobytes(), result.image.tobytes())
        scene.positions += [0, 10, 0]
        with self.assertWarnsRegex(UserWarning, "outside"):
            cropped = render(scene, camera=result.camera, ss=1, return_result=True)
        image = annotate(cropped, labels=[(0, "O", (0, 0))])
        self.assertEqual(image.tobytes(), cropped.image.tobytes())
        with self.assertRaises(KeyError):
            annotate(result, labels=[(8, "O", (0, 0))])
        with self.assertRaisesRegex(ValueError, "finite"):
            annotate(result, labels=[(0, "O", (np.nan, 0))])
        for scale in (0, -1, np.inf, np.nan, 1e6, 1e-6):
            with self.subTest(scale=scale), self.assertRaises(ValueError):
                annotate(result, scale_bar=scale)
