"""Verify the actual pixels, alpha and print scale stored in figure files."""

import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from ase import Atoms
from PIL import Image
from PIL.PdfParser import PdfParser
from render_checks import assert_same_render

from acoord import annotate, load, render, render_layers, save_image


class FigureExport(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        # Nonzero colors under fully transparent pixels catch premultiplication.
        self.image = Image.frombytes("RGBA", (4, 2), bytes(range(28)) + bytes((8, 3, 5, 255)))
        self.image.putpixel((0, 0), (90, 11, 55, 0))

    def check_pdf(self, path, image, dpi):
        with PdfParser(filename=str(path)) as pdf:
            self.assertEqual(len(pdf.pages), 1)
            page = pdf.read_indirect(pdf.pages[0])
            x, y, width, height = page[b"MediaBox"]
            self.assertEqual((x, y), (0, 0))
            self.assertAlmostEqual(width, image.width * 72 / dpi)
            self.assertAlmostEqual(height, image.height * 72 / dpi)
            data = pdf.read_indirect(page[b"Resources"][b"XObject"][b"Figure"])
            self.assertEqual(data.decode(), image.convert("RGB").tobytes())
            if image.mode == "RGBA":
                alpha = pdf.read_indirect(data.dictionary[b"SMask"])
                self.assertEqual(alpha.decode(), image.getchannel("A").tobytes())
            else:
                self.assertNotIn(b"SMask", data.dictionary)

    def test_lossless_pdf_and_dpi_override(self):
        path = self.folder / "figure.PDF"
        save_image(self.image, path)
        self.check_pdf(path, self.image, 600)
        image = self.image.convert("RGB")
        image.info["dpi"] = (150, 150)
        save_image(image, path, dpi=96.5)
        self.check_pdf(path, image, 96.5)
        self.assertEqual(image.info["dpi"], (150, 150))

    def test_raster_roundtrip(self):
        self.image.info["dpi"] = (300.5, 300.5)
        for suffix in ("png", "TiF", "TIFF"):
            with self.subTest(suffix=suffix):
                path = self.folder / "figures" / f"alpha.{suffix}"
                save_image(self.image, path, overwrite=False)
                with Image.open(path) as image:
                    self.assertEqual(image.mode, "RGBA")
                    self.assertEqual(image.size, self.image.size)
                    self.assertEqual(image.tobytes(), self.image.tobytes())
                    for value in image.info["dpi"]:
                        self.assertAlmostEqual(float(value), 300.5, delta=0.02)
                    if image.format == "TIFF":
                        self.assertEqual(image.tag_v2[296], 2)  # inches

    def test_errors_do_not_replace_existing_files(self):
        path = self.folder / "figure.tif"
        path.write_bytes(b"original")
        with self.assertRaises(FileExistsError):
            save_image(self.image, path, overwrite=False)
        with (
            patch.object(Image.Image, "save", side_effect=OSError("disk full")),
            self.assertRaisesRegex(OSError, "disk full"),
        ):
            save_image(self.image, path)
        for dpi in (0, -0.5, float("inf"), float("nan"), True, "300", 1e100):
            with self.subTest(dpi=dpi), self.assertRaisesRegex(ValueError, "dpi"):
                save_image(self.image, path, dpi=dpi)
        with self.assertRaises(TypeError):
            save_image(self.image.convert("L"), path)
        with self.assertRaisesRegex(ValueError, ".pdf"):
            render(self.folder / "missing", self.folder / "bad.jpg")
        self.assertEqual(list(self.folder.iterdir()), [path])
        self.assertEqual(path.read_bytes(), b"original")

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_layers_annotations_and_legacy_scene(self):
        scene = load(Atoms("He")).configure(size=(160, 96), ss=2, transparent=True, dpi=240)
        output = self.folder / "layers.pdf"
        layered = render_layers([scene], output)
        self.check_pdf(output, layered, 240)
        snapshot = self.folder / "scene.json"
        tiff = self.folder / "space α" / "晶格.TIF"
        result = render(scene, tiff, save_scene=snapshot, return_result=True)
        with Image.open(tiff) as image:
            self.assertEqual(image.mode, "RGBA")
            self.assertEqual(image.size, result.camera.size)
            self.assertEqual(image.info["dpi"], (240, 240))
            self.assertEqual(image.tobytes(), result.image.tobytes())
        labeled = annotate(result, labels=[(0, "He", (52, 20))])
        self.assertNotEqual(labeled.tobytes(), result.image.tobytes())
        save_image(labeled, output)
        self.check_pdf(output, labeled, 240)
        self.assertEqual(load(snapshot).view.dpi, 240)
        replay = render(snapshot, dpi=720, return_result=True)
        self.assertEqual(result.camera, replay.camera)
        assert_same_render(result.image, replay.image)
        self.assertEqual(replay.image.info["dpi"], (720, 720))
        legacy = json.loads(snapshot.read_text(encoding="utf8"))
        del legacy["view"]["dpi"]
        snapshot.write_text(json.dumps(legacy), encoding="utf8")
        self.assertEqual(load(snapshot).view.dpi, 600)
