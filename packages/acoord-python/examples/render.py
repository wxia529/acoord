"""Run python examples/render.py INPUT [--iso 0.001]."""

import argparse
from pathlib import Path

from acoord import list_presets, load, render


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("--preset", choices=list_presets())
    parser.add_argument("--iso", type=float)
    parser.add_argument("--out", type=Path, default=Path("output"))
    args = parser.parse_args()
    scene = load(args.input, iso=args.iso, preset=args.preset)
    scene.configure(rotate=(25, -20, 10), size=(1200, 1000), ss=2)
    scene.style(site=0, color="#3485be", scale=1.15)
    for style in ("ball-stick", "spacefill"):
        render(
            scene,
            args.out / f"{style}.png",
            style=style,
            save_scene=args.out / f"{style}.json",
        )


if __name__ == "__main__":
    main()
