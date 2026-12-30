"""GL programs, shared instance buffers, color, isosurface and picking passes."""

from dataclasses import dataclass
from pathlib import Path

import moderngl as gl
import numpy as np

from .spec import GEOMETRY as G
from .styles import preset_values, surface_layers

_CAMERA = """#version 330
#define ACOORD_CAMERA
uniform float inverseDistance;
"""
# Homogeneous projection for every geometry and picking pass. With z toward
# the eye and scale.z = -1/H, the planes z = ±H map to NDC depths ∓1.
_PROJECTION = (
    _CAMERA
    + """
vec4 projectPoint(vec3 p, vec3 scale) {
    if (inverseDistance == 0.) return vec4(p*scale, 1.);
    return vec4(p.xy*scale.xy, p.z*scale.z - inverseDistance/scale.z,
                1. - p.z*inverseDistance);
}
"""
)
VERT = _PROJECTION + Path(__file__).with_name("vertex.glsl").read_text(encoding="utf8")
FRAG = _CAMERA + Path(__file__).with_name("fragment.glsl").read_text(encoding="utf8")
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


SURFACE = (
    _PROJECTION
    + """
in vec3 p,n,rgb;
out vec3 tint;
uniform vec3 scale;
out vec3 normal,viewPosition;
void main(){gl_Position=projectPoint(p,scale);normal=n;tint=rgb;viewPosition=p;}
"""
)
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
        _CAMERA
        + "#define ACOORD_CUSTOM\nin vec3 viewPosition;\n"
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


def _rod(p, q, r, color):
    axis = q - p
    unit = axis / np.linalg.norm(axis)
    x = np.cross(unit, np.eye(3)[np.argmin(abs(unit))])
    x *= r / np.linalg.norm(x)
    return np.concatenate([p, x, np.cross(unit, x), axis, color])


def _program(ctx, vertex, fragment):
    key = (vertex, fragment)
    if key not in ctx.extra:
        ctx.extra[key] = ctx.program(vertex_shader=vertex, fragment_shader=fragment)
    return ctx.extra[key]


def _projection(program, scale, inverse_distance):
    # Programs are reused across frames, including transitions back to orthographic.
    program["scale"].value = scale
    program["inverseDistance"].value = inverse_distance


def _geometry(ctx, program, sphere):
    stride = G["segments"] + 1
    angle = np.linspace(0, 2 * np.pi, stride)
    phi = np.linspace(-np.pi / 2, np.pi / 2, G["segments"] // 2 + 1)[:, None]
    r, z = (np.cos(phi), np.sin(phi)) if sphere else (1.0, np.array([[0.0], [1.0]]))
    data = np.stack(np.broadcast_arrays(r * np.cos(angle), r * np.sin(angle), z), axis=-1)
    idx = np.arange(data.size // 3).reshape(-1, stride)[:-1, :-1].reshape(-1, 1)
    faces = idx + [0, 1, stride, 1, stride + 1, stride]
    instances = ctx.buffer(reserve=60, dynamic=True)
    depth = "depthFog" in program
    vao = ctx.vertex_array(
        program,
        [
            (ctx.buffer(data.astype("f")), "3f", "local"),
            (
                instances,
                "3f 3f 3f 3f 3f 2f /i" if depth else "3f 3f 3f 3f 3f /i",
                "origin",
                "x",
                "y",
                "z",
                "tint",
                *(("depthFog",) if depth else ()),
            ),
        ],
        ctx.buffer(faces.astype("i")),
    )
    return vao, instances


def _instances(ctx, program, items, sphere):
    if not len(items):
        return
    key = (program, sphere)
    if key not in ctx.extra:
        ctx.extra[key] = _geometry(ctx, program, sphere)
    vao, instances = ctx.extra[key]
    data = np.asarray(items, "f")
    if "depthFog" in program and data.shape[1] == 15:
        # Cell edges and nodes stay clear.
        data = np.pad(data, ((0, 0), (0, 2)))
    if data.nbytes > instances.size:
        instances.orphan(data.nbytes)
    instances.write(data)
    vao.render(instances=len(items))


# Keep the shared vertex transform and instance layout. Two exact 16-bit halves
# in the tint slots carry the display index + 1, leaving zero for non-atom hits.
_PICK = """#version 330
in vec3 col;
out uint hit;
void main(){
    uvec2 parts=uvec2(round(col.xy));
    hit=parts.x | (parts.y << 16u);
}
"""
_BLOCK = """#version 330
out uint hit;
void main(){hit=0u;}
"""


def _read_map(target, camera, *, depth):
    """Read only the rectangle surviving the C1 paste, in bounded bottom-up strips."""
    w, h = camera.size
    dx, dy = camera.offset
    x, y = max(0, dx), max(0, dy)
    nx, ny = w - abs(dx), h - abs(dy)
    if depth:
        result = np.full((h, w), np.inf, dtype=np.float32)
    else:
        result = np.full((h, w), -1, dtype=np.int32)
    if nx > 0 and ny > 0:
        # Keep the transfer buffer near 1 MiB even for large figures.
        rows = min(ny, max(1, (1 << 20) // (nx * result.itemsize)))
        buffer = np.empty((rows, nx), dtype=result.dtype)
        for start in range(0, ny, rows):
            n = min(rows, ny - start)
            dest = result[y + start : y + start + n, x : x + nx]
            target.read_into(
                buffer,
                viewport=(x - dx, h - (y - dy + start + n), nx, n),
                components=1,
                attachment=-1 if depth else 0,
                dtype="f4" if depth else "u4",
            )
            raw = buffer[:n][::-1]
            if depth:
                # With GL_LESS the far clear value cannot be a geometry hit.
                if camera.projection == "perspective":
                    # Invert the homogeneous divide before exposing linear Å depths.
                    z = raw.astype(float) * 2 - 1
                    ratio = camera.half_depth * camera.inverse_distance
                    dest[:] = camera.half_depth * (z - ratio) / (1 - z * ratio)
                    dest[raw == 1] = np.inf
                else:
                    raw[raw == 1] = np.inf
                    np.subtract(raw, 0.5, out=dest)
                    dest *= 2 * camera.half_depth
            else:
                np.subtract(raw, 1, out=dest)
    result.flags.writeable = False
    return result


def _pick_atoms(ctx, camera, groups, visible, layers, *, atom_id_map, depth_map):
    """Rasterize opaque geometry once for either or both pixel-center maps."""
    w, h = camera.size
    factor = camera.pixels_per_angstrom * 2
    scale = (factor / w, factor / h, -1 / camera.half_depth)
    with ctx:
        ctx.gc()
        target = ctx.extra.get("pick_target")
        if (
            target is None
            or target.size != camera.size
            or bool(target.color_attachments) != atom_id_map
        ):
            colors = [ctx.texture(camera.size, 1, dtype="u4")] if atom_id_map else []
            target = ctx.framebuffer(colors, ctx.depth_renderbuffer(camera.size))
            ctx.extra["pick_target"] = target
        target.use()
        target.clear()
        ctx.enable_only(gl.DEPTH_TEST)
        ctx.depth_func = "<"
        program = _program(ctx, VERT, _PICK)
        _projection(program, scale, camera.inverse_distance)
        for items, sphere, atoms in groups:
            if not items:
                continue
            data = np.asarray(items, "f")
            if atoms and atom_id_map:
                ids = np.flatnonzero(visible) + 1
                data[:, 12] = ids & 0xFFFF
                data[:, 13] = ids >> 16
            elif atom_id_map:
                data[:, 12:14] = 0
            _instances(ctx, program, data, sphere)
        for (points, _, idx, _), params in layers:
            if params["opacity"] < 1:
                continue
            program = _program(ctx, SURFACE, _BLOCK)
            _projection(program, scale, camera.inverse_distance)
            verts = ctx.buffer(camera.transform(points).astype("f"))
            ctx.vertex_array(program, [(verts, "3f", "p")], ctx.buffer(idx)).render()
        ids = _read_map(target, camera, depth=False) if atom_id_map else None
        depths = _read_map(target, camera, depth=True) if depth_map else None
    return ids, depths


def _surface_draw(ctx, program, mesh, center, rot, stream):
    """Keep a single VBO for peeling, or stream local triangles on single-pass draws."""
    p, n, idx, color = mesh
    colors = np.broadcast_to(color, p.shape)
    block = 32768
    chunks = []
    if stream and len(p) > block:
        for i in range(0, len(idx), block):
            faces = idx[i:i + block]
            first, stop = int(faces.min()), int(faces.max()) + 1
            if stop - first > 2 * block:
                chunks.clear()
                break
            chunks.append((first, stop, faces))
    capacity = max((stop - first for first, stop, _ in chunks), default=len(p))
    data = np.empty((capacity if chunks else min(capacity, block), 9), dtype="f")
    vertices = ctx.buffer(reserve=capacity * data.strides[0], dynamic=bool(chunks))
    indices = ctx.buffer(reserve=block * 3 * idx.itemsize, dynamic=True) if chunks else ctx.buffer(idx)
    vao = ctx.vertex_array(program, [(vertices, "3f 3f 3f", "p", "n", "rgb")], indices)

    def upload(first, stop, offset=0):
        part = slice(first, stop)
        chunk = data[: stop - first]
        chunk[:, :3] = (p[part] - center) @ rot
        chunk[:, 3:6] = n[part] @ rot
        chunk[:, 6:] = colors[part]
        vertices.write(chunk, offset=offset)

    if not chunks:
        for i in range(0, len(p), block):
            upload(i, min(i + block, len(p)), i * data.strides[0])
        return vao.render

    def draw():
        for first, stop, faces in chunks:
            upload(first, stop)
            indices.write(faces - first)
            vao.render(vertices=faces.size)

    return draw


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
    inverse_distance=0.0,
):
    # Select one surface per pixel per pass, then blend it exactly once.
    if layers is None:
        values = preset_values("acoord" if scene.preset == "acoord" and not legacy else "vesta")
        layers = surface_layers(scene, values, opacity, False)
    layers = list(layers)
    nearest = (
        mode == "back" and capture is None and shader is None
        and all(params["opacity"] == 1 for _, params in layers)
    )
    meshes = []
    programs = {}
    for mesh, params in layers:
        mat = params["material"]
        fragment = shader or (GLASS_SHADE if mat["model"] == "glass" else SHADE)
        if fragment not in programs:
            programs[fragment] = _program(ctx, SURFACE, fragment)
        program = programs[fragment]
        _projection(program, scale, inverse_distance)
        blend = params["blend"]
        alpha = params["opacity"]
        if blend["model"] == "exponential":
            alpha = 1 - (1 - alpha) ** blend[mode]
        program["peel"].value = mode == "back"
        draw = _surface_draw(ctx, program, mesh, center, rot, nearest)
        meshes.append((draw, program, alpha, mat))
    if not meshes:
        return
    quad = ctx.vertex_array(_program(ctx, QUAD, BLEND), [])
    layer = ctx.texture(target.size, 4)
    # Preserve opaque depth for the E4 cell pass when peeling from the back.
    opaque = target.depth_attachment
    opaque.compare_func = ""
    # Opaque meshes only need the nearest fragment. Retain back-mode shading
    # and its original opaque depth test without writing to the cell depth.
    depths = [ctx.depth_texture(target.size) if mode == "back" else opaque]
    if not nearest:
        depths.append(ctx.depth_texture(target.size))
    for d in depths:
        d.compare_func = ""
    buffers = [ctx.framebuffer([layer], d) for d in depths]
    # Straight source, premultiplied target. Coverage must not be squared.
    ctx.blend_func = gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA
    # Each nonempty pass is strictly nearer. Stop at the first empty depth layer.
    if "query" not in ctx.extra:
        ctx.extra["query"] = ctx.query(samples=True)
    query = ctx.extra["query"]
    i = 0
    while True:
        if nearest:
            buffers[0].use()
            buffers[0].clear()
            opaque.use(0)
            ctx.depth_func = "<"
        elif mode == "back":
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
            for draw, program, alpha, mat in meshes:
                program["alpha"].value = alpha
                for key, value in mat.items():
                    uniform = "iso_" + key
                    if uniform in program:
                        program[uniform].value = value
                draw()
        if not query.samples:
            break
        if capture is not None:
            capture(layer, depths[1 - i % 2] if mode == "back" else depths[0])
        target.use()
        ctx.enable_only(gl.BLEND)
        layer.use(0)
        quad.render(vertices=3)
        if nearest or mode != "back":
            break
        i += 1


def _paint(
    ctx,
    scale,
    scene,
    view,
    config,
    pos,
    radii,
    visible,
    groups,
    lighting=None,
    *,
    inverse_distance=0.0,
):
    """Draw one layer's opaque objects into the current color and depth buffers."""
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
    fog = config.get("fog", {})
    mode = fog.get("mode", "classic")
    vertex = VERT
    if mode == "depth":
        define = "#version 330\n#define ACOORD_DEPTH_FOG"
        vertex = VERT.replace("#version 330", define)
        fragment = fragment.replace("#version 330", define)
    program = _program(ctx, vertex, fragment)
    mat = scene.material
    program["ambient"].value = mat.ambient
    program["diffuse"].value = mat.diffuse
    # Scale by the longest lattice vector so rotation leaves lighting stable.
    span = (
        max(float(np.linalg.norm(np.ptp(scene.positions, axis=0))), 2 * max(radii))
        if scene.molecular and len(radii)
        else max(np.linalg.norm(scene.cell, axis=1).max(), 1e-6)
    )
    program["curvature"].value = mat.curvature / span
    _projection(program, scale, inverse_distance)
    if mode != "depth":
        program["inverseSpan"].value = 1 / span if mat.curvature and not scene.surfaces else 1
        if scene.surfaces:
            rate = fog.get("volume_strength", mat.volume_fog_rate)
            start = fog.get("volume_start", mat.volume_fog_start)
        else:
            rate = fog.get("strength", mat.fog_rate)
            start = fog.get("start", mat.fog_start)
        program["fog_rate"].value = 0 if mode == "none" else rate
        program["fog_start"].value = start
    if lighting:
        lighting.bind(ctx, program, pos[visible], radii[visible])
    for items, gloss, sphere in groups:
        if not len(items):
            continue
        program["shininess"].value = mat.shininess if sphere else mat.bond_shininess
        program["sphere"].value = sphere
        program["gloss"].value = gloss
        _instances(ctx, program, items, sphere)
    return program
