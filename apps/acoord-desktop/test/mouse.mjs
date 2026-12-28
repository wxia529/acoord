import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await page.goto(server.resolvedUrls.local[0]);
  await click('Build crystal');
  await click('Build');
  const sites = page.locator('.sites button');
  const add = (i) => sites.nth(i).click({ modifiers: ['Control'] });
  const canvas = page.locator('canvas').first();
  const mouse = page.mouse;
  const drag = async (p, dx, dy, keys = [], esc = false, button = 'left') => {
    for (const key of keys) await page.keyboard.down(key);
    await mouse.move(p.x, p.y);
    await mouse.down({ button });
    await mouse.move(p.x + dx, p.y + dy, { steps: 6 });
    if (esc) await page.keyboard.press('Escape');
    await mouse.up({ button });
    for (const key of keys) await page.keyboard.up(key);
    await page.waitForTimeout(180);
  };
  const center = async (locator) => {
    const rect = await locator.boundingBox();
    assert.ok(rect);
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  };
  const undo = page.getByTitle('Undo (Ctrl+Z)');
  for (const [n, ids] of [
    [2, [0, 4]],
    [3, [0, 4, 1]],
    [4, [0, 4, 1, 5]],
  ]) {
    for (const i of ids) await add(i);
    const text = page.locator('[data-measure] text');
    const original = await text.innerText().catch(() => text.textContent());
    const slider = page.locator('[data-edit="' + n + '"]');
    await drag(await center(slider), 35, 0);
    assert.notEqual(await text.textContent(), original);
    await undo.click();
  }
  await add(0);
  await add(4);
  await drag(await center(page.locator('[data-plane="XY"]')), 19, 10);
  assert.ok(await undo.isEnabled());
  await undo.click();
  await add(0);
  await add(4);
  const p = await center(page.locator('[data-measure] circle').last());
  await click('Remove bond');
  await click('Create bond');
  await undo.click();
  await undo.click();
  await mouse.move(p.x, p.y);
  await page.locator('.acoord-pointer').getByText(/Si +#/).waitFor();
  await drag(p, 35, 12, ['Shift', 'Alt'], true, 'right');
  assert.ok(await undo.isDisabled());
  await drag(p, 35, 12, ['Shift', 'Alt'], false, 'right');
  assert.ok(await undo.isEnabled());
  await undo.click();
  const area = await canvas.boundingBox();
  const count = () => page.locator('.sites [aria-pressed=true]').count();
  for (const shape of ['brush', 'sphere', 'lasso', 'box']) {
    await click('Mouse');
    await page.getByLabel('Selection shape').selectOption(shape);
    if(shape==='brush'&&process.env.SNAPSHOT_DIR)await page.screenshot({path:process.env.SNAPSHOT_DIR+'/mouse-settings.png'});
    await click('Mouse');
    if (shape === 'lasso') {
      await page.keyboard.down('Shift');
      await mouse.move(area.x + 20, area.y + 20);
      await mouse.down();
      for (const [x, y] of [
        [0.94, 0.04],
        [0.94, 0.95],
        [0.04, 0.95],
        [0.04, 0.04],
      ])
        await mouse.move(area.x + area.width * x, area.y + area.height * y, { steps: 3 });
      await mouse.up();
      await page.keyboard.up('Shift');
    } else await drag(p, 110, 100, ['Shift']);
    assert.ok((await count()) > 0, shape);
    await drag({ x: area.x + 2, y: area.y + 2 }, area.width - 5, area.height - 5, ['Shift', 'Alt']);
    await page.keyboard.press('Escape');
  }
  assert.deepEqual(errors, []);
  console.log(
    'Mouse hover, group drag/cancel, bond editing, distance, angle, torsion and four selection shapes passed',
  );
} finally {
  await browser.close();
  await server.close();
}
