"""Self-contained, versioned JSON. Mesh payloads are little-endian triples."""

import json
from base64 import b64decode, b64encode
from dataclasses import asdict
from pathlib import Path

import numpy as np
from PIL import ImageColor

from ._periodic import cell_rank
from .appearance import View, source_id_array
from .bonds import normalize_rules
from .camera import Camera, FrameInfo
from .presets import Material
from .styles import Style, _classic_fog, preset_values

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
    if scene._bond_rules:
        doc["bond_rules"] = {"-".join(pair): rule for pair, rule in scene._bond_rules.items()}
    if scene._manual_bonds:
        doc["manual_bonds"] = sorted(scene._manual_bonds)
    if scene.camera is not None:
        doc["camera"] = scene.camera.to_dict()
    if scene.background is not None:
        doc["background"] = scene.background
    if scene.mesh_signs:
        doc["mesh_signs"] = scene.mesh_signs
    if scene.source_ids is not None:
        doc["source_ids"] = scene.source_ids.tolist()
        doc["source_positions"] = scene.source_positions.tolist()
        doc["repeat_offsets"] = scene.repeat_offsets.tolist()
        doc["image_offsets"] = scene.images.tolist()
    if scene.appearance_doc is not None:
        doc["appearance"] = scene.appearance_doc
    else:
        doc["fog"] = scene._saved_fog or (
            preset_values("acoord")["fog"] if scene.preset == "acoord"
            else _classic_fog(vars(scene.material))
        )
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
        metadata = doc["metadata"]
        periodic = np.asarray(metadata.get("periodic", [True] * 3))
        molecular = metadata.get("molecular", False)
        if (
            periodic.shape != (3,)
            or periodic.dtype.kind != "b"
            or type(molecular) is not bool
            or (molecular and periodic.any())
        ):
            raise ValueError("Invalid periodicity")
        origin = np.asarray(metadata.get("origin", [0] * 3), float)
        if origin.shape != (3,) or not np.isfinite(origin).all():
            raise ValueError("Invalid origin")
        FrameInfo.from_metadata(metadata)
        ids = np.asarray(doc["site_ids"])
        counts = tuple(doc["counts"])
        rank = cell_rank(cell, periodic)
        if (
            (not n and not doc["surfaces"])
            or (not rank and (not molecular or doc["view"]["cell"]))
            or (rank != 3 and doc["surfaces"])
            or ids.shape != (n,)
            or (n and ids.dtype.kind not in "iu")
            or not (0 <= counts[0] <= counts[1] <= counts[2] == n)
            or (n and ids.min() < 0)
            or (n and ids.max() >= counts[0])
        ):
            raise ValueError("Invalid cell or site ids")

        def valid_pair(i, j):
            return type(i) is int and type(j) is int and 0 <= i < j < n

        for i, j, dashed in doc["bonds"]:
            if not valid_pair(i, j) or type(dashed) is not bool:
                raise ValueError("Invalid bond")
        overrides = normalize_rules(
            {tuple(k.split("-")): v for k, v in doc.get("bond_rules", {}).items()}
        )
        manual = doc.get("manual_bonds", [])
        if not isinstance(manual, list) or any(not valid_pair(i, j) for i, j in manual):
            raise ValueError("Invalid manual bond")
        scene = Scene(
            cell,
            array("positions", (n, 3)),
            doc["symbols"],
            array("radii", (n,)),
            array("colors", (n, 3)),
            [tuple(bond) for bond in doc["bonds"]],
            counts,
            doc.get("preset", "embedded"),
            [],
            ids.astype(np.int64),
            metadata=doc["metadata"],
            view=View(**doc["view"]),
            material=Material(**doc.get("material", {})),
            _bond_rules=overrides,
            _manual_bonds={tuple(pair) for pair in manual},
        )
        if "source_ids" in doc:
            source_ids = source_id_array(doc["source_ids"])
            images = np.asarray(doc["image_offsets"])
            repeats = np.asarray(doc["repeat_offsets"])
            if (
                source_ids.shape != (n,)
                or source_ids.dtype.kind not in "iuU"
                or any(
                    a.shape != (n, 3) or a.dtype.kind not in "iu" or np.any(a[:, ~periodic])
                    for a in (images, repeats)
                )
                or np.any(repeats < 0)
            ):
                raise ValueError("Invalid atom provenance")
            scene.source_ids = source_ids
            scene.source_positions = array("source_positions", (n, 3))
            scene.repeat_offsets = repeats
            scene.image_offsets = images
        if "spacefill_radii" in doc:
            scene.spacefill_radii = array("spacefill_radii", (n,))
            if np.any(scene.spacefill_radii <= 0):
                raise ValueError("Invalid spacefill radii")
        for r in doc["rules"]:
            scene.style(**r)
        for mesh in doc["surfaces"]:

            def unpack(key, dtype, mesh=mesh):
                return np.frombuffer(b64decode(mesh[key], validate=True), dtype=dtype).reshape(
                    -1, 3
                )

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
            scene.configure(appearance=Style.from_dict(doc["appearance"]))
        elif "fog" in doc:
            scene._saved_fog = Style(fog=doc["fog"]).resolve()["fog"]
        else:
            # Pre-depth snapshots embedded only the original material coefficients.
            scene._saved_fog = _classic_fog(vars(scene.material))
        if "camera" in doc:
            scene.camera = Camera(**doc["camera"])
            if scene.camera.size != scene.view.size:
                raise ValueError("Camera and scene must use the same output size")
        if "background" in doc:
            color = doc["background"]
            if not isinstance(color, str) or len(ImageColor.getrgb(color)) != 3:
                raise ValueError("Expected an RGB background color")
            scene.background = color
        return scene
    except (KeyError, IndexError, TypeError, AttributeError) as exc:
        raise ValueError(f"Invalid scene: {exc}") from exc
