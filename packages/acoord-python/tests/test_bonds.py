"""Display bonds use actual positions and never modify the displayed atoms."""

import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from ase import Atoms
from ase.neighborlist import neighbor_list
from PIL import Image
from render_checks import assert_same_render

from acoord import Style, iter_frames, load, render, render_frames
from acoord.styles import apply

MOF = Path(__file__).resolve().parents[1] / "examples/cumof.cif"


def copper_oxygen():
    # The nearest O is across the cell boundary, 2.35 Å from Cu.
    return Atoms("CuO", positions=[[1, 2, 2], [8.65, 2, 2]], cell=[10] * 3, pbc=True)


class BondTests(unittest.TestCase):
    def test_rules_use_distances_not_radii(self):
        atoms = Atoms("He3", positions=[[0, 0, 0], [1, 0, 0], [2, 0, 0]])
        scene = load(atoms)
        self.assertEqual(scene.bonds, [])
        scene.style(site=0, radius=0.01).style(site=2, scale=4)
        radii = scene.radii.copy()
        scene.bond_rule("He", "He", min_distance=1, max_distance=2)
        self.assertEqual(scene.bonds, [(0, 2, False)])
        np.testing.assert_array_equal(scene.radii, radii)
        for preset in ("acoord", "vesta", "jmol"):
            copy = scene.with_preset(preset)
            copy.bond_rule("He", "He", max_distance=1)
            self.assertEqual(copy.bonds, [(0, 1, False), (1, 2, False)])
            self.assertEqual(scene.bonds, [(0, 2, False)])

    def test_pair_replaces_both_directions_including_hydrogen_contacts(self):
        atoms = Atoms("OH", positions=[[0, 0, 0], [1.5, 0, 0]])
        scene = load(atoms)
        self.assertEqual(scene.bonds, [(0, 1, True)])
        scene.bond_rule("H", "O", max_distance=1.6)
        self.assertEqual(scene.bonds, [(0, 1, False)])
        scene.bond_rule("O", "H", enabled=False)
        self.assertEqual(scene.bonds, [])
        self.assertEqual(load(atoms, bond_rules={("H", "O"): {"enabled": False}}).bonds, [])

    def test_periodic_completion_and_later_images(self):
        atoms = copper_oxygen()
        self.assertEqual(load(atoms).counts, (2, 2, 2))
        options = {("O", "Cu"): {"max_distance": 2.4}}
        complete = load(atoms, bond_rules=options)
        self.assertEqual(complete.counts, (2, 2, 3))
        self.assertEqual(complete.bonds, [(0, 2, False)])
        np.testing.assert_array_equal(complete.images[2], [-1, 0, 0])
        cell = load(atoms, boundary="cell", bond_rules=options)
        options["O", "Cu"]["max_distance"] = 1
        self.assertEqual(cell.bonds, [])
        cell.add_image(1, (-1, 0, 0))
        self.assertEqual(cell.bonds, complete.bonds)
        cell.bond_rule("Cu", "O", enabled=False)
        self.assertEqual(cell.bonds, [])
        np.testing.assert_allclose(cell.positions, complete.positions)
        cell.bond_rule("Cu", "O", max_distance=2.4)
        self.assertEqual(cell.bonds, complete.bonds)
        cell.add_image(1, (2, 0, 0))
        self.assertEqual(cell.bonds, complete.bonds)

    def test_periodic_threshold_roundoff(self):
        atoms = copper_oxygen()
        atoms.positions[1, 0] = 8.6
        rule = {("Cu", "O"): {"max_distance": 2.4}}
        scene = load(atoms, bond_rules=rule)
        self.assertEqual(scene.bonds, [(0, 2, False)])
        scene.bond_rule("O", "Cu", min_distance=2.4, max_distance=2.5)
        self.assertEqual(scene.bonds, [])
        atoms.positions[1, 0] -= 1e-6
        self.assertEqual(load(atoms, bond_rules=rule).bonds, [])

    def test_trajectory_recomputes_bonds_in_the_selected_coordinates(self):
        frames = [copper_oxygen(), copper_oxygen()]
        frames[1].positions[1, 0] -= 0.2
        rules = {("Cu", "O"): {"max_distance": 2.4}}
        wrapped = [s.bonds for _, s in iter_frames(frames, bond_rules=rules)]
        self.assertEqual(wrapped, [[(0, 2, False)], []])
        for mode in ("input", "unwrap"):
            kept = [s.bonds for _, s in iter_frames(frames, coordinates=mode, bond_rules=rules)]
            self.assertEqual(kept, [[], []])

    def test_periodic_display_order_is_independent_of_ase_pair_order(self):
        def reversed_pairs(*args):
            return tuple(values[::-1] for values in neighbor_list(*args))

        # The wire also has two distinct translations of the same neighbor.
        wire = Atoms("C", positions=[[0.5, 0, 0]], cell=[1.42, 0, 0], pbc=[1, 0, 0])
        for source in (MOF, wire):
            expected = load(source)
            with patch("acoord.scene.neighbor_list", side_effect=reversed_pairs):
                actual = load(source)
            np.testing.assert_array_equal(actual.site_ids, expected.site_ids)
            np.testing.assert_array_equal(actual.images, expected.images)
            self.assertEqual(actual.bonds, expected.bonds)

    def test_explicit_images_and_manual_precedence(self):
        original = load(MOF)
        scene = original.with_preset("jmol")
        target = (51, (0, -1, 0))
        self.assertEqual(scene.select(site=51, image=target[1]).tolist(), [66])
        self.assertIn((43, 66, False), original.bonds)
        self.assertIn(43, scene.select(bonded_to=target))
        scene.remove_bond(43, target).remove_bond(target, 43)
        self.assertNotIn(43, scene.select(bonded_to=target))
        self.assertEqual(len(scene.bonds), len(original.bonds) - 1)
        scene.add_bond(51, 43).add_bond(43, 51, dashed=True)
        scene.bond_rule("Cu", "N", enabled=False)
        self.assertIn((43, 51, True), scene.bonds)
        scene.bond_rule("N", "Cu", max_distance=2.4)
        self.assertNotIn((43, 66, False), scene.bonds)
        self.assertIn((43, 51, True), scene.bonds)
        self.assertIn(51, scene.select(bonded_to=43))
        self.assertIn((43, 66, False), original.bonds)
        np.testing.assert_array_equal(scene.images, original.images)
        np.testing.assert_array_equal(scene.site_ids, original.site_ids)

    def test_site_is_not_display_index_and_distinct_images_can_connect(self):
        atoms = Atoms("He2", positions=[[0, 0, 0], [2, 0, 0]], cell=[8, 9, 10], pbc=[1, 0, 0])
        scene = load(atoms, boundary="closed")
        self.assertEqual(scene.site_ids.tolist(), [0, 0, 1])
        scene.add_bond(0, 1).add_bond(0, (0, (1, 0, 0)))
        self.assertEqual(scene.bonds, [(0, 2, False), (0, 1, False)])
        scene.remove_bond((0, (1, 0, 0)), 0)
        self.assertEqual(scene.bonds, [(0, 2, False)])

    def test_styles_stay_with_surviving_bonds(self):
        atoms = Atoms("CCO", positions=[[0, 0, 0], [1.4, 0, 0], [2.6, 0, 0]])
        scene = load(atoms)
        index = scene.bonds.index((1, 2, False))
        style = Style().override(site=2, radius=0.11)
        style.override(bond=1 - index, visible=False).override(bond=index, radius=0.18)
        scene.configure(appearance=style)
        scene.bond_rule("C", "C", enabled=False)
        scene.add_bond(0, 2)
        self.assertEqual(scene.bonds, [(1, 2, False), (0, 2, False)])
        styled = apply(scene, scene.appearance_doc["frozen"])
        self.assertEqual(styled.bond_styles, {0: {"bond": 0, "radius": 0.18}})
        self.assertEqual(styled.rules, [{"index": [2], "radius": 0.11}])
        self.assertEqual(len(style.overrides), 3)

    def test_manual_removal_remaps_bond_styles_and_replays(self):
        scene = load(Atoms("He3", positions=[[0, 0, 0], [1, 0, 0], [2, 0, 0]]))
        style = Style().override(bond=0, visible=False).override(bond=1, color="#00ff00")
        scene.add_bond(0, 1).add_bond(1, 2).configure(appearance=style)
        resolved = apply(scene, scene.appearance_doc["frozen"])
        resolved.remove_bond(1, 0).add_bond(0, 2)
        self.assertEqual(resolved.bond_styles, {0: {"bond": 0, "color": "#00ff00"}})
        self.assertEqual(len(scene.appearance_doc["frozen"]["overrides"]), 2)
        scene.remove_bond(1, 0).add_bond(0, 2)
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "styled.json"
            scene.save(path)
            restored = load(path)
        self.assertEqual(restored.bonds, [(1, 2, False), (0, 2, False)])
        self.assertEqual(
            apply(restored, restored.appearance_doc["frozen"]).bond_styles, resolved.bond_styles
        )

    def test_snapshot_keeps_manual_and_future_image_rules(self):
        scene = load(copper_oxygen(), boundary="cell")
        scene.bond_rule("Cu", "O", max_distance=2.4).add_bond(0, 1, dashed=True)
        scene.add_image(1, (-1, 0, 0)).remove_bond(0, (1, (-1, 0, 0)))
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "edit.json"
            scene.save(path)
            restored = load(path)
            self.assertEqual(restored.bonds, [(0, 1, True)])
            restored.add_image(0, (1, 0, 0))
            self.assertEqual(restored.bonds, [(0, 1, True), (1, 3, False)])
            restored.bond_rule("O", "Cu", max_distance=2.5)
            self.assertEqual(restored.bonds, [(0, 1, True), (1, 3, False)])
            with self.assertRaisesRegex(ValueError, "original structure"):
                load(path, bond_rules={})
            doc = json.loads(path.read_text())
            for bad in ({"manual_bonds": [[0, 3]]}, {"bond_rules": {"O-Cu": {}}}):
                path.write_text(json.dumps(doc | bad))
                with self.assertRaises(ValueError):
                    load(path)

    def test_invalid_rules_and_endpoints_are_atomic(self):
        atoms = copper_oxygen()
        scene = load(atoms)
        for rule in (
            {},
            {"max_distance": float("nan")},
            {"max_distance": float("inf")},
            {"max_distance": True},
            {"min_distance": -1, "max_distance": 2},
            {"min_distance": 1, "max_distance": 1},
            {"enabled": 0},
            {"enabled": False, "max_distance": 3},
        ):
            with self.subTest(rule=rule), self.assertRaises(ValueError):
                scene.bond_rule("Cu", "O", **rule)
        disabled = {"enabled": False}
        for rules in (
            {("Cu", "O"): disabled, ("O", "Cu"): disabled},
            {("Xx", "O"): disabled},
            {("Cu", "O"): {"radius": 1}},
            {"Cu-O": disabled},
        ):
            with self.assertRaises(ValueError):
                load(atoms, bond_rules=rules)
        for ref in (0, False, 1.0, 12, (1, (-1, 0, 0)), (1, (1, 0, 1.5))):
            with self.assertRaises((ValueError, TypeError)):
                scene.add_bond(0, ref)
        with self.assertRaises(ValueError):
            scene.add_bond(0, 1, dashed=1)
        self.assertEqual(scene.bonds, [])
        self.assertEqual(scene.counts, (2, 2, 2))

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires GL")
    def test_rendered_rule_and_explicit_edit(self):
        atoms = Atoms("He2", positions=[[0, 0, 0], [2, 0, 0]])
        options = {"size": (128, 96), "ss": 1, "axes": False}
        scene = load(atoms)
        bare = render(scene, **options)
        rules = {("He", "He"): {"max_distance": 2}}
        direct = render(atoms, bond_rules=rules, **options)
        self.assertNotEqual(bare.getpixel((64, 48)), direct.getpixel((64, 48)))
        assert_same_render(render(scene.add_bond(1, 0), **options), direct)
        assert_same_render(render(scene.remove_bond(0, 1), **options), bare)
        with TemporaryDirectory() as tmp:
            render_frames([atoms], tmp, camera="independent", bond_rules=rules, **options)
            with Image.open(Path(tmp) / "frame_0000.png") as frame:
                assert_same_render(frame, direct)
