import { Structure } from '../apps/vscode-acoord/src/models/structure.js';
import { UnitCell } from '../apps/vscode-acoord/src/models/unitCell.js';
import { Atom } from '../apps/vscode-acoord/src/models/atom.js';
import assert from 'node:assert/strict';
for(const n of (process.env.SIDES || '5,10,22,46').split(',').map(Number)) {
  const frame = new Structure('carbon',true);
  frame.unitCell = new UnitCell(n*1.5,n*1.5,n*1.5);
  for(let i=0;i<n**3;i++) frame.addAtom(new Atom('C',1.5*(i%n),1.5*(Math.floor(i/n)%n),1.5*Math.floor(i/n/n)));
  const start = performance.now();
  frame.calculateBonds();
  const elapsed = performance.now()-start;
  assert.equal(frame.bonds.length,3*n**3);
  console.log(JSON.stringify({periodicAtoms:n**3,bonds:frame.bonds.length,ms:elapsed}));
}
