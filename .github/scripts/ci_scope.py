"""Select checks and dev previews. Unrecognized changes get full coverage."""

import json
import os
import subprocess
from pathlib import Path

PYTHON = "packages/acoord-python/"
ASSETS = PYTHON + "src/acoord/"
EXTENSION = (
    "apps/vscode-acoord/",
    "packages/acoord-core/",
    "packages/acoord-3d/",
    "apps/shared/",
)
ALL = {"node", "interop", "python", "docs", "site", "vsix", "wheel"}


def affected(path):
    if path.startswith("docs/"):
        return {"docs", "site"}
    if path.endswith(".md") and path not in (
        PYTHON + "README.md",
        "apps/vscode-acoord/README.md",
        "apps/vscode-acoord/CHANGELOG.md",
    ):
        return {"docs"}
    if path in ("package.json", "package-lock.json"):
        return {"node", "interop", "docs", "site", "vsix"}
    if path.startswith(PYTHON):
        checks = {"python", "interop"}
        if not path.startswith((PYTHON + "tests/", PYTHON + "examples/")):
            checks.add("wheel")
        if path.startswith(ASSETS) and path.endswith(
            (".glsl", "/geometry.json", "/vesta.json")
        ):
            checks.update(("node", "vsix"))
        return checks
    if path.startswith("packages/acoord-style/"):
        return {"python", "interop"}
    if path.startswith(EXTENSION):
        checks = {"node"}
        if "/test/" not in path:
            checks.add("vsix")
        if path.startswith("packages/acoord-core/"):
            checks.add("interop")
        if path == "apps/vscode-acoord/package.json":
            checks.update(("docs", "site"))
        return checks
    if path.startswith("apps/acoord-desktop/"):
        return {"node"}
    if path.startswith("tests/"):
        return {"node", "interop"}
    return ALL


def changes(event, payload, sha):
    if event == "pull_request":
        pr = payload["pull_request"]
        revision = f"{pr['base']['sha']}...{pr['head']['sha']}"
    elif event == "push" and not payload.get("created") and not payload.get("forced"):
        revision = f"{payload['before']}..{sha}"
    else:
        return ALL
    try:
        # Decompose renames so moving a file out of a package still checks that package.
        paths = subprocess.check_output(
            ["git", "diff", "--name-only", "--no-renames", "-z", revision, "--"]
        ).split(b"\0")
    except subprocess.CalledProcessError:
        print("::warning::Base commit unavailable, selecting all checks")
        return ALL
    checks = set()
    for path in filter(None, paths):
        checks.update(affected(os.fsdecode(path)))
    return checks or ALL


def plan(event, ref, payload, changed):
    push = event == "push"
    manual = event == "workflow_dispatch"
    base = payload["pull_request"]["base"]["ref"] if event == "pull_request" else None
    full = ref == "refs/heads/main" or base == "main" or manual or changed == ALL
    deploy = manual and payload.get("inputs", {}).get("deploy_pages") == "true"
    preview = ""
    if push and ref == "refs/heads/dev":
        if "vsix" in changed:
            preview = "quick" if "wheel" in changed else "vscode"
        elif "wheel" in changed:
            preview = "python"
    return {
        "node": full or "node" in changed,
        "interop": full or "interop" in changed,
        "docs": manual or "docs" in changed,
        "pages": ref == "refs/heads/main" and (deploy or (push and "site" in changed)),
        "render": "full" if full else "smoke" if "python" in changed else "skip",
        "preview": preview,
    }


if __name__ == "__main__":
    event = os.environ["GITHUB_EVENT_NAME"]
    payload = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_bytes())
    selected = changes(event, payload, os.environ["GITHUB_SHA"])
    scope = plan(event, os.environ["GITHUB_REF"], payload, selected)
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        for key, value in scope.items():
            print(f"{key}={str(value).lower()}", file=output)
