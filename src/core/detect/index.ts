import { withMats, type CV } from '../cv.ts';
import { intersect, isConvexQuad, maxCornerDistance, pointInQuad, quadArea, scaleQuad } from '../geometry.ts';
import type { DetectionIssue, DetectionResult, Quad, RgbaImage } from '../types.ts';
import { angleBetween, generateCandidates, type Line } from './candidates.ts';
import { labPlanes, preparePlanes, toScaledMat } from './prepare.ts';
import { clamp01, grow, measure, printBetween, readPlanes, type Evidence, type PlaneData } from './score.ts';
import { refineQuad } from './refine.ts';

/** Results below this are never cropped automatically: the user is asked to check the corners. */
export const ACCEPT_CONFIDENCE = 0.6;

const DETECT_SIDE = 800;
const REFINE_SIDE = 1600;

interface Ranked {
  quad: Quad;
  method: string;
  evidence: Evidence;
}

/** Finds the page in a photo. Pure function of the pixels: used by the worker, tests and benchmark. */
export function detectDocument(cv: CV, image: RgbaImage): DetectionResult {
  return withMats((track) => {
    const fine = toScaledMat(cv, track, image, REFINE_SIDE);
    const coarse = track(new cv.Mat());
    const shrink = Math.min(1, DETECT_SIDE / Math.max(fine.cols, fine.rows));
    cv.resize(fine, coarse, new cv.Size(Math.round(fine.cols * shrink), Math.round(fine.rows * shrink)), 0, 0, cv.INTER_AREA);
    const planes = preparePlanes(cv, track, coarse, image.width);
    const { candidates, lines } = generateCandidates(cv, planes);
    const data = readPlanes(planes);
    const ranked: Ranked[] = candidates
      .map((c) => ({ ...c, evidence: measure(c.quad, data) }))
      .filter((c) => c.evidence.score > 0.05)
      .sort((a, b) => b.evidence.score - a.evidence.score);
    if (!ranked.length) return { corners: null, confidence: 0, accepted: false, issue: 'none-found', method: null };

    // Refine the leaders on finer planes, then measure them again on the snapped outline.
    const lab = labPlanes(cv, track, fine);
    const finePlanes = { width: fine.cols, height: fine.rows, l: lab.l.data, a: lab.a.data, b: lab.b.data };
    const up = fine.cols / coarse.cols;
    const reach = Math.round(Math.max(fine.cols, fine.rows) * 0.009);
    const leaders = distinct(ranked, lines, data).map((c) => {
      const quad = scaleQuad(refineQuad(scaleQuad(c.quad, up), finePlanes, reach), 1 / up);
      const evidence = measure(quad, data);
      return evidence.score >= c.evidence.score * 0.97 ? { ...c, quad, evidence } : c;
    });
    leaders.sort((a, b) => b.evidence.score - a.evidence.score);
    const { winner, rival } = choose(leaders, data);
    const { confidence, issue } = judge(winner, rival);
    const accepted = confidence >= ACCEPT_CONFIDENCE;
    return {
      corners: scaleQuad(winner.quad, planes.scale, image.height / planes.height),
      confidence,
      accepted,
      issue: accepted ? null : issue,
      method: winner.method,
    };
  });
}

/** The best candidate of each group of near-identical outlines, so variants of one cannot crowd out the rest. */
function distinct(ranked: Ranked[], lines: Line[], data: PlaneData): Ranked[] {
  const tolerance = Math.max(data.width, data.height) * 0.02;
  const isNew = (kept: Ranked[], c: Ranked): boolean => !kept.some((k) => maxCornerDistance(k.quad, c.quad) < tolerance);
  const kept: Ranked[] = [];
  for (const c of ranked) if (kept.length < 10 && isNew(kept, c)) kept.push(c);
  // Printed frames yield many parallel lines, so the true mix of four may never have been proposed.
  const variants = kept.slice(0, 4).flatMap((c) => substituteSides(c, lines, data));
  const result: Ranked[] = [];
  for (const c of [...variants, ...kept].sort((a, b) => b.evidence.score - a.evidence.score))
    if (result.length < 16 && isNew(result, c)) result.push(c);
  return result;
}

/**
 * Hill climb: swaps one side at a time for a detected parallel line while the evidence improves.
 * Returns every variant that looked like a complete page on the way, because the best score alone
 * does not decide between nested outlines.
 */
function substituteSides(start: Ranked, lines: Line[], data: PlaneData): Ranked[] {
  const seen: Ranked[] = [];
  const reach = Math.max(data.width, data.height) * 0.15;
  let best = start;
  for (let pass = 0; pass < 2; pass++) {
    const before = best;
    for (let i = 0; i < 4; i++) {
      const [a, b, c, d] = [0, 1, 2, 3].map((k) => best.quad[(i + k) % 4]!) as Quad;
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      for (const line of lines) {
        const gap = Math.abs((middle.x - line.p.x) * Math.sin(line.angle) - (middle.y - line.p.y) * Math.cos(line.angle));
        if (gap < 2 || gap > reach || angleBetween(angle, line.angle) > 0.12) continue;
        const p = intersect(line.p, line.q, d, a);
        const q = intersect(line.p, line.q, b, c);
        if (!p || !q) continue;
        const quad = [...best.quad] as Quad;
        quad[i] = p;
        quad[(i + 1) % 4] = q;
        if (!isConvexQuad(quad)) continue;
        const evidence = measure(quad, data);
        const variant = { quad, evidence, method: 'side-substitution' };
        if (isCompletePage(evidence)) seen.push(variant);
        if (evidence.score > best.evidence.score) best = variant;
      }
    }
    if (best === before) break;
  }
  return [best, ...seen];
}

/** Print density between two nested outlines above which the page fills the larger one. */
const CONTINUES = 0.03;

/** On every side the surface changes and no print carries on beyond. */
const isCompletePage = (e: Evidence): boolean => Math.min(...e.sides) >= 0.8 && e.apart >= 0.85 && e.complete >= 0.85 && e.ink > 0.5 && e.paper > 0.4;

/**
 * Settles nested outlines, where scores alone cannot. Whatever a larger outline adds around it is a display, a tray
 * or a table. An outline that stops at a printed bar loses, because printed paper continues past it.
 */
function choose(leaders: Ranked[], data: PlaneData): { winner: Ranked; rival: number } {
  let winner = leaders[0]!;
  const pages = leaders.filter((c) => isCompletePage(c.evidence) && c.evidence.score > 0.8 * winner.evidence.score);
  for (const c of pages) {
    const grows = quadArea(c.quad) > quadArea(winner.quad) * 1.05 && contains(c.quad, winner.quad);
    const shrinks = quadArea(c.quad) < quadArea(winner.quad) * 0.9 && contains(winner.quad, c.quad);
    if (grows && printBetween(c.quad, winner.quad, data) >= CONTINUES) winner = c;
    else if (shrinks && printBetween(winner.quad, c.quad, data) < CONTINUES) winner = c;
  }
  // Another page elsewhere in the photo makes the choice ambiguous.
  const rival = Math.max(0, ...leaders.filter((c) => !contains(c.quad, winner.quad) && !contains(winner.quad, c.quad)).map((c) => c.evidence.score / winner.evidence.score));
  return { winner, rival };
}

/** Slightly tolerant: a page may overhang the display or tray it lies on. */
const contains = (outer: Quad, inner: Quad): boolean => inner.every((p) => pointInQuad(p, grow(outer, 1.06)));

/** Turns evidence into a confidence and, when it is low, the most useful explanation. */
function judge({ evidence: e }: Ranked, rival: number): { confidence: number; issue: DetectionIssue } {
  const weakest = Math.min(...e.sides);
  const edge = clamp01((weakest - 0.5) / 0.4);
  const paper = clamp01((e.paper - 0.15) / 0.45);
  const ink = clamp01((e.ink - 0.1) / 0.4);
  const shape = clamp01((e.shape - 0.3) / 0.5);
  const clear = 1 - 0.5 * clamp01((rival - 0.9) / 0.1);
  const frame = e.touchesFrame ? 0.4 : 1;
  const apart = clamp01(e.apart / 0.5);
  const confidence = e.complete * apart * edge * paper * ink * shape * clear * frame;
  const factors: [number, DetectionIssue][] = [
    [frame, 'touches-frame'],
    [e.complete, 'page-continues'],
    [Math.min(edge, apart), 'weak-edges'],
    [Math.min(paper, ink), 'not-paper'],
    [shape, 'odd-shape'],
    [clear, 'ambiguous'],
  ];
  factors.sort((a, b) => a[0] - b[0]);
  return { confidence, issue: factors[0]![1] };
}
