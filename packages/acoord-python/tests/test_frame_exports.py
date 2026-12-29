"""Frame formats and resolution are independent of camera geometry and stride."""

import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from ase import Atoms
from io_checks import link_or_skip
from PIL import Image
from PIL.PdfParser import PdfParser
from render_checks import assert_same_render

from acoord import render_frames, render_many, render_video, save_image


def unreadable():
    raise AssertionError("Invalid export options should fail before reading frames")


class FrameExportOptions(unittest.TestCase):
    def test_preflight(self):
        for fmt in ("", "jpg", "../../bad", None, 1):
            with self.subTest(fmt=fmt), self.assertRaisesRegex(ValueError, "frame_format"):
                render_frames(unreadable, "unused", frame_format=fmt)
        for dpi in (0, -1, np.inf, np.nan, True, "300"):
            with self.subTest(dpi=dpi), self.assertRaises((TypeError, ValueError)):
                render_frames(unreadable, "unused", dpi=dpi)
            with self.subTest(dpi=dpi), self.assertRaises((TypeError, ValueError)):
                next(render_many(unreadable, camera="shared", dpi=dpi))
        for option in ({"dpi": 144}, {"frame_format": "tiff"}, {"transparent": True}):
            with self.assertRaisesRegex(ValueError, next(iter(option))):
                render_video(unreadable, "unused.gif", **option)


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
class FrameExports(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.frames = [Atoms("He", positions=[[x / 10, 0, 0]]) for x in range(4)]
        self.opts = {"size": (144, 72), "ss": 1, "transparent": True}

    def test_in_memory_dpi_preserves_projection(self):
        for policy in ("independent", "first", "shared", "locked"):
            options = {**self.opts, "camera": policy, "return_result": True}
            (original,) = render_many(self.frames[:1], **options)
            (custom,) = render_many(self.frames[:1], dpi=300, **options)
            self.assertEqual(original.camera, custom.camera)
            self.assertEqual(original.image.info["dpi"], (600, 600))
            self.assertEqual(custom.image.info["dpi"], (300, 300))
            assert_same_render(original.image, custom.image)

    def test_raster_formats_preserve_alpha_stride_and_pixels(self):
        images = list(render_many(self.frames[1::2], camera="locked", **self.opts))
        for fmt in ("png", "TIF", ".tiff"):
            out = self.folder / "series"
            with patch("acoord.trajectory.save_image", wraps=save_image) as save:
                count = render_frames(
                    self.frames, out, frame_format=fmt, start=1, step=2, dpi=360, **self.opts
                )
            self.assertEqual(count, len(images))
            for index, expected, call in zip((1, 3), images, save.call_args_list, strict=True):
                path = out / f"frame_{index:04d}.{fmt.lower().removeprefix('.')}"
                with Image.open(path) as image:
                    self.assertEqual(image.mode, "RGBA")
                    for axis_dpi in image.info["dpi"]:
                        self.assertAlmostEqual(float(axis_dpi), 360, delta=0.02)
                    # Encoding the same frame is lossless even when drawing it
                    # a second time introduces small GPU rounding differences.
                    np.testing.assert_array_equal(image, call.args[0])
                    assert_same_render(image, expected)

    def test_pdf_page_size_and_overwrite(self):
        def write(dpi, overwrite=False):
            return render_frames(
                self.frames,
                self.folder,
                frame_format="pdf",
                dpi=dpi,
                overwrite=overwrite,
                start=1,
                step=2,
                **self.opts,
            )

        self.assertEqual(write(144), 2)
        with self.assertRaises(FileExistsError):
            write(288)
        for dpi in (144, 288):
            if dpi == 288:
                self.assertEqual(write(dpi, overwrite=True), 2)
            for index in (1, 3):
                path = self.folder / f"frame_{index:04d}.pdf"
                with PdfParser(filename=str(path)) as pdf:
                    self.assertEqual(len(pdf.pages), 1)
                    box = pdf.read_indirect(pdf.pages[0])[b"MediaBox"]
                    np.testing.assert_allclose(box, (0, 0, 144 * 72 / dpi, 72 * 72 / dpi))

    def test_input_alias_protected_even_with_overwrite(self):
        for ext, fmt in (("extxyz", "png"), ("xyz", "tif")):
            with self.subTest(source=ext, output=fmt):
                source = self.folder / f"trajectory.{ext}"
                source.write_text("1\nFrame 0\nHe 0 0 0\n" * 2, encoding="utf8")
                original = source.read_bytes()
                link_or_skip(self.folder / f"frame_0000.{fmt}", source)
                with self.assertRaisesRegex(ValueError, "separate"):
                    render_frames(source, self.folder, frame_format=fmt, overwrite=True, **self.opts)
                self.assertEqual(source.read_bytes(), original)
