import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  const button = name => page.getByRole('button', { name, exact: true }).first().click();
  const tool = title => page.locator('button[title="' + title + '"]').first().click();
  const coordinates = page.locator('.bottom-scroll input');
  const values = () => coordinates.evaluateAll(inputs => inputs.slice(0, 6).map(input => Number(input.value)));
  const drag = async (name, cancel = false) => {
    const handle = page.locator('[data-gizmo="' + name + '"]');
    await handle.waitFor({ state: 'attached' });
    // Sample the actual painted stroke. The center of an ellipse is empty,
    // and another ring can be above the requested handle at intersections.
    const path = await handle.evaluate(node => {
      const matrix = node.getScreenCTM();
      const length = node.getTotalLength();
      const location = fraction => {
        const point = node.getPointAtLength(fraction * length).matrixTransform(matrix);
        return { x: point.x, y: point.y };
      };
      if (node.tagName === 'line') {
        const start = location(0.72);
        const stop = location(1);
        return [start, { x: start.x + (stop.x - start.x) * 1.6, y: start.y + (stop.y - start.y) * 1.6 }];
      }
      for (let i = 0; i < 48; i++) {
        const from = i / 48;
        const start = location(from);
        if (document.elementFromPoint(start.x, start.y) !== node) continue;
        return Array.from({ length: 9 }, (_, step) => location((from + step / 48) % 1));
      }
      throw new Error('No exposed rotation handle');
    });
    await page.mouse.move(path[0].x, path[0].y);
    await page.mouse.down();
    for (const position of path.slice(1)) await page.mouse.move(position.x, position.y, { steps: 3 });
    await page.locator('[data-gizmo-value]').waitFor({ state: 'attached' });
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.locator('[data-gizmo-value]').waitFor({ state: 'detached' });
  };
  await page.goto(server.resolvedUrls.local[0]);
  await button('Build crystal');
  await button('Build');
  await page.locator('.status').filter({ hasText: '8 atoms' }).waitFor();
  if (!await coordinates.count()) await button('Coordinates');
  await coordinates.first().waitFor();
  await button('Cartesian (Å)');
  const before = await values();
  await button('Select all');
  await tool('Move gizmo');
  await drag('move-x', true);
  assert.deepEqual(await values(), before, 'Escape must leave all coordinates unchanged');
  for (const [axis, name] of ['x', 'y', 'z'].entries()) {
    await button('Select all');
    await drag('move-' + name);
    const moved = await values();
    const shift = moved[axis] - before[axis];
    assert.ok(shift > 0.01, 'Dragging toward the arrow moves in the positive direction');
    moved.forEach((coordinate, index) => {
      const delta = index % 3 === axis ? shift : 0;
      assert.ok(Math.abs(coordinate - before[index] - delta) < 0.00001, 'Constrained translation');
    });
    await page.keyboard.press('Control+z');
    assert.deepEqual(await values(), before, 'One undo reverses one gesture');
  }
  await button('Select all');
  await tool('Rotation gizmo');
  for (const [axis, name] of ['x', 'y', 'z'].entries()) {
    await button('Select all');
    await drag('rotate-' + name);
    const rotated = await values();
    assert.notDeepEqual(rotated, before);
    assert.equal(rotated[axis], before[axis]);
    assert.equal(rotated[axis + 3], before[axis + 3]);
    const distance = xyz => Math.hypot(xyz[0] - xyz[3], xyz[1] - xyz[4], xyz[2] - xyz[5]);
    assert.ok(Math.abs(distance(rotated) - distance(before)) < 0.00001, 'Rigid rotation');
    await page.keyboard.press('Control+z');
    assert.deepEqual(await values(), before);
  }
  assert.deepEqual(errors, []);
  console.log('Three translation handles, three rotation rings, Escape and single-gesture undo passed.');
} finally {
  await browser.close();
  server.httpServer.close();
}
