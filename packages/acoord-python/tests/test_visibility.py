"""Output-resolution picking against opaque geometry."""

import os
import unittest
from unittest.mock import patch

import numpy as np
from ase import Atoms
from render_checks import assert_render_changed, assert_same_render

from acoord import Camera, Grid, load, render, render_many

PICK = {"return_result": True, "atom_id_map": True}
OPT = {"size": (153, 133), "axes": False, "ss": 1, **PICK}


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
            assert_render_changed(glass.image, bare)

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
