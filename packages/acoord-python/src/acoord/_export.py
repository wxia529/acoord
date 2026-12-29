"""Lossless figure export. DPI specifies physical size independently of the camera."""

import zlib
from numbers import Real
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, features

from ._paths import publish

DEFAULT_DPI = 600
IMAGE_SUFFIXES = (".png", ".tif", ".tiff", ".pdf")


def validate_dpi(dpi) -> float:
    """Require a resolution representable by the PNG pixels-per-metre field."""
    if (
        isinstance(dpi, bool)
        or not isinstance(dpi, Real)
        or not 0.5 * 0.0254 <= dpi <= (2**32 - 1) * 0.0254
    ):
        raise ValueError("dpi must be a positive finite resolution in dots per inch")
    return float(dpi)


def validate_output(output) -> Path:
    """Resolve the encoder from the final suffix before any rendering."""
    path = Path(output)
    if path.suffix.lower() not in IMAGE_SUFFIXES:
        raise ValueError(f"Choose a {', '.join(IMAGE_SUFFIXES)} output")
    return path


def _pdf(image, path, dpi):
    """Embed lossless RGB and an optional soft mask in a single-page PDF."""
    from PIL.PdfParser import PdfName, PdfParser

    # The default Pillow PDF image encoder uses JPEG for RGB. Use its object
    # writer directly so fine lines and the straight-alpha colors survive.
    with path.open("w+b") as stream, PdfParser(f=stream, mode="w+b") as pdf:
        pdf.start_writing()
        pdf.write_header()
        pdf.pages.append(pdf.next_object_id(0))
        pdf.write_catalog()

        def embed(pixels, color_space, **attributes):
            return pdf.write_obj(
                None,
                Type=PdfName("XObject"),
                Subtype=PdfName("Image"),
                Width=image.width,
                Height=image.height,
                ColorSpace=PdfName(color_space),
                BitsPerComponent=8,
                Filter=PdfName("FlateDecode"),
                stream=zlib.compress(pixels.tobytes(), 3),
                **attributes,
            )

        mask = {}
        if image.mode == "RGBA":
            mask["SMask"] = embed(image.getchannel("A"), "DeviceGray")
            image = image.convert("RGB")
        rgb = embed(image, "DeviceRGB", **mask)
        # PDF numbers cannot use exponent notation, even for tiny pages.
        w, h = (f"{n * 72 / dpi:.12f}" for n in image.size)
        commands = f"q {w} 0 0 {h} 0 0 cm /Figure Do Q\n"
        pdf.write_page(
            0,
            MediaBox=bytearray(f"[0 0 {w} {h}]", "ascii"),
            Resources={"XObject": {"Figure": rgb}},
            Contents=pdf.write_obj(None, stream=commands.encode("ascii")),
        )
        pdf.write_xref_and_trailer()


def save_image(image, output, *, dpi=None, overwrite=True) -> None:
    """Save an RGB/RGBA Pillow image as PNG, TIFF or a single-page raster PDF.

    Reuse the rendered DPI (default 600) unless overridden. This does not
    resample the image. Alpha is preserved for all three formats.
    """
    path = validate_output(output)
    if not isinstance(image, Image.Image) or image.mode not in ("RGB", "RGBA"):
        raise TypeError("Expected an RGB or RGBA Pillow image")
    if type(overwrite) is not bool:
        raise TypeError("overwrite must be a boolean")
    if not overwrite and (path.exists() or path.is_symlink()):
        raise FileExistsError(path)
    if dpi is None:
        dpi = image.info.get("dpi", DEFAULT_DPI)
        if isinstance(dpi, (tuple, list)) and dpi:
            dpi = dpi[0]
    dpi = validate_dpi(dpi)
    path.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=path.parent) as folder:
        staged = Path(folder) / "figure"
        suffix = path.suffix.lower()
        if suffix == ".pdf":
            _pdf(image, staged, dpi)
        elif suffix == ".png":
            image.save(staged, format="PNG", dpi=(dpi, dpi), compress_level=3)
        else:
            compression = "tiff_adobe_deflate" if features.check("libtiff") else "raw"
            image.save(staged, format="TIFF", dpi=(dpi, dpi), compression=compression)
        publish(staged, path, overwrite)
