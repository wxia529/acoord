"""Connected fragments follow topology. Coordination follows drawable bonds."""

import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np
from ase import Atoms
from ase.build import molecule
from ase.io import write

from acoord import Style, load
from acoord.cli import main


def across_cell():
    atoms = Atoms("He2", positions=[[0.1, 1, 1], [3.9, 1, 1]], cell=[4] * 3, pbc=True)
    return load(atoms, bond_rules={("He", "He"): {"max_distance": 1}})


class GraphSelection(unittest.TestCase):
    def test_fragments_include_anchor_and_recompute_after_bond_edits(self):
        scene = load(molecule("H2O") + Atoms("He", positions=[[8, 0, 0]]))
        np.testing.assert_array_equal(scene.select(fragment=3), [3])
        np.testing.assert_array_equal(scene.select(fragment=1, element="H"), [1, 2])
        np.testing.assert_array_equal(scene.select(fragment=2, coordination=2), [0])
        scene.add_bond(1, 3, dashed=True)
        np.testing.assert_array_equal(scene.select(fragment=2), [0, 1, 2, 3])
        np.testing.assert_array_equal(scene.select(coordination=(2, 3)), [0, 1])
        scene.remove_bond(0, 1)
        np.testing.assert_array_equal(scene.select(fragment=1), [1, 3])
        np.testing.assert_array_equal(scene.select(fragment=2), [0, 2])
        scene.bond_rule("O", "H", enabled=False)
        np.testing.assert_array_equal(scene.select(coordination=0), [0, 2])
        np.testing.assert_array_equal(scene.select(coordination=np.int64(1)), [1, 3])

    def test_cross_boundary_instances_stay_distinct(self):
        scene = across_cell()
        neighbor = (1, (-1, 0, 0))
        np.testing.assert_array_equal(scene.select(fragment=0), [0, 2])
        np.testing.assert_array_equal(scene.select(fragment=neighbor, site=0), [0])
        np.testing.assert_array_equal(scene.select(fragment=1), [1, 3])
        scene.style(fragment=[1, [-1, 0, 0]], coordination=[1, 2], visible=False)
        np.testing.assert_array_equal(scene.select(coordination=1), [1, 3])
        np.testing.assert_array_equal(scene.select(fragment=neighbor), [0, 2])
        scene.add_image(0, (3, 0, 0))
        np.testing.assert_array_equal(scene.select(coordination=0), [4])
        scene.add_bond(0, (0, (3, 0, 0)))
        self.assertEqual(scene.rules, [{"index": [0, 2], "visible": False}])
        np.testing.assert_array_equal(scene.select(fragment=0), [0, 2, 4])
        np.testing.assert_array_equal(scene.select(coordination=0), [4])

    def test_hidden_center_and_mixed_representations(self):
        scene = load(molecule("H2O")).style(site=0, visible=False)
        np.testing.assert_array_equal(scene.select(coordination=0), [1, 2])
        np.testing.assert_array_equal(scene.select(fragment=2), [0, 1, 2])
        np.testing.assert_array_equal(scene.select(bonded_to=0), [1, 2])
        scene.style(site=0, visible=True).configure(style="spacefill")
        np.testing.assert_array_equal(scene.select(coordination=0), [0, 1, 2])
        scene.style(site=1, style="ball-stick")
        np.testing.assert_array_equal(scene.select(coordination=1), [0, 1])
        scene.style(site=0, style="ball-stick")
        np.testing.assert_array_equal(scene.select(coordination=1, bonded_to=0), [1, 2])
        scene.bond_styles[0] = {"visible": False}
        np.testing.assert_array_equal(scene.select(coordination=0), [scene.bonds[0][1]])

    def test_config_precedence_and_replay(self):
        scene = load(molecule("H2O"))
        _, neighbor, _ = scene.bonds[0]
        style = Style().override(bond=0, visible=True).override(index=neighbor, visible=False)
        style.bonds.visible = False
        scene.configure(appearance=style)
        self.assertFalse(scene.select(coordination=1).size)
        scene.style(index=neighbor, visible=True)
        np.testing.assert_array_equal(scene.select(coordination=1), [0, neighbor])
        self.assertEqual(scene.rules, [{"index": [neighbor], "visible": True}])
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "scene.json"
            scene.save(path)
            restored = load(path)
            np.testing.assert_array_equal(restored.select(coordination=1), [0, neighbor])
            np.testing.assert_array_equal(restored.select(fragment=0), [0, 1, 2])

    def test_cli_uses_previous_rules_for_coordination(self):
        with tempfile.TemporaryDirectory() as folder:
            xyz, out = Path(folder) / "water.xyz", Path(folder) / "scene.json"
            write(xyz, molecule("H2O"))
            first = '{"site":1,"visible":false}'
            second = '{"fragment":[0,[0,0,0]],"coordination":[1,2],"scale":1.3}'
            args = ["acoord", str(xyz), "--set", first, "--set", second, "--save-scene", str(out)]
            with patch("sys.argv", args), redirect_stdout(io.StringIO()):
                main()
            self.assertEqual(load(out).rules[-1], {"index": [0, 2], "scale": 1.3})

    def test_long_cycle_needs_no_recursion_or_dense_matrix(self):
        n = 3000
        scene = load(Atoms(f"He{n}", positions=np.arange(3 * n).reshape(-1, 3)))
        scene.bonds = [(i, i + 1, False) for i in range(n - 1)] + [(0, n - 1, False)]
        selected = scene.select(fragment=0, coordination=2, cart={"x": [0, 6]})
        np.testing.assert_array_equal(selected, [0, 1, 2])

    def test_invalid_queries_do_not_change_rules(self):
        scene = across_cell()
        invalid = [True, np.bool_(False), -1, 0.5, "1", [1], [3, 1], [-1, 2], [1, True], [1, 2, 3]]
        for n in invalid:
            with self.subTest(n=n), self.assertRaisesRegex(ValueError, "coordination"):
                scene.style(coordination=n, visible=False)
        for anchor in (True, 2, (0, None), [1, [0, 1, 0]], (1, (0, 0.1, 0))):
            with self.subTest(anchor=anchor), self.assertRaises((TypeError, ValueError)):
                scene.style(fragment=anchor, visible=False)
        with self.assertRaisesRegex(ValueError, "No atoms"):
            scene.style(coordination=9, visible=False)
        self.assertEqual(scene.rules, [])
