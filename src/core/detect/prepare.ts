import type { CV, Mat } from '../cv.ts';
import type { RgbaImage } from '../types.ts';

/** Downscaled planes shared by all detection stages. All values are 8-bit. */
export interface Planes {
  width: number;
  height: number;
  /** Source pixels per plane pixel. */
  scale: number;
  /** Lightness and the two CIELAB colour axes, lightly denoised. */
  l: Mat;
  a: Mat;
  b: Mat;
  /** Lightness with dark print removed, so text and table rules stop producing edges. */
  paper: Mat;
  /** How much darker each pixel is than the paper around it. High on print. */
  ink: Mat;
}

type Track = <M extends { delete(): void }>(m: M) => M;

/** Copies an image into a new Mat, downscaled so its longest side is at most `maxSide`. */
export function toScaledMat(cv: CV, track: Track, image: RgbaImage, maxSide: number): Mat {
  const full = track(new cv.Mat(image.height, image.width, cv.CV_8UC4));
  full.data.set(image.data);
  const scale = maxSide / Math.max(image.width, image.height);
  if (scale >= 1) return full;
  const small = track(new cv.Mat());
  cv.resize(full, small, new cv.Size(Math.round(image.width * scale), Math.round(image.height * scale)), 0, 0, cv.INTER_AREA);
  return small;
}

/** Lightness and the two colour axes, lightly denoised. */
export function labPlanes(cv: CV, track: Track, source: Mat): { l: Mat; a: Mat; b: Mat } {
  const rgb = track(new cv.Mat());
  cv.cvtColor(source, rgb, cv.COLOR_RGBA2RGB);
  const lab = track(new cv.Mat());
  cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
  const planes = track(new cv.MatVector());
  cv.split(lab, planes);
  const [l, a, b] = [0, 1, 2].map((i) => {
    const plane = track(planes.get(i));
    cv.medianBlur(plane, plane, 5);
    return plane;
  }) as [Mat, Mat, Mat];
  return { l, a, b };
}

export function preparePlanes(cv: CV, track: Track, source: Mat, imageWidth: number): Planes {
  const { l, a, b } = labPlanes(cv, track, source);
  const longSide = Math.max(source.cols, source.rows);
  const k = Math.max(3, Math.round(longSide * 0.011)) * 2 + 1;
  const kernel = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(k, k)));
  const paper = track(new cv.Mat());
  cv.morphologyEx(l, paper, cv.MORPH_CLOSE, kernel);

  // Ink uses the un-blurred lightness: the median filter would erase fine print.
  const grey = track(new cv.Mat());
  cv.cvtColor(source, grey, cv.COLOR_RGBA2GRAY);
  const ink = track(new cv.Mat());
  cv.morphologyEx(grey, ink, cv.MORPH_BLACKHAT, kernel);
  return { width: source.cols, height: source.rows, scale: imageWidth / source.cols, l, a, b, paper, ink };
}
