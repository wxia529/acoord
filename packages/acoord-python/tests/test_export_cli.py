"""CLI export options and the files actually written by the renderer."""

import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np
from ase import Atoms
from ase.io import write
from PIL import Image
from render_checks import assert_same_depth

from acoord import Camera
from acoord.cli import main


def run_cli(*args):
    output = io.StringIO()
    with patch("sys.argv", ["acoord", *map(str, args)]), redirect_stdout(output):
        main()
    return output.getvalue()


class ExportCLI(unittest.TestCase):
    def assert_cli_error(self, reason, *args):
        error = io.StringIO()
        with redirect_stderr(error), self.assertRaises(SystemExit) as exc:
            run_cli(*args)
        self.assertEqual(exc.exception.code, 2)
        self.assertIn(reason, error.getvalue().splitlines()[-1])

    def test_invalid_combinations_before_reading_input(self):
        for options, reason in [
            ("--frames frames --video out.gif", "--frames"),
            ("--frames frames --fps 5", "--fps"),
            ("--video out.gif --ffmpeg ffmpeg", "--ffmpeg"),
            ("--video out.gif --fps 0", "fps"),
            ("--video out.gif --volume", "--video"),
            ("--video out.gif --list-atoms", "--video"),
            ("--frames frames --atom-id-map ids.npy", "--atom-id-map"),
            ("--atom-id-map ids.npy", "--atom-id-map"),
            ("--volume -o out.png --atom-id-map ids.npy", "--atom-id-map"),
            ("-o out.png --atom-id-map ids.png", ".npy"),
            ("--depth-map depth.npy", "--depth-map"),
            ("--video test.gif --depth-map depth.npy", "--depth-map"),
            ("--miller 1 0 0 -o out.png --depth-map depth.npy", "--depth-map"),
            ("-o out.png --depth-map depth.csv", ".npy"),
            ("-o out.png --depth-map ids.npy --atom-id-map ./ids.npy", "separate"),
            ("-o out.png --depth-map a.npy --potential a.npy", "separate"),
            ("-o out.png --max-map-bytes 0", "--max-map-bytes"),
            ("-o out.png --depth-map a.npy --max-map-bytes -1", "--max-map-bytes"),
        ]:
            with self.subTest(options=options):
                self.assert_cli_error(reason, "missing.xyz", *options.split())

    def test_combined_budget_checked_before_render(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            path = folder / "input.xyz"
            write(path, Atoms("He"))
            png, ids, depth = folder / "out.png", folder / "ids.npy", folder / "depth.npy"
            args = [path, "-o", png, "--size", 64, 48, "--depth-map", depth, "--atom-id-map", ids]
            with patch("acoord.renderer.open_context", side_effect=AssertionError):
                self.assert_cli_error("bytes", *args, "--max-map-bytes", 8 * 64 * 48 - 1)
            self.assertEqual(list(folder.iterdir()), [path])

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_depth_alone_and_with_ids(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            path = folder / "input.xyz"
            write(path, Atoms("He"))
            depth = folder / "maps" / "depth.npy"
            ids, both = folder / "ids.npy", folder / "depth.NPY"
            args = [path, "-o", folder / "out.png", "--size", 81, 65, "--ss", 2]
            nbytes = 81 * 65 * 4
            run_cli(*args, "--depth-map", depth, "--max-map-bytes", nbytes)
            surface = np.load(depth, allow_pickle=False)
            self.assertEqual(surface.dtype, np.float32)
            self.assertEqual(surface.shape, (65, 81))
            self.assertTrue(np.isposinf(surface[0, 0]))
            self.assertLess(surface[32, 40], 0)
            run_cli(*args, "--atom-id-map", ids, "--depth-map", both, "--max-map-bytes", 2 * nbytes)
            assert_same_depth(surface, np.load(both, allow_pickle=False))
            np.testing.assert_array_equal(
                np.isfinite(surface), np.load(ids, allow_pickle=False) >= 0
            )

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_map_camera_listing_and_gif(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            path, png, ids, camera, gif = (
                folder / f"test.{s}" for s in ("xyz", "png", "npy", "json", "gif")
            )
            frames = [Atoms("HeNe", positions=[[0, 0, 0], [x, 1, 0]]) for x in (1, 2, 3)]
            write(path, frames)
            args = [path, "--size", 168, 112, "--ss", 1]
            listing = run_cli(
                *args, "-o", png, "--save-camera", camera, "--atom-id-map", ids, "--list-atoms"
            )
            self.assertIn("0 0 He", listing)
            self.assertIn("1 1 Ne", listing)
            projection = Camera(**json.loads(camera.read_text()))
            pixels = np.load(ids, allow_pickle=False)
            self.assertEqual(pixels.dtype, np.int32)
            self.assertEqual(pixels.shape, (112, 168))
            self.assertEqual(pixels[0, 0], -1)
            with Image.open(png) as image:
                self.assertEqual(image.size, projection.size)
                for row in listing.splitlines()[1:3]:
                    index, _, _, *coords = row.split()
                    x, y = projection.project(np.array(coords[:3], float)).astype(int)
                    self.assertEqual(pixels[y, x], int(index))
                    self.assertNotEqual(image.getpixel((x, y)), (255, 255, 255))
            run_cli(*args, "--video", gif, "--fps", 5, "--step", 2)
            with Image.open(gif) as animation:
                self.assertEqual(animation.n_frames, 2)
                self.assertEqual(animation.size, (168, 112))
                for n in range(2):
                    animation.seek(n)
                    self.assertEqual(animation.info["duration"], 200)
