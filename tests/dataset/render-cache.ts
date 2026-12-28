import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { CV } from '../../src/core/cv.ts';
import type { Quad, RgbaImage } from '../../src/core/types.ts';
import { makeSample } from './scenarios.ts';
import { decode } from './scene.ts';

const here = (p: string): URL => new URL(p, import.meta.url);
// Changing the renderer invalidates every cached photo.
const version = createHash('sha1')
  .update(['scenarios.ts', 'scene.ts', 'documents.ts', 'random.ts'].map((f) => readFileSync(here(f), 'utf8')).join())
  .digest('hex')
  .slice(0, 8);
const dir = here(`../fixtures/generated/cache-${version}/`);

/** Renders a labelled photo, or reads it back from disk when it was rendered before. */
export async function cachedSample(cv: CV, name: string, seed: number): Promise<{ image: RgbaImage; truth: Quad | null; aspect: number }> {
  mkdirSync(dir, { recursive: true });
  const jpg = new URL(`${name}-${seed}.jpg`, dir);
  const json = new URL(`${name}-${seed}.json`, dir);
  if (!existsSync(json)) {
    const s = await makeSample(cv, name, seed);
    writeFileSync(jpg, s.jpeg);
    writeFileSync(json, JSON.stringify({ truth: s.truth, aspect: s.aspect }));
  }
  return { image: await decode(readFileSync(jpg)), ...JSON.parse(readFileSync(json, 'utf8')) };
}
