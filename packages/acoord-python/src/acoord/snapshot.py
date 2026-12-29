"""Self-contained, versioned JSON. Mesh payloads are little-endian triples."""

import json
from base64 import b64decode, b64encode
from dataclasses import asdict
from pathlib import Path

import numpy as np

from .appearance import View
from .presets import Material

FORMAT = "acoord/1"


def save(scene, path):
    path = Path(path)
    if path.suffix.lower() != ".json":
        raise ValueError("Choose a .json scene file")
    meshes = []
    for points, normals, faces, color in scene.surfaces:

        def pack(data, dtype):
            return b64encode(np.asarray(data, dtype).tobytes()).decode("ascii")

        meshes.append(
            {
                "points": pack(points, "<f8"),
                "normals": pack(normals, "<f8"),
                "faces": pack(faces, "<i4"),
                "color": np.asarray(color).tolist(),
            }
        )
    doc = {
        "format": FORMAT,
        "preset": scene.palette,
        "material": asdict(scene.material),
        "view": asdict(scene.view),
        "rules": scene.rules,
        "metadata": scene.metadata,
        "cell": scene.cell.tolist(),
        "positions": scene.positions.tolist(),
        "symbols": scene.symbols,
        "site_ids": scene.site_ids.tolist(),
        "radii": scene.radii.tolist(),
        "colors": scene.colors.tolist(),
        "counts": scene.counts,
        "bonds": scene.bonds,
        "surfaces": meshes,
    }
    if scene.mesh_signs:
        doc["mesh_signs"] = scene.mesh_signs
    if scene.appearance_doc is not None:
        doc["appearance"] = scene.appearance_doc
    if scene.surface_signs:
        doc["surface_signs"] = scene.surface_signs
    if scene.spacefill_radii is not None:
        doc["spacefill_radii"] = scene.spacefill_radii.tolist()
    text = json.dumps(doc, indent=2, allow_nan=False)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text + "\n", encoding="utf-8")


def restore(path):
    from .scene import Scene

    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(doc, dict) or doc.get("format") not in (
        FORMAT,
        "crystalrender/1",
    ):
        raise ValueError("Unsupported scene format")

    def array(key, shape):
        a = np.asarray(doc[key], float)
        if a.size == 0 and shape[0] == 0:
            a = a.reshape(shape)
        if a.shape != shape or not np.isfinite(a).all():
            raise ValueError(f"Invalid {key}")
        return a

    try:
        n = len(doc["symbols"])
        cell = array("cell", (3, 3))
        ids = np.asarray(doc["site_ids"])
        counts = tuple(doc["counts"])
        if (
            (not n and not doc["surfaces"])
            or abs(np.linalg.det(cell)) < 1e-9
            or ids.shape != (n,)
            or (n and ids.dtype.kind not in "iu")
            or not (0 <= counts[0] <= counts[1] <= counts[2] == n)
            or (n and ids.min() < 0)
            or (n and ids.max() >= counts[0])
        ):
            raise ValueError("Invalid cell or site ids")
        for i, j, dashed in doc["bonds"]:
            if type(i) is not int or type(j) is not int or not 0 <= i < j < n or type(dashed) != bool:
                raise ValueError("Invalid bond")
        scene = Scene(
            cell,
            array("positions", (n, 3)),
            doc["symbols"],
            array("radii", (n,)),
            array("colors", (n, 3)),
            doc["bonds"],
            counts,
            doc.get("preset", "embedded"),
            [],
            ids,
            metadata=doc["metadata"],
            view=View(**doc["view"]),
            material=Material(**doc.get("material", {})),
        )
        if "spacefill_radii" in doc:
            scene.spacefill_radii = array("spacefill_radii", (n,))
            if np.any(scene.spacefill_radii <= 0):
                raise ValueError("Invalid spacefill radii")
        for r in doc["rules"]:
            scene.style(**r)
        for mesh in doc["surfaces"]:

            def unpack(key, dtype, mesh=mesh):
                return np.frombuffer(b64decode(mesh[key], validate=True), dtype=dtype).reshape(-1, 3)

            p = unpack("points", "<f8")
            normals = unpack("normals", "<f8")
            faces = unpack("faces", "<i4")
            if (
                normals.shape != p.shape
                or faces.min() < 0
                or faces.max() >= len(p)
                or np.shape(mesh["color"]) not in ((3,), p.shape)
            ):
                raise ValueError("Invalid mesh")
            scene.surfaces.append((p, normals, faces, tuple(mesh["color"])))
        if "surface_signs" in doc:
            signs = doc["surface_signs"]
            if (
                not isinstance(signs, list)
                or len(signs) != len(scene.surfaces)
                or any(s not in (None, "positive", "negative") for s in signs)
            ):
                raise ValueError("Invalid surface signs")
            scene.surface_signs = signs
        if "mesh_signs" in doc:
            signs = doc["mesh_signs"]
            if (
                not isinstance(signs, list)
                or len(signs) != len(scene.surfaces)
                or any(s not in ("positive", "negative") for s in signs)
            ):
                raise ValueError("Invalid mesh signs")
            scene.mesh_signs = signs
        if "appearance" in doc:
            from .styles import Style

            scene.configure(appearance=Style.from_dict(doc["appearance"]))
        return scene
    except (KeyError, IndexError, TypeError, AttributeError) as exc:
        raise ValueError(f"Invalid scene: {exc}") from exc
