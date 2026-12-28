import { beforeAll, describe, expect, it } from 'vitest';
import { loadCv, withMats, type CV } from '../../src/core/cv.ts';
import { detectDocument } from '../../src/core/detect/index.ts';
import { enhance } from '../../src/core/enhance.ts';
import { ENHANCE_MODES, type EnhanceMode, type Quad, type RgbaImage } from '../../src/core/types.ts';
import { warpDocument } from '../../src/core/warp.ts';
import { cornerError, TOLERANCE } from '../dataset/benchmark-metrics.ts';
import { cachedSample } from '../dataset/render-cache.ts';
import { ALL_MARKS, barcodeErrors, cornerMarks, readId } from '../verify-page.ts';

let cv: CV;
beforeAll(async () => void ({ cv } = await loadCv()));

const scan = (image: RgbaImage, corners: Quad, mode: EnhanceMode): RgbaImage =>
  withMats((track) => {
    const source = track(new cv.Mat(image.height, image.width, cv.CV_8UC4));
    source.data.set(image.data);
    const page = track(enhance(cv, track(warpDocument(cv, source, corners, 0)), mode));
    expect(source.data.every((v, i) => v === image.data[i])).toBe(true); // The original is untouched.
    return { data: new Uint8ClampedArray(page.data), width: page.cols, height: page.rows };
  });

// The full benchmark covers every scenario with many photos: npm run benchmark.
describe('detectDocument', () => {
  it.each(['angled-invoice', 'receipt', 'patterned', 'light-display', 'framed-page', 'white-on-white'])('finds and accepts: %s', async (name) => {
    const { image, truth } = await cachedSample(cv, name, 1);
    const found = detectDocument(cv, image);
    expect(found.accepted).toBe(true);
    expect(cornerError(found.corners!, truth!, image.width, image.height)).toBeLessThan(TOLERANCE);
  });
  it.each(['no-document', 'empty-display', 'cut-off'])('asks for review and says why: %s', async (name) => {
    const { image } = await cachedSample(cv, name, 1);
    const found = detectDocument(cv, image);
    expect(found.accepted).toBe(false);
    expect(found.issue).not.toBeNull();
  });
  it('handles a blank image', () => {
    const image = { data: new Uint8ClampedArray(400 * 300 * 4).fill(255), width: 400, height: 300 };
    expect(detectDocument(cv, image)).toMatchObject({ corners: null, accepted: false, issue: 'none-found' });
  });
});

describe('scan output', () => {
  it.each(ENHANCE_MODES)('keeps codes readable and content whole in mode: %s', async (mode) => {
    const { image, truth, aspect } = await cachedSample(cv, 'angled-invoice', 2);
    const page = scan(image, truth!, mode);
    expect(readId(page)).toBe('SMARTSCAN-angled-invoice-2');
    expect(barcodeErrors(page)).toBe(0);
    // Looser than the 3% in geometry.test.ts: these scenes shift the page after projection, like a
    // cropped photo, so the optical centre is no longer the image centre.
    expect(Math.abs(page.width / page.height / aspect - 1)).toBeLessThan(0.06);
    if (mode !== 'bw' && mode !== 'grayscale') expect(cornerMarks(page)).toEqual(ALL_MARKS);
  });

  it('evens out a cast shadow', async () => {
    const { image, truth } = await cachedSample(cv, 'shadowed', 2);
    // Spread between the bright and dark ends of the paper, measured on blank-paper brightness per tile.
    const spread = (p: RgbaImage): number => {
      const tiles: number[] = [];
      for (let ty = 1; ty < 11; ty++)
        for (let tx = 1; tx < 7; tx++) {
          let max = 0;
          for (let y = 0; y < p.height / 12; y += 3)
            for (let x = 0; x < p.width / 8; x += 3) {
              const i = ((Math.floor((ty * p.height) / 12) + y | 0) * p.width + (Math.floor((tx * p.width) / 8) + x | 0)) * 4;
              max = Math.max(max, (p.data[i]! + p.data[i + 1]! + p.data[i + 2]!) / 3);
            }
          tiles.push(max);
        }
      return Math.max(...tiles) - Math.min(...tiles);
    };
    const before = spread(scan(image, truth!, 'original'));
    expect(before).toBeGreaterThan(50);
    for (const mode of ['shadow', 'auto', 'grayscale', 'bw'] as const) expect(spread(scan(image, truth!, mode))).toBeLessThan(before / 3);
  });

  it('makes black & white strictly two-tone', async () => {
    const { image, truth } = await cachedSample(cv, 'angled-invoice', 1);
    expect(new Set(scan(image, truth!, 'bw').data)).toEqual(new Set([0, 255]));
  });
});
