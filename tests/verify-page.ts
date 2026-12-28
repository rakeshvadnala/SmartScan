import jsQR from 'jsqr';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { RgbaImage } from '../src/core/types.ts';
import { ean13 } from './dataset/documents.ts';

/**
 * Reads the QR code that identifies a synthetic document. Null when it cannot be decoded.
 * jsQR is easily thrown by image grain, so this also tries smaller copies, which average it out.
 */
export function readId(p: RgbaImage): string | null {
  const full = createCanvas(p.width, p.height);
  full.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height), 0, 0);
  for (const scale of [1, 0.75, 0.6]) {
    const c = createCanvas(Math.round(p.width * scale), Math.round(p.height * scale));
    const context = c.getContext('2d');
    context.drawImage(full, 0, 0, c.width, c.height);
    const text = jsQR(context.getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data;
    if (text) return text;
  }
  return null;
}

/** Checks the coloured marks drawn 1.2% from each page corner. A missing one means clipping. */
export function cornerMarks(p: RgbaImage, area = { x: 0, y: 0, width: p.width, height: p.height }): Record<'tl' | 'tr' | 'br' | 'bl', boolean> {
  const s = area.width * 0.05;
  const [l, t, r, b] = [area.x, area.y, area.x + area.width - s, area.y + area.height - s];
  const has = (x0: number, y0: number, test: (r: number, g: number, b: number) => boolean): boolean => {
    let hits = 0;
    for (let y = Math.max(0, Math.round(y0)); y < y0 + s && y < p.height; y++)
      for (let x = Math.max(0, Math.round(x0)); x < x0 + s && x < p.width; x++) {
        const i = (y * p.width + x) * 4;
        if (test(p.data[i]!, p.data[i + 1]!, p.data[i + 2]!)) hits++;
      }
    // The whole mark covers about 19% of this window.
    return hits > s * s * 0.12;
  };
  return {
    tl: has(l, t, (R, G, B) => R > G + 60 && R > B + 60),
    tr: has(r, t, (R, G, B) => G > R + 40 && G > B + 25),
    br: has(r, b, (R, G, B) => B > R + 60 && B > G + 50),
    bl: has(l, b, (R, G, B) => R > G + 60 && B > G + 60),
  };
}
export const ALL_MARKS = { tl: true, tr: true, br: true, bl: true };

/** Reads the invoice's EAN-13 bars along one scan line and compares every module with the original. */
export function barcodeErrors(p: RgbaImage): number {
  const { bars } = ean13('400638133393');
  const [x0, unit] = [1100 - 1100 * 0.075 - 285, 3];
  const k = p.width / 1100;
  const y = Math.round(p.height - 170 * k);
  const luma = (x: number): number => {
    const i = (y * p.width + Math.round(x * k)) * 4;
    return p.data[i]! + p.data[i + 1]! + p.data[i + 2]!;
  };
  let best = bars.length;
  // Allow a small offset, because corners are accurate to a pixel or two.
  for (let shift = -6; shift <= 6; shift += 0.5) {
    const wrong = [...bars].filter((bit, i) => (luma(x0 + shift + (i + 0.5) * unit) < 380 ? '1' : '0') !== bit).length;
    best = Math.min(best, wrong);
  }
  return best;
}

/** Renders every page of a real PDF file. */
export async function renderPdf(bytes: Uint8Array, scale = 2): Promise<(RgbaImage & { pointWidth: number; pointHeight: number })[]> {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const pdf = await task.promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
    await page.render({ canvas: canvas as never, canvasContext: canvas.getContext('2d') as never, viewport }).promise;
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    pages.push({ data, width: canvas.width, height: canvas.height, pointWidth: viewport.width / scale, pointHeight: viewport.height / scale });
    page.cleanup();
  }
  await task.destroy();
  return pages;
}
