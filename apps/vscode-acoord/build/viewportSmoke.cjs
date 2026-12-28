const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const { parseStructure, RenderMessageBuilder, serializeStructure } = require('acoord-core');
const { TrajectoryManager } = require('acoord-core/providers/trajectoryManager.js');
const { UndoManager } = require('acoord-core/providers/undoManager.js');
const { AtomEditService } = require('acoord-core/services/atomEditService.js');
const { dispatchMouseEdit } = require('../src/services/mouseEdit.ts');
(async () => {
  const { exerciseImages, cubic } = await import('../../../tests/viewportVesta.mjs');
  const frame = parseStructure('POSCAR', cubic);
  const renderer = new RenderMessageBuilder(frame);
  const trajectory = new TrajectoryManager([frame]);
  const undo = new UndoManager();
  const service = new AtomEditService(renderer, trajectory, undo);
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.log(e.message);
    });
    page.on('console', (m) => {
      if (m.type() === 'error') {
        errors.push(m.text());
        console.log(m.text());
      }
    });
    let selected = [],
      commits = 0;
    const send = (data) => page.evaluate((data) => window.postMessage(data, '*'), data);
    const draw = () => send(renderer.getRenderMessage(true));
    await page.exposeFunction('receive', (msg) => {
      if (msg.command === 'getState') return draw();
      if (msg.command === 'setViewportStyle') {
        renderer.setViewportStyle(msg.options);
        return draw();
      }
      if (msg.command === 'selectAtom' || msg.command === 'setSelection') {
        selected = msg.atomIds ?? [msg.atomId];
        renderer.setSelection(selected);
        return send({ command: 'selectionChanged', selectedAtomIds: selected, selectedBondKeys: [] });
      }
      if (msg.command === 'mouseEdit') {
        const reply = dispatchMouseEdit(trajectory, undo, service, msg);
        if (reply) return send(reply);
        if (msg.finish) commits++;
        return draw();
      }
    });
    await require('./webviewTest.cjs')(page);
    await exerciseImages(
      page,
      page.locator('#canvas'),
      async () => assert.deepEqual(selected, [frame.atoms[0].id]),
      'webview',
    );
    assert.equal(commits, 1);
    const saved = serializeStructure('POSCAR', trajectory.activeStructure);
    assert.equal(parseStructure('POSCAR', saved).atoms.length, 1);
    assert.ok(undo.applyUndo(trajectory, renderer, () => {}));
    await draw();
    await page.getByText('8 sites', { exact: true }).waitFor();
    await page.getByLabel('Viewport style').selectOption('classic');
    await page.getByLabel('Viewport boundary').waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log('VS Code VESTA passed');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
