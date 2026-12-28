"""Instanced spheres and cylinders, with optional transparent density meshes."""

from itertools import product
from pathlib import Path

import moderngl as gl
import numpy as np
from PIL import Image

from .appearance import View, resolve
from .scene import Scene, load
from .spec import GEOMETRY as G

VERT = "#version 330\n" + Path(__file__).with_name("vertex.glsl").read_text(encoding="utf8")
FRAG = "#version 330\n" + Path(__file__).with_name("fragment.glsl").read_text(encoding="utf8")
SURFACE = """#version 330
in vec3 p,n;
uniform vec3 scale;
out vec3 normal;
void main(){gl_Position=vec4(p*scale,1.);normal=n;}
"""
SHADE = """#version 330
in vec3 normal;
uniform vec3 tint;
uniform sampler2D previous;
uniform bool peel;
uniform float alpha;
out vec4 frag;
void main(){
    if(peel && gl_FragCoord.z>=texelFetch(previous,ivec2(gl_FragCoord.xy),0).r-0.0000002) discard;
    float a=abs(normalize(normal).z);
    // With peeling, the rear surface contributes through the front layer.
    float light = .30 + .70*a;
    float shine = .017 + .235*a*a;
    if (peel) {
        light = .30 + .70*pow(a,.65);
        shine = .009 + .47*a;
    }
    frag=vec4(mix(vec3(shine),vec3(light),tint),alpha);
}"""
QUAD = """#version 330
void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}
"""
BLEND = """#version 330
uniform sampler2D layer;
out vec4 frag;
void main(){frag=texelFetch(layer,ivec2(gl_FragCoord.xy),0);}
"""


def _basis(cell, view):
    # Look down the oriented face normal, with the first vector horizontal.
    axes = {"top": (0, 1), "side": (0, 2), "end": (1, 2)}
    if view not in axes:
        raise ValueError("Unknown view")
    a, b = cell[list(axes[view])]
    x = a / np.linalg.norm(a)
    z = np.cross(x, b)
    z /= np.linalg.norm(z)
    return np.stack([x, np.cross(z, x), z], axis=1)


def _rod(p, q, r, color):
    axis = q - p
    unit = axis / np.linalg.norm(axis)
    x = np.cross(unit, np.eye(3)[np.argmin(abs(unit))])
    x *= r / np.linalg.norm(x)
    return np.concatenate([p, x, np.cross(unit, x), axis, color])


def _objects(scene, pos, radii, box, sticks, show_cell, colors, visible):
    spheres = [
        np.concatenate([p, (np.eye(3) * r).ravel(), c])
        for p, r, c, show in zip(pos, radii, colors, visible)
        if show
    ]
    yield spheres, scene.material.gloss, True
    rods = []
    lines = []
    calibrated = scene.material.curvature > 0
    split_weight = G["splitWeight"] if calibrated else 0.45
    if sticks.any():
        for i, j, dashed in scene.bonds:
            if not (visible[i] and visible[j] and (sticks[i] or sticks[j])):
                continue
            p, q = pos[i], pos[j]
            vec = q - p
            if dashed:
                for n in range(G["dashCount"]):
                    t = G["dashStart"] + n * G["dashSpacing"]
                    lines.append(
                        _rod(p + t * vec, p + (t + G["dashLength"]) * vec,
                             G["dashRadius"], G["dashColor"])
                    )
                continue
            fraction = np.clip(
                0.5 + split_weight * (radii[i] - radii[j]) / np.linalg.norm(vec), 0.01, 0.99
            )
            m = p + vec * fraction
            rods.extend(
                [
                    _rod(p, m, scene.material.bond_radius, colors[i]),
                    _rod(m, q, scene.material.bond_radius, colors[j]),
                ]
            )
    if show_cell:
        width, ink = (G["cellRadius"], G["cellColor"]) if calibrated else (0.007, [0.25] * 3)
        for i, p in enumerate(box):
            for bit in (1, 2, 4):
                if not i & bit:
                    lines.append(_rod(p, box[i | bit], width, ink))
    yield rods, scene.material.bond_gloss, False
    yield lines, -1.0, False


def _instances(ctx, program, items, sphere):
    stride = G["segments"] + 1
    angle = np.linspace(0, 2 * np.pi, stride)
    phi = np.linspace(-np.pi / 2, np.pi / 2, G["segments"] // 2 + 1)[:, None]
    r, z = (np.cos(phi), np.sin(phi)) if sphere else (1.0, np.array([[0.0], [1.0]]))
    data = np.stack(
        np.broadcast_arrays(r * np.cos(angle), r * np.sin(angle), z), axis=-1
    )
    idx = np.arange(data.size // 3).reshape(-1, stride)[:-1, :-1].reshape(-1, 1)
    faces = idx + [0, 1, stride, 1, stride + 1, stride]
    vao = ctx.vertex_array(
        program,
        [
            (ctx.buffer(data.astype("f")), "3f", "local"),
            (
                ctx.buffer(np.array(items, "f")),
                "3f 3f 3f 3f 3f /i",
                "origin",
                "x",
                "y",
                "z",
                "tint",
            ),
        ],
        ctx.buffer(faces.astype("i")),
    )
    vao.render(instances=len(items))


def _overlay(ctx, target, scene, scale, rot, center, opacity, mode):
    # Select one surface per pixel per pass, then blend it exactly once.
    program = ctx.program(vertex_shader=SURFACE, fragment_shader=SHADE)
    program["scale"].value = scale
    # Effective per-layer opacity fitted to the H2 reference at the default slider value.
    program["alpha"].value = 1 - (1 - opacity) ** (1.56 if mode == "back" else 3.28)
    program["peel"].value = mode == "back"
    meshes = []
    for p, n, idx, color in scene.surfaces:
        data = np.column_stack(((p - center) @ rot, n @ rot)).astype("f")
        vao = ctx.vertex_array(
            program, [(ctx.buffer(data), "3f 3f", "p", "n")], ctx.buffer(idx)
        )
        meshes.append((vao, color))
    quad = ctx.vertex_array(ctx.program(vertex_shader=QUAD, fragment_shader=BLEND), [])
    layer = ctx.texture(target.size, 4)
    depths = [target.depth_attachment, ctx.depth_texture(target.size)]
    for d in depths:
        d.compare_func = ""
    buffers = [ctx.framebuffer([layer], d) for d in depths]
    ctx.blend_func = gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA
    for i in range(12 if mode == "back" else 1):
        if mode == "back":
            buffers[1 - i % 2].use()
            buffers[1 - i % 2].clear(depth=0)
            depths[i % 2].use(0)
            ctx.depth_func = ">"
        else:
            ctx.framebuffer([layer]).clear()
            buffers[0].use()
            depths[1].use(0)
            ctx.depth_func = "<"
        ctx.enable_only(gl.DEPTH_TEST)
        for vao, color in meshes:
            program["tint"].value = color
            vao.render()
        target.use()
        ctx.enable_only(gl.BLEND)
        layer.use(0)
        quad.render(vertices=3)


def render(
    source,
    output=None,
    *,
    backend="egl",
    preset=None,
    save_scene=None,
    pixels_per_angstrom=None,
    **options,
):
    """Render an RGB image. An explicit pixel scale fixes the crop across models."""
    if pixels_per_angstrom is not None and (
        type(pixels_per_angstrom) not in (float, int)
        or not np.isfinite(pixels_per_angstrom) or pixels_per_angstrom <= 0
    ):
        raise ValueError("Expected a positive finite pixel scale")
    if output is not None:
        output = Path(output)
        if output.suffix.lower() != ".png" or (
            isinstance(source, (str, Path))
            and Path(source).resolve() == output.resolve()
        ):
            raise ValueError("Choose a separate .png output")
    settings = {k: options.pop(k) for k in View.__dataclass_fields__ if k in options}
    if isinstance(source, Scene) and options:
        raise ValueError(f"Unexpected options: {list(options)}")
    if isinstance(source, Scene):
        scene = source if preset is None else source.with_preset(preset)
    else:
        scene = load(source, preset=preset, **options)
    view = scene.view.updated(**settings)
    size, ss, cell = view.size, view.ss, view.cell
    w, h = size
    rot = _basis(scene.cell, view.view) @ view.matrix()
    if (
        save_scene
        and isinstance(source, (str, Path))
        and Path(source).resolve() == Path(save_scene).resolve()
    ):
        raise ValueError("Choose a separate JSON output")
    center = scene.cell.sum(axis=0) * 0.5
    pos = (scene.positions - center) @ rot
    box = (np.array(list(product((0, 1), repeat=3))) - 0.5) @ scene.cell @ rot
    colors, radii, sticks, visible = resolve(scene, view.style)
    if not visible.any() and not (cell or scene.surfaces):
        raise ValueError("Nothing visible")
    extent = (abs(pos[visible]) + radii[visible, None]).max(axis=0, initial=0.0)
    if cell or scene.surfaces:
        extent = np.maximum(extent, abs(box).max(axis=0) + (G["cellRadius"] if scene.material.curvature else 0.007))
    factor = G["frameFraction"] / max(extent[0] / w, extent[1] / h)
    if pixels_per_angstrom is not None:
        factor = 2 * pixels_per_angstrom
    scale = (factor / w, factor / h, -0.95 / extent[2])
    ctx = gl.create_standalone_context(
        **({} if backend == "default" else {"backend": backend})
    )
    try:
        dims = (w * ss, h * ss)
        if max(dims) > ctx.info["GL_MAX_TEXTURE_SIZE"]:
            raise ValueError("Reduce size or ss for this GPU")
        target = ctx.framebuffer([ctx.texture(dims, 4)], ctx.depth_texture(dims))
        target.use()
        target.clear(1, 1, 1, 1)
        ctx.enable_only(gl.DEPTH_TEST)
        program = ctx.program(vertex_shader=VERT, fragment_shader=FRAG)
        mat = scene.material
        program["ambient"].value = mat.ambient
        program["diffuse"].value = mat.diffuse
        # Scale by the longest lattice vector so rotation leaves lighting stable.
        span = max(np.linalg.norm(scene.cell, axis=1).max(), 1e-6)
        program["curvature"].value = mat.curvature / span
        program["inverseSpan"].value = 1 / span if mat.curvature and not scene.surfaces else 1
        program["scale"].value = scale
        program["fog_rate"].value = (
            mat.volume_fog_rate if scene.surfaces else mat.fog_rate
        )
        program["fog_start"].value = (
            mat.volume_fog_start if scene.surfaces else mat.fog_start
        )
        for items, gloss, sphere in _objects(
            scene, pos, radii, box, sticks, cell, colors, visible
        ):
            if not items:
                continue
            program["shininess"].value = mat.shininess if sphere else mat.bond_shininess
            program["sphere"].value = sphere
            program["gloss"].value = gloss
            _instances(ctx, program, items, sphere)
        if scene.surfaces:
            _overlay(ctx, target, scene, scale, rot, center, view.opacity, view.mode)
        im = Image.frombytes(
            "RGB", dims, target.read(components=3), "raw", "RGB", 0, -1
        )
    finally:
        ctx.release()
    if ss > 1:
        im = im.resize(size, Image.Resampling.LANCZOS)
    if output is not None:
        output.parent.mkdir(parents=True, exist_ok=True)
        im.save(output, format="PNG", dpi=(600, 600), compress_level=3)
    if save_scene is not None:
        from dataclasses import replace

        replace(scene, view=view).save(save_scene)
    return im
