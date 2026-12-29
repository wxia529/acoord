// Run after building Desktop and compiling the VSIX. The webview bridge is
// simulated, but both clients run the shipped panel and computation workers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({
  root: 'apps/acoord-desktop',
  preview: { host: '127.0.0.1', port: 0 },
});
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--enable-unsafe-swiftshader'],
});
const worker = new Worker(new URL('../apps/vscode-acoord/out/volumeWorker.js', import.meta.url));
const field = Buffer.from(
  'H\n1\n4 0 0\n0 4 0\n0 0 4\nH\n1\nDirect\n0.5 0.5 0.5\n\n4 4 4\n' +
    Array.from({ length: 64 }, (_, i) => (i === 20 ? 64 : i === 42 ? -64 : 0)).join(' ') +
    '\n',
);
const errors = [];
try {
  for (const desktop of [true, false]) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 850 },
    });
    page.setDefaultTimeout(12000);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    if (desktop) {
      await page.goto(server.resolvedUrls.local[0]);
      await page.getByRole('menuitem', { name: 'Analyze' }).click();
      await page.getByText('Volume explorer').click();
      await page.locator('dialog #file').setInputFiles({
        name: 'CHGCAR',
        buffer: field,
        mimeType: 'text/plain',
      });
    } else {
      await page.setContent('<style>body{margin:0;height:100vh}</style>');
      await page.exposeFunction('sendVolume', (request) => {
        if (request.command === 'pickGrid' || request.command === 'gridMounted') {
          worker.postMessage({
            command: 'openGrid',
            second: request.second,
            name: 'CHGCAR',
            data: new Uint8Array(field).buffer,
          });
        } else worker.postMessage(request);
      });
      worker.on('message', (response) => {
        const message = JSON.parse(
          JSON.stringify(response, (_, v) =>
            ArrayBuffer.isView(v) ? { type: v.constructor.name, samples: Array.from(v) } : v,
          ),
        );
        void page.evaluate((m) => {
          const data = JSON.parse(JSON.stringify(m), (_, v) =>
            v?.samples ? new window[v.type](v.samples) : v,
          );
          window.postMessage(data, '*');
        }, message);
      });
      await page.evaluate(() => {
        document.body.dataset.field = '1';
        window.acquireVsCodeApi = () => ({ postMessage: window.sendVolume });
      });
      await page.addScriptTag({
        content: await readFile('apps/vscode-acoord/out/webview/volume.js', 'utf8'),
      });
      assert.ok(await page.locator('#open').isHidden());
    }
    const panel = desktop ? page.locator('dialog') : page.locator('body');
    const wait = (pattern) => panel.locator('footer').filter({ hasText: pattern }).waitFor();
    await wait(/2 surfaces/);
    await panel.locator('#along-b').click();
    await panel.locator('#settings').click();
    assert.ok(await panel.locator('aside').isHidden());
    await panel.locator('#settings').click();
    await panel.locator('#negative').uncheck();
    await wait(/1 surfaces/);
    await panel.locator('#negative').check();
    await wait(/2 surfaces/);
    await panel.locator('#level').fill('0');
    await wait(/Showing previous result/);
    assert.ok(await panel.locator('#png').isDisabled());
    assert.ok(await panel.locator('#scene').isVisible());
    await panel.locator('#view').selectOption('average');
    await wait(/4 samples/);
    await panel.locator('#level').evaluate((input) => {
      input.value = '0.1';
    });
    await panel.locator('#view').selectOption('volume');
    await wait(/Volume ·/);
    await panel.locator('#view').selectOption('slice');
    await wait(/contours/);
    await panel.locator('#view').selectOption('average');
    await wait(/4 samples/);
    await panel.locator('#view').selectOption('surface');
    await wait(/2 surfaces/);
    await panel.locator('#negative').uncheck();
    await wait(/1 surfaces/);
    await panel.locator('#apply').click();
    await panel.locator('#negative').check();
    await wait(/2 surfaces/);
    await panel.locator('#revert').click();
    await wait(/1 surfaces/);
    if (desktop) {
      await panel.locator('#close').click();
      await page.evaluate((data) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([data], 'CHGCAR'));
        transfer.items.add(new File(['1\n','first'.repeat(220000),'\nH 0 0 0\n1\nnext\nH 1 0 0\n'], 'traj.xyz'));
        document
          .querySelector('main')
          .dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
      }, field.toString());
      const playback = page.getByRole('toolbar', { name: 'Trajectory' });
      await playback.locator('input').press('End');
      await playback.filter({ hasText: '2 / 2' }).waitFor();
      assert.equal(await page.locator('.tab.active em').count(),0);
      await page.getByRole('tab', { name: 'CHGCAR' }).click();
      const direct = page.locator('[id^="field-"]');
      await direct
        .locator('footer')
        .filter({ hasText: /2 surfaces/ })
        .waitFor();
      await direct.locator('#second').evaluate((el, data) => {
        const files = new DataTransfer();
        files.items.add(new File([data], 'CHGCAR.B'));
        el.dispatchEvent(new DragEvent('drop', { bubbles: true, composed: true, dataTransfer: files }));
      }, field.toString());
      await direct.locator('#infoB').filter({hasText:'CHGCAR.B'}).waitFor();
      await direct.locator('#operation').selectOption('add');
      await direct.locator('#format').selectOption('xyz');
      const [xyz] = await Promise.all([page.waitForEvent('download'), direct.locator('#export').click()]);
      assert.match(await readFile(await xyz.path(),'utf8'), /H 2 2 2/);
      await direct.locator('#close').click();
      await playback.filter({ hasText: '2 / 2' }).waitFor();
    }
    await page.close();
    console.log(desktop ? 'Desktop passed' : 'VS Code webview + host worker passed');
  }
  assert.deepEqual(errors, []);
} finally {
  await worker.terminate();
  await browser.close();
  server.httpServer.close();
}
