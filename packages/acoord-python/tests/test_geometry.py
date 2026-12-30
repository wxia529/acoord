"""Atom-free surfaces, batched geometry and combined depth."""

import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from ase import Atoms
from render_checks import assert_render_changed, assert_same_render

from acoord import Camera, Scene, load, render, render_layers

PLANE = np.array([[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], float)
FACES = [[0, 1, 2], [0, 2, 3]]
BLUE = (0.1, 0.3, 1)
RED = (1, 0.2, 0.1)
CAMERA = Camera((161, 121), (0, 0, 0), np.eye(3), 50, 4)


class Geometry(unittest.TestCase):
    def test_batches_preserve_color_and_connectivity(self):
        s = load(Atoms("CC", positions=[[0, 0, 0], [1.4, 0, 0]]))
        original = s.bonds.copy()
        p = np.array([[0.0, 0, 0], [1, 1, 1], [2, 2, 2]])
        v = np.array([[1.0, 2, 3], [0, 0, 0], [0, 0, -2]])
        for arrows in [False, True]:
            if arrows:
                mesh = s.add_vectors(p, v, scale=2, colors=np.eye(3))
            else:
                mesh = s.add_segments(p, p + 2 * v, radius=0.12, colors=np.eye(3))
            self.assertEqual(mesh.opacity, 1)
            np.testing.assert_allclose(
                np.linalg.norm(mesh.normals, axis=1), 1, atol=1e-6
            )
            for i in [0, 2]:
                pts = mesh.vertices[mesh.colors[:, i] == 1] - p[i]
                unit = v[i] / np.linalg.norm(v[i])
                along = pts @ unit
                self.assertAlmostEqual(along.min(), 0)
                self.assertAlmostEqual(along.max(), 2 * np.linalg.norm(v[i]))
                if arrows:
                    np.testing.assert_allclose(pts[along.argmax()], 2 * v[i])
                else:
                    np.testing.assert_allclose(
                        np.linalg.norm(np.cross(pts, unit), axis=1), 0.12
                    )
            self.assertFalse(mesh.colors[:, 1].any())
            a, b, c = mesh.vertices[mesh.faces].transpose(1, 0, 2)
            normal = mesh.normals[mesh.faces].mean(axis=1)
            self.assertTrue(((np.cross(b - a, c - a) * normal).sum(axis=1) > 0).all())
        self.assertEqual(len(s.surfaces), 2)
        self.assertEqual(s.bonds, original)
        np.testing.assert_array_equal(s.select(coordination=1), [0, 1])

    def test_invalid_and_empty_batches(self):
        s = load(Atoms("H"))
        p = np.zeros((2, 3))
        self.assertIsNone(s.add_vectors(p, p, colors=BLUE))
        self.assertIsNone(s.add_segments(p, p, radius=0.1, colors=BLUE))
        for bad in [0, -1, np.inf, True, [1]]:
            with self.assertRaises(ValueError):
                s.add_segments(p, p, radius=bad, colors=BLUE)
            with self.assertRaises(ValueError):
                s.add_vectors(p, p, scale=bad, colors=BLUE)
        for data, rgb in [
            (p[:1], RED),
            (p[:, :2], RED),
            (p, np.eye(3)),
            (p, [0, 2, 0]),
            (np.full_like(p, np.nan), RED),
        ]:
            with self.assertRaises(ValueError):
                s.add_vectors(p, data, colors=rgb)
        self.assertFalse(s.surfaces)


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
class GeometryImages(unittest.TestCase):
    def test_mesh_only_replay_and_fit(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "mesh.json"
            for closed in (False, True):
                faces = FACES
                points = PLANE
                if closed:
                    points = np.vstack([PLANE, [0, 0, 2]])
                    faces = [[2, 1, 0], [3, 2, 0]] + [
                        [i, (i + 1) % 4, 4] for i in range(4)
                    ]
                scene = Scene.from_surface(points + [32, -50, 77], faces, colors=BLUE)
                for projection in ["orthographic", "perspective"]:
                    opts = {"projection": projection, "size": (161, 121), "ss": 1}
                    r = render(
                        scene,
                        save_scene=path,
                        return_result=True,
                        depth_map=True,
                        atom_id_map=True,
                        **opts,
                    )
                    self.assertFalse(r.atoms)
                    self.assertTrue(np.isfinite(r.depth_map[60, 80]))
                    self.assertTrue((r.atom_id_map == -1).all())
                    self.assertTrue(r.camera.contains(scene.surfaces[0].vertices).all())
                    restored = load(path)
                    self.assertFalse(restored.has_cell)
                    self.assertFalse(restored.view.cell)
                    assert_same_render(r.image, render(restored))
                    lock = Camera.fit([scene], **opts)
                    self.assertTrue(lock.contains(scene.surfaces[0].vertices).all())
                    assert_same_render(
                        render(scene, camera=lock, ss=1),
                        render(restored, camera=lock, ss=1),
                    )

    def test_stroke_depth_and_picking(self):
        opts = {
            "camera": CAMERA,
            "return_result": True,
            "depth_map": True,
            "atom_id_map": True,
            "ss": 1,
        }
        for arrows in (False, True):
            s = load(Atoms("He")).style(radius=0.35, element="He")
            for z in (-1, 1):
                if arrows:
                    s.add_vectors([-0.9, 0, z], [1.8, 0, 0], radius=0.1, colors=RED)
                else:
                    s.add_segments([-0.9, 0, z], [0.9, 0, z], radius=0.1, colors=RED)
                r = render(s, **opts)
                if z < 0:
                    self.assertEqual(r.pick(80, 60).site, 0)
                    behind = r.image
                else:
                    self.assertIsNone(r.pick(80, 60))
                    self.assertEqual(r.atom_id_map[60, 80], -1)
                    self.assertAlmostEqual(r.depth_map[60, 80], -1.1, delta=0.006)
                    assert_render_changed(behind, r.image)
            transparent = render(s, opacity=0.45, **opts)
            self.assertEqual(transparent.pick(80, 60).site, 0)
            self.assertAlmostEqual(transparent.depth_map[60, 80], -0.35, delta=0.002)
            assert_render_changed(transparent.image, behind)

    def test_combined_layers_and_rotated_vectors(self):
        def strokes(s, offset):
            s.add_segments(
                offset + [-0.8, 0.55, 0],
                offset + [0.8, 0.55, 0],
                radius=0.07,
                colors=BLUE,
            )
            s.add_vectors(
                offset + [-0.8, 0, 0.6], [1, 0, 0], scale=1.6, colors=RED, radius=0.08
            )

        origin = np.array([4, -3, 1])
        sheet = Scene.from_surface(PLANE - origin, FACES, colors=BLUE, opacity=0.3)
        sheet.metadata["origin"] = origin.tolist()
        strokes(sheet, -origin)
        atoms = load(Atoms("He"))
        joint = load(Atoms("He"))
        joint.add_surface(PLANE, FACES, colors=BLUE, opacity=0.3)
        strokes(joint, np.zeros(3))
        for mode in ("front", "back"):
            opts = {"camera": CAMERA, "ss": 1, "mode": mode}
            assert_same_render(
                render_layers([atoms, sheet], space="absolute", **opts),
                render(joint, **opts),
            )
        camera = Camera.fit([joint], rotate=(30, 10, 20), size=(210, 170))
        result = render(joint, camera=camera, return_result=True, depth_map=True, ss=1)
        tip = joint.surfaces[-1].vertices[-1]
        np.testing.assert_allclose(result.project(tip), camera.project([0.8, 0, 0.6]))
        x, y = result.project([0.7, 0, 0.6]).astype(int)
        self.assertTrue(np.isfinite(result.depth_map[y, x]))

    def test_streamed_vectors_match_depth_peeling(self):
        from unittest.mock import patch

        from acoord._gl import _overlay

        # Cross both a mesh construction block and a GPU upload boundary.
        x, y = np.indices((33, 33)).reshape(2, -1)
        p = np.column_stack((x, y, np.zeros_like(x)))
        v = np.column_stack((np.cos(x), np.sin(y), np.ones_like(x)))
        scene = load(Atoms("He", positions=[[16, 16, 0.5]]))
        scene.add_vectors(p, v, scale=0.6, radius=0.12, colors=(v + 1) / 2)
        opts = {"size": (224, 180), "rotate": (25, 10, 5), "ss": 1, "preset": "vesta"}
        actual = render(scene, **opts)
        passes = []

        def capture(*args, **kw):
            _overlay(*args, capture=lambda *_: passes.append(1), **kw)

        with patch("acoord.renderer._overlay", capture):
            reference = render(scene, **opts)
        self.assertGreater(len(passes), 1)
        assert_same_render(actual, reference)
