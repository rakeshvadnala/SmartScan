import { withMats, type CV, type Mat } from '../cv.ts';
import { distance, intersect, isConvexQuad, orderCorners, quadArea } from '../geometry.ts';
import type { Point, Quad } from '../types.ts';
import type { Planes } from './prepare.ts';

export interface Candidate {
  quad: Quad;
  method: string;
}

/**
 * Proposes document outlines from several independent views of the photo. Generators are allowed
 * to be wrong: ranking happens later on measured evidence. To add a detector (for example an ONNX
 * segmentation model), append its outlines here.
 */
export function generateCandidates(cv: CV, planes: Planes): { candidates: Candidate[]; lines: Line[] } {
  return withMats((track) => {
    const { width: w, height: h } = planes;
    const out: Candidate[] = [];
    const long = Math.max(w, h);
    const small = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    const bigK = Math.round(long * 0.009) * 2 + 1;
    const big = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(bigK, bigK)));
    const allEdges = track(cv.Mat.zeros(h, w, cv.CV_8UC1));
    const scratch = track(new cv.Mat());

    const addEdges = (edges: Mat, method: string): void => {
      cv.bitwise_or(allEdges, edges, allEdges);
      cv.dilate(edges, scratch, small);
      collectContours(cv, scratch, method, out);
      cv.morphologyEx(edges, scratch, cv.MORPH_CLOSE, big);
      collectContours(cv, scratch, method, out);
    };
    const addMask = (mask: Mat, method: string): void => {
      cv.morphologyEx(mask, scratch, cv.MORPH_OPEN, small);
      collectContours(cv, scratch, method, out);
      cv.morphologyEx(mask, scratch, cv.MORPH_OPEN, big);
      collectContours(cv, scratch, method, out);
    };

    // 1. Canny on print-free lightness, at a normal and a sensitive setting.
    const blurred = track(new cv.Mat());
    const edges = track(new cv.Mat());
    cv.GaussianBlur(planes.paper, blurred, new cv.Size(5, 5), 0);
    for (const [low, high] of [[40, 110], [12, 32]] as const) {
      cv.Canny(blurred, edges, low, high, 3, true);
      addEdges(edges, 'canny');
    }

    // 2. Canny on lightness divided by its surroundings: finds faint white-on-white boundaries.
    const flat = track(new cv.Mat());
    // Three box passes match a Gaussian of sigma 3% of the long side, at a fraction of its cost.
    const around = Math.round(long * 0.03) * 2 + 1;
    planes.l.copyTo(scratch);
    for (let pass = 0; pass < 3; pass++) cv.blur(scratch, scratch, new cv.Size(around, around));
    cv.divide(planes.l, scratch, flat, 200);
    cv.GaussianBlur(flat, flat, new cv.Size(5, 5), 0);
    cv.Canny(flat, edges, 10, 26, 3, true);
    addEdges(edges, 'local-contrast');

    // 3. Colour edges: paper that matches the background's brightness but not its hue.
    for (const plane of [planes.a, planes.b]) {
      cv.GaussianBlur(plane, blurred, new cv.Size(5, 5), 0);
      cv.Canny(blurred, edges, 12, 32, 3, true);
      addEdges(edges, 'colour');
    }

    // 4. Region masks: adaptive and global thresholds on lightness.
    const mask = track(new cv.Mat());
    const block = Math.round(long * 0.12) * 2 + 1;
    cv.adaptiveThreshold(planes.paper, mask, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY, block, -4);
    addMask(mask, 'adaptive-threshold');
    cv.threshold(planes.paper, mask, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    addMask(mask, 'threshold');

    // 5. Colour distance from the photo's border, which is mostly background.
    borderDistance(planes, mask);
    cv.threshold(mask, mask, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    addMask(mask, 'background-model');

    // 6. Quads assembled from straight lines: survives broken outlines and covered corners.
    const lines = findLines(cv, allEdges);
    out.push(...lineQuads(cv, allEdges, lines.slice(0, 18)));
    return { candidates: dedupe(out, long * 0.008), lines };
  });
}

function collectContours(cv: CV, binary: Mat, method: string, out: Candidate[]): void {
  withMats((track) => {
    const contours = track(new cv.MatVector());
    const hierarchy = track(new cv.Mat());
    cv.findContours(binary, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    const minArea = binary.cols * binary.rows * MIN_AREA;
    for (let i = 0; i < contours.size(); i++) {
      const contour = track(contours.get(i));
      const box = cv.boundingRect(contour);
      if (box.width * box.height < minArea) continue;
      const hull = track(new cv.Mat());
      cv.convexHull(contour, hull);
      const hullArea = cv.contourArea(hull);
      if (hullArea < minArea) continue;
      const perimeter = cv.arcLength(hull, true);
      const approx = track(new cv.Mat());
      for (const eps of [0.01, 0.02, 0.035, 0.055]) {
        cv.approxPolyDP(hull, approx, eps * perimeter, true);
        const points = toPoints(approx);
        if (points.length < 4) break;
        // More than four sides usually means a clipped or curled corner: extend the longest edges.
        const quad = points.length === 4 ? points : points.length <= 8 ? extendLongestEdges(points) : null;
        if (quad && isConvexQuad(quad) && quadArea(quad) < hullArea * 1.35) out.push({ quad: orderCorners(quad), method });
        if (points.length === 4) break;
      }
    }
  });
}

const MIN_AREA = 0.04;

function toPoints(mat: Mat): Point[] {
  const d = mat.data32S;
  return Array.from({ length: mat.rows }, (_, i) => ({ x: d[i * 2]!, y: d[i * 2 + 1]! }));
}

function extendLongestEdges(points: Point[]): Point[] | null {
  const n = points.length;
  const longest = points
    .map((p, i) => ({ i, len: distance(p, points[(i + 1) % n]!) }))
    .sort((a, b) => b.len - a.len)
    .slice(0, 4)
    .sort((a, b) => a.i - b.i);
  const quad: Point[] = [];
  for (let k = 0; k < 4; k++) {
    const e = longest[k]!.i;
    const f = longest[(k + 1) % 4]!.i;
    const p = intersect(points[e]!, points[(e + 1) % n]!, points[f]!, points[(f + 1) % n]!);
    if (!p) return null;
    quad.push(p);
  }
  return quad;
}

/** Writes each pixel's colour distance from the border's median colour into `out`. */
function borderDistance(planes: Planes, out: Mat): void {
  const { width: w, height: h } = planes;
  const channels = [planes.paper.data, planes.a.data, planes.b.data] as const;
  const band = Math.max(2, Math.round(Math.max(w, h) * 0.015));
  const medians = channels.map((data) => {
    const histogram = new Uint32Array(256);
    let total = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (x >= band && x < w - band && y >= band && y < h - band) {
          x = w - band - 1;
          continue;
        }
        histogram[data[y * w + x]!]!++;
        total++;
      }
    let seen = 0;
    return histogram.findIndex((n) => (seen += n) >= total / 2);
  });
  const target = out.data;
  const [l, a, b] = channels;
  for (let i = 0; i < w * h; i++) {
    const d = Math.abs(l[i]! - medians[0]!) + 2 * Math.abs(a[i]! - medians[1]!) + 2 * Math.abs(b[i]! - medians[2]!);
    target[i] = d > 255 ? 255 : d;
  }
}

export interface Line {
  p: Point;
  q: Point;
  angle: number;
  weight: number;
}

/** Straight lines in the edge map, longest first, with collinear pieces merged. */
function findLines(cv: CV, edges: Mat): Line[] {
  return withMats((track) => {
    const long = Math.max(edges.cols, edges.rows);
    const found = track(new cv.Mat());
    cv.HoughLinesP(edges, found, 1, Math.PI / 180, 60, long * 0.12, long * 0.025);
    const segments: Line[] = [];
    const d = found.data32S;
    for (let i = 0; i < found.rows; i++) {
      const p = { x: d[i * 4]!, y: d[i * 4 + 1]! };
      const q = { x: d[i * 4 + 2]!, y: d[i * 4 + 3]! };
      segments.push({ p, q, angle: Math.atan2(q.y - p.y, q.x - p.x), weight: distance(p, q) });
    }
    segments.sort((x, y) => y.weight - x.weight);
    const lines: Line[] = [];
    for (const s of segments) {
      const twin = lines.find(
        (l) => angleBetween(l.angle, s.angle) < 0.05 && offLine(l, s.p) < long * 0.006 && offLine(l, s.q) < long * 0.006,
      );
      if (twin) twin.weight += s.weight;
      else if (lines.length < 80) lines.push({ ...s });
    }
    return lines.sort((x, y) => y.weight - x.weight);
  });
}

function lineQuads(cv: CV, edges: Mat, top: Line[]): Candidate[] {
  return withMats((track) => {
    const { cols: w, rows: h } = edges;
    const long = Math.max(w, h);

    // Distance to the nearest edge pixel gives a cheap score for each combination.
    const inverted = track(new cv.Mat());
    cv.bitwise_not(edges, inverted);
    const distances = track(new cv.Mat());
    cv.distanceTransform(inverted, distances, cv.DIST_L2, 3);
    const dist = distances.data32F;

    const pairs: [Line, Line][] = [];
    for (let i = 0; i < top.length; i++)
      for (let j = i + 1; j < top.length; j++) {
        const a = top[i]!;
        const b = top[j]!;
        if (angleBetween(a.angle, b.angle) < 0.7 && Math.max(offLine(a, b.p), offLine(a, b.q)) > long * 0.1) pairs.push([a, b]);
      }
    const scored: { quad: Quad; score: number }[] = [];
    const slack = long * 0.02;
    for (let i = 0; i < pairs.length; i++)
      for (let j = i + 1; j < pairs.length; j++) {
        const [a, b] = pairs[i]!;
        const [c, e] = pairs[j]!;
        if (angleBetween(a.angle, c.angle) < 0.7 || angleBetween(b.angle, e.angle) < 0.7) continue;
        const corners = [intersect(a.p, a.q, c.p, c.q), intersect(c.p, c.q, b.p, b.q), intersect(b.p, b.q, e.p, e.q), intersect(e.p, e.q, a.p, a.q)];
        if (corners.some((p) => !p || p.x < -slack || p.y < -slack || p.x > w + slack || p.y > h + slack)) continue;
        const quad = corners as Point[];
        if (!isConvexQuad(quad) || quadArea(quad) < w * h * MIN_AREA) continue;
        scored.push({ quad: orderCorners(quad), score: edgeCoverage(quad, dist, w, h) });
      }
    return scored
      .sort((x, y) => y.score - x.score)
      .slice(0, 60)
      .map(({ quad }) => ({ quad, method: 'lines' }));
  });
}

function edgeCoverage(q: Point[], dist: Float32Array, w: number, h: number): number {
  let worst = 1;
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!;
    const b = q[(i + 1) % 4]!;
    let hits = 0;
    for (let k = 1; k <= 24; k++) {
      const x = Math.round(a.x + ((b.x - a.x) * k) / 25);
      const y = Math.round(a.y + ((b.y - a.y) * k) / 25);
      if (x >= 0 && y >= 0 && x < w && y < h && dist[y * w + x]! < 2.5) hits++;
    }
    worst = Math.min(worst, hits / 24);
    sum += hits / 24;
  }
  return worst + sum / 4;
}

export function angleBetween(a: number, b: number): number {
  const d = Math.abs(a - b) % Math.PI;
  return Math.min(d, Math.PI - d);
}

const offLine = (l: Line, p: Point): number =>
  Math.abs((p.x - l.p.x) * Math.sin(l.angle) - (p.y - l.p.y) * Math.cos(l.angle));

function dedupe(all: Candidate[], tolerance: number): Candidate[] {
  const kept: Candidate[] = [];
  for (const c of all)
    if (!kept.some((k) => k.quad.every((p, i) => Math.abs(p.x - c.quad[i]!.x) < tolerance && Math.abs(p.y - c.quad[i]!.y) < tolerance)))
      kept.push(c);
  return kept;
}
