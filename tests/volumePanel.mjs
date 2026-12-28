// Run after building Desktop and compiling the VSIX. The webview bridge is
// simulated, but both clients run the shipped panel and computation workers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await preview({ root: 'apps/acoord-desktop', preview: { host: '127.0.0.1', port: 0 } });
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
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    page.setDefaultTimeout(12000);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    if (desktop) {
      await page.goto(server.resolvedUrls.local[0]);
      await page.getByRole('menuitem', { name: 'Analyze' }).click();
      await page.getByText('Volume explorer').click();
      await page
        .locator('dialog #file')
        .setInputFiles({ name: 'CHGCAR', buffer: field, mimeType: 'text/plain' });
    } else {
      await page.setContent('<style>body{margin:0;height:100vh}</style>');
      await page.exposeFunction('sendVolume', (request) => {
        if (request.command === 'pickGrid') {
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
        window.acquireVsCodeApi = () => ({ postMessage: window.sendVolume });
      });
      await page.addScriptTag({
        content: await readFile('apps/vscode-acoord/out/webview/volume.js', 'utf8'),
      });
      await page.locator('#open').click();
    }
    const panel = desktop ? page.locator('dialog') : page.locator('body');
    const wait = (pattern) => panel.locator('footer').filter({ hasText: pattern }).waitFor();
    await wait(/2 surfaces/);
    await panel.locator('#negative').uncheck();
    await wait(/1 surfaces/);
    await panel.locator('#negative').check();
    await wait(/2 surfaces/);
    await panel.locator('#view').selectOption('volume');
    await wait(/Volume ·/);
    await panel.locator('#view').selectOption('slice');
    await wait(/contours/);
    await panel.locator('#view').selectOption('average');
    await wait(/4 samples/);
    await panel.locator('#view').selectOption('surface');
    await wait(/2 surfaces/);
    if (desktop) await panel.locator('#close').click();
    await page.close();
    console.log(desktop ? 'Desktop passed' : 'VS Code webview + host worker passed');
  }
  assert.deepEqual(errors, []);
} finally {
  await worker.terminate();
  await browser.close();
  server.httpServer.close();
}
