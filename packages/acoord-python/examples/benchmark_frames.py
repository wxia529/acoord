"""Run with 100 and 1000 separately to compare fresh processes, optionally with --maps."""

import argparse
import json
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

import numpy as np
from ase.build import molecule

from acoord import Camera, iter_frames, render_many, save_image


def peak_mib():
    """Process high-water mark in MiB, including the renderer and native libraries."""
    if sys.platform in ("linux", "darwin"):
        import resource

        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return peak / (1024 if sys.platform == "linux" else 1024**2)
    if sys.platform == "win32":
        import ctypes as ct
        from ctypes import wintypes as wt

        class MemoryCounters(ct.Structure):
            # PROCESS_MEMORY_COUNTERS has two DWORDs then eight SIZE_T fields.
            _fields_ = [
                ("cb", wt.DWORD),
                ("PageFaultCount", wt.DWORD),
                ("PeakWorkingSetSize", ct.c_size_t),
                ("other", ct.c_size_t * 7),
            ]

        counters = MemoryCounters()
        counters.cb = ct.sizeof(counters)
        kernel = ct.WinDLL("kernel32", use_last_error=True)
        kernel.GetCurrentProcess.restype = wt.HANDLE
        query = kernel.K32GetProcessMemoryInfo
        query.argtypes = (wt.HANDLE, ct.POINTER(MemoryCounters), wt.DWORD)
        query.restype = wt.BOOL
        if not query(kernel.GetCurrentProcess(), ct.byref(counters), counters.cb):
            raise ct.WinError(ct.get_last_error())
        return counters.PeakWorkingSetSize / 1024**2
    return None


def benchmark(n, *, maps=False, backend="auto"):
    """Write a synthetic XYZ and stream every frame to PNG, including disk I/O."""
    if n < 2:
        raise ValueError("Choose at least two frames")
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        path = folder / "water.xyz"
        water = molecule("H2O")
        with path.open("w") as stream:
            for i in range(n):
                print(3, "synthetic water translation", sep="\n", file=stream)
                for symbol, point in zip(water.symbols, water.positions):
                    print(symbol, *(point + [0.3 * np.sin(i / 5), 0, 0]), file=stream)

        def scenes():
            for _, scene in iter_frames(path):
                yield scene

        start = perf_counter()
        size = (160, 120)
        camera = Camera.fit(scenes(), size=size, view="end")
        ready = perf_counter()
        map_bytes = 8 * size[0] * size[1] if maps else 0
        frames = render_many(
            scenes(),
            camera=camera,
            ss=1,
            backend=backend,
            return_result=maps,
            atom_id_map=maps,
            depth_map=maps,
            max_map_bytes=map_bytes if maps else None,
        )
        count = 0
        with closing(frames):
            for result in frames:
                if maps and result.map_nbytes != map_bytes:
                    raise RuntimeError("Unexpected per-frame map size")
                save_image(result.image if maps else result, folder / f"{count:04d}.png")
                del result
                count += 1
                if count == 1:
                    first = perf_counter()
        end = perf_counter()
        if count != n:
            raise RuntimeError(f"Expected {n} frames, received {count}")
        return {
            "platform": sys.platform,
            "backend": backend,
            "frames": n,
            "size": size,
            "map_bytes_per_frame": map_bytes,
            "preflight_s": ready - start,
            "first_ms": (first - ready) * 1000,
            "remaining_ms_per_frame": (end - first) * 1000 / (n - 1),
            "peak_mib": peak_mib(),
        }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("frames", type=int)
    parser.add_argument("--maps", action="store_true", help="Read both ID and depth per frame")
    parser.add_argument("--backend", choices=("auto", "egl", "default"), default="auto")
    parser.add_argument("--json", action="store_true", help="Print machine-readable metrics")
    args = parser.parse_args()
    stats = benchmark(args.frames, maps=args.maps, backend=args.backend)
    if args.json:
        print(json.dumps(stats, allow_nan=False))
    else:
        print(
            "{frames} frames, preflight {preflight_s:.3f} s, first {first_ms:.1f} ms, "
            "remaining {remaining_ms_per_frame:.2f} ms/frame".format(**stats)
        )
        if stats["peak_mib"] is not None:
            print("Peak RSS {peak_mib:.2f} MiB".format(**stats))
