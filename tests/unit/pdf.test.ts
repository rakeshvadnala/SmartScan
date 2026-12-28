import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { buildPdf, layoutPage, PAPER_SIZES, pixelLimit, safeFilename, type PaperSize } from '../../src/core/pdf.ts';
import { renderPdf } from '../verify-page.ts';

describe('layoutPage', () => {
  const cases = (Object.keys(PAPER_SIZES) as PaperSize[]).flatMap((paper) =>
    (['portrait', 'landscape'] as const).flatMap((orientation) => [[1000, 1414], [1000, 2600], [2000, 900]].map(([w, h]) => ({ paper, orientation, w: w!, h: h! }))),
  );
  it.each(cases)('fits $w x $h on $paper $orientation: whole, centred, undistorted', ({ paper, orientation, w, h }) => {
    const l = layoutPage(w, h, { paper, orientation, marginMm: 10 });
    const margin = (10 * 72) / 25.4 - 0.01;
    expect(l.width / l.height).toBeCloseTo(w / h, 5);
    expect(l.x).toBeGreaterThanOrEqual(margin);
    expect(l.y).toBeGreaterThanOrEqual(margin);
    expect(l.x * 2 + l.width).toBeCloseTo(l.pageWidth, 5);
    expect(l.y * 2 + l.height).toBeCloseTo(l.pageHeight, 5);
    if (paper !== 'original') expect(l.pageWidth < l.pageHeight).toBe(orientation === 'portrait');
  });
  it('refuses margins that leave no room', () => expect(() => layoutPage(10, 10, { paper: 'a5', orientation: 'portrait', marginMm: 80 })).toThrow(/margins/));
  it('limits resolution only when compressing', () => {
    const l = layoutPage(4000, 5657, { paper: 'a4', orientation: 'portrait', marginMm: 0 });
    expect(pixelLimit(l, 'none')).toBe(Infinity);
    expect(pixelLimit(l, 'balanced')).toBeCloseTo(2339, -1);
  });
});

it('writes pages in order with the requested size', async () => {
  const page = (colour: string) => {
    const c = createCanvas(200, 283);
    c.getContext('2d').fillStyle = colour;
    c.getContext('2d').fillRect(0, 0, 200, 283);
    return { jpeg: new Uint8Array(c.toBuffer('image/jpeg')), layout: layoutPage(200, 283, { paper: 'a4' as const, orientation: 'portrait' as const, marginMm: 0 }) };
  };
  const pages = await renderPdf(await buildPdf([page('#f00'), page('#0f0'), page('#00f')], 'Test'), 0.5);
  expect(pages.map((p) => [Math.round(p.pointWidth), Math.round(p.pointHeight)])).toEqual([[595, 842], [595, 842], [595, 842]]);
  expect(pages.map((p) => [0, 1, 2].findIndex((k) => p.data[(p.width * (p.height >> 1) + (p.width >> 1)) * 4 + k]! > 200))).toEqual([0, 1, 2]);
});
it('refuses an empty document', async () => await expect(buildPdf([], 'x')).rejects.toThrow(/no pages/));

it.each([
  ['Invoice', 'Invoice.pdf'], ['a/b:c*?.pdf', 'a b c.pdf'], ['  ', 'Scanned documents.pdf'], ['CON', 'CON scan.pdf'],
  ['فاتورة ضريبية', 'فاتورة ضريبية.pdf'], ['report.PDF', 'report.pdf'], ['end...', 'end.pdf'],
])('safeFilename(%j) is %j', (input, output) => expect(safeFilename(input)).toBe(output));
