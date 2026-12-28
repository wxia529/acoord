# Molecular connection tables

ACoord reads molecular coordinates in ångströms and uses the file's explicit
connectivity, including a declared count of zero. The metadata flag
`acoord.explicit` disables distance-based bond inference. Each bond ID indexes
the original type in `structure.metadata.get('bondTypes')` and the numeric
order in `structure.metadata.get('bondOrders')`. Both values are plain objects.
The viewer draws one connection per atom pair.

| Input | Supported records | Bond type to numeric order |
| --- | --- | --- |
| MDL MOL, SDF | V2000 fixed-width atom and bond tables, terminated by `M  END`. SDF records are separated by `$$$$` on a line of its own. | 1, 2, 3 retain their values. 4 denotes aromatic connectivity and maps to 1.5. |
| Tripos MOL2 | MOLECULE, ATOM and BOND sections. The element comes from the SYBYL type, the name becomes the atom source label, and endpoints use the supplied atom IDs. | 1, 2, 3 retain their values. `ar` maps to 1.5 and `am` to 1. |

Use `parseTrajectory` for all records in a file. Each record is an independent
molecule and may have different topology. `parse` returns the first molecule.
The parsers reject V3000, unsupported bond types, non-element sites and
inconsistent connectivity. They omit stereochemical annotations, isotope and
charge information, SDF properties, substructure definitions and other
application-specific fields. Both formats are read-only. Keep the original
file to retain these fields.

## Implementation references

- [RDKit MolFileParser.cpp, lines 1358–1383 and 1611–1625](https://github.com/rdkit/rdkit/blob/master/Code/GraphMol/FileParsers/MolFileParser.cpp#L1358)
  defines the fixed-width record offsets for V2000 atoms and bonds.
- [Open Babel mol2format.cpp, lines 179–202, 274 and 441–456](https://github.com/openbabel/openbabel/blob/master/src/formats/mol2format.cpp#L179)
  identifies the molecule header, coordinate columns, atom types and aromatic
  and amide bond tokens.
