import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  const url = server.resolvedUrls.local[0];
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let accept = true;
  page.on('dialog', dialog => accept ? dialog.accept() : dialog.dismiss());
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const welcome = () => page.locator('.welcome').waitFor();
  const copies = () => page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith('acoord.desktop.recovery.')).map(key => localStorage.getItem(key)));
  const addAtom = async () => {
    await click('Add atom');
    await click('Add');
    await page.locator('.status').waitFor();
  };

  await page.goto(url);
  await welcome();
  assert.deepEqual(await copies(), []);
  await click('Build crystal');
  await click('Build');
  await page.locator('.status').getByText('Periodic').waitFor();
  const [raw] = await copies();
  assert.equal(JSON.parse(raw).structure.atoms.length, 8);
  await page.reload();
  await welcome();
  await page.getByText(/Unsaved · .*\.cif/).waitFor();
  assert.equal(await page.locator('canvas').count(), 0);
  assert.deepEqual(await copies(), [raw]);

  // Starting a different document must not overwrite the outstanding recovery.
  await addAtom();
  assert.equal((await copies()).length, 2);
  await page.getByTitle('Close structure').click();
  await welcome();
  assert.deepEqual(await copies(), [raw]);

  await click('Recover');
  await page.locator('.status').getByText('Periodic').waitFor();
  await page.getByTitle('Unsaved changes').waitFor();
  assert.deepEqual(JSON.parse((await copies())[0]), JSON.parse(raw));
  accept = false;
  await page.getByTitle('Close structure').click();
  await page.getByTitle('Unsaved changes').waitFor();
  assert.equal((await copies()).length, 1);
  accept = true;
  await click('Save as');
  await Promise.all([page.waitForEvent('download'), click('Save')]);
  await page.getByTitle('Unsaved changes').waitFor({ state: 'detached' });
  assert.deepEqual(await copies(), []);
  await page.getByTitle('Close structure').click();
  await welcome();

  await addAtom();
  await page.reload();
  await click('Discard');
  assert.deepEqual(await copies(), []);
  await welcome();

  // A broken copy remains available for explicit removal after recovery fails.
  await page.evaluate(() => localStorage.setItem('acoord.desktop.recovery.bad', '{'));
  await page.reload();
  await click('Recover');
  await page.getByRole('alert').waitFor();
  await welcome();
  assert.deepEqual(await copies(), ['{']);
  await click('Discard');
  assert.deepEqual(await copies(), []);

  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); };
  });
  await addAtom();
  await page.getByRole('alert').filter({ hasText: 'Storage full' }).waitFor();
  await page.getByTitle('Unsaved changes').waitFor();
  await page.getByTitle('Close structure').click();
  await welcome();
  // Exercise Tauri event dispatch without opening a real operating-system dialog.
  await page.addInitScript(() => {
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback: callback => { window.closeRequest = callback; return 1; },
      invoke: async command => {
        if (command === 'plugin:window|is_decorated') return true;
        if (command === 'confirm_discard') return window.discard;
        if (command === 'plugin:window|destroy') window.destroyed = true;
      },
    };
  });
  await page.reload();
  await welcome();
  await addAtom();
  await page.waitForFunction(() => typeof window.closeRequest === 'function');
  await page.evaluate(() => window.closeRequest({ event: 'tauri://close-requested' }));
  assert.equal((await copies()).length, 1);
  assert.equal(await page.evaluate(() => Boolean(window.destroyed)), false);
  await page.evaluate(async () => {
    window.discard = true;
    await window.closeRequest({ event: 'tauri://close-requested' });
  });
  assert.equal(await page.evaluate(() => window.destroyed), true);
  assert.deepEqual(await copies(), []);
  assert.deepEqual(errors, []);
  console.log('Desktop recovery and storage failure checks passed');
} finally {
  await browser.close();
  server.httpServer.close();
}
