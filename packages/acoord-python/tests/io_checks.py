"""Shared CLI and filesystem fixtures for public input and output tests."""

import errno
import io
from contextlib import redirect_stderr, redirect_stdout
from unittest import SkipTest
from unittest.mock import patch

from acoord.cli import main


def run_cli(*args):
    """Exercise the real parser without leaking argv or printed output."""
    with patch("sys.argv", ["acoord", *map(str, args)]), redirect_stdout(io.StringIO()) as out:
        main()
    return out.getvalue()


def assert_cli_error(case, reason, *args):
    """Check the diagnostic itself. The usage banner lists even unrelated flags."""
    with redirect_stderr(io.StringIO()) as error, case.assertRaises(SystemExit) as exc:
        run_cli(*args)
    case.assertEqual(exc.exception.code, 2)
    case.assertIn(reason, error.getvalue().rstrip().rpartition("\n")[2])


def link_or_skip(alias, target, *, symbolic=False):
    """Skip unsupported links, but surface missing inputs and other fixture errors."""
    try:
        if symbolic:
            alias.symlink_to(target)
        else:
            alias.hardlink_to(target)
    except OSError as exc:
        unsupported = (errno.EPERM, errno.EACCES, errno.ENOSYS, getattr(errno, "ENOTSUP", -1))
        if exc.errno in unsupported or getattr(exc, "winerror", None) in (1, 50, 1314):
            raise SkipTest(f"File links unavailable on this system: {exc}") from exc
        raise
