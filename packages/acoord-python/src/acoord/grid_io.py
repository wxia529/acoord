"""Grid interchange. Array indices follow the rows of the step matrix."""

import math
import re
from pathlib import Path
from urllib.parse import quote, unquote

import numpy as np
from ase import Atoms

try:
    from ase.io.vasp import read_vasp_configuration
except ImportError:
    from ase.io.vasp import read_vasp as read_vasp_configuration
from ase.units import Bohr

from .grid import Grid


def _values(f, shape, channels=1):
    if len(shape) != 3 or min(shape) < 2:
        raise ValueError("Invalid grid dimensions")
    count = math.prod(shape) * channels
    if count > (Path(f.name).stat().st_size - f.tell() + 1) // 2:
        raise ValueError("Truncated grid")
    data = np.fromfile(f, sep=" ", count=count)
    if data.size != count:
        raise ValueError("Incomplete grid")
    return data


def _vasp(f, name):
    atoms = read_vasp_configuration(f)
    shape = tuple(
        map(int, next(line for line in iter(f.readline, "") if line.strip()).split())
    )
    match = re.search(
        r"(?:^|[._-])(CHGCAR|CHG|PARCHG|LOCPOT|ELFCAR|AECCAR[012]?|DELTA_CHG)(?:$|[._-])",
        name,
    )
    name = match[1] if match else ""
    potential = name.startswith("LOCPOT")
    elf = name.startswith("ELFCAR")
    unit = "eV" if potential else "1" if elf else "e/Å³"
    if not name:
        unit = "unknown"
    blocks = []
    while True:
        data = _values(f, shape)
        if unit == "e/Å³":
            data /= atoms.get_volume()
        blocks.append(
            Grid(
                data.reshape(shape, order="F"),
                atoms.cell.array / np.array(shape)[:, None],
                periodic=(True,) * 3,
                unit=unit,
                atoms=atoms,
            )
        )
        for line in iter(f.readline, ""):
            fields = line.split()
            if fields[:2] == ["augmentation", "occupancies"]:
                remaining = int(fields[-1])
                while remaining > 0:
                    row = f.readline()
                    if not row:
                        raise ValueError("Truncated augmentation")
                    remaining -= len(row.split())
            elif fields == list(map(str, shape)):
                break
        else:
            break
    if len(blocks) not in (1, 2, 4):
        raise ValueError("Expected one, two or four VASP channels")
    labels = ["potential" if potential else "elf" if elf else "total"]
    labels += ["spin"] if len(blocks) == 2 else ["mx", "my", "mz"]
    if potential:
        labels = (
            ["Potential up", "Potential down"]
            if len(blocks) == 2
            else ["Potential", "Potential B1", "Potential B2", "Potential B3"]
        )
    if elf:
        if len(blocks) == 4:
            raise ValueError("Expected one or two ELF blocks")
        labels = ["ELF up", "ELF down"] if len(blocks) == 2 else ["ELF"]
    return dict(zip(labels, blocks))


def _cube(f):
    f.readline()
    f.readline()
    header = f.readline().split()
    n = int(header[0])
    axes = np.array([f.readline().split() for _ in range(3)], float)
    scale = Bohr if axes[0, 0] > 0 else 1.0
    shape = tuple(abs(int(i)) for i in axes[:, 0])
    rows = [f.readline().split() for _ in range(abs(n))]
    atoms = Atoms(
        numbers=[int(r[0]) for r in rows],
        positions=np.array([r[2:5] for r in rows], float).reshape(-1, 3) * scale,
    )
    labels = list(map(str, range(int(header[4]) if len(header) > 4 else 1)))
    if n < 0:
        ids = f.readline().split()
        while len(ids) <= int(ids[0]):
            line = f.readline()
            if not line:
                raise ValueError("Missing orbital IDs")
            ids.extend(line.split())
        labels = ids[1:]
    data = _values(f, shape, len(labels)).reshape(*shape, len(labels))
    return {
        key: Grid(
            data[..., i],
            axes[:, 1:] * scale,
            np.array(header[1:4], float) * scale,
            atoms=atoms,
        )
        for i, key in enumerate(labels)
    }


def read_grids(path, *, format=None, dataset=None):
    """Read named channels from a local volumetric file."""
    path = Path(path)
    fmt = (format or path.suffix[1:]).lower()
    if dataset is not None and fmt not in ("nc", "h5", "hdf5", "vasp_h5"):
        raise ValueError("dataset requires an NC or HDF5 grid")
    if fmt == "filplot":
        fmt = "pp"
    if fmt in ("qe", "pp", "rho", "siesta"):
        from .native import read_native

        return read_native(path, fmt, dataset)
    if path.name.lower() in ("vaspwave.h5", "vaspout.h5") and format is None:
        fmt = "vasp_h5"
    if fmt in ("nc", "gpw", "castep", "den_fmt", "pot_fmt", "vasp_h5"):
        from .electronic import read_electronic

        return read_electronic(path, fmt, dataset)
    if fmt in ("h5", "hdf5"):
        import h5py

        with h5py.File(path) as f:
            group = f[dataset or "/"]
            return {
                key: Grid(
                    d[...],
                    d.attrs["steps"],
                    d.attrs["origin"],
                    d.attrs["periodic"],
                    d.attrs["unit"],
                )
                for key, d in group.items()
                if isinstance(d, h5py.Dataset) and d.ndim == 3
            }
    if fmt in ("mrc", "map", "ccp4"):
        import mrcfile
        from ase.geometry import cellpar_to_cell

        with mrcfile.mmap(str(path)) as f:
            h = f.header
            axes = np.argsort([h.maps, h.mapr, h.mapc])
            cell = cellpar_to_cell([*h.cella.tolist(), *h.cellb.tolist()])
            steps = cell / np.array([h.mx, h.my, h.mz])[:, None]
            origin = np.array(h.origin.tolist())
            if not origin.any():
                origin = np.array([h.nzstart, h.nystart, h.nxstart])[axes] @ steps
            values = f.data.transpose(axes)
            periodic = (np.array(values.shape) == [h.mx, h.my, h.mz]) & (0 < h.ispg <= 230)
            return {"data": Grid(values, steps, origin, periodic)}
    with path.open() as f:
        first = f.readline()
        f.seek(0)
        unit = "unknown"
        periodic = np.zeros(3, dtype=bool)
        if "ACoord" in first:
            flags = re.search(r"\bperiodic=([01]{3})\b", first)
            if flags:
                periodic = np.array([bit == "1" for bit in flags[1]])
        if "ACoord" in first and "unit=" in first:
            unit = unquote(first.split("unit=", 1)[1].split()[0])
            unit = {"e/angstrom^3": "e/Å³"}.get(unit, unit)
        if fmt in ("cube", "cub"):
            grids = _cube(f)
            for field in grids.values():
                field.unit = unit
                field.periodic = periodic.copy()
            return grids
        if fmt == "dx":
            shape = tuple(
                map(
                    int,
                    next(
                        l for l in iter(f.readline, "") if "gridpositions counts" in l
                    ).split()[-3:],
                )
            )
            origin = next(
                l for l in iter(f.readline, "") if l.startswith("origin")
            ).split()[1:]
            steps = []
            for line in iter(f.readline, ""):
                if line.strip().startswith("delta"):
                    steps.append(line.split()[1:])
                if "data follows" in line:
                    if not re.search(r"rank\s+0\s+items\s+" + str(math.prod(shape)) + r"\s+data follows\s*$", line):
                        raise ValueError("Expected an ASCII scalar OpenDX array")
                    break
            return {
                "data": Grid(
                    _values(f, shape).reshape(shape),
                    steps,
                    origin,
                    periodic=periodic,
                    unit=unit,
                )
            }
        if fmt == "xsf":
            grids = {}
            for line in iter(f.readline, ""):
                if line.strip().upper().startswith("BEGIN_DATAGRID_3D"):
                    key = line.strip()[len("BEGIN_DATAGRID_3D") :].strip("_") or str(
                        len(grids)
                    )
                    shape = tuple(map(int, f.readline().split()))
                    origin = f.readline().split()
                    cell = np.array([f.readline().split() for _ in range(3)], float)
                    grids[key] = Grid(
                        _values(f, shape).reshape(shape, order="F"),
                        cell / (np.array(shape) - 1)[:, None],
                        origin,
                        periodic=periodic,
                        unit=unit,
                    )
            if not grids:
                raise ValueError("Missing XSF datagrid")
            return grids
        return _vasp(f, (format or path.name).upper())


def write_grid(path, grid):
    """Write one channel with periodic metadata and the original sampling dimensions."""
    path = Path(path)
    fmt = path.suffix.lower()
    if fmt in (".h5", ".hdf5"):
        import h5py

        with h5py.File(path, "w") as f:
            d = f.create_dataset("data", data=grid.values, chunks=True)
            d.attrs.update(
                steps=grid.steps,
                origin=grid.origin,
                periodic=grid.periodic,
                unit=grid.unit,
            )
        return
    if np.iscomplexobj(grid.values):
        raise ValueError("Write complex grids to .h5 or export real and imaginary parts separately")
    if fmt not in (".cube", ".dx", ".xsf"):
        raise ValueError("Choose .cube, .dx, .xsf or .h5")
    shape = np.array(grid.values.shape)
    values = grid.values
    flags = "".join(str(int(bit)) for bit in grid.periodic)
    unit = "e/angstrom^3" if grid.unit == "e/Å³" else grid.unit
    with path.open("w") as f:
        print("# ACoord unit=" + quote(unit, safe="") + " periodic=" + flags, file=f)
        if fmt == ".cube":
            atoms = grid.atoms if grid.atoms is not None else Atoms()
            print("Cartesian axes in Bohr", file=f)
            print(len(atoms), *(grid.origin / Bohr), file=f)
            for n, axis in zip(shape, grid.steps):
                print(n, *(axis / Bohr), file=f)
            for atom in atoms:
                print(atom.number, 0.0, *(atom.position / Bohr), file=f)
        elif fmt == ".dx":
            print("object 1 class gridpositions counts", *shape, file=f)
            print("origin", *grid.origin, file=f)
            for axis in grid.steps:
                print("delta", *axis, file=f)
            print("object 2 class gridconnections counts", *shape, file=f)
            print(
                "object 3 class array type double rank 0 items",
                values.size,
                "data follows",
                file=f,
            )
        else:
            print("BEGIN_BLOCK_DATAGRID_3D\nACoord\nBEGIN_DATAGRID_3D_data", file=f)
            print(*shape, file=f)
            print(*grid.origin, file=f)
            for axis in grid.steps * (shape - 1)[:, None]:
                print(*axis, file=f)
        flat = values.ravel(order="F" if fmt == ".xsf" else "C")
        width = 3 if fmt == ".dx" else 6
        end = len(flat) // width * width
        np.savetxt(f, flat[:end].reshape(-1, width), fmt="%.15g")
        if end < len(flat):
            print(*flat[end:], file=f)
        if fmt == ".xsf":
            print("END_DATAGRID_3D\nEND_BLOCK_DATAGRID_3D", file=f)
        if fmt == ".dx":
            print(
                'object "field" class field\ncomponent "positions" value 1\ncomponent "connections" value 2\ncomponent "data" value 3\nend',
                file=f,
            )


def channel(grids, key=None):
    if not grids or (key is not None and key not in grids):
        raise ValueError(f"Available channels: {', '.join(grids)}")
    return grids[key] if key is not None else next(iter(grids.values()))


def load_field(source, *, key=None, format=None, dataset=None, imag=None, imag_channel=None):
    """Select a field, optionally pairing two real channels on the same grid."""
    if isinstance(source, Grid):
        field = source
        grids = None
    else:
        grids = read_grids(source, format=format, dataset=dataset)
        field = channel(grids, key)
    if imag is None and imag_channel is None:
        return field
    if imag is None:
        if grids is None:
            raise ValueError("imag_channel requires a file containing the imaginary part")
        other = channel(grids, imag_channel)
        if other is field:
            raise ValueError("Choose distinct real and imaginary channels")
    elif isinstance(imag, Grid):
        if imag_channel is not None:
            raise ValueError("Imaginary Grid already loaded, omit imag_channel")
        other = imag
    else:
        other = channel(read_grids(imag), imag_channel)
    if np.iscomplexobj(field.values) or np.iscomplexobj(other.values):
        raise ValueError("Supply one complex grid or two real grids for phase")
    return field.combine(other, factor=1j)
