"""Portable VESTA figure options for periodic structures."""

import json
import re
from pathlib import Path

from .scene import load
from .spec import VESTA


def load_figure(source, config):
    """Expand the requested boundary and apply element overrides to all images."""
    doc = json.loads(Path(config).read_text(encoding="utf8"))
    keys = {"format", "preset", "boundary", "style", "cell", "view", "rotate"}
    if (
        not isinstance(doc, dict)
        or doc.keys() - {"elements"} != keys
        or doc["format"] != "acoord.style/1"
        or doc["preset"] != "vesta"
        or not isinstance(doc["rotate"], list)
        or not all(type(a) in (int, float) and abs(a) <= 360 for a in doc["rotate"])
        or not isinstance(doc.get("elements", {}), dict)
    ):
        raise ValueError("Invalid VESTA settings")
    if isinstance(source, (str, Path)) and Path(source).suffix.lower() == ".json":
        raise ValueError("Apply figure settings to the original crystal")
    scene = load(source, preset="vesta", boundary=doc["boundary"])
    scene.configure(**{k: doc[k] for k in ("style", "view", "cell", "rotate")})
    for symbol, rule in doc.get("elements", {}).items():
        if (
            symbol not in VESTA["covalent"]
            or not rule
            or not isinstance(rule, dict)
            or rule.keys() - {"color", "scale"}
            or ("color" in rule and not re.fullmatch(r"#[0-9a-fA-F]{6}", str(rule["color"])))
            or ("scale" in rule and not (
                type(rule["scale"]) in (int, float) and 0 < rule["scale"] <= 100
            ))
        ):
            raise ValueError(f"Invalid VESTA override for {symbol}")
        if symbol in scene.symbols:
            scene.style(element=symbol, **rule)
    return scene
