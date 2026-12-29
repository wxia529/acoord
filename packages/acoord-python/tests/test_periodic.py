"""Cross-check physical minimum-image choices without using ASE's MIC routine."""

import unittest
from itertools import product

import numpy as np
from ase import Atoms

from acoord import angle, dihedral, distance, iter_frames, load
from acoord._periodic import minimum_image


def enumerate_shortest(vectors, cell, periodic):
    """Exhaustively search original cell shifts for the small displacements below."""
    axes = [range(-8, 9) if enabled else (0,) for enabled in periodic]
    offsets = np.array(list(product(*axes))) @ cell
    choices = vectors[:, None, :] + offsets
    shortest = np.linalg.norm(choices, axis=-1).argmin(axis=1)
    return choices[np.arange(len(vectors)), shortest]


class MinimumImages(unittest.TestCase):
    def test_all_nonempty_periodic_subspaces(self):
        # Tilt all three Cartesian axes and use a non-reduced basis.
        cell = np.array([[6, 2, 1], [13, 8, 1], [5, 2, 8]], float)
        rng = np.random.default_rng(431)
        vectors = rng.uniform(-1, 1, (24, 3)) @ cell
        for flags in product([False, True], repeat=3):
            if any(flags):
                with self.subTest(pbc=flags):
                    expected = enumerate_shortest(vectors, cell, flags)
                    actual, _ = minimum_image(vectors, cell, flags)
                    np.testing.assert_allclose(actual, expected, atol=1e-12)

    def test_nonreduced_cell_measurements(self):
        cell = np.array([[10, 0, 0], [7, 4, 0], [0, 0, 8]])
        points = np.array([[3.45, 1.4, 4], [6.65, 0.6, 4], [6, 0, 3], [7, 0, 1]])
        atoms = Atoms("He4", positions=points, cell=cell, pbc=True)
        scene = load(atoms, wrap=False)
        # The first bond is shorter across (-1,1,0) despite its direct length
        # already being less than half of each original lattice vector.
        vectors = enumerate_shortest(np.diff(points, axis=0), cell, atoms.pbc)
        np.testing.assert_allclose(vectors[0], [0.2, 3.2, 0])
        chain = Atoms("He4", positions=np.cumsum(np.vstack(([0, 0, 0], vectors)), axis=0))
        self.assertAlmostEqual(distance(scene, 0, 1, mic=True), chain.get_distance(0, 1))
        self.assertAlmostEqual(angle(scene, 0, 1, 2, mic=True), chain.get_angle(0, 1, 2))
        torsion = (chain.get_dihedral(0, 1, 2, 3) + 180) % 360 - 180
        self.assertAlmostEqual(dihedral(scene, 0, 1, 2, 3, mic=True), torsion)
        self.assertAlmostEqual(distance(scene, 0, 1), atoms.get_distance(0, 1))
        np.testing.assert_allclose(scene.cell, cell)
        steps = [atoms[i : i + 1] for i in range(len(atoms))]
        unwrapped = [s.positions[0] for _, s in iter_frames(steps, coordinates="unwrap")]
        np.testing.assert_allclose(unwrapped, chain.positions + points[0], atol=1e-12)

    def test_open_axis_tilt_does_not_shift_atoms(self):
        for tilt in (0, 10, -25):
            atoms = Atoms(
                "He2",
                positions=[[0, 0, 0], [0, 0, 8]],
                cell=[[5, 0, 0], [0, 5, 0], [tilt, 0, 10]],
                pbc=(True, True, False),
            )
            with self.subTest(tilt=tilt):
                for wrap in (True, False):
                    self.assertAlmostEqual(distance(load(atoms, wrap=wrap), 0, 1, mic=True), 8)
                _, last = list(iter_frames([atoms[:1], atoms[1:]], coordinates="unwrap"))[-1]
                np.testing.assert_allclose(last.positions, [[0, 0, 8]], atol=1e-12)

    def test_changing_vacuum_does_not_drag_stationary_atoms(self):
        for periodic in [(True, True, False), (True, False, False)]:
            frames = [
                Atoms(
                    "He",
                    positions=[[0, 1, 8]],
                    pbc=periodic,
                    cell=[[5, 0, 0], [0, 5, 0], [tilt, tilt, height]],
                )
                for tilt, height in [(0, 10), (10, 10), (-20, 13)]
            ]
            for _, scene in iter_frames(frames, coordinates="unwrap"):
                np.testing.assert_allclose(scene.positions, [[0, 1, 8]], atol=1e-12)

    def test_unwrap_reordered_ids_with_stride_and_changing_cell(self):
        first = Atoms(
            "He2",
            positions=[[0.3, 0.3, 0], [1.5, 1, 0]],
            cell=[[3, 0, 0], [0, 3, 0], [22, 0, 10]],
            pbc=(True, True, False),
        )
        first.new_array("id", np.array([1, 2]))
        middle = first[[1, 0]]
        middle.positions[1] = [2.5, 0.3, 1.1]  # shortest x step is -0.8 Å
        last = middle.copy()
        last.set_cell(middle.cell.array * 2, scale_atoms=True)
        last.positions[1, 0] = 2.8  # a further -2.2 Å after cell doubling
        frames = list(iter_frames([first, middle, last], step=2, coordinates="unwrap"))
        self.assertEqual([i for i, _ in frames], [0, 2])
        end = frames[-1][1]
        np.testing.assert_allclose(end.positions, [[3, 2, 0], [-3.2, 0.6, 2.2]], atol=1e-12)
        np.testing.assert_allclose(end.source_positions, last.positions)

    def test_multiple_chunks_and_skew_image_tie(self):
        cell = np.array([[10, 0, 0], [7, 4, 0], [0, 0, 8]])
        vectors = np.tile([3.2, -0.8, 0], (4097, 1))
        vectors[-1] = (cell[1] - cell[0]) / 2
        result, ambiguous = minimum_image(vectors, cell, [True] * 3)
        np.testing.assert_allclose(result[:-1], np.tile([0.2, 3.2, 0], (4096, 1)), atol=1e-12)
        self.assertAlmostEqual(np.linalg.norm(result[-1]), 2.5)
        self.assertTrue(ambiguous)
