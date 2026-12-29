"""Instanced spheres and cylinders, with optional transparent density meshes."""

from dataclasses import dataclass, replace
from itertools import product
from pathlib import Path

import moderngl as gl
import numpy as np
from PIL import Image, ImageColor

from .appearance import View, resolve
from .backend import open_context
from .scene import Scene, load
from .spec import GEOMETRY as G
from .styles import Style, apply, preset_values, rgb, surface_layers

VERT = "#version 330\n" + Path(__file__).with_name("vertex.glsl").read_text(encoding="utf8")
FRAG = "#version 330\n" + Path(__file__).with_name("fragment.glsl").read_text(encoding="utf8")
FRONT = (
    FRAG.replace("#version 330", "#version 330\n#define ACOORD_SATIN")
    + "\n"
    + Path(__file__).with_name("lighting.glsl").read_text(encoding="utf8")
)


@dataclass(frozen=True)
class Light:
    name: str
    direction: tuple = (0.0, 0.0, 1.0)
    ao: float = 0.0
    fragment: str = FRONT

    def bind(self, ctx, program, positions, radii):
        if self.fragment == FRAG:
            if self.name == "Jmol":
                program["curvature"].value = 0.0
            return
        program["keyLight"].value = self.direction
        program["strength"].value = self.ao
        data = np.column_stack((positions, radii)).astype("f") if self.ao else ()
        if not len(data):
            data = np.zeros((1, 4), dtype="f")
        if len(data) > ctx.info["GL_MAX_TEXTURE_SIZE"]:
            raise ValueError("Too many visible atoms for sphere AO on this GPU")
        ctx.texture((len(data), 1), 4, data, dtype="f4").use(0)
        program["atoms"].value = 0


SURFACE = """#version 330
in vec3 p,n,rgb;
out vec3 tint;
uniform vec3 scale;
out vec3 normal;
void main(){gl_Position=vec4(p*scale,1.);normal=n;tint=rgb;}
"""
SURFACE_MAIN = """
in vec3 normal;
in vec3 tint;
uniform sampler2D previous;
uniform bool peel;
uniform float alpha;
out vec4 frag;
void main(){
    if(peel && gl_FragCoord.z>=texelFetch(previous,ivec2(gl_FragCoord.xy),0).r-0.0000002) discard;
    frag=vec4(surfaceColor(normal, tint, peel),alpha);
}"""


def _surface_shader(filename):
    return (
        "#version 330\n#define ACOORD_CUSTOM\n"
        + Path(__file__).with_name(filename).read_text(encoding="utf8")
        + SURFACE_MAIN
    )


SHADE = _surface_shader("isosurface.glsl")
GLASS_SHADE = _surface_shader("glass.glsl")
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


def _objects(scene, pos, radii, box, sticks, show_cell, colors, visible, cell_edges=None, config=None):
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
    bonds = config["bonds"] if config else {}
    split_weight = bonds.get("split", split_weight)
    if sticks.any():
        for index, (i, j, dashed) in enumerate(scene.bonds):
            local = scene.bond_styles.get(index, {})
            if not local.get("visible", bonds.get("visible", True)):
                continue
            color = local.get("color", bonds.get("color", "auto"))
            fixed = None if color == "auto" else rgb(color)
            radius = local.get("radius", scene.material.bond_radius)
            if not (visible[i] and visible[j] and (sticks[i] or sticks[j])):
                continue
            p, q = pos[i], pos[j]
            vec = q - p
            if dashed:
                for n in range(G["dashCount"]):
                    t = G["dashStart"] + n * G["dashSpacing"]
                    lines.append(
                        _rod(
                            p + t * vec,
                            p + (t + G["dashLength"]) * vec,
                            local.get("radius", G["dashRadius"]),
                            fixed or G["dashColor"],
                        )
                    )
                continue
            fraction = np.clip(
                0.5 + split_weight * (radii[i] - radii[j]) / np.linalg.norm(vec), 0.01, 0.99
            )
            m = p + vec * fraction
            rods.extend(
                [
                    _rod(p, m, radius, fixed or colors[i]),
                    _rod(m, q, radius, fixed or colors[j]),
                ]
            )
    if show_cell and cell_edges is not None:
        lines.extend(cell_edges)
    elif show_cell:
        width, ink = (G["cellRadius"], G["cellColor"]) if calibrated else (0.007, [0.25] * 3)
        if config:
            width, ink = config["cell"]["width"], rgb(config["cell"]["color"])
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
    data = np.stack(np.broadcast_arrays(r * np.cos(angle), r * np.sin(angle), z), axis=-1)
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


def _overlay(
    ctx,
    target,
    scene,
    scale,
    rot,
    center,
    opacity,
    mode,
    *,
    capture=None,
    shader=None,
    legacy=False,
    layers=None,
):
    # Select one surface per pixel per pass, then blend it exactly once.
    if layers is None:
        values = preset_values("acoord" if scene.preset == "acoord" and not legacy else "vesta")
        layers = surface_layers(scene, values, opacity, False)
    meshes = []
    programs = {}
    for (p, n, idx, color), params in layers:
        mat = params["material"]
        fragment = shader or (GLASS_SHADE if mat["model"] == "glass" else SHADE)
        if fragment not in programs:
            programs[fragment] = ctx.program(vertex_shader=SURFACE, fragment_shader=fragment)
        program = programs[fragment]
        program["scale"].value = scale
        blend = params["blend"]
        alpha = params["opacity"]
        if blend["model"] == "exponential":
            alpha = 1 - (1 - alpha) ** blend[mode]
        program["peel"].value = mode == "back"
        data = np.column_stack(((p - center) @ rot, n @ rot, np.broadcast_to(color, p.shape))).astype(
            "f"
        )
        vao = ctx.vertex_array(
            program, [(ctx.buffer(data), "3f 3f 3f", "p", "n", "rgb")], ctx.buffer(idx)
        )
        meshes.append((vao, program, alpha, mat))
    if not meshes:
        return
    quad = ctx.vertex_array(ctx.program(vertex_shader=QUAD, fragment_shader=BLEND), [])
    layer = ctx.texture(target.size, 4)
    # Preserve opaque depth for the E4 cell pass when peeling from the back.
    opaque = target.depth_attachment
    opaque.compare_func = ""
    depths = [
        ctx.depth_texture(target.size) if mode == "back" else opaque,
        ctx.depth_texture(target.size),
    ]
    for d in depths:
        d.compare_func = ""
    buffers = [ctx.framebuffer([layer], d) for d in depths]
    ctx.blend_func = gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA
    # Each nonempty pass is strictly nearer. Stop at the first empty depth layer.
    query = ctx.query(samples=True)
    i = 0
    while True:
        if mode == "back":
            buffers[1 - i % 2].use()
            buffers[1 - i % 2].clear(depth=0)
            (opaque if i == 0 else depths[i % 2]).use(0)
            ctx.depth_func = ">"
        else:
            ctx.framebuffer([layer]).clear()
            buffers[0].use()
            depths[1].use(0)
            ctx.depth_func = "<"
        ctx.enable_only(gl.DEPTH_TEST)
        with query:
            for vao, program, alpha, mat in meshes:
                program["alpha"].value = alpha
                for key, value in mat.items():
                    uniform = "iso_" + key
                    if uniform in program:
                        program[uniform].value = value
                vao.render()
        if not query.samples:
            break
        if capture is not None:
            capture(layer, depths[1 - i % 2] if mode == "back" else depths[0])
        target.use()
        ctx.enable_only(gl.BLEND)
        layer.use(0)
        quad.render(vertices=3)
        if mode != "back":
            break
        i += 1


def render(
    source,
    output=None,
    *,
    backend="auto",
    background=None,
    appearance=None,
    preset=None,
    save_scene=None,
    pixels_per_angstrom=None,
    _lighting=None,
    _cell_edges=None,
    _cell_nodes=None,
    _cell_pass=None,
    **options,
):
    """Render with a CSS RGB background and optional fixed pixels per angstrom."""
    if appearance is not None and (preset is not None or not isinstance(appearance, Style)):
        raise ValueError("Use appearance=Style(...) without preset")
    if pixels_per_angstrom is not None and (
        type(pixels_per_angstrom) not in (float, int)
        or not np.isfinite(pixels_per_angstrom)
        or pixels_per_angstrom <= 0
    ):
        raise ValueError("Expected a positive finite pixel scale")
    if output is not None:
        output = Path(output)
        if output.suffix.lower() != ".png" or (
            isinstance(source, (str, Path)) and Path(source).resolve() == output.resolve()
        ):
            raise ValueError("Choose a separate .png output")
    settings = {k: options.pop(k) for k in View.__dataclass_fields__ if k in options}
    if isinstance(source, Scene) and options:
        raise ValueError(f"Unexpected options: {list(options)}")
    if isinstance(source, Scene):
        scene = source if preset is None else source.with_preset(preset)
    else:
        scene = load(source, preset=preset, **options)
    if appearance is not None:
        scene = replace(scene).configure(appearance=appearance)
    source_scene = scene
    custom = scene.appearance_doc is not None
    config = (
        scene.appearance_doc["frozen"]
        if custom
        else preset_values("acoord" if scene.preset == "acoord" else "vesta")
    )
    if background is None:
        background = config["background"]
    if not isinstance(background, str):
        raise ValueError("Expected an RGB background color")
    clear = ImageColor.getrgb(background)
    if len(clear) != 3:
        raise ValueError("Expected an RGB background color")
    if custom:
        scene = apply(scene, config)
        settings.setdefault("cell", scene.view.cell and config["cell"]["visible"])
        if scene.view.axes is None:
            settings.setdefault("axes", config["axes"]["visible"])
    view = scene.view.updated(**settings)
    layers = list(surface_layers(scene, config, view.opacity, custom))
    if custom:
        scene = replace(scene, surfaces=[mesh for mesh, _ in layers])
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
        extent = np.maximum(
            extent, abs(box).max(axis=0) + (G["cellRadius"] if scene.material.curvature else 0.007)
        )
    camera = config["camera"]
    factor = (2 * camera["fit"] if custom else G["frameFraction"]) / max(extent[0] / w, extent[1] / h)
    standard = all(hook is None for hook in (_lighting, _cell_pass, _cell_edges, _cell_nodes))
    axes = standard if view.axes is None else view.axes
    if standard or axes:
        from . import _framing
    if standard and config["cell"]["model"] == "screen":
        from functools import partial

        _cell_pass = partial(_framing.cell_pass, config=config["cell"])
    if standard and camera["framing"] == "balanced" and pixels_per_angstrom is None:
        factor = _framing.balance(
            scene, pos, radii, visible, sticks, box, center, rot, view, fit=camera["fit"]
        )
    if pixels_per_angstrom is not None:
        factor = 2 * pixels_per_angstrom

    def draw(fit):
        lighting = _lighting
        factor = base_factor * fit / 90 if fit != 90 else base_factor
        scale = (factor / w, factor / h, -0.95 / extent[2])
        ctx = open_context(backend)
        try:
            dims = (w * ss, h * ss)
            if max(dims) > ctx.info["GL_MAX_TEXTURE_SIZE"]:
                raise ValueError("Reduce size or ss for this GPU")
            target = ctx.framebuffer([ctx.texture(dims, 4)], ctx.depth_texture(dims))
            target.use()
            target.clear(*(v / 255 for v in clear), 1)
            ctx.enable_only(gl.DEPTH_TEST)
            light = config["lighting"]
            ao = light["spacefill_ao" if view.style == "spacefill" else "ao"]
            directional = light["model"] == "satin" or ao > 0 or light["direction"] != [0, 0, 1]
            if lighting is None and directional and visible.any():
                lighting = Light(
                    "satin",
                    light["direction"],
                    ao,
                )
            fragment = lighting.fragment if lighting else FRAG
            program = ctx.program(vertex_shader=VERT, fragment_shader=fragment)
            mat = scene.material
            program["ambient"].value = mat.ambient
            program["diffuse"].value = mat.diffuse
            # Scale by the longest lattice vector so rotation leaves lighting stable.
            span = max(np.linalg.norm(scene.cell, axis=1).max(), 1e-6)
            program["curvature"].value = mat.curvature / span
            program["inverseSpan"].value = 1 / span if mat.curvature and not scene.surfaces else 1
            program["scale"].value = scale
            program["fog_rate"].value = mat.volume_fog_rate if scene.surfaces else mat.fog_rate
            program["fog_start"].value = mat.volume_fog_start if scene.surfaces else mat.fog_start
            if lighting:
                lighting.bind(ctx, program, pos[visible], radii[visible])
            cell_edges = _cell_edges(box, factor / 2) if cell and _cell_edges else None
            for items, gloss, sphere in _objects(
                scene,
                pos,
                radii,
                box,
                sticks,
                cell and _cell_pass is None,
                colors,
                visible,
                cell_edges,
                config if custom else None,
            ):
                if not items:
                    continue
                program["shininess"].value = mat.shininess if sphere else mat.bond_shininess
                program["sphere"].value = sphere
                program["gloss"].value = gloss
                _instances(ctx, program, items, sphere)
            if cell and _cell_nodes:
                # Unlit vertex markers share depth with the cell but never occlude ambient light.
                nodes = _cell_nodes(box, factor / 2)
                program["sphere"].value = True
                program["gloss"].value = -1.0
                _instances(ctx, program, nodes, True)
            if scene.surfaces:
                _overlay(ctx, target, scene, scale, rot, center, view.opacity, view.mode, layers=layers)
            if cell and _cell_pass:
                _cell_pass(ctx, target, program, box, factor / 2)
            im = Image.frombytes("RGB", dims, target.read(components=3), "raw", "RGB", 0, -1)
        finally:
            ctx.release()
        if ss > 1:
            im = im.resize(size, Image.Resampling.LANCZOS)
        return im

    base_factor = factor
    if axes:
        im = _framing.fixed_axes(
            draw, scene.cell @ rot, size, clear, pixels_per_angstrom is None, config=config["axes"]
        )
    else:
        im = draw(90)
    if output is not None:
        output.parent.mkdir(parents=True, exist_ok=True)
        im.save(output, format="PNG", dpi=(600, 600), compress_level=3)
    if save_scene is not None:
        saved = replace(source_scene, view=view)
        if custom:
            saved.configure(cell=view.cell)
            saved.appearance_doc["frozen"]["background"] = "#%02x%02x%02x" % clear
        saved.save(save_scene)
    return im
