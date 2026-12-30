"""E3 phase geometry, Bloch boundaries and the native rendering path."""

import os
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from io_checks import assert_cli_error, run_cli
from PIL import Image
from render_checks import assert_render_changed

from acoord import Grid, Style, load, phase_colors, read_grids, render, write_grid
from acoord._views import _prepare
from acoord.renderer import save_image


class PhaseTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.field = Grid(
            np.broadcast_to(np.array([1, 2, 3]) * (1 + 1j), (3, 3, 3)),
            [[1, 0.1, 0], [0, 1, 0], [0, 0.2, 1]],
            origin=(4, -1, 2),
            periodic=(True, False, False),
        )

    def test_e3_anchors_and_wrap(self):
        angles = np.pi * np.array([-1, -0.5, 0, 0.5, 1])
        rgb = np.frombuffer(bytes.fromhex("65d1a1 f59971 ae80ee 57b3e0 65d1a1"), np.uint8)
        np.testing.assert_allclose(phase_colors(angles), rgb.reshape(-1, 3) / 255)
        np.testing.assert_allclose(phase_colors(angles + 2 * np.pi), phase_colors(angles))
        np.testing.assert_allclose(phase_colors(-np.pi + 1e-8), phase_colors(np.pi - 1e-8))
        for bad in (1j, np.nan, np.inf):
            with self.assertRaises(ValueError):
                phase_colors(bad)

    def test_bloch_interpolation_on_skew_grid(self):
        g = self.field
        k = (0.25, 0, 0)
        # At the last half-step, the far corner already belongs to the next cell.
        p = g.origin + 2.5 * g.steps[0]
        np.testing.assert_allclose(g.sample(p, kpoint=k), (1 + 1j) * (1 + 1j) / 2)
        np.testing.assert_allclose(g.sample(p - g.cell[0], kpoint=k), 1)
        np.testing.assert_allclose(g.sample(p), 1 + 1j)
        self.assertTrue(np.isnan(g.sample(p - g.steps[1], kpoint=k)))
        new = g.resample((6, 3, 3), kpoint=k)
        np.testing.assert_allclose(new.values[::2], g.values)
        np.testing.assert_allclose(new.values[-1, 0, 0], 1j)
        for invalid in ((0, 1, 0), (0, 0), (np.nan, 0, 0)):
            with self.assertRaisesRegex(ValueError, "kpoint"):
                load(g, phase=True, iso=2, kpoint=invalid)

    def test_reject_unsafe_or_incompatible_fields(self):
        g = self.field
        re = replace(g, values=g.values.real)
        with self.assertRaisesRegex(ValueError, "grids|geometry"):
            load(re, phase=True, imag=replace(re, origin=(0, 0, 0)), iso=1)
        with self.assertRaisesRegex(ValueError, "complex"):
            load(g, phase=True, imag=re, iso=1)
        with self.assertRaisesRegex(ValueError, "phase"):
            load(g, iso=1)
        for options in ({"sign": "both"}, {"colors": {}}, {"potential": g}, {"unit": "bohr"}):
            with self.assertRaisesRegex(ValueError, "phase"):
                load(g, phase=True, iso=1, **options)
        path = self.root / "real.cube"
        with self.assertRaisesRegex(ValueError, "complex"):
            write_grid(path, g)
        self.assertFalse(path.exists())

    def test_cli_preflight(self):
        out = self.root / "phase.png"
        args = [self.root / "missing.cube", "-o", out]
        for options, reason in [
            ("--phase", "--iso"),
            ("--iso 1 --imag other.cube", "--phase"),
            ("--phase --iso 1 --colors {}", "--colors"),
            ("--phase --iso 1 --potential other.cube", "--potential"),
            ("--phase --iso 1 --sign positive", "--sign"),
            ("--phase --volume", "--phase"),
            ("--kpoint 0 0 0 --iso 1", "--phase"),
        ]:
            with self.subTest(options=options):
                assert_cli_error(self, reason, *args, *options.split())
        assert_cli_error(self, "separate", *args, "--phase", "--iso", 1, "--imag", out)
        self.assertFalse(out.exists())

    def test_complex_hdf5(self):
        try:
            import h5py  # noqa: F401
        except ImportError:
            self.skipTest("Missing h5py")
        path = self.root / "complex.h5"
        write_grid(path, self.field)
        grid = read_grids(path)["data"]
        np.testing.assert_array_equal(grid.values, self.field.values)
        np.testing.assert_array_equal(grid.periodic, self.field.periodic)


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires VTK and OpenGL")
class PhaseRendering(unittest.TestCase):
    def test_sample_complex_before_angle(self):
        # Midpoint of -1+i and -3-i lies on the negative real axis.
        field = Grid(np.broadcast_to([-1 + 1j, -3 - 1j], (3, 3, 2)), np.eye(3))
        level = (np.sqrt(2) + np.sqrt(10)) / 2
        scene = load(field, phase=True, iso=level)
        points, _, _, colors = scene.surfaces[0]
        np.testing.assert_allclose(points[:, 2], 0.5, atol=1e-6)
        np.testing.assert_allclose(
            colors, np.tile(phase_colors(np.pi), (len(points), 1)), atol=1e-6
        )
        # A real orbital has phases zero and π on opposite sides of the node.
        field = Grid(np.broadcast_to([-1, 0, 1], (2, 2, 3)), np.eye(3))
        points, _, _, colors = load(field, phase=True, iso=0.5).surfaces[0]
        np.testing.assert_allclose(colors, phase_colors(np.where(points[:, 2] < 1, np.pi, 0)))

    def test_repeated_mesh_and_bloch_seam(self):
        values = np.broadcast_to([0.0, 1.0], (3, 3, 2)).copy()
        values[1:, :, 1] = 1.5  # Nonzero one-sided gradients at the x seam.
        field = Grid(
            values,
            np.eye(3),
            origin=(1, 2, 3),
            periodic=(True, False, False),
        )
        scene = load(field, phase=True, iso=[0.25, 0.75], repeat=(2, 1, 1), kpoint=(0.25, 0, 0))
        self.assertEqual(len(scene.surfaces), 4)
        for i, level in enumerate((0.25, 0.75)):
            p, normals, _, rgb = scene.surfaces[i * 2]
            q, other, _, next_rgb = scene.surfaces[i * 2 + 1]
            left, right = p[:, 0] == 0, p[:, 0] == 3
            np.testing.assert_allclose(p[left, 2], level)
            np.testing.assert_allclose(q, p + field.cell[0])
            np.testing.assert_allclose(normals[right], other[left])
            np.testing.assert_allclose(rgb[right], next_rgb[left])
            np.testing.assert_allclose(next_rgb[left][0], phase_colors(np.pi / 2))

    def test_cli_pair_style_and_snapshot(self):
        x, y, z = np.ogrid[-2:2:24j, -2:2:24j, -2:2:24j]
        psi = (x + 1j * y) * np.exp(-(x * x + y * y + z * z))
        g = Grid(psi, np.eye(3) * 0.2)
        opts = {"size": (144, 112), "ss": 1, "axes": False, "cell": False}
        with TemporaryDirectory() as folder:
            re, im, out, saved = [Path(folder) / f for f in ("r.cube", "i.cube", "x.png", "x.json")]
            write_grid(re, replace(g, values=psi.real))
            write_grid(im, replace(g, values=psi.imag))
            with patch("acoord.renderer.save_image", wraps=save_image) as save:
                run_cli(
                    re,
                    "--phase",
                    "--imag",
                    im,
                    "--iso",
                    0.25,
                    "--size",
                    *opts["size"],
                    "--ss",
                    1,
                    "--no-cell",
                    "--no-axes",
                    "--save-scene",
                    saved,
                    "-o",
                    out,
                )
            with Image.open(out) as image:
                cli = np.array(image)
                np.testing.assert_array_equal(cli, save.call_args.args[0])
            scene = load(saved)
            self.assertEqual(scene.metadata["phase"]["palette"], "E3")
            # CUBE stores 15 significant digits. Check the round trip separately
            # and give every draw the same samples near the phase discontinuity.
            real = read_grids(re)["0"]
            psi_disk = real.values + 1j * read_grids(im)["0"].values
            np.testing.assert_allclose(psi_disk, psi, rtol=1e-14, atol=0)
            g = replace(real, values=psi_disk)
            direct = load(g, phase=True, iso=0.25)
            self.assertEqual(len(scene.surfaces), 1)
            for original, restored in zip(direct.surfaces[0], scene.surfaces[0], strict=True):
                np.testing.assert_array_equal(original, restored)
            native = render(g, phase=True, iso=0.25, **opts)
            self.assertEqual(scene.view, direct.view.updated(**opts))
            np.testing.assert_equal(_prepare(scene)[-1][0][1], _prepare(direct)[-1][0][1])
            replay = render(scene)
        # Compare to ordinary contours with the experiment's per-vertex colors.
        reference = load(replace(g, values=abs(g.values)), iso=0.25, sign="positive")
        p, n, ids, _ = reference.surfaces[0]
        reference.surfaces = [(p, n, ids, phase_colors(np.angle(g.sample(p))))]
        manual = render(reference, opacity=0.75, **opts)
        # Independent transparent draws can vary in shading on macOS. Require
        # identical coverage and sub-level mean error on the surface alone.
        rgb = np.asarray(native, dtype=np.int16)
        mask = np.any(rgb != 255, axis=-1)
        self.assertTrue(mask.any())
        for name, frame in (("cli", cli), ("snapshot", replay), ("manual", manual)):
            with self.subTest(frame=name):
                other = np.asarray(frame)
                np.testing.assert_array_equal(mask, np.any(other != 255, axis=-1))
                delta = np.abs(rgb[mask] - other[mask])
                self.assertLess(delta.mean(), 0.25)
                self.assertLessEqual(delta.max(), 32)
        assert_render_changed(native, render(reference, **opts))
        for preset in ("acoord", "vesta", "jmol"):
            other = scene.with_preset(preset)
            _, params = _prepare(other)[-1][0]
            self.assertEqual(params["opacity"], 0.75)
            self.assertEqual(params["material"], Style(preset).resolve()["isosurface"]["material"])
            np.testing.assert_array_equal(other.surfaces[0][3], scene.surfaces[0][3])
        style = Style()
        style.isosurface.material.gloss = 0.1
        self.assertEqual(_prepare(scene, appearance=style)[-1][0][1]["opacity"], 0.75)
        style.isosurface.opacity = 0.3
        self.assertEqual(_prepare(scene, appearance=style)[-1][0][1]["opacity"], 0.3)
        style.layer(index=0, opacity=0.6)
        self.assertEqual(_prepare(scene, appearance=style)[-1][0][1]["opacity"], 0.6)
        self.assertEqual(_prepare(scene, appearance=style, opacity=0.8)[-1][0][1]["opacity"], 0.8)

    def test_multi_channel_cube(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "two.cube"
            snapshot = Path(folder) / "scene.json"
            path.write_text(
                "test\ntwo channels\n0 0 0 0 2\n2 1 0 0\n2 0 1 0\n2 0 0 1\n" + "0 0 0 1 " * 4
            )
            run_cli(
                path,
                "--phase",
                "--channel",
                0,
                "--imag-channel",
                1,
                "--resample",
                3,
                3,
                3,
                "--levels",
                0.3,
                0.6,
                "--save-scene",
                snapshot,
            )
            scene = load(snapshot)
        self.assertEqual(len(scene.surfaces), 2)
        for p, _, _, colors in scene.surfaces:
            np.testing.assert_allclose(colors, np.tile(phase_colors(np.pi / 2), (len(p), 1)))
