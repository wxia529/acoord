# ACoord Desktop

[Download Desktop](https://github.com/wxia529/acoord/releases/tag/desktop-v0.3.0) for Windows (installer or ZIP), Linux (AppImage, DEB or RPM) or macOS (universal ZIP). The macOS build is ad hoc signed and has no Apple notarization.

Open a structure or choose a crystal template on the welcome screen. Use the [mouse controls](/features/3d-visualization) to inspect it before editing.

## Preview a surface

1. Open **Surface slab** and enter signed Miller indices. Try (1, 1, 1) for a cubic cell.
2. Enable **Show cut on original cell**. Drag the plane to choose an occupied layer as the bottom termination. The top termination follows from stacking complete periods.
3. Switch back to the slab preview. Adjust the number of periods and added vacuum. The surface normal now points along Z.
4. Choose **Build** to commit or press Escape to discard. **Save as** writes the committed geometry. Save to a new file to retain the bulk input.

Check the outer layers and periodic gap. The builder preserves stoichiometry and leaves polar surfaces uncompensated. Use a simulation code to relax the geometry and evaluate its energy.

## Continue working

- **Adsorption** searches for top, bridge and hollow sites. Click a marker to preview placement.
- **Defects** creates vacancies, substitutions and interstitials. **Heterostructure** compares diagonal in-plane repeats with a second periodic tab.
- **Window → Side by side** compares documents. Link cameras to match their orientation and zoom.
- **Analyze → Volume explorer** opens [grid analysis](/volumes) independently of the structure tabs.

## Run from a checkout

With Node.js 22+ and npm, run these commands at the repository root for a browser preview.

```sh
npm ci
npm run desktop:web
```

For the native app, install stable Rust and the [platform build dependencies](https://github.com/wxia529/acoord/tree/main/apps/acoord-desktop#build-and-run), then run `npm run desktop`.
