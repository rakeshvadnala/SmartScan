import type { Point, Quad, Rotation } from './types.ts';

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

export function quadArea(q: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i]!;
    const b = q[(i + 1) % q.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/**
 * Orders four points clockwise on screen, starting at the top-left. Sorting by angle around the
 * centroid stays correct near 45 degrees, where the usual x+y / x-y trick picks one point twice.
 */
export function orderCorners(points: readonly Point[]): Quad {
  const cx = points.reduce((s, p) => s + p.x, 0) / 4;
  const cy = points.reduce((s, p) => s + p.y, 0) / 4;
  const ring = [...points].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  // The top edge is the one whose midpoint direction is closest to straight up.
  let start = 0;
  let best = -Infinity;
  for (let i = 0; i < 4; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % 4]!;
    const mx = (a.x + b.x) / 2 - cx;
    const my = (a.y + b.y) / 2 - cy;
    const up = -my / (Math.hypot(mx, my) || 1);
    if (up > best) {
      best = up;
      start = i;
    }
  }
  return [0, 1, 2, 3].map((i) => ring[(start + i) % 4]!) as Quad;
}

/** True when the four points form a strictly convex, non-self-intersecting quadrilateral. */
export function isConvexQuad(q: readonly Point[]): boolean {
  if (q.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!;
    const b = q[(i + 1) % 4]!;
    const c = q[(i + 2) % 4]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    if (sign !== 0 && Math.sign(cross) !== sign) return false;
    sign = Math.sign(cross);
  }
  return true;
}

/** Interior angles in degrees, in corner order. */
export function interiorAngles(q: Quad): number[] {
  return q.map((p, i) => {
    const a = q[(i + 3) % 4]!;
    const b = q[(i + 1) % 4]!;
    const dot = (a.x - p.x) * (b.x - p.x) + (a.y - p.y) * (b.y - p.y);
    const len = distance(a, p) * distance(b, p) || 1;
    return (Math.acos(Math.max(-1, Math.min(1, dot / len))) * 180) / Math.PI;
  });
}

export function pointInQuad(p: Point, q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!;
    const b = q[(i + 1) % 4]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross === 0) continue;
    if (sign !== 0 && Math.sign(cross) !== sign) return false;
    sign = Math.sign(cross);
  }
  return true;
}

export const maxCornerDistance = (a: Quad, b: Quad): number =>
  Math.max(...a.map((p, i) => distance(p, b[i]!)));

/** Intersection of two infinite lines, each given by two points. Null when parallel. */
export function intersect(a1: Point, a2: Point, b1: Point, b2: Point): Point | null {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const det = dax * dby - day * dbx;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / det;
  return { x: a1.x + t * dax, y: a1.y + t * day };
}

/**
 * Recovers the true width/height ratio of a flat rectangle from its perspective image
 * (Zhang & He, "Whiteboard scanning and image enhancement"). Averaging edge lengths alone would
 * squash a page that was photographed at an angle.
 *
 * Assumes the principal point is the image centre. Falls back to edge lengths when the view is
 * close to head-on or when the implied focal length is impossible for a phone (cropped photos).
 */
export function estimateAspect(q: Quad, imageWidth: number, imageHeight: number): number {
  const [tl, tr, br, bl] = q;
  const edgeRatio = (distance(tl, tr) + distance(bl, br)) / (distance(tl, bl) + distance(tr, br));

  const u0 = imageWidth / 2;
  const v0 = imageHeight / 2;
  type V3 = [number, number, number];
  const v = (p: Point): V3 => [p.x - u0, p.y - v0, 1];
  const cross = (a: V3, b: V3): V3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const m1 = v(tl);
  const m2 = v(tr);
  const m3 = v(bl);
  const m4 = v(br);
  const c14 = cross(m1, m4);
  const k2 = dot(c14, m3) / dot(cross(m2, m4), m3);
  const k3 = dot(c14, m2) / dot(cross(m3, m4), m2);
  const n2: V3 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 - 1];
  const n3: V3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 - 1];

  const longSide = Math.max(imageWidth, imageHeight);
  if (Math.abs(n2[2]) < 0.02 || Math.abs(n3[2]) < 0.02) {
    // One pair of edges is parallel, so the focal length is unobservable: assume a typical phone.
    return ratioFor(n2, n3, longSide * 0.8) ?? edgeRatio;
  }
  const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  const f = Math.sqrt(f2);
  const plausible = Number.isFinite(f) && f > longSide * 0.45 && f < longSide * 4;
  return ratioFor(n2, n3, plausible ? f : longSide * 0.8) ?? edgeRatio;

  function ratioFor(a: V3, b: V3, focal: number): number | null {
    const w = Math.hypot(a[0] / focal, a[1] / focal, a[2]);
    const h = Math.hypot(b[0] / focal, b[1] / focal, b[2]);
    const ratio = w / h;
    // A result far from the visible edges means the estimate is unstable.
    return Number.isFinite(ratio) && ratio / edgeRatio < 2 && ratio / edgeRatio > 0.5 ? ratio : null;
  }
}

/** Output pixel size that keeps the document's proportions and the photo's resolution. */
export function outputSize(
  q: Quad,
  imageWidth: number,
  imageHeight: number,
  maxSide = Infinity,
): { width: number; height: number } {
  const aspect = estimateAspect(q, imageWidth, imageHeight);
  const [tl, tr, br, bl] = q;
  const w = Math.max(distance(tl, tr), distance(bl, br));
  const h = Math.max(distance(tl, bl), distance(tr, br));
  // Grow whichever side is too short, so neither direction loses resolution.
  let width = Math.max(w, h * aspect);
  let height = width / aspect;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  width *= scale;
  height *= scale;
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

export const rotateBy = (rotation: Rotation, delta: 90 | -90): Rotation =>
  (((rotation + delta) % 360) + 360) % 360 as Rotation;

export const fullFrame = (width: number, height: number): Quad => [
  { x: 0, y: 0 },
  { x: width, y: 0 },
  { x: width, y: height },
  { x: 0, y: height },
];

export const scaleQuad = (q: Quad, sx: number, sy = sx): Quad =>
  q.map((p) => ({ x: p.x * sx, y: p.y * sy })) as Quad;
