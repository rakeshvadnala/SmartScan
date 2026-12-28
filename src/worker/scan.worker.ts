import { loadCv, withMats, type CV, type Mat } from '../core/cv.ts';
import { detectDocument } from '../core/detect/index.ts';
import { enhance } from '../core/enhance.ts';
import { fullFrame, outputSize } from '../core/geometry.ts';
import { warpDocument } from '../core/warp.ts';
import type { DetectionResult, EnhanceMode, Quad, RgbaImage, Rotation } from '../core/types.ts';

export interface OpenRequest {
  op: 'open';
  key: string;
  file: Blob;
}
export interface OpenResult {
  /** A browser-readable copy, only for formats such as HEIC that the browser cannot show. */
  converted: Blob | null;
  thumb: Blob;
  width: number;
  height: number;
  detection: DetectionResult;
}
export interface RenderRequest {
  op: 'render';
  key: string;
  photo: Blob;
  corners: Quad;
  rotation: Rotation;
  mode: EnhanceMode;
  /** Longest output side in pixels. Infinity keeps full resolution. */
  maxSide: number;
  quality: number;
}
export interface RenderResult {
  jpeg: Blob;
  /** Size of the page at full resolution, whatever maxSide was. */
  width: number;
  height: number;
}
export type Request = OpenRequest | RenderRequest;
/** `fatal` means the WASM heap may be damaged and the worker must be replaced. */
export type Response = { ok: true; value: OpenResult | RenderResult } | { ok: false; message: string; fatal: boolean };

/** A problem the user can act on. Anything else is treated as a crash. */
class PhotoError extends Error {}

// shortcut: photos above 24 MP are downscaled on load, raise when phones' WASM memory allows it.
const MAX_PIXELS = 24_000_000;

/** The most recent photo stays decoded, so changing modes does not decode it again. */
let cached: { key: string; mat: Mat } | null = null;

function toPixels(source: CanvasImageSource, width: number, height: number): ImageData {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) throw new PhotoError('This browser could not open a drawing surface. Close other tabs and try again.');
  // JPEG has no transparency: put transparent PNGs on white instead of black.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

async function decode(file: Blob): Promise<{ image: ImageData; native: boolean }> {
  let bitmap: ImageBitmap | null = null;
  let native = true;
  try {
    bitmap = await createImageBitmap(file); // Applies EXIF rotation.
  } catch {
    native = false;
    bitmap = await decodeHeic(file);
  }
  if (!bitmap) throw new PhotoError('This file is not a readable JPG, PNG, WEBP or HEIC photo. It may be damaged.');
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)));
  const image = toPixels(bitmap, Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  bitmap.close();
  return { image, native };
}

async function decodeHeic(file: Blob): Promise<ImageBitmap | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...bytes.subarray(4, 8)) !== 'ftyp') return null;
  const { default: libheif } = await import('libheif-js/wasm-bundle');
  const [photo, ...others] = new libheif.HeifDecoder().decode(bytes);
  if (!photo) return null;
  const pixels = new ImageData(photo.get_width(), photo.get_height());
  await new Promise<void>((resolve, reject) =>
    photo.display(pixels, (done) => (done ? resolve() : reject(new PhotoError('This HEIC photo could not be decoded.')))),
  );
  for (const p of [photo, ...others]) p.free();
  return createImageBitmap(pixels);
}

async function toJpeg(image: RgbaImage, quality: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}

const readMat = (m: Mat): RgbaImage => ({ data: new Uint8ClampedArray(m.data), width: m.cols, height: m.rows });

function keep(cv: CV, key: string, image: RgbaImage): Mat {
  cached?.mat.delete();
  cached = null;
  const mat = new cv.Mat(image.height, image.width, cv.CV_8UC4);
  mat.data.set(image.data);
  cached = { key, mat };
  return mat;
}

async function open(cv: CV, { key, file }: OpenRequest): Promise<OpenResult> {
  const { image, native } = await decode(file);
  const { width, height } = image;
  const converted = native ? null : await toJpeg(image, 0.95);
  const mat = keep(cv, key, image);
  const small = withMats((track) => readMat(track(warpDocument(cv, mat, fullFrame(width, height), 0, 480))));
  return { converted, thumb: await toJpeg(small, 0.8), width, height, detection: detectDocument(cv, image) };
}

async function render(cv: CV, r: RenderRequest): Promise<RenderResult> {
  const source = cached?.key === r.key ? cached.mat : keep(cv, r.key, (await decode(r.photo)).image);
  const page = withMats((track) => {
    const flat = track(warpDocument(cv, source, r.corners, r.rotation, r.maxSide));
    return readMat(track(enhance(cv, flat, r.mode)));
  });
  const { width, height } = outputSize(r.corners, source.cols, source.rows);
  const sideways = r.rotation % 180 !== 0;
  return { jpeg: await toJpeg(page, r.quality), width: sideways ? height : width, height: sideways ? width : height };
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  let response: Response;
  try {
    const { cv } = await loadCv();
    response = { ok: true, value: data.op === 'open' ? await open(cv, data) : await render(cv, data) };
  } catch (error) {
    const known = error instanceof PhotoError;
    console.error('[scan worker]', data.op, error);
    response = { ok: false, fatal: !known, message: known ? error.message : 'Processing stopped, most likely because this device ran out of memory. Try again, or use a smaller photo.' };
  }
  self.postMessage(response);
};
void loadCv();
