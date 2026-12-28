# Quantum input geometry support

These readers import one explicit geometry in ångströms. Writers generate new geometry fragments. Exporting a fragment discards calculation settings, custom labels, comments, basis sets and pseudopotential selections. Keep the original input for calculations.

## CP2K 2026.2

Local sources under `/opt/cp2k/cp2k-2026.2/src` include `input_cp2k_subsys.F` lines 125–169, 947–973 and 1181 (cell lengths, angles, coordinate defaults, kind elements) and `topology_cp2k.F` lines 98–102 and 178 onward (scaled positions). See the [public source](https://github.com/cp2k/cp2k/blob/master/src/input_cp2k_subsys.F) and [COORD reference](https://manual.cp2k.org/trunk/CP2K_INPUT/FORCE_EVAL/SUBSYS/COORD.html).

Read one inline COORD section, optional KIND/ELEMENT mappings and CELL with A/B/C or ABC plus optional angles in degrees. Lengths support angstrom, bohr, a.u. and nm. SCALED uses lattice coordinates. Export writes Cartesian positions and any available lattice vectors. A nonperiodic simulation box retains its geometry as a cell, and the model loses the PERIODIC NONE setting. External files, preprocessing, replication and mixed periodicity are outside this subset.

## ABINIT 10.8.3

Under `/opt/ABINIT/src/abinit-10.8.3/src`, `41_geometry/m_geometry.F90` lines 1525 and 1603 onward establish the per-vector scaling by acell and reduced-coordinate transform. `57_iovars/m_outvar_o_z.F90` lines 166–186 show Cartesian unit conversion. The [public variable reference](https://docs.abinit.org/variables/basic/) describes input names and units.

Read single-dataset natom, ntypat, typat, integer znucl, acell, rprim and one of xred, xcart or xangst. The reader accepts simple repeats and fractions. It defaults acell and xcart to bohr. Export writes lattice vectors as rprim with a one-ångström scale and Cartesian xangst. Use explicit rprim for equal non-right angles. Symmetry expansion, multi-dataset geometry, expressions and external structures are outside this subset.

## NWChem 7.3.1

Local `/opt/nwchem/7.3.1/src/geom/geom_input.F` lines 126–149, 203–207, 237–239 and 306–320 establish Cartesian defaults, centering flags and length units. See the [public geometry reader](https://github.com/nwchemgit/nwchem/blob/master/src/geom/geom_input.F).

Read a single Cartesian molecular GEOMETRY block with element tags, optional numeric suffixes and explicit angstrom, bohr, nm or pm units. Keep input coordinates before engine centering. Export requests nocenter and noautosym. Crystal systems, Z matrices, custom conversion factors and symmetry expansion are outside this subset.

## Verification

Run `npx mocha --import=tsx packages/acoord-core/test/quantum.test.mts` from the workspace root. The tests exercise geometry round trips, skew vectors, unit conversions, species assignments and malformed inputs. Validation used source inspection and parser tests. No simulation engine was run.

## mctc-lib 0.5.1 JSON geometry readers

The three readers import geometry only. Save edited structures in another supported format. Source paths below are relative to `/opt/dftd4/src/dftd4-4.2.0/subprojects/mctc-lib/src/mctc/io/`. File extensions follow `filetype.f90` lines 113–120.

- **QCSchema (.qcjson)** follows `read/qcschema.F90` lines 107–213 and 259–295. It reads molecule v1/v2 and input v1 wrappers, flat geometry and the optional nine-value extras.periodic.lattice in bohr. Ghost sites are unsupported.
- **Pymatgen (.pmgjson)** follows `read/pymatgen.F90` lines 108–132 and 160–247. Molecule and Structure sites use xyz and lattice.matrix in ångströms. ACoord additionally supports fractional abc with a cell and prefers explicit species over display labels. Mixed and partially occupied sites raise an error.
- **Chemical JSON (.cjson)** follows `read/cjson.F90` lines 112–222 and 269–274 for versions 0/1, atomic numbers, six cell parameters and coordinate selection. Cartesian 3d is in ångströms. ACoord multiplies dimensionless 3dFractional values by the cell directly. The local Fortran reader applies its ångström scale to the fractions as well, which would change the geometry.

The installed `/opt/dftd4/4.2.0/bin/mctc-convert` generated all three files from a two-site O/H XYZ fixture with a 1 Å separation. ACoord recovered this separation within 10⁻⁶ Å for each generated file. Reverse conversion using the installed executable reported “JSON support not enabled”. The tests in `test/jsonGeometry.test.mts` use equivalent compact inputs and exercise lattice handling and malformed data. Bond lists, charge and multiplicity are outside this geometry subset.
