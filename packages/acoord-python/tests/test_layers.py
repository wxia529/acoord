"""Verify depth before downsampling against independent single-scene renders."""

import os
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import numpy as np
from ase import Atoms
from PIL import Image
from render_checks import assert_same_render

from acoord import Camera, Grid, load, render, render_layers


def pair():
    atoms = Atoms("HeNe", positions=[[-0.25, 0, 1], [0.25, 0, -1]])
    return load(atoms, preset="vesta").style(element=["He", "Ne"], radius=0.6)


class LayerValidation(unittest.TestCase):
    def test_preflight(self):
        with patch("acoord.renderer.open_context", side_effect=AssertionError):
            with self.assertRaisesRegex(TypeError, "Scene"):
                render_layers([pair(), Atoms("He")])
            with self.assertRaisesRegex(ValueError, "at least"):
                render_layers([])
            with self.assertRaisesRegex(ValueError, "origins"):
                render_layers([pair(), replace(pair(), metadata={"origin": [0, 0, 1]})])
            with self.assertRaisesRegex(ValueError, "space"):
                render_layers([pair()], space="auto")
            for invalid in ("return_result", "depth_map", "save_scene"):
                with self.assertRaisesRegex(ValueError, invalid):
                    render_layers([pair()], **{invalid: True})
            with self.assertRaisesRegex(ValueError, "camera"):
                render_layers([pair()], camera=Camera.fit([pair()]), direction=(1, 0, 0))


@unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
class LayerRendering(unittest.TestCase):
    def test_hidden_layers_and_opaque_ties(self):
        hidden = pair().style(visible=False)
        leading = pair().style(color="#2266bb")
        trailing = pair().style(color="#dd2288")
        opts = {"size": (151, 120), "ss": 2, "transparent": True}
        expected = render(leading, **opts)
        for scenes in ([hidden, leading], [leading, hidden], [leading, trailing]):
            assert_same_render(render_layers(scenes, **opts), expected)
        with self.assertRaisesRegex(ValueError, "Nothing visible"):
            render_layers([hidden, hidden], **opts)

    def test_occlusion_before_filtering(self):
        camera = Camera((161, 121), (0, 0, 0), np.eye(3), 40, 5, (3, -2))
        front = pair().style(site=1, visible=False)
        back = pair().style(site=0, visible=False)
        for ss in (1, 2, 3):
            for transparent in (True, False):
                opts = {"camera": camera, "ss": ss, "transparent": transparent}
                reference = render(pair(), **opts)
                for order in ([front, back], [back, front]):
                    with self.subTest(ss=ss, transparent=transparent):
                        assert_same_render(render_layers(order, **opts), reference)
        # The fast path still operates on final pixel-center depths.
        opts.update(depth_map=True, return_result=True)
        fast = render(front, **opts).composite(render(back, **opts))
        self.assertNotEqual(fast.tobytes(), reference.tobytes())

    def test_union_fit_single_axes_and_png(self):
        layers = [pair().style(site=i, visible=False) for i in (0, 1)]
        opts = {
            "size": (220, 174),
            "axes": True,
            "ss": 2,
            "direction": (1, 0, 2),
            "transparent": True,
        }
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "figure.png"
            rendered = render_layers(iter(layers), output, **opts)
            with Image.open(output) as png:
                np.testing.assert_array_equal(rendered, png)
            assert_same_render(rendered, render(pair(), **opts))

    def test_grid_subpixel_offset_and_joint_peeling(self):
        data = np.broadcast_to(np.arange(9) * 0.25, (9, 9, 9))
        field = Grid(data, np.eye(3) * 0.25)
        top = load(field, iso=1.625, colors={"positive": "#ff0000"})
        bottom = load(field, iso=0.375, colors={"positive": "#0000ff"})
        # Same two planes in one scene, drawn in the opposite order.
        joint = replace(
            top,
            surfaces=bottom.surfaces + top.surfaces,
            surface_signs=[None, None],
            mesh_signs=["positive", "positive"],
        )
        camera = Camera((151, 151), (1, 1, 1), np.eye(3), 40, 4)
        opts = {"camera": camera, "ss": 2, "cell": False, "transparent": True, "opacity": 0.5}
        for mode in ("back", "front"):
            image = render_layers([top, bottom], mode=mode, **opts)
            np.testing.assert_array_equal(image, render(joint, mode=mode, **opts))
            expected = 191 if mode == "back" else 128
            self.assertAlmostEqual(image.getpixel((75, 75))[3], expected, delta=1)
        offset = np.array([0.3125, -0.0875, 1.5])
        moved = replace(bottom, metadata={"origin": offset.tolist()})
        p, n, ids, color = bottom.surfaces[0]
        shifted = replace(bottom, surfaces=[(p + offset, n, ids, color)])
        absolute = render_layers([top, moved], space="absolute", **opts)
        np.testing.assert_array_equal(absolute, render_layers([top, shifted], **opts))
        local = render_layers([top, moved], space="scene", **opts)
        self.assertNotEqual(absolute.tobytes(), local.tobytes())
        self.assertIs(moved.surfaces[0][0], p)
