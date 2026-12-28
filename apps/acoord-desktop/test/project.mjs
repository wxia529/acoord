import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
const folder = await mkdtemp(join(tmpdir(), 'acoord-folder-'));
const browser = await chromium.launch({args:['--enable-unsafe-swiftshader']});
try {
  await mkdir(join(folder, 'samples'));
  const xyz = '1\nWater\nO 0 0 0\n';
  await writeFile(join(folder, 'samples', 'oxygen.xyz'), xyz);
  await server.listen();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(server.resolvedUrls.local[0]);
  await page.evaluate(async () => { window.files = await import('/src/files.ts'); });
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.evaluate(() => { window.picking = window.files.pickFolder(); }),
  ]);
  await picker.setFiles(folder);
  const result = await page.evaluate(async () => {
    const root = await window.picking;
    const entry = root.children[0].children[0];
    const initial = await window.files.recentFiles();
    const input = await window.files.readSelection(entry);
    const recent = await window.files.recentFiles();
    await window.files.readSelection(recent[0]);
    const count = (await window.files.recentFiles()).length;
    await window.files.clearRecent();
    return [root.children[0].name, initial.length, input, count, (await window.files.recentFiles()).length];
  });
  assert.deepEqual(result, ['samples', 0, { name: 'oxygen.xyz', text: xyz }, 1, 0]);
  const [folderPicker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', {name:'Open folder', exact:true}).click(),
  ]);
  await folderPicker.setFiles(folder);
  await page.locator('.project-tree summary').filter({hasText:'samples'}).click();
  await page.locator('.project-tree button').getByText('oxygen.xyz').click();
  await page.getByRole('tab', {name:'oxygen.xyz'}).waitFor();
  await page.getByTitle('Close structure').click();
  await page.locator('.project-recent button').getByText('oxygen.xyz').click();
  await page.getByRole('tab', {name:'oxygen.xyz'}).waitFor();
  await page.getByTitle('Close folder').click();
  await page.locator('.project-tree').waitFor({state:'detached'});
  await page.getByTitle('Close structure').click();
  await page.getByTitle('Clear recent files').click();
  await page.locator('.project-recent').waitFor({state:'detached'});
  console.log('Browser folder selection and recent file checks passed');
} finally {
  await browser.close();
  await server.close();
  await rm(folder, { recursive: true });
}
