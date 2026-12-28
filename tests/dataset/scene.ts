import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { withMats, type CV } from '../../src/core/cv.ts';
import type { Point, Quad, RgbaImage } from '../../src/core/types.ts';
import type { Random } from './random.ts';

/**
 * Synthetic phone-photo renderer. A flat page is placed in 3D, seen through a pinhole camera, and
 * composited with cast shadows, uneven light, lens vignetting, blur, sensor noise and JPEG loss.
 * It shares no code with the detector beyond the matrix helper, so the ground truth is independent.
 */
export type Field = (x: number, y: number) => number;
export type Rgb = [number, number, number];

/** Smooth value noise in the range -1..1. */
export function noiseField(r: Random, cellX: number, cellY: number, w: number, h: number): Field {
  const nx = Math.ceil(w / cellX) + 2;
  const ny = Math.ceil(h / cellY) + 2;
  const grid = Float32Array.from({ length: nx * ny }, () => r.range(-1, 1));
  return (x, y) => {
    const gx = Math.max(0, x / cellX);
    const gy = Math.max(0, y / cellY);
    const ix = Math.min(nx - 2, Math.floor(gx));
    const iy = Math.min(ny - 2, Math.floor(gy));
    const fx = gx - ix;
    const fy = gy - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const i = iy * nx + ix;
    return (grid[i]! * (1 - sx) + grid[i + 1]! * sx) * (1 - sy) + (grid[i + nx]! * (1 - sx) + grid[i + nx + 1]! * sx) * sy;
  };
}

export interface Pose {
  /** Tilt away from the camera, degrees. */
  pitch: number;
  yaw: number;
  /** In-plane rotation, degrees. */
  roll: number;
  /** Page size relative to the frame's fitting size. */
  fill: number;
  offset: Point;
}

/** Projects a page of the given aspect ratio through a phone-like camera. */
export function projectPage(aspect: number, pose: Pose, w: number, h: number): Quad {
  const f = Math.max(w, h) * 0.85;
  const rad = Math.PI / 180;
  const [sp, cp, sy, cy, sr, cr] = [
    Math.sin(pose.pitch * rad), Math.cos(pose.pitch * rad),
    Math.sin(pose.yaw * rad), Math.cos(pose.yaw * rad),
    Math.sin(pose.roll * rad), Math.cos(pose.roll * rad),
  ];
  const bw = Math.abs(aspect * cr) + Math.abs(sr);
  const bh = Math.abs(aspect * sr) + Math.abs(cr);
  const size = Math.min(w / bw, h / bh) * pose.fill;
  const hw = (aspect * size) / 2;
  const hh = size / 2;
  return ([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] as const).map(([px, py]) => {
    const x1 = px * cr - py * sr;
    const y1 = px * sr + py * cr;
    const y2 = y1 * cp;
    const z2 = y1 * sp;
    const x3 = x1 * cy + z2 * sy;
    const z3 = -x1 * sy + z2 * cy;
    const s = f / (f - z3);
    return { x: x3 * s + w / 2 + pose.offset.x * w, y: y2 * s + h / 2 + pose.offset.y * h };
  }) as Quad;
}

export interface Sheet {
  canvas: Canvas;
  corners: Quad;
  /** Strength of the contact shadow around the sheet, 0..1. */
  shadow: number;
  /** Amplitude of crease shading, in grey levels. */
  creases?: number;
  /** Edge wobble in pixels, for crumpled paper. */
  wobble?: number;
}

export interface SceneSpec {
  width: number;
  height: number;
  background: (x: number, y: number) => Rgb;
  /** Bottom to top. */
  sheets: Sheet[];
  /** Multiplies the final light level at each pixel. */
  light: Field;
  blur: number;
  noise: number;
  jpegQuality: number;
}

export async function renderScene(cv: CV, spec: SceneSpec, r: Random): Promise<{ image: RgbaImage; jpeg: Buffer }> {
  const { width: w, height: h } = spec;
  const buffer = new Float32Array(w * h * 3);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = spec.background(x, y);
      buffer[i++] = c[0];
      buffer[i++] = c[1];
      buffer[i++] = c[2];
    }

  for (const sheet of spec.sheets) compositeSheet(cv, buffer, sheet, w, h, r);

  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const out = ctx.createImageData(w, h);
  withMats((track) => {
    const scene = track(new cv.Mat(h, w, cv.CV_32FC3));
    // Each access to a Mat's data property builds a new view, so read it once outside loops.
    const lit = scene.data32F;
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const l = spec.light(x, y);
        for (let k = 0; k < 3; k++, i++) lit[i] = buffer[i]! * l;
      }
    if (spec.blur > 0) cv.GaussianBlur(scene, scene, new cv.Size(0, 0), spec.blur);
    const s = scene.data32F;
    for (let p = 0, i = 0; p < w * h; p++) {
      const luma = (r.next() + r.next() + r.next() - 1.5) * 2 * spec.noise;
      for (let k = 0; k < 3; k++, i++) out.data[p * 4 + k] = s[i]! + luma + (r.next() - 0.5) * spec.noise;
      out.data[p * 4 + 3] = 255;
    }
  });
  ctx.putImageData(out, 0, 0);
  const jpeg = await canvas.encode('jpeg', spec.jpegQuality);
  return { image: await decode(jpeg), jpeg };
}

export async function decode(bytes: Buffer): Promise<RgbaImage> {
  const img = await loadImage(bytes);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return { data: ctx.getImageData(0, 0, img.width, img.height).data, width: img.width, height: img.height };
}

function compositeSheet(cv: CV, buffer: Float32Array, sheet: Sheet, w: number, h: number, r: Random): void {
  withMats((track) => {
    const { width: sw, height: sh } = sheet.canvas;
    const src = track(new cv.Mat(sh, sw, cv.CV_8UC4));
    src.data.set(sheet.canvas.getContext('2d').getImageData(0, 0, sw, sh).data);
    const flat = (q: readonly Point[]): number[] => q.flatMap((p) => [p.x, p.y]);
    const from = track(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, sw, 0, sw, sh, 0, sh]));
    const to = track(cv.matFromArray(4, 1, cv.CV_32FC2, flat(sheet.corners)));
    const H = track(cv.getPerspectiveTransform(from, to));
    const warped = track(new cv.Mat());
    // Pre-blur when shrinking so fine print does not alias.
    const shrink = sw / Math.max(1, Math.hypot(sheet.corners[1].x - sheet.corners[0].x, sheet.corners[1].y - sheet.corners[0].y));
    if (shrink > 1.3) cv.GaussianBlur(src, src, new cv.Size(0, 0), shrink * 0.35);
    cv.warpPerspective(src, warped, H, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));

    if (sheet.wobble) {
      const nx = noiseField(r, w / 9, h / 9, w, h);
      const ny = noiseField(r, w / 9, h / 9, w, h);
      const mapX = track(new cv.Mat(h, w, cv.CV_32FC1));
      const mapY = track(new cv.Mat(h, w, cv.CV_32FC1));
      const mx = mapX.data32F;
      const my = mapY.data32F;
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++) {
          mx[i] = x + nx(x, y) * sheet.wobble;
          my[i] = y + ny(x, y) * sheet.wobble;
        }
      const moved = track(new cv.Mat());
      cv.remap(warped, moved, mapX, mapY, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
      moved.copyTo(warped);
    }

    const channels = track(new cv.MatVector());
    cv.split(warped, channels);
    const alpha = track(channels.get(3));
    const tight = track(new cv.Mat());
    const wide = track(new cv.Mat());
    const scale = Math.max(w, h) / 1600;
    cv.GaussianBlur(alpha, tight, new cv.Size(0, 0), 3 * scale);
    cv.GaussianBlur(alpha, wide, new cv.Size(0, 0), 14 * scale);
    const angle = r.range(0, Math.PI * 2);
    const dx = Math.round(Math.cos(angle) * 5 * scale);
    const dy = Math.round(Math.sin(angle) * 5 * scale);
    const page = warped.data;
    const near = tight.data;
    const far = wide.data;
    const crease = sheet.creases ? creaseField(r, w, h) : null;
    for (let y = 0, p = 0; y < h; y++)
      for (let x = 0; x < w; x++, p++) {
        const a = page[p * 4 + 3]! / 255;
        const sx = Math.min(w - 1, Math.max(0, x - dx));
        const sy = Math.min(h - 1, Math.max(0, y - dy));
        const q = sy * w + sx;
        const shade = 1 - sheet.shadow * ((near[q]! / 255) * 0.6 + (far[q]! / 255) * 0.4);
        const bump = crease ? crease(x, y) * sheet.creases! : 0;
        for (let k = 0; k < 3; k++) {
          const i = p * 3 + k;
          // warped is premultiplied by the zero border, so add the background's share.
          buffer[i] = a > 0 ? (page[p * 4 + k]! + bump * a) + buffer[i]! * shade * (1 - a) : buffer[i]! * shade;
        }
      }
  });
}

/** Sharp-sided ridges like folded or crumpled paper. */
function creaseField(r: Random, w: number, h: number): Field {
  const facets = Array.from({ length: 7 }, () => {
    const a = r.range(0, Math.PI);
    return { nx: Math.cos(a), ny: Math.sin(a), d: r.range(-0.4, 0.4) * Math.max(w, h), s: r.sign() };
  });
  const reach = Math.max(w, h) * 0.05;
  return (x, y) => {
    let v = 0;
    for (const f of facets) {
      const t = (x - w / 2) * f.nx + (y - h / 2) * f.ny - f.d;
      if (Math.abs(t) < reach) v += Math.sign(t) * f.s * (1 - Math.abs(t) / reach);
    }
    return Math.max(-1.5, Math.min(1.5, v));
  };
}
