"""Look up the protected main push for a verified release commit."""

import json
import os
import subprocess
import time

REQUIRED = {
    "test",
    "render (ubuntu-latest)",
    "render (windows-latest)",
    "render (macos-latest)",
}


def api(path):
    return json.loads(subprocess.check_output(["gh", "api", path], timeout=30))


def main_run(repo, sha):
    actions = f"repos/{repo}/actions"
    runs = api(
        f"{actions}/workflows/ci.yml/runs?branch=main&event=push&head_sha={sha}&per_page=1"
    )
    for run in runs["workflow_runs"]:
        if (
            run["repository"]["full_name"] == repo
            and run["path"] == ".github/workflows/ci.yml"
            and run["head_branch"] == "main"
            and run["event"] == "push"
            and run["head_sha"] == sha
        ):
            return run
    return None


def verified_run(repo, sha):
    # A tag may arrive just before the main push shows up in the API.
    for attempt in range(61):
        run = main_run(repo, sha)
        if not run and attempt >= 2:
            return None
        if run and run["status"] == "completed":
            if run["conclusion"] != "success":
                raise SystemExit(f"Main CI did not pass: {run['html_url']}")
            jobs = api(
                f"repos/{repo}/actions/runs/{run['id']}/jobs?filter=latest&per_page=100"
            )
            checks = [job for job in jobs["jobs"] if job["name"] in REQUIRED]
            passed = {
                job["name"]
                for job in checks
                if job["head_sha"] == sha and job["conclusion"] == "success"
            }
            if len(checks) == len(REQUIRED) and passed == REQUIRED:
                return run["html_url"]
            return None
        if attempt < 60:
            time.sleep(15)
    raise SystemExit("Main CI is still running. Retry this release after it completes.")


if __name__ == "__main__":
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    try:
        url = verified_run(os.environ["GITHUB_REPOSITORY"], sha)
    except (subprocess.SubprocessError, json.JSONDecodeError):
        print(
            "::warning::Could not read CI history, running all checks locally in this workflow"
        )
        url = None
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"reused={str(bool(url)).lower()}", file=output)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        decision = (
            f"Reused [main CI]({url})" if url else "Running full checks for this tag"
        )
        print(f"{decision} · `{sha}`", file=summary)
