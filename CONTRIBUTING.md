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

## Tests and previews

Pushes to main and dev and pull requests targeting either branch run CI and three-platform Python rendering tests. The CI job runs lint, builds all four Nx projects and the docs, tests the TypeScript and Python packages and checks grid interoperability.

Successful CI tests on a dev push also produce a VSIX and a Python wheel. Open the [CI run](https://github.com/wxia529/acoord/actions/workflows/ci.yml) and download the artifacts while signed in. Extract the archive first.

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

## Stable releases

Merge tested changes to main before tagging. Only main can deploy the website. Confirm the requested product version and create a new tag on the matching main commit with explicit release approval.

| Product | Tag pattern | Version source |
|---|---|---|
| VS Code | vX.Y.Z | apps/vscode-acoord/package.json |
| Desktop | desktop-vX.Y.Z | apps/acoord-desktop/package.json, Tauri config and Cargo manifest |
| Python | python-vX.Y.Z | packages/acoord-python/pyproject.toml |

Release workflows check tag creation, main ancestry, tests and package versions. A new tag on a dev-only commit fails the ancestry check. Keep published tags immutable. For transient failures rerun the original workflow. For changed release code, request a new version. Workflow checks govern publication, while GitHub rulesets control who may push or delete refs.


### Release artifacts

| Tag example | Output |
|---|---|
| `v0.6.2` | VS Code extension packaged as a VSIX on GitHub Releases. Marketplace publication is separate. |
| `desktop-v0.3.0` | Windows x64 portable ZIP and NSIS installer, Linux x86_64 AppImage, DEB and RPM, and a universal macOS ZIP. CI verifies both Intel and Apple Silicon slices. The build uses an ad hoc signature and has no Apple notarization. |
| `python-v0.3.0` | Python wheel and source distribution published through TestPyPI and PyPI. |
