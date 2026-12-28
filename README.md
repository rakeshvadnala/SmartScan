# SmartScan

Turns phone photos of documents into straight, clean, multi-page PDFs. Everything runs in the browser: photos are never uploaded, and after the first visit the app also works offline.

**Use it: https://rakeshvadnala.in/smartscan/**

## Run it

Needs Node 22.18 or newer.

```
npm install
npm run dev        # development server
npm run build      # typecheck, then a static site in dist/
npm run preview    # serve dist/ locally
```

Every push to `main` builds and publishes the live site (`.github/workflows/pages.yml`).

`dist/` uses relative paths, so any static host works, including a GitHub Pages project site. Offline use needs HTTPS (or localhost).

## How it works

1. **Import** (`src/worker/scan.worker.ts`). A Web Worker decodes the photo, applies its EXIF rotation, and converts HEIC when the browser cannot read it.
2. **Detect** (`src/core/detect/`). `candidates.ts` proposes outlines from several edge maps, thresholds and line pairs. `score.ts` checks each side for evidence: paper inside, something different outside, and no page continuing beyond it. `refine.ts` fits the corners at higher resolution. `index.ts` picks the winner and a confidence.
3. **Review.** Below a confidence of 0.6 (`ACCEPT_CONFIDENCE`) nothing is cropped. The page says why, and export stays blocked until the user sets the corners or chooses the full photo.
4. **Straighten and enhance** (`warp.ts`, `enhance.ts`). Seven looks, always rendered from the untouched original.
5. **Export** (`pdf.ts`). One page at a time, fitted inside the margins, never cropped or stretched.

To replace the detection engine, for example with a neural model, keep the signature of `detectDocument` in `src/core/detect/index.ts`. To add a source of guesses, add it to `generateCandidates`.

## Structure

```
src/
  components/   screens: upload, workspace, crop editor, all pages, export, done
  state/        store and all page actions
  worker/       image worker and its job queue
  core/         detection, straightening, enhancement, PDF (no browser code)
tests/
  dataset/      synthetic photo generator (18 scenarios) and the benchmark
  unit/         geometry, detection, enhancement, PDF
  e2e/          real browser tests that open and read the exported PDF
```

## Tests

```
npm test                        # unit tests
npm run fixtures                # once, before the browser tests
npm run build && npm run e2e    # browser tests against the production build, in Edge
npm run benchmark -- tune       # 180 photos used while tuning
npm run benchmark               # 270 held-out photos, never used for tuning
```

Set `BROWSER_CHANNEL=chrome` for Chrome, or `SITE_URL=https://rakeshvadnala.in/smartscan/` to test the live site (add `--workers=1` if a slow computer causes timeouts). For Firefox or Safari's engine, run `npx playwright install firefox webkit`, then set `BROWSER=firefox` or `BROWSER=webkit`.

Held-out result: 98.7% of clearly visible documents were found and accepted without help (target 95%). 2 of 270 photos were accepted with a wrong outline (target 0): one page with a printed frame, one white page on a white counter. Both had full confidence, so the confidence figure does not flag every mistake. All 45 photos with no complete document were held for review. The set was run twice, before and after a speed change that altered results slightly. The first run gave 98.0%, with the same 2 mistakes.

## Limits

- Tested in Edge and Chrome on Windows only. Firefox, Safari and real phones are untested.
- No neural fallback is included. Detection is classical image processing.
- The benchmark photos are synthetic. Real photos will vary, so look at each page before exporting.
- White paper on a white surface is the hardest case: blank margin may be trimmed, or the page held for review.
- Upside-down pages are not turned automatically. Use Rotate.
- Photos above 24 megapixels are scaled down to 24 when opened.
- Black & white can clog dense QR codes. Use another look for pages with codes.
- Pages live in memory only. Reloading the tab clears them.
- HEIC support uses libheif, which is licensed under LGPL-3.0.
