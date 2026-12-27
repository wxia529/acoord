import { testWebview } from './webview.mjs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const bundle = await build({
  entryPoints: ['packages/acoord-3d/src/index.ts'], bundle: true, write: false, globalName: 'ACoord',
});
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'], timeout: 15000 });
try {
  const page = await browser.newPage({viewport: {width: 800, height: 420}});
  page.on('pageerror', e => console.error(e));
  await page.setContent('<div id="container" style="width:800px;height:400px"><canvas></canvas></div>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const results = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas');
    const r = ACoord.createRenderer({canvas, onError: message => {throw Error(message);}});
    const gl = canvas.getContext('webgl2');
    const rows = [];
    const draw = n => {
      const side = Math.ceil(Math.sqrt(n));
      const atoms = Array.from({length:n}, (_, i) => ({
        id:'atom_'+i, element:'C', color:'#23bca0', radius:0.6,
        position:[2*(i%side),2*Math.floor(i/side),0],
      }));
      r.renderStructure({atoms,bonds:[],selectedAtomIds:[],selectedBondKeys:[]}, {}, {fitCamera:true});
    };
    for (const n of [100,1000,10000,50000,100000]) {
      const start = performance.now();
      draw(n);
      const setup = performance.now()-start;
      const camera = r.getCamera();
      camera.updateMatrixWorld();
      const ray = r.getRaycaster();
      const target = (r.getAtomTargets?.() ?? r.getAtomMeshes()).get('atom_0');
      const screen = target.position.clone().project(camera);
      ray.setFromCamera(screen,camera);
      const pick = () => r.pickAtom ? r.pickAtom(ray)?.id :
        ray.intersectObjects(Array.from(r.getAtomMeshes().values()))[0]?.object.userData.atomId;
      if (pick() !== 'atom_0') throw Error('bad pick at '+n);
      const t = performance.now();
      for(let i=0;i<30;i++) pick();
      const pickMs = (performance.now()-t)/30;
      if (!r.updateAtomSelection('atom_0','#23bca0',true)) throw Error('selection failed');
      r.updateAtomPosition('atom_0', target.position.clone().addScalar(-20));
      target.updateMatrixWorld?.();
      if (pick() === 'atom_0') throw Error('stale hit after drag');
      let fps;
      if (n <= 10000) {
        const sample = new Uint8Array(4);
        const render = async () => {
          r.rotateCameraBy('rotateLeft', 2);
          r.markDirty();
          await new Promise(requestAnimationFrame);
          gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,sample);
        };
        await render();
        const then = performance.now();
        for (let i=0;i<5;i++) await render();
        fps = 5000/(performance.now()-then);
      }
      rows.push({n, setup, pickMs, fps});
    }
    draw(9);
    const container = document.querySelector('#container');
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    container.style.width = '450px';
    await settle();
    for (const mode of ['perspective', 'orthographic']) {
      r.setProjectionMode(mode);
      r.fitCamera();
      const camera = r.getCamera();
      camera.updateMatrixWorld();
      for (const target of r.getAtomTargets().values()) {
        const projected = target.position.clone().project(camera);
        if (Math.max(Math.abs(projected.x),Math.abs(projected.y)) >= 1) throw Error(mode+' portrait fit clipped');
      }
    }
    container.style.width = '800px';
    await settle();
    r.setProjectionMode('perspective');
    r.fitCamera();
    const png = r.exportHighResolutionImage({longEdge:550,transparent:true});
    const image = new Image();
    image.src = png.dataUrl;
    await image.decode();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.canvas.width=image.width;
    ctx.canvas.height=image.height;
    ctx.drawImage(image,0,0);
    const alpha = (x,y) => ctx.getImageData(x,y,1,1).data[3];
    const opaque = r.exportHighResolutionImage({scale:1});
    const result = {rows, width:image.width, corner:alpha(0,0), center:alpha(275,200),
      restored:opaque.width, webgl:gl.getParameter(gl.VERSION)};
    r.dispose();
    if(r.getAtomTargets().size || r.getBondMeshes().length) throw Error('retained picking data');
    return {...result,png:png.dataUrl};
  });
  const {png,...report} = results;
  console.log(JSON.stringify(report,null,2));
  assert.equal(report.width,550);
  assert.equal(report.corner,0);
  assert.ok(report.center>200);
  assert.equal(report.restored,550);
  if (process.env.SNAPSHOT_DIR) {
    await mkdir(process.env.SNAPSHOT_DIR,{recursive:true});
    await import('node:fs/promises').then(fs=>fs.writeFile(process.env.SNAPSHOT_DIR+'/structure.png',Buffer.from(png.split(',')[1],'base64')));
  }
  await testWebview(browser);
} finally { await browser.close(); }
