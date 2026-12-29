"""Offline checks for GitHub event selection and the release gate."""

import subprocess
import unittest
from unittest.mock import patch

import ci_scope as ci
import release_ci as release

DEV = "refs/heads/dev"
MAIN = "refs/heads/main"


class ScopeTests(unittest.TestCase):
    def test_dev_targets(self):
        cases = [
            ("docs/index.md", False, False, "skip", ""),
            ("apps/vscode-acoord/DEVELOPMENT.md", False, False, "skip", ""),
            ("apps/vscode-acoord/CHANGELOG.md", True, False, "skip", "vscode"),
            ("apps/acoord-desktop/src/main.ts", True, False, "skip", ""),
            ("apps/vscode-acoord/README.md", True, False, "skip", "vscode"),
            ("apps/shared/volumeScene.ts", True, False, "skip", "vscode"),
            ("packages/acoord-core/src/volume/hdf.ts", True, True, "skip", "vscode"),
            (ci.PYTHON + "README.md", False, True, "smoke", "python"),
            (ci.ASSETS + "renderer.py", False, True, "smoke", "python"),
            ("packages/acoord-style/build.py", False, True, "smoke", ""),
            ("unknown.file", True, True, "full", "quick"),
        ]
        for path, node, interop, render, preview in cases:
            with self.subTest(path=path):
                scope = ci.plan("push", DEV, {}, ci.affected(path))
                self.assertEqual(
                    (
                        scope["node"],
                        scope["interop"],
                        scope["render"],
                        scope["preview"],
                    ),
                    (node, interop, render, preview),
                )
                self.assertFalse(scope["pages"])

    def test_shared_assets(self):
        for name in ("fragment.glsl", "geometry.json", "vesta.json"):
            scope = ci.plan("push", DEV, {}, ci.affected(ci.ASSETS + name))
            self.assertEqual(scope["preview"], "quick")
            self.assertTrue(scope["node"] and scope["interop"])
            self.assertNotEqual(scope["render"], "skip")

    def test_main_and_manual_runs(self):
        docs = ci.affected("docs/index.md")
        pr = {"pull_request": {"base": {"ref": "main"}}}
        for event, ref, payload in [
            ("push", MAIN, {}),
            ("pull_request", "refs/pull/4/merge", pr),
            ("workflow_dispatch", DEV, {"inputs": {"deploy_pages": "true"}}),
            ("workflow_dispatch", MAIN, {}),
        ]:
            scope = ci.plan(event, ref, payload, docs)
            self.assertTrue(scope["node"] and scope["interop"] and scope["docs"])
            self.assertEqual(scope["render"], "full")
            self.assertEqual(scope["preview"], "")
            self.assertEqual(scope["pages"], event == "push")
        self.assertFalse(ci.plan("push", MAIN, {}, {"node"})["pages"])
        manual = {"inputs": {"deploy_pages": "true"}}
        self.assertTrue(ci.plan("workflow_dispatch", MAIN, manual, ci.ALL)["pages"])

    @patch("ci_scope.subprocess.check_output")
    def test_diff_includes_both_sides_of_renames(self, git):
        git.return_value = b"packages/acoord-python/README.md\0docs/new\npath.md\0"
        pr = {"pull_request": {"base": {"sha": "a"}, "head": {"sha": "b"}}}
        self.assertIn("wheel", ci.changes("pull_request", pr, "merge"))
        self.assertIn("a...b", git.call_args.args[0])
        self.assertIn("--no-renames", git.call_args.args[0])
        self.assertIn("site", ci.changes("push", {"before": "a"}, "c"))
        self.assertIn("a..c", git.call_args.args[0])
        git.side_effect = subprocess.CalledProcessError(1, "git")
        with patch("builtins.print"):
            self.assertEqual(ci.changes("push", {"before": "missing"}, "c"), ci.ALL)
        self.assertEqual(ci.changes("push", {"forced": True}, "c"), ci.ALL)


@patch("release_ci.time.sleep")
@patch("release_ci.api")
class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.repo = "owner/repo"
        self.record = {
            "repository": {"full_name": self.repo},
            "event": "push",
            "path": ".github/workflows/ci.yml",
            "head_branch": "main",
            "head_sha": "abc",
            "id": 9,
            "status": "completed",
            "conclusion": "success",
            "html_url": "url",
        }
        self.jobs = [
            {"name": name, "head_sha": "abc", "conclusion": "success"}
            for name in release.REQUIRED
        ]

    def test_wait_for_the_same_main_push(self, api, sleep):
        api.side_effect = [
            {"workflow_runs": []},
            {"workflow_runs": [dict(self.record, status="in_progress")]},
            {"workflow_runs": [self.record]},
            {"jobs": self.jobs},
        ]
        self.assertEqual(release.verified_run(self.repo, "abc"), "url")
        self.assertEqual(sleep.call_count, 2)
        self.assertIn(
            "workflows/ci.yml/runs?branch=main&event=push&head_sha=abc",
            api.call_args_list[0].args[0],
        )
        self.assertIn("runs/9/jobs?filter=latest", api.call_args.args[0])

    def test_untrusted_or_missing_run_requires_full_checks(self, api, sleep):
        for fields in (
            {"event": "pull_request"},
            {"head_branch": "dev"},
            {"head_sha": "old"},
            {"path": "other.yml"},
            {"repository": {"full_name": "fork/repo"}},
        ):
            api.return_value = {"workflow_runs": [dict(self.record, **fields)]}
            self.assertIsNone(release.verified_run(self.repo, "abc"))

    def test_each_protected_job_must_have_passed(self, api, sleep):
        for jobs in (
            self.jobs[1:],
            self.jobs + self.jobs[:1],
            [dict(self.jobs[0], conclusion="skipped"), *self.jobs[1:]],
            [dict(self.jobs[0], head_sha="old"), *self.jobs[1:]],
        ):
            api.side_effect = [{"workflow_runs": [self.record]}, {"jobs": jobs}]
            self.assertIsNone(release.verified_run(self.repo, "abc"))

    def test_failed_or_still_pending_main_blocks_release(self, api, sleep):
        for run in (
            dict(self.record, conclusion="failure"),
            dict(self.record, status="in_progress"),
        ):
            api.return_value = {"workflow_runs": [run]}
            with self.assertRaises(SystemExit):
                release.verified_run(self.repo, "abc")
