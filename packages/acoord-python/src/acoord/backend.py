"""Offscreen OpenGL context selection shared by all ModernGL renders."""

import platform
from importlib.metadata import PackageNotFoundError, version

import moderngl

BACKENDS = ("auto", "default", "egl")


def open_context(backend="auto", report=None):
    """Return a caller-owned standalone context. Only auto may retry."""
    if backend not in BACKENDS:
        raise ValueError(f"Unknown backend {backend!r}, choose from {BACKENDS}")
    system = platform.system()
    native = {"Windows": "WGL", "Darwin": "CGL", "Linux": "X11"}.get(system, "default")
    choices = ("egl", "default") if system == "Linux" else ("default",)
    failures = []
    for choice in choices if backend == "auto" else (backend,):
        label = native if choice == "default" else "EGL"
        try:
            kwargs = {} if choice == "default" else {"backend": choice}
            ctx = moderngl.create_standalone_context(**kwargs)
        except Exception as exc:
            # glcontext native extensions also raise plain Exception.
            failures.append(f"{label}: {type(exc).__name__}: {exc}")
            continue
        if report is not None:
            for failure in failures:
                report(f"Failed attempt: {failure}")
            report(f"Selected backend: {label}")
        return ctx
    hint = (
        "Check Mesa/EGL for headless rendering or DISPLAY for X11."
        if system == "Linux"
        else "Use --backend default and check the system OpenGL driver."
    )
    next_step = "" if report is not None else " Run 'acoord doctor' for diagnostics."
    raise RuntimeError(
        f"Cannot initialize OpenGL 3.3 on {system} ({', '.join(failures)}). "
        f"{hint}{next_step}"
    )


def doctor(backend="auto"):
    """Exercise the actual shader programs and verify offscreen pixel readback."""
    from .renderer import VERT, FRAG, SURFACE, SHADE, GLASS_SHADE, QUAD, BLEND

    print(f"Platform: {platform.platform()}\nPython: {platform.python_version()}")
    for package in ("acoord", "moderngl", "glcontext"):
        try:
            installed = version(package)
        except PackageNotFoundError:
            installed = "no installed metadata"
        print(f"{package}: {installed}")
    stage = "Context creation"
    ctx = None
    try:
        ctx = open_context(backend, print)
        for key in ("GL_VERSION", "GL_VENDOR", "GL_RENDERER", "GL_MAX_TEXTURE_SIZE"):
            print(f"{key}: {ctx.info.get(key, 'unknown')}")
        for name, vertex, fragment in (
            ("Structure", VERT, FRAG),
            ("Isosurface", SURFACE, SHADE),
            ("Glass", SURFACE, GLASS_SHADE),
            ("Composite", QUAD, BLEND),
        ):
            stage = f"{name} shaders"
            ctx.program(vertex_shader=vertex, fragment_shader=fragment).release()
            print(f"{stage}: PASS")
        stage = "Offscreen framebuffer"
        target = ctx.simple_framebuffer((2, 2))
        target.use()
        target.clear(1, 0, 1, 1)
        if target.read(components=3) != bytes([255, 0, 255]) * 4:
            raise RuntimeError("unexpected pixel values")
        print(f"{stage}: PASS")
    except Exception as exc:
        print(f"{stage}: FAIL - {exc}")
        return 1
    finally:
        if ctx is not None:
            ctx.release()
    return 0
