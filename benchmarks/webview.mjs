import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/** Run the compiled Webview against a recording VS Code bridge. */
export async function testWebview(browser) {
  const page = await browser.newPage({viewport:{width:1440,height:880}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const root = 'apps/vscode-acoord/';
  const template = await readFile(root+'media/webview/index.html','utf8');
  await page.setContent(template.replace(/<meta http-equiv=.*|<link rel=.*|<script src=.*/g,''));
  await page.addStyleTag({path:root+'media/webview/styles.css'});
  await page.evaluate(() => {
    window.messages=[];
    window.acquireVsCodeApi=()=>({postMessage:message=>window.messages.push(message),getState:()=>null,setState:()=>{}});
  });
  await page.addScriptTag({path:root+'out/webview/webview.js'});
  const dispatch = message => page.evaluate(data=>window.dispatchEvent(new MessageEvent('message',{data})),message);
  const data = {atoms:[-2,0,2].map((x,i)=>({id:'atom_'+i,element:'C',position:[x,0,0],color:'#33bbaa',radius:0.65})),
    bonds:[],renderAtoms:[],renderBonds:[],unitCell:null,unitCellParams:null,supercell:[1,1,1],
    selectedAtomIds:[],selectedBondKeys:[],trajectoryFrameIndex:0,trajectoryFrameCount:3};
  await dispatch({command:'render',reuseBaseGeometry:true,data,energySeries:{values:[-2,null,-4],minIndex:2,max:-2}});
  assert.deepEqual(errors,[]);
  assert.equal(await page.locator('#atom-list .atom-item').count(),3);
  const capture = async name => {
    if (process.env.SNAPSHOT_DIR) {
      await page.screenshot({path:process.env.SNAPSHOT_DIR+'/'+name+'.png'});
    }
  };
  const checkLayout = async () => {
    await page.waitForFunction(() => {
      const canvas = document.querySelector('#canvas');
      const wrap = canvas.parentElement;
      return Math.abs(canvas.width-wrap.clientWidth*devicePixelRatio)<=1 &&
        Math.abs(canvas.height-wrap.clientHeight*devicePixelRatio)<=1;
    }, null, {timeout:3000});
    assert.deepEqual(await page.evaluate(() => ['body','#workspace','#playback','#view-controls']
      .filter(selector => {
        const el = document.querySelector(selector);
        return el.scrollWidth > el.clientWidth+1;
      })), []);
  };
  await checkLayout();
  await capture('desktop');
  const sidebar = page.locator('#sidebar');
  const width = (await sidebar.boundingBox()).width;
  await page.locator('#splitter').press('ArrowLeft');
  assert.equal((await sidebar.boundingBox()).width,width+16);
  await checkLayout();
  await page.click('#toggle-inspector');
  assert.equal(await sidebar.isVisible(),false);
  await checkLayout();
  await page.click('[data-jump=lattice] svg');
  assert.equal(await page.isVisible('#panel-lattice'),true);
  await page.setViewportSize({width:410,height:760});
  await page.waitForSelector('#sidebar',{state:'hidden'});
  await page.click('[data-tool=add] svg');
  assert.equal(await page.isVisible('#add-options'),true);
  await checkLayout();
  await capture('narrow');
  await page.click('#toggle-inspector');
  await page.click('[data-group=style]');
  await capture('style');
  await page.keyboard.press('Escape');
  assert.equal(await sidebar.isVisible(),false);
  await page.click('[data-tool=select]');
  await page.setViewportSize({width:1440,height:880});
  await page.click('[data-group=edit]');
  await checkLayout();
  await page.locator('#frame-track').press('ArrowRight');
  assert.equal(await page.evaluate(()=>messages.filter(m=>m.command==='setTrajectoryFrame').at(-1)?.frameIndex),1);
  await dispatch({command:'render',reuseBaseGeometry:true,data:{...data,trajectoryFrameIndex:1}});
  await page.evaluate(()=>document.querySelectorAll('.atom-item')[1].click());
  assert.ok(await page.evaluate(()=>messages.some(m=>m.command==='selectAtom' && m.atomId==='atom_1')));
  for(const ids of [['atom_1'],['atom_1','atom_2'],[]]) {
    await dispatch({command:'selectionChanged',selectedAtomIds:ids,selectedBondKeys:[]});
    assert.equal(await page.locator('#atom-list .selected').count(),ids.length);
  }
  await dispatch({command:'selectionChanged',selectedAtomIds:['atom_0','atom_2'],selectedBondKeys:[]});
  for (const cancel of [true,false]) {
    const box = await page.locator('#canvas').boundingBox();
    await page.mouse.move(box.x+180,box.y+150);
    await page.keyboard.down('Shift');
    await page.mouse.down({button:'right'});
    await page.mouse.move(box.x+230,box.y+150,{steps:3});
    if(cancel) await page.keyboard.press('Escape');
    await page.mouse.up({button:'right'});
    await page.keyboard.up('Shift');
    assert.equal(await page.evaluate(()=>messages.filter(m=>m.command==='endDrag').at(-1)?.cancelled),cancel);
  }
  const rotated = await page.evaluate(()=>messages.filter(m=>m.command==='setAtomsPositions').at(-1)?.atomPositions);
  assert.equal(rotated.length,2);
  assert.ok(Math.abs(Math.hypot(rotated[0].x,rotated[0].y,rotated[0].z)-2)<1e-5);
  await page.evaluate(()=>document.querySelector('#energy-min').click());
  assert.ok(await page.evaluate(()=>messages.some(m=>m.command==='setTrajectoryFrame' && m.frameIndex===2)));
  await dispatch({command:'render',reuseBaseGeometry:true,data:{...data,trajectoryFrameIndex:2}});
  assert.match(await page.locator('#energy-value').textContent(),/-4.000000/);
  await page.evaluate(()=>document.querySelector('#btn-export-image').click());
  await page.locator('#png-size').selectOption('2');
  await page.locator('#png-alpha').check();
  await page.locator('#png-options button[value=export]').click();
  await page.waitForFunction(()=>messages.some(m=>m.command==='saveRenderedImage' && m.dataUrl.startsWith('data:image/png;base64,')),null,{timeout:8000});
  assert.deepEqual(errors,[]);
  const many = Array.from({length:2000}, (_,i)=>({...data.atoms[0],id:'atom_'+i,position:[i%50,Math.floor(i/50),0]}));
  await dispatch({command:'render',reuseBaseGeometry:true,data:{...data,atoms:many,trajectoryFrameCount:1}});
  assert.equal(await page.isVisible("#timeline"),false);
  await checkLayout();
  await page.evaluate(()=>{
    const list = document.querySelector('#atom-list');
    list.closest('.panel-content').classList.remove('collapsed');
    list.scrollTop = list.scrollHeight;
    list.dispatchEvent(new Event('scroll'));
  });
  assert.equal(await page.locator('#atom-list .atom-item').count(),20);
  assert.equal(await page.locator('#atom-list .atom-item').last().textContent(),'C #2000');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Webview selection, trajectory and PNG export passed');
}
