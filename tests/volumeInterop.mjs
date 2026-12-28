// Run with node --import tsx tests/volumeInterop.mjs in an environment with
// the repository Python package and its grids extra.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseVolume, serializeVolume } from '../packages/acoord-core/src/volume/formats.ts';
import { parseHdf } from '../packages/acoord-core/src/volume/hdf.ts';
const dir = mkdtempSync(join(tmpdir(), 'acoord-grid-'));
const python = (script) =>
  execFileSync(process.env.PYTHON || 'python', ['-c', script], { cwd: dir, stdio: 'inherit' });
try {
  python(`
import numpy as np
from acoord import Grid, write_grid
grid=Grid(np.arange(24).reshape(2,3,4),[[1,.2,0],[0,1,.3],[0,0,2]],origin=(1,2,3),periodic=(True,False,True),unit='e/Å³')
for ext in ('cube','xsf','dx','h5'):
    write_grid('field.'+ext,grid)
`);
  for (const ext of ['cube', 'xsf', 'dx', 'h5']) {
    const name = 'field.' + ext;
    const bytes = new Uint8Array(readFileSync(join(dir, name)));
    const grid = ext === 'h5' ? parseHdf(bytes.buffer, name) : parseVolume(bytes, name);
    assert.deepEqual(grid.shape, [2, 3, 4]);
    assert.deepEqual(grid.periodic, [true, false, true]);
    assert.equal(grid.channels[0].values[1 + 2 * (2 + 3 * 1)], 21);
    assert.ok(Math.abs(grid.steps[1][2] - 0.3) < 1e-6);
    if (ext !== 'h5') writeFileSync(join(dir, 'back.' + ext), serializeVolume(grid, ext));
  }
  python(`
from acoord import read_grids
import numpy as np
for ext in ('cube','xsf','dx'):
    g=next(iter(read_grids('back.'+ext).values()))
    np.testing.assert_equal(g.values,np.arange(24).reshape(2,3,4))
    np.testing.assert_array_equal(g.periodic,[True,False,True])
    np.testing.assert_allclose(g.origin,[1,2,3],atol=1e-6)
    assert g.unit == 'e/Å³'
`);
  console.log('Python ↔ TypeScript affine grid interchange passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
