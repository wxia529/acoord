"""Wavefunction amplitude contours with cyclic E3 phase colors."""

from dataclasses import replace
from functools import lru_cache
from itertools import product

import numpy as np

from ._surfaces import Mesh
from .volume import contours


@lru_cache(maxsize=1)
def _e3():
    from scipy.interpolate import CubicSpline

    # One sample every π/6, starting at zero. Match derivatives at the seam.
    codes = "ae80ee 8885e9 6b9ae7 57b3e0 4cc5d7 50cfbf 65d1a1 b4d578 e7c56c f59971 f17c9b d77cd5"
    rgb = np.frombuffer(bytes.fromhex(codes), np.uint8).reshape(-1, 3) / 255
    return CubicSpline(
        np.linspace(0, 1, len(rgb) + 1), np.vstack((rgb, rgb[0])), bc_type="periodic"
    )


def phase_colors(angles):
    """Map phase angles in radians to unlit E3 RGB values in [0, 1]."""
    angles = np.asarray(angles)
    if angles.dtype.kind not in "iuf" or not np.isfinite(angles).all():
        raise ValueError("Expected finite real phase angles in radians")
    return _e3()((angles.astype(float, copy=False) / (2 * np.pi)) % 1).clip(0, 1)


def _mapped_colors(angles, turns, cmap):
    shifted = angles + 2 * np.pi * turns if turns else angles
    if cmap is None or cmap is phase_colors:
        return phase_colors(shifted)
    wrapped = (shifted + np.pi) % (2 * np.pi) - np.pi
    result = cmap(wrapped)
    try:
        rgb = np.asarray(result)
    except (ValueError, TypeError) as exc:
        raise ValueError("phase_cmap must return N×3 RGB") from exc
    if (rgb.shape != (len(angles), 3) or rgb.dtype.kind not in "iuf"
            or not np.isfinite(rgb).all() or rgb.min() < 0 or rgb.max() > 1):
        raise ValueError("phase_cmap must return finite N×3 RGB in [0, 1]")
    rgb = rgb.copy()
    rgb.flags.writeable = False
    return rgb


def phase_surfaces(field, iso, repeat, kpoint, cmap=None):
    """Contour |ψ| once per level. Translate the phase, not the mesh topology."""
    levels = np.atleast_1d(iso)
    if levels.ndim != 1 or not levels.size or levels.dtype.kind not in "iuf":
        raise ValueError("Expected one or more positive amplitude levels")
    # Absolute levels in the supplied wavefunction units, without density scaling.
    values = field.values
    if values.dtype.kind in "iu":
        values = values.astype(float)
    amplitude = replace(field, values=np.abs(values))
    index = 0
    for level in levels:
        points, normals, faces, _ = contours(
            amplitude, level, "angstrom", sign="positive", join_periodic=True
        )[0]
        # Interpolating angles directly would turn the ±π seam into a false zero.
        z = field.sample(points, kpoint=kpoint)
        if not np.isfinite(z).all() or np.any(np.abs(z) == 0):
            raise ValueError("Undefined phase on the surface. Refine the grid or change iso.")
        angles = np.angle(z)
        colors = _mapped_colors(angles, 0, cmap)
        template = Mesh.checked((points, normals, faces, colors), index)
        palette = "E3" if cmap is None or cmap is phase_colors else None
        template = replace(template, phase=True, palette=palette, iso=float(level))
        for image in product(*(range(n) for n in repeat)):
            shift = image @ field.cell - field.origin
            turns = (image @ kpoint) % 1
            mesh = replace(template.shifted(shift), image=image)
            if turns:
                rgb = _mapped_colors(angles, turns, cmap)
                rgb.flags.writeable = False
                mesh = replace(mesh, data=(*mesh[:3], rgb))
            yield mesh
            index += 1
