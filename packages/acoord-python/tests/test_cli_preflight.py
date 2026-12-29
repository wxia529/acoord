"""CLI preflight must fail before reading inputs or writing partial output sets."""

import io
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np

from acoord import Grid, load, read_grids, write_grid
from acoord.cli import main


class Preflight(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.source = self.folder / "tiny.xyz"
        self.source.write_text("1\n\nHe 0 0 0\n")
        self.png = self.folder / "out.png"
        self.camera = self.folder / "camera.json"
        self.grid = self.folder / "data.dx"

    def cli(self, *args):
        with patch("sys.argv", ["acoord", *map(str, args)]), redirect_stdout(io.StringIO()):
            main()

    def reject(self, reason, *args):
        error = io.StringIO()
        with redirect_stderr(error), self.assertRaises(SystemExit) as cm:
            self.cli(*args)
        self.assertEqual(cm.exception.code, 2)
        self.assertIn(reason, error.getvalue().splitlines()[-1])
        self.assertFalse(self.png.exists())

    def test_camera_and_multiple_json_outputs(self):
        self.camera.write_text("original camera")
        args = [self.source, "-o", self.png, "--save-scene", self.camera]
        for option in ("--load-camera", "--save-camera", "--config"):
            with self.subTest(option=option):
                self.reject("separate", *args, option, self.camera)
                self.assertEqual(self.camera.read_text(), "original camera")
        self.reject("separate", self.source, "-o", self.png, "--save-camera", self.png / "cam.json")

    def test_hardlinked_input_and_outputs(self):
        ids = self.folder / "ids.npy"
        depth = self.folder / "depth.npy"
        try:
            ids.hardlink_to(self.source)
            depth.hardlink_to(self.source)
        except OSError as exc:
            self.skipTest(f"Hard links unavailable: {exc}")
        self.reject("separate", self.source, "-o", self.png, "--atom-id-map", ids)
        args = [self.folder / "other.xyz", "-o", self.png]
        self.reject("separate", *args, "--atom-id-map", ids, "--depth-map", depth)
        self.assertEqual(self.source.read_text(), "1\n\nHe 0 0 0\n")

    def test_symlinked_scene(self):
        alias = self.folder / "scene.json"
        self.camera.write_text("original camera")
        try:
            alias.symlink_to(self.camera)
        except OSError as exc:
            self.skipTest(f"Symbolic links unavailable: {exc}")
        args = [self.source, "-o", self.png, "--load-camera", self.camera]
        self.reject("separate", *args, "--save-scene", alias)
        self.assertEqual(self.camera.read_text(), "original camera")

    def test_preflight_grid_writes_together(self):
        csv = self.folder / "mean.csv"
        reference = self.folder / "ref.dx"
        reference.write_text("original reference")
        args = [self.grid, "--average", "a", "--csv", csv, "--subtract", reference]
        self.reject("separate", *args, "--convert", reference)
        self.reject(".cube", *args, "--convert", self.folder / "unsupported.dat")
        self.assertFalse(csv.exists())
        self.assertEqual(reference.read_text(), "original reference")
        lattice = self.folder / "vaspout.h5"
        lattice.write_text("lattice")
        self.reject("separate", self.folder / "vaspwave.h5", "--convert", lattice)
        self.assertEqual(lattice.read_text(), "lattice")

    def test_grid_modes_reject_unused_parameters(self):
        for mode in ("--miller 0 0 1", "--volume"):
            args = [self.grid, *mode.split(), "-o", self.png]
            for option in (
                "--rotate 0 0 40",
                "--no-cell",
                "--backend auto",
                "--load-camera missing.json",
                "--save-camera out.json",
                "--ss 1",
            ):
                with self.subTest(mode=mode, option=option):
                    self.reject(option.split()[0], *args, *option.split())
        for options, reason in [
            ("--miller 1 0 0 --size 64 64", "--size"),
            ("--miller 0 0 0", "--miller"),
            ("--miller 1 0 0 --levels 2 1", "--levels"),
            ("--volume --levels 1", "--levels"),
            ("--volume --size -1 0", "--size"),
            ("--convert output.dx", "-o"),
            ("--offset 0", "--miller"),
            ("--window 1", "--average"),
            ("--csv file.csv", "--average"),
            ("--iso 1 --levels 1", "--levels"),
            ("--iso 1 --limit 2", "--potential"),
            ("--iso 1 --potential other.dx --colors {}", "--colors"),
            ("--unit bohr", "--iso"),
        ]:
            with self.subTest(options=options):
                self.reject(reason, self.grid, *options.split(), "-o", self.png)

    def test_combined_grid_export_and_supported_options(self):
        grid = Grid(np.arange(27).reshape(3, 3, 3), np.eye(3))
        write_grid(self.grid, grid)
        csv, converted = self.folder / "mean.csv", self.folder / "out.xsf"
        with patch.object(Grid, "plot_slice") as plot:
            average = ["--channel", "data", "--average", "c", "--csv", csv]
            plane = ["--miller", 0, 0, 1, "--levels", 2, 4]
            self.cli(self.grid, *average, "--convert", converted, *plane, "-o", self.png)
        plot.assert_called_once_with(self.png, [0, 0, 1], 0.0, levels=[2, 4])
        np.testing.assert_allclose(np.loadtxt(csv, delimiter=",", skiprows=1)[:, 1], [12, 13, 14])
        np.testing.assert_array_equal(read_grids(converted)["data"].values, grid.values)
        with patch.object(Grid, "render_volume") as volume:
            args = ["--volume", "--view", "side", "--limit", 5, "--opacity", 0.4]
            self.cli(self.grid, *args, "--size", 91, 72, "-o", self.png)
        volume.assert_called_once_with(self.png, view="side", limit=5, opacity=0.4, size=[91, 72])

    def test_standalone_scene_needs_no_renderer(self):
        with patch("acoord.cli.render", side_effect=AssertionError):
            self.cli(self.source, "--save-scene", self.camera)
        self.assertEqual(load(self.camera).symbols, ["He"])
