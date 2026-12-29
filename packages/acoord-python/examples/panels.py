"""Run python examples/panels.py [directory] for three physically scaled figures."""

import sys
from pathlib import Path

from ase.build import molecule
from PIL import Image, ImageDraw, ImageFont

from acoord import iter_frames, load, render_many


def _font(size):
    for name in ("Lato-Bold.ttf", "DejaVuSans-Bold.ttf", "arialbd.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def grid(images, *, columns, rows=None, titles=None, gutter=24, background="white", scale=None):
    """Center images without resizing. None leaves a blank slot.

    Optional scale is (shared pixels per angstrom, bar length in angstroms).
    Titles and bars occupy separate space above the original image pixels.
    """
    images = list(images)
    if type(columns) is not int or columns < 1 or type(gutter) is not int or gutter < 0:
        raise ValueError("Use positive columns and a nonnegative pixel gutter")
    if rows is None:
        rows = (len(images) + columns - 1) // columns
    if type(rows) is not int or rows < 1 or len(images) > rows * columns:
        raise ValueError("Choose enough rows for all panels")
    sizes = [image.size for image in images if image is not None]
    if not sizes:
        raise ValueError("Provide at least one panel image")
    w, h = map(max, zip(*sizes))
    labels = list(titles) if titles is not None else [""] * len(images)
    if len(labels) != len(images):
        raise ValueError("Provide one title per slot, including blanks")
    head = 60 if titles is not None or scale else 0
    dx, dy = w + gutter, h + head + gutter
    sheet = Image.new("RGB", (columns * dx + gutter, rows * dy + gutter), background)
    pen = ImageDraw.Draw(sheet)
    ink = "#1D304B" if sum(sheet.getpixel((0, 0))) > 382 else "white"
    title, small = _font(25), _font(20)
    for i, (image, label) in enumerate(zip(images, labels)):
        if image is None:
            continue
        row, col = divmod(i, columns)
        x, y = gutter + col * dx, gutter + row * dy
        if head:
            end = x + w
            if scale:
                pixels, length = scale
                bar = round(pixels * length)
                if bar < 1 or length <= 0:
                    raise ValueError("A scale bar needs positive length and at least one pixel")
                start = end - bar
                pen.rectangle((start, y + 21, end - 1, y + 24), fill=ink)
                marker = f"{length:g} Å"
                end = start - 10 - round(pen.textlength(marker, font=small))
                pen.text((end, y + 23), marker, anchor="lm", font=small, fill=ink)
                end -= 12
            if pen.textlength(label, font=title) > end - x:
                raise ValueError("Increase the panel width or shorten the label or scale bar")
            pen.text((x, y + 23), label, anchor="lm", font=title, fill=ink)
            pen.line((x, y + 49, x + w - 1, y + 49), fill="#CAD3E0", width=2)
        origin = x + (w - image.width) // 2, y + head + (h - image.height) // 2
        sheet.paste(image, origin, image.getchannel("A") if image.mode == "RGBA" else None)
    return sheet


def _figure(scenes, titles, size, *, camera="locked", length=1):
    # Small, finite comparisons only. A locked camera holds alignment across frames.
    results = list(
        render_many(scenes, camera=camera, return_result=True, size=size, axes=False, ss=2)
    )
    ppa = results[0].camera.pixels_per_angstrom
    if any(r.clipped or r.camera.pixels_per_angstrom != ppa for r in results):
        raise ValueError("A shared scale requires uncropped panels at identical magnification")
    return grid(
        [r.image for r in results], columns=len(results), titles=titles, scale=(ppa, length)
    )


def rotation(water):
    """Synthetic rigid rotation around oxygen. Frame indices do not represent time."""
    for i in range(10):
        atoms = water.copy()
        atoms.rotate(-12 * i, "z", center=atoms.positions[0])
        yield atoms


def main(folder):
    folder.mkdir(parents=True, exist_ok=True)
    water = molecule("H2O")
    water.rotate(-90, "y")
    water.rotate(-90, "z")
    pair = _figure(
        [water, molecule("C6H6")], ["(a)  Water", "(b)  Benzene"], (490, 480), camera="shared"
    )
    pair.save(folder / "molecules.png")

    crystal = load(Path(__file__).with_name("cumof.cif"))
    views = [crystal.with_preset(name) for name in ("acoord", "vesta", "jmol")]
    styles = _figure(views, ["(a)  ACoord", "(b)  VESTA", "(c)  Jmol"], (540, 540), length=5)
    styles.save(folder / "cumof.png")

    # Select the four keyframes before collecting them for the two-pass camera fit.
    frames = list(iter_frames(rotation(water), start=0, stop=10, step=3))
    motion = _figure([scene for _, scene in frames], [f"Frame {i}" for i, _ in frames], (336, 320))
    motion.save(folder / "synthetic-rotation.png")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path("output/panels"))
