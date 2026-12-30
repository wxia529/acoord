"""Real and complex fields on affine lattices. Cartesian lengths are in Å."""

from dataclasses import dataclass, replace
from itertools import product
from pathlib import Path

import numpy as np
from ase import Atoms

from ._export import DEFAULT_DPI, save_image, validate_dpi, validate_output


@dataclass
class Grid:
    values: np.ndarray
    steps: np.ndarray
    origin: tuple = (0.0, 0.0, 0.0)
    periodic: tuple = (False, False, False)
    unit: str = "unknown"
    atoms: Atoms | None = None

    def __post_init__(self):
        self.values = np.asarray(self.values)
        self.steps = np.asarray(self.steps, float)
        self.origin = np.asarray(self.origin, float)
        self.periodic = np.asarray(self.periodic, bool)
        if (
            self.values.ndim != 3
            or min(self.values.shape) < 2
            or self.values.dtype.kind not in "iufc"
            or not np.isfinite(self.values).all()
            or self.steps.shape != (3, 3)
            or self.origin.shape != (3,)
            or self.periodic.shape != (3,)
            or not np.isfinite(self.steps).all()
            or not np.isfinite(self.origin).all()
            or np.linalg.matrix_rank(self.steps) != 3
        ):
            raise ValueError("Invalid scalar field or lattice")

    @property
    def cell(self):
        return self.steps * (np.array(self.values.shape) - ~self.periodic)[:, None]

    def window(self, start, stop, *, kpoint=None):
        """Extract an open grid between inclusive sample indices, with matching atom images."""
        bounds = np.asarray([start, stop])
        if bounds.shape != (2, 3) or bounds.dtype.kind not in "iu":
            raise ValueError("Expected two integer grid triplets")
        lo, hi = bounds.astype(np.int64)
        shape = np.array(self.values.shape)
        if np.any(hi <= lo) or np.any(~self.periodic & ((lo < 0) | (hi >= shape))):
            raise ValueError("Invalid window or extension beyond an open axis")
        axes = [np.arange(a, b + 1) for a, b in zip(lo, hi)]
        indices = [axis % n for axis, n in zip(axes, shape)]
        values = self.values[np.ix_(*indices)]
        if kpoint is not None:
            k = self._kpoint(kpoint)
            if k.any():
                values = values.astype(complex, copy=False)
                for i in np.flatnonzero(k):
                    turns = (axes[i] // shape[i]) * k[i]
                    dims = [1, 1, 1]
                    dims[i] = -1
                    values *= np.exp(2j * np.pi * turns).reshape(dims)
        origin = self.origin + lo @ self.steps
        atoms = None
        if self.atoms is not None:
            ids, offsets = [], []
            coords = (self.atoms.positions-self.origin) @ np.linalg.inv(self.steps)
            for i, xyz in enumerate(coords):
                lower = np.ceil((lo-xyz)/shape - 1e-9).astype(int)
                upper = np.floor((hi-xyz)/shape + 1e-9).astype(int)
                ranges = [range(a, b+1) if periodic else ([0] if a <= 0 <= b else [])
                          for a, b, periodic in zip(lower, upper, self.periodic)]
                for offset in product(*ranges):
                    ids.append(i)
                    offsets.append(offset)
            atoms = self.atoms[ids]
            atoms.positions += np.asarray(offsets).reshape(-1, 3) @ self.cell
            atoms.set_cell(self.steps * (hi-lo)[:, None])
            atoms.pbc = False
        return Grid(values, self.steps.copy(), origin,
                    unit=self.unit, atoms=atoms)

    def _kpoint(self, kpoint):
        k = np.asarray(kpoint)
        if (
            k.shape != (3,) or k.dtype.kind not in "iuf"
            or not np.isfinite(k).all() or k[~self.periodic].any()
        ):
            raise ValueError("kpoint needs three finite components, zero along open axes")
        return k.astype(float, copy=False)

    def sample(self, points, *, kpoint=None):
        """Trilinear samples in Å, NaN outside open axes.

        For a full Bloch wave, kpoint is in fractional reciprocal coordinates.
        Apply each corner's lattice phase before interpolating across a seam.
        """
        k = self._kpoint(kpoint) if kpoint is not None else None
        bloch = k is not None and k.any()
        q = (np.asarray(points) - self.origin) @ np.linalg.inv(self.steps)
        size = np.array(self.values.shape)
        outside = ((q < -1e-8) | (q > size - 1 + 1e-8)) & ~self.periodic
        q = np.where(self.periodic, q if bloch else q % size, q.clip(0, size - 1))
        base = np.floor(q).astype(int)
        frac = q - base
        result = np.zeros(q.shape[:-1], complex if bloch or np.iscomplexobj(self.values) else float)
        for corner in product(range(2), repeat=3):
            ijk = base + corner
            value = self.values[tuple(np.moveaxis(ijk % size, -1, 0))]
            if bloch:
                value = value * np.exp(2j * np.pi * ((ijk // size) @ k))
            result += value * np.where(corner, frac, 1 - frac).prod(-1)
        return np.where(outside.any(-1), np.nan, result)

    def resample(self, shape, *, kpoint=None):
        """Preserve physical extent while changing sample counts."""
        shape = np.asarray(shape)
        if shape.shape != (3,) or shape.dtype.kind not in "iu" or min(shape) < 2:
            raise ValueError("Expected three integer dimensions >= 2")
        steps = self.cell / (shape - ~self.periodic)[:, None]
        bloch = kpoint is not None and self._kpoint(kpoint).any()
        values = np.empty(shape, complex if bloch or np.iscomplexobj(self.values) else float)
        yz = np.indices(shape[1:]).transpose(1, 2, 0)
        for i in range(shape[0]):
            values[i] = self.sample(self.origin + i * steps[0] + yz @ steps[1:], kpoint=kpoint)
        return replace(self, values=values, steps=steps)

    def combine(self, other, factor=-1.0):
        """Return self + factor * other on identical physical grids."""
        if (
            self.unit != other.unit
            or self.values.shape != other.values.shape
            or not np.array_equal(self.periodic, other.periodic)
            or not np.allclose(self.origin, other.origin, rtol=0)
            or not np.allclose(self.steps, other.steps, rtol=0)
        ):
            raise ValueError("Grid geometry or units differ")
        return replace(self, values=self.values + factor * other.values)

    def miller(self, hkl, offset=0.0, size=256):
        """Return Cartesian mesh and samples for h*x+k*y+l*z=offset in fractional coordinates."""
        h = np.asarray(hkl, float)
        if h.shape != (3,) or not np.isfinite(h).all() or not h.any() or size < 2:
            raise ValueError("Invalid plane or resolution")
        axis = np.argmax(abs(h))
        uv = np.linspace(0, 1, size)
        frac = np.zeros((size, size, 3))
        frac[..., np.arange(3) != axis] = np.stack(np.meshgrid(uv, uv), -1)
        frac[..., axis] = (offset - frac @ h) / h[axis]
        points = self.origin + frac @ self.cell
        return points, self.sample(points)

    def plot_slice(self, path, hkl, offset=0.0, size=256, levels=None, *, dpi=None):
        """Plot a Miller section with optional isolines and native Matplotlib output.

        size controls the number of samples per axis. dpi controls raster resolution
        at the figure's physical size and defaults to the Matplotlib setting.
        """
        if np.iscomplexobj(self.values):
            raise ValueError("A slice plot requires a real field")
        if dpi is not None:
            dpi = validate_dpi(dpi)
        from matplotlib.figure import Figure

        points, values = self.miller(hkl, offset, size)
        if not np.isfinite(values).any():
            raise ValueError("Plane misses grid")
        delta = points - points[0, 0]
        basis, _ = np.linalg.qr(np.stack([delta[0, -1], delta[-1, 0]]).T)
        x, y = np.moveaxis(delta @ basis, -1, 0)
        fig = Figure()
        ax = fig.subplots()
        image = ax.pcolormesh(x, y, values, shading="nearest", cmap="coolwarm")
        if levels:
            ax.contour(x, y, values, levels=levels, colors="black", linewidths=0.6)
        ax.set(aspect="equal", xlabel="Å", ylabel="Å")
        fig.colorbar(image, ax=ax, label=self.unit)
        if isinstance(path, (str, Path)):
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        fig.savefig(path, dpi=dpi)

    def averages(self, axis, window=1):
        """Distance along a plane normal in Å, planar mean and centered box mean."""
        if (
            axis not in (0, 1, 2)
            or not isinstance(window, int)
            or not 1 <= window <= self.values.shape[axis]
        ):
            raise ValueError("Invalid axis or window in samples")
        normal = np.linalg.inv(self.steps)[:, axis]
        planar = self.values.mean(axis=tuple(i for i in range(3) if i != axis))
        distance = np.arange(len(planar)) / np.linalg.norm(normal)
        padded = np.pad(
            planar,
            (window // 2, (window - 1) // 2),
            mode="wrap" if self.periodic[axis] else "constant",
        )
        weights = np.ones(window)
        counts = window if self.periodic[axis] else np.convolve(
            np.pad(np.ones_like(planar), (window // 2, (window - 1) // 2)), weights, mode="valid"
        )
        macro = np.convolve(padded, weights, mode="valid") / counts
        return distance, planar, macro

    def render_volume(
        self, path, size=(800, 800), limit=None, opacity=0.25, view="top", *, dpi=DEFAULT_DPI
    ):
        """Export CPU ray casting to PNG, TIFF or PDF at a fixed pixel size."""
        if np.iscomplexobj(self.values):
            raise ValueError("Volume rendering requires a real field")
        path = validate_output(path)
        dpi = validate_dpi(dpi)
        if len(size) != 2 or any(
            not isinstance(n, (int, np.integer)) or isinstance(n, bool) or n < 1 for n in size
        ):
            raise ValueError("Expected two positive pixel dimensions")

        import vtkmodules.vtkRenderingVolumeOpenGL2  # noqa: F401 - register ray-casting helper
        from PIL import Image
        from vtkmodules.util.numpy_support import numpy_to_vtk, vtk_to_numpy
        from vtkmodules.vtkCommonDataModel import vtkImageData, vtkPiecewiseFunction
        from vtkmodules.vtkCommonMath import vtkMatrix4x4
        from vtkmodules.vtkRenderingCore import (
            vtkColorTransferFunction,
            vtkRenderer,
            vtkVolume,
            vtkVolumeProperty,
            vtkWindowToImageFilter,
        )
        from vtkmodules.vtkRenderingOpenGL2 import vtkEGLRenderWindow
        from vtkmodules.vtkRenderingVolume import vtkFixedPointVolumeRayCastMapper

        from ._views import _basis
        from .spec import VESTA

        extent = np.max(np.abs(self.values)) if limit is None else limit
        if not np.isfinite(extent) or extent <= 0 or not 0 <= opacity <= 1:
            raise ValueError("Invalid volume range or opacity")
        image = vtkImageData()
        image.SetDimensions(*self.values.shape)
        buffer = self.values.astype("f", copy=False).ravel(order="F")
        image.GetPointData().SetScalars(numpy_to_vtk(buffer))
        mapper = vtkFixedPointVolumeRayCastMapper()
        mapper.SetInputData(image)
        colors = vtkColorTransferFunction()
        colors.AddRGBPoint(-extent, *[v/255 for v in bytes.fromhex(VESTA["isosurface"]["negative"][1:])])
        colors.AddRGBPoint(0, 1, 1, 1)
        colors.AddRGBPoint(extent, *[v/255 for v in bytes.fromhex(VESTA["isosurface"]["positive"][1:])])
        alpha = vtkPiecewiseFunction()
        alpha.AddPoint(-extent, opacity)
        alpha.AddPoint(0, 0)
        alpha.AddPoint(extent, opacity)
        prop = vtkVolumeProperty()
        prop.SetColor(colors)
        prop.SetScalarOpacity(alpha)
        prop.SetInterpolationTypeToLinear()
        actor = vtkVolume()
        actor.SetMapper(mapper)
        actor.SetProperty(prop)
        matrix = np.eye(4)
        matrix[:3, :3] = self.steps.T
        matrix[:3, 3] = self.origin
        transform = vtkMatrix4x4()
        transform.DeepCopy(matrix.ravel())
        actor.SetUserMatrix(transform)
        renderer = vtkRenderer()
        renderer.SetBackground(1, 1, 1)
        renderer.AddVolume(actor)
        rotation = _basis(self.cell, view)
        camera = renderer.GetActiveCamera()
        camera.SetPosition(*rotation[:, 2])
        camera.SetViewUp(*rotation[:, 1])
        camera.ParallelProjectionOn()
        window = vtkEGLRenderWindow()
        window.SetOffScreenRendering(1)
        window.SetSize(*size)
        window.AddRenderer(renderer)
        try:
            renderer.ResetCamera()
            window.Render()
            capture = vtkWindowToImageFilter()
            capture.SetInput(window)
            capture.SetInputBufferTypeToRGB()
            capture.ReadFrontBufferOff()
            capture.Update()
            frame = capture.GetOutput()
            w, h, _ = frame.GetDimensions()
            pixels = vtk_to_numpy(frame.GetPointData().GetScalars())
            # VTK stores the bottom row first. Pillow expects the top row first.
            output = Image.fromarray(pixels.reshape(h, w, 3)[::-1])
        finally:
            window.Finalize()
        save_image(output, path, dpi=dpi)
