import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';
import { readFile } from 'node:fs/promises';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({args:['--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  let accept = true;
  page.on('dialog', dialog => accept ? dialog.accept() : dialog.dismiss());
  const button = name => page.getByRole('button', {name,exact:true}).click();
  const capture = async name => {
    if (process.env.SNAPSHOT_DIR) await page.screenshot({path:process.env.SNAPSHOT_DIR+'/'+name+'.png'});
  };
  const count = async n => {
    await page.locator('.status').filter({hasText:new RegExp('(^|\\D)'+n+' atoms')}).waitFor();
  };
  const download = async label => {
    const [file] = await Promise.all([page.waitForEvent('download'),button(label)]);
    return readFile(await file.path());
  };
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForTimeout(600);
  await page.locator('.welcome').waitFor();
  await capture('welcome');
  assert.equal(await page.locator('.window-controls').count(), 0);
  assert.equal(await page.locator('canvas').count(), 0);
  for (const name of ['Save as','Export PNG']) {
    assert.ok(await page.getByRole('button',{name,exact:true}).isDisabled());
  }
  await page.keyboard.press('Control+s');
  assert.equal(await page.locator('dialog').count(), 0);
  await button('Add atom');
  await button('Add');
  await count(1);
  accept = false;
  await page.getByTitle('Close structure').click();
  await count(1);
  accept = true;
  await page.getByTitle('Close structure').click();
  await page.locator('.welcome').waitFor();
  await button('Build crystal');
  await button('Build');
  await count(8);
  await button('Add atom');
  await page.locator('dialog select').selectOption('frac');
  await button('Add');
  assert.match(await page.locator('[role=alert]').innerText(), /occupied/);
  await page.locator('[name=u]').fill('0.42');
  await button('Add');
  await count(9);
  await button('Edit');
  await page.locator('[name=element]').fill('Ge');
  await button('Apply');
  await page.locator('.right strong').getByText('Ge').waitFor();
  await page.getByTitle('Delete atom').click();
  await count(8);
  await page.keyboard.press('Control+z');
  await count(9);
  await page.keyboard.press('Control+y');
  await count(8);
  await button('Supercell');
  await button('Build');
  await count(32);
  await button('Surface slab');
  await page.locator('[name=plane]').selectOption('a');
  await button('Build');
  await count(64);
  await button('Save as');
  const data = await download('Save');
  assert.match(data.toString(),/_cell_length_c\s+36.724/);
  const open = async (name, buffer) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'),button('Open')]);
    await chooser.setFiles({name, mimeType:'text/plain',buffer});
  };
  // Block only the background import so cancellation is deterministic.
  const script = '**/parseWorker-*.js';
  await page.route(script, route => route.fulfill({contentType:'text/javascript',body:'self.onmessage = () => {}'}));
  const large = Buffer.from('2\n' + 'x'.repeat(270000) + '\nO 0 0 0\nH 1 0 0');
  await open('large.xyz',large);
  await button('Cancel');
  await page.locator('.parse-progress').waitFor({ state:'detached' });
  await count(64);
  await page.unroute(script);
  await open('broken.xyz',Buffer.from('3\nBroken\nO 0 0 0'));
  await page.locator('[role=alert]').waitFor();
  await count(64);
  await button('Save as');
  await page.locator('dialog select').selectOption('acoord');
  const project = await download('Save');
  await page.getByTitle('Close structure').click();
  await open('test.acoord',project);
  await count(64);
  await open('large.xyz',large);
  await count(2);
  await open('slab.cif',data);
  await page.getByText('slab.cif').waitFor();
  await count(64);
  await capture('slab');
  const png = await download('Export PNG');
  assert.equal(png.subarray(1,4).toString(),'PNG');
  await button('Nanocluster');
  await button('Build');
  await page.locator('.status').getByText('Molecule').waitFor();
  await button('Carbon nanotube');
  await button('Build');
  await count(120);
  await capture('tube');
  await page.setViewportSize({width:800,height:540});
  await page.getByTitle('Switch theme').click();
  await open('water.xyz',Buffer.from('3\nWater\nO 0 0 0\nH .96 0 0\nH -.24 .93 0\n'));
  await count(3);
  assert.ok(await page.getByRole('button',{name:'Supercell'}).isDisabled());
  await capture('water');
  await page.mouse.click(300, 374);
  await page.locator('.right strong').getByText('O', {exact:true}).waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(errors,[]);
  // Exercise the production toolbar with a simulated undecorated Tauri window.
  const native = await browser.newPage({viewport:{width:1280,height:800}});
  native.setDefaultTimeout(5000);
  await native.addInitScript(() => {
    window.isTauri = true;
    window.commands = [];
    let maximized = false;
    window.__TAURI_INTERNALS__ = {
      metadata: {currentWindow:{label:'main'}},
      invoke: async cmd => {
        window.commands.push(cmd);
        if (cmd === 'startup_files' || cmd === 'recent_files') return [];
        if (cmd === 'plugin:window|is_decorated') return false;
        if (cmd === 'plugin:window|is_maximized') return maximized;
        if (cmd === 'plugin:window|toggle_maximize') {
          maximized = !maximized;
          window.dispatchEvent(new Event('resize'));
        }
      },
    };
  });
  if (process.env.TAURI_DRAG_SCRIPT) {
    const script = await readFile(process.env.TAURI_DRAG_SCRIPT, 'utf8');
    await native.addInitScript({content:script.replace('__TEMPLATE_os_name__', '"windows"')});
  }
  await native.goto(server.resolvedUrls.local[0]);
  await native.locator('.window-controls').waitFor();
  if (process.env.SNAPSHOT_DIR) {
    await native.locator('header').screenshot({path:process.env.SNAPSHOT_DIR+'/titlebar.png'});
  }
  await native.setViewportSize({width:800,height:540});
  assert.ok(await native.locator('header').evaluate(el => el.scrollWidth <= el.clientWidth));
  for (const name of ['Minimize','Maximize','Restore down','Close window','Switch theme']) {
    await native.getByTitle(name, {exact:true}).click();
  }
  const commands = await native.evaluate(() => window.commands);
  assert.deepEqual(commands.filter(cmd => !cmd.includes('|is_')), [
    'startup_files', 'recent_files',
    'plugin:window|minimize', 'plugin:window|toggle_maximize', 'plugin:window|toggle_maximize', 'plugin:window|close',
  ]);
  if (process.env.TAURI_DRAG_SCRIPT) {
    await native.locator('.brand').dblclick();
    assert.deepEqual(await native.evaluate(() => window.commands.slice(-2)),
      ['plugin:window|start_dragging','plugin:window|internal_toggle_maximize']);
  }
  await native.close();
  console.log('Desktop modeling, editing, undo, save/open and PNG passed');
} finally {
  await browser.close();
  server.httpServer.close();
}
