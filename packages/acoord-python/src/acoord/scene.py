"""Expand crystal symmetry and build a finite, shared set of periodic images."""

import warnings
from dataclasses import dataclass, field, replace
from itertools import product
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.io import read
from ase.io.vasp import read_vasp_configuration
from ase.neighborlist import neighbor_list

from . import appearance, snapshot
from .bonds import bond_rules
from .presets import DEFAULT_PRESET, Material, get_preset


@dataclass
class Scene:
    cell: np.ndarray
    positions: np.ndarray
    symbols: list[str]
    radii: np.ndarray
    colors: np.ndarray
    bonds: list[tuple[int, int, bool]]
    counts: tuple[int, int, int]
    palette: str
    surfaces: list
    site_ids: np.ndarray
    metadata: dict = field(default_factory=dict)
    view: appearance.View = field(default_factory=appearance.View)
    rules: list = field(default_factory=list)
    material: Material = field(default_factory=Material)

    @property
    def preset(self):
        """Name of the active preset, or embedded for a legacy snapshot."""
        return self.palette

    def with_preset(self, name):
        """Return an independent styled view sharing the original geometry."""
        return replace(self, rules=self.rules.copy()).configure(preset=name)

    def configure(self, *, preset=None, **settings):
        """Set persistent view defaults and return this scene."""
        view = self.view.updated(**settings)
        if preset is not None:
            theme = get_preset(preset)
            self.radii, self.colors = theme.elements(self.symbols)
            self.palette, self.material = theme.name, theme.material
        self.view = view
        return self

    def select(self, **selector):
        """Return zero-based display indices matching all selectors."""
        return appearance.select(self, **selector)

    def style(self, **kwargs):
        """Append a local display rule without modifying the underlying atoms."""
        self.rules.append(appearance.rule(self, **kwargs))
        return self

    def save(self, path):
        """Save a self-contained JSON snapshot of this scene and its defaults."""
        snapshot.save(self, path)


def load(source, *, preset=None, boundary="complete", iso=None, unit="bohr"):
    """Read an ASE Atoms, CIF, POSCAR or a VASP volume with a positive iso threshold."""
    if isinstance(source, (str, Path)) and Path(source).suffix.lower() == ".json":
        if iso is not None or boundary != "complete" or unit != "bohr":
            raise ValueError("Use the original structure to change input parameters")
        return snapshot.restore(source).configure(preset=preset)
    theme = get_preset(DEFAULT_PRESET if preset is None else preset)
    if boundary not in ("complete", "closed", "cell"):
        raise ValueError("Unknown boundary")
    surfaces = []
    volume = iso is not None or (
        not isinstance(source, Atoms)
        and Path(source).name.upper().startswith(("CHG", "DELTA_CHG"))
    )
    if volume:
        if isinstance(source, Atoms):
            raise ValueError("iso needs a VASP density file")
        with open(source) as f:
            atoms = read_vasp_configuration(f)
            if iso is not None:
                from .volume import contours

                surfaces = contours(f, atoms.cell.array, iso, unit)
    else:
        atoms = source.copy() if isinstance(source, Atoms) else read(source)
    if (
        not len(atoms)
        or atoms.cell.rank != 3
        or not atoms.pbc.all()
        or abs(atoms.cell.volume) < 1e-9
    ):
        raise ValueError("Expected a nonempty 3D periodic crystal")
    if any(
        len(o) > 1 or min(o.values()) < 0.9999
        for o in atoms.info.get("occupancy", {}).values()
    ):
        warnings.warn("Partial occupancy: only the dominant element per site is drawn.")
    cell = atoms.cell.array
    frac = atoms.get_scaled_positions() % 1
    frac[np.minimum(frac, 1 - frac) < 1e-7] = 0
    atoms.set_scaled_positions(frac)
    sym = atoms.get_chemical_symbols()
    rules = bond_rules(set(sym))
    # Each distinct translation is keyed by the original site and integer offset.
    sites = {}
    for i, p in enumerate(frac):
        for shift in product(
            *[(0, 1) if x == 0 and boundary != "cell" else (0,) for x in p]
        ):
            sites[i, shift] = len(sites)
    closed = len(sites)
    cut = max((r[1] for r in rules.values()), default=0)
    graph = [[] for _ in atoms]
    if cut:
        for i, j, s, d in zip(*neighbor_list("ijSd", atoms, cut + 1e-8)):
            for reverse in (False, True):
                pair = (sym[j], sym[i]) if reverse else (sym[i], sym[j])
                if pair not in rules:
                    continue
                low, high, mode, dashed = rules[pair]
                if low < d <= high:
                    graph[i].append(
                        (j, s, mode == 2 or (mode == 1 and not reverse), dashed)
                    )
                    break
    if boundary == "complete":
        for i, t in list(sites):
            for j, s, extend, _ in graph[i]:
                if extend:
                    sites.setdefault((j, tuple(s + t)), len(sites))
        # Complete pendant hydrogens on external ligands without growing
        # the periodic framework recursively.
        for i, t in list(sites)[closed:]:
            for j, s, extend, dashed in graph[i]:
                if extend and not dashed and sym[j] == "H":
                    sites.setdefault((j, tuple(s + t)), len(sites))
    bonds = []
    for (i, t), a in sites.items():
        for j, s, _, dashed in graph[i]:
            b = sites.get((j, tuple(s + t)))
            if b is not None and a < b and (not dashed or b < closed):
                bonds.append((a, b, dashed))
    names = [sym[i] for i, t in sites]
    coords = np.array([frac[i] + t for i, t in sites]) @ cell
    radii, colors = theme.elements(names)
    return Scene(
        cell,
        coords,
        names,
        radii,
        colors,
        bonds,
        (len(atoms), closed, len(names)),
        theme.name,
        surfaces,
        np.array([i for i, t in sites]),
        material=theme.material,
        metadata={"boundary": boundary, "iso": iso, "unit": unit},
    )
