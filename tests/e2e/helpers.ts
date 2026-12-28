import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { renderPdf } from '../verify-page.ts';

export const photo = (name: string): string => `tests/fixtures/generated/${name}.jpg`;
export const labels = JSON.parse(readFileSync('tests/fixtures/generated/labels.json', 'utf8')) as Record<string, { id: string }>;
export const addPhotos = (page: Page, files: Parameters<ReturnType<Page['locator']>['setInputFiles']>[0]): Promise<void> =>
  page.locator('input[type=file][multiple]').first().setInputFiles(files);
export const thumbs = (page: Page) => page.getByRole('list', { name: 'Pages' }).getByRole('listitem');
export const openTab = (page: Page, name: string): Promise<void> => page.getByRole('navigation').getByRole('button', { name }).click();

/** Creates the PDF through the interface, downloads it and renders the downloaded file. */
export async function exportAndRender(page: Page, scale = 2) {
  await page.getByRole('button', { name: /^Create PDF/ }).click();
  await expect(page.getByRole('heading', { name: 'Your PDF is ready' })).toBeVisible({ timeout: 100_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download PDF' }).click()]);
  const bytes = readFileSync(await download.path());
  return { filename: download.suggestedFilename(), bytes, pages: await renderPdf(bytes, scale) };
}
