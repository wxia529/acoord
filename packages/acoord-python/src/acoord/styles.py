"""Portable appearance documents. Geometry and camera poses live in Scene."""

import json
from copy import deepcopy
from dataclasses import replace
from functools import lru_cache
from pathlib import Path

from jsonschema import Draft202012Validator

FORMAT = "acoord.style/2"
PHASE_OPACITY = 0.75
CATALOG = json.loads(Path(__file__).with_name("styles.json").read_text(encoding="utf8"))
COMPONENTS = CATALOG["components"]
VALIDATOR = Draft202012Validator(
    json.loads(Path(__file__).with_name("style.schema.json").read_text(encoding="utf8"))
)


def validate(doc):
    try:
        json.dumps(doc, allow_nan=False)
    except (ValueError, TypeError) as e:
        raise ValueError("Expected finite JSON values") from e
    error = next(VALIDATOR.iter_errors(doc), None)
    if error:
        if error.context:
            branch = int(isinstance(doc, dict) and "frozen" in doc)
            error = next((e for e in error.context if e.schema_path[0] == branch), error.context[0])
        raise ValueError(f"Invalid appearance at {error.json_path}: {error.message[:180]}")


def merge(base, patch, path=""):
    """Replace lists and named components, recursively overlay explicit fields."""
    if path in COMPONENTS:
        if isinstance(patch, str):
            patch = {"use": patch}
        if "use" in patch:
            base = COMPONENTS[path][patch["use"]]
        elif path == "isosurface.material" and "model" in patch and patch["model"] != base.get("model"):
            base = {}
        if path == "fog" and "mode" in patch and patch["mode"] != base.get("mode"):
            base = COMPONENTS[path][patch["mode"]]
    if not isinstance(patch, dict):
        return deepcopy(patch)
    result = deepcopy(base)
    for k, v in patch.items():
        if k != "use":
            result[k] = merge(result.get(k, {}), v, f"{path}.{k}" if path else k)
    return result


@lru_cache(None)
def preset_values(name):
    data = CATALOG["presets"][name].copy()
    parent = data.pop("extends", None)
    return merge(preset_values(parent) if parent else {}, data)


def _at(tree, path):
    for key in path.split(".") if path else ():
        tree = tree[key]
    return tree


class _Section:
    def __init__(self, owner, path):
        object.__setattr__(self, "_owner", owner)
        object.__setattr__(self, "_path", path)

    def __getattr__(self, key):
        path = f"{self._path}.{key}".strip(".")
        try:
            value = _at(self._owner._values, path)
        except KeyError as exc:
            raise AttributeError(path) from exc
        if isinstance(value, dict):
            return _Section(self._owner, path)
        return deepcopy(value)

    def __getitem__(self, key):
        return self.__getattr__(key)

    def __setitem__(self, key, value):
        self.__setattr__(key, value)

    def __setattr__(self, key, value):
        if isinstance(value, tuple):
            value = list(value)
        self._owner._change(f"{self._path}.{key}".strip("."), value)

    def use(self, name):
        self._owner._change(self._path, name)
        return self

    def reset(self):
        self._owner._change(self._path, None, reset=True)
        return self


_LEGACY_FOG = {
    "fog_rate": "strength",
    "fog_start": "start",
    "volume_fog_rate": "volume_strength",
    "volume_fog_start": "volume_start",
}


def _classic_fog(light):
    return {**COMPONENTS["fog"]["classic"], **{v: light[k] for k, v in _LEGACY_FOG.items()}}


class Style(_Section):
    """Editable preset with validated, transactional overrides."""

    def __init__(self, preset="acoord", *, name=None, **changes):
        super().__init__(self, "")
        doc = {"format": FORMAT, "extends": preset, "changes": changes}
        if name is not None:
            doc["name"] = name
        self._initialize(doc)

    @property
    def name(self):
        return self._title

    @property
    def preset(self):
        return self._name

    @staticmethod
    def components():
        """Available component names grouped by dotted path."""
        return {k: tuple(v) for k, v in COMPONENTS.items()}

    def _initialize(self, doc):
        validate(doc)
        name = doc["extends"]
        base = doc["frozen"] if "frozen" in doc else preset_values(name)
        # Frozen documents predating the fog component store classic fog in lighting.
        if "fog" not in base:
            base = {**base, "fog": _classic_fog(base["lighting"])}
        for key, value in {
            "_name": name, "_title": doc.get("name", name), "_base": base, "_frozen": "frozen" in doc
        }.items():
            object.__setattr__(self, key, value)
        self._update(doc.get("changes", {}))

    def _update(self, changes):
        validate({"format": FORMAT, "extends": self._name, "changes": changes})
        values = merge(self._base, changes)
        light = changes.get("lighting")
        if "fog" not in changes and isinstance(light, dict) and any(
            key in light for key in _LEGACY_FOG
        ):
            values["fog"] = _classic_fog(values["lighting"])
        # Resolve partial layer components against the global material before freezing.
        for layer in values["layers"]:
            for key in ("material", "blend", "colors"):
                if key in layer:
                    layer[key] = merge(values["isosurface"][key], layer[key], "isosurface." + key)
        validate({"format": FORMAT, "extends": self._name, "frozen": values})
        object.__setattr__(self, "_values", values)
        object.__setattr__(self, "_changes", deepcopy(changes))

    def _change(self, path, value, reset=False):
        if not path:
            if reset:
                self._update({})
                return
            raise ValueError("Select a component first")
        patch = self.diff()
        keys = path.split(".")
        node = patch
        for key in keys[:-1]:
            if isinstance(node.get(key), str):
                node[key] = {"use": node[key]}
            node = node.setdefault(key, {})
        if reset:
            node.pop(keys[-1], None)
            for i in range(len(keys) - 2, -1, -1):
                parent = _at(patch, ".".join(keys[:i]))
                if parent[keys[i]] != {}:
                    break
                del parent[keys[i]]
        else:
            node[keys[-1]] = value
        self._update(patch)

    def override(self, **rule):
        """Add an atom or bond rule. Last rule wins within one specificity."""
        self.overrides = [*self.overrides, rule]
        return self

    def layer(self, **rule):
        """Select a mesh by zero-based index, sign, or both."""
        self.layers = [*self._changes.get("layers", self._base["layers"]), rule]
        return self

    def resolve(self):
        return deepcopy(self._values)

    def diff(self):
        return deepcopy(self._changes)

    def document(self, *, frozen=False):
        payload = {"frozen": self.resolve()} if frozen or self._frozen else {"changes": self.diff()}
        return dict(format=FORMAT, name=self.name, extends=self._name, **payload)

    def _uses_phase_default(self):
        return not self._frozen and "opacity" not in self._changes.get("isosurface", {})

    def save(self, path, *, frozen=False):
        Path(path).write_text(
            json.dumps(self.document(frozen=frozen), indent=2, allow_nan=False) + "\n", encoding="utf8"
        )

    @classmethod
    def from_dict(cls, doc):
        if isinstance(doc, dict) and doc.get("format") == "acoord.style/1":
            from .style import migrate

            return migrate(doc)
        result = cls.__new__(cls)
        _Section.__init__(result, result, "")
        result._initialize(deepcopy(doc))
        return result

    @classmethod
    def load(cls, path):
        return cls.from_dict(json.loads(Path(path).read_text(encoding="utf8")))


def rgb(value):
    return tuple(x / 255 for x in bytes.fromhex(value[1:])) if isinstance(value, str) else tuple(value)


def apply(scene, values):
    """Build a transient display view; never rewrite the source or its topology."""

    import numpy as np

    from .presets import Material

    atoms = values["atoms"]
    light = values["lighting"]
    material = Material(
        **{k: v for k, v in light.items() if k in Material.__dataclass_fields__},
        ball_scale=atoms["radii"]["scale"],
        bond_radius=values["bonds"]["radius"],
    )

    def radii(name):
        return np.array([atoms[name]["elements"][e] for e in scene.symbols], float)

    rules, bonds = resolve_overrides(scene, values)
    colors = np.array([rgb(atoms["colors"]["elements"][e]) for e in scene.symbols], float).reshape(
        -1, 3
    )
    return replace(
        scene,
        material=material,
        colors=colors,
        radii=radii("radii"),
        spacefill_radii=radii("spacefill") * atoms["spacefill"]["scale"],
        rules=rules,
        bond_styles=bonds,
    )


def resolve_overrides(scene, values):
    """Resolve local atom and bond rules without allocating per-atom materials."""
    from .appearance import rule

    local = []
    bonds = {}
    selectors = ("element", "site", "image", "index")

    def priority(r):
        return max((i for i, k in enumerate(selectors) if k in r), default=-1)

    for r in sorted(values["overrides"], key=priority):
        if "bond" in r:
            if r["bond"] >= len(scene.bonds):
                raise ValueError("Unknown bond index")
            bonds.setdefault(r["bond"], {}).update(r)
        elif "element" not in r or r["element"] in scene.symbols:
            local.append(rule(scene, **r))
    return local + scene.rules, bonds


def surface_layers(scene, values, opacity, recolor):
    """Share the same depth pass across all materials, signs and mesh indices."""
    layers = sorted(values["layers"], key=lambda r: "index" in r)
    for r in layers:
        if "index" in r and r["index"] >= len(scene.surfaces):
            raise ValueError("Unknown surface index")
    for i, surface in enumerate(scene.surfaces):
        mesh = surface._mesh
        p, n, idx, color = mesh
        sign = mesh.sign
        params = values["isosurface"].copy()
        if mesh.phase and scene._phase_default:
            params["opacity"] = PHASE_OPACITY
        if mesh.opacity is not None:
            params["opacity"] = mesh.opacity
        for r in layers:
            if r.get("index", i) == i and r.get("sign", sign) == sign:
                params.update(r)
        if opacity is not None:
            params["opacity"] = opacity
        if not params.get("visible", True) or not params["opacity"]:
            continue
        if "color" in params:
            color = rgb(params["color"])
        elif mesh.automatic and recolor:
            color = rgb(params["colors"][sign])
        yield replace(mesh, data=(p, n, idx, color)), params
