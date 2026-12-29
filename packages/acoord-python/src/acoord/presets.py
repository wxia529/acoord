"""Built-in visual presets. Bond search is independent of display parameters."""

from collections.abc import Mapping
from dataclasses import dataclass, replace

import numpy as np

from . import _colors
from ._palettes import PALETTES
from .spec import VESTA
from .styles import preset_values, rgb

DEFAULT_PRESET = "acoord"
GLASS_COLORS = preset_values("acoord")["isosurface"]["colors"]


def surface_rgb(preset, sign):
    palette = GLASS_COLORS if preset == "acoord" else VESTA["isosurface"]
    return tuple(x / 255 for x in bytes.fromhex(palette[sign].lstrip("#")))


@dataclass(frozen=True)
class Material:
    """Geometry scales and lighting embedded in each saved scene."""

    ball_scale: float = VESTA["material"]["ball_scale"]
    bond_radius: float = VESTA["material"]["bond_radius"]
    ambient: float = VESTA["material"]["ambient"]
    diffuse: float = VESTA["material"]["diffuse"]
    # Pre-calibration defaults for snapshots without an embedded material.
    gloss: float = 0.77
    shininess: float = 24.0
    fog_rate: float = 0.06
    fog_start: float = 1.5
    volume_fog_rate: float = VESTA["material"]["volume_fog_rate"]
    volume_fog_start: float = VESTA["material"]["volume_fog_start"]

    # Snapshots written before finite-view lighting used a fixed light and matte rods.
    curvature: float = 0.0
    bond_gloss: float = 0.0
    bond_shininess: float = 108.0

    def __post_init__(self):
        if not all(type(v) in (int, float) and np.isfinite(v) for v in vars(self).values()):
            raise ValueError("Expected finite material parameters")
        if (
            min(self.ball_scale, self.bond_radius, self.shininess, self.bond_shininess) <= 0
            or min(
                self.gloss,
                self.bond_gloss,
                self.curvature,
                self.ambient,
                self.diffuse,
                self.fog_rate,
                self.volume_fog_rate,
            )
            < 0
        ):
            raise ValueError("Invalid material parameters")


@dataclass(frozen=True)
class Preset:
    name: str
    rgb8: Mapping[str, str]
    radii: Mapping[str, float]
    rgb: Mapping[str, tuple[float, float, float]]
    material: Material

    def spacefill(self, symbols):
        """Only ACoord uses a separate ASE table for space-filling spheres."""
        if self.name == "acoord":
            table = preset_values("acoord")["atoms"]["spacefill"]["elements"]
            return np.array([table[e] for e in symbols], float)
        return None

    def elements(self, symbols):
        """Resolve base attributes once per distinct element, including heavy elements."""
        props = {}
        for e in set(symbols):
            if e in self.radii:
                radius = self.radii[e]
            else:
                radius = VESTA["covalent"][e]
            color = self.rgb.get(e)
            if color is None:
                color = tuple(v / 255 for v in bytes.fromhex(self.rgb8.get(e, "808080")))
            props[e] = (radius, color)
        return (
            np.array([props[e][0] for e in symbols], float),
            np.array([props[e][1] for e in symbols], float),
        )


def _builtin(name, fallback):
    data = preset_values(name)
    atoms = data["atoms"]
    material = Material(
        **{k: v for k, v in data["lighting"].items() if k in Material.__dataclass_fields__},
        ball_scale=atoms["radii"]["scale"],
        bond_radius=data["bonds"]["radius"],
    )
    colors = atoms["colors"]["elements"]
    return Preset(
        name, fallback, atoms["radii"]["elements"], {e: rgb(v) for e, v in colors.items()}, material
    )


_VESTA = _builtin("vesta", VESTA["colors"])
_ACOORD = _builtin("acoord", _colors.JMOL)
# Clear calibrated VESTA RGB overrides so every element uses the Jmol palette.
_JMOL = replace(_VESTA, name="jmol", rgb8=_colors.JMOL, rgb=_ACOORD.rgb)
_BUILTINS = {p.name: p for p in (_ACOORD, _VESTA, _JMOL)}
# Keep old experimental scripts working without advertising candidate schemes.
_LEGACY = {name: replace(_VESTA, name=name, rgb8=palette, rgb={}) for name, palette in PALETTES.items()}


def list_presets() -> tuple[str, ...]:
    """Return built-in names accepted by the API and CLI."""
    return tuple(_BUILTINS)


def get_preset(name: str) -> Preset:
    if isinstance(name, str) and name.lower() in _LEGACY:
        return _LEGACY[name.lower()]
    if not isinstance(name, str) or name.lower() not in _BUILTINS:
        raise ValueError(f"Unknown preset {name!r}. Choose from {', '.join(list_presets())}")
    return _BUILTINS[name.lower()]
