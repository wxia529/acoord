import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ build: { outDir: process.env.ACOORD_VIEW_DIST || 'dist' },
  preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); });
  page.on('dialog', dialog => dialog.accept());
  const button = name => page.getByRole('button', { name, exact: true }).first().click();
  const command = async name => {
    await page.getByRole('menuitem', { name: 'Window', exact: true }).click();
    await page.locator('.command-list button').filter({ hasText: name }).first().click();
  };
  const canvases = page.locator('[data-view] canvas');
  const wait = () => page.waitForTimeout(360);
  const pose = async index => {
    await wait();
    const box = await canvases.nth(index).boundingBox();
    // Avoid overlays, selectors and the active-pane outline.
    return page.screenshot({ clip: {
      x: box.x + box.width * 0.22, y: box.y + box.height * 0.22,
      width: box.width * 0.56, height: box.height * 0.56,
    } });
  };
  const rotate = async index => {
    const rect = await canvases.nth(index).boundingBox();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(x + 46, y + 18, { steps: 10 });
    await page.mouse.up({ button: 'right' });
    await wait();
  };
  await page.goto(server.resolvedUrls.local[0]);
  await button('Add atom');
  await button('Add');
  await page.keyboard.press('Control+n');
  await button('Build crystal');
  await button('Build');
  await page.locator('.status').filter({ hasText: '8 atoms' }).waitFor();
  await page.locator('[data-view="1"] canvas').waitFor();
  const primary = await canvases.first().elementHandle();
  await command('Side by side');
  await canvases.nth(1).waitFor();
  const first = await canvases.first().boundingBox();
  const second = await canvases.nth(1).boundingBox();
  assert.ok(second.x > first.x && first.y === second.y, 'Side-by-side geometry');
  assert.ok(!(await pose(0)).equals(await pose(1)), 'New panes have independent orientations');
  const left = await pose(0);
  const right = await pose(1);
  await rotate(0);
  assert.ok(!(await pose(0)).equals(left), 'Active camera rotates');
  assert.ok((await pose(1)).equals(right), 'Independent camera remains fixed');
  await command('Link cameras');
  const linked = await pose(1);
  await rotate(0);
  assert.ok(!(await pose(1)).equals(linked), 'A linked camera follows rotation');
  const follow = await pose(0);
  await rotate(1);
  assert.ok(!(await pose(0)).equals(follow), 'A different pane can drive the group');
  await command('Stacked views');
  await wait();
  const top = await canvases.first().boundingBox();
  const bottom = await canvases.nth(1).boundingBox();
  assert.ok(bottom.y > top.y && top.x === bottom.x, 'Stacked geometry');
  await command('Four views');
  await canvases.nth(3).waitFor();
  assert.equal(await canvases.count(), 4);
  const other = page.locator('[data-view="2"] select[aria-label="Compare document 2"]');
  const firstDocument = await other.locator('option').nth(1).getAttribute('value');
  const same = await pose(1);
  const unchanged = await pose(0);
  await other.selectOption(firstDocument);
  assert.ok(!(await pose(1)).equals(same), 'Second document has its own geometry');
  assert.ok((await pose(0)).equals(unchanged), 'Comparison leaves the source intact');
  if (process.env.SNAPSHOT_DIR) await page.screenshot({path:process.env.SNAPSHOT_DIR+"/phase5A-views.png"});
  await other.selectOption('-1');
  await command('Single view');
  await canvases.nth(1).waitFor({ state: 'detached' });
  assert.equal(await canvases.count(), 1);
  assert.ok(await primary.evaluate(canvas => canvas.isConnected), 'Primary canvas survived layout changes');
  const after = await pose(0);
  await rotate(0);
  assert.ok(!(await pose(0)).equals(after), 'Disposing siblings leaves the main renderer interactive');
  assert.deepEqual(errors, []);
  console.log('Independent panes, synchronized camera motion, comparison and disposal passed.');
} finally {
  await browser.close();
  server.httpServer.close();
}
