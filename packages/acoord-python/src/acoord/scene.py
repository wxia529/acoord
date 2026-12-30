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
from . import bonds as bonding
from ._periodic import cell_rank, fractional_coordinates
from ._surfaces import Mesh, Surface, Surfaces
from .camera import Camera
from .grid import Grid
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
    surfaces: Surfaces | list
    site_ids: np.ndarray
    metadata: dict = field(default_factory=dict)
    view: appearance.View = field(default_factory=appearance.View)
    rules: list = field(default_factory=list)
    material: Material = field(default_factory=Material)
    spacefill_radii: np.ndarray | None = None

    # Empty for unsigned meshes. None entries preserve explicit or mapped colors.
    surface_signs: list = field(default_factory=list)

    mesh_signs: list = field(default_factory=list)
    appearance_doc: dict | None = None
    bond_styles: dict = field(default_factory=dict)
    # Display-aligned provenance. Old scenes cannot recover original input coordinates.
    source_ids: np.ndarray | None = None
    source_positions: np.ndarray | None = None
    repeat_offsets: np.ndarray | None = None
    image_offsets: np.ndarray | None = None
    # Optional resolved defaults of a saved render. A plain Scene stays auto-fit.
    camera: Camera | None = None
    background: str | None = None
    # Manual pairs pin their presence/absence in bonds. Display indices are append-only.
    _bond_rules: dict = field(default_factory=dict)
    _manual_bonds: set = field(default_factory=set)
    _saved_fog: dict | None = None

    _phase_default: bool = True

    def __post_init__(self):
        self.metadata = self.metadata.copy()
        if "phase" in self.metadata:
            self.metadata["phase"] = self.metadata["phase"].copy()
        meshes = Surfaces(self.surfaces, self.metadata, self.surface_signs, self.mesh_signs)
        object.__setattr__(self, "surfaces", meshes)
        self.surface_signs, self.mesh_signs = meshes.automatic, meshes.signs

    def __setattr__(self, name, value):
        if name == "surfaces" and isinstance(self.__dict__.get(name), Surfaces):
            if value is not self.surfaces:
                self.surfaces[:] = value
            return
        object.__setattr__(self, name, value)

    def __copy__(self):
        return replace(self, rules=self.rules.copy())

    def absolute_positions(self, points):
        """Convert local scene coordinates to absolute Cartesian coordinates in Å."""
        return np.asarray(points) + np.asarray(self.metadata.get("origin", (0, 0, 0)))

    @property
    def molecular(self):
        """Whether to frame Cartesian atoms independently of a possible vacuum box."""
        return self.metadata.get("molecular", False)

    @property
    def cell_rank(self):
        """Number of supplied lattice vectors, or zero for an absent or invalid cell."""
        return cell_rank(self.cell)

    @property
    def has_cell(self):
        """Whether the scene has a drawable line, parallelogram or full cell."""
        return self.cell_rank > 0

    @property
    def preset(self):
        """Name of the active preset, or embedded for a legacy snapshot."""
        return self.appearance_doc["extends"] if self.appearance_doc else self.palette

    @classmethod
    def from_surface(
        cls, vertices, faces, *, normals=None, colors, opacity=1.0, preset=DEFAULT_PRESET
    ):
        """Create a Cartesian scene in Å with no atoms, cell or implicit axes."""
        theme = get_preset(preset)
        scene = cls(
            cell=np.zeros((3, 3)),
            positions=np.empty((0, 3)),
            symbols=[],
            radii=np.empty(0),
            colors=np.empty((0, 3)),
            bonds=[],
            counts=(0, 0, 0),
            palette=theme.name,
            surfaces=[],
            site_ids=np.empty(0, dtype=int),
            material=theme.material,
            view=appearance.View(cell=False),
            metadata={"molecular": True, "periodic": [False] * 3},
        )
        scene.add_surface(vertices, faces, normals=normals, colors=colors, opacity=opacity)
        return scene

    def add_segments(self, starts, ends, *, radius, colors) -> Surface | None:
        """Add one batch of cylinders in local Å. Skip zero lengths, keeping row colors."""
        from ._geometry import strokes

        return strokes(self, starts, ends, radius, colors)

    def add_vectors(self, origins, vectors, *, scale=1.0, colors, radius=0.04) -> Surface | None:
        """Add arrows ending at origins + scale * vectors. Skip zero vectors."""
        from ._geometry import strokes

        if scale is None:
            raise ValueError("Expected positive scale")
        return strokes(self, origins, vectors, radius, colors, scale=scale)

    def add_surface(
        self, vertices, faces, *, normals=None, colors, opacity=None, space="scene"
    ) -> Surface:
        """Append triangles in local or absolute Å. Winding sets area-weighted normals."""
        if space not in ("scene", "absolute"):
            raise ValueError("Use space='scene' or space='absolute'")
        if isinstance(opacity, (np.integer, np.floating)):
            opacity = float(opacity)
        mesh = Mesh.checked(
            (vertices, normals, faces, colors), len(self.surfaces), external=True
        )
        if space == "absolute":
            mesh = mesh.shifted(-self.absolute_positions((0.0, 0.0, 0.0)))
        self.surfaces.append(replace(mesh, opacity=opacity))
        return self.surfaces[-1]

    def with_preset(self, name):
        """Return an independent styled view sharing the original geometry."""
        return replace(self, rules=self.rules.copy()).configure(preset=name)

    def configure(self, *, preset=None, appearance=None, **settings):
        """Set persistent view defaults and return this scene."""
        view = self.view.updated(**settings)
        if view.normal is not None or view.direction is not None or view.up is not None:
            from ._views import _orientation

            _orientation(self, view)
        if view.cell and not self.has_cell:
            raise ValueError("Showing a cell requires independent nonzero lattice vectors")
        if appearance is not None:
            from .styles import Style

            if preset is not None or not isinstance(appearance, Style):
                raise ValueError("Use a Style without preset")
            self.appearance_doc = appearance.document(frozen=True)
            self._phase_default = appearance._uses_phase_default()
        if preset is None and self.appearance_doc and "cell" in settings:
            # An explicit view setting takes priority over the style default.
            from copy import deepcopy

            self.appearance_doc = deepcopy(self.appearance_doc)
            self.appearance_doc["frozen"]["cell"]["visible"] = view.cell
        if preset is not None:
            theme = get_preset(preset)
            self.appearance_doc = None
            self._phase_default = True
            self._saved_fog = None
            self.radii, self.colors = theme.elements(self.symbols)
            self.spacefill_radii = theme.spacefill(self.symbols)
            self.palette, self.material = theme.name, theme.material
            for surface in self.surfaces:
                if surface._mesh.automatic:
                    color = surface_rgb(theme.name, surface.sign)
                    surface._mesh = replace(surface._mesh, data=(*surface[:3], color))
        if settings.keys() & view.PROJECTION_KEYS:
            self.camera = None
        if preset is not None or appearance is not None:
            self.background = None
        self.view = view
        return self

    @property
    def images(self):
        """Integer cell translations in display order, including legacy snapshots."""
        if self.image_offsets is not None:
            return self.image_offsets.copy()
        if not self.has_cell:
            return np.zeros_like(self.positions, dtype=np.int64)
        # The loader always inserts each site's zero image first. Subtracting
        # that position also works for unwrapped coordinates on open grid axes.
        _, first, inverse = np.unique(self.site_ids, return_index=True, return_inverse=True)
        offsets = self.positions - self.positions[first[inverse.reshape(-1)]]
        return np.rint(fractional_coordinates(offsets, self.cell)).astype(np.int64)

    def add_image(self, site, image):
        """Append one periodic copy and its bonds, preserving existing display indices."""
        if isinstance(site, bool) or not isinstance(site, (int, np.integer)):
            raise ValueError("site must be an integer")  # noqa: TRY004 - public validation error
        shift = appearance.image_vector(image)
        periodic = np.asarray(self.metadata.get("periodic", [True] * 3), dtype=bool)
        if periodic.shape != (3,) or np.any((shift != 0) & ~periodic):
            raise ValueError("Cannot translate along a nonperiodic axis")
        ids = self.select(site=site)
        if np.any(np.all(self.images[ids] == shift, axis=1)):
            return self

        base = ids[0]
        position = self.positions[base] + shift @ self.cell
        symbol = self.symbols[base]
        rules = bonding.bond_rules(set(self.symbols), self._bond_rules)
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
        if self.image_offsets is not None:
            self.image_offsets = np.vstack((self.image_offsets, shift))
        if self.source_ids is not None:
            self.source_ids = np.append(self.source_ids, self.source_ids[base])
            self.source_positions = np.vstack((self.source_positions, self.source_positions[base]))
            self.repeat_offsets = np.vstack((self.repeat_offsets, self.repeat_offsets[base]))
        self.symbols = [*self.symbols, symbol]
        if self.spacefill_radii is not None:
            self.spacefill_radii = np.append(self.spacefill_radii, self.spacefill_radii[base])
        self.radii = np.append(self.radii, self.radii[base])
        self.colors = np.vstack((self.colors, self.colors[base]))
        self.bonds = self.bonds + new_bonds
        self.counts = (*self.counts[:2], index + 1)
        return self

    def bond_rule(self, a, b, *, min_distance=0, max_distance=None, enabled=True):
        """Replace one element pair's automatic rule for displayed atoms and future images.

        Use min_distance < d <= max_distance in Å or enabled=False to suppress
        the pair. To generate periodic images with a rule, pass it to load().
        Explicit add_bond/remove_bond edits take precedence.
        """
        bonding.set_rule(
            self,
            a,
            b,
            {"enabled": enabled, "min_distance": min_distance, "max_distance": max_distance},
        )
        return self

    def add_bond(self, a, b, *, dashed=False):
        """Add or replace a display bond between sites (zero image) or (site, image) pairs."""
        if type(dashed) is not bool:
            raise ValueError("dashed must be a boolean")
        bonding.edit(self, a, b, dashed)
        return self

    def remove_bond(self, a, b):
        """Exclude one displayed pair, using the same endpoint syntax as add_bond()."""
        bonding.edit(self, a, b, None)
        return self

    def select(self, **selector):
        """Return zero-based display indices matching all selectors.

        fragment=anchor follows connected instances. coordination=n or (lo, hi)
        counts drawable bonds of visible atoms before camera occlusion.
        """
        return appearance.select(self, **selector)

    def style(self, **kwargs):
        """Append a local display rule without modifying the underlying atoms."""
        self.rules.append(appearance.rule(self, **kwargs))
        return self

    def save(self, path):
        """Save a self-contained JSON snapshot of this scene and its defaults."""
        snapshot.save(self, path)


def _identities(atoms, id_key):
    if id_key is None:
        id_key = next((k for k in ("id", "ids") if k in atoms.arrays), None)
    if id_key is None:
        return np.arange(len(atoms)), None
    ids = atoms.arrays.get(id_key)
    if (
        ids is None
        or ids.shape != (len(atoms),)
        or ids.dtype.kind not in "iuU"
        or len(np.unique(ids)) != len(ids)
    ):
        raise ValueError(f"Expected unique integer or string atom IDs in {id_key!r}")
    return ids, id_key


def _neighbors(atoms, cut, periodic):
    if periodic:
        yield from zip(*neighbor_list("ijSd", atoms, cut + 1e-8))
    else:
        # An empty ASE cell otherwise puts all atoms into the same neighbor bin.
        from scipy.spatial import cKDTree

        coords = atoms.positions
        zero = np.zeros(3, dtype=int)
        for i, j in cKDTree(coords).query_pairs(cut + 1e-8, output_type="ndarray"):
            d = np.linalg.norm(coords[i] - coords[j])
            yield i, j, zero, d
            yield j, i, zero, d


def load(
    source,
    *,
    preset=None,
    boundary=None,
    iso=None,
    unit=None,
    channel=None,
    format=None,
    dataset=None,
    phase=False,
    phase_cmap=None,
    imag=None,
    imag_channel=None,
    kpoint=None,
    potential=None,
    limit=None,
    sign=None,
    colors=None,
    repeat=None,
    wrap=None,
    id_key=None,
    bond_rules=None,
):
    """Build a scene or restore a JSON snapshot with an optional preset.

    Raw inputs default to one cell, wrap=True and boundary="complete".
    Wires and sheets may leave unused nonperiodic cell vectors at zero.
    Open-axis displacements stay in Cartesian space.
    wrap=False preserves input positions without automatic images. Contours
    default to both signs and bohr units. bond_rules maps element pairs to
    Scene.bond_rule options before periodic completion, e.g.
    {("Cu", "O"): {"max_distance": 2.4}}. Snapshots already contain geometry.

    phase=True contours |ψ| at iso in the original amplitude units and colors
    it by arg(ψ). Supply a complex Grid, a real orbital, or two real fields
    using imag=Grid/path or imag_channel=... in the same file. For a full
    Bloch wave, kpoint gives fractional reciprocal coordinates for repeats.
    phase_cmap receives angles in [-π, π) and returns one RGB row per vertex.
    For ordinary contours, potential accepts a Grid or a file path.
    """
    grid_input = any(v is not None for v in (channel, format, dataset))
    surface_options = any(v is not None for v in (unit, sign, potential, limit, colors))
    if type(phase) is not bool:
        raise ValueError("phase must be a boolean")
    if not phase and any(v is not None for v in (imag, imag_channel, kpoint)):
        raise ValueError("imag, imag_channel and kpoint require phase=True")
    if phase_cmap is not None and (not phase or not callable(phase_cmap)):
        raise ValueError("phase_cmap requires phase=True and a callable")
    if phase and iso is None:
        raise ValueError("phase requires an iso amplitude")
    if phase and surface_options:
        raise ValueError("phase cannot be combined with unit, sign, potential, limit or colors")
    if isinstance(source, (str, Path)) and Path(source).suffix.lower() == ".json":
        if (
            grid_input
            or surface_options
            or any(v is not None for v in (boundary, iso, wrap, id_key, repeat, bond_rules))
        ):
            raise ValueError("Use the original structure to change input parameters")
        return snapshot.restore(source).configure(preset=preset)
    overrides = {} if bond_rules is None else bonding.normalize_rules(bond_rules)
    wrap = True if wrap is None else wrap
    boundary = "complete" if boundary is None else boundary
    repeat = np.asarray((1, 1, 1) if repeat is None else repeat)
    if type(wrap) is not bool:
        raise ValueError("wrap must be a boolean")
    if repeat.shape != (3,) or repeat.dtype.kind not in "iu" or min(repeat) < 1:
        raise ValueError("Expected three positive integer repeats")
    if isinstance(source, Grid) and grid_input:
        raise ValueError("Grid already loaded: select channel, format and dataset when reading")
    if iso is None and surface_options:
        raise ValueError("Surface unit, sign, colors, potential and limit require iso")
    if limit is not None and potential is None:
        raise ValueError("A surface limit requires potential")
    if potential is not None and colors is not None:
        raise ValueError("Choose either potential mapping or explicit surface colors")
    if colors is not None and (
        not isinstance(colors, dict)
        or colors.keys() - {"positive", "negative"}
        or not all(isinstance(value, str) for value in colors.values())
    ):
        raise ValueError("Expected colors mapping positive or negative to RGB hex strings")
    unit = "bohr" if unit is None else unit
    sign = "both" if sign is None else sign
    theme = get_preset(DEFAULT_PRESET if preset is None else preset)
    if boundary not in ("complete", "closed", "cell"):
        raise ValueError("Unknown boundary")
    surfaces = []
    phase_metadata = {}
    origin = np.zeros(3)
    volume = (
        isinstance(source, Grid)
        or iso is not None
        or grid_input
        or (
            not isinstance(source, Atoms)
            and Path(source)
            .name.upper()
            .startswith(("CHG", "DELTA_CHG", "LOCPOT", "ELFCAR", "AECCAR", "PARCHG"))
        )
    )
    if volume:
        if isinstance(source, Atoms):
            raise ValueError("Grid options require a scalar field or grid file")
        from .grid_io import channel as select
        from .grid_io import load_field, read_grids
        from .volume import contours, potential_colors

        field = load_field(
            source, key=channel, format=format, dataset=dataset, imag=imag, imag_channel=imag_channel
        )
        if ((repeat > 1) & ~field.periodic).any():
            raise ValueError("Cannot repeat an open grid axis")
        atoms = field.atoms.copy() if field.atoms is not None else Atoms()
        atoms.set_cell(field.cell)
        atoms.pbc = field.periodic
        origin = field.origin
        if phase:
            from .phase import phase_surfaces

            k = field._kpoint((0, 0, 0) if kpoint is None else kpoint)
            surfaces.extend(phase_surfaces(field, iso, repeat, k, phase_cmap))
            unit = field.unit
            phase_metadata = {
                "phase": {"palette": "E3", "kpoint": k.tolist()},
                "iso": np.asarray(iso).tolist(),
                "unit": unit,
            }
        elif iso is not None:
            mapping = potential
            if potential is not None and not isinstance(potential, Grid):
                mapping = select(read_grids(potential))
            if mapping is not None and limit is None:
                limit = np.max(np.abs(mapping.values))
            for level in np.atleast_1d(iso):
                meshes = contours(field, level, unit, mapping, limit, sign, colors, signed=True)
                templates = []
                for label, (p, n, ids, color) in meshes:
                    automatic = mapping is None and label not in (colors or {})
                    if automatic:
                        color = surface_rgb(theme.name, label)
                    mesh = Mesh.checked((p, n, ids, color), len(surfaces) + len(templates))
                    templates.append(
                        replace(mesh, sign=label, automatic=automatic, iso=float(level))
                    )
                for image in product(*(range(n) for n in repeat)):
                    shift = image @ field.cell - field.origin
                    for template in templates:
                        mesh = template.shifted(shift)
                        if mapping is not None and any(image):
                            rgb = potential_colors(mapping, mesh[0] + origin, limit)
                            rgb.flags.writeable = False
                            mesh = replace(mesh, data=(*mesh[:3], rgb))
                        surfaces.append(replace(mesh, image=image))
        if not len(atoms):
            if overrides:
                raise ValueError("Bond rules require a structure with atoms")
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
                metadata={
                    "periodic": field.periodic.tolist(), "origin": origin.tolist(), **phase_metadata
                },
            )
    else:
        atoms = source.copy() if isinstance(source, Atoms) else read(source)
    if (
        not len(atoms)
        or not np.isfinite(atoms.positions).all()
        or not np.isfinite(atoms.cell.array).all()
    ):
        raise ValueError("Expected a nonempty structure with finite positions and cell")
    cell_rank(atoms.cell.array, atoms.pbc)
    if ((repeat > 1) & ~atoms.pbc).any():
        raise ValueError("Cannot repeat a nonperiodic axis")
    molecular = not volume and not atoms.pbc.any()
    if not wrap or molecular:
        boundary = "cell"
    source_ids, id_key = _identities(atoms, id_key)
    original = atoms.positions.copy()
    atoms.positions -= origin
    if any(
        len(o) > 1 or min(o.values()) < 0.9999 for o in atoms.info.get("occupancy", {}).values()
    ):
        warnings.warn("Partial occupancy: only the dominant element per site is drawn.")
    if np.any(repeat != 1):
        atoms = atoms.repeat(tuple(repeat))
    cell = atoms.cell.array
    periodic = wrap and atoms.pbc.any()
    if periodic:
        frac = atoms.get_scaled_positions(wrap=False)
        frac[:, atoms.pbc] %= 1
        frac[(np.minimum(frac, 1 - frac) < 1e-7) & atoms.pbc] = 0
        atoms.set_scaled_positions(frac)
    sym = atoms.get_chemical_symbols()
    rules = bonding.bond_rules(set(sym), overrides)
    # Each distinct translation is keyed by the original site and integer offset.
    sites = {}
    for i in range(len(atoms)):
        if boundary == "cell":
            sites[i, (0, 0, 0)] = len(sites)
            continue
        p = frac[i] if periodic else atoms.positions[i]
        for shift in product(
            *[(0, 1) if enabled and x == 0 else (0,) for x, enabled in zip(p, atoms.pbc)]
        ):
            sites[i, shift] = len(sites)
    closed = len(sites)
    cut = max((r[1] for r in rules.values()), default=0)
    graph = [[] for _ in atoms]
    if cut:
        for i, j, s, d in _neighbors(atoms, cut, periodic):
            for reverse in (False, True):
                pair = (sym[j], sym[i]) if reverse else (sym[i], sym[j])
                if pair not in rules:
                    continue
                low, high, mode, dashed = rules[pair]
                if low < d <= high:
                    graph[i].append((j, s, mode == 2 or (mode == 1 and not reverse), dashed))
                    break
    if periodic:
        # ASE groups pairs by the first atom but may permute its neighbors.
        # Stabilize both image insertion and bond indices before expanding.
        for neighbors in graph:
            if len(neighbors) > 1:
                neighbors.sort(key=lambda edge: (edge[0], *edge[1]))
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
    site_ids = np.array([i for i, t in sites])
    images = np.array([t for i, t in sites], dtype=np.int64)
    # ASE's scaled positions include Cartesian components along the orthogonal
    # complement. Keep those components when projecting back to real space,
    # without exposing auxiliary vectors in the scene or permitting their images.
    coords = (
        (frac[site_ids] + images) @ atoms.cell.complete() if periodic else atoms.positions[site_ids]
    )
    # ASE repeats the whole input in lexicographic lattice order.
    copies, rows = np.divmod(site_ids, len(original))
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
        site_ids,
        source_ids=source_ids[rows],
        source_positions=original[rows],
        repeat_offsets=np.column_stack(np.unravel_index(copies, repeat)),
        image_offsets=images,
        _bond_rules=overrides,
        view=appearance.View(cell=not molecular),
        material=theme.material,
        spacefill_radii=theme.spacefill(names),
        metadata={
            "boundary": boundary,
            "iso": None if iso is None else np.asarray(iso).tolist(),
            "unit": unit,
            "periodic": atoms.pbc.tolist(),
            "origin": origin.tolist(),
            "molecular": molecular,
            "id_key": id_key,
            "wrap": wrap,
            **phase_metadata,
        },
    )
