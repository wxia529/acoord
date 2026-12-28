import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initSync, analyze_cell } from '@spglib/moyo-wasm';
import { buildCrystal } from 'acoord-core/builders';
import { standardCell, symmetryInput, transformSites } from '../src/symmetry.js';

const url = import.meta.resolve('@spglib/moyo-wasm/moyo_wasm_bg.wasm');
initSync({module:await readFile(new URL(url))});
for (const [template, first, second, group, count] of [
  ['Diamond','Si','',227,2], ['Rock salt','Na','Cl',225,2], ['Zinc blende','Zn','S',216,2],
  ['Body-centered cubic','Fe','',229,1],
] as const) {
  const cell = buildCrystal(template, first, second, 5.4);
  const input = symmetryInput(cell);
  const dataset = analyze_cell(JSON.stringify(input),1e-4,'Standard');
  assert.equal(dataset.number,group);
  const primitive = standardCell(template, dataset.prim_std_cell);
  assert.equal(primitive.atoms.length,count);
  for (const converted of [primitive, standardCell(template, dataset.std_cell)]) {
    for (const atom of converted.atoms) {
      const fractional = converted.unitCell?.cartesianToFractional(...atom.getPosition());
      assert.ok(fractional?.every(x=>x >= -1e-9 && x < 1-1e-9), 'Each standardized site belongs inside the rendered cell');
    }
  }
  const reduced = analyze_cell(JSON.stringify(symmetryInput(primitive)),1e-4,'Standard');
  assert.equal(reduced.number,group);
  assert.equal(standardCell(template, reduced.std_cell).atoms.length, cell.atoms.length);
  for (const op of reduced.operations) {
    const moved = symmetryInput(transformSites(primitive, op));
    const original = symmetryInput(primitive);
    for (const [i, p] of moved.positions.entries()) {
      assert.ok(original.positions.some((q,j) => original.numbers[j]===moved.numbers[i] &&
        p.every((x,k)=>Math.abs(x-q[k]-Math.round(x-q[k]))<1e-6)),template);
    }
  }
}
console.log('Four space groups, standard cells and all primitive site operations passed');
