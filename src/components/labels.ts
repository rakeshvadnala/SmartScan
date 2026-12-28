import type { DetectionIssue, EnhanceMode } from '../core/types.ts';
import { needsReview, type Page } from '../state/store.ts';

export const MODE_LABELS: Record<EnhanceMode, { name: string; hint: string }> = {
  auto: { name: 'Auto enhance', hint: 'Even light, clear print' },
  original: { name: 'Original', hint: 'Straightened only' },
  color: { name: 'Document color', hint: 'Natural colors, softer light' },
  grayscale: { name: 'Grayscale', hint: 'No color, even light' },
  bw: { name: 'Black & white', hint: 'Highest contrast' },
  shadow: { name: 'Shadow removal', hint: 'For strong shadows' },
  sharpen: { name: 'Sharpen', hint: 'Crisper edges' },
};

export const ISSUE_TEXT: Record<DetectionIssue, string> = {
  'none-found': 'No page outline was found in this photo.',
  'weak-edges': 'One edge of the page is too faint to be sure about.',
  'page-continues': 'The page may continue past the outline, for example under another sheet or beyond a printed frame.',
  'touches-frame': 'The page seems to run out of the photo.',
  ambiguous: 'More than one possible page was found.',
  'not-paper': 'The outline found does not look like a printed page.',
  'odd-shape': 'The outline found is an unusual shape for a page.',
};

export type Tone = 'ok' | 'warn' | 'bad' | 'busy';

export function pageStatus(p: Page): { tone: Tone; text: string } {
  if (p.error) return { tone: 'bad', text: 'Failed' };
  if (p.busy) return { tone: 'busy', text: p.width ? 'Processing' : 'Finding page' };
  if (needsReview(p)) return { tone: 'warn', text: 'Check corners' };
  return { tone: 'ok', text: { auto: 'Page detected', manual: 'Cropped by you', full: 'Full photo' }[p.cropBy!] };
}

export const TONE_CLASS: Record<Tone, string> = {
  ok: 'text-ok',
  warn: 'text-warn bg-warn-bg',
  bad: 'text-bad bg-bad-bg',
  busy: 'text-muted',
};
