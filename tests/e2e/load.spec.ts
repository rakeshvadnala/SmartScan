import { readFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { expect, test } from '@playwright/test';
import { readId } from '../verify-page.ts';
import { addPhotos, exportAndRender, labels, openTab, photo, thumbs } from './helpers.ts';

test('handles 50 pages in order', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('./');
  const names = ['receipt', 'dark-background', 'rotated', 'low-resolution', 'large-invoice'];
  const order = Array.from({ length: 50 }, (_, i) => names[i % 5]!);
  await addPhotos(page, order.map((n, i) => ({ name: `${i}-${n}.jpg`, mimeType: 'image/jpeg', buffer: readFileSync(photo(n)) })));
  await expect(thumbs(page).getByText('Page detected')).toHaveCount(50, { timeout: 200_000 });
  await openTab(page, 'Export');
  const { pages } = await exportAndRender(page);
  expect(pages).toHaveLength(50);
  // The low-resolution page's code is too small to decode, so compare only the others.
  const ids = pages.map(readId);
  order.forEach((n, i) => n !== 'low-resolution' && expect(ids[i]).toBe(labels[n]!.id));
});

test('handles a 48 megapixel photo', async ({ page }) => {
  const small = await loadImage(photo('angled-invoice'));
  const c = createCanvas(6000, 8000);
  c.getContext('2d').drawImage(small, 0, 0, 6000, 8000);
  await page.goto('./');
  await addPhotos(page, { name: 'big.jpg', mimeType: 'image/jpeg', buffer: c.toBuffer('image/jpeg', 85) });
  await expect(thumbs(page).getByText('Page detected')).toBeVisible({ timeout: 60_000 });
  await openTab(page, 'Export');
  await page.getByLabel('Compression').selectOption('none');
  const { pages } = await exportAndRender(page);
  expect(pages.map(readId)).toEqual([labels['angled-invoice']!.id]);
});
