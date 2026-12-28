import assert from 'node:assert/strict';
export const cubic = 'Mirror test\n1\n5 0 0\n0 5 0\n0 0 5\nO\n1\nDirect\n0 0 0\n';

/** Exercise a translated oxygen image in either real client bundle. */
export async function exerciseImages(page, canvas, checkSelection, name) {
  const style = page.getByLabel('Viewport style', { exact: true }).first();
  const count = (n) =>
    page
      .locator('.acoord-pointer')
      .getByText(n + ' sites', { exact: true })
      .waitFor();
  assert.equal(await style.inputValue(), 'classic');
  await style.selectOption('vesta');
  await count(8);
  await page.getByLabel('Viewport boundary').selectOption('closed');
  await page.waitForTimeout(400);
  const box = await canvas.boundingBox();
  const mouse = page.mouse;
  const capture = async () => {
    const png = await canvas.screenshot();
    return page.evaluate(
      async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
        let red = 0,
          gold = 0,
          x = 0,
          y = 0;
        for (let i = 0; i < rgba.length; i += 4) {
          const a = (i / 4) % c.width,
            b = Math.floor(i / 4 / c.width);
          if (rgba[i] > 110 && rgba[i + 1] < 80 && rgba[i + 2] < 80) {
            if (a > x) {
              x = a;
              y = b;
            }
            red++;
          }
          if (rgba[i] > 120 && rgba[i + 1] > 95 && rgba[i + 2] < 105 && rgba[i + 1] > rgba[i] * 0.65) gold++;
        }
        return { red, gold, x, y };
      },
      'data:image/png;base64,' + png.toString('base64'),
    );
  };
  if (process.env.SNAPSHOT_DIR)
    await page.screenshot({ path: process.env.SNAPSHOT_DIR + '/' + name + '-images.png' });
  const before = await capture();
  console.log('before', before, box);
  assert.ok(before.red > 300);
  const x = box.x + before.x - 7,
    y = box.y + before.y;
  await mouse.move(x, y);
  await page
    .locator('.acoord-pointer')
    .getByText(/#1 · image/)
    .waitFor();
  await mouse.click(x, y);
  await page.waitForTimeout(300);
  await checkSelection();
  const selected = await capture();
  console.log('selected', selected);
  assert.ok(selected.gold > 300 && selected.red < before.red / 4, 'all images should highlight');
  await mouse.move(box.x + 4, box.y + 4);
  await mouse.down();
  await mouse.move(box.x + box.width - 6, box.y + box.height - 6, { steps: 6 });
  await mouse.up();
  await page.waitForTimeout(300);
  await checkSelection();
  const drag = async (cancel) => {
    await page.keyboard.down('Alt');
    await page.keyboard.down('Shift');
    await mouse.move(x, y);
    await mouse.down({ button: 'right' });
    await mouse.move(x - 34, y + 14, { steps: 6 });
    await page.waitForTimeout(300);
    if (cancel) await page.keyboard.press('Escape');
    await mouse.up({ button: 'right' });
    await page.keyboard.up('Alt');
    await page.keyboard.up('Shift');
    await page.waitForTimeout(300);
  };
  await drag(true);
  await count(8);
  await drag(false);
  await page.waitForTimeout(300);
  assert.equal(await style.inputValue(), 'vesta');
}
