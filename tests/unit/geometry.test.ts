import { describe, expect, it } from 'vitest';
import { estimateAspect, fullFrame, isConvexQuad, orderCorners, outputSize, rotateBy } from '../../src/core/geometry.ts';
import type { Quad } from '../../src/core/types.ts';
import { projectPage } from '../dataset/scene.ts';

const [W, H] = [3000, 4000];
const pose = (pitch: number, yaw: number, roll: number) => ({ pitch, yaw, roll, fill: 0.7, offset: { x: 0, y: 0 } });

describe('estimateAspect', () => {
  it.each([[0, 0, 0], [30, 0, 0], [0, 30, 0], [28, 22, 15], [-35, 10, -40]])('recovers A4 at pitch %i, yaw %i, roll %i', (p, y, r) => {
    const quad = projectPage(210 / 297, pose(p, y, r), W, H);
    expect(estimateAspect(quad, W, H)).toBeCloseTo(210 / 297, 1);
    expect(Math.abs(estimateAspect(quad, W, H) / (210 / 297) - 1)).toBeLessThan(0.03);
  });
  it('is exact for a flat rectangle', () => expect(estimateAspect(fullFrame(200, 100), 200, 100)).toBeCloseTo(2, 5));
});

describe('orderCorners', () => {
  it('orders shuffled corners from the top-left, clockwise', () => {
    const q = [{ x: 90, y: 95 }, { x: 10, y: 5 }, { x: 5, y: 90 }, { x: 95, y: 10 }];
    expect(orderCorners(q)).toEqual([q[1], q[3], q[0], q[2]]);
  });
  it.each([40, 45, 50, 135])('keeps four different points at %i degrees', (roll) => {
    const q = orderCorners(projectPage(0.7, pose(0, 0, roll), W, H));
    expect(new Set(q).size).toBe(4);
    expect(isConvexQuad(q)).toBe(true);
  });
});

it('rejects crossed and collapsed corners', () => {
  const [a, b, c, d] = fullFrame(10, 10);
  expect(isConvexQuad([a, c, b, d])).toBe(false);
  expect(isConvexQuad([a, b, b, d])).toBe(false);
});
it('limits the output without changing proportions', () => {
  const q: Quad = fullFrame(3000, 4000);
  expect(outputSize(q, W, H)).toEqual({ width: 3000, height: 4000 });
  expect(outputSize(q, W, H, 1000)).toEqual({ width: 750, height: 1000 });
});
it('wraps rotation both ways', () => {
  expect(rotateBy(270, 90)).toBe(0);
  expect(rotateBy(0, -90)).toBe(270);
});
