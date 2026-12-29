"""Optional animation output, independent of still image export and GL ownership."""

import errno
import math
import os
import shutil
import subprocess
from contextlib import closing, nullcontext, suppress
from itertools import chain
from pathlib import Path
from tempfile import TemporaryDirectory, TemporaryFile

from PIL import GifImagePlugin, Image

from ._paths import check_paths, publish
from .trajectory import _trajectory_batch


def _rgb_frames(images, size):
    for index, frame in enumerate(images):
        if not isinstance(frame, Image.Image):
            raise TypeError(f"Frame {index}: expected a Pillow image")
        if frame.size != size:
            raise ValueError(f"Frame {index}: expected size {size}, got {frame.size}")
        yield frame if frame.mode == "RGB" else frame.convert("RGB")


def _gif(images, path, fps):
    # Pillow's save_all buffers frames and coalesces identical images. Write
    # independent full frames with local palettes to retain the source count.
    previous = 0
    with path.open("xb") as stream:
        for count, image in enumerate(images, start=1):
            frame = image.quantize(colors=256)
            if count == 1:
                header, _ = GifImagePlugin.getheader(frame, info={"loop": 0})
                stream.writelines(header)
            # GIF delays are integer centiseconds. Round timestamps so 12 fps
            # alternates 80/90 ms instead of accumulating 40 ms drift per second.
            ticks = round(count * 100 / fps)
            blocks = GifImagePlugin.getdata(
                frame, duration=(ticks - previous) * 10, include_color_table=count > 1
            )
            stream.writelines(blocks)
            # Pillow's local Collector class retains the list until cyclic GC.
            # Release the compressed data now, including for high-resolution frames.
            blocks.clear()
            previous = ticks
        stream.write(b";")
    return count


def _pipe_error(operation, *args):
    """Keep pipe failures local to writes and close so source errors propagate."""
    try:
        operation(*args)
    except OSError as exc:
        # Windows may report EINVAL when FFmpeg exits before consuming stdin.
        if isinstance(exc, BrokenPipeError) or exc.errno == errno.EINVAL:
            return exc
        raise
    return None


def _mp4(images, size, path, fps, executable):
    width, height = size
    command = [
        executable,
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pixel_format",
        "rgb24",
        "-video_size",
        f"{width}x{height}",
        "-framerate",
        str(fps),
        "-i",
        "pipe:0",
        "-an",
        "-vf",
        "pad=ceil(iw/2)*2:ceil(ih/2)*2:0:0",
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-crf",
        "17",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(path),
    ]
    # Never let a full stderr pipe deadlock the RGB writer. Bound the diagnostic
    # retained in memory even when an external encoder produces a long log.
    with TemporaryFile() as errors:
        process = subprocess.Popen(
            command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=errors
        )
        pipe_error = None
        try:
            for count, image in enumerate(images, start=1):
                pipe_error = _pipe_error(process.stdin.write, image.tobytes())
                if pipe_error:
                    break
            pipe_error = _pipe_error(process.stdin.close) or pipe_error
            code = process.wait()
            if pipe_error or code or not path.is_file() or not path.stat().st_size:
                errors.seek(max(0, errors.tell() - 2048))
                detail = errors.read().decode("utf-8", "replace").strip()
                raise RuntimeError(
                    f"FFmpeg failed ({code}). Check libx264 support. {detail}"
                ) from pipe_error
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
            if not process.stdin.closed:
                with suppress(OSError):
                    process.stdin.close()
    return count


def _destination(output, fps, ffmpeg, overwrite):
    path = Path(output).absolute()
    suffix = path.suffix.lower()
    if suffix not in (".gif", ".mp4"):
        raise ValueError("Choose a .gif or .mp4 output")
    if type(fps) not in (int, float) or not math.isfinite(fps) or fps <= 0:
        raise ValueError("fps must be a positive finite number")
    if type(overwrite) is not bool:
        raise TypeError("overwrite must be a boolean")
    if not overwrite and (path.exists() or path.is_symlink()):
        raise FileExistsError(path)
    executable = None
    if suffix == ".gif":
        if not 100 / 65535 <= fps <= 100:
            raise ValueError("GIF requires a frame delay of 1 to 65535 centiseconds, adjust fps")
    else:
        executable = shutil.which(os.fspath(ffmpeg))
        if not executable:
            raise RuntimeError(
                "MP4 requires FFmpeg with libx264. Install it or set ffmpeg='/path/to/ffmpeg'. "
                "GIF and PNG export work without FFmpeg."
            )
    return path, suffix, executable


def encode_video(images, output, *, fps=12, ffmpeg="ffmpeg", overwrite=False):
    """Stream a fixed-size iterable of Pillow images to GIF or MP4 and return its count.

    GIF loops forever and uses Pillow alone. MP4 uses FFmpeg with libx264 and
    pads odd dimensions at the right/bottom edge for yuv420p. Playback rate
    is independent of the simulation time step. Input iterators are closed
    when encoding finishes or fails, including preflight errors.
    """
    frames = iter(images)
    with closing(frames) if hasattr(frames, "close") else nullcontext():
        path, suffix, executable = _destination(output, fps, ffmpeg, overwrite)
        try:
            first = next(frames)
        except StopIteration as exc:
            raise ValueError("Empty video selection") from exc
        if not isinstance(first, Image.Image):
            raise TypeError("Frame 0: expected a Pillow image")
        size = first.size
        if min(size) < 1 or (suffix == ".gif" and max(size) > 65535):
            raise ValueError(f"Invalid frame size {size} for {suffix}")
        rgb = _rgb_frames(chain([first], frames), size)
        del first
        path.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=path.parent) as folder:
            staged = Path(folder) / ("frames" + suffix)
            if suffix == ".gif":
                count = _gif(rgb, staged, fps)
            else:
                count = _mp4(rgb, size, staged, fps, executable)
            publish(staged, path, overwrite)
    return count


def render_video(
    source,
    output,
    *,
    fps=12,
    ffmpeg="ffmpeg",
    overwrite=False,
    start=0,
    stop=None,
    step=1,
    coordinates="wrapped",
    camera="locked",
    id_key=None,
    boundary="complete",
    repeat=(1, 1, 1),
    bond_rules=None,
    backend="auto",
    **options,
):
    """Render the same forward trajectory slice as render_frames directly to a movie."""
    if "dpi" in options or "frame_format" in options:
        raise ValueError("Use render_frames for dpi and frame_format. Video uses size and fps.")
    if options.get("transparent"):
        raise ValueError("Use render_frames for transparent images. Video output requires RGB.")
    if isinstance(source, (str, Path)):
        check_paths([source], [output])

    frames = _trajectory_batch(
        source,
        camera,
        backend,
        options,
        start=start,
        stop=stop,
        step=step,
        coordinates=coordinates,
        id_key=id_key,
        boundary=boundary,
        repeat=repeat,
        bond_rules=bond_rules,
    )
    with closing(frames) as batch:
        return encode_video(
            (image for _, image in batch), output, fps=fps, ffmpeg=ffmpeg, overwrite=overwrite
        )
