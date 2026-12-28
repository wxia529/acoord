import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.setDefaultTimeout(15000);
  await page.goto(server.resolvedUrls.local[0]);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const examples = '../../packages/acoord-python/examples/';
  const [file] = await Promise.all([page.waitForEvent('filechooser'), click('Open')]);
  await file.setFiles(examples + '1527821.cif');
  await click('Display style');
  await click('VESTA figure');
  const dialog = page.getByRole('dialog', { name: 'VESTA' });
  const wait = async (text) => dialog.locator('output').filter({ hasText: text }).waitFor();
  await wait('24 atoms · 107 sites · 144 bonds');
  const save = async (name) => {
    const [download] = await Promise.all([page.waitForEvent('download'), click('Export PNG · 1440 px')]);
    if (process.env.SNAPSHOT_DIR) await download.saveAs(process.env.SNAPSHOT_DIR + '/vesta-' + name + '.png');
    const png = await readFile(await download.path());
    assert.equal(png.readUInt32BE(16), 1440);
    assert.equal(png.readUInt32BE(20), 1440);
  };
  if (process.env.SNAPSHOT_DIR)
    await page.screenshot({ path: process.env.SNAPSHOT_DIR + '/vesta-dialog.png' });
  await save('ball-stick');
  await dialog.getByLabel('Boundary').selectOption('closed');
  await wait('47 sites · 64 bonds');
  await dialog.getByLabel('Boundary').selectOption('cell');
  await wait('24 sites · 28 bonds');
  await dialog.getByLabel('Boundary').selectOption('complete');
  await dialog.getByLabel('Model').selectOption('spacefill');
  await wait('107 sites · 0 bonds');
  await save('spacefill');
  const style = examples + 'yvo4.acoord-style.json';
  await dialog.locator('input[type=file]').setInputFiles(style);
  await wait('107 sites · 144 bonds');
  await save('custom');
  const [out] = await Promise.all([page.waitForEvent('download'), click('Save style')]);
  assert.deepEqual(JSON.parse(await readFile(await out.path())), JSON.parse(await readFile(style)));
  await click('Use in viewport');
  await page.getByText('107 sites', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Viewport style').inputValue(), 'vesta');
  await dialog.waitFor({ state: 'detached' });
  assert.ok(await page.getByTitle('Undo (Ctrl+Z)').isDisabled());
  assert.deepEqual(errors, []);
  console.log('VESTA boundaries, models, PNG exports and style round-trip passed.');
} finally {
  await browser.close();
  await server.close();
}
