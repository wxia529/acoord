import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const click = name => page.getByRole('button', { name, exact: true }).click();
  await page.goto(server.resolvedUrls.local[0]);
  await click('Build crystal');
  await click('Build');
  await click('Surface slab');
  const toggle = page.locator('input[name=showCut]');
  const plane = page.locator('[data-guide=slab] polygon');
  assert.equal(await plane.count(), 0);
  await toggle.check();
  await plane.waitFor();
  assert.equal((await plane.getAttribute('points')).split(' ').length, 4);
  await page.locator('select[name=plane]').selectOption('111');
  await page.waitForFunction(() => document.querySelector('[data-guide=slab] polygon')?.getAttribute('points').split(' ').length === 3);
  await page.locator('select[name=plane]').selectOption('c');
  await page.waitForFunction(() => document.querySelector('[data-guide=slab] polygon')?.getAttribute('points').split(' ').length === 4);
  const handle = page.locator('[data-guide=slab] circle');
  const box = await handle.boundingBox();
  assert.ok(box);
  const angle = await page.locator('[data-guide=slab] path').evaluate(path => {
    const matrix = path.transform.baseVal.consolidate().matrix;
    return Math.atan2(matrix.b, matrix.a);
  });
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 350 * Math.cos(angle), y + 350 * Math.sin(angle), { steps: 12 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('[name=termination]').selectedIndex > 0);
  await toggle.uncheck();
  await plane.waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await click('Adsorption');
  const marker = page.locator('[data-site="1"]');
  await marker.click();
  await page.waitForFunction(() => document.querySelector('[name=site]').value === '1');
  assert.equal(await marker.getAttribute('aria-pressed'), 'true');
  await page.locator('select[name=site]').selectOption('0');
  await page.locator('[data-site="0"][aria-pressed=true]').waitFor();
  await page.keyboard.press('Escape');
  await marker.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Surface plane drag, cut preview toggle and adsorption marker selection passed.');
} finally {
  await browser.close();
  await server.close();
}
