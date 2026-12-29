"""Compare independent GPU draws. File round trips still require exact pixels."""

import numpy as np


def assert_same_render(actual, expected):
    """Allow sparse one-level RGB rounding between GL contexts, never alpha changes."""
    a, b = np.asarray(actual), np.asarray(expected)
    np.testing.assert_equal(a.shape, b.shape)
    np.testing.assert_equal(a.dtype, b.dtype)
    if np.array_equal(a, b):
        return
    if a.shape[-1] == 4:
        np.testing.assert_array_equal(a[..., 3], b[..., 3])
    # Catch both isolated large errors and systematic one-level color shifts.
    diff = np.abs(a.astype(np.int16) - b.astype(np.int16)).max(axis=-1)
    if diff.max() > 1 or np.count_nonzero(diff) > max(1, diff.size // 1000):
        np.testing.assert_array_equal(a, b)


def assert_render_changed(actual, expected):
    """Require a visible signal beyond a one-level RGB rounding difference."""
    a, b = np.asarray(actual), np.asarray(expected)
    np.testing.assert_equal(a.shape, b.shape)
    np.testing.assert_equal(a.dtype, b.dtype)
    if not np.any(np.abs(a.astype(np.int16) - b.astype(np.int16)) > 1):
        raise AssertionError("Images differ by at most one level per channel")


def assert_same_depth(actual, expected, *, atol=2e-6):
    """Compare float32 depth in Å, including the exact +inf background mask."""
    np.testing.assert_equal(actual.shape, expected.shape)
    np.testing.assert_equal(actual.dtype, np.dtype(np.float32))
    np.testing.assert_equal(expected.dtype, actual.dtype)
    if np.isneginf(expected).any():
        raise AssertionError("Only +inf denotes background")
    np.testing.assert_allclose(actual, expected, rtol=0, atol=atol, equal_nan=False)
