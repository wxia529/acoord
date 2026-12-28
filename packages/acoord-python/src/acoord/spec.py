"""Authoritative VESTA data shared with ACoord Core (see LICENSE-pymatgen.txt)."""

import json
from pathlib import Path

VESTA = json.loads(Path(__file__).with_name("vesta.json").read_text(encoding="utf8"))
GEOMETRY = json.loads(Path(__file__).with_name("geometry.json").read_text(encoding="utf8"))
