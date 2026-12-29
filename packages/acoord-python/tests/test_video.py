"""Streamed GIF and optional FFmpeg output from Pillow images or trajectories."""

import errno
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import weakref
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
from ase import Atoms
from PIL import Image

from acoord.trajectory import render_many
from acoord.video import encode_video, render_video


class VideoTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.gif = self.root / "frames.gif"
        self.mp4 = self.root / "odd dimensions.mp4"

    def test_streaming_gif_preserves_repeated_frames_and_timing(self):
        colors = ["blue", "blue", "red", "green"] * 30
        refs = []

        def source():
            for color in colors:
                image = Image.new("RGB", (24, 20), color)
                refs.append(weakref.ref(image))
                self.assertLessEqual(sum(ref() is not None for ref in refs), 4)
                yield image

        with patch("acoord.video.shutil.which", side_effect=AssertionError):
            self.assertEqual(encode_video(source(), self.gif, fps=12), len(colors))
        with Image.open(self.gif) as gif:
            self.assertEqual(gif.info["loop"], 0)
            self.assertEqual(gif.n_frames, len(colors))
            elapsed = 0
            for i, color in enumerate(colors):
                gif.seek(i)
                pixel = Image.new("RGB", (1, 1), color).getpixel((0, 0))
                self.assertEqual(gif.convert("RGB").getpixel((0, 0)), pixel)
                elapsed += gif.info["duration"]
                self.assertAlmostEqual(elapsed, (i + 1) * 1000 / 12, delta=5)

    def test_validation_and_missing_encoder_before_render(self):
        def source():
            raise AssertionError("Unexpected iteration")
            yield

        for fps in (True, 0, -2, float("nan"), float("inf"), 101, 0.001):
            with self.subTest(fps=fps), self.assertRaisesRegex(ValueError, "fps"):
                encode_video(source(), self.gif, fps=fps)
        with self.assertRaisesRegex(ValueError, "gif"):
            encode_video(source(), self.root / "unsupported.avi")
        with self.assertRaisesRegex(RuntimeError, "FFmpeg.*GIF.*PNG"):
            render_video(source, self.mp4, ffmpeg=self.root / "missing")
        with self.assertRaisesRegex(ValueError, "separate"):
            render_video(self.gif, self.gif, overwrite=True)
        with self.assertRaisesRegex(ValueError, "Empty"):
            encode_video([], self.gif)
        with self.assertRaisesRegex(TypeError, "Frame 0"):
            encode_video(["file.png"], self.gif)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_errors_leave_no_partial_file_and_close_iterator(self):
        closed = []

        def source():
            try:
                yield Image.new("P", (10, 10))
                yield Image.new("L", (11, 10))
            finally:
                closed.append(True)

        self.gif.write_bytes(b"original")
        with self.assertRaises(FileExistsError):
            encode_video(source(), self.gif)
        with self.assertRaisesRegex(ValueError, "Frame 1.*size"):
            encode_video(source(), self.gif, overwrite=True)
        self.assertEqual(closed, [True])
        self.assertEqual(list(self.root.iterdir()), [self.gif])
        self.assertEqual(self.gif.read_bytes(), b"original")
        self.assertEqual(encode_video([Image.new("L", (1, 1))], self.gif, overwrite=True), 1)
        with Image.open(self.gif) as image:
            self.assertEqual(image.size, (1, 1))

    def test_preflight_closes_active_iterator_without_advancing(self):
        def source():
            try:
                yield Image.new("RGB", (10, 10))
                self.fail("Preflight consumed another image")
            finally:
                closed.append(True)

        closed = []
        images = source()
        next(images)
        with self.assertRaisesRegex(RuntimeError, "FFmpeg"):
            encode_video(images, self.mp4, ffmpeg=self.root / "missing")
        self.assertEqual(closed, [True])

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "needs OpenGL")
    def test_preflight_releases_active_render_context(self):
        from acoord.backend import open_context

        context = open_context("auto")
        context.release = Mock(wraps=context.release)
        with patch("acoord.renderer.open_context", return_value=context):
            batch = render_many([Atoms("He")] * 2, size=(96, 80), ss=1)
            next(batch)
            with self.assertRaisesRegex(ValueError, "fps"):
                encode_video(batch, self.gif, fps=0)
            context.release.assert_called_once()

    def _assert_concurrent_writer_wins(self):
        def source():
            yield Image.new("RGB", (12, 12))
            self.gif.write_bytes(b"other writer")

        with self.assertRaises(FileExistsError):
            encode_video(source(), self.gif)
        self.assertEqual(self.gif.read_bytes(), b"other writer")
        self.assertEqual(list(self.root.iterdir()), [self.gif])

    def test_concurrent_writer_wins_without_overwrite(self):
        self._assert_concurrent_writer_wins()

    def test_unsupported_hard_links_and_write_failure(self):
        images = [Image.new("RGB", (10, 10))]
        with patch("acoord.video.os.link", side_effect=OSError(errno.EPERM, "no links")):
            self.assertEqual(encode_video(images, self.gif), 1)
            with Image.open(self.gif) as image:
                self.assertEqual(image.size, (10, 10))
            self.gif.unlink()
            self._assert_concurrent_writer_wins()
            self.gif.unlink()

            def fail(src, dst):
                dst.write(src.read(1))
                raise OSError("disk full")

            with (
                patch("acoord.video.shutil.copyfileobj", side_effect=fail),
                self.assertRaisesRegex(OSError, "disk full"),
            ):
                encode_video(images, self.gif)
        self.assertEqual(list(self.root.iterdir()), [])

        with (
            patch("acoord.video.os.link", side_effect=OSError(errno.EACCES, "denied")),
            self.assertRaisesRegex(PermissionError, "denied"),
        ):
            encode_video(images, self.gif)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_encoder_failures_discard_partial_output(self):
        image = Image.new("RGB", (16, 16))
        # Isolate each failure. A missing output or a nonzero exit would
        # otherwise hide a dropped pipe error.
        for failure in ("write", "close", "exit", "missing"):
            with self.subTest(failure=failure), patch("acoord.video.subprocess.Popen") as start:
                process = start.return_value
                code = 7 if failure == "exit" else 0

                def finish(failure=failure, code=code):
                    if failure != "missing":
                        Path(start.call_args.args[0][-1]).write_bytes(b"partial")
                    start.call_args.kwargs["stderr"].write(b"encoder diagnostic")
                    return code

                process.wait.side_effect = finish
                if failure in ("write", "close"):
                    getattr(process.stdin, failure).side_effect = OSError(errno.EINVAL, "pipe")
                output = self.root / f"{failure}.mp4"
                message = rf"FFmpeg failed \({code}\).*encoder diagnostic"
                with self.assertRaisesRegex(RuntimeError, message):
                    encode_video([image], output, ffmpeg=sys.executable)
                self.assertFalse(output.exists())
        self.assertEqual(list(self.root.iterdir()), [])

    def test_input_failure_propagates_and_stops_encoder(self):
        def broken_source():
            yield Image.new("RGB", (16, 16))
            raise BrokenPipeError("upstream")

        with patch("acoord.video.subprocess.Popen") as start:
            process = start.return_value
            process.poll.return_value = None
            process.stdin.closed = False
            with self.assertRaisesRegex(BrokenPipeError, "upstream"):
                encode_video(broken_source(), self.mp4, ffmpeg=sys.executable)
            process.kill.assert_called_once()
            process.wait.assert_called_once()
            process.stdin.close.assert_called_once()
        self.assertEqual(list(self.root.iterdir()), [])

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs FFmpeg")
    def test_mp4_dimensions_count_and_cleanup(self):
        codecs = subprocess.check_output(["ffmpeg", "-v", "error", "-encoders"])
        if b" libx264 " not in codecs:
            self.skipTest("needs FFmpeg with libx264")

        def interrupted():
            yield Image.new("RGB", (35, 31))
            raise KeyboardInterrupt

        with self.assertRaises(KeyboardInterrupt):
            encode_video(interrupted(), self.mp4)
        self.assertEqual(list(self.root.iterdir()), [])
        images = (Image.new("RGB", (35, 31), "red") for _ in range(6))
        self.assertEqual(encode_video(images, self.mp4, fps=7.5), 6)
        data = subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-count_frames",
                "-show_entries",
                "stream=width,height,codec_name,nb_read_frames,duration,pix_fmt",
                "-of",
                "json",
                str(self.mp4),
            ]
        )
        stream = json.loads(data)["streams"][0]
        self.assertEqual(stream["codec_name"], "h264")
        self.assertEqual(stream["pix_fmt"], "yuv420p")
        self.assertEqual((stream["width"], stream["height"]), (36, 32))
        self.assertEqual(int(stream["nb_read_frames"]), 6)
        self.assertAlmostEqual(float(stream["duration"]), 0.8)

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "needs OpenGL")
    def test_render_unwrapped_slice(self):
        atoms = [
            Atoms("He", positions=[[x, 3, 5]], cell=[10] * 3, pbc=True)
            for x in (9.8, 0, 0.2, 0.4, 0.6)
        ]
        count = render_video(
            atoms,
            self.gif,
            step=2,
            coordinates="unwrap",
            size=(96, 80),
            axes=False,
            cell=False,
            ss=1,
            background="#ffffff",
        )
        self.assertEqual(count, 3)
        centers = []
        with Image.open(self.gif) as image:
            self.assertEqual(image.n_frames, count)
            for i in range(count):
                image.seek(i)
                pixels = np.asarray(image.convert("RGB"))
                centers.append(np.where((pixels < 235).any(axis=-1))[1].mean())
        self.assertTrue(np.all(np.diff(centers) > 1), centers)
