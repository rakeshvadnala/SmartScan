import { withMats, type CV, type Mat } from './cv.ts';
import type { EnhanceMode } from './types.ts';

const WHITE = 246;

/**
 * Applies an enhancement mode to a straightened RGBA page and returns a new RGBA Mat, which the
 * caller must delete. The input is never changed.
 */
export function enhance(cv: CV, page: Mat, mode: EnhanceMode): Mat {
  if (mode === 'original') return page.clone();
  return withMats((track) => {
    const rgb = track(new cv.Mat());
    cv.cvtColor(page, rgb, cv.COLOR_RGBA2RGB);
    const grey = track(new cv.Mat());
    cv.cvtColor(rgb, grey, cv.COLOR_RGB2GRAY);
    const out = new cv.Mat();
    try {
      switch (mode) {
        case 'auto':
          // One gain for all three channels keeps hues, so logos and stamps do not shift colour.
          flatten(cv, rgb, [paperLevel(cv, track, grey, 1)]);
          rgb.convertTo(rgb, -1, 1.18, -36);
          sharpen(cv, rgb, 0.35);
          break;
        case 'color':
          flatten(cv, rgb, [paperLevel(cv, track, grey, 0.55)]);
          break;
        case 'shadow': {
          // Per-channel gain also removes the colour cast that shadows carry.
          const channels = track(new cv.MatVector());
          cv.split(rgb, channels);
          flatten(cv, rgb, [0, 1, 2].map((i) => paperLevel(cv, track, track(channels.get(i)), 1)));
          break;
        }
        case 'sharpen':
          sharpen(cv, rgb, 1);
          break;
        case 'grayscale':
          cv.divide(grey, paperLevel(cv, track, grey, 1), grey, WHITE);
          grey.convertTo(grey, -1, 1.15, -30);
          cv.cvtColor(grey, out, cv.COLOR_GRAY2RGBA);
          return out;
        case 'bw': {
          cv.divide(grey, paperLevel(cv, track, grey, 1), grey, WHITE);
          sharpen(cv, grey, 0.6);
          // Otsu adapts to faint print. The clamp stops blank pages from turning into speckle.
          const scratch = track(new cv.Mat());
          const otsu = cv.threshold(grey, scratch, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
          cv.threshold(grey, grey, Math.max(130, Math.min(195, otsu)), 255, cv.THRESH_BINARY);
          cv.cvtColor(grey, out, cv.COLOR_GRAY2RGBA);
          return out;
        }
      }
      cv.cvtColor(rgb, out, cv.COLOR_RGB2RGBA);
      return out;
    } catch (error) {
      out.delete();
      throw error;
    }
  });
}

type Track = <M extends { delete(): void }>(m: M) => M;

/**
 * Estimates how bright blank paper is at every pixel. Print is removed by dilating at medium
 * resolution (fills the gaps in barcodes) and closing at low resolution (removes logos and bars).
 * `strength` below 1 corrects only part of the unevenness.
 */
function paperLevel(cv: CV, track: Track, plane: Mat, strength: number): Mat {
  const long = Math.max(plane.cols, plane.rows);
  const at = (side: number): InstanceType<CV['Size']> => {
    const s = Math.min(1, side / long);
    return new cv.Size(Math.max(1, Math.round(plane.cols * s)), Math.max(1, Math.round(plane.rows * s)));
  };
  const level = track(new cv.Mat());
  cv.resize(plane, level, at(1200), 0, 0, cv.INTER_AREA);
  const fine = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)));
  cv.dilate(level, level, fine);
  cv.resize(level, level, at(400), 0, 0, cv.INTER_AREA);
  const wide = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(35, 35)));
  cv.morphologyEx(level, level, cv.MORPH_CLOSE, wide);
  cv.GaussianBlur(level, level, new cv.Size(0, 0), 5);

  // Limit the gain relative to the brightest paper, so large dark artwork stays dark.
  const values = level.data;
  const brightest = Uint8Array.from(values).sort()[Math.floor(values.length * 0.95)]!;
  const floor = Math.max(24, brightest * 0.3);
  for (let i = 0; i < values.length; i++) {
    const v = Math.max(floor, values[i]!);
    values[i] = Math.round(WHITE * (v / WHITE) ** strength);
  }
  cv.resize(level, level, new cv.Size(plane.cols, plane.rows), 0, 0, cv.INTER_LINEAR);
  return level;
}

/** Divides the image by its paper level: one shared level, or one per channel. */
function flatten(cv: CV, rgb: Mat, levels: Mat[]): void {
  withMats((track) => {
    const channels = track(new cv.MatVector());
    cv.split(rgb, channels);
    const result = track(new cv.MatVector());
    for (let i = 0; i < 3; i++) {
      const channel = track(channels.get(i));
      cv.divide(channel, levels[i] ?? levels[0]!, channel, WHITE);
      result.push_back(channel);
    }
    cv.merge(result, rgb);
  });
}

/**
 * Sharpens print in place, with a radius that follows the page size. The detail it adds is the
 * difference of two blurs, not image minus blur, because that would also boost camera grain.
 */
function sharpen(cv: CV, image: Mat, amount: number): void {
  withMats((track) => {
    const radius = Math.max(0.8, Math.max(image.cols, image.rows) / 1800);
    const [fine, soft, detail] = [track(new cv.Mat()), track(new cv.Mat()), track(new cv.Mat())];
    cv.GaussianBlur(image, fine, new cv.Size(0, 0), radius);
    cv.GaussianBlur(image, soft, new cv.Size(0, 0), 2 * radius);
    cv.subtract(fine, soft, detail, track(new cv.Mat()), cv.CV_16S);
    cv.addWeighted(image, 1, detail, amount, 0, image, cv.CV_8U);
  });
}
