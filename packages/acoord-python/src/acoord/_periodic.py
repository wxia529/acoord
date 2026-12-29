"""Lattice geometry shared by loading, selection, measurement and trajectories."""

from itertools import product

import numpy as np
from ase.geometry import minkowski_reduce


def cell_rank(cell, periodic=None):
    """Count independent supplied lattice vectors. A zero row means an absent axis."""
    present = np.any(cell != 0, axis=1)
    rank = int(present.sum())
    if rank == 3:
        measure = abs(np.linalg.det(cell))
    elif rank == 2:
        measure = np.linalg.norm(np.cross(*cell[present]))
    else:
        measure = np.linalg.norm(cell)
    if measure < 1e-9:
        rank = 0
    if periodic is not None and np.any(periodic):
        if np.any(periodic & ~present):
            raise ValueError("Each periodic axis requires a nonzero cell vector")
        if not rank:
            raise ValueError("Nonzero cell vectors must be linearly independent")
    return rank


def fractional_coordinates(positions, cell):
    """Project onto the supplied lattice span, leaving absent axes at zero."""
    dual = np.linalg.inv(cell) if np.all(np.any(cell != 0, axis=1)) else np.linalg.pinv(cell)
    return positions @ dual


def minimum_image(vectors, cell, periodic):
    """Return shortest Cartesian vectors and whether any image choice is ambiguous."""
    periodic = np.asarray(periodic, bool)
    reduced, _ = minkowski_reduce(cell, pbc=periodic)
    basis = np.asarray(reduced)[periodic]

    # Project onto the periodic span only. An oblique open vector must never
    # introduce a lattice shift, even for a displacement far outside the slab.
    fractional = vectors @ np.linalg.pinv(basis)
    nearest = vectors - np.rint(fractional) @ basis

    # For a Minkowski-reduced basis in 1–3 dimensions, Voronoi neighbours
    # occur among these adjacent translations. Prefer the origin on a tie.
    shifts = np.array(list(product((0, -1, 1), repeat=len(basis)))) @ basis
    length2 = np.einsum("ij,ij->i", shifts, shifts)
    ambiguous = False
    for start in range(0, len(nearest), 4096):
        block = nearest[start : start + 4096]
        # Compare changes in squared length. The common open-axis contribution
        # cancels, and the temporary array has at most 4096 x 27 entries.
        cost = 2 * (block @ shifts.T) + length2
        block += shifts[cost.argmin(axis=1)]
        # A tie occurs on the perpendicular bisector of two lattice images.
        if not ambiguous:
            projected = 2 * (block @ shifts[1:].T)
            ambiguous = bool(np.isclose(projected, length2[1:], atol=1e-9).any())
    return nearest, ambiguous
