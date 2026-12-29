# Editor reference

| Task | Controls |
|---|---|
| Rotate, pan, zoom or export a PNG | [3D view](/features/3d-visualization) |
| Add atoms to a selection or subtract them | [Selection](/features/atom-selection) |
| Create bonds or measure a distance | [Bonds and measurements](/features/bond-measurement) |
| Adjust lattice parameters or make a supercell | [Unit cell](/features/unit-cell) |
| Apply element colors | [Color schemes](/features/color-schemes) |
| Check what survives a conversion | [File formats](/guide/file-formats) |

## Special atom roles

### Fixed Atoms

Constraint management for geometry optimization:

- Mark atoms as fixed (constrained) or free
- Visual indicator: white 3D cross marker on atom surface
- Syncs with format-native constraints in POSCAR, QE, STRU, OpenMX, CASTEP cell,
  and native `.acoord` files where supported
- Omits redundant constraint flags when all atoms are unconstrained

### Directional Atom Brush

- Drag from an existing atom to pull out one new atom
- Live direction and endpoint preview
- `1.54 Å` default maximum length with a small activation threshold

### Ghost Atoms

- Distinct real, dummy, and ghost atom roles
- Gaussian `Bq` and element ghost syntax; ORCA element-colon syntax
- H-basis insertion at geometric or mass centers
- Signed plane-normal offset and translucent wireframe rendering
