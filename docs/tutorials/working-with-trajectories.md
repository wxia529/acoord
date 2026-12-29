# Working with Trajectories

This tutorial shows how to visualize molecular dynamics trajectories.

## Opening Trajectory Files

### Supported Formats

| Format | Extension | Description |
|--------|-----------|-------------|
| VASP XDATCAR | `XDATCAR`, `.xdatcar` | VASP MD trajectory |
| Multi-frame XYZ | `.xyz` | XYZ with multiple frames |
| VASP OUTCAR | `OUTCAR`, `.outcar` | VASP output with ionic steps |
| QE Output | `.out`, `.pwo`, `.log` | QE output with ATOMIC_POSITIONS blocks |
| CASTEP Output | `.castep` | CASTEP geometry optimization/MD |

### Open a Trajectory

1. Open the trajectory file in VS Code
2. ACoord detects multiple frames
3. The **Trajectory** panel appears
4. First frame loads automatically

## Trajectory Panel

### Playback Controls

| Button | Action |
|--------|--------|
| \|< | Go to first frame |
| < | Previous frame |
| Play | Play animation |
| > | Next frame |
| >\| | Go to last frame |

### Frame Navigation

- Enter frame number in the input box and press Enter
- Or use Previous/Next buttons

### Playback Speed

- Use the **Speed** slider (1-30 fps)
- Higher = faster playback

## Analyzing Trajectories

### Track Atom Movement

1. Select an atom in the first frame
2. Play the trajectory
3. Selection persists across frames

### Measure Bond Evolution

1. Select two atoms
2. Play the trajectory
3. Distance updates each frame

## Exporting Frames

### Export Current Frame

1. Navigate to desired frame
2. Click **Save As** button in toolbar
3. Choose format (POSCAR, XYZ, etc.)

### Export HD Image

Choose **Export** to save the current frame as a PNG. The available image size depends on GPU limits.

## Compare two saved structures

**ACoord: Compare Structures** reads two saved files and prompts for frames.
The report lists Cartesian displacement vectors, RMSD, maximum displacement
and volume change. Check that atom order matches. Periodic mode maps the
reference fractional coordinates into the target cell before finding the
nearest image. Neither mode fits a rotation or translation.

## Read the energy trace

In **Trajectory**, click the energy trace or jump to its minimum. Values
are original calculation energies in eV. Sources are VASP TOTEN, QE total
energy converted from Ry, CASTEP final energy and XYZ comments with
`energy=` or `energy_ev=` (unitless values assumed eV). Gaps indicate missing data.
