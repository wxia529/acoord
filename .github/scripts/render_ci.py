"""Time the installed Python package's rendering checks on GitHub Actions."""

import argparse
import os
import subprocess
import sys
import unittest
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

# These exercise installed drivers, file output and real pixels. Linux runs discovery.
SMOKE = (
    "test_backend.ImageRegression",
    "test_runtime.RenderRuntime.test_cropped_map_strips_match_same_frame",
    "test_runtime.RenderRuntime.test_clipped_depth_only_matches_same_frame",
    "test_transparent.TransparentPNG.test_single_plane_coverage",
    "test_fog.FogTests.test_planar_and_tilted",
    "test_perspective.PerspectiveImages.test_sphere_silhouettes_depth_and_picking",
    "test_replay.SceneFiles.test_shifted_camera_and_axes_override",
    "test_exports.FigureExport.test_layers_annotations_and_legacy_scene",
)


class TimedResult(unittest.TextTestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.durations_by_id = {}

    def startTest(self, test):
        super().startTest(test)
        self.started = perf_counter()

    def stopTest(self, test):
        self.durations_by_id[test.id()] = perf_counter() - self.started
        super().stopTest(test)


@contextmanager
def stage(times, name):
    print(f"::group::{name}", flush=True)
    start = perf_counter()
    try:
        yield
    finally:
        times[name] = perf_counter() - start
        print("::endgroup::", flush=True)


def report(suite, times, result, status):
    runner = os.getenv("RUNNER_OS", sys.platform)
    rows = [
        f"### Python rendering · {runner} · {suite} · {status}",
        "",
        "| Stage | Seconds |",
        "|---|---:|",
    ]
    rows.extend(f"| {name} | {seconds:.2f} |" for name, seconds in times.items())
    if result is not None:
        rows.extend(
            [
                "",
                (
                    f"{result.testsRun} tests · {len(result.skipped)} skipped · "
                    f"{len(result.failures)} failures · {len(result.errors)} errors"
                ),
                "",
                "| Slowest tests | Seconds |",
                "|---|---:|",
            ]
        )
        durations = result.durations_by_id
        for name in sorted(durations, key=durations.get, reverse=True)[:10]:
            rows.append(f"| `{name}` | {durations[name]:.3f} |")
    return "\n".join(rows) + "\n"


def run_tests(suite):
    # Match unittest discovery's import path for the shared test helpers.
    loader = unittest.TestLoader()
    if suite == "smoke":
        sys.path.insert(0, str(Path("tests").resolve()))
        tests = loader.loadTestsFromNames(SMOKE)
    else:
        tests = loader.discover("tests")
    return unittest.TextTestRunner(verbosity=2, resultclass=TimedResult).run(tests)


def check_environment(suite, install, times):
    def run(*args):
        subprocess.run(args, check=True)

    if install:
        with stage(times, "Install ACoord"):
            package = ".[iso]" if suite == "smoke" else ".[iso,grids]"
            run(sys.executable, "-m", "pip", "install", package)
    cli = [sys.executable, "-m", "acoord"]
    with stage(times, "OpenGL diagnostics"):
        run(*cli, "doctor")
    if suite == "benchmark":
        return
    example = [*cli, "examples/1527821.cif", "--size", "256", "256", "--ss", "1", "--no-axes"]
    with TemporaryDirectory() as folder:
        with stage(times, "CIF export"):
            run(*example, "-o", Path(folder) / "smoke.png")
        if os.getenv("RUNNER_OS") == "Linux":
            with stage(times, "EGL and X11"):
                run(*cli, "doctor", "--backend", "egl")
                run("xvfb-run", "-a", *cli, "doctor", "--backend", "default")
                run("xvfb-run", "-a", *example, "-o", Path(folder) / "x11.png", "--backend", "default")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("suite", choices=("full", "smoke", "benchmark"))
    parser.add_argument("--install", action="store_true")
    args = parser.parse_args()
    times = {}
    result = None
    status = "failed"
    try:
        check_environment(args.suite, args.install, times)
        if args.suite == "benchmark":
            status = "ready"
            return
        os.environ["ACOORD_RENDER_TESTS"] = "1"
        with stage(times, "Python tests"):
            result = run_tests(args.suite)
        if not result.testsRun or not result.wasSuccessful():
            raise SystemExit(1)
        if args.suite == "smoke" and result.skipped:
            raise SystemExit("All platform smoke tests must run")
        status = "passed"
    finally:
        summary = report(args.suite, times, result, status)
        if path := os.getenv("GITHUB_STEP_SUMMARY"):
            with open(path, "a", encoding="utf-8") as out:
                out.write(summary)
        else:
            print(summary)


if __name__ == "__main__":
    main()
