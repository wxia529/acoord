"""Expand crystal symmetry and build a finite, shared set of periodic images."""

import warnings
from dataclasses import dataclass, field, replace
from itertools import product
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.io import read
from ase.neighborlist import neighbor_list

from . import appearance, snapshot
from .grid import Grid
from .bonds import bond_rules
from .presets import DEFAULT_PRESET, Material, get_preset, surface_rgb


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
    spacefill_radii: np.ndarray | None = None

    # None entries identify explicit RGB or per-vertex potential colours.
    surface_signs: list = field(default_factory=list)

    mesh_signs: list = field(default_factory=list)
    appearance_doc: dict | None = None
    bond_styles: dict = field(default_factory=dict)

    @property
    def preset(self):
        """Name of the active preset, or embedded for a legacy snapshot."""
        return self.appearance_doc["extends"] if self.appearance_doc else self.palette

    def with_preset(self, name):
        """Return an independent styled view sharing the original geometry."""
        return replace(self, rules=self.rules.copy()).configure(preset=name)

    def configure(self, *, preset=None, appearance=None, **settings):
        """Set persistent view defaults and return this scene."""
        view = self.view.updated(**settings)
        if appearance is not None:
            from .styles import Style

            if preset is not None or not isinstance(appearance, Style):
                raise ValueError("Use a Style without preset")
            self.appearance_doc = appearance.document(frozen=True)
        if preset is None and self.appearance_doc and "cell" in settings:
            # An explicit view setting takes priority over the style default.
            from copy import deepcopy

            self.appearance_doc = deepcopy(self.appearance_doc)
            self.appearance_doc["frozen"]["cell"]["visible"] = view.cell
        if preset is not None:
            theme = get_preset(preset)
            self.appearance_doc = None
            self.radii, self.colors = theme.elements(self.symbols)
            self.spacefill_radii = theme.spacefill(self.symbols)
            self.palette, self.material = theme.name, theme.material
            if self.surface_signs:
                self.surfaces = [
                    (p, n, ids, surface_rgb(theme.name, label) if label else color)
                    for (p, n, ids, color), label in zip(self.surfaces, self.surface_signs, strict=True)
                ]
        self.view = view
        return self

    @property
    def images(self):
        """Integer cell translations in display order, including legacy snapshots."""
        # The loader always inserts each site's zero image first. Subtracting
        # that position also works for unwrapped coordinates on open grid axes.
        _, first, inverse = np.unique(self.site_ids, return_index=True, return_inverse=True)
        offsets = self.positions - self.positions[first[inverse.reshape(-1)]]
        return np.rint(offsets @ np.linalg.inv(self.cell)).astype(np.int64)

    def add_image(self, site, image):
        """Append one periodic copy and its bonds, preserving existing display indices."""
        if isinstance(site, bool) or not isinstance(site, (int, np.integer)):
            raise ValueError("site must be an integer")
        shift = appearance.image_vector(image)
        periodic = np.asarray(self.metadata.get("periodic", [True] * 3), dtype=bool)
        if periodic.shape != (3,) or np.any((shift != 0) & ~periodic):
            raise ValueError("Cannot translate along an open grid axis")
        ids = self.select(site=site)
        if np.any(np.all(self.images[ids] == shift, axis=1)):
            return self

        base = ids[0]
        position = self.positions[base] + shift @ self.cell
        symbol = self.symbols[base]
        rules = bond_rules(set(self.symbols))
        index = len(self.symbols)
        new_bonds = []
        # Use actual displayed distances. Minimum-image wrapping here would
        # draw bonds across empty cells to distant copies of the same site.
        for i, distance in enumerate(np.linalg.norm(self.positions - position, axis=1)):
            other = self.symbols[i]
            for pair in ((other, symbol), (symbol, other)):
                if pair in rules:
                    low, high, _, dashed = rules[pair]
                    if low < distance <= high:
                        new_bonds.append((i, index, dashed))
                        break

        # with_preset() can share the original lists and arrays.
        self.positions = np.vstack((self.positions, position))
        self.site_ids = np.append(self.site_ids, int(site))
        self.symbols = [*self.symbols, symbol]
        if self.spacefill_radii is not None:
            self.spacefill_radii = np.append(self.spacefill_radii, self.spacefill_radii[base])
        self.radii = np.append(self.radii, self.radii[base])
        self.colors = np.vstack((self.colors, self.colors[base]))
        self.bonds = self.bonds + new_bonds
        self.counts = (*self.counts[:2], index + 1)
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


def load(
    source,
    *,
    preset=None,
    boundary="complete",
    iso=None,
    unit="bohr",
    channel=None,
    format=None,
    dataset=None,
    potential=None,
    limit=None,
    sign="both",
    colors=None,
    repeat=(1, 1, 1),
):
    """Build a display scene from a structure, scalar Grid or named grid file."""
    if isinstance(source, (str, Path)) and Path(source).suffix.lower() == ".json":
        if iso is not None or boundary != "complete" or unit != "bohr":
            raise ValueError("Use the original structure to change input parameters")
        return snapshot.restore(source).configure(preset=preset)
    theme = get_preset(DEFAULT_PRESET if preset is None else preset)
    if boundary not in ("complete", "closed", "cell"):
        raise ValueError("Unknown boundary")
    surfaces = []
    surface_signs = []
    mesh_signs = []
    repeat = np.asarray(repeat)
    if repeat.shape != (3,) or repeat.dtype.kind not in "iu" or min(repeat) < 1:
        raise ValueError("Expected three positive integer repeats")
    volume = (
        isinstance(source, Grid)
        or iso is not None
        or channel is not None
        or format is not None
        or dataset is not None
        or (
            not isinstance(source, Atoms)
            and Path(source)
            .name.upper()
            .startswith(("CHG", "DELTA_CHG", "LOCPOT", "ELFCAR", "AECCAR", "PARCHG"))
        )
    )
    if volume:
        if isinstance(source, Atoms):
            raise ValueError("iso needs a VASP density file")
        from .grid_io import read_grids, channel as select
        from .volume import contours

        field = (
            source
            if isinstance(source, Grid)
            else select(read_grids(source, format=format, dataset=dataset), channel)
        )
        if ((repeat > 1) & ~field.periodic).any():
            raise ValueError("Cannot repeat an open grid axis")
        atoms = field.atoms.copy() if field.atoms is not None else Atoms()
        atoms.set_cell(field.cell)
        atoms.pbc = field.periodic
        atoms.positions -= field.origin
        if iso is not None:
            mapping = select(read_grids(potential)) if potential else None
            for level in np.atleast_1d(iso):
                meshes = contours(field, level, unit, mapping, limit, sign, colors, signed=True)
                for image in product(*(range(n) for n in repeat)):
                    shift = image @ field.cell - field.origin
                    for label, (p, n, ids, color) in meshes:
                        automatic = mapping is None and label not in (colors or {})
                        mesh_signs.append(label)
                        surface_signs.append(label if automatic else None)
                        if automatic:
                            color = surface_rgb(theme.name, label)
                        surfaces.append((p + shift, n, ids, color))
        if not len(atoms):
            if not surfaces:
                raise ValueError("Specify an iso threshold for a pure grid")
            return Scene(
                field.cell * repeat[:, None],
                np.empty((0, 3)),
                [],
                np.empty(0),
                np.empty((0, 3)),
                [],
                (0, 0, 0),
                theme.name,
                surfaces,
                np.empty(0, dtype=int),
                material=theme.material,
                surface_signs=surface_signs,
                mesh_signs=mesh_signs,
            )
    else:
        atoms = source.copy() if isinstance(source, Atoms) else read(source)
    if (
        not len(atoms)
        or atoms.cell.rank != 3
        or (not volume and not atoms.pbc.all())
        or abs(atoms.cell.volume) < 1e-9
    ):
        raise ValueError("Expected a nonempty 3D periodic crystal")
    if any(len(o) > 1 or min(o.values()) < 0.9999 for o in atoms.info.get("occupancy", {}).values()):
        warnings.warn("Partial occupancy: only the dominant element per site is drawn.")
    if np.any(repeat != 1):
        atoms = atoms.repeat(tuple(repeat))
    cell = atoms.cell.array
    frac = atoms.get_scaled_positions(wrap=False)
    frac[:, atoms.pbc] %= 1
    frac[(np.minimum(frac, 1 - frac) < 1e-7) & atoms.pbc] = 0
    atoms.set_scaled_positions(frac)
    sym = atoms.get_chemical_symbols()
    rules = bond_rules(set(sym))
    # Each distinct translation is keyed by the original site and integer offset.
    sites = {}
    for i, p in enumerate(frac):
        for shift in product(
            *[
                (0, 1) if periodic and x == 0 and boundary != "cell" else (0,)
                for x, periodic in zip(p, atoms.pbc)
            ]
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
                    graph[i].append((j, s, mode == 2 or (mode == 1 and not reverse), dashed))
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
        spacefill_radii=theme.spacefill(names),
        surface_signs=surface_signs,
        mesh_signs=mesh_signs,
        metadata={"boundary": boundary, "iso": iso, "unit": unit, "periodic": atoms.pbc.tolist()},
    )
