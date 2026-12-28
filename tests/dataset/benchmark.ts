/**
 * Corner-detection benchmark, sharded over worker processes.
 *   node tests/dataset/benchmark.ts            held-out photos (never used for tuning)
 *   node tests/dataset/benchmark.ts tune       tuning photos
 *   node tests/dataset/benchmark.ts tune -v    also list every miss
 */
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { loadCv } from '../../src/core/cv.ts';
import { detectDocument } from '../../src/core/detect/index.ts';
import { cornerError, TOLERANCE } from './benchmark-metrics.ts';
import { cachedSample } from './render-cache.ts';
import { SCENARIOS } from './scenarios.ts';

const SEEDS = {
  tune: Array.from({ length: 10 }, (_, i) => i + 1),
  heldout: Array.from({ length: 15 }, (_, i) => i + 101),
};
interface Row {
  name: string;
  seed: number;
  error: number | null;
  accepted: boolean;
  confidence: number;
  issue: string | null;
  method: string | null;
  ms: number;
}

if (process.argv[2] === '--shard') {
  const { cv } = await loadCv();
  for (const [name, seed] of JSON.parse(process.argv[3]!) as [string, number][]) {
    const { image, truth } = await cachedSample(cv, name, seed);
    const start = performance.now();
    const r = detectDocument(cv, image);
    const ms = performance.now() - start;
    const error = truth && r.corners ? cornerError(r.corners, truth, image.width, image.height) : null;
    process.send?.({ name, seed, error, accepted: r.accepted, confidence: r.confidence, issue: r.issue, method: r.method, ms } satisfies Row);
  }
  process.disconnect?.();
} else {
  const split = process.argv[2] === 'tune' ? 'tune' : 'heldout';
  const jobs = SEEDS[split].flatMap((seed) => SCENARIOS.map((s) => [s.name, seed] as const));
  const shards = Math.min(10, Math.max(1, availableParallelism() - 4));
  const rows: Row[] = [];
  await Promise.all(
    Array.from({ length: shards }, (_, k) => new Promise<void>((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), ['--shard', JSON.stringify(jobs.filter((_, i) => i % shards === k))]);
      child.on('message', (row) => rows.push(row as Row));
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`shard ${k} exited with ${code}`))));
    })),
  );
  if (rows.length !== jobs.length) throw new Error(`Expected ${jobs.length} results, got ${rows.length}`);
  const right = (r: Row): boolean => r.error !== null && r.error <= TOLERANCE;
  const wrong = (r: Row): boolean => r.accepted && !right(r);
  console.log(`${split} split, ${rows.length} photos\n`);
  console.log('scenario         group     corners ok  auto-accepted  accepted but wrong');
  for (const s of SCENARIOS) {
    const set = rows.filter((r) => r.name === s.name);
    const n = set.length;
    const ok = s.group === 'negative' ? '-' : `${set.filter(right).length}/${n}`;
    console.log(`${s.name.padEnd(16)} ${s.group.padEnd(9)} ${ok.padEnd(11)} ${`${set.filter((r) => r.accepted).length}/${n}`.padEnd(14)} ${set.filter(wrong).length}`);
  }
  const clear = rows.filter((r) => SCENARIOS.find((s) => s.name === r.name)!.group === 'clear');
  const success = clear.filter((r) => right(r) && r.accepted).length / clear.length;
  const bad = rows.filter(wrong);
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  console.log(`\nClear documents found and accepted: ${(success * 100).toFixed(1)}% (target 95%)`);
  console.log(`Accepted but wrong, all photos: ${bad.length}/${rows.length} (target 0)`);
  console.log(`Detection time: median ${times[times.length >> 1]!.toFixed(0)} ms, slowest ${times.at(-1)!.toFixed(0)} ms`);
  if (process.argv.includes('-v'))
    for (const r of rows.filter((x) => wrong(x) || (!x.accepted && SCENARIOS.find((s) => s.name === x.name)!.group !== 'negative')))
      console.log(`${wrong(r) ? 'WRONG ' : 'review'} ${r.name}-${r.seed} err ${r.error === null ? '-' : (r.error * 100).toFixed(2) + '%'} conf ${r.confidence.toFixed(2)} ${r.issue ?? ''} ${r.method}`);
  process.exitCode = success >= 0.95 && bad.length === 0 ? 0 : 1;
}
