import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';
import { exerciseImages, cubic } from '../../../tests/viewportVesta.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(6500);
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
  await page.goto(server.resolvedUrls.local[0]);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), click('Open')]);
  await picker.setFiles({ name: 'POSCAR', mimeType: 'text/plain', buffer: Buffer.from(cubic) });
  await exerciseImages(
    page,
    page.locator('canvas').first(),
    async () => assert.equal(await page.locator('.sites [aria-pressed=true]').count(), 1),
    'desktop',
  );
  const undo = page.getByTitle('Undo (Ctrl+Z)');
  assert.ok(await undo.isEnabled());
  await undo.click();
  await page.getByText('8 sites', { exact: true }).waitFor();
  assert.ok(await undo.isDisabled());
  await page.getByLabel('Viewport style').selectOption('classic');
  assert.equal(await page.locator('.sites button').count(), 1);
  const [open] = await Promise.all([page.waitForEvent('filechooser'), click('Open')]);
  await open.setFiles('../../packages/acoord-python/examples/1527821.cif');
  await page
    .locator('.status')
    .filter({ hasText: /24 atoms/ })
    .waitFor();
  await page.getByLabel('Viewport style').selectOption('vesta');
  await page.getByText('107 sites', { exact: true }).waitFor();
  await page.waitForTimeout(400);
  if (process.env.SNAPSHOT_DIR)
    await page.screenshot({ path: process.env.SNAPSHOT_DIR + '/desktop-YVO4.png' });
  await page.getByLabel('Viewport boundary').selectOption('cell');
  await page.getByText('24 sites', { exact: true }).waitFor();
  await page.getByLabel('Viewport model').selectOption('spacefill');
  assert.deepEqual(errors, []);
  console.log('Desktop VESTA passed');
} finally {
  await browser.close();
  await server.close();
}
