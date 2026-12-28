import { maxCornerDistance } from '../../src/core/geometry.ts';
import type { Point, Quad } from '../../src/core/types.ts';

/** A result is correct when its worst corner is within this share of the photo's diagonal. */
export const TOLERANCE = 0.015;

/** Worst corner error as a share of the diagonal. The starting corner does not matter. */
export function cornerError(found: Quad, truth: Quad, w: number, h: number): number {
  const spin = (k: number): Quad => [0, 1, 2, 3].map((i): Point => found[(i + k) % 4]!) as Quad;
  return Math.min(...[0, 1, 2, 3].map((k) => maxCornerDistance(spin(k), truth))) / Math.hypot(w, h);
}
