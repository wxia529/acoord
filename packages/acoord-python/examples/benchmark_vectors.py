"""Measure mesh construction and a cold first frame. Run each size in a fresh process."""

import argparse
import json
from math import isqrt
from time import perf_counter

import numpy as np
from benchmark_frames import peak_mib

from acoord import Scene, render


def benchmark(count, backend):
    side = isqrt(count)
    scene = Scene.from_surface(
        [[0, 0, -2], [1, 0, -2], [0, 1, -2]], [[0, 1, 2]], colors=(1, 0, 0)
    )
    x, y = np.indices((side, side)).reshape(2, -1)
    origins = np.column_stack((x, y, np.zeros(count)))
    vectors = np.column_stack((np.cos(x), np.sin(y), np.ones(count)))
    start = perf_counter()
    batch = scene.add_vectors(origins, vectors, scale=0.6, colors=(0.3, 0.6, 0.8))
    built = perf_counter()
    image = render(scene, size=(800, 600), ss=1, rotate=(25, 10, 5), backend=backend)
    elapsed = perf_counter() - built
    return image, {
        "vectors": count,
        "triangles": len(batch.faces),
        "build_ms": (built - start) * 1000,
        "render_ms": elapsed * 1000,
        "peak_mib": peak_mib(),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("count", type=int, choices=(100, 10000))
    parser.add_argument("--backend", choices=("auto", "default", "egl"), default="auto")
    parser.add_argument("--png", help="Save a comparison image after measurement")
    args = parser.parse_args()
    image, metrics = benchmark(args.count, args.backend)
    print(json.dumps(metrics))
    if args.png:
        image.save(args.png)
