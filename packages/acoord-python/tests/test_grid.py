import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from ase import Atoms

from acoord import Grid, load, read_grids, write_grid


class GridTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.grid = Grid(
            np.arange(24).reshape(2, 3, 4),
            [[1, 0.2, 0], [0, 1, 0.3], [0, 0, 2]],
            (1, 2, 3),
        )

    def test_periodic_window(self):
        grid = self.grid
        grid.periodic[:2] = True
        grid.atoms = Atoms("Cu", positions=[grid.origin + [1.9995, 1, 1] @ grid.steps])
        window = grid.window((-1, 0, 0), (2, 2, 3))
        self.assertEqual(len(window.atoms), 2)
        self.assertFalse(window.periodic.any())
        np.testing.assert_array_equal(window.values[:2], window.values[2:])
        points = window.atoms.positions
        np.testing.assert_allclose(window.sample(points), grid.sample(points))
        self.assertEqual(len(grid.atoms), 1)
        for lo in ((0, 0, -1), (0.5, 0, 0), (2, 0, 0)):
            with self.assertRaises(ValueError):
                grid.window(lo, (2, 2, 3))

    def test_grid_roundtrip_and_periodic_metadata(self):
        for periodic in ((False, False, False), (True, False, True)):
            grid = Grid(
                self.grid.values, self.grid.steps, self.grid.origin, periodic=periodic, unit="e/Å³"
            )
            for suffix in ("cube", "xsf", "dx"):
                with self.subTest(suffix=suffix, periodic=periodic):
                    path = self.root / f"field.{suffix}"
                    write_grid(path, grid)
                    if any(periodic):
                        # Unknown metadata following the flags must be harmless.
                        text = path.read_text(encoding="utf8")
                        self.assertIn("periodic=101", text.splitlines()[0])
                        text = text.replace("periodic=101", "periodic=101 foo")
                        path.write_text(text, encoding="utf8")
                    field = next(iter(read_grids(path).values()))
                    self.assertEqual(field.unit, grid.unit)
                    np.testing.assert_array_equal(field.periodic, periodic)
                    np.testing.assert_array_equal(field.values, grid.values)
                    np.testing.assert_allclose(field.steps, grid.steps)
                    np.testing.assert_allclose(field.origin, grid.origin)
                    np.testing.assert_allclose(field.cell, grid.cell)

    def test_interpolation(self):
        g = self.grid
        self.assertAlmostEqual(g.sample(g.origin + 0.5 * g.steps.sum(0)), 8.5)
        self.assertTrue(np.isnan(g.sample(g.origin - g.steps[0])))
        np.testing.assert_allclose(
            g.resample((3, 5, 7)).values[::2, ::2, ::2], g.values, atol=1e-8
        )
        _, plane = g.miller((0, 0, 1), 0.5, 3)
        self.assertAlmostEqual(plane[1, 1], 11.5)
        with self.assertRaises(ValueError):
            g.combine(g.resample((3, 3, 3)))

    def test_vasp(self):
        path = self.root / "CHGCAR"
        header = "H\n1\n2 0 0\n0 2 0\n0 0 2\nH\n1\nDirect\n0 0 0\n\n"
        blocks = [
            "2 2 2\n" + " ".join(map(str, range(i, i + 8))) + "\n" for i in range(4)
        ]
        path.write_text(header + "augmentation occupancies 1 3\n2 2 2\n".join(blocks))
        fields = read_grids(path)
        self.assertEqual(list(fields), ["total", "mx", "my", "mz"])
        self.assertAlmostEqual(fields["mz"].values[1, 0, 0], 0.5)
        path = self.root / "LOCPOT"
        path.write_text(header + blocks[0])
        self.assertEqual(read_grids(path)["Potential"].values[1, 0, 0], 1)

        for name in ("AECCAR0", "AECCAR1", "AECCAR2"):
            path = self.root / name
            path.write_text(header + blocks[0])
            self.assertAlmostEqual(read_grids(path)["total"].values[1, 0, 0], 1 / 8)
        for name, labels in [
            ("LOCPOT", ["Potential up", "Potential down"]),
            ("ELFCAR", ["ELF up", "ELF down"]),
        ]:
            path = self.root / name
            path.write_text(header + blocks[0] + blocks[1])
            self.assertEqual(list(read_grids(path)), labels)
        self.assertEqual(read_grids(path, format="vasp")["total"].unit, "unknown")

    def test_averages(self):
        distance, planar, macro = self.grid.averages(2, 3)
        np.testing.assert_allclose(planar, [10, 11, 12, 13])
        np.testing.assert_allclose(macro, [10.5, 11, 12, 12.5])
        self.assertGreater(distance[-1], 0)
        with self.assertRaises(ValueError):
            self.grid.averages(2, 6)

    def test_ulm(self):
        from ase.io import ulm

        path = self.root / "density.gpw"
        with ulm.open(str(path), "w") as writer:
            writer.child("atoms").write(
                cell=np.diag([2., 3., 4.]), pbc=np.array([True, True, False]),
                numbers=np.array([1]), positions=np.array([[1., 1., 1.]])
            )
            writer.child("density").write(density=self.grid.values[None].astype(float))
        field = read_grids(path)["density"]
        np.testing.assert_equal(field.values, self.grid.values)
        np.testing.assert_allclose(field.origin, [0, 0, .8])
        self.assertEqual(field.atoms[0].symbol, "H")

    def test_open_grid_origin_and_endpoint(self):
        # A translated open grid contains an interior site and an endpoint.
        # The latter must survive the translation without wrapping to zero.
        positions = [[9, 4, -3], [10, 3, -4]]
        grid = Grid(
            np.zeros((3, 3, 3)), np.eye(3), origin=[8, 3, -4],
            atoms=Atoms("H2", positions=positions),
        )
        scene = load(grid)
        np.testing.assert_allclose(scene.positions, [[1, 1, 1], [2, 0, 0]])
        np.testing.assert_allclose(scene.source_positions, positions)
        np.testing.assert_allclose(scene.positions + scene.metadata["origin"], positions)
        with self.assertRaises(ValueError):
            load(grid, repeat=(2, 1, 1))

    def test_castep(self):
        path = self.root / "density.den_fmt"
        path.write_text(
            "Real Lattice(A)\n1 0 0\n0 2 0\n0 0 3\n2 2 2 ! fine FFT grid\nEND header\n"
            + "".join(
                f"{i + 1} {j + 1} {k + 1} {i + 2 * j + 4 * k}\n"
                for i, j, k in np.ndindex(2, 2, 2)
            )
        )
        field = read_grids(path)["0"]
        self.assertEqual(field.values[0, 1, 1], 6)
        np.testing.assert_allclose(field.cell, np.diag([1, 2, 3]))

    def test_hdf5(self):
        h5py = self.optional("h5py")
        path = self.root / "test.h5"
        write_grid(path, self.grid)
        field = read_grids(path)["data"]
        np.testing.assert_equal(field.values, self.grid.values)
        np.testing.assert_allclose(field.origin, self.grid.origin)
        with h5py.File(self.root / "vaspout.h5", "w") as f:
            f["intermediate/ion_dynamics/lattice_vectors"] = np.array(
                [np.eye(3), 2 * np.eye(3)]
            )
            f["intermediate/ion_dynamics/scale"] = np.array([1.0, 2.0])
            f["results/potential/total"] = np.array([self.grid.values.T])
        potential = read_grids(self.root / "vaspout.h5")["Potential"]
        self.assertEqual(potential.unit, "eV")
        np.testing.assert_equal(potential.values, self.grid.values)
        with h5py.File(self.root / "vaspwave.h5", "w") as f:
            f["charge/charge"] = np.array([self.grid.values.T * 64])
        field = read_grids(self.root / "vaspwave.h5")["total"]
        np.testing.assert_allclose(field.cell, 4 * np.eye(3))
        np.testing.assert_allclose(field.values, self.grid.values)

    def optional(self, package):
        try:
            return __import__(package)
        except ImportError:
            self.skipTest(f"Missing {package}")

    def test_etsf(self):
        nc = self.optional("netCDF4")
        path = self.root / "density.nc"
        with nc.Dataset(path, "w") as f:
            for name, n in zip("szyx", (1, 4, 3, 2)):
                f.createDimension(name, n)
            f.createVariable("primitive_vectors", "f8", ("y", "y"))[:] = np.eye(3)
            f.createVariable("density", "f8", tuple("szyx"))[:] = self.grid.values.T[
                None
            ]
        np.testing.assert_equal(read_grids(path)["0"].values, self.grid.values)

    def test_mrc(self):
        mrcfile = self.optional("mrcfile")
        path = self.root / "test.mrc"
        with mrcfile.new(str(path)) as f:
            f.set_data(self.grid.values.transpose(2, 0, 1).astype("f"))
            h = f.header
            h.mapc, h.mapr, h.maps = 2, 1, 3
            h.mx, h.my, h.mz = 2, 3, 4
            h.nxstart, h.nystart, h.nzstart = 4, 3, 5
            f.voxel_size = (1.0, 2.0, 3.0)
        field = read_grids(path)["data"]
        np.testing.assert_allclose(field.origin, [3, 8, 15], atol=1.0e-6)
        np.testing.assert_equal(field.values, self.grid.values)
