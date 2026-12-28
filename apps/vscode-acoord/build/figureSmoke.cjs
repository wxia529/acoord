const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { CIFParser } = require('acoord-core/io/parsers/cifParser.js');
const { prepareStructure, RenderMessageBuilder } = require('acoord-core');
const { resolveFigure } = require('../src/services/figure.ts');
const examples = '../../packages/acoord-python/examples';
const structure = prepareStructure(
  new CIFParser().parse(readFileSync(join(examples, '1527821.cif'), 'utf8')),
);
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let stored;
    let applied;
    let name;
    let saved;
    const exportPng = async model => {
      name = model;
      const result = new Promise(resolve => { saved = resolve; });
      await dialog.getByRole('button', { name: /Export PNG/ }).click();
      await result;
    };
    const send = (data) => page.evaluate((data) => window.postMessage(data, '*'), data);
    await page.exposeFunction('receive', (msg) => {
      if (msg.command === 'getState') return send(new RenderMessageBuilder(structure).getRenderMessage());
      if (msg.command === 'setViewportStyle') {
        applied = msg.options;
        const builder = new RenderMessageBuilder(structure);
        builder.setViewportStyle(applied);
        return send(builder.getRenderMessage(true));
      }
      if (msg.command === 'requestFigure') return send(resolveFigure(structure, msg));
      if (msg.command === 'saveFigureStyle') stored = msg.options;
      if (msg.command === 'saveRenderedImage') {
        const bytes = Buffer.from(msg.dataUrl.split(',')[1], 'base64');
        if (process.env.SNAPSHOT_DIR)
          writeFileSync(join(process.env.SNAPSHOT_DIR, 'vscode-' + name + '.png'), bytes);
        saved();
      }
    });
    await require('./webviewTest.cjs')(page);
    await page.locator('#btn-vesta').click();
    const dialog = page.getByRole('dialog', { name: 'VESTA' });
    await dialog.locator('output').filter({ hasText: '107 sites · 144 bonds' }).waitFor();
    await exportPng('ball-stick');
    await dialog.getByLabel('Model').selectOption('spacefill');
    await dialog.locator('output').filter({ hasText: '107 sites · 0 bonds' }).waitFor();
    await exportPng('spacefill');
    await dialog.locator('input[type=file]').setInputFiles(join(examples, 'yvo4.acoord-style.json'));
    await dialog.getByText(/Element overrides/).waitFor();
    await exportPng('custom');
    await dialog.getByText('Save style').click();
    await page.waitForTimeout(150);
    assert.deepEqual(stored, JSON.parse(readFileSync(join(examples, 'yvo4.acoord-style.json'))));
    await dialog.getByText('Use in viewport').click();
    await page.getByText('107 sites', { exact: true }).waitFor();
    assert.deepEqual(applied, stored);
    assert.deepEqual(errors, []);
    console.log('Webview VESTA scene and style round-trip passed');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
