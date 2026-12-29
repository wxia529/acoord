import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np
from ase.units import Bohr

from acoord.native import read_native


class NativeTest(unittest.TestCase):
    def test_plot_io_padding(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "plot.pp"
            path.write_text(
                "title\n3 2 2 2 2 2 1 1\n0 2 0 0 0 0 0\n"
                "1 0 0\n0 1 0\n0 0 1\n10 4 20 0\n1 H 1\n"
                "1 0.5 0 0 1\n0 1 99 2 3 99 4 5 99 6 7 99\n"
            )
            grid = read_native(path, "pp")["plot_0"]
            np.testing.assert_allclose(
                grid.values.ravel(order="F"), np.arange(8) / Bohr**3
            )
            np.testing.assert_allclose(grid.steps, np.eye(3) * Bohr)
            self.assertAlmostEqual(grid.atoms.positions[0, 0], Bohr)

    def test_rho(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sample.RHO"
            for order in (">", "<"):

                def record(fmt, *args, order=order):
                    raw = struct.pack(order + fmt, *args)
                    tag = struct.pack(order + "i", len(raw))
                    return tag + raw + tag

                path.write_bytes(
                    record("9d", *np.eye(3).ravel())
                    + record("4i", 2, 2, 2, 2)
                    + b"".join(record("2f", i, i + 1) for i in range(0, 16, 2))
                )
                grid = read_native(path, "rho")["spin_2"]
                np.testing.assert_allclose(
                    grid.values.ravel(order="F"), np.arange(8, 16) / Bohr**3
                )
                np.testing.assert_allclose(grid.steps, np.eye(3) * Bohr / 2)
                path.write_bytes(path.read_bytes()[:-1])
                with self.assertRaises(ValueError):
                    read_native(path, "rho")
