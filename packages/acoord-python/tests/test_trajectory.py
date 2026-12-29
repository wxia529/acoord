"""Streamed trajectories, camera selection and private GL lifetime."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
from ase import Atoms
from ase.build import molecule
from ase.io import write
from io_checks import run_cli
from PIL import Image
from render_checks import assert_same_render

from acoord import Camera, Grid, iter_frames, load, render, render_frames, render_many
from acoord.backend import open_context


def atom(x, length=10):
    return Atoms("He", positions=[[x, 3, 5]], cell=[length, 10, 10], pbc=True)


class FrameGeometry(unittest.TestCase):
    def test_input_wrapped_and_unwrap(self):
        frames = [atom(9.8), atom(10.2)]
        for mode, expected in (("input", 10.2), ("wrapped", 0.2), ("unwrap", 10.2)):
            _, scene = list(iter_frames(frames, coordinates=mode))[-1]
            self.assertAlmostEqual(scene.positions[0, 0], expected)
            self.assertAlmostEqual(scene.source_positions[0, 0], 10.2)
        # Even excluded frames must advance the unwrapping state.
        selected = list(
            iter_frames([atom(9), atom(2), atom(5), atom(8)], step=3, coordinates="unwrap")
        )
        self.assertEqual([i for i, _ in selected], [0, 3])
        self.assertAlmostEqual(selected[-1][1].positions[0, 0], 18)
        self.assertAlmostEqual(selected[-1][1].source_positions[0, 0], 8)
        # Fractional reference follows the changing cell.
        _, end = list(iter_frames([atom(9.8), atom(0.4, 20)], coordinates="unwrap"))[-1]
        self.assertAlmostEqual(end.positions[0, 0], 20.4)
        with self.assertWarnsRegex(UserWarning, "half a cell"):
            list(iter_frames([atom(1), atom(6)], coordinates="unwrap"))

    def test_source_ids_follow_reordered_atoms(self):
        first = atom(9) + atom(3)
        first.new_array("id", np.array([12, 34]))
        second = first[[1, 0]]
        second.positions[:, 0] = [4, 1]
        _, end = list(iter_frames([first, second], coordinates="unwrap"))[-1]
        np.testing.assert_allclose(end.positions[:, 0], [4, 11])
        np.testing.assert_allclose(second.positions[:, 0], [4, 1])
        self.assertEqual(end.select(source_id=12).tolist(), [1])
        second.arrays["id"][:] = [12, 12]
        with self.assertRaisesRegex(ValueError, "Frame 1.*unique"):
            list(iter_frames([first, second]))
        for invalid in [Atoms("H"), Atoms("He2"), Atoms("He", positions=[[np.nan, 0, 0]])]:
            with self.assertRaisesRegex(ValueError, "Frame 1"):
                list(iter_frames([Atoms("He"), invalid]))

    def test_open_axis_not_wrapped(self):
        a = atom(9.9)
        b = atom(0.1)
        a.pbc = b.pbc = [True, True, False]
        b.positions[0, 2] = 16.0
        _, s = list(iter_frames([a, b], coordinates="unwrap"))[-1]
        np.testing.assert_allclose(s.positions[0], [10.1, 3, 16])

    def test_real_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            for name in ("atoms.xyz", "atoms.extxyz", "atoms.traj", "XDATCAR"):
                path = Path(tmp) / name
                write(path, [atom(9), atom(0.5), atom(2)])
                frames = list(iter_frames(path, start=1, step=2, coordinates="unwrap"))
                self.assertEqual(len(frames), 1)
                self.assertEqual(frames[0][0], 1)
                self.assertAlmostEqual(frames[0][1].positions[0, 0], 10.5)
                self.assertAlmostEqual(load(path).positions[0, 0], 2.0)
            path = Path(tmp) / "XDATCAR"
            lines = path.read_text().splitlines()
            path.write_text(
                "\n".join(lines[:9] + ["Direct configuration= 2", "0.05 0.3 0.5"]) + "\n"
            )
            self.assertEqual(len(list(iter_frames(path))), 2)
            path = Path(tmp) / "broken.xyz"
            path.write_text("1\ncomment\nHe 0 0 0\n2\ncomment\nH 0 0 0\n")
            with self.assertRaisesRegex(ValueError, "Frame 1.*Truncated"):
                list(iter_frames(path))

    def test_lazy_and_slice_validation(self):
        def source():
            yield atom(1)
            raise AssertionError("read beyond stop")

        self.assertEqual(len(list(iter_frames(source, stop=1))), 1)
        for opts in (
            {"step": 0},
            {"step": -1},
            {"stop": -1},
            {"start": True},
            {"coordinates": "auto"},
        ):
            with self.assertRaises(ValueError):
                list(iter_frames(source, **opts))
        with self.assertRaisesRegex(ValueError, "repeatable"):
            list(render_many(source(), camera="shared"))
        with self.assertRaisesRegex(ValueError, "empty"):
            list(render_many([], camera="locked"))


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL and VTK")
class FrameImages(unittest.TestCase):
    def setUp(self):
        self.opts = {"size": (96, 80), "ss": 1, "axes": False}

    def test_one_shot_and_two_pass(self):
        frames = [atom(x) for x in (1.0, 3.0, 6.0)]
        opts = dict(**self.opts, cell=False, return_result=True, camera="locked")
        with self.assertWarnsRegex(UserWarning, "Frame 1"):
            first = list(render_many(iter(frames), **opts))
        self.assertEqual(first[0].camera, first[-1].camera)
        self.assertTrue(first[-1].clipped)
        factory = Mock(side_effect=lambda: iter(frames))
        all_frames = list(render_many(factory, **opts))
        self.assertEqual(factory.call_count, 2)
        self.assertFalse(any(f.clipped for f in all_frames))
        self.assertEqual(all_frames[0].camera, all_frames[-1].camera)

    def test_output_and_failures(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            frames = [atom(i / 100 + 1) for i in range(16)]
            options = {**self.opts, "ss": 2, "transparent": True}
            self.assertEqual(
                render_frames(frames, path, start=0, stop=15, step=5, **options), 3
            )
            self.assertEqual(
                sorted(p.name for p in path.iterdir()),
                ["frame_0000.png", "frame_0005.png", "frame_0010.png"],
            )
            for filename in path.glob("*.png"):
                with Image.open(filename) as png:
                    self.assertEqual(png.mode, "RGBA")
                    self.assertEqual(png.getpixel((0, 0))[3], 0)
            with self.assertRaises(FileExistsError):
                render_frames(frames, path, stop=1, **self.opts)
            with self.assertRaisesRegex(ValueError, "Frame 1"):
                render_frames(iter([frames[0], Atoms("H")]), path / "broken", **self.opts)
            with Image.open(path / "broken/frame_0000.png") as im:
                im.verify()

    def test_cli_camera_and_frames(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            source = path / "water.xyz"
            camera = path / "camera.json"
            write(source, [molecule("H2O")] * 3)
            run_cli(
                source,
                "--size",
                128,
                80,
                "--ss",
                1,
                "--save-camera",
                camera,
                "-o",
                path / "last.png",
            )
            self.assertEqual(Camera(**json.loads(camera.read_text())).size, (128, 80))
            run_cli(
                source,
                "--ss",
                1,
                "--load-camera",
                camera,
                "--frames",
                path,
                "--start",
                1,
                "--step",
                2,
            )
            with (
                Image.open(path / "last.png") as last,
                Image.open(path / "frame_0001.png") as first,
            ):
                assert_same_render(last, first)
            self.assertEqual(len(list(path.glob("frame_*"))), 1)

    def test_batch_isolation_and_release(self):
        x, y, z = np.mgrid[-1:1:8j, -1:1:8j, -1:1:8j]
        field = Grid(x * x + y * y + z * z, np.eye(3) * 0.2)
        s = load(field, iso=0.4)
        water = load(molecule("H2O"))
        scenes = [water, s, load(atom(3), preset="jmol")]
        expected = [render(scene, **self.opts) for scene in scenes]
        # Revisit the first two scenes after a preset switch using the same references.
        scenes.extend(scenes[:2])
        expected.extend(expected[:2])
        contexts = []

        def create(backend):
            ctx = open_context(backend)
            ctx.release = Mock(wraps=ctx.release)
            contexts.append(ctx)
            return ctx

        with patch("acoord.renderer.open_context", side_effect=create):
            for image, reference in zip(render_many(scenes, **self.opts), expected, strict=True):
                assert_same_render(image, reference)
            self.assertEqual(len(contexts), 1)
            batch = render_many(scenes, **self.opts)
            next(batch)
            batch.close()
            with (
                tempfile.TemporaryDirectory() as tmp,
                patch.object(Image.Image, "save", side_effect=OSError("disk full")),
            ):
                with self.assertRaisesRegex(OSError, "disk full"):
                    render_frames([atom(1)], tmp, **self.opts)
                self.assertFalse(list(Path(tmp).iterdir()))
            with self.assertRaisesRegex(ValueError, "Frame 1"):
                render_many_bad = iter_frames([atom(1), Atoms("O")])
                list(render_many((s for _, s in render_many_bad), **self.opts))
            self.assertEqual(len(contexts), 4)
            for ctx in contexts:
                ctx.release.assert_called_once()
            assert_same_render(render(water, **self.opts), expected[0])
