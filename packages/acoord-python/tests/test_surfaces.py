"""Surface edits, coordinate conventions and snapshot compatibility."""

import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from ase import Atoms
from render_checks import assert_render_changed, assert_same_render

from acoord import (
    Grid,
    Style,
    Surface,
    load,
    phase_colors,
    read_grids,
    render,
    write_grid,
)
from acoord._views import _prepare

GPU = unittest.skipUnless(
    os.getenv("ACOORD_RENDER_TESTS") == "1", "requires VTK and OpenGL"
)
STEPS = np.array([[1, 0.3, 0], [0, 1, 0.1], [0.2, 0, 1]])
K = (0.25, 0, 0)


def triangle():
    return (
        np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0.0]], float),
        np.tile([0.0, 0.0, 1.0], (3, 1)),
        [[0, 1, 2]],
        np.eye(3),
    )


def opacities(scene, **kwargs):
    return [params["opacity"] for _, params in _prepare(scene, **kwargs)[-1]]


class SurfaceTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "scene.json"

    def test_atomic_edits_and_snapshot_errors(self):
        s = load(Atoms("H"))
        p, n, f, c = triangle()
        s.surfaces = [(p, n, f, c)]
        p[0, 0] = 3
        self.assertEqual(s.surfaces[0][0][0, 0], 0)
        original = s.surfaces[0]
        for field, bad in [
            ("vertices", (p[:, :2], n, f, c)),
            ("normals", (p, np.full_like(n, np.inf), f, c)),
            ("faces", (p, n, [[0, 1, 3]], c)),
            ("faces", (p, n, [[0, 1, 1.5]], c)),
            ("colors", (p, n, f, c * 2)),
        ]:
            with self.assertRaisesRegex(ValueError, f"Surface 0: .*{field}"):
                s.surfaces[0] = bad
            with self.assertRaisesRegex(ValueError, f"Surface 1: .*{field}"):
                s.surfaces = [triangle(), bad]
            self.assertIs(s.surfaces[0], original)
            self.assertEqual(len(s.surfaces), 1)
        s.save(self.path)
        for field, bad, message in [
            ("color", [-1, 0, 0], "colors"),
            ("faces", "!", "faces"),
        ]:
            doc = json.loads(self.path.read_text())
            doc["surfaces"][0][field] = bad
            self.path.write_text(json.dumps(doc))
            with self.assertRaisesRegex(ValueError, f"Surface 0: .*{message}"):
                load(self.path)
            s.save(self.path)

    @GPU
    def test_manual_surface_without_full_cell(self):
        for rank in range(3):
            pbc = np.arange(3) < rank
            s = load(Atoms("H", cell=np.diag(4 * pbc), pbc=pbc))
            s.surfaces.append(triangle())
            s.save(self.path)
            other = load(self.path)
            self.assertEqual(other.cell_rank, rank)
            assert_same_render(
                render(s, size=(128, 128)), render(other, size=(128, 128))
            )

    @GPU
    def test_signed_repeats_and_independent_presets(self):
        g = Grid(
            np.broadcast_to([-1.0, 0.0, 1.0], (3, 3, 3)),
            STEPS,
            periodic=(True, False, False),
        )
        s = load(g, iso=0.5, repeat=(2, 1, 1))
        self.assertIs(s.surfaces[0][2], s.surfaces[2][2])
        a, b = s.with_preset("vesta"), s.with_preset("jmol")
        for i in range(3):
            self.assertIs(a.surfaces[0][i], s.surfaces[0][i])
            self.assertFalse(a.surfaces[0][i].flags.writeable)
        del a.surfaces[2:]
        a.surfaces.append(triangle())
        a.surfaces[0] = (*a.surfaces[0][:3], (0.2, 0.4, 0.6))
        a.configure(preset="acoord")
        self.assertEqual(a.mesh_signs, ["positive", "negative", None])
        self.assertEqual(a.surface_signs, [None, "negative", None])
        self.assertEqual(a.surfaces[0][3], (0.2, 0.4, 0.6))
        self.assertEqual(a.surfaces[1][3], s.surfaces[1][3])
        self.assertNotEqual(a.surfaces[1][3], b.surfaces[1][3])
        for source in (s, b):
            self.assertEqual(source.surface_signs, ["positive", "negative"] * 2)
            self.assertNotEqual(source.surfaces[0][3], a.surfaces[0][3])
        a.save(self.path)
        restored = load(self.path)
        self.assertEqual(restored.mesh_signs, a.mesh_signs)
        assert_same_render(
            render(a, size=(128, 128)), render(restored, size=(128, 128))
        )

    @GPU
    def test_mixed_phase_defaults_and_legacy_metadata(self):
        s = load(
            Grid(np.broadcast_to([0.0, 1.0], (2, 2, 2)), STEPS), iso=0.5, phase=True
        )
        s.save(self.path)
        doc = json.loads(self.path.read_text())
        for key in ("phase", "palette"):
            del doc["surfaces"][0][key]
        self.path.write_text(json.dumps(doc))
        a = load(self.path).with_preset("acoord")
        a.surfaces = [(*a.surfaces[0][:3], (1, 0, 0)), triangle()]
        self.assertNotIn("palette", a.metadata["phase"])
        self.assertEqual(s.metadata["phase"]["palette"], "E3")
        a.configure(appearance=Style())
        a.save(self.path)
        a = load(self.path)
        self.assertEqual(opacities(a), [0.75, 0.4])
        style = Style()
        style.isosurface.opacity = 0.3
        style.layer(index=1, opacity=0.6)
        self.assertEqual(opacities(a, appearance=style), [0.3, 0.6])
        self.assertEqual(opacities(a, appearance=style, opacity=0.8), [0.8, 0.8])
        del a.surfaces[0]
        self.assertNotIn("phase", a.metadata)
        self.assertEqual(opacities(a), [0.4])

    @GPU
    def test_sampling_another_affine_grid(self):
        origin = np.array([4.0, -2.0, 8.0])
        g = Grid(np.broadcast_to([0.0, 1.0], (2, 2, 2)), STEPS, origin=origin)
        s = load(g, iso=0.5, sign="positive")
        p = s.absolute_positions(s.surfaces[0][0])
        axes = np.indices((9, 9, 9)).transpose(1, 2, 3, 0)
        start = origin - 1
        steps = STEPS.T / 2
        gradient = np.array([2.0, -3.0, 4.0])
        other = Grid((start + axes @ steps) @ gradient, steps, origin=start)
        np.testing.assert_allclose(
            other.sample(p), (origin + s.surfaces[0][0]) @ gradient
        )
        self.assertTrue(np.isnan(other.sample(p[0] + 100)))

    def test_bloch_window(self):
        origin = np.array([4.0, -2.0, 8.0])
        g = Grid(
            np.ones((2, 2, 2)),
            STEPS,
            origin,
            (True, False, True),
            atoms=Atoms("H", [origin]),
        )
        lo, hi = (-2, 0, 0), (8, 1, 1)
        w = g.window(lo, hi, kpoint=K)
        np.testing.assert_allclose(
            w.values[::2, 0, 0], [-1j, 1, 1j, -1, -1j, 1], atol=1e-14
        )
        np.testing.assert_allclose(w.origin, origin - g.cell[0])
        np.testing.assert_allclose(
            w.atoms.positions, origin + np.arange(-1, 5)[:, None] * g.cell[0]
        )
        xyz = w.origin + np.indices(w.values.shape).transpose(1, 2, 3, 0) @ STEPS
        np.testing.assert_allclose(w.values, g.sample(xyz, kpoint=K), atol=1e-14)
        fine = g.resample((4, 2, 2), kpoint=K)
        np.testing.assert_allclose(fine.values[3], 0.5 + 0.5j)
        np.testing.assert_array_equal(g.window(lo, hi, kpoint=(0, 0, 0)).values, 1)
        with self.assertRaisesRegex(ValueError, "open axes"):
            g.window(lo, hi, kpoint=(0, 1, 0))
        np.testing.assert_array_equal(g.values, 1)

    @GPU
    def test_window_agrees_with_repeated_phase(self):
        g = Grid(
            np.broadcast_to([0.0, 1.0], (2, 2, 2)), STEPS, periodic=(True, False, False)
        )
        s = load(g, phase=True, iso=0.5, repeat=(2, 1, 1), kpoint=K)
        w = g.window((0, 0, 0), (4, 1, 1), kpoint=K)
        for points, _, _, rgb in s.surfaces:
            samples = w.sample(s.absolute_positions(points))
            np.testing.assert_allclose(rgb, phase_colors(np.angle(samples)), atol=1e-7)

    def test_external_mesh_winding_validation_and_isolation(self):
        s = load(Atoms("H"))
        p, n, f, c = triangle()
        m = s.add_surface(p, f, colors=c, opacity=0.2)
        self.assertIsInstance(m, Surface)
        self.assertIs(m, s.surfaces[0])
        np.testing.assert_equal(m.normals, n)
        self.assertEqual((m.iso, m.image, m.sign), (None, None, None))
        other = s.with_preset("jmol")
        m.set_colors((0, 1, 0))
        self.assertIs(m.vertices, other.surfaces[0].vertices)
        np.testing.assert_equal(other.surfaces[0].colors, c)
        for bad in [c[:2], c * 2, [0, np.nan, 1]]:
            with self.assertRaisesRegex(ValueError, "colors"):
                m.set_colors(bad)
            self.assertEqual(m.colors, (0, 1, 0))
        for args in [
            {"faces": [[0, 0, 2]]},
            {"faces": [[0, 1, 3]]},
            {"faces": f, "opacity": 1.1},
            {"faces": f, "space": "invalid"},
            {"faces": f, "normals": n * 0},
        ]:
            with self.assertRaises(ValueError):
                s.add_surface(p, colors=c, **args)
        self.assertEqual(len(s.surfaces), 1)
        m2 = s.add_surface(p, [[0, 2, 1]], colors=c)
        np.testing.assert_equal(m2.normals, -n)
        s.save(self.path)
        restored = load(self.path)
        self.assertEqual(opacities(restored), [0.2, 0.4])
        self.assertEqual(restored.surfaces[0].colors, (0, 1, 0))

    @GPU
    def test_legacy_and_external_render_match(self):
        p, n, f, c = triangle()
        s = load(Atoms("H"))
        s.surfaces = [(p, n, f, c)]
        other = load(Atoms("H"))
        other.add_surface(p, f, colors=c)
        assert_same_render(render(s, size=(180, 140)), render(other, size=(180, 140)))

    @GPU
    def test_absolute_surface_and_potential(self):
        g = Grid(np.broadcast_to([0.0, 1.0], (2, 2, 2)), STEPS, origin=(2, 1, 3))
        start = g.origin - 1
        step = STEPS.T / 2
        coords = start + np.indices((9, 9, 9)).transpose(1, 2, 3, 0) @ step
        field = Grid(coords[..., 0] - 2, step, origin=start)
        scene = load(g, iso=0.5, potential=field)
        m = scene.surfaces[0]
        points = g.origin + m.vertices
        np.testing.assert_allclose(m.sample(field), points[:, 0] - 2, atol=1e-13)
        self.assertEqual((m.iso, m.image, m.sign), (0.5, (0, 0, 0), "positive"))
        added = scene.add_surface(
            points, m.faces, normals=m.normals, space="absolute", colors=m.colors
        )
        np.testing.assert_allclose(added.vertices, m.vertices, atol=1e-13)
        far = Grid(field.values, step, origin=start + 10)
        self.assertTrue(np.isnan(added.sample(far)).all())
        with self.assertRaisesRegex(ValueError, "cover"):
            load(g, iso=0.5, potential=far)
        path = self.path.with_suffix(".cube")
        write_grid(path, field)
        saved = next(iter(read_grids(path).values()))
        from_file = load(g, iso=0.5, potential=path)
        from_grid = load(g, iso=0.5, potential=saved)
        np.testing.assert_equal(
            from_file.surfaces[0].colors, from_grid.surfaces[0].colors
        )
        assert_same_render(
            render(from_file, size=(160, 120)), render(from_grid, size=(160, 120))
        )

    @GPU
    def test_custom_phase_and_sampling(self):
        g = Grid(
            np.broadcast_to([0.0, -1.0], (2, 2, 2)),
            STEPS,
            origin=(1, 2, 3),
            periodic=(True, False, False),
        )

        def cmap(angles):
            self.assertEqual(angles.ndim, 1)
            self.assertTrue(((angles >= -np.pi) & (angles < np.pi)).all())
            return np.repeat(((angles + np.pi) / (2 * np.pi))[:, None], 3, axis=1)

        options = {
            "phase": True,
            "phase_cmap": cmap,
            "iso": [0.25, 0.75],
            "repeat": (2, 1, 1),
            "kpoint": K,
        }
        scene = load(g, **options)
        self.assertNotIn("palette", scene.metadata["phase"])
        self.assertEqual(opacities(scene), [0.75] * 4)
        for i, m in enumerate(scene.surfaces):
            self.assertEqual(m.iso, options["iso"][i // 2])
            self.assertEqual(m.image, (i % 2, 0, 0))
            # A vertex on the right seam already belongs to the next cell.
            offsets = np.floor(
                (m.vertices @ np.linalg.inv(g.cell))[:, 0] + 1e-9
            ).astype(int)
            np.testing.assert_allclose(
                m.colors, np.repeat(offsets[:, None] * 0.25, 3, axis=1), atol=1e-14
            )
            np.testing.assert_allclose(
                m.sample(g, kpoint=K), -m.iso * 1j**offsets, atol=1e-14
            )
        scene.save(self.path)
        restored = load(self.path)
        self.assertEqual(restored.surfaces[3].image, (1, 0, 0))
        self.assertEqual(restored.surfaces[3].iso, 0.75)
        assert_same_render(
            render(g, size=(160, 120), **options), render(restored, size=(160, 120))
        )
        for invalid in [
            1,
            lambda a: [1, 0, 0],
            lambda a: np.full((len(a), 3), np.nan),
            lambda a: cmap(a) + 2,
        ]:
            with self.assertRaisesRegex(ValueError, "phase_cmap"):
                load(g, phase=True, phase_cmap=invalid, iso=0.5)
        with self.assertRaisesRegex(ValueError, "phase_cmap"):
            load(g, phase_cmap=cmap, iso=0.5)

    @GPU
    def test_recolor_reuses_mesh_and_camera(self):
        from unittest.mock import patch

        from acoord.phase import contours

        wave = Grid(np.broadcast_to([0.0, 1j], (3, 3, 2)), STEPS)
        field = Grid(np.indices((3, 3, 2))[0] / 2, STEPS)
        with patch("acoord.phase.contours", wraps=contours) as extract:
            scene = load(wave, phase=True, iso=0.5)
            m = scene.surfaces[0]
            geometry = m[:3]
            frame = render(scene, size=(160, 120), return_result=True)
            angles = np.angle(m.sample(wave))
            m.set_colors(phase_colors(angles + np.pi))
            second = render(scene, camera=frame.camera)
            values = m.sample(field)
            m.set_colors(np.column_stack((values, 1 - values, values)))
            third = render(scene, camera=frame.camera)
            self.assertEqual(extract.call_count, 1)
            for old, new in zip(geometry, m[:3]):
                self.assertIs(old, new)
            self.assertNotIn("palette", scene.metadata["phase"])
            assert_render_changed(frame.image, second)
            assert_render_changed(second, third)
            scene.save(self.path)
            assert_same_render(third, render(load(self.path), camera=frame.camera))
