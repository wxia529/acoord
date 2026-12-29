"""Output-resolution picking against opaque geometry."""

import os
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from ase import Atoms
from render_checks import assert_same_render

from acoord import Camera, Grid, load, render, render_many

CIF = Path(__file__).resolve().parents[1] / "examples" / "cumof.cif"
PICK = {"return_result": True, "atom_id_map": True}
OPT = {"size": (153, 133), "axes": False, "ss": 1, **PICK}


class OptIn(unittest.TestCase):
    def test_requires_result(self):
        with self.assertRaisesRegex(ValueError, "return_result"):
            render(Atoms("He"), atom_id_map=True)
        with self.assertRaisesRegex(TypeError, "boolean"):
            render(Atoms("He"), return_result=True, atom_id_map="yes")
        for mode in ("first", "shared", "locked", "independent"):
            with self.assertRaisesRegex(ValueError, "return_result"):
                next(render_many([Atoms("He")], camera=mode, atom_id_map=True))


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL and VTK")
class Picking(unittest.TestCase):
    def test_overlap_and_default_cost(self):
        source = Atoms("He2", positions=[[0, 0, -1], [0, 0, 1]])
        with patch("acoord.renderer._pick_atoms", side_effect=AssertionError):
            plain = render(source, background="black", **{**OPT, "atom_id_map": False})
            self.assertIsNone(plain.atom_id_map)
            self.assertIsNone(plain.atoms[0].visible)
            self.assertIsNone(plain.atoms[0].visible_pixels)
            with self.assertRaisesRegex(ValueError, "atom_id_map"):
                plain.pick(0, 0)
        result = render(source, background="black", **OPT)
        assert_same_render(plain.image, result.image)
        self.assertTrue(result.atoms[0].in_frame)
        self.assertFalse(result.atoms[0].visible)
        self.assertEqual(result.atoms[0].visible_pixels, 0)
        self.assertIs(result.pick(76, 66), result.atoms[1])
        self.assertIsNone(result.pick(0, 0))
        ids = result.atom_id_map
        self.assertEqual(ids.shape, (133, 153))
        self.assertEqual(ids.dtype, np.int32)
        self.assertFalse(ids.flags.writeable)
        self.assertEqual(set(np.unique(ids)), {-1, 1})
        # Independent check against the rendered silhouette at 1× sampling.
        np.testing.assert_array_equal(ids == 1, (np.asarray(result.image) != 0).any(axis=2))
        self.assertEqual(result.atoms[1].visible_pixels, np.count_nonzero(ids == 1))
        for x, y in ((-1, 0), (153, 0), (1, 133)):
            with self.assertRaises(IndexError):
                result.pick(x, y)
        for x in (False, 1.0):
            with self.assertRaises(TypeError):
                result.pick(x, 0)

    def test_partial_off_canvas_and_hidden(self):
        source = Atoms("He3", positions=[[0, 0, -1], [0.1, 0, 1], [0, 0, 3]])
        scene = load(source).style(site=2, visible=False)
        result = render(scene, **OPT)
        rear, front, disabled = result.atoms
        self.assertIs(result.pick(*map(int, rear.center)), front)
        self.assertTrue(rear.visible)
        self.assertLess(rear.visible_pixels, front.visible_pixels)
        self.assertFalse(disabled.enabled)
        self.assertEqual(disabled.visible_pixels, 0)
        camera = Camera((100, 80), (0.51, 0, 0), np.eye(3), 100, 2)
        with self.assertWarnsRegex(UserWarning, "outside"):
            edge = render(Atoms("He"), camera=camera, ss=2, **PICK)
        self.assertFalse(edge.atoms[0].in_frame)
        self.assertTrue(edge.atoms[0].visible)
        self.assertIs(edge.pick(0, 40), edge.atoms[0])

    def test_occluding_bond_and_cell(self):
        molecule = load(Atoms("HeCC", positions=[[0, 0, 0], [-0.7, 0, 2], [0.7, 0, 2]]))
        result = render(molecule, **OPT)
        self.assertIsNone(result.pick(76, 66))
        self.assertTrue(result.atoms[0].visible)
        molecule.bond_styles[0] = {"visible": False}
        self.assertEqual(render(molecule, **OPT).pick(76, 66).site, 0)
        crystal = Atoms("He", positions=[[0, 1, 1]], cell=[2] * 3, pbc=True)
        for preset in ("acoord", "vesta"):
            scene = load(crystal, boundary="cell", preset=preset)
            with_cell = render(scene, cell=True, pixels_per_angstrom=50, **OPT)
            without = render(scene, cell=False, camera=with_cell.camera, ss=1, **PICK)
            self.assertIsNone(with_cell.pick(26, 66))
            self.assertIs(without.pick(26, 66), without.atoms[0])

    def test_surfaces_and_back_mode_cell_depth(self):
        x, y, z = np.mgrid[-1:1:15j, -1:1:15j, -1:1:15j]
        field = Grid(
            x * x + y * y + z * z, np.eye(3) * 2 / 14, atoms=Atoms("He", positions=[[1] * 3])
        )
        scene = load(field, iso=0.6)
        for mode in ("front", "back"):
            opaque = render(scene, mode=mode, opacity=1, **OPT)
            self.assertEqual(opaque.atoms[0].visible_pixels, 0)
            glass = render(scene, mode=mode, opacity=0.8, **OPT)
            self.assertIs(glass.pick(76, 66), glass.atoms[0])
            bare = render(scene, mode=mode, opacity=0.8, camera=glass.camera, cell=False, ss=1)
            self.assertNotEqual(glass.image.tobytes(), bare.tobytes())

    def test_periodic_c1_and_supersampling(self):
        scene = load(CIF)
        r = render(scene, view="top", size=(640, 640), ss=1, **PICK)
        replay = render(scene, camera=r.camera, ss=2, **PICK)
        np.testing.assert_array_equal(r.atom_id_map, replay.atom_id_map)
        for image in ((0, 0, 0), (0, -1, 0)):
            atom = r.atom(site=51, image=image)
            x, y = np.floor(atom.center).astype(int)
            self.assertIs(r.pick(x, y), atom)
            self.assertNotEqual(r.image.getpixel((x, y)), (255, 255, 255))
            rows, cols = np.where(r.atom_id_map == atom.display_index)
            np.testing.assert_allclose([cols.mean() + 0.5, rows.mean() + 0.5], atom.center, atol=1)

    def test_batch_reuse_and_sparse_indices(self):
        scene = load(Atoms("He260", positions=np.indices((10, 13, 2)).reshape(3, -1).T * 2.0))
        scene.style(index=list(range(259)), visible=False)
        for mode in ("locked", "shared", "first"):
            a, b = render_many(
                [scene, Atoms("He", positions=[scene.positions[-1]])], camera=mode, **OPT
            )
            self.assertEqual(set(np.unique(a.atom_id_map)), {-1, 259})
            self.assertEqual(set(np.unique(b.atom_id_map)), {-1, 0})
            self.assertEqual(a.pick(76, 66).display_index, 259)
        closed = []

        def sources():
            try:
                yield scene
                yield scene
            finally:
                closed.append(True)

        src = sources()
        stream = render_many(src, **OPT)
        first = next(stream)
        stream.close()
        self.assertEqual(closed, [True])
        self.assertEqual(first.pick(76, 66).display_index, 259)
