"""Distance heuristics for building display bonds, independent of rendering style."""

from itertools import combinations_with_replacement

from .spec import VESTA

_LIGANDS = set(VESTA["ligands"])
_INERT = set(VESTA["inert"])
_MAXIMUM = {tuple(k.split("-")): v for k, v in VESTA["cutoffs"].items()}


def bond_rules(symbols):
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
    return rules
