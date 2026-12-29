"""Test the final screen transform independently of the GL implementation."""

import json
import os
import unittest
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.build import molecule
from PIL import Image
from render_checks import assert_same_depth, assert_same_render

from acoord import Camera, Grid, RenderResult, load, render, render_many

CIF = Path(__file__).resolve().parents[1] / "examples" / "cumof.cif"


class CameraGeometry(unittest.TestCase):
    def test_rotation_handedness_on_replay(self):
        rotation = ((0, 0, 1), (1, 0, 0), (0, 1, 0))
        with np.errstate(invalid="raise", divide="raise"):
            camera = Camera((200, 120), (0, 0, 0), rotation, 10, 5)
            data = json.loads(json.dumps(camera.to_dict()))
            self.assertEqual(Camera(**data), camera)
            for invalid in (rotation[::-1], np.diag([1, 1, 2]), np.diag([1, 1, np.inf])):
                with self.subTest(rotation=invalid), self.assertRaisesRegex(
                    ValueError, "right-handed orthonormal"
                ):
                    Camera(**{**data, "rotation": invalid})

    def test_small_camera_keeps_space_for_crystal(self):
        scene = load(Atoms("He", positions=[[5, 5, 5]], cell=[10] * 3, pbc=True))
        camera = Camera.fit([scene], size=(64, 64))
        self.assertGreater(camera.pixels_per_angstrom * 10, 32)

    def test_known_projection_and_depth(self):
        camera = Camera((200, 120), (1.0, 2.0, 3.0), np.eye(3), 10.0, 5.0, (5, -2))
        np.testing.assert_allclose(camera.project([[1, 2, 3], [3, 3, 4]]), [[105, 58], [125, 48]])
        self.assertAlmostEqual(camera.depth([3, 3, 4]), -1.0)
        np.testing.assert_array_equal(
            camera.contains([[1, 2, 3], [1, 2, 9], [20, 2, 3]]), [True, False, False]
        )
        self.assertEqual(Camera(**json.loads(json.dumps(camera.to_dict()))), camera)
        with self.assertRaises(ValueError):
            camera.project([1, 2])
        with self.assertRaises(ValueError):
            Camera.fit([])
        with self.assertRaises(ValueError):
            Camera((30, 30), (0, 0, 0), np.zeros((3, 3)), 5, 1)
        for conflict in [
            {"size": (50, 50)},
            {"view": "side"},
            {"rotate": (0, 0, 1)},
            {"pixels_per_angstrom": 1.0},
        ]:
            with self.assertRaisesRegex(ValueError, "Locked camera"):
                render(Atoms("He"), camera=camera, **conflict)

    def test_shared_vs_locked(self):
        a = molecule("H2O")
        b = molecule("C6H6")
        b.translate([100, 0, 0])
        scenes = [load(a), load(b)]
        opts = {"size": (540, 260), "view": "end", "rotate": (23, 5, -18)}
        camera = Camera.fit(iter(scenes), **opts)
        for scene in scenes:
            self.assertTrue(camera.contains(scene.positions).all())
        scale = Camera.shared_scale(scenes, **opts)
        self.assertGreater(scale, camera.pixels_per_angstrom)
        self.assertEqual(Camera.shared_scale(reversed(scenes), **opts), scale)


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL and VTK")
class CameraImages(unittest.TestCase):
    def test_explicit_crystal_scale_stays_cell_centered(self):
        scene = load(CIF)
        for style in ("ball-stick", "spacefill"):
            result = render(
                scene, size=(300, 280), pixels_per_angstrom=8, ss=1, style=style, return_result=True
            )
            np.testing.assert_allclose(result.project(scene.cell.sum(axis=0) / 2), [150, 140])
            self.assertEqual(result.camera.pixels_per_angstrom, 8)

    def test_independent_pixels(self):
        # Isolate a sphere on black. Estimate the center from the rendered silhouette.
        atoms = Atoms("He", positions=[[0.7, -0.2, 1.5]])
        for ss in (1, 3):
            for axes in (False, True):
                with self.subTest(ss=ss, axes=axes):
                    r = render(
                        atoms,
                        ss=ss,
                        axes=axes,
                        background="black",
                        size=(333, 218),
                        rotate=(38, 0, 37),
                        return_result=True,
                    )
                    self.assertIsInstance(r, RenderResult)
                    mask = np.max(np.asarray(r.image), axis=2) > 90
                    # Ignore only the bottom-left compass, away from both center lines.
                    cx, cy = np.floor(r.atom(site=0).center).astype(int)
                    rows = np.flatnonzero(mask[:, cx])
                    cols = np.flatnonzero(mask[cy])
                    midpoint = [(a[0] + a[-1] + 1) / 2 for a in (cols, rows)]
                    np.testing.assert_allclose(midpoint, r.project(atoms.positions[0]), atol=1)
                    self.assertAlmostEqual(
                        (cols[-1] - cols[0] + 1) / 2, r.atoms[0].radius_px, delta=1
                    )

    def test_cumof_replay_and_supersampled_maps(self):
        scene = load(CIF)
        opts = {"size": (640, 640), "ss": 1, "view": "top"}
        maps = {"return_result": True, "atom_id_map": True, "depth_map": True}
        default = render(scene, **opts)
        r = render(scene, **opts, **maps)
        self.assertIsInstance(default, Image.Image)
        assert_same_render(default, r.image)
        camera = Camera(**r.camera.to_dict())
        ids_only = render(scene, camera=camera, ss=1, return_result=True, atom_id_map=True)
        assert_same_render(default, ids_only.image)
        np.testing.assert_array_equal(r.atom_id_map, ids_only.atom_id_map)
        # Supersampling affects the image, but maps still sample pixel centers.
        replay = render(scene, camera=camera, ss=2, **maps)
        np.testing.assert_array_equal(r.atom_id_map, replay.atom_id_map)
        assert_same_depth(replay.depth_map, r.depth_map, atol=1e-5)
        p = r.atom(site=51)
        q = r.atom(site=51, image=(0, -1, 0))
        self.assertNotEqual(p.display_index, q.display_index)
        np.testing.assert_allclose(np.subtract(q.position, p.position), -scene.cell[1])
        self.assertEqual(p.source_id, q.source_id)
        with self.assertRaises(KeyError):
            r.atom(site=51, image=(3, 3, 3))
        # Cross-check the rendered silhouette, ID and surface for both images.
        for atom in (p, q):
            with self.subTest(image=atom.image):
                x, y = np.floor(atom.center).astype(int)
                self.assertNotEqual(r.image.getpixel((x, y)), (255, 255, 255))
                self.assertIs(r.pick(x, y), atom)
                rows, cols = np.where(r.atom_id_map == atom.display_index)
                centroid = [cols.mean() + 0.5, rows.mean() + 0.5]
                np.testing.assert_allclose(centroid, atom.center, atol=1)
                radius = atom.radius_px / r.camera.pixels_per_angstrom
                self.assertAlmostEqual(r.depth_map[y, x], atom.depth - radius, delta=0.002)
        scene.positions[:] = 0
        self.assertNotEqual(p.position, (0.0, 0.0, 0.0))

    def test_physical_scale_and_lock(self):
        pair = [molecule("H2O"), molecule("C6H6")]
        opts = {"return_result": True, "size": (200, 132), "ss": 1}
        panels = list(render_many(pair, camera="shared", **opts))
        lengths = [
            np.linalg.norm(np.diff(p.project([[0, 0, 0], [1, 0, 0]]), axis=0)) for p in panels
        ]
        self.assertAlmostEqual(*lengths)
        self.assertNotEqual(panels[0].camera.center, panels[1].camera.center)
        frames = [
            Atoms("He", positions=[[2, 2, 2]], pbc=True, cell=cell)
            for cell in [np.diag([6.0, 6.0, 6.0]), [[7, 2, 0], [1, 6, 1], [0, 0, 8]]]
        ]
        a, b = render_many(frames, camera="locked", axes=False, **opts)
        self.assertEqual(a.camera, b.camera)
        np.testing.assert_allclose(a.atoms[0].center, b.atoms[0].center, atol=1e-6)
        self.assertFalse(a.clipped or b.clipped)

    def test_hidden_and_clipped(self):
        s = load(molecule("H2O")).style(site=1, visible=False)
        r = render(s, size=(100, 100), ss=1, return_result=True)
        self.assertFalse(r.atom(site=1).enabled)
        s.positions += [10, 0, 0]
        with self.assertWarnsRegex(UserWarning, "outside"):
            cropped = render(s, camera=r.camera, ss=1, return_result=True)
        self.assertTrue(cropped.clipped)
        self.assertFalse(cropped.atom(site=0).in_frame)

    def test_nonzero_grid_origin(self):
        x, y, z = np.mgrid[-1:1:11j, -1:1:11j, -1:1:11j]
        opts = {
            "iso": 0.4,
            "return_result": True,
            "cell": False,
            "axes": False,
            "size": (168, 112),
            "ss": 1,
        }
        results = []
        for origin in (np.zeros(3), np.array([8.0, -3.0, 1.0])):
            field = Grid(
                x * x + y * y + z * z,
                np.eye(3) * 0.2,
                origin=origin,
                atoms=Atoms("He", positions=[origin + 1]),
            )
            result = render(field, **opts)
            anchor = result.atom(site=0)
            np.testing.assert_allclose(
                result.project(np.subtract(anchor.source_position, result.origin)), anchor.center
            )
            results.append(result)
        np.testing.assert_allclose(
            np.asarray(results[0].image), np.asarray(results[1].image), atol=2
        )
