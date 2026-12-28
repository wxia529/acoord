const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const path = require('node:path');
const { Atom } = require('acoord-core/models/atom.js');
const { Structure } = require('acoord-core/models/structure.js');
const { RenderMessageBuilder } = require('acoord-core/renderers/renderMessageBuilder.js');
const { resolveMouseEdit } = require('acoord-core/mouseEdit.js');
const data = new Structure('test');
for (let x of [-1, 1]) data.addAtom(new Atom('C', x, 0, 0, undefined, { color: '#bbbbbb', radius: 0.4 }));
data.addBond(...data.atoms.map((atom) => atom.id));
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 888 } });
    const errors = [];
    const mouse = [];
    let selectedBonds = [];
    page.setDefaultTimeout(5500);
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error(msg.text().slice(0, 100));
    });
    page.on('dialog', (d) => d.dismiss());
    await page.exposeFunction('receive', (msg) => {
      if (msg.command === 'setBondSelection') selectedBonds = msg.bondKeys;
      if (msg.command === 'setSelection') {
        console.log('selected', msg.atomIds.length);
        page.evaluate((data) => window.postMessage(data, '*'), {
          command: 'selectionChanged',
          selectedAtomIds: msg.atomIds,
          selectedBondKeys: [],
        });
      }
      if (msg.command === 'getState') {
        setTimeout(
          () =>
            page.evaluate(
              (message) => window.postMessage(message, '*'),
              new RenderMessageBuilder(data).getRenderMessage(),
            ),
          50,
        );
      }
      if (msg.command === 'mouseEdit') {
        const atomPositions = [...resolveMouseEdit(data, msg.edit)].map(([id, [x, y, z]]) => ({
          id,
          x,
          y,
          z,
        }));
        mouse.push(msg);
        if (!msg.finish)
          page.evaluate((data) => window.postMessage(data, '*'), {
            command: 'mousePreview',
            request: msg.request,
            atomPositions,
          });
      }
    });
    await require('./webviewTest.cjs')(page);
    await page.waitForTimeout(1500);
    if (process.env.SNAPSHOT_DIR)
      await page.screenshot({ path: path.join(process.env.SNAPSHOT_DIR, 'mouse-webview.png') });
    console.log(
      'mouseCount',
      await page.locator('.mouse-settings').count(),
      'status',
      await page.locator('#status-atoms').textContent(),
    );
    console.log('sites', await page.locator('#canvas').boundingBox());
    for (const key of ['Shift', 'Control']) {
      await page.mouse.move(245, 345);
      await page.mouse.down();
      await page.mouse.move(490, 585, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(200);
      await page.keyboard.down(key);
      await page.mouse.click(830, 474);
      await page.waitForTimeout(200);
      await page.mouse.click(368, 474);
      await page.keyboard.up(key);
      await page.waitForTimeout(200);
      if (!(await page.locator('[data-edit="2"]').isVisible()))
        throw new Error(key + ' click should add without toggling selected atoms');
    }
    await page.waitForTimeout(250);
    const handle = page.locator('[data-edit="2"]');
    console.log(
      'selected label',
      await page.locator('#status-selection').textContent(),
      'distance visible',
      await handle.isVisible(),
    );
    const box = await handle.boundingBox();
    if (!box) throw new Error('Distance handle not visible');
    await page.mouse.move(box.x + 6, box.y + 6);
    await page.mouse.down();
    await page.mouse.move(box.x + 42, box.y + 6, { steps: 6 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await page.waitForTimeout(100);
    console.log('distance commits', mouse.filter((m) => m.finish && m.edit.kind === 'distance').length);
    const cube = page.locator('svg[aria-label="Navigation cube"]');
    const orientation = await cube.innerHTML();
    await page.keyboard.down('Shift');
    await page.keyboard.down('Alt');
    await page.mouse.move(368, 474);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(433, 474, { steps: 8 });
    await page.waitForTimeout(120);
    await page.mouse.up({ button: 'right' });
    await page.keyboard.up('Alt');
    await page.keyboard.up('Shift');
    await page.waitForTimeout(350);
    console.log(
      'mouse previews',
      mouse.filter((m) => !m.finish).length,
      'commits',
      mouse.filter((m) => m.finish).length,
      'kind',
      mouse.at(-1)?.edit.kind,
    );
    if ((await cube.innerHTML()) !== orientation) throw new Error('Atom drag rotated camera');
    await page.keyboard.down('Shift');
    await page.keyboard.down('Alt');
    await page.mouse.move(180, 200);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(251, 238, { steps: 6 });
    await page.mouse.up({ button: 'right' });
    await page.keyboard.up('Alt');
    await page.keyboard.up('Shift');
    await page.waitForTimeout(250);
    if ((await cube.innerHTML()) !== orientation || mouse.at(-1)?.edit.kind !== 'move')
      throw new Error('Group drag failed');
    for (const mode of ['bonds', 'both']) {
      selectedBonds = [];
      await page.locator('#toolbar-box-mode').evaluate((node, mode) => {
        node.value = mode;
        node.dispatchEvent(new Event('change'));
      }, mode);
      await page.keyboard.down('Shift');
      await page.mouse.move(130, 180);
      await page.mouse.down();
      await page.mouse.move(940, 730, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await page.waitForTimeout(250);
      if (!selectedBonds.length) throw new Error('Missing selected bonds in mode ' + mode);
      console.log(mode, selectedBonds.length);
    }
    const canvas = page.locator('#canvas');
    const before = await canvas.screenshot();
    await page.keyboard.down('Alt');
    await page.mouse.move(180, 200);
    await page.mouse.down();
    await page.mouse.move(241, 221, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await page.waitForTimeout(300);
    if ((await cube.innerHTML()) !== orientation || before.equals(await canvas.screenshot()))
      throw new Error('Alt left should pan');
    await page.keyboard.down('Shift');
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(304, 254, { steps: 6 });
    await page.mouse.up({ button: 'right' });
    await page.keyboard.up('Shift');
    await page.waitForTimeout(300);
    if ((await cube.innerHTML()) === orientation) throw new Error('Shift right should orbit');
    console.log('errors', errors.slice(0, 3));
    if (mouse.filter((m) => m.finish).length !== 3 || errors.length > 0) throw new Error('Gesture failed');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
