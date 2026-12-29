"""Small, stateless helpers for geometric measurements and Pillow overlays.

A site integer means the zero image. Use (site, (a, b, c)) for a particular
displayed image, or mic=True with plain site integers for minimum-image bonds.
"""

from numbers import Real

import numpy as np
from ase.geometry import get_angles, get_dihedrals
from PIL import ImageDraw, ImageFont

from ._periodic import minimum_image


def _anchor(ref):
    if isinstance(ref, tuple) and (len(ref) != 2 or ref[1] is None):
        raise ValueError("Explicit images need (site, (a, b, c))")
    site, image = ref if isinstance(ref, tuple) else (ref, (0, 0, 0))
    if isinstance(site, bool) or not isinstance(site, (int, np.integer)):
        raise TypeError("Expected a site integer or (site, (a, b, c))")
    return site, image


def _vectors(scene, refs, mic):
    if not isinstance(mic, bool):
        raise TypeError("mic must be a boolean")
    if mic and any(isinstance(ref, tuple) for ref in refs):
        raise ValueError("Choose explicit images or mic=True with site integers")
    points = []
    for ref in refs:
        site, image = _anchor(ref)
        indices = scene.select(site=site, image=image)
        if len(indices) != 1:
            raise ValueError(f"Expected one instance of site {site} at image {image}")
        points.append(scene.positions[indices[0]])
    vectors = np.diff(points, axis=0)
    if not np.isfinite(vectors).all():
        raise ValueError("Measurement requires finite atom positions")
    if mic:
        periodic = scene.metadata.get("periodic", [True] * 3)
        if not scene.has_cell or not any(periodic):
            raise ValueError("mic=True requires a periodic cell")
        vectors, _ = minimum_image(vectors, scene.cell, periodic)
    # A chain contains at most four atoms. Check non-adjacent repeats too.
    path = np.cumsum(np.vstack(([0, 0, 0], vectors)), axis=0)
    i, j = np.triu_indices(len(path), 1)
    if np.any(np.linalg.norm(path[i] - path[j], axis=1) < 1e-12):
        raise ValueError("Measurement requires distinct atom positions")
    return vectors


def distance(scene, a, b, *, mic=False):
    """Return the 3D distance in Å between the two selected sites or images."""
    return float(np.linalg.norm(_vectors(scene, (a, b), mic)[0]))


def angle(scene, a, b, c, *, mic=False):
    """Return the 3D angle ABC in degrees, with B at the vertex."""
    u, v = _vectors(scene, (a, b, c), mic)
    return float(get_angles([-u], [v])[0])


def dihedral(scene, a, b, c, d, *, mic=False):
    """Return the signed ABCD torsion about B→C in degrees, in (-180, 180]."""
    vectors = _vectors(scene, (a, b, c, d), mic)
    unit = vectors / np.linalg.norm(vectors, axis=1)[:, None]
    if np.any(np.linalg.norm(np.cross(unit[:-1], unit[1:]), axis=1) < 1e-12):
        raise ValueError("Undefined dihedral for collinear atoms")
    value = float(get_dihedrals(*vectors[:, None, :])[0])
    return value - 360 if value > 180 else value


def _font(size):
    for name in ("DejaVuSans.ttf", "Arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def annotate(result, *, labels=(), scale_bar=None, color="#23364D", font=None):
    """Return a labeled copy of a RenderResult image without changing its camera.

    Each label is (site_or_image, text, (dx, dy)) with offsets from the atom
    center in final pixels. Disabled atoms, off-canvas centers and atoms known
    to be occluded are skipped. For occlusion, render with atom_id_map=True.
    scale_bar is a length in Å, placed bottom right.
    Pass a Pillow font for custom glyphs. Layout beyond edge clamping is manual.
    """
    image = result.image.copy()
    draw = ImageDraw.Draw(image)
    size = np.array(image.size)
    unit = min(size) / 720
    pad = max(2, round(7 * unit))
    width = max(1, round(2 * unit))
    if font is None:
        font = _font(max(11, round(24 * unit)))

    def caption(text, xy, *, above=False):
        left, top, right, bottom = draw.textbbox((0, 0), text, font=font)
        half = np.array([right - left, bottom - top]) / 2
        if np.any(2 * (half + pad) > size):
            raise ValueError("Label too large for the canvas")
        if above:
            xy = (xy[0], xy[1] - pad - half[1])
            if xy[1] < half[1] + pad:
                raise ValueError("Scale bar label does not fit on the canvas")
        center = np.clip(xy, half + pad, size - half - pad)
        draw.text(tuple(center - half - (left, top)), text, fill=color, font=font)
        return center, half

    for ref, text, offset in labels:
        site, shift = _anchor(ref)
        atom = result.atom(site=site, image=shift)
        if not atom.enabled or not atom.in_frame or atom.visible is False:
            continue
        offset = np.asarray(offset, float)
        if offset.shape != (2,) or not np.isfinite(offset).all():
            raise ValueError("A label offset needs two finite pixel coordinates")
        p = np.array(atom.center)
        center, half = caption(text, p + offset)
        q = np.clip(p, center - half - pad, center + half + pad)
        length = np.linalg.norm(q - p)
        if length > atom.radius_px + pad:
            start = p + (q - p) * ((atom.radius_px + pad) / length)
            draw.line([tuple(start), tuple(q)], fill=color, width=width)

    if scale_bar is not None:
        if result.camera.projection == "perspective":
            raise ValueError("A uniform scale bar requires orthographic projection")
        if not isinstance(scale_bar, Real) or isinstance(scale_bar, bool):
            raise TypeError("scale_bar must be a length in Å")
        scale_bar = float(scale_bar)
        if not np.isfinite(scale_bar) or scale_bar <= 0:
            raise ValueError("scale_bar must be a positive finite length in Å")
        pixels = round(scale_bar * result.camera.pixels_per_angstrom)
        x, y = size - 4 * pad
        if not 1 <= pixels <= x - 4 * pad:
            raise ValueError("Scale bar does not fit at this camera scale")
        draw.rectangle((x - pixels, y, x - 1, y + 2 * width - 1), fill=color)
        caption(f"{scale_bar:g} Å", (x - pixels / 2, y), above=True)
    return image
