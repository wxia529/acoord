"""Distance heuristics for building display bonds, independent of rendering style."""

from itertools import combinations_with_replacement
from numbers import Real

import numpy as np

from .appearance import anchor_index
from .spec import VESTA

_LIGANDS = set(VESTA["ligands"])
_INERT = set(VESTA["inert"])
_MAXIMUM = {tuple(k.split("-")): v for k, v in VESTA["cutoffs"].items()}


def normalize_rules(overrides):
    """Validate and detach unordered element-pair overrides (distances in Å)."""
    if not isinstance(overrides, dict):
        raise TypeError("bond_rules must map element pairs to distance rules")
    result = {}
    for pair, rule in overrides.items():
        if (
            not isinstance(pair, tuple)
            or len(pair) != 2
            or any(not isinstance(s, str) or s not in VESTA["covalent"] for s in pair)
        ):
            raise ValueError(f"Expected two element symbols, got {pair!r}")
        pair = tuple(sorted(pair))
        if pair in result:
            raise ValueError(f"Duplicate bond rule for {pair}")
        if (
            not isinstance(rule, dict)
            or rule.keys() - {"min_distance", "max_distance", "enabled"}
            or type(rule.get("enabled", True)) is not bool
        ):
            raise ValueError(f"Invalid bond rule for {pair}")
        low, high = rule.get("min_distance", 0), rule.get("max_distance")
        if not rule.get("enabled", True):
            if high is not None or low != 0:
                raise ValueError("Disabled bond rules do not take distance bounds")
            result[pair] = {"enabled": False}
            continue
        if any(isinstance(d, bool) or not isinstance(d, Real) for d in (low, high)) or not (
            0 <= low < high < float("inf")
        ):
            raise ValueError("Expected 0 <= min_distance < max_distance in Å")
        result[pair] = {"min_distance": float(low), "max_distance": float(high)}
    return result


def _bounds(rule):
    # An exact boundary such as 2.4 Å can become 2.4000000000000004 when
    # translating a periodic image. Keep the upper bound inclusive, lower exclusive.
    low, high = rule["min_distance"], rule["max_distance"]
    eps = min(1e-10, (high - low) / 4)
    return (low + eps if low else low), high + eps


def bond_rules(symbols, overrides=None):
    """Return directed (min, max, extension, dashed) rules. 1 is forward, 2 both."""
    rules = {}
    has_ligands = bool(symbols & _LIGANDS)
    for a, b in combinations_with_replacement(sorted(symbols - _INERT), 2):
        if has_ligands and a not in _LIGANDS and b not in _LIGANDS:
            continue
        if (
            (a in _LIGANDS and b not in _LIGANDS)
            or a == "H"
            or (a in {"O", "F", "Cl", "Br", "I"} and b != "H")
        ):
            a, b = b, a
        radius = VESTA["covalent"][a] + VESTA["covalent"][b]
        max_d = _MAXIMUM.get((a, b), _MAXIMUM.get((b, a), 1.15 * radius))
        direction = 2 if a == b or (a, b) == ("C", "O") or b not in _LIGANDS else 1
        rules[a, b] = (0.0, max_d, direction, False)
        if (a, b) == ("O", "H"):
            rules[b, a] = (max_d, 2.10, 0, True)
    for (a, b), rule in (overrides or {}).items():
        if a not in symbols or b not in symbols:
            continue
        # Replace both directions, including dashed H···O contacts. Preserve
        # the default direction of periodic completion for ordinary bonds.
        pair, mode = (a, b), 2
        for key in ((a, b), (b, a)):
            original = rules.pop(key, None)
            if original and not original[3]:
                pair, mode = key, original[2]
        if rule.get("enabled", True):
            rules[pair] = (*_bounds(rule), mode, False)
    return rules


def _display_pairs(scene, a, b, low, high):
    """Find neighbors in the actual displayed coordinates, without wrapping."""
    from scipy.spatial import cKDTree

    symbols = np.asarray(scene.symbols)
    left, right = np.flatnonzero(symbols == a), np.flatnonzero(symbols == b)
    tree = cKDTree(scene.positions[right])
    for i, local in zip(left, tree.query_ball_point(scene.positions[left], high + 1e-8)):
        for j in right[local]:
            if a == b and i >= j:
                continue
            if low < np.linalg.norm(scene.positions[i] - scene.positions[j]) <= high:
                yield tuple(sorted((int(i), int(j))))


def _update(scene, changes):
    """Keep surviving bonds in order and their index-based styles attached."""
    if not changes:
        return
    bonds = []
    indices = {}
    remap = bool(scene.bond_styles or scene.appearance_doc)
    for old, bond in enumerate(scene.bonds):
        i, j, previous = bond
        dashed = changes.pop((i, j), previous)
        if dashed is not None:
            if remap:
                indices[old] = len(bonds)
            bonds.append(bond if dashed == previous else (i, j, dashed))
    if remap and len(bonds) < len(scene.bonds):
        scene.bond_styles = {
            indices[k]: dict(r, bond=indices[k]) if "bond" in r else r
            for k, r in scene.bond_styles.items()
            if k in indices
        }
        if scene.appearance_doc is not None:
            frozen = scene.appearance_doc["frozen"].copy()
            frozen["overrides"] = [
                dict(r, bond=indices[r["bond"]]) if "bond" in r else r
                for r in frozen["overrides"]
                if "bond" not in r or r["bond"] in indices
            ]
            scene.appearance_doc = dict(scene.appearance_doc, frozen=frozen)
    bonds.extend((i, j, dashed) for (i, j), dashed in changes.items() if dashed is not None)
    scene.bonds = bonds


def set_rule(scene, a, b, options):
    """Recompute just this pair, leaving explicit additions and exclusions alone."""
    if not scene.symbols:
        raise ValueError("Bond rules require a structure with atoms")
    rules = normalize_rules({(a, b): options})
    pair, rule = next(iter(rules.items()))
    changes = {
        (i, j): None
        for i, j, _ in scene.bonds
        if (scene.symbols[i], scene.symbols[j]) in ((a, b), (b, a))
    }
    if rule.get("enabled", True):
        for key in _display_pairs(scene, *pair, *_bounds(rule)):
            changes[key] = False
    for key in scene._manual_bonds:
        changes.pop(key, None)
    _update(scene, changes)
    scene._bond_rules = scene._bond_rules | rules


def edit(scene, a, b, dashed):
    """Pin a single displayed pair. None means a persistent exclusion."""
    i, j = sorted((anchor_index(scene, a), anchor_index(scene, b)))
    if i == j or np.linalg.norm(scene.positions[i] - scene.positions[j]) < 1e-12:
        raise ValueError("A bond requires distinct atom positions")
    _update(scene, {(i, j): dashed})
    scene._manual_bonds = scene._manual_bonds | {(i, j)}
