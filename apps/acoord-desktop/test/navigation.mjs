import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({
  build: { outDir: process.env.ACOORD_VIEW_DIST || 'dist' },
  preview: { host: '127.0.0.1', port: 0 },
});
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 880 } });
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); });
  page.on('dialog', dialog => dialog.accept());
  page.setDefaultTimeout(6000);
  await page.goto(server.resolvedUrls.local[0]);
  const button = name => page.getByRole('button', { name, exact: true }).first().click();
  await button('Build crystal');
  await button('Build');
  const cube = page.locator('svg[aria-label="Navigation cube"]');
  await cube.waitFor();
  const canvas = page.locator('canvas').first();
  const pose = async () => {
    await page.waitForTimeout(450);
    const box = await canvas.boundingBox();
    return page.screenshot({ clip: {
      x: box.x + box.width * 0.22, y: box.y + box.height * 0.22,
      width: box.width * 0.56, height: box.height * 0.56,
    } });
  };
  const first = await pose();
  const face = cube.locator('polygon').first();
  await face.click();
  const aligned = await pose();
  assert.ok(!first.equals(aligned));
  await button('Previous view');
  assert.ok((await pose()).equals(first), 'Undo camera alignment');
  await button('Next view');
  assert.ok((await pose()).equals(aligned), 'Redo camera alignment');
  const rect = await canvas.boundingBox();
  const x = rect.x + rect.width * 0.45;
  const y = rect.y + rect.height * 0.41;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -220);
  assert.ok(!(await pose()).equals(aligned), 'Wheel zoom');
  await page.keyboard.press('[');
  assert.ok((await pose()).equals(aligned), 'One shortcut undoes a wheel gesture');
  await page.locator('.mouse-settings').first().click();
  await page.getByLabel('Left drag', { exact: true }).selectOption({ label: 'Orbit' });
  await page.getByLabel('Zoom speed', { exact: true }).fill('1.5');
  await page.getByLabel('Zoom speed', { exact: true }).press('Tab');
  await page.getByLabel('Back key', { exact: true }).press('J');
  await page.locator('.mouse-settings').first().click();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('acoord.navigation')));
  assert.equal(stored.LEFT, 0);
  assert.equal(stored.zoom, 1.5);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 92, y + 15, { steps: 8 });
  await page.mouse.up();
  assert.ok(!(await pose()).equals(aligned), 'Left-button orbit');
  await page.keyboard.press('j');
  assert.ok((await pose()).equals(aligned), 'Custom shortcut restores orientation');
  await page.locator('.mouse-settings').first().click();
  await button('Set rotation center');
  await page.locator('.mouse-settings').first().click();
  assert.equal(await canvas.evaluate(el => el.style.cursor), 'crosshair');
  await page.mouse.click(x, y);
  assert.ok(!(await pose()).equals(aligned), 'Pivot pick changes the center');
  await page.getByRole('menuitem', { name: 'Window', exact: true }).click();
  await page.locator('.command-list button').filter({ hasText: 'Side by side' }).first().click();
  await page.locator('[data-view="2"] .mouse-settings').waitFor();
  const setButton = index => page.locator('[data-view="' + index + '"] .mouse-settings').click();
  await setButton(1);
  await page.getByLabel('Left drag', { exact: true }).first().selectOption({ label: 'Pan' });
  await setButton(1);
  await setButton(2);
  const linkedMenu = page.locator('[data-view="2"]');
  assert.equal(await linkedMenu.getByLabel('Zoom speed', { exact: true }).inputValue(), '1.5');
  assert.equal(await linkedMenu.getByLabel('Left drag', { exact: true }).inputValue(), '2');
  assert.equal(await linkedMenu.getByLabel('Back key', { exact: true }).inputValue(), 'J');
  await setButton(2);
  assert.deepEqual(errors, []);
  console.log('Camera cube, history, wheel, mouse remapping, shortcut rebinding and custom pivot passed.');
} finally {
  await browser.close();
  server.httpServer.close();
}
