"""Optional electronic-structure adapters."""

from contextlib import ExitStack

import numpy as np
from ase.units import Bohr

from .grid import Grid


def _periodic(data, cell, unit="unknown", atoms=None):
    return Grid(
        data,
        np.asarray(cell) / np.array(data.shape)[:, None],
        periodic=(True,) * 3,
        unit=unit,
        atoms=atoms,
    )


def read_electronic(path, fmt, dataset):
    if fmt == "gpw":
        from ase import Atoms
        from ase.io import ulm

        # Read the stored coarse-grid components directly. Restarting a
        # calculator would require the original PAW setups and GPAW runtime.
        with ulm.open(str(path), "r") as reader:
            group = reader.atoms
            cell = np.asarray(group.cell, float)
            pbc = np.asarray(group.pbc, bool)
            atoms = Atoms(numbers=group.numbers, positions=group.positions, cell=cell, pbc=pbc)
            density = reader.density.density
            if density.ndim == 3:
                density = density[None, ...]
            if density.ndim != 4 or len(density) not in (1, 2, 4):
                raise ValueError("Expected one, two or four GPAW density components")
            steps = cell / (np.array(density.shape[1:]) + ~pbc)[:, None]
            origin = steps[~pbc].sum(axis=0)
            return {
                "density" if len(density) == 1 else f"spin_{i + 1}":
                    Grid(component, steps, origin, pbc, "e/Å³", atoms)
                for i, component in enumerate(density)
            }
    if fmt == "nc":
        from netCDF4 import Dataset

        with Dataset(path) as f:
            cell = f["primitive_vectors"][:] * Bohr
            key = dataset or "density"
            data = f[key][:]
            if data.ndim == 5 and data.shape[-1] == 1:
                data = data[..., 0]
            if data.ndim == 3:
                data = data[None, ...]
            if data.ndim != 4:
                raise ValueError("Expected real ETSF component,z,y,x density")
            return {str(i): _periodic(block.T, cell) for i, block in enumerate(data)}
    if fmt == "vasp_h5":
        import h5py

        # py4vasp _raw/definition.py: density and cell live in different files.
        with ExitStack() as stack:
            f = stack.enter_context(h5py.File(path))
            structure = f
            if (
                "intermediate/ion_dynamics/lattice_vectors" not in f
                and "results/positions/lattice_vectors" not in f
            ):
                structure = stack.enter_context(h5py.File(path.with_name("vaspout.h5")))
            group = (
                structure["intermediate/ion_dynamics"]
                if "intermediate/ion_dynamics/lattice_vectors" in structure
                else structure["results/positions"]
            )
            vectors = group["lattice_vectors"]
            cell = vectors[-1] if vectors.ndim == 3 else vectors[...]
            if "scale" in group:
                cell = cell * np.asarray(group["scale"][()]).ravel()[-1]
            key = dataset or (
                "results/potential/total"
                if path.name.lower() == "vaspout.h5"
                else "charge/charge"
            )
            data = f[key]
            if key.strip("/").startswith("results/potential/"):
                if data.ndim == 3:
                    return {"Potential": _periodic(data[...].T, cell, "eV")}
                if data.ndim != 4 or data.shape[0] not in (1, 2, 4):
                    raise ValueError(
                        "Expected potential with one, two or four components"
                    )
                names = ["Potential", "Potential B1", "Potential B2", "Potential B3"]
                if data.shape[0] == 2:
                    names[1] = "Potential B"
                return {
                    names[i]: _periodic(data[i].T, cell, "eV")
                    for i in range(data.shape[0])
                }
            if data.ndim != 4:
                raise ValueError("Expected component,z,y,x charge")
            labels = {
                1: ["total"],
                2: ["total", "spin"],
                4: ["total", "mx", "my", "mz"],
            }
            return {
                key: _periodic(data[i].T / abs(np.linalg.det(cell)), cell, "e/Å³")
                for i, key in enumerate(labels[data.shape[0]])
            }
    # https://castep-docs.github.io/castep-docs/file-formats/fmt/
    with path.open() as f:
        next(line for line in f if "Real Lattice" in line)
        cell = np.array([f.readline().split()[:3] for _ in range(3)], float)
        shape = tuple(
            map(int, next(line for line in f if "fine FFT grid" in line).split()[:3])
        )
        next(line for line in f if "END header" in line)
        rows = np.loadtxt(f, ndmin=2)
        indices = rows[:, :3].astype(int) - 1
        if (
            not np.equal(rows[:, :3], indices + 1).all()
            or len(rows) != np.prod(shape)
            or rows.shape[1] < 4
            or indices.min() < 0
            or (indices >= shape).any()
        ):
            raise ValueError("Invalid CASTEP formatted field")
        grids = {}
        for i, values in enumerate(rows[:, 3:].T):
            block = np.full(shape, np.nan)
            block[tuple(indices.T)] = values
            grids[str(i)] = _periodic(block, cell)
        return grids
