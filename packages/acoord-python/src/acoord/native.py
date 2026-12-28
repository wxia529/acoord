"""Quantum ESPRESSO plot_io formatted grids and SIESTA binary RHO records."""

from math import prod
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.io.espresso import label_to_symbol
from ase.units import Bohr

from .grid import Grid


def _siesta(path: Path) -> dict[str, Grid]:
    with path.open("rb") as stream:
        marker = stream.read(4)
        endian = "<" if marker == (72).to_bytes(4, "little") else ">"
        stream.seek(0)

        def record(size):
            tag = size.to_bytes(4, "little" if endian == "<" else "big")
            if stream.read(4) != tag:
                raise ValueError("Invalid SIESTA record size")
            payload = stream.read(size)
            if stream.read(4) != tag:
                raise ValueError("Truncated SIESTA record")
            return payload

        cell = np.frombuffer(record(72), endian + "f8").reshape(3, 3) * Bohr
        nx, ny, nz, spins = map(int, np.frombuffer(record(16), endian + "i4"))
        if min(
            nx, ny, nz, spins
        ) < 1 or path.stat().st_size != 104 + spins * nz * ny * (8 + 4 * nx):
            raise ValueError("Invalid SIESTA density dimensions or file size")
        steps = cell / np.array([nx, ny, nz])[:, None]
        grids = {}
        for spin in range(spins):
            values = np.empty((nx, ny, nz), dtype=np.float32, order="F")
            for z in range(nz):
                for y in range(ny):
                    values[:, y, z] = np.frombuffer(record(4 * nx), endian + "f4")
            name = "density" if spins == 1 else f"spin_{spin + 1}"
            grids[name] = Grid(
                values / Bohr**3, steps, periodic=(True,) * 3, unit="e/Å³"
            )
        return grids


def _qe(path: Path) -> dict[str, Grid]:
    with path.open() as stream:
        stream.readline()  # title
        px, py, pz, nx, ny, nz, nat, ntyp = map(int, stream.readline().split())
        if min(nx, ny, nz) < 2 or px < nx or py < ny or pz < nz or min(nat, ntyp) < 0:
            raise ValueError("Invalid QE plot grid dimensions")

        def numbers():
            return [
                float(x) for x in stream.readline().upper().replace("D", "E").split()
            ]

        ibrav, alat, b, c, *_ = numbers()
        if ibrav == 0:
            vectors = [numbers() for _ in range(3)]
        elif ibrav == 1:
            vectors = np.eye(3)
        elif ibrav == 2:
            vectors = np.array([[-1, 0, 1], [0, 1, 1], [-1, 1, 0]]) / 2
        elif ibrav == 3:
            vectors = np.array([[1, 1, 1], [-1, 1, 1], [-1, -1, 1]]) / 2
        elif ibrav == 4:
            vectors = [[1, 0, 0], [-0.5, np.sqrt(3) / 2, 0], [0, 0, c]]
        elif ibrav in (6, 8):
            vectors = np.diag([1, 1 if ibrav == 6 else b, c])
        else:
            raise ValueError(f"Unsupported QE ibrav={ibrav:g}, use explicit ibrav=0")
        cell = np.asarray(vectors) * (alat * Bohr)
        plot = int(numbers()[3])
        species = {}
        for _ in range(ntyp):
            index, label, *_ = stream.readline().split()
            species[int(index)] = label_to_symbol(label)
        symbols, positions = [], []
        for _ in range(nat):
            _, x, y, z, kind = numbers()
            symbols.append(species[int(kind)])
            positions.append(np.array([x, y, z]) * (alat * Bohr))
        atoms = Atoms(symbols, positions=positions or None, cell=cell, pbc=True)
        values = np.fromiter(
            (
                float(x)
                for line in stream
                for x in line.upper().replace("D", "E").split()
            ),
            dtype=float,
        )
        values = values.reshape((px, py, nz), order="F")[:nx, :ny, :]
        unit = {
            0: "e/bohr³",
            1: "Ry",
            2: "Ry",
            6: "e/bohr³",
            9: "e/bohr³",
            11: "Ry",
        }.get(plot, "unknown")
        if unit == "e/bohr³":
            values = values / Bohr**3
            unit = "e/Å³"
        steps = cell / np.array([nx, ny, nz])[:, None]
        return {
            f"plot_{plot}": Grid(
                values, steps, periodic=(True,) * 3, unit=unit, atoms=atoms
            )
        }


def read_native(path: Path, fmt: str, dataset=None) -> dict[str, Grid]:
    """Read all spin components or the single pp.x plot field."""
    try:
        if fmt in ("qe", "pp"):
            return _qe(path)
        if fmt in ("rho", "siesta"):
            return _siesta(path)
    except (IndexError, KeyError, ValueError, OverflowError) as error:
        raise ValueError(f"Invalid {fmt} grid in {path}: {error}") from error
    raise ValueError(f"Unknown native grid format {fmt}")
