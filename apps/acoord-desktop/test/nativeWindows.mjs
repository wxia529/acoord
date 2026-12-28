import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ build: { outDir: process.env.VIEW_DIST || "dist" }, preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1380, height: 860 } });
  const errors = [];
  page.context().on('page', child => child.on('pageerror', error => errors.push(error.stack)));
  page.on('pageerror', error => errors.push(error.stack));
  page.on('dialog', dialog => dialog.accept());
  page.setDefaultTimeout(9000);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const tabs = page.getByRole('tab');
  const detach = async command => {
    await page.getByRole('menuitem', { name: 'Window', exact: true }).click();
    const [popup] = await Promise.all([
      page.waitForEvent('popup'),
      page.locator('.command-list button').filter({ hasText: command }).click(),
    ]);
    popup.setDefaultTimeout(9000);
    await popup.locator('main.detached footer').waitFor();
    return popup;
  };
  const revision = (popup, n) => popup.locator('footer').filter({ hasText: 'r' + n }).waitFor();
  const edit = async (popup, value) => {
    const input = popup.locator('.bottom-scroll input').first();
    await input.fill(value);
    await input.press('Enter');
  };
  await page.goto(server.resolvedUrls.local[0]);
  await click('Build crystal');
  await click('Build');
  await page.locator('.status').filter({ hasText: '8 atoms' }).waitFor();
  const coordinates = await detach('Detach coordinates');
  const viewport = await detach('Detach viewport');
  await viewport.locator('canvas').first().waitFor();
  await coordinates.locator('tbody button').nth(2).click();
  await page.locator('.sites button').nth(2).and(page.locator('[aria-pressed=true]')).waitFor();
  await viewport.locator('footer').filter({ hasText: '1 selected' }).waitFor();
  await page.locator('.sites button').first().click();
  await coordinates.locator('tbody tr[aria-rowindex="2"][aria-selected=true]').waitFor();
  const start = Number((await viewport.locator('footer').innerText()).match(/r(\d+)/)[1]);
  await edit(coordinates, '0.125');
  await revision(viewport, start + 1);
  await revision(coordinates, start + 1);
  const mainX = page.locator('.bottom-scroll input').first();
  if (!await mainX.count()) await page.keyboard.press('Control+j');
  assert.equal(Number(await mainX.inputValue()), 0.125);
  // A delayed message referring to an old displayed row must never overwrite the new revision.
  await coordinates.evaluate(oldRevision => {
    const bus = new BroadcastChannel('acoord-' + location.hash.slice(1));
    bus.postMessage({ type: 'edit', revision: oldRevision, id: 'stale', position: [8,8,8] });
    bus.close();
  }, start);
  await coordinates.getByRole('alert').filter({ hasText: 'document changed' }).waitFor();
  assert.equal(Number(await mainX.inputValue()), 0.125);
  await page.keyboard.press('Control+n');
  await click('Add atom');
  await click('Add');
  assert.equal(await tabs.count(), 2);
  await edit(coordinates, '0.375');
  await revision(viewport, start + 2);
  assert.equal(await tabs.last().getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('.sites button').count(), 1);
  await tabs.first().click();
  await page.waitForFunction(() => Number(document.querySelector('.bottom-scroll input')?.value) === 0.375);
  await page.keyboard.press('Control+z');
  await revision(coordinates, start + 3);
  assert.equal(Number(await mainX.inputValue()), 0.125);
  await page.getByRole('menuitem', { name: 'View', exact: true }).click();
  await page.locator('.command-list button').filter({ hasText: 'Display style' }).click();
  await page.locator('.display-controls select').nth(1).selectOption('Wireframe');
  await viewport.locator('footer').filter({ hasText: 'Wireframe' }).waitFor();
  await page.keyboard.press('Escape');
  await Promise.all([coordinates.waitForEvent('close'), viewport.waitForEvent('close'), page.keyboard.press('Control+w')]);
  assert.equal(await tabs.count(), 1);
  assert.deepEqual(errors, []);
  console.log('Pinned windows, selections, revision guard, cross-document edit, undo and close passed');
} finally {
  await browser.close();
  server.httpServer.close();
}
