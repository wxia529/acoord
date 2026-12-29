"""Export CuMOF site 51 and both displayed images using only the installed API."""

import csv
import json
import sys
from pathlib import Path

import numpy as np

from acoord import load, render


def main(folder):
    folder.mkdir(parents=True, exist_ok=True)
    scene = load(Path(__file__).with_name("cumof.cif"))
    result = render(
        scene, folder / "cumof.png", size=(640, 640), ss=1, return_result=True, atom_id_map=True
    )
    np.save(folder / "display_indices.npy", result.atom_id_map, allow_pickle=False)
    (folder / "camera.json").write_text(
        json.dumps(result.camera.to_dict(), indent=2), encoding="utf8"
    )
    with (folder / "anchors.csv").open("w", newline="", encoding="utf8") as stream:
        rows = csv.writer(stream)
        rows.writerow(
            [
                "site",
                "image_a",
                "image_b",
                "image_c",
                "x_px",
                "y_px",
                "radius_px",
                "display_index",
                "visible_pixels",
            ]
        )
        for shift in ((0, 0, 0), (0, -1, 0)):
            atom = result.atom(site=51, image=shift)
            rows.writerow(
                [
                    atom.site,
                    *atom.image,
                    *atom.center,
                    atom.radius_px,
                    atom.display_index,
                    atom.visible_pixels,
                ]
            )


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path("output/projection"))
