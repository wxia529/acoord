"""Check locally supplied FeCu VESTA references at the same orthographic scale."""

import argparse
from pathlib import Path

import numpy as np
from PIL import Image

from acoord import load, render


def compare(folder, output):
    scene = load(folder / "CONTCAR", preset="vesta")
    assert scene.counts == (64, 64, 68) and len(scene.bonds) == 76
    for style, suffix, tolerance in (("ball-stick", "", 5), ("spacefill", "-f", 2)):
        reference = Image.open(folder / f"FeCu{suffix}.png").convert("RGB")
        assert reference.size == (3543, 2952)
        # The horizontal cell edge spans 1875 px over 15.9963 Å in both exports.
        image = render(
            scene, output / f"ACoord{suffix}.png", style=style,
            size=reference.size, ss=2, pixels_per_angstrom=117.2,
        )
        ref = np.asarray(reference, dtype=np.int16)
        diff = np.abs(ref - np.asarray(image, dtype=np.int16))
        # Ignore the axis legend and white margins. Count missing and extra geometry.
        mask = (ref.min(axis=2) < 245) & (np.arange(reference.width) >= 680)
        foreground = diff[mask].mean()
        frame = diff[:, 680:].mean()
        print(style, "foreground MAE", foreground, "frame MAE excluding legend", frame)
        if foreground > tolerance or frame > 0.4:
            raise AssertionError("VESTA reference drift")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    compare(args.folder, args.output)
