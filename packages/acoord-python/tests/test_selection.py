"""Selections operate on concrete displayed atoms, independently of styling."""

import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np
from ase import Atoms
from ase.build import molecule

from acoord import Grid, load
from acoord.appearance import resolve
from acoord.cli import main

CIF = Path(__file__).resolve().parents[1] / "examples" / "cumof.cif"


class Selection(unittest.TestCase):
    def test_intersection_and_static_style(self):
        scene = load(molecule("H2O"))
        key = {"element": "H", "cart": {"x": (0, 0), "y": (0, 1)}, "within": (0, 1), "bonded_to": 0}
        np.testing.assert_array_equal(scene.select(**key), [1])
        np.testing.assert_array_equal(scene.select(within=(np.int64(1), 0)), [1])
        scene.style(**key, visible=False)
        np.testing.assert_array_equal(scene.select(bonded_to=0), [1, 2])
        scene.remove_bond(0, 1).add_bond(1, 2, dashed=True)
        self.assertEqual(scene.select(**key).size, 0)
        np.testing.assert_array_equal(scene.select(bonded_to=2), [0, 1])
        np.testing.assert_array_equal(resolve(scene, "ball-stick")[3], [True, False, True])
        with self.assertRaisesRegex(ValueError, "No atoms"):
            scene.style(**key, color="red")

    def test_cart_uses_scene_origin_and_combines_with_fractional_bounds(self):
        atoms = Atoms("He2", positions=[[11, 6, 1], [12, 6, 2]])
        grid = Grid(
            np.zeros((4, 4, 4)), np.eye(3), origin=[10, 5, 0], atoms=atoms, periodic=[True] * 3
        )
        scene = load(grid, boundary="cell")
        np.testing.assert_array_equal(scene.select(cart={"x": [1, 2], "z": (1, 1)}), [0])
        key = {"cart": {"x": [1, 2]}, "frac": {"a": [0.5, 1]}}
        np.testing.assert_array_equal(scene.select(**key), [1])

    def test_explicit_images_and_minimum_image_distances(self):
        scene = load(CIF)
        neighbor = (51, (0, -1, 0))
        query = {"site": 51, "within": (43, 2.0)}
        np.testing.assert_array_equal(scene.select(**query), [66])
        np.testing.assert_array_equal(scene.select(**query, mic=True), [51, 66])
        np.testing.assert_array_equal(scene.select(**query, mic=True, image=(0, 0, 0)), [51])
        np.testing.assert_array_equal(scene.select(within=(neighbor, 2.0)), [43, 66])
        np.testing.assert_array_equal(scene.select(bonded_to=neighbor), [43])
        self.assertNotIn(43, scene.select(bonded_to=51))

    def test_skew_minimum_image_does_not_wrap_open_axis(self):
        atoms = Atoms(
            "He3",
            positions=[[3.45, 1.4, 4], [6.65, 0.6, 4], [3.45, 1.4, 12]],
            cell=[[10, 0, 0], [7, 4, 0], [0, 0, 8]],
            pbc=[True, True, False],
        )
        scene = load(atoms, wrap=False)
        # (-1, 1, 0) shortens (3.2, -0.8, 0) to (0.2, 3.2, 0).
        key = {"within": (0, np.hypot(0.2, 3.2))}
        np.testing.assert_array_equal(scene.select(**key), [0])
        np.testing.assert_array_equal(scene.select(**key, mic=True), [0, 1])

    def test_json_anchors_in_cli_and_snapshot(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "out.json"
            rule = '{"within":[[51,[0,-1,0]],2],"bonded_to":[51,[0,-1,0]],"visible":false}'
            args = ["acoord", str(CIF), "--set", rule, "--save-scene", str(path)]
            with patch("sys.argv", args), redirect_stdout(io.StringIO()):
                main()
            self.assertEqual(load(path).rules, [{"index": [43], "visible": False}])

    def test_invalid_queries_do_not_change_styles(self):
        scene = load(Atoms("He", cell=[3] * 3))
        for selector in (
            {"cart": []},
            {"cart": {"xy": (0, 1)}},
            {"cart": {"a": (0, 1)}},
            {"cart": {"x": (1, 0)}},
            {"cart": {"y": (0, np.inf)}},
            {"cart": {"z": (True, 1)}},
            {"cart": {"x": [0]}},
            {"within": (0,)},
            {"within": (0, -1)},
            {"within": (0, True)},
            {"within": (0, np.nan)},
            {"within": (False, 2)},
            {"within": ((0, (0, 0, 0)), 1), "mic": True},
            {"within": (0, 1), "mic": True},
            {"within": (0, 1), "mic": 1},
            {"bonded_to": 0, "mic": True},
            {"bonded_to": (0, (0, 0, 1))},
            {"bonded_to": 99},
            {"bonded_to": (0, None)},
        ):
            with self.subTest(selector=selector), self.assertRaises((TypeError, ValueError)):
                scene.style(**selector, color="red")
        self.assertEqual(scene.rules, [])
        periodic = load(Atoms("He", cell=[3] * 3, pbc=True), boundary="cell")
        with self.assertRaisesRegex(ValueError, "displayed image"):
            periodic.select(within=((0, (1, 0, 0)), 3))
