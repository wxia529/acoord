# Developing ACoord

Keep `main` as the stable default branch. Use `dev` for integration across Desktop, VS Code, Python and the shared libraries. The products keep independent versions.

| Work | Start from | Merge into |
|---|---|---|
| Routine development | dev | dev |
| feature/*, fix/*, docs/* | dev | dev |
| hotfix/* | main | main, then sync main into dev |
| Tested integration | dev | main |

Create temporary branches only when needed. For example, start a feature with a clean worktree.

```sh
git switch dev
git pull --ff-only
git switch -c feature/python-selection
```

Select **dev** as the pull request base for ordinary contributions. GitHub defaults to main. After merging, remove the temporary branch. Preserve shared history when integrating dev into main.

## Local development

Use Node.js 22 and npm at the repository root. For extension debugging, open the workspace in VS Code and press F5 after compiling.

```sh
npm ci
npm --workspace acoord run lint
npm --workspace acoord run test:unit
npm --workspace acoord run compile
npm run build
```

Use `npm run docs:dev` for a local website preview and `npm run docs:build` to check the production build. See the [extension development guide](apps/vscode-acoord/DEVELOPMENT.md) for host and webview responsibilities, [Desktop build instructions](apps/acoord-desktop/README.md) for native dependencies and [benchmarks](benchmarks/README.md) for large trajectories.

### Python checks

Run these commands in a Python 3.10+ virtual environment from the repository root.

```sh
python -m pip install -e "./packages/acoord-python[iso,grids]"
python -m unittest discover -s packages/acoord-python/tests
```

Set `ACOORD_RENDER_TESTS=1` to include OpenGL rendering. Run `python -m acoord doctor` to check the selected backend.

### Regenerate Python styles

Edit `packages/acoord-style/build.py` when changing presets or their schema. Run
`python packages/acoord-style/build.py --check` to compare the generated content
with the checked-in files without writing them. To regenerate both `styles.json`
and `style.schema.json`, omit `--check`. Review the diff before committing.
The current space-filling radii come from ASE 3.29.0.

## CI and previews

[CI](https://github.com/wxia529/acoord/actions/workflows/ci.yml) runs on pushes and pull requests to main and dev. A new dev push or PR update cancels the previous run for that branch or PR. Main keeps its four required checks, `test` and `render` on Ubuntu, Windows and macOS. Pushes and pull requests to main run all workspace and rendering tests.

On dev, CI combines the checks for all changed files. Only successful pushes build automatic previews. Open the run summary for the selected checks and download links. Sign in and extract the archive first.

| Dev change | Checks | Automatic preview |
|---|---|---|
| Website or standalone documentation | VitePress build | None |
| Desktop only | TypeScript lint, builds and tests | None |
| VS Code, shared UI, core or 3D library | TypeScript checks, plus grid interchange for core | VSIX |
| Python package | Grid interchange, full Linux suite and focused Windows and macOS rendering tests | Wheel |
| Shared shaders, `geometry.json` or `vesta.json` | Both client and Python checks | VSIX and wheel |

The VS Code and Python READMEs affect their respective artifacts. Python tests, examples and style generator changes run checks without rebuilding the wheel. Unknown paths or missing diff bases select all checks and both previews. Use `python -B -m unittest discover -s .github/scripts` to test change selection and release verification offline.

For routine Python changes on dev, Windows and macOS install the `iso` extra and run the [platform smoke tests](.github/scripts/render_ci.py). They exercise real OpenGL shaders, structure and surface colors, transparency, fog, perspective, depth and picking, camera replay and Unicode export paths. A skipped smoke test fails the job. Linux runs full discovery with `iso,grids` and checks EGL and X11. CI changes that trigger full validation, manual CI runs and integrations into main run full discovery on all three platforms.

To reproduce a rendering check with an installed package, run `python ../../.github/scripts/render_ci.py smoke` or `python ../../.github/scripts/render_ci.py full` from `packages/acoord-python`. The driver reports stage timings and up to ten slowest tests in the console or GitHub job summary. Timings are diagnostic only. Keep tests at `ss=1` with axes off unless sampling, framing or image quality matters. The separate Rendering benchmarks workflow measures throughput and memory.

CI builds the site once when site inputs change. Main deploys that same artifact after the checks pass. To rebuild manually, run CI on main and enable **Deploy the checked site**. Leave it off to run all checks without deploying.

### Manual builds

For other builds, open [Development Build](https://github.com/wxia529/acoord/actions/workflows/development-build.yml), select **Run workflow**, choose the branch (normally dev) and choose a target.

| Target | Files |
|---|---|
| quick | VSIX and Python wheel |
| vscode or python | One of the quick builds |
| windows | Portable ZIP and NSIS installer |
| macos | Universal app ZIP |
| linux | AppImage, DEB and RPM |
| desktop | All desktop platforms |
| all | All of the above |

Artifact names include the commit SHA and expire after 14 days. Package versions stay unchanged. Use a separate Python environment for preview wheels. Manual builds only produce artifacts and do not deploy the site or publish releases.

### Rendering performance

[Rendering benchmarks](https://github.com/wxia529/acoord/actions/workflows/benchmarks.yml) runs on demand and every Monday at 04:23 UTC on the default branch. Each platform measures 20 and 100 frames in fresh processes with depth and atom ID maps. Linux also measures 10 frames with X11. The summary shows scan time, first-frame latency, subsequent frame time and peak memory. Download the JSON for comparisons. These measurements run independently of PR and release checks.

## Stable releases

Merge tested changes to main before tagging. Only main can deploy the website. Confirm the requested product version and create a new tag on the matching main commit with explicit release approval.

| Product | Tag pattern | Version source |
|---|---|---|
| VS Code | vX.Y.Z | apps/vscode-acoord/package.json |
| Desktop | desktop-vX.Y.Z | apps/acoord-desktop/package.json, Tauri config and Cargo manifest |
| Python | python-vX.Y.Z | packages/acoord-python/pyproject.toml |

Releases verify tag creation, main ancestry and package versions. A new tag on a dev-only commit fails the ancestry check. Keep published tags immutable. For transient failures rerun the original workflow. For changed release code, request a new version.

The release summary links to the successful main push for the exact tagged commit when all four checks passed. Missing records or skipped checks trigger full validation on the tag. A failed main run blocks publication. If CI is still running after 15 minutes, rerun the release workflow once CI passes.

### Release artifacts

| Tag example | Output |
|---|---|
| `v0.6.2` | VS Code extension packaged as a VSIX on GitHub Releases. Marketplace publication is separate. |
| `desktop-v0.3.0` | Windows x64 portable ZIP and NSIS installer, Linux x86_64 AppImage, DEB and RPM, and a universal macOS ZIP. CI verifies both Intel and Apple Silicon slices. The build uses an ad hoc signature and has no Apple notarization. |
| `python-v0.3.0` | Python wheel and source distribution published through TestPyPI and PyPI. |
