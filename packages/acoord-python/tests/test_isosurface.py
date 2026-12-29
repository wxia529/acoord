import os
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

import numpy as np
from render_checks import assert_same_render

from acoord import Grid, load, render


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL and VTK")
class IsosurfaceTests(unittest.TestCase):
    def setUp(self):
        # Alternating signed planes with one zero crossing per interval.
        z = np.arange(21)
        self.field = Grid(np.broadcast_to((-1.)**z, (5, 5, 21)), np.eye(3))
        self.options = {"size": (96, 96), "ss": 1, "cell": False, "axes": False}

    def test_palette_and_snapshot(self):
        scene = load(self.field, iso=.5, colors={"positive": "#010203"})
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"scene.json"
            scene.save(path)
            restored = load(path)
        for preset in ("vesta", "jmol"):
            other = restored.with_preset(preset)
            np.testing.assert_allclose(other.surfaces[0][3], np.array([1,2,3])/255)
            np.testing.assert_allclose(other.surfaces[1][3], [0,1,1])
        np.testing.assert_allclose(restored.surfaces[1][3], np.array([34,201,154])/255)

    def test_nearest_layer_after_twenty_planes(self):
        scene = load(self.field, iso=.5, sign="positive")
        self.assertEqual(scene.surfaces[0][3], tuple(v/255 for v in (151,102,232)))
        for preset in ("acoord", "vesta", "jmol"):
            styled = scene.with_preset(preset)
            opts = self.options
            front = render(styled, opacity=1., mode="front", **opts)
            # Give only the nearest plane a contrasting color.
            p, n, faces, _ = styled.surfaces[0]
            colors = np.zeros_like(p)
            colors[p[:,2] == p[:,2].max()] = [0, 1, 0]
            styled.surfaces = [(p,n,faces,colors)]
            back = render(styled, opacity=1., **opts)
            self.assertNotEqual(front.getpixel((48,48)), back.getpixel((48,48)))
            # VESTA has separate front/back lighting, so compare in the same mode.
            nearest = faces[(p[faces, 2] == p[:, 2].max()).all(axis=1)]
            single = replace(styled, surfaces=[(p, n, nearest, colors)])
            assert_same_render(back, render(single, opacity=1., **opts))
            self.assertGreater(back.getpixel((48,48))[1], back.getpixel((48,48))[0])
            alpha = .4 if preset == "acoord" else .49
            assert_same_render(render(styled, **opts), render(styled, opacity=alpha, **opts))
