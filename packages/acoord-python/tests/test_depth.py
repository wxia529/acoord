"""Verify camera-space depths against known surfaces, independently of the ID pass."""

import os
import unittest
from dataclasses import replace
from pathlib import Path

import numpy as np
from ase import Atoms
from render_checks import assert_same_depth, assert_same_render

from acoord import Camera, Grid, load, render, render_many

CIF = Path(__file__).resolve().parents[1] / "examples" / "cumof.cif"
CAMERA = Camera((151, 111), (0, 0, 0), np.eye(3), 40, 3)
DEPTH = {"return_result": True, "depth_map": True, "ss": 1}
BOTH = {**DEPTH, "atom_id_map": True}


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL and VTK")
class DepthImages(unittest.TestCase):
    def test_surface_distance_and_hidden_foreground(self):
        # Look along x. Both spheres project exactly onto pixel center (85.5, 45.5).
        camera = replace(CAMERA, center=(2, -3, 7), rotation=((0, 0, 1), (1, 0, 0), (0, 1, 0)))
        scene = load(Atoms("He2", positions=[[3, -2.75, 7.25], [1, -2.75, 7.25]]))
        scene.style(element="He", radius=0.5)
        result = render(scene, camera=camera, background="black", **DEPTH)
        depth = result.depth_map
        self.assertIsNone(result.atom_id_map)
        self.assertIsNone(result.atoms[0].visible_pixels)
        self.assertEqual(depth.dtype, np.float32)
        self.assertEqual(depth.shape, (111, 151))
        self.assertFalse(depth.flags.writeable)
        self.assertTrue(np.isposinf(depth[0, 0]))
        np.testing.assert_array_equal(np.isfinite(depth), np.asarray(result.image).any(axis=2))
        self.assertAlmostEqual(depth[45, 85], -1.5, delta=1e-4)
        # At 12 px (0.3 Å) off axis the front is 0.4 Å closer than the center.
        # Allow for the polygonal approximation of the sphere.
        self.assertAlmostEqual(depth[45, 97], -1.4, delta=0.001)
        scene.style(site=0, visible=False)
        rear = render(scene, camera=camera, **BOTH)
        self.assertEqual(rear.pick(85, 45).site, 1)
        self.assertAlmostEqual(rear.depth_map[45, 85], 0.5, delta=1e-4)

    def test_bonds_and_cell_occlude_without_atom_id(self):
        scene = load(Atoms("HeCC", positions=[[0, 0, -0.5], [-0.7, 0, 0.75], [0.7, 0, 0.75]]))
        scene.bond_styles[0] = {"radius": 0.125}
        result = render(scene, camera=CAMERA, **BOTH)
        self.assertIsNone(result.pick(75, 55))
        self.assertAlmostEqual(result.depth_map[55, 75], -0.875, delta=1e-4)

        atom = Atoms("He", positions=[[0, 1, 1]], cell=[2] * 3, pbc=True)
        camera = replace(CAMERA, center=(1, 1, 1))
        scene = load(atom, boundary="cell")
        result = render(scene, camera=camera, cell=True, **BOTH)
        self.assertIsNone(result.pick(35, 55))
        self.assertLess(result.depth_map[55, 35], -1.0)  # Front cell edge
        self.assertLess(result.depth_map[15, 35], result.depth_map[55, 35])  # Corner marker
        bare = render(scene, camera=camera, cell=False, **BOTH)
        self.assertEqual(bare.pick(35, 55).site, 0)
        self.assertTrue(np.isposinf(bare.depth_map[15, 35]))

    def test_opaque_and_transparent_isosurface(self):
        # The scalar is z relative to the grid origin. Linear interpolation
        # places the plane at z=1.625 Å, in front of the atom at z=1 Å.
        grid = Grid(
            np.broadcast_to(np.arange(9) * 0.25, (9, 9, 9)),
            np.eye(3) * 0.25,
            origin=(5, -6, 1),
            atoms=Atoms("He", positions=[[6, -5, 2]]),
        )
        scene = load(grid, iso=1.625).style(site=0, radius=0.3)
        camera = replace(CAMERA, center=(1, 1, 1))
        for mode in ("front", "back"):
            opaque = render(scene, camera=camera, mode=mode, opacity=1, cell=False, **BOTH)
            self.assertIsNone(opaque.pick(75, 55))
            self.assertAlmostEqual(opaque.depth_map[55, 75], -0.625, delta=1e-5)
            glass = render(scene, camera=camera, mode=mode, opacity=0.7, cell=False, **BOTH)
            self.assertEqual(glass.pick(75, 55).site, 0)
            self.assertAlmostEqual(glass.depth_map[55, 75], -0.3, delta=1e-4)
            self.assertTrue(np.isposinf(glass.depth_map[55, 50]))

        surface = load(replace(grid, atoms=None), iso=1.625)
        plane = render(surface, camera=camera, opacity=1, cell=False, **DEPTH)
        self.assertAlmostEqual(plane.depth_map[55, 75], -0.625, delta=1e-5)
        empty = render(surface, camera=camera, opacity=0.7, cell=False, **DEPTH)
        self.assertTrue(np.isposinf(empty.depth_map).all())

    def test_offset_and_clipping(self):
        scene = load(Atoms("He")).style(site=0, radius=0.5)
        original = render(scene, camera=CAMERA, **DEPTH)
        with self.assertWarnsRegex(UserWarning, "outside"):
            shifted = render(scene, camera=replace(CAMERA, offset=(-68, 49)), **DEPTH)
        expected = np.full_like(original.depth_map, np.inf)
        expected[49:, :-68] = original.depth_map[:-49, 68:]
        assert_same_depth(shifted.depth_map, expected)
        self.assertTrue(shifted.clipped)

    def test_cumof_replay_and_supersampling(self):
        scene = load(CIF)
        r = render(scene, view="top", size=(640, 640), **BOTH)
        plain = render(scene, camera=r.camera, ss=1)
        assert_same_render(plain, r.image)
        replay = render(scene, camera=Camera(**r.camera.to_dict()), **{**DEPTH, "ss": 2})
        np.testing.assert_allclose(replay.depth_map, r.depth_map, atol=1e-5)
        for image in ((0, 0, 0), (0, -1, 0)):
            atom = r.atom(site=51, image=image)
            x, y = np.floor(atom.center).astype(int)
            radius = atom.radius_px / r.camera.pixels_per_angstrom
            self.assertAlmostEqual(r.depth_map[y, x], atom.depth - radius, delta=0.002)

    def test_batch_frames_have_independent_depth_buffers(self):
        frames = [Atoms("He", positions=[[0, 0, z]]) for z in (-1, 1)]
        first, last = render_many(frames, camera="locked", size=CAMERA.size, **DEPTH)
        self.assertEqual(first.camera, last.camera)
        self.assertFalse(np.shares_memory(first.depth_map, last.depth_map))
        self.assertAlmostEqual(first.depth_map[55, 75] - last.depth_map[55, 75], 2, delta=1e-4)
