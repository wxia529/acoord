"""Exercise the rendering CI driver without a graphics context or network."""

import io
import os
import subprocess
import sys
import unittest
from contextlib import ExitStack, redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import render_ci as ci


class RenderingCI(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.summary = Path(temp.name) / "summary.md"
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.dict(os.environ, RUNNER_OS="macOS", GITHUB_STEP_SUMMARY=str(self.summary)))
        stack.enter_context(redirect_stdout(io.StringIO()))

    @patch("render_ci.subprocess.run")
    def test_real_platform_commands(self, run):
        for suite, runner, count in [
            ("smoke", "Windows", 1), ("full", "Linux", 2), ("benchmark", "macOS", 0)
        ]:
            with self.subTest(suite=suite):
                run.reset_mock()
                os.environ["RUNNER_OS"] = runner
                ci.check_environment(suite, True, {})
                commands = [call.args[0] for call in run.call_args_list]
                self.assertEqual(commands[0][-1], ".[iso]" if suite == "smoke" else ".[iso,grids]")
                self.assertIn("doctor", commands[1])
                renders = [cmd for cmd in commands if "-o" in cmd]
                self.assertEqual(len(renders), count)
                for cmd in renders:
                    self.assertIn("--no-axes", cmd)
                    self.assertEqual(cmd[cmd.index("--ss") + 1], "1")
                if runner == "Linux":
                    self.assertIn("xvfb-run", renders[-1])
                self.assertTrue(all(call.kwargs["check"] for call in run.call_args_list))

    @patch("render_ci.check_environment")
    @patch("render_ci.run_tests")
    def test_failed_empty_and_skipped_smoke_cannot_pass(self, tests, setup):
        result = ci.TimedResult(io.StringIO(), True, 0)
        tests.return_value = result
        with patch.object(sys, "argv", ["ci", "smoke"]):
            with self.assertRaises(SystemExit):
                ci.main()
            result.testsRun = 12
            result.skipped.append((self, "driver unavailable"))
            with self.assertRaises(SystemExit):
                ci.main()
            result.skipped.clear()
            result.failures.append((self, "pixel mismatch"))
            result.durations_by_id = {f"case{i}": i for i in range(12)}
            with self.assertRaises(SystemExit):
                ci.main()
        summary = self.summary.read_text(encoding="utf-8")
        self.assertIn("smoke · failed", summary)
        self.assertEqual(summary.count("| `case"), 10)
        self.assertLess(summary.index("`case11`"), summary.index("`case2`"))
        self.assertNotIn("`case1`", summary)

    @patch("render_ci.subprocess.run", side_effect=subprocess.CalledProcessError(1, "doctor"))
    def test_failed_diagnostics_report_the_stage(self, run):
        with patch.object(sys, "argv", ["ci", "full"]), self.assertRaises(subprocess.CalledProcessError):
            ci.main()
        summary = self.summary.read_text(encoding="utf-8")
        self.assertIn("OpenGL diagnostics", summary)
        self.assertNotIn("Slowest tests", summary)
