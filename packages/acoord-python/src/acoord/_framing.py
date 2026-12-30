"""Screen-space E4 cell, lattice compass and projection-aware framing."""

from dataclasses import dataclass, replace

import moderngl as gl
import numpy as np
from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageFont, ImageOps

from ._gl import QUAD, _instances, _program, _rod
from .appearance import displayed_bonds
from .camera import focal_pixels


def _missing(box):
    # The eight box indices use bits 4, 2 and 1 for translations a, b and c.
    return sum(bit for bit in (4, 2, 1) if np.array_equal(box[bit], box[0]))


def cell_edges(box, order=(4, 2, 1)):
    """Yield each physical edge once, including sheets and single lattice lines."""
    missing = _missing(box)
    for i in range(8):
        if not i & missing:
            for bit in order:
                if not (i | missing) & bit:
                    yield i, bit


def edges(box, ppa, config=None, *, inverse_distance=0.0):
    """Generate 3D cylinders with screen-space widths in output pixels."""
    # Reciprocal vectors are normals to the fractional-coordinate faces.
    facing = None
    if not _missing(box):
        normals = np.linalg.inv(box[[4, 2, 1]] - box[0]).T
        facing = normals[:, 2] / np.linalg.norm(normals, axis=1)
    for i, bit in cell_edges(box):
        p, q = box[i], box[i | bit]
        if inverse_distance:
            # Project endpoints before counting dashes. Even an edge parallel
            # to the optical axis can now span many pixels.
            a, b = np.maximum(1 - box[[i, i | bit], 2] * inverse_distance, 1e-6)
            length = np.linalg.norm(q[:2] / b - p[:2] / a) * ppa
            if facing is not None:
                eye = np.array([0, 0, 1.0]) - p * inverse_distance
                facing = (normals @ eye) / np.linalg.norm(normals, axis=1)
        else:
            length = np.linalg.norm((q - p)[:2]) * ppa
        if length < 0.01:
            continue
        rear = facing is not None and all(
            (1 if i & mask else -1) * facing[k] < -1e-7
            for k, mask in enumerate((4, 2, 1))
            if mask != bit
        )
        color, width = ("#94A3B8", 1.5) if rear else ("#526579", 1.8)
        if config:
            prefix = "rear_" if rear else ""
            color, width = config[prefix + "color"], config[prefix + "width"]
        rgb = np.array(ImageColor.getrgb(color)) / 255
        r = width / (2 * ppa)
        if inverse_distance:
            # Equal screen intervals correspond to unequal intervals along the edge.
            count = min(4096, max(1, round(length / 15))) if rear else 1
            for k in range(count):
                t = np.array([k, k + (0.58 if rear else 1)]) / count
                u = t * a / ((1 - t) * b + t * a)
                start, end = p + u[:, None] * (q - p)
                yield _rod(start, end, r * (1 - (start[2] + end[2]) * inverse_distance / 2), rgb)
        elif rear:
            count = max(1, round(length / 15))
            for k in range(count):
                yield _rod(p + (q - p) * (k / count), p + (q - p) * ((k + 0.58) / count), r, rgb)
        else:
            yield _rod(p, q, r, rgb)


def nodes(box, ppa, diameter=4, color="#526579", *, inverse_distance=0.0):
    """Small, flat-color markers with a constant screen diameter in pixels."""
    rgb = np.array(ImageColor.getrgb(color)) / 255
    basis = (np.eye(3) * (diameter / (2 * ppa))).ravel()
    missing = _missing(box)
    return [
        np.concatenate([p, basis * (1 - p[2] * inverse_distance), rgb])
        for i, p in enumerate(box)
        if not i & missing
    ]


# Resolve the nearest edge/marker before blending, including when two cell
# faces coincide in projection. Only pixels behind the structure are faded.
COMPOSITE = """#version 330
uniform sampler2D ink, cellDepth, structureDepth;
uniform float hiddenAlpha;
out vec4 frag;
void main(){
    ivec2 p = ivec2(gl_FragCoord.xy);
    frag = texelFetch(ink,p,0);
    if(texelFetch(cellDepth,p,0).r >= texelFetch(structureDepth,p,0).r)
        frag.a *= hiddenAlpha;
}
"""


def cell_pass(
    ctx, target, program, box, ppa, *, alpha=0.40, markers=True, config=None, inverse_distance=0.0
):
    if config:
        alpha = config["hidden_alpha"]
    layer = ctx.framebuffer([ctx.texture(target.size, 4)], ctx.depth_texture(target.size))
    layer.viewport = target.viewport
    layer.use()
    layer.clear(0, 0, 0, 0)
    ctx.enable_only(gl.DEPTH_TEST)
    # Back-to-front surface peeling leaves the depth comparison reversed.
    ctx.depth_func = "<"
    program["gloss"].value = -1.0
    program["sphere"].value = False
    _instances(
        ctx, program, list(edges(box, ppa, config, inverse_distance=inverse_distance)), False
    )
    diameter = config["node_size"] if config else 4
    if markers and diameter:
        program["sphere"].value = True
        _instances(
            ctx,
            program,
            nodes(
                box,
                ppa,
                diameter,
                config["color"] if config else "#526579",
                inverse_distance=inverse_distance,
            ),
            True,
        )
    # The destination has no depth attachment so the depth sampler never
    # reads from the active framebuffer.
    ctx.framebuffer(target.color_attachments).use()
    blend = _program(ctx, QUAD, COMPOSITE)
    blend["hiddenAlpha"].value = alpha
    for slot, (name, tex) in enumerate(
        (
            ("ink", layer.color_attachments[0]),
            ("cellDepth", layer.depth_attachment),
            ("structureDepth", target.depth_attachment),
        )
    ):
        if slot:
            tex.compare_func = ""
        tex.use(slot)
        blend[name].value = slot
    ctx.enable_only(gl.BLEND)
    ctx.blend_func = gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA
    ctx.vertex_array(blend, []).render(vertices=3)
    target.use()


@dataclass(frozen=True)
class AxisStyle:
    """Reference dimensions at a 724 px short edge."""

    length: int = 74
    label: int = 26
    arrow: int = 11
    stroke: float = 2.5
    spacing: int = 17
    margin: float = 0.025
    minimum_label: int = 0
    optical: bool = False
    upright: bool = False
    colors: tuple = ("#C65450", "#28966D", "#4176CF")


BALANCED = AxisStyle(60, 23, 10, 2.25, 15, 0.035, 13)


C1 = replace(BALANCED, optical=True, margin=0.03)


def compass(rotated_cell, size, style=C1, labels_text="abc"):
    """Draw in transparent RGBA so a custom canvas colour stays visible."""
    lengths = np.linalg.norm(rotated_cell, axis=1, keepdims=True)
    basis = rotated_cell / np.where(lengths == 0, 1, lengths)
    basis[:, 1] *= -1
    ss = 4
    half = max(119, style.length + style.spacing + style.label + 4)
    im = Image.new("RGBA", (ss * 2 * half, ss * 2 * half))
    pen = ImageDraw.Draw(im)
    center = np.array([half, half], float)
    names = (
        ("Lato-Bold.ttf", "DejaVuSans-Bold.ttf", "arialbd.ttf")
        if style.upright
        else ("Lato-BoldItalic.ttf", "DejaVuSans-BoldOblique.ttf", "arialbi.ttf")
    )
    for name in names:
        try:
            font = ImageFont.truetype(name, style.label * ss)
            break
        except OSError:
            continue
    else:
        font = None

    def point(p):
        return tuple(np.rint(ss * p).astype(int))

    def disk(r, color):
        pen.ellipse([point(center - r), point(center + r)], fill=color)

    labels = []
    along = None
    for k in np.argsort(basis[:, 2]):
        if lengths[k, 0] == 0:
            continue
        v = basis[k, :2]
        color = style.colors[k]
        length = np.linalg.norm(v)
        if length < 0.12:
            along = color, basis[k, 2]
            labels.append((center + [-18, 17], k, color))
            continue
        u = v / length
        tip = center + style.length * v
        arrow = min(style.arrow, length * style.length * 0.54)
        foot = tip - arrow * u
        wing = np.array([-u[1], u[0]]) * arrow * 0.41
        pen.line([point(center), point(foot)], color, round(ss * style.stroke))
        pen.polygon([point(foot + wing), point(tip), point(foot - wing)], fill=color)
        labels.append((tip + u * style.spacing, k, color))
    disk(4, "#35495E")
    if along:
        color, z = along
        disk(8, color)
        disk(5, (0, 0, 0, 0))
        if z > 0:
            disk(2.6, color)
        else:
            for dy in (3, -3):
                pen.line([point(center + [-3, dy]), point(center + [3, -dy])], color, ss * 2)
    for pos, k, color in labels:
        if font:
            xy = point(pos)
            if style.optical:
                l, t, r, b = pen.textbbox((0, 0), labels_text[k], font=font, anchor="mm")
                xy = (xy[0] - (l + r) // 2, xy[1] - (t + b) // 2)
            pen.text(xy, labels_text[k], font=font, anchor="mm", fill=color)
        else:
            label = Image.new("L", (24, 24))
            ImageDraw.Draw(label).text((3, 3), labels_text[k], fill=255)
            mask = label.crop(label.getbbox()).resize((13 * ss, 17 * ss))
            im.paste(color, point(pos - [6, 8]), mask)
    side = max(1, round(2 * half * max(min(size) / 724, style.minimum_label / style.label)))
    icon = im.resize((side, side), Image.Resampling.LANCZOS)
    return icon.crop(icon.getbbox())


def add_axes(image, rotated_cell, clear, pan, style=BALANCED):
    """Anchor bottom left. Pan only into unused space, then reduce icon if needed."""
    w, h = image.size
    pad = round(style.margin * min(w, h))
    gap = round(0.016 * min(w, h))
    icon = compass(rotated_cell, image.size, style)
    delta = ImageChops.difference(image, Image.new("RGB", image.size, clear))
    box = delta.getbbox()
    limit = max(0, min(round(0.065 * w), w - box[2] - pad)) if pan and box else 0
    while True:
        anchor = (pad, h - pad - icon.height)
        mask = ImageOps.expand(icon.getchannel("A"), gap)
        # Two separable passes keep dilation cheap on large output images.
        occupied = np.asarray(mask) > 0
        for axis in (0, 1):
            rows = np.swapaxes(occupied, axis, 0)
            sums = np.pad(rows, ((gap + 1, gap), (0, 0))).cumsum(axis=0, dtype=np.int32)
            occupied = np.swapaxes(sums[2 * gap + 1 :] != sums[: -2 * gap - 1], axis, 0)
        area = delta.crop((pad - gap, anchor[1] - gap, pad + icon.width + gap, h - pad + gap))
        ink = np.any(np.asarray(area), axis=2)
        for dx in range(limit + 1):
            if dx >= mask.width or not (ink[:, : mask.width - dx] & occupied[:, dx:]).any():
                if dx:
                    shifted = Image.new("RGB", image.size, clear)
                    shifted.paste(image, (dx, 0))
                    image = shifted
                image.paste(icon, anchor, icon)
                return image
        if min(icon.size) <= max(1, round(0.08 * min(w, h))):
            image.paste(icon, anchor, icon)
            return image
        icon = icon.resize(tuple(int(n * 0.85) for n in icon.size), Image.Resampling.LANCZOS)


def _translation(delta, mask, anchor, pan):
    """Find the shortest safe right/up translation, preferring smaller dx on ties."""
    w, h = delta.size
    box = delta.getbbox()
    unit = min(w, h) / 724
    margin = round(18 * unit)
    limit = round(36 * unit)
    mx = max(0, min(limit, w - box[2] - margin)) if pan and box else 0
    my = max(0, min(limit, box[1] - margin)) if pan and box else 0
    return _search(delta, mask, anchor, mx, my)


def _search(delta, mask, anchor, mx, my):
    x, y = anchor
    rows, cols = mask.shape
    area = delta.crop((x - mx, y, x + cols, y + rows + my))
    ink = np.asarray(area) > 0 if area.mode == "L" else np.any(np.asarray(area), axis=2)
    if not (ink[:rows, mx:] & mask).any():
        return 0, 0
    if not (mx or my):
        return None
    # Only valid shifts are sampled, so the cyclic part cannot affect a result.
    spectrum = np.fft.rfft2(ink) * np.fft.rfft2(mask, s=ink.shape, axes=(0, 1)).conj()
    overlap = np.fft.irfft2(spectrum, s=ink.shape, axes=(0, 1))
    dx, dy = np.nonzero(overlap[: my + 1, mx::-1].T < 0.5)
    if not dx.size:
        return None
    i = np.argmin(dx * dx + dy * dy)
    return int(dx[i]), int(dy[i])


def axis_icon(rotated_cell, size, config=None, labels="abc"):
    """Bound C1 on thumbnails where the minimum font size would fill the viewport."""
    w, h = size
    unit = min(size) / 724
    style = (
        AxisStyle(**{k: v for k, v in config.items() if k in AxisStyle.__dataclass_fields__})
        if config
        else C1
    )
    pad = round(style.margin * min(size))
    gap = round(12 * unit)
    icon = compass(rotated_cell, size, style, labels)
    if config and config["scale"] != 1:
        scale = min(config["scale"], min(size) / max(icon.size))
        icon = icon.resize(
            tuple(max(1, round(s * scale)) for s in icon.size), Image.Resampling.LANCZOS
        )
    limit = round(min(size) / 3) if min(size) < 240 else max(size)
    icon.thumbnail(
        (max(1, min(limit, w - 2 * pad)), max(1, min(limit, h - 2 * pad))), Image.Resampling.LANCZOS
    )
    anchor = (pad, h - pad - icon.height)
    return icon, anchor, gap


def fixed_axes(
    draw, rotated_cell, size, clear, auto_fit, config=None, *, labels="abc", placement=False, probe=None
):
    """Keep C1 at a fixed output size across rotations and camera retries."""
    icon, anchor, gap = axis_icon(rotated_cell, size, config, labels)

    def place(image):
        if image.mode == "RGBA":
            image.alpha_composite(icon, anchor)
        else:
            image.paste(icon, anchor, icon)

    if not auto_fit:
        image = draw(90)
        place(image)
        return (image, 90, (0, 0)) if placement else image
    mask = np.asarray(ImageOps.expand(icon.getchannel("A"), gap)) > 0
    for axis in (0, 1):
        rows = np.swapaxes(mask, axis, 0)
        sums = np.pad(rows, ((gap + 1, gap), (0, 0))).cumsum(axis=0, dtype=np.int32)
        mask = np.swapaxes(sums[2 * gap + 1 :] != sums[: -2 * gap - 1], axis, 0)
    transparent = len(clear) == 4
    x, y = anchor[0] - gap, anchor[1] - gap
    rows, cols = mask.shape
    rect = (x, y, x + cols, y + rows)
    w, h = size
    inside = x >= 0 and y >= 0 and x + cols <= w and y + rows <= h
    # Moving right/up only brings pixels from further left/below into the mask.
    # Keep three extra output pixels for Lanczos support at the two inner edges.
    corner = min(w, x + cols + 3), min(h, h - y + 3)
    limit = round(36 * (min(size) / 724))

    def difference(im):
        if transparent:
            return im.getchannel("A")
        return ImageChops.difference(im, Image.new(im.mode, im.size, clear))

    dx = dy = 0
    for fit in range(90, 49, -2):
        # The first frame usually fits. Always keep the final fallback frame.
        # Ignore opposite-edge margins in the probe: only reject if even the
        # largest possible pan fails. Visibility need not be monotone in fit.
        if probe is not None and 50 < fit < 90 and corner != size:
            local = difference(probe(fit, corner))
            if _search(local, mask, (x, y - h + corner[1]), limit, limit) is None:
                continue
        image = draw(fit)
        if inside and _search(difference(image.crop(rect)), mask, (0, 0), 0, 0) is not None:
            break
        shift = _translation(difference(image), mask, (x, y), True)
        if shift is not None:
            dx, dy = shift
            if dx or dy:
                background = Image.new(image.mode, size, clear)
                background.paste(image, (dx, -dy))
                image = background
            break
    place(image)
    return (image, fit, (dx, -dy)) if placement else image


class Frustum:
    """Accumulate the four side planes of a perspective fit in camera coordinates.

    For a right edge with slope s, a sphere fits when x + s*z + r*sqrt(1+s²)
    is at most center_x + s*eye_z. The opposite edges give matching lower
    bounds. This retains the x/z and y/z correlation of long tilted structures
    and works for streaming inputs without storing all the frames.
    """

    def __init__(self, size, fov, fill=1.0, *, reserve=0, offset=(0, 0)):
        self.focal = focal_pixels(size[1], fov)
        if reserve >= size[1]:
            raise ValueError("Canvas too small for axes, increase size or use axes=False")
        half = (np.asarray(size) - (0, reserve)) * (fill / 2)
        # A final image translation can only reduce the available area.
        pan = np.asarray(offset) * (1, -1)
        self.left = (half + np.minimum(pan, 0)) / self.focal
        self.right = (half - np.maximum(pan, 0)) / self.focal
        self.low = np.full(2, np.inf)
        self.high = np.full(2, -np.inf)

    def include(self, points, radius=0.0):
        xy, z = points[:, :2], points[:, 2:]
        lower = xy - z * self.left - radius * np.hypot(1, self.left)
        upper = xy + z * self.right + radius * np.hypot(1, self.right)
        self.low = np.minimum(self.low, lower.min(axis=0, initial=np.inf))
        self.high = np.maximum(self.high, upper.max(axis=0, initial=-np.inf))

    def fit(self, lo, hi, ppa=None):
        """Return center, center-plane pixel scale and clipping half-depth in Å."""
        mid = (lo + hi) / 2
        mid[:2] = (self.low + self.high) / 2
        depth = (hi[2] - lo[2]) / 2
        if ppa is None:
            eye_z = np.max((self.high - self.low) / (self.left + self.right))
            distance = max(eye_z - mid[2], depth * 1.001, 1e-6)
            ppa = self.focal / distance
        else:
            distance = self.focal / ppa
            if distance <= depth:
                raise ValueError(
                    "Perspective eye inside the scene, reduce pixels_per_angstrom or fov"
                )
        # Keep both clipping planes in front of the eye even for a long axial view.
        half_depth = min(max(depth / 0.95, 3 / ppa), (distance + depth) / 2)
        return mid, ppa, half_depth

    def outside(self, center, ppa):
        eye_z = center[2] + self.focal / ppa
        return bool(
            np.any(self.low < center[:2] - self.left * eye_z - 1e-8)
            or np.any(self.high > center[:2] + self.right * eye_z + 1e-8)
        )


def bounds(scene, pos, radii, visible, sticks, box, center, rot, view, frustum=None):
    """Visible geometry limits in camera coordinates, before scale and pixel offset."""
    from .spec import GEOMETRY

    reach = radii.copy()
    bonds = scene.appearance_doc["frozen"]["bonds"] if scene.appearance_doc else {}
    for index, (i, j, dashed) in displayed_bonds(scene, sticks, visible, bonds):
        radius = GEOMETRY["dashRadius"] if dashed else scene.material.bond_radius
        radius = scene.bond_styles.get(index, {}).get("radius", radius)
        reach[i] = max(reach[i], radius)
        reach[j] = max(reach[j], radius)
    lo = (pos[visible] - reach[visible, None]).min(axis=0, initial=np.inf)
    hi = (pos[visible] + reach[visible, None]).max(axis=0, initial=-np.inf)
    if frustum is not None:
        frustum.include(pos[visible], reach[visible, None])
    if view.cell:
        lo = np.minimum(lo, box.min(axis=0))
        hi = np.maximum(hi, box.max(axis=0))
        if frustum is not None:
            frustum.include(box)
    for vertices, *_ in scene.surfaces:
        # Limit temporary camera-space arrays for large meshes.
        for start in range(0, len(vertices), 32768):
            xy = (vertices[start:start + 32768] - center) @ rot
            if frustum is not None:
                frustum.include(xy)
            # Reduce strided columns directly instead of many short XYZ rows.
            lo = np.minimum(lo, [axis.min() for axis in xy.T])
            hi = np.maximum(hi, [axis.max() for axis in xy.T])
    if not np.isfinite([lo, hi]).all():
        raise ValueError("Nothing visible")
    return lo, hi


def balance(scene, pos, radii, visible, sticks, box, center, rot, view, fit=0.90):
    """Center projected geometry without altering the scene or its depth range."""
    w, h = view.size
    lo, hi = bounds(scene, pos, radii, visible, sticks, box, center, rot, view)
    shift = (lo + hi)[:2] / 2
    pos[:, :2] -= shift
    box[:, :2] -= shift
    center += rot[:, :2] @ shift
    return (2 * fit) / max((hi[0] - lo[0]) / w, (hi[1] - lo[1]) / h, 1e-12)
