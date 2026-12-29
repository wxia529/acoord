"""Screen-space E4 cell, lattice compass and balanced orthographic framing."""

from dataclasses import dataclass, replace

import moderngl as gl
import numpy as np
from PIL import Image, ImageColor, ImageDraw, ImageFont, ImageOps, ImageChops

from .renderer import QUAD, _instances, _rod


def edges(box, ppa, config=None):
    """Generate 3D cylinders with screen-space widths in output pixels."""
    # Reciprocal vectors are normals to the fractional-coordinate faces.
    normals = np.linalg.inv(box[[4, 2, 1]] - box[0]).T
    facing = normals[:, 2] / np.linalg.norm(normals, axis=1)
    for i, p in enumerate(box):
        for axis, bit in enumerate((4, 2, 1)):
            if i & bit:
                continue
            j = i | bit
            q = box[j]
            length = np.linalg.norm((q - p)[:2]) * ppa
            if length < 0.01:
                continue
            rear = all(
                (1 if i & mask else -1) * facing[k] < -1e-7
                for k, mask in enumerate((4, 2, 1))
                if k != axis
            )
            color, width = ("#94A3B8", 1.5) if rear else ("#526579", 1.8)
            if config:
                prefix = "rear_" if rear else ""
                color, width = config[prefix + "color"], config[prefix + "width"]
            rgb = np.array(ImageColor.getrgb(color)) / 255
            r = width / (2 * ppa)
            if rear:
                count = max(1, round(length / 15))
                for k in range(count):
                    yield _rod(p + (q - p) * (k / count), p + (q - p) * ((k + 0.58) / count), r, rgb)
            else:
                yield _rod(p, q, r, rgb)


def nodes(box, ppa, diameter=4, color="#526579"):
    """Small, flat-color markers with a constant screen diameter in pixels."""
    rgb = np.array(ImageColor.getrgb(color)) / 255
    basis = (np.eye(3) * (diameter / (2 * ppa))).ravel()
    return [np.concatenate([p, basis, rgb]) for p in box]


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


def cell_pass(ctx, target, program, box, ppa, *, alpha=0.40, markers=True, config=None):
    if config:
        alpha = config["hidden_alpha"]
    layer = ctx.framebuffer([ctx.texture(target.size, 4)], ctx.depth_texture(target.size))
    layer.use()
    layer.clear(0, 0, 0, 0)
    ctx.enable_only(gl.DEPTH_TEST)
    program["gloss"].value = -1.0
    program["sphere"].value = False
    _instances(ctx, program, list(edges(box, ppa, config)), False)
    diameter = config["node_size"] if config else 4
    if markers and diameter:
        program["sphere"].value = True
        _instances(
            ctx, program, nodes(box, ppa, diameter, config["color"] if config else "#526579"), True
        )
    # The destination has no depth attachment so the depth sampler never
    # reads from the active framebuffer.
    ctx.framebuffer(target.color_attachments).use()
    blend = ctx.program(vertex_shader=QUAD, fragment_shader=COMPOSITE)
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
    ctx.blend_func = gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA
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


def compass(rotated_cell, size, style=C1):
    """Draw in transparent RGBA so a custom canvas colour stays visible."""
    basis = rotated_cell / np.linalg.norm(rotated_cell, axis=1, keepdims=True)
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
                l, t, r, b = pen.textbbox((0, 0), "abc"[k], font=font, anchor="mm")
                xy = (xy[0] - (l + r) // 2, xy[1] - (t + b) // 2)
            pen.text(xy, "abc"[k], font=font, anchor="mm", fill=color)
        else:
            label = Image.new("L", (24, 24))
            ImageDraw.Draw(label).text((3, 3), "abc"[k], fill=255)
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
    x, y = anchor
    rows, cols = mask.shape
    area = delta.crop((x - mx, y, x + cols, y + rows + my))
    ink = np.any(np.asarray(area), axis=2)
    if not (ink[:rows, mx:] & mask).any():
        return 0, 0
    # Only valid shifts are sampled, so the cyclic part cannot affect a result.
    spectrum = np.fft.rfft2(ink) * np.fft.rfft2(mask, s=ink.shape, axes=(0, 1)).conj()
    overlap = np.fft.irfft2(spectrum, s=ink.shape, axes=(0, 1))
    dx, dy = np.nonzero(overlap[: my + 1, mx::-1].T < 0.5)
    if not dx.size:
        return None
    i = np.argmin(dx * dx + dy * dy)
    return int(dx[i]), int(dy[i])


def fixed_axes(draw, rotated_cell, size, clear, auto_fit, config=None):
    """Keep C1 at a fixed output size across rotations and camera retries."""
    w, h = size
    unit = min(size) / 724
    style = (
        AxisStyle(**{k: v for k, v in config.items() if k in AxisStyle.__dataclass_fields__})
        if config
        else C1
    )
    pad = round(style.margin * min(size))
    gap = round(12 * unit)
    icon = compass(rotated_cell, size, style)
    if config and config["scale"] != 1:
        scale = min(config["scale"], min(size) / max(icon.size))
        icon = icon.resize(tuple(max(1, round(s * scale)) for s in icon.size), Image.Resampling.LANCZOS)
    icon.thumbnail((max(1, w - 2 * pad), max(1, h - 2 * pad)), Image.Resampling.LANCZOS)
    anchor = (pad, h - pad - icon.height)
    mask = np.asarray(ImageOps.expand(icon.getchannel("A"), gap)) > 0
    for axis in (0, 1):
        rows = np.swapaxes(mask, axis, 0)
        sums = np.pad(rows, ((gap + 1, gap), (0, 0))).cumsum(axis=0, dtype=np.int32)
        mask = np.swapaxes(sums[2 * gap + 1 :] != sums[: -2 * gap - 1], axis, 0)
    background = Image.new("RGB", size, clear)
    for fit in range(90, 49, -2) if auto_fit else (90,):
        image = draw(fit)
        delta = ImageChops.difference(image, background)
        shift = _translation(delta, mask, (pad - gap, anchor[1] - gap), auto_fit)
        if shift is not None:
            dx, dy = shift
            if dx or dy:
                background.paste(image, (dx, -dy))
                image = background
            break
    image.paste(icon, anchor, icon)
    return image


def balance(scene, pos, radii, visible, sticks, box, center, rot, view, fit=0.90):
    """Center projected geometry without altering the scene or its depth range."""
    from .spec import GEOMETRY

    w, h = view.size
    reach = radii.copy()
    for index, (i, j, dashed) in enumerate(scene.bonds):
        if visible[i] and visible[j] and (sticks[i] or sticks[j]):
            radius = GEOMETRY["dashRadius"] if dashed else scene.material.bond_radius
            radius = scene.bond_styles.get(index, {}).get("radius", radius)
            reach[i] = max(reach[i], radius)
            reach[j] = max(reach[j], radius)
    lo = (pos[visible, :2] - reach[visible, None]).min(axis=0, initial=np.inf)
    hi = (pos[visible, :2] + reach[visible, None]).max(axis=0, initial=-np.inf)
    if view.cell:
        lo = np.minimum(lo, box[:, :2].min(axis=0))
        hi = np.maximum(hi, box[:, :2].max(axis=0))
    for vertices, *_ in scene.surfaces:
        xy = (vertices - center) @ rot[:, :2]
        lo = np.minimum(lo, xy.min(axis=0, initial=np.inf))
        hi = np.maximum(hi, xy.max(axis=0, initial=-np.inf))
    if not np.isfinite([lo, hi]).all():
        raise ValueError("Nothing visible")
    shift = (lo + hi) / 2
    pos[:, :2] -= shift
    box[:, :2] -= shift
    center += rot[:, :2] @ shift
    return (2 * fit) / max((hi[0] - lo[0]) / w, (hi[1] - lo[1]) / h, 1e-12)
