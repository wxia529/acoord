import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from acoord import load_figure
from acoord.appearance import resolve

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"
STYLE = EXAMPLES / "yvo4.acoord-style.json"
CRYSTAL = EXAMPLES / "1527821.cif"


class FigureStyle(unittest.TestCase):
    def test_shared_config(self):
        scene = load_figure(CRYSTAL, STYLE)
        self.assertEqual(scene.counts, (24, 47, 107))
        colors, radii, _, _ = resolve(scene, scene.view.style)
        for i in scene.select(element="V"):
            np.testing.assert_allclose(colors[i], np.array([52, 122, 187]) / 255)
        np.testing.assert_allclose(radii[scene.select(element="Y")], 1.274)

    def test_malformed_config(self):
        doc = json.loads(STYLE.read_text())
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder) / "style.json"
            for patch in ({"rotate": [0]}, {"elements": {"O": {"scale": 0}}}, {"preset": "unknown"}):
                config.write_text(json.dumps({**doc, **patch}))
                with self.assertRaises(ValueError):
                    load_figure(CRYSTAL, config)
