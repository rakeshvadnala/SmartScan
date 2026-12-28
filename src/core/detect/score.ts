import { distance, interiorAngles, pointInQuad, quadArea } from '../geometry.ts';
import type { Point, Quad } from '../types.ts';
import type { Planes } from './prepare.ts';

/** Measured evidence for one outline. Every field is 0..1 unless noted. */
export interface Evidence {
  /** Share of each side with paper just inside it and a real step to whatever is outside. */
  sides: [number, number, number, number];
  /** The surface beyond every side differs from the page. Low for boxes printed on a page. */
  apart: number;
  /** Low when the page's paper colour returns past a side: that side is a printed bar or frame. */
  complete: number;
  /** Looks like paper: bright and close to neutral. */
  paper: number;
  /** Print density, saturating at a normal page. */
  ink: number;
  /** Plausible corner angles and proportions. */
  shape: number;
  /** Share of the frame covered. */
  area: number;
  /** A side runs along the photo's border, so the page is probably cut off. */
  touchesFrame: boolean;
  score: number;
}

/** Typed views of the planes. Mat.data builds a new view per access, so take them once. */
export interface PlaneData {
  width: number;
  height: number;
  l: Uint8Array;
  a: Uint8Array;
  b: Uint8Array;
  paper: Uint8Array;
  ink: Uint8Array;
}

export const readPlanes = (p: Planes): PlaneData => ({
  width: p.width,
  height: p.height,
  l: p.l.data,
  a: p.a.data,
  b: p.b.data,
  paper: p.paper.data,
  ink: p.ink.data,
});

const SAMPLES = 40;
const MIN_STEP = 3.2;
const SAME_PAPER = 7;
export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export function measure(q: Quad, d: PlaneData): Evidence {
  const { width: w, height: h } = d;
  const area = quadArea(q) / (w * h);
  const page = interior(q, d);
  const { paper, ink } = page;
  const measured = q.map((p, i) => measureSide(p, q[(i + 1) % 4]!, d, page));
  const sides = measured.map((m) => m.support) as Evidence['sides'];
  const apart = clamp01((Math.min(...measured.map((m) => m.contrast)) - 1.5) / 4);
  const complete = 1 - clamp01((Math.max(...measured.map((m) => m.resumes)) - 0.12) / 0.3);
  const shape = shapeScore(q);
  const m = Math.max(w, h) * 0.006;
  const touchesFrame = q.some((p, i) => {
    const n = q[(i + 1) % 4]!;
    return (p.x < m && n.x < m) || (p.y < m && n.y < m) || (p.x > w - 1 - m && n.x > w - 1 - m) || (p.y > h - 1 - m && n.y > h - 1 - m);
  });
  const edge = 0.6 * Math.min(...sides) + 0.1 * (sides[0] + sides[1] + sides[2] + sides[3]);
  const score = edge * (0.35 + 0.65 * paper) * (0.5 + 0.5 * ink) * shape * (0.4 + 0.6 * apart) * (0.4 + 0.6 * complete) * (0.95 + 0.05 * Math.sqrt(area));
  return { sides, apart, complete, paper, ink, shape, area, touchesFrame, score };
}

interface SideEvidence {
  support: number;
  contrast: number;
  resumes: number;
}

/**
 * Samples along one side. `support` is the share of samples with page-coloured paper just inside
 * and a step to the outside. `contrast` is the typical difference further out, print removed.
 * `resumes` is the share of samples where the page's own paper colour returns further out.
 */
function measureSide(p: Point, q: Point, d: PlaneData, page: Interior): SideEvidence {
  const { width: w, height: h } = d;
  const len = distance(p, q);
  if (len < 8) return { support: 0, contrast: 0, resumes: 0 };
  // Corners are clockwise, so this normal points into the page.
  const nx = -(q.y - p.y) / len;
  const ny = (q.x - p.x) / len;
  const far = Math.max(w, h) * 0.022;
  const contrasts: number[] = [];
  let resumed = 0;
  let hits = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const t = 0.03 + (0.94 * (i + 0.5)) / SAMPLES;
    const x = p.x + (q.x - p.x) * t;
    const y = p.y + (q.y - p.y) * t;
    let best = 0;
    for (let shift = -2; shift <= 2; shift++) {
      let l = 0;
      let a = 0;
      let b = 0;
      let ok = true;
      for (let k = 2; k <= 5; k++) {
        const ix = Math.round(x + nx * (shift + k));
        const iy = Math.round(y + ny * (shift + k));
        const ox = Math.round(x + nx * (shift - k));
        const oy = Math.round(y + ny * (shift - k));
        if (ix < 0 || iy < 0 || ix >= w || iy >= h || ox < 0 || oy < 0 || ox >= w || oy >= h) {
          ok = false;
          break;
        }
        const n = iy * w + ix;
        const o = oy * w + ox;
        l += d.l[n]! - d.l[o]!;
        a += d.a[n]! - d.a[o]!;
        b += d.b[n]! - d.b[o]!;
      }
      if (ok) best = Math.max(best, (Math.abs(l) + 1.5 * (Math.abs(a) + Math.abs(b))) / 4);
    }
    const near = pixel(x + nx * 5, y + ny * 5);
    const deep = pixel(x + nx * far, y + ny * far);
    // The outside must differ from the paper at every distance. Blank paper just past a printed
    // frame gives it away, even when the real edge follows a few pixels later.
    let contrast = Infinity;
    for (const r of [6, 9, 13, far]) {
      const beyond = pixel(x - nx * r, y - ny * r);
      if (beyond >= 0 && near >= 0 && deep >= 0) contrast = Math.min(contrast, difference(near, beyond), difference(deep, beyond), fromPaper(beyond));
    }
    contrasts.push(contrast === Infinity ? 0 : contrast);
    for (let r = 6; r <= far * 3 && deep >= 0; r += 2) {
      const n = pixel(x - nx * r, y - ny * r);
      if (n >= 0 && Math.min(fromPaper(n), difference(deep, n)) < SAME_PAPER) {
        resumed++;
        break;
      }
    }
    const isPage = near >= 0 && deep >= 0 && isPageColour(near) && Math.abs(d.paper[near]! - d.paper[deep]!) < 32;
    if (best >= MIN_STEP && isPage) hits++;
  }
  return { support: hits / SAMPLES, contrast: median(contrasts), resumes: resumed / SAMPLES };

  /** Hue must match. Lightness may drop, because part of the page can be in shadow. */
  function isPageColour(n: number): boolean {
    return Math.abs(d.a[n]! - page.a) + Math.abs(d.b[n]! - page.b) < 14 && d.paper[n]! > page.lightness * 0.34;
  }
  /** Distance from typical paper: catches a side that follows a dark printed bar. */
  function fromPaper(n: number): number {
    return Math.abs(d.paper[n]! - page.lightness) + 1.5 * (Math.abs(d.a[n]! - page.a) + Math.abs(d.b[n]! - page.b));
  }
  function pixel(x: number, y: number): number {
    const ix = Math.round(x);
    const iy = Math.round(y);
    return ix < 0 || iy < 0 || ix >= w || iy >= h ? -1 : iy * w + ix;
  }
  function difference(m: number, n: number): number {
    return Math.abs(d.paper[m]! - d.paper[n]!) + 1.5 * (Math.abs(d.a[m]! - d.a[n]!) + Math.abs(d.b[m]! - d.b[n]!));
  }
}

interface Interior {
  paper: number;
  ink: number;
  /** Typical lightness and colour of the paper. */
  lightness: number;
  a: number;
  b: number;
}

/** Samples a grid inside the outline, mapped bilinearly so it follows the perspective roughly. */
function interior(q: Quad, d: PlaneData): Interior {
  const { width: w, height: h } = d;
  const lightness: number[] = [];
  const as: number[] = [];
  const bs: number[] = [];
  let chroma = 0;
  let printed = 0;
  let count = 0;
  const N = 40;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const u = 0.04 + (0.92 * i) / (N - 1);
      const v = 0.04 + (0.92 * j) / (N - 1);
      const x = Math.round((q[0].x * (1 - u) + q[1].x * u) * (1 - v) + (q[3].x * (1 - u) + q[2].x * u) * v);
      const y = Math.round((q[0].y * (1 - u) + q[1].y * u) * (1 - v) + (q[3].y * (1 - u) + q[2].y * u) * v);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const n = y * w + x;
      lightness.push(d.paper[n]!);
      as.push(d.a[n]!);
      bs.push(d.b[n]!);
      chroma += Math.abs(d.a[n]! - 128) + Math.abs(d.b[n]! - 128);
      if (d.ink[n]! > 0.12 * d.paper[n]! + 6) printed++;
      count++;
    }
  if (count === 0) return { paper: 0, ink: 0, lightness: 0, a: 128, b: 128 };
  // The upper quartile ignores a cast shadow over part of the page.
  const typical = Uint8Array.from(lightness).sort()[Math.floor(count * 0.75)]!;
  const bright = clamp01((typical - 95) / 70);
  const neutral = 1 - clamp01((chroma / count - 16) / 24);
  return { paper: bright * neutral, ink: clamp01(printed / count / 0.03), lightness: typical, a: median(as), b: median(bs) };
}

const median = (v: number[]): number => Float32Array.from(v).sort()[v.length >> 1]!;

function shapeScore(q: Quad): number {
  const worst = Math.max(...interiorAngles(q).map((a) => Math.abs(a - 90)));
  const [top, right, bottom, left] = q.map((p, i) => distance(p, q[(i + 1) % 4]!)) as [number, number, number, number];
  const balance = Math.min(top / bottom, bottom / top, left / right, right / left);
  const ratio = (top + bottom) / (left + right);
  const longness = Math.max(ratio, 1 / ratio);
  return (1 - clamp01((worst - 25) / 30)) * clamp01((balance - 0.35) / 0.25) * (1 - clamp01((longness - 4) / 3));
}

/**
 * Print on page-coloured ground in the area an outer outline adds around an inner one, 0..1.
 * High when the inner outline stops at a printed bar or a shadow and the page carries on past it.
 */
export function printBetween(outer: Quad, inner: Quad, d: PlaneData): number {
  const page = interior(inner, d);
  const hole = grow(inner, 1.03);
  let printed = 0;
  let count = 0;
  const N = 100;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const u = 0.02 + (0.96 * i) / (N - 1);
      const v = 0.02 + (0.96 * j) / (N - 1);
      const x = Math.round((outer[0].x * (1 - u) + outer[1].x * u) * (1 - v) + (outer[3].x * (1 - u) + outer[2].x * u) * v);
      const y = Math.round((outer[0].y * (1 - u) + outer[1].y * u) * (1 - v) + (outer[3].y * (1 - u) + outer[2].y * u) * v);
      if (x < 0 || y < 0 || x >= d.width || y >= d.height || pointInQuad({ x, y }, hole)) continue;
      const n = y * d.width + x;
      count++;
      const pageColour = Math.abs(d.a[n]! - page.a) + Math.abs(d.b[n]! - page.b) < 14 && d.paper[n]! > page.lightness * 0.34;
      if (pageColour && d.ink[n]! > 0.12 * d.paper[n]! + 6) printed++;
    }
  return count < 30 ? 0 : printed / count;
}

export function grow(q: Quad, factor: number): Quad {
  const cx = q.reduce((s, p) => s + p.x, 0) / 4;
  const cy = q.reduce((s, p) => s + p.y, 0) / 4;
  return q.map((p) => ({ x: cx + (p.x - cx) * factor, y: cy + (p.y - cy) * factor })) as Quad;
}
