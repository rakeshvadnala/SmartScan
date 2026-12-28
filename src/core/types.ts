/** Shared, DOM-free types used by the core, the worker, the UI and the tests. */

export interface Point {
  x: number;
  y: number;
}

/** Document corners in the order top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];

/** Decoded pixels. Structurally compatible with the browser's ImageData. */
export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type Rotation = 0 | 90 | 180 | 270;

export const ENHANCE_MODES = ['original', 'auto', 'color', 'grayscale', 'bw', 'shadow', 'sharpen'] as const;
export type EnhanceMode = (typeof ENHANCE_MODES)[number];

/** Why a detection result was not accepted automatically. */
export type DetectionIssue =
  | 'none-found'
  | 'weak-edges'
  | 'page-continues'
  | 'touches-frame'
  | 'ambiguous'
  | 'not-paper'
  | 'odd-shape';

export interface DetectionResult {
  /** Best corners in source pixels, or null when nothing plausible was found. */
  corners: Quad | null;
  /** 0 to 1. Only results at or above ACCEPT_CONFIDENCE may be cropped without review. */
  confidence: number;
  accepted: boolean;
  issue: DetectionIssue | null;
  /** Which candidate generator produced the winning outline. */
  method: string | null;
}
