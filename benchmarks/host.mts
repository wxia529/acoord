import { performance } from 'node:perf_hooks';
import { FileManager } from '../apps/vscode-acoord/src/io/fileManager.js';
import { RenderMessageBuilder } from '../apps/vscode-acoord/src/renderers/renderMessageBuilder.js';
import { captureMutation } from '../apps/vscode-acoord/src/providers/documentChangePolicy.js';
import { TrajectoryManager } from '../apps/vscode-acoord/src/providers/trajectoryManager.js';

function xyz(n: number): string {
  const side = Math.ceil(Math.cbrt(n));
  return [n, 'energy=-1', ...Array.from({length:n}, (_,i) =>
    `C ${1.5*(i%side)} ${1.5*(Math.floor(i/side)%side)} ${1.5*Math.floor(i/side/side)}`)].join('\n')+'\n';
}

for (const n of (process.env.TRAJECTORY_ONLY ? [] : [100,1000,10000,50000,100000])) {
  const source = xyz(n);
  const t = performance.now();
  const frame = FileManager.loadStructure('a.xyz',source);
  const parsed = performance.now();
  frame.calculateBonds();
  const bonded = performance.now();
  const message = new RenderMessageBuilder(frame).getRenderMessage(true);
  const render = performance.now();
  const size = Buffer.byteLength(JSON.stringify(message));
  const command = {command:'setAtomColor' as const, atomIds:[frame.atoms[0].id],color:'#ff3333'};
  const start = performance.now();
  for(let i=0;i<1000;i++) captureMutation(frame,command);
  console.log(JSON.stringify({n,parseMs:parsed-t,bondMs:bonded-parsed,bonds:frame.bonds.length,
    messageMs:render-bonded,bytes:size,snapshotUs:performance.now()-start,heapMB:process.memoryUsage().heapUsed/1e6}));
}
const count = Number(process.env.FRAMES || 200);
const source = xyz(1000).repeat(count);
global.gc?.();
const initial = process.memoryUsage().heapUsed;
const start = performance.now();
const traj = new TrajectoryManager(FileManager.loadEditorFrames('a.xyz',source));
const opened = performance.now();
let checksum = 0;
for(let i=0;i<100;i++) {
  traj.setActiveIndex(i%count);
  checksum+=traj.activeStructure.atoms.length;
}
const end = performance.now();
global.gc?.();
console.log(JSON.stringify({frames:traj.frameCount,openMs:opened-start,stepMs:(end-opened)/100,
  heapDeltaMB:(process.memoryUsage().heapUsed-initial)/1e6,checksum}));
