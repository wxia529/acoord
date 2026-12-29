"""Check all file destinations before a multi-output operation starts."""

import errno
import os
import shutil
from contextlib import suppress
from pathlib import Path


def input_paths(source, fmt=None):
    """Include the lattice companion that the VASP HDF5 reader may open."""
    if not isinstance(source, (str, Path)):
        return ()
    path = Path(source)
    if (fmt is None and path.name.lower() == "vaspwave.h5") or (fmt or "").lower() == "vasp_h5":
        lattice = path.with_name("vaspout.h5")
        if lattice.exists():
            return path, lattice
    return (path,)


def check_paths(inputs, outputs):
    """Reject aliased input/output files and mutually conflicting destinations."""
    used = [Path(path).resolve() for path in inputs if path is not None]
    for output in outputs:
        if output is None:
            continue
        path = Path(output).resolve()
        if path.exists() and not path.is_file():
            raise ValueError(f"Expected a file destination: {output}")
        for other in used:
            if (
                path == other
                or path in other.parents
                or other in path.parents
                or (path.exists() and other.exists() and path.samefile(other))
            ):
                raise ValueError(f"Choose a separate output for {output} (conflicts with {other})")
        used.append(path)


def publish(staged, path, overwrite):
    """Publish a completed file without clobbering a concurrent writer."""
    if overwrite:
        staged.replace(path)
        return
    try:
        os.link(staged, path)
        return
    except OSError as exc:
        # Filesystems such as FAT report EPERM on Linux, or Windows errors
        # ERROR_INVALID_FUNCTION / ERROR_NOT_SUPPORTED for unsupported links.
        unsupported = {"EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"}
        if errno.errorcode.get(exc.errno) not in unsupported and getattr(
            exc, "winerror", None
        ) not in (1, 50):
            raise

    # Exclusive creation still protects a destination created during encoding.
    # Only clean up the file created here if writing or closing it fails.
    created = None
    with staged.open("rb") as src:
        try:
            with path.open("xb") as dst:
                created = os.fstat(dst.fileno())
                shutil.copyfileobj(src, dst)
        except BaseException:
            with suppress(FileNotFoundError):
                if created is not None and os.path.samestat(created, path.lstat()):
                    path.unlink()
            raise
