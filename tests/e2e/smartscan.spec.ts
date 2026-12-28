import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ALL_MARKS, cornerMarks, readId } from '../verify-page.ts';
import { addPhotos, exportAndRender, labels, openTab, photo, thumbs } from './helpers.ts';

test.beforeEach(async ({ page, baseURL }) => {
  // Any request to another origin would break the promise that photos stay on the device.
  page.on('request', (r) => {
    if (!/^(blob|data):/.test(r.url())) expect(new URL(r.url()).origin).toBe(new URL(baseURL!).origin);
  });
  page.on('pageerror', (e) => { throw e; });
  page.on('dialog', (d) => void d.accept());
  await page.goto('./');
});

test('scans, reorders, removes and exports a correct PDF', async ({ page }) => {
  await addPhotos(page, ['angled-invoice', 'receipt', 'dark-background', 'patterned'].map(photo));
  await expect(thumbs(page).getByText('Page detected')).toHaveCount(4);
  await openTab(page, 'All pages');
  await page.getByRole('button', { name: 'Move page 4 earlier' }).click(); // invoice, receipt, patterned, dark
  await page.getByRole('button', { name: 'Remove page 2' }).click(); // invoice, patterned, dark
  await expect(thumbs(page)).toHaveCount(3);
  // Drag the first page past the last one: patterned, dark, invoice.
  const grip = (await page.getByRole('button', { name: 'Move page 1', exact: true }).boundingBox())!;
  const last = (await thumbs(page).nth(2).boundingBox())!;
  await page.mouse.move(grip.x + 10, grip.y + 10);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width / 2, last.y + last.height - 30, { steps: 12 });
  await page.mouse.up();
  await expect(thumbs(page).nth(2).getByRole('button', { name: /Open page 3, angled-invoice/ })).toBeVisible();

  await openTab(page, 'Export');
  await page.getByLabel('File name').fill('March: invoices');
  const { filename, pages } = await exportAndRender(page);
  expect(filename).toBe('March invoices.pdf');
  expect(pages.map(readId)).toEqual(['patterned', 'dark-background', 'angled-invoice'].map((n) => labels[n]!.id));
  for (const p of pages) {
    expect([Math.round(p.pointWidth), Math.round(p.pointHeight)]).toEqual([595, 842]);
    expect(cornerMarks(p, contentArea(p))).toEqual(ALL_MARKS);
  }
});

/** Bounding box of everything that is not the PDF's own white margin. */
function contentArea(p: { data: Uint8ClampedArray; width: number; height: number }) {
  let [x0, y0, x1, y1] = [p.width, p.height, 0, 0];
  for (let y = 0; y < p.height; y++)
    for (let x = 0; x < p.width; x++) {
      const i = (y * p.width + x) * 4;
      if (Math.min(p.data[i]!, p.data[i + 1]!, p.data[i + 2]!) < 200) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

test('blocks export until an uncertain page is cropped by hand', async ({ page }) => {
  await addPhotos(page, photo('cut-off'));
  await expect(page.getByRole('alert')).toContainText('Check the corners');
  await expect(page.getByTestId('scan')).toHaveCount(0); // No silent crop.
  await openTab(page, 'Export');
  await expect(page.getByRole('button', { name: /^Create PDF/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Open page 1' }).click();

  await page.getByRole('button', { name: 'Set corners' }).click();
  const editor = page.getByRole('dialog', { name: 'Adjust corners' });
  await expect(editor.getByAltText('Straightened result')).toBeVisible();
  const corner = editor.locator('[data-corner="0"]');
  const before = (await corner.boundingBox())!;
  const x = before.x + before.width / 2, y = before.y + before.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 25, { steps: 5 });
  await page.mouse.up();
  const after = (await corner.boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(30, -1);
  expect(after.y - before.y).toBeCloseTo(25, -1);
  await corner.press('Shift+ArrowRight');
  expect((await corner.boundingBox())!.x).toBeGreaterThan(after.x);

  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('alert')).toContainText('Check the corners'); // Cancel changes nothing.
  await page.getByRole('button', { name: 'Set corners' }).click();
  await editor.getByRole('button', { name: 'Zoom in' }).click();
  await expect(editor.getByText('150%')).toBeVisible();
  await editor.getByRole('button', { name: 'Rotate right' }).click();
  await editor.getByRole('button', { name: 'Reset' }).click();
  await editor.getByRole('button', { name: 'Apply crop' }).click();
  await expect(thumbs(page).getByText('Cropped by you')).toBeVisible();
  await openTab(page, 'Export');
  expect((await exportAndRender(page, 1)).pages).toHaveLength(1);
});

test('reads PNG, WEBP, HEIC and EXIF-rotated JPEG, and explains bad files', async ({ page }) => {
  const jpeg = readFileSync(photo('angled-invoice'));
  const convert = (type: string) =>
    page.evaluate(async ([b64, mime]) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bitmap.width, bitmap.height);
      c.getContext('2d')!.drawImage(bitmap, 0, 0);
      return [...new Uint8Array(await (await c.convertToBlob({ type: mime! })).arrayBuffer())];
    }, [jpeg.toString('base64'), type]).then((bytes) => Buffer.from(bytes));
  // Minimal EXIF block that only says "rotate 90 degrees clockwise to display".
  const exif = Buffer.from('ffe1002245786966000049492a000800000001001201030001000000060000000000000000'.slice(0, 72), 'hex');
  await addPhotos(page, [
    { name: 'a.png', mimeType: 'image/png', buffer: await convert('image/png') },
    { name: 'b.webp', mimeType: 'image/webp', buffer: await convert('image/webp') },
    { name: 'c.HEIC', mimeType: '', buffer: readFileSync('tests/fixtures/invoice.heic') },
    { name: 'd.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]) },
    { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a photo') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') },
  ]);
  await expect(page.getByText('Skipped notes.txt')).toBeVisible();
  await expect(thumbs(page)).toHaveCount(5);
  await expect(thumbs(page).getByText('Page detected')).toHaveCount(4);
  await thumbs(page).nth(4).getByRole('button', { name: /Open page 5/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'not a readable' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await openTab(page, 'Export');
  await page.getByLabel('Paper size').selectOption('original');
  const { pages } = await exportAndRender(page, 300 / 72); // Original size stores 300 dpi.
  expect(pages.map(readId)).toEqual(Array(4).fill(labels['angled-invoice']!.id));
  // The rotated photo must come out sideways once, not twice and not ignored.
  expect(pages.map((p) => p.width > p.height)).toEqual([false, false, false, true]);
});

test('applies every look, rotates, compares and replaces', async ({ page }) => {
  await addPhotos(page, photo('angled-invoice'));
  const scan = page.getByTestId('scan');
  await expect(scan).toBeVisible();
  const seen = new Set([await scan.getAttribute('src')]);
  for (const name of ['Original', 'Document color', 'Grayscale', 'Black & white', 'Shadow removal', 'Sharpen']) {
    await page.getByRole('radio', { name }).check();
    await expect.poll(async () => seen.has(await scan.getAttribute('src'))).toBe(false);
    seen.add(await scan.getAttribute('src'));
  }
  const shape = () => scan.evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth > i.naturalHeight));
  expect(await shape()).toBe(false);
  await page.getByRole('button', { name: 'Rotate right' }).click();
  await expect.poll(shape).toBe(true);
  await page.getByLabel('Compare with photo').check();
  await expect(page.getByAltText('Original photo of page 1')).toBeVisible();
  await page.locator('input[type=file]:not([multiple])').setInputFiles(photo('receipt'));
  await expect(thumbs(page).getByRole('button', { name: /receipt\.jpg, Page detected/ })).toBeVisible();
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(page.getByText('Drop photos here')).toBeVisible();
});

test('works offline after the first visit', async ({ page, context }) => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await addPhotos(page, [photo('receipt'), 'tests/fixtures/invoice.heic']);
  await expect(thumbs(page).getByText('Page detected')).toHaveCount(2);
  await openTab(page, 'Export');
  await page.getByLabel('Orientation').selectOption('landscape');
  await page.getByLabel('Paper size').selectOption('a3');
  const { pages } = await exportAndRender(page);
  expect(pages.map(readId)).toEqual([labels.receipt!.id, labels['angled-invoice']!.id]);
  expect(pages.map((p) => [Math.round(p.pointWidth), Math.round(p.pointHeight)])).toEqual([[1191, 842], [1191, 842]]);
});

test('fits small screens without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await addPhotos(page, photo('receipt'));
  await expect(page.getByTestId('scan')).toBeVisible();
  for (const tab of ['All pages', 'Export', 'Edit']) {
    await openTab(page, tab);
    expect(await overflow()).toBeLessThanOrEqual(0);
  }
});

