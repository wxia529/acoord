"""Standalone measurements and opt-in array files, including CLI preflight."""

import io
import json
import os
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from ase import Atoms
from PIL import Image

from acoord import Camera, RenderResult, iter_frames, load, render
from acoord.cli import main


def cli(*args):
    with patch("sys.argv", ["acoord", *map(str, args)]), redirect_stdout(io.StringIO()):
        main()


class RenderMetadata(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.path = self.folder / "result.json"
        self.atom_file = self.folder / "atoms" / "原子.NPY"
        atoms = Atoms("HeNe", positions=[[1, 2, 3], [2, 3, 4]])
        atoms.new_array("id", np.array([3, 2**64 - 1], dtype=np.uint64))
        scene = load(atoms)
        camera = Camera((40, 24), (1, 2, 3), np.eye(3), 8, 3, (1, -2))
        self.result = RenderResult._capture(
            Image.new("RGB", camera.size), camera, scene, scene.radii, [True, False], False
        )

    def test_compact_default_no_columns_or_mesh_data(self):
        with patch.object(RenderResult, "_column", side_effect=AssertionError):
            self.result.save_metadata(self.path)
            doc = self.result.to_metadata()
        self.assertEqual(json.loads(self.path.read_text()), json.loads(json.dumps(doc)))
        self.assertEqual(doc["format"], "acoord.render/1")
        self.assertEqual(doc["arrays"], {})
        self.assertEqual(doc["atom_count"], 2)
        self.assertEqual(doc["map_nbytes"], 0)
        self.assertIsNone(doc["frame"])
        self.assertNotIn("atoms", doc)
        self.assertEqual(list(self.folder.iterdir()), [self.path])
        self.assertEqual(Camera(**doc["camera"]), self.result.camera)

    def test_portable_numpy_arrays(self):
        arrays = {
            "source_ids": self.atom_file,
            "centers": self.folder / "xy.npy",
            "elements": self.folder / "symbols.npy",
        }
        self.result.save_metadata(self.path, arrays=arrays, overwrite=False)
        doc = json.loads(self.path.read_text(encoding="utf8"))
        self.assertEqual(doc["arrays"]["source_ids"]["path"], "atoms/原子.NPY")
        for key, entry in doc["arrays"].items():
            array = np.load(self.folder / entry["path"], allow_pickle=False)
            self.assertEqual(array.dtype, np.dtype(entry["dtype"]))
            self.assertEqual(list(array.shape), entry["shape"])
            np.testing.assert_array_equal(array, getattr(self.result, key))
        self.assertEqual(np.load(self.atom_file).tolist(), [3, 2**64 - 1])

    def test_preflight_and_failed_exports_preserve_existing_data(self):
        self.path.write_bytes(b"original")
        path = self.folder / "positions.npy"
        path.write_bytes(b"keep")
        arrays = {"positions": path}
        with self.assertRaises(FileExistsError):
            self.result.save_metadata(self.path, arrays=arrays, overwrite=False)
        for bad in (
            {"unknown": path},
            {"image": path},
            {"depth_map": self.atom_file},
            {"visible_mask": self.atom_file},
            {"site_ids": path},
            {"images": self.folder / "bad.npz"},
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.result.save_metadata(self.path, arrays={**arrays, **bad})
        with self.assertRaisesRegex(ValueError, ".json"):
            self.result.save_metadata(path)
        with self.assertRaises(TypeError):
            self.result.save_metadata(self.path, arrays=["positions"])
        with patch("numpy.save", side_effect=OSError("write failed")), self.assertRaises(OSError):
            self.result.save_metadata(self.path, arrays=arrays)
        self.assertEqual(self.path.read_bytes(), b"original")
        self.assertEqual(path.read_bytes(), b"keep")
        self.assertFalse(self.atom_file.exists())

    def test_cli_preflight(self):
        missing = self.folder / "absent.xyz"
        for args, message in (
            ("--save-metadata out.png", ".json"),
            ("--save-metadata a.json --save-camera a.json", "separate"),
            ("--save-metadata a.json --frames f", "--save-metadata"),
            ("--save-metadata a.json --save-array atoms a.npy", "Unknown array"),
            ("--save-metadata a.json --save-array centers a.npy --depth-map a.npy", "separate"),
            ("--save-metadata a.json --save-array depth_map b.npy --depth-map a.npy", "Duplicate"),
            ("--save-metadata a.json --save-array centers xy.npy --max-map-bytes 1", "max-map"),
        ):
            stderr = io.StringIO()
            with self.subTest(args=args), redirect_stderr(stderr), self.assertRaises(SystemExit):
                cli(missing, *args.split())
            self.assertIn(message, stderr.getvalue().splitlines()[-1])

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_actual_camera_grid_origin_and_source_frame(self):
        atoms = Atoms("He", positions=[[2, 0, 1]], cell=[5, 0, 0], pbc=[1, 0, 0])
        atoms.info.update(step=54, time=2.75, time_unit="fs")
        _, scene = next(iter_frames([atoms, atoms], start=1))
        scene.metadata["origin"] = [0.5, -1, 2]
        result = render(
            scene,
            size=(154, 121),
            dpi=222,
            ss=2,
            depth_map=True,
            atom_id_map=True,
            transparent=True,
            return_result=True,
            preset="jmol",
            style="spacefill",
        )
        scene.cell[:] = 0
        scene.metadata["origin"][0] = 60
        paths = {k: self.folder / f"{k}.npy" for k in ("depth_map", "atom_id_map", "visible_mask")}
        result.save_metadata(self.path, arrays=paths)
        info = json.loads(self.path.read_text(encoding="utf8"))
        self.assertEqual(info["atom_count"], len(result.atoms))
        self.assertEqual(info["settings"]["cell"][0], [5, 0, 0])
        self.assertEqual(info["settings"]["periodic"], [True, False, False])
        self.assertEqual(info["settings"]["preset"], "jmol")
        self.assertEqual(info["settings"]["style"], "spacefill")
        self.assertIsNone(info["settings"]["background"])
        self.assertEqual(info["image"], {"size": [154, 121], "dpi": [222, 222], "mode": "RGBA"})
        self.assertEqual(info["frame"], {"index": 1, "step": 54, "time": 2.75, "time_unit": "fs"})
        self.assertEqual(info["origin"], [0.5, -1, 2])
        self.assertEqual(info["map_nbytes"], 154 * 121 * 8)
        for name, path in paths.items():
            np.testing.assert_array_equal(np.load(path, allow_pickle=False), getattr(result, name))
        np.testing.assert_allclose(
            Camera(**info["camera"]).project(result.positions), result.centers
        )

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_cli_without_image_and_with_map_budget(self):
        source = self.folder / "input.xyz"
        source.write_text("1\n\nHe 0 0 0\n")
        options = [source, "--size", 120, 80, "--ss", 1, "--save-metadata", self.path]
        with patch("acoord.renderer._pick_atoms", side_effect=AssertionError):
            cli(*options, "--save-array", "centers", self.atom_file)
        self.assertEqual(np.load(self.atom_file).tolist(), [[60, 40]])
        self.assertEqual(json.loads(self.path.read_text())["map_nbytes"], 0)
        args = [*options, "--save-array", "visible_mask", self.atom_file, "--max-map-bytes"]
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            cli(*args, 120 * 80 * 4 - 1)
        png = self.folder / "out.png"
        cli(*args, 120 * 80 * 4, "-o", png)
        self.assertTrue(png.exists())
        self.assertEqual(np.load(self.atom_file).tolist(), [True])
        self.assertEqual(json.loads(self.path.read_text())["map_nbytes"], 120 * 80 * 4)
