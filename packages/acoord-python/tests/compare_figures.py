"""Compare PNG exports from both browser clients with fresh Python renders."""

import argparse
from dataclasses import replace
from pathlib import Path

import numpy as np
from PIL import Image

from acoord import load, load_figure, render
from acoord.presets import Material

examples = Path(__file__).resolve().parents[1] / "examples"
cif = examples / "1527821.cif"


def compare(folder, reference=None):
    for name in ("ball-stick", "spacefill", "custom"):
        if name == "custom":
            scene = load_figure(cif, examples / "yvo4.acoord-style.json")
        else:
            scene = load(cif, preset="vesta").configure(style=name)
        image = render(scene, size=(1440, 1440), ss=3, axes=False)
        image.save(folder / f"python-{name}.png")
        expected = np.asarray(image, dtype=np.int16)
        if reference:
            original = np.asarray(Image.open(reference / f"{name}.png").convert("RGB"), dtype=np.int16)
            # The article was published with the original fixed-light material.
            legacy = render(replace(scene, material=Material()), size=(1440, 1440), ss=3, axes=False)
            error = np.abs(original - np.asarray(legacy, dtype=np.int16)).mean()
            print(name, "Legacy vs original mean error", error)
            if error > 0.1:
                raise AssertionError("Python reference drift")
        desktop = np.asarray(Image.open(folder / f"vesta-{name}.png").convert("RGB"), dtype=np.int16)
        webview = np.asarray(Image.open(folder / f"vscode-{name}.png").convert("RGB"), dtype=np.int16)
        np.testing.assert_array_equal(desktop, webview)
        diff = np.abs(desktop - expected)
        large = (diff.max(axis=2) > 5).mean()
        print(name, "MAE", diff.mean(), "fraction above 5", large, "peak", diff.max())
        if diff.mean() > 0.1 or large > 0.003:
            raise AssertionError("Figure drift")


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("folder", type=Path)
    args.add_argument("--reference", type=Path)
    opts = args.parse_args()
    compare(opts.folder, opts.reference)
