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
  page.on('pageerror', (error) => {
    errors.push(error.message);
  });
  page.on('dialog', (dialog) => dialog.accept());
  page.setDefaultTimeout(6000);
  await page.goto(server.resolvedUrls.local[0]);
  const button = (name) => page.getByRole('button', { name, exact: true }).first().click();
  await button('Build crystal');
  await button('Build');
  const cube = page.locator('svg[aria-label="Navigation cube"]');
  await cube.waitFor();
  const canvas = page.locator('canvas').first();
  const pose = async () => {
    await page.waitForTimeout(450);
    const box = await canvas.boundingBox();
    return page.screenshot({
      clip: {
        x: box.x + box.width * 0.22,
        y: box.y + box.height * 0.22,
        width: box.width * 0.56,
        height: box.height * 0.56,
      },
    });
  };

  const rect = await canvas.boundingBox();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const touch = (type, d, r) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: d
        ? [
            { id: 1, x: x - d, y: y - r },
            { id: 2, x: x + d, y: y + r },
          ]
        : [],
    });
  const original = await pose();
  await touch('touchStart', 60, 0);
  for (let n = 1; n <= 6; n++) {
    await touch('touchMove', 60 + n * 6, 5 * n);
    await page.waitForTimeout(60);
  }
  await touch('touchEnd', 0, 0);
  const pinched = await pose();
  assert.ok(!pinched.equals(original), 'Two-finger pinch and twist should change the view');
  assert.equal(await page.locator('.sites [aria-pressed=true]').count(), 0);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [{ id: 'SpaceMouse simulator', axes: [0, 0, 0, 0.6, 0.2, 0] }],
    });
    window.dispatchEvent(new Event('gamepadconnected'));
  });
  await page.waitForTimeout(480);
  await page.evaluate(() => Reflect.deleteProperty(navigator, 'getGamepads'));
  assert.ok(!(await pose()).equals(pinched), 'Six-axis motion should rotate the active view');
  assert.ok(await page.getByTitle('Undo (Ctrl+Z)').isDisabled());
  assert.deepEqual(errors, []);
  console.log('Simulated multitouch and six-axis camera input passed');
} finally {
  await browser.close();
  await server.close();
}
