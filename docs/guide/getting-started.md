# Open your first structure

After [installing the VS Code extension](/guide/installation), open a CIF, POSCAR or XYZ file. If you do not have one, save this as `water.xyz`.

```text
3
Water, coordinates in angstroms
O  0.000  0.000  0.000
H  0.957  0.000  0.000
H -0.240  0.927  0.000
```

1. Open the file and run `ACoord: Open Structure Editor` from the Command Palette. You should see one oxygen and two hydrogen atoms.
2. Hold **Shift** and drag with the right mouse button to rotate. Scroll to zoom.
3. Click the oxygen, then **Shift-click** a hydrogen. Check the [distance](/features/bond-measurement) between the selected atoms. Either O–H bond is about 0.96 Å.
4. Use **Export** to save a PNG. To save coordinates instead, use **Save As** and choose a [writable format](/guide/file-formats).

## Continue

[Adjust the display](/tutorials/viewing-structures) · [Move atoms](/tutorials/editing-atoms) · [Inspect a trajectory](/tutorials/working-with-trajectories)
