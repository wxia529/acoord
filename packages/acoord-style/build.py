"""Compile portable components and schemas beside the existing shared shader assets."""

import argparse
import json
import sys
from pathlib import Path

from ase.data import chemical_symbols, covalent_radii

out = Path(__file__).resolve().parents[1] / "acoord-python/src/acoord"
sys.path.insert(0, str(out))
import _colors
import _palettes
import _radii
import spec

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--check", action="store_true", help="Check generated assets without writing"
)
args = parser.parse_args()

symbols = chemical_symbols[1:119]
v = spec.VESTA
iso = v["isosurface"]


def write(name, data):
    path = out / name
    text = json.dumps(data, indent=2, allow_nan=False) + "\n"
    if args.check:
        if not path.is_file() or path.read_text(encoding="utf8") != text:
            raise SystemExit(
                f"{name} is out of date. Run python packages/acoord-style/build.py"
            )
    else:
        path.write_text(text, encoding="utf8")


def palette(colors, calibrated=None):
    return {
        "elements": {
            e: (calibrated or {}).get(e, "#" + colors.get(e, "808080")) for e in symbols
        }
    }


light = v["material"].copy()
scale = light.pop("ball_scale")
bond = light.pop("bond_radius")
light.update(model="vesta", direction=[0, 0, 1], ao=0, spacefill_ao=0)
cell = {
    "model": "screen",
    "visible": True,
    "color": "#526579",
    "rear_color": "#94A3B8",
    "width": 1.8,
    "rear_width": 1.5,
    "node_size": 4,
    "hidden_alpha": 0.4,
}
components = {
    "atoms.colors": {
        "jmol": palette(_colors.JMOL),
        "vesta": palette(v["colors"], v["calibrated"]),
        **{k: palette(p) for k, p in _palettes.PALETTES.items()},
    },
    "atoms.radii": {
        "acoord": {"elements": _radii.R4, "scale": 1},
        "vesta": {
            "elements": {e: v["radii"].get(e, v["covalent"][e]) for e in symbols},
            "scale": scale,
        },
    },
    "atoms.spacefill": {
        "ase": {"elements": dict(zip(symbols, covalent_radii[1:119])), "scale": 1},
        "vesta": {
            "elements": {e: v["radii"].get(e, v["covalent"][e]) for e in symbols},
            "scale": 1,
        },
    },
    "bonds": {
        k: {
            "radius": r,
            "visible": True,
            "split": spec.GEOMETRY["splitWeight"],
            "color": "auto",
        }
        for k, r in [("acoord", 0.085), ("vesta", bond)]
    },
    "fog": {
        mode: {
            "mode": mode,
            "strength": strength,
            "clear_zone": 0.15,
            "start": light["fog_start"],
            "volume_strength": light["volume_fog_rate"],
            "volume_start": light["volume_fog_start"],
        }
        for mode, strength in (
            ("depth", 0.5),
            ("classic", light["fog_rate"]),
            ("none", 0),
        )
    },
    "lighting": {
        "vesta": light,
        "acoord": dict(
            light,
            model="satin",
            direction=[-0.4, 0.5, 1],
            ao=0.30,
            spacefill_ao=0.45,
            ambient=0.42,
            diffuse=0.58,
            gloss=0.35,
            shininess=22,
            bond_gloss=0.20,
            bond_shininess=48,
            fog_rate=0,
        ),
    },
    "cell": {
        "acoord": cell,
        "vesta": dict(
            cell,
            model="world",
            width=spec.GEOMETRY["cellRadius"],
            color="#000000",
            node_size=0,
        ),
    },
    "axes": {
        "c1": {
            "visible": True,
            "scale": 1,
            "margin": 0.03,
            "length": 60,
            "label": 23,
            "arrow": 10,
            "stroke": 2.25,
            "spacing": 15,
            "minimum_label": 13,
            "optical": True,
            "upright": False,
            "colors": ["#C65450", "#28966D", "#4176CF"],
        }
    },
    "camera": {
        "acoord": {"framing": "balanced", "fit": 0.90},
        "vesta": {"framing": "cell", "fit": spec.GEOMETRY["frameFraction"] / 2},
    },
    "isosurface.colors": {
        "violet-mint": {"positive": "#9766E8", "negative": "#22C99A"},
        "vesta": {k: iso[k] for k in ("positive", "negative")},
    },
    "isosurface.material": {
        "balanced-glass": {
            "model": "glass",
            "direction": [-0.4, 0.5, 1],
            "whitening": 0.30,
            "ambient": 0.58,
            "diffuse": 0.42,
            "gloss": 0.28,
            "shine": 0.38,
            "rim": 0.44,
        },
        "vesta": {"model": "vesta", "ambient": 0.30, "diffuse": 0.70, "gloss": 1},
    },
    "isosurface.blend": {
        "p1": {
            "model": "exponential",
            "back": iso["backExponent"],
            "front": iso["frontExponent"],
        },
        "p2": {"model": "linear", "back": 1, "front": 1},
    },
}
presets = {
    n: {
        "atoms": {
            "colors": "jmol" if n == "acoord" else n,
            "radii": n,
            "spacefill": "ase" if n == "acoord" else n,
        },
        "fog": "depth" if n == "acoord" else "classic",
        "lighting": n,
        "bonds": n,
        "cell": n,
        "axes": "c1",
        "camera": n,
        "background": "#ffffff",
        "isosurface": {
            "colors": "violet-mint",
            "material": "balanced-glass",
            "opacity": 0.40,
            "blend": "p2",
        }
        if n == "acoord"
        else {
            "colors": "vesta",
            "material": "vesta",
            "opacity": iso["opacity"],
            "blend": "p1",
        },
        "overrides": [],
        "layers": [],
    }
    for n in ("acoord", "vesta")
}
presets["jmol"] = {"extends": "vesta", "atoms": {"colors": "jmol"}}
write("styles.json", {"components": components, "presets": presets})


def obj(properties, required=()):
    return {
        "type": "object",
        "properties": properties,
        "additionalProperties": False,
        "required": list(required),
    }


def arr(items, **kw):
    return dict(type="array", items=items, **kw)


def enum(*items):
    return {"enum": items}


def ref(name):
    return {"$ref": "#/$defs/" + name}


def choice(*schemas):
    return {"anyOf": schemas}


num = {"type": "number", "minimum": 0}
positive = {"type": "number", "exclusiveMinimum": 0}
unit = dict(num, maximum=1)
index = {"type": "integer", "minimum": 0}
boolean = {"type": "boolean"}
hexcolor = {"type": "string", "pattern": "^#[a-fA-F0-9]{6}$"}
rgb = choice(hexcolor, arr(unit, minItems=3, maxItems=3))
direction = arr(
    {"type": "number"}, minItems=3, maxItems=3, **{"not": {"const": [0, 0, 0]}}
)
defs = {}
for name, entry in components.items():
    if name == "fog":
        modes = enum(*entry)
        fields = {
            "mode": modes,
            "strength": num,
            "clear_zone": unit,
            "start": {"type": "number"},
            "volume_strength": num,
            "volume_start": {"type": "number"},
        }
        patch = {
            "type": "object",
            "properties": {"use": modes, **fields},
            "additionalProperties": False,
        }
        defs[name] = {"oneOf": [modes, patch]}
        defs[name + "-full"] = obj(fields, fields)
        continue
    fields = {}
    for variant in entry.values():
        for k, x in variant.items():
            if k == "elements":
                field = {
                    "type": "object",
                    "propertyNames": enum(*symbols),
                    "additionalProperties": rgb if name == "atoms.colors" else positive,
                }
            elif k == "model" or k == "framing":
                field = enum(*dict.fromkeys(a[k] for a in entry.values()))
            elif k == "direction":
                field = direction
            elif k == "colors":
                field = arr(hexcolor, minItems=3, maxItems=3)
            elif k == "color" and name == "bonds":
                field = choice(enum("auto"), hexcolor)
            elif isinstance(x, bool):
                field = boolean
            elif isinstance(x, str):
                field = hexcolor
            elif k == "margin":
                field = dict(num, maximum=0.4)
            elif k in ("ao", "spacefill_ao", "hidden_alpha", "split", "whitening"):
                field = unit
            elif k in ("length", "label", "arrow", "spacing", "minimum_label"):
                field = {"type": "integer", "minimum": 1, "maximum": 256}
            elif k == "fit":
                field = dict(positive, maximum=1)
            elif k in (
                "radius",
                "width",
                "rear_width",
                "stroke",
                "scale",
                "shininess",
                "bond_shininess",
                "back",
                "front",
            ):
                field = positive
            else:
                field = num
            fields[k] = field
    uses = enum(*entry)
    defs[name] = choice(uses, obj(dict(fields, use=uses)))
    if "elements" in fields:
        fields = dict(fields, elements=dict(fields["elements"], required=symbols))
    if name == "isosurface.material":
        defs[name + "-full"] = choice(
            *(
                obj(
                    dict({k: fields[k] for k in variant}, model=enum(variant["model"])),
                    variant,
                )
                for variant in entry.values()
            )
        )
    else:
        defs[name + "-full"] = obj(fields, fields)
atom = {
    "color": rgb,
    "scale": positive,
    "radius": positive,
    "visible": boolean,
    "style": enum("spacefill", "ball-stick"),
}
selectors = {
    "element": enum(*symbols),
    "site": index,
    "index": index,
    "image": arr(
        {"type": "integer", "minimum": -2147483647, "maximum": 2147483647},
        minItems=3,
        maxItems=3,
    ),
}
atomrule = obj(dict(atom, **selectors))
atomrule["allOf"] = [
    choice(*({"required": [k]} for k in keys)) for keys in (atom, selectors)
]
atomrule["not"] = {"required": ["radius", "scale"]}
bondrule = obj(
    {"bond": index, "color": hexcolor, "radius": positive, "visible": boolean}, ["bond"]
)
bondrule["minProperties"] = 2
defs["rule"] = choice(atomrule, bondrule)


def style_schema(*, full):
    """Build a partial override schema or a fully resolved frozen style schema."""
    suffix = "-full" if full else ""

    def block(fields):
        return obj(fields, fields if full else ())

    surf = {
        "colors": ref("isosurface.colors" + suffix),
        "material": ref("isosurface.material" + suffix),
        "blend": ref("isosurface.blend" + suffix),
        "opacity": unit,
    }
    layer = obj(
        dict(
            surf,
            index=index,
            sign=enum("positive", "negative"),
            color=hexcolor,
            visible=boolean,
        )
    )
    layer["allOf"] = [choice(*({"required": [k]} for k in (*surf, "color", "visible")))]
    layer["anyOf"] = [{"required": [k]} for k in ("index", "sign")]
    schema = block(
        dict(
            atoms=block(
                {
                    k: ref("atoms." + k + suffix)
                    for k in ("colors", "radii", "spacefill")
                }
            ),
            **{
                k: ref(k + suffix)
                for k in ("bonds", "fog", "lighting", "camera", "cell", "axes")
            },
            isosurface=block(surf),
            background=hexcolor,
            overrides=arr(ref("rule")),
            layers=arr(layer),
        )
    )
    # Older frozen styles derive classic fog from their embedded lighting fields.
    if full:
        schema["required"].remove("fog")
    return schema


defs["style"] = style_schema(full=False)
defs["style-full"] = style_schema(full=True)
common = {"format": {"const": "acoord.style/2"}, "extends": enum(*presets)}
write(
    "style.schema.json",
    {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$defs": defs,
        "oneOf": [
            obj(
                {
                    **common,
                    "name": {"type": "string", "minLength": 1, "maxLength": 128},
                    key: ref("style" + suffix),
                },
                [*common, key],
            )
            for key, suffix in [("changes", ""), ("frozen", "-full")]
        ],
    },
)
