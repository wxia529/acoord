# MD geometry interchange

The following paths refer to the source trees installed on the development host. Tests in [mdFormats.test.mts](test/mdFormats.test.mts) use independent small fixtures. Verification covers source inspection and parser round trips. Separate [executable checks](test/sourceChecks.mts) exercised LAMMPS read_data/write_dump and GROMACS editconf with a two-site triclinic test box. No dynamics were run.

## LAMMPS 22 Jul 2025

Source root `/opt/LAMMPS/build/lammps-22Jul2025`.

- `doc/src/read_data.rst` lines 338–351, 780–792 and 819–865 describe cell records, atom type labels and per-style columns. Data input supports atomic, charge, molecular, bond, angle and full styles. Six columns without a style are ambiguous between charge and molecular. Specify the style after `Atoms #`. Export uses atomic style with Atom Type Labels. Masses, force coefficients, velocities, charges, image flags and topology are omitted.
- `src/dump_custom.cpp` lines 659–716 and `src/dump.cpp` lines 340–352 distinguish orthogonal bounds, enclosing bounds for restricted triclinic cells and general vectors with origins. `doc/src/Howto_triclinic.rst` lines 289–308 gives the enclosing-box correction. The tests check negative tilt and a nonzero lower corner. Data files use actual bounds directly.
- `doc/src/dump.rst` lines 102–125 define named coordinate columns. The text dump reader handles x/y/z, xu/yu/zu, xs/ys/zs and xsu/ysu/zsu triplets. Scaled coordinates use all three basis vectors and the origin. IDs establish a consistent frame order if present. Geometry export uses Cartesian coordinates and periodic restricted boxes. A general cell requires conversion to restricted orientation before export.

Lengths are interpreted as Å, as in metal and real units. Supply converted input for other unit systems. Boundary conditions are treated as periodic. Binary dumps, custom headers and force-field reconstruction are outside this reader. Numeric types alone do not identify elements. Supply element columns, element type labels or a single exact element symbol in a Masses comment.

## GROMACS 2025.4

Source root `/opt/gromacs/build/gromacs-2025.4`.

- `src/gromacs/fileio/groio.cpp` lines 146–167, 188–218 and 308–320 cover decimal spacing, name columns, coordinate offsets and nine-component box ordering. Lines 463–480 and 527 show box and atom field output. See also `docs/reference-manual/file-formats.rst` lines 270–296.
- GRO snapshots use nm. The reader converts both coordinates and box vectors to Å and accepts concatenated frames, including variable precision and optional trailing velocities. Export writes geometry at 0.001 nm precision and sequential atom numbers. Velocities are omitted. A zero box represents a finite structure.

GRO atom names are force-field identifiers. Only a complete, case-correct element symbol is interpreted as an element. Other names such as CA and OW, as well as unresolved LAMMPS labels, are retained in atom.sourceLabel as dummy sites (X). Explicit assignment is required before geometry export. A label that coincides with a chemical symbol still needs domain review.

## XSF and Gaussian Cube geometry

- [ASE XSF reader and writer](https://docs.ase-lib.org/_modules/ase/io/xsf.html) lines 254–275 and 348–437 distinguish finite ATOMS records from periodic PRIMVEC and PRIMCOORD records. XSF import and export support a single Cartesian geometry in Å. The reader skips conventional vectors, optional force columns and trailing data grids. SLAB and POLYMER keywords survive export via metadata. The structure model uses a full periodic cell internally.
- [ASE Cube reader](https://docs.ase-lib.org/_modules/ase/io/cube.html) lines 308–395 establish the two comment lines, signed atom count, separate origin, grid increments, CASTEP repeated endpoint and Bohr coordinates. The reader stores cubeOrigin in Å, preserves absolute atomic positions and constructs a display cell from the grid extent. A grid box alone does not establish physical periodicity. As an extension, three negative axis counts denote Å. Mixed signs fail validation. Orbital labels and scalar samples are skipped. Cube export is disabled to avoid inventing density values.

[Geometry tests](test/volumetric.test.mts) check cell orientation, coordinates, units, truncation, element validation, XSF geometry round trips and Cube write rejection.
