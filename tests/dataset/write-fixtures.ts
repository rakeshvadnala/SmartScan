/** Writes one JPEG per scenario plus its true corners: node tests/dataset/write-fixtures.ts [seed] */
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadCv } from '../../src/core/cv.ts';
import { makeSample, SCENARIOS } from './scenarios.ts';

const seed = Number(process.argv[2] ?? 1);
const dir = new URL('../fixtures/generated/', import.meta.url);
mkdirSync(dir, { recursive: true });
const { cv } = await loadCv();
const labels: Record<string, unknown> = {};
for (const { name, group } of SCENARIOS) {
  const s = await makeSample(cv, name, seed);
  writeFileSync(new URL(`${name}.jpg`, dir), s.jpeg);
  labels[name] = { group, id: s.id, aspect: s.aspect, corners: s.truth, width: s.image.width, height: s.image.height };
}
writeFileSync(new URL('labels.json', dir), JSON.stringify(labels, null, 2));
console.log(`Wrote ${SCENARIOS.length} photos to ${dir.pathname}`);
