"""CLI image formats, print resolution and preflight before I/O."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from io_checks import assert_cli_error, run_cli
from PIL import Image
from render_checks import assert_same_render

from acoord import Grid, load, write_grid


class ImageFormatsCLI(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.source = self.folder / "tiny.xyz"
        self.source.write_text("1\n\nHe 0 0 0\n")

    def test_preflight_before_reading(self):
        for args, expected in (
            ("-o out.jpg", ".pdf"),
            ("-o out.tiff --dpi 0", "--dpi"),
            ("--frames images --dpi -5", "--dpi"),
            ("--save-scene out.json --dpi nan", "--dpi"),
            ("--miller 0 0 1 -o out.pdf --dpi inf", "--dpi"),
            ("--video out.gif --dpi 300", "--dpi"),
            ("--convert new.dx --dpi 72", "--dpi"),
            ("--list-atoms --dpi 72", "--dpi"),
            ("-o out.tif --frame-format pdf", "--frame-format"),
            ("--video out.gif --frame-format tiff", "--frame-format"),
            ("--frames images --frame-format gif", "--frame-format"),
        ):
            with self.subTest(args=args):
                assert_cli_error(self, expected, self.folder / "missing.xyz", *args.split())

    def test_scene_only_and_grid_forwarding(self):
        scene = self.folder / "scene.json"
        for options, dpi in (((), 600), (("--dpi", 304.5), 304.5)):
            with (
                self.subTest(options=options),
                patch("acoord.cli.render", side_effect=AssertionError),
            ):
                run_cli(self.source, *options, "--save-scene", scene)
                restored = load(scene)
                self.assertEqual(restored.symbols, ["He"])
                self.assertEqual(restored.view.dpi, dpi)
        grid = self.folder / "grid.dx"
        write_grid(grid, Grid(np.arange(27).reshape(3, 3, 3), np.eye(3)))
        pdf, tif = self.folder / "slice.PDF", self.folder / "volume.TiF"
        with (
            patch.object(Grid, "plot_slice") as plot,
            patch.object(Grid, "render_volume") as volume,
        ):
            run_cli(grid, "--miller", 1, 0, 0, "-o", pdf, "--dpi", 240)
            run_cli(grid, "--volume", "-o", tif, "--dpi", 320)
        plot.assert_called_once_with(pdf, [1, 0, 0], 0.0, levels=None, dpi=240)
        volume.assert_called_once_with(tif, dpi=320)

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_replay_and_camera_preserve_image_size(self):
        scene, camera = self.folder / "scene.json", self.folder / "camera.json"
        png, tiff, pdf = (self.folder / f"img.{ext}" for ext in ("PNG", "TiFf", "PDF"))
        hits = self.folder / "ids.npy"
        run_cli(
            self.source,
            "-o",
            png,
            "--save-scene",
            scene,
            "--save-camera",
            camera,
            "--size",
            112,
            80,
            "--ss",
            1,
            "--transparent",
            "--dpi",
            304.5,
        )
        run_cli(scene, "-o", tiff)
        run_cli(scene, "-o", pdf, "--load-camera", camera, "--dpi", 144, "--atom-id-map", hits)
        with Image.open(png) as left, Image.open(tiff) as right:
            self.assertEqual(left.size, (112, 80))
            self.assertEqual(right.mode, "RGBA")
            assert_same_render(left, right)
            for image in (left, right):
                dpi = np.asarray(image.info["dpi"], dtype=float)
                np.testing.assert_allclose(dpi, [304.5] * 2, atol=0.02)
        self.assertTrue(pdf.read_bytes().startswith(b"%PDF-"))
        self.assertEqual(np.load(hits, allow_pickle=False).shape, (80, 112))

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_frame_output(self):
        frames = self.folder / "frames"
        args = [self.source, "--frames", frames, "--dpi", 150, "--size", 92, 72, "--ss", 1]
        run_cli(*args, "--frame-format", "TIF")
        run_cli(*args, "--frame-format", "pdf")
        with Image.open(frames / "frame_0000.tif") as image:
            self.assertEqual(image.size, (92, 72))
            self.assertEqual(tuple(map(float, image.info["dpi"])), (150, 150))
        self.assertTrue((frames / "frame_0000.pdf").read_bytes().startswith(b"%PDF-"))
