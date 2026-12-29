"""Plot two (001) sections with one physical scale and one linear color scale.

Run python examples/slice_panels.py [directory] with Matplotlib installed.
The example field is a synthetic sum of Gaussians.
"""

import sys
from pathlib import Path

import numpy as np

from acoord import Grid


def synthetic_field():
    """Two pairs of Gaussian lobes at different heights, with zero net charge."""
    x, y, z = np.ogrid[-3:3:121j, -3:3:121j, -2:2:41j]

    def peak(a, b, c):
        return np.exp(-((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2) / 0.84)

    values = 0.10 * (peak(-1, 0, 0) - peak(1, 0, 0)) + 0.07 * (peak(0, 1, 1) - peak(0, -1, 1))
    return Grid(values, np.diag([0.05, 0.05, 0.1]), origin=(-3, -3, -2), unit="e/Å³")


def section(grid, offset, *, quantity, cmap, limits):
    """Sample a fractional (001) offset on an axis-aligned grid in Å."""
    if not np.allclose(grid.steps, np.diag(np.diag(grid.steps))):
        raise ValueError("This example requires axis-aligned Cartesian grids")
    points, values = grid.miller((0, 0, 1), offset, size=181)
    if not np.isfinite(values).all():
        raise ValueError("The plane must lie inside the grid")
    return (quantity, grid.unit, cmap, tuple(limits)), points, values


def compare(left, right):
    """Share a colorbar only when both sections describe the same mapping."""
    from matplotlib.colors import Normalize
    from matplotlib.figure import Figure

    quantity, unit, cmap, limits = left[0]
    if left[0] != right[0] or not quantity or not unit or unit == "unknown":
        raise ValueError("Shared colors require matching quantity, known unit, colormap and limits")
    low, high = limits
    if not np.isfinite(limits).all() or low >= high:
        raise ValueError("Choose finite, increasing color limits")
    norm = Normalize(low, high)
    figure = Figure(figsize=(10.2, 5.55), dpi=150, constrained_layout=True)
    axes = figure.subplots(1, 2, sharex=True, sharey=True)
    for ax, tag, (_, points, values) in zip(axes, "ab", (left, right)):
        if values.min() < low or values.max() > high:
            raise ValueError("Expand the shared limits to cover both sections")
        x, y, z = np.moveaxis(points, -1, 0)
        mesh = ax.pcolormesh(x, y, values, shading="gouraud", norm=norm, cmap=cmap)
        ax.set(aspect="equal", xlabel="x (Å)")
        ax.set_title(f"({tag})   z = {z[0, 0]:.1f} Å", loc="left", weight="bold", pad=10)
    axes[0].set_ylabel("y (Å)")
    figure.colorbar(mesh, ax=axes, label=f"{quantity} ({unit})", shrink=0.83)
    return figure


def main(folder):
    grid = synthetic_field()
    mapping = {"quantity": "Electron density difference", "cmap": "RdBu_r", "limits": (-0.10, 0.10)}
    figure = compare(section(grid, 0.50, **mapping), section(grid, 0.75, **mapping))
    figure.suptitle("Synthetic Gaussian field  ·  (001) sections", fontsize=14)
    folder.mkdir(parents=True, exist_ok=True)
    figure.savefig(folder / "slice-panels.png", bbox_inches="tight", pad_inches=0.16)


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path("output/panels"))
