"""Built-in visual presets. Bond search is independent of display parameters."""

from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np
from ase.data import atomic_numbers, covalent_radii

from . import _colors
from .spec import VESTA

DEFAULT_PRESET = "vesta"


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
        if not all(
            type(v) in (int, float) and np.isfinite(v) for v in vars(self).values()
        ):
            raise ValueError("Expected finite material parameters")
        if (
            min(self.ball_scale, self.bond_radius, self.shininess, self.bond_shininess) <= 0
            or min(
                self.gloss, self.bond_gloss, self.curvature,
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

    def elements(self, symbols):
        """Resolve base attributes once per distinct element, including heavy elements."""
        props = {}
        for e in set(symbols):
            fallback = (VESTA["covalent"][e] if self.name == "vesta"
                        else covalent_radii[atomic_numbers[e]])
            radius = self.radii.get(e, fallback)
            color = self.rgb.get(e)
            if color is None:
                color = tuple(
                    v / 255 for v in bytes.fromhex(self.rgb8.get(e, "808080"))
                )
            props[e] = (radius, color)
        return (
            np.array([props[e][0] for e in symbols], float),
            np.array([props[e][1] for e in symbols], float),
        )


_BUILTINS = {
    p.name: p
    for p in (
        Preset(
            "vesta", VESTA["colors"], VESTA["radii"], VESTA["calibrated"], Material(**VESTA["material"])
        ),
        Preset(
            "jmol",
            _colors.JMOL,
            {},
            {},
            Material(
                ball_scale=0.45,
                bond_radius=0.12,
                gloss=0.45,
                shininess=32.0,
                fog_rate=0.02,
                fog_start=1.5,
            ),
        ),
    )
}


def list_presets() -> tuple[str, ...]:
    """Return built-in names accepted by the API and CLI."""
    return tuple(_BUILTINS)


def get_preset(name: str) -> Preset:
    if not isinstance(name, str) or name.lower() not in _BUILTINS:
        raise ValueError(
            f"Unknown preset {name!r}. Choose from {', '.join(list_presets())}"
        )
    return _BUILTINS[name.lower()]
