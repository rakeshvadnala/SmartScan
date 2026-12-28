import { distance, intersect, isConvexQuad, maxCornerDistance } from '../geometry.ts';
import type { Point, Quad } from '../types.ts';

export interface RefinePlanes {
  width: number;
  height: number;
  l: Uint8Array;
  a: Uint8Array;
  b: Uint8Array;
}

/**
 * Snaps each side to the strongest nearby step, then fits a robust line and intersects neighbours.
 * Works at higher resolution than detection, so corners land within a pixel or two.
 */
export function refineQuad(q: Quad, d: RefinePlanes, reach: number): Quad {
  const lines = q.map((p, i) => fitSide(p, q[(i + 1) % 4]!, d, reach));
  const refined = q.map((_, i) => {
    const before = lines[(i + 3) % 4]!;
    const after = lines[i]!;
    return intersect(before[0], before[1], after[0], after[1]);
  });
  if (refined.some((p) => !p)) return q;
  const result = refined as Quad;
  return isConvexQuad(result) && maxCornerDistance(result, q) < reach * 3 ? result : q;
}

function fitSide(p: Point, q: Point, d: RefinePlanes, reach: number): [Point, Point] {
  const len = distance(p, q);
  const nx = -(q.y - p.y) / len;
  const ny = (q.x - p.x) / len;
  const samples: { t: number; o: number }[] = [];
  const count = Math.max(24, Math.min(90, Math.round(len / 8)));
  for (let i = 0; i < count; i++) {
    const t = 0.03 + (0.94 * i) / (count - 1);
    const x = p.x + (q.x - p.x) * t;
    const y = p.y + (q.y - p.y) * t;
    let best = 0;
    let offset = 0;
    for (let s = -reach; s <= reach; s++) {
      const step = stepAt(d, x + nx * s, y + ny * s, nx, ny) * (1 - (0.3 * Math.abs(s)) / reach);
      if (step > best) {
        best = step;
        offset = s;
      }
    }
    if (best >= 3) samples.push({ t: t * len, o: offset });
  }
  if (samples.length < count * 0.3) return [p, q];

  // Exhaustive pairwise RANSAC over a thinned set, then least squares on the inliers.
  const tolerance = Math.max(1.5, reach * 0.15);
  let inliers: typeof samples = [];
  const stride = Math.max(1, Math.floor(samples.length / 24));
  for (let i = 0; i < samples.length; i += stride)
    for (let j = i + stride; j < samples.length; j += stride) {
      const a = samples[i]!;
      const b = samples[j]!;
      if (b.t - a.t < len * 0.25) continue;
      const slope = (b.o - a.o) / (b.t - a.t);
      const fit = samples.filter((s) => Math.abs(a.o + slope * (s.t - a.t) - s.o) <= tolerance);
      if (fit.length > inliers.length) inliers = fit;
    }
  if (inliers.length < samples.length * 0.35 || inliers.length < 6) return [p, q];
  const mt = inliers.reduce((s, v) => s + v.t, 0) / inliers.length;
  const mo = inliers.reduce((s, v) => s + v.o, 0) / inliers.length;
  const slope = inliers.reduce((s, v) => s + (v.t - mt) * (v.o - mo), 0) / (inliers.reduce((s, v) => s + (v.t - mt) ** 2, 0) || 1);
  const at = (t: number): Point => {
    const o = mo + slope * (t - mt);
    return { x: p.x + ((q.x - p.x) * t) / len + nx * o, y: p.y + ((q.y - p.y) * t) / len + ny * o };
  };
  return [at(0), at(len)];
}

function stepAt(d: RefinePlanes, x: number, y: number, nx: number, ny: number): number {
  let l = 0;
  let a = 0;
  let b = 0;
  for (let k = 1; k <= 4; k++) {
    const ix = Math.round(x + nx * (k - 0.5));
    const iy = Math.round(y + ny * (k - 0.5));
    const ox = Math.round(x - nx * (k - 0.5));
    const oy = Math.round(y - ny * (k - 0.5));
    if (ix < 0 || iy < 0 || ox < 0 || oy < 0 || ix >= d.width || ox >= d.width || iy >= d.height || oy >= d.height) return 0;
    const n = iy * d.width + ix;
    const o = oy * d.width + ox;
    l += d.l[n]! - d.l[o]!;
    a += d.a[n]! - d.a[o]!;
    b += d.b[n]! - d.b[o]!;
  }
  return (Math.abs(l) + 1.5 * (Math.abs(a) + Math.abs(b))) / 4;
}
