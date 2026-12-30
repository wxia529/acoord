"""Self-contained, versioned JSON. Mesh payloads are little-endian triples."""

import json
from base64 import b64decode, b64encode
from dataclasses import asdict, replace
from pathlib import Path

import numpy as np
from PIL import ImageColor

from ._periodic import cell_rank
from ._surfaces import Mesh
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
    for surface in scene.surfaces:
        points, normals, faces, color = surface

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
        for key in ("iso","image","opacity"):
            value = getattr(surface,key)
            if value is not None:
                meshes[-1][key] = value
        if surface._mesh.phase:
            meshes[-1]["phase"] = True
            meshes[-1]["palette"] = surface._mesh.palette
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
        doc["phase_default"] = scene._phase_default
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
            or (not rank and cell.any())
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
        meshes = doc["surfaces"]
        for key in ("surface_signs", "mesh_signs"):
            signs = doc.get(key, [None] * len(meshes))
            if (not isinstance(signs, list) or len(signs) != len(meshes)
                    or any(sign not in (None, "positive", "negative") for sign in signs)):
                raise ValueError(f"Invalid {key}")
        automatic = doc.get("surface_signs", [None] * len(meshes))
        signs = doc.get("mesh_signs", automatic)
        legacy_phase = bool(metadata.get("phase")) and not any("phase" in m for m in meshes)
        surfaces = []
        for i, mesh in enumerate(meshes):
            def unpack(key, dtype, mesh=mesh, index=i):
                try:
                    return np.frombuffer(b64decode(mesh[key], validate=True), dtype=dtype).reshape(-1, 3)
                except (ValueError, KeyError, TypeError) as exc:
                    raise ValueError(f"Surface {index}: invalid {key}") from exc

            data = (unpack("points", "<f8"), unpack("normals", "<f8"),
                    unpack("faces", "<i4"), mesh.get("color"))
            phase = mesh.get("phase", legacy_phase)
            if type(phase) is not bool or (automatic[i] and automatic[i] != signs[i]):
                raise ValueError(f"Surface {i}: invalid phase or sign")
            surfaces.append(replace(
                Mesh.checked(data, i), sign=signs[i], automatic=bool(automatic[i]),
                iso=mesh.get("iso"), image=tuple(mesh["image"]) if "image" in mesh else None,
                opacity=mesh.get("opacity"), phase=phase, palette=mesh.get("palette", "E3" if legacy_phase else None),
            ))
        scene = Scene(
            cell,
            array("positions", (n, 3)),
            doc["symbols"],
            array("radii", (n,)),
            array("colors", (n, 3)),
            [tuple(bond) for bond in doc["bonds"]],
            counts,
            doc.get("preset", "embedded"),
            surfaces,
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
        if "appearance" in doc:
            scene.configure(appearance=Style.from_dict(doc["appearance"]))
            scene._phase_default = doc.get("phase_default", False)
            if type(scene._phase_default) is not bool:
                raise ValueError("Invalid phase_default")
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
