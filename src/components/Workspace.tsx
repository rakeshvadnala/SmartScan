import { useState } from 'react';
import { ENHANCE_MODES } from '../core/types.ts';
import { needsReview, removePage, replacePhoto, retry, rotatePage, setCrop, setMode, setModeForAll, useFullPhoto as cropToFullPhoto, useStore, type Page } from '../state/store.ts';
import { FileButton } from './files.tsx';
import { ISSUE_TEXT, MODE_LABELS, pageStatus, TONE_CLASS } from './labels.ts';
import { PageList } from './PageList.tsx';

export function Workspace() {
  const page = useStore((s) => s.pages.find((p) => p.id === s.selectedId) ?? s.pages[0]);
  if (!page) return null;
  return (
    <main className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[190px_1fr_290px]">
      <aside className="shrink-0 overflow-auto border-b border-line lg:border-r lg:border-b-0">
        <PageList />
      </aside>
      <Preview page={page} />
      <Tools page={page} />
    </main>
  );
}

function Preview({ page }: { page: Page }) {
  const [compare, setCompare] = useState(false);
  const number = useStore((s) => s.pages.findIndex((p) => p.id === page.id) + 1);
  const status = pageStatus(page);
  const image = 'max-h-full max-w-full object-contain shadow-md';
  return (
    <section aria-label={`Page ${number}`} className="flex min-h-[55vh] min-w-0 flex-col lg:min-h-0">
      <div className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
        <h2 className="text-base">Page {number}</h2>
        <span className="max-w-52 truncate text-muted" title={page.file.name}>{page.file.name}</span>
        <span role="status" className={`rounded px-2 py-0.5 ${TONE_CLASS[status.tone]}`}>
          {status.text}
          {page.cropBy === 'auto' && !page.busy && ` (confidence ${Math.round(page.detection!.confidence * 100)}%)`}
        </span>
        <label className="ml-auto flex min-h-10 items-center gap-2">
          <input type="checkbox" className="size-4 accent-blue" checked={compare} disabled={!page.scanUrl} onChange={(e) => setCompare(e.target.checked)} />
          Compare with photo
        </label>
      </div>
      {needsReview(page) && <ReviewNotice page={page} />}
      {page.error && (
        <div role="alert" className="mx-5 mb-3 flex flex-wrap items-center gap-3 rounded-md bg-bad-bg px-4 py-3 text-sm text-bad">
          <span className="flex-1">{page.error}</span>
          <button type="button" className="btn" onClick={() => retry(page.id)}>Try again</button>
        </div>
      )}
      <div className={`grid min-h-0 flex-1 gap-5 px-5 pb-5 ${compare && page.scanUrl ? 'sm:grid-cols-2' : ''}`}>
        {compare && page.scanUrl && (
          <figure className="flex min-h-0 flex-col items-center gap-2">
            <div className="flex min-h-0 flex-1 items-center"><img src={page.photoUrl} alt={`Original photo of page ${number}`} className={image} /></div>
            <figcaption className="text-sm text-muted">Photo</figcaption>
          </figure>
        )}
        <figure className={`flex min-h-0 flex-col items-center gap-2 ${page.busy ? 'opacity-50' : ''}`}>
          <div className="flex min-h-0 flex-1 items-center">
            {page.scanUrl ? (
              <img src={page.scanUrl} alt={`Scan of page ${number}`} data-testid="scan" className={image} />
            ) : page.thumbUrl ? (
              <img src={page.thumbUrl} alt={`Photo of page ${number}, not cropped yet`} className={image} />
            ) : (
              <p className="text-muted">{page.error ? 'No preview' : 'Finding the page…'}</p>
            )}
          </div>
          {compare && page.scanUrl && <figcaption className="text-sm text-muted">Scan</figcaption>}
        </figure>
      </div>
    </section>
  );
}

/** Shown instead of a scan when detection was not confident. The page stays out of the PDF until resolved. */
function ReviewNotice({ page }: { page: Page }) {
  const { detection } = page;
  return (
    <div role="alert" className="mx-5 mb-3 rounded-md bg-warn-bg px-4 py-3 text-sm text-warn">
      <p><strong>Check the corners before this page goes into the PDF.</strong> {ISSUE_TEXT[detection?.issue ?? 'none-found']}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={() => useStore.setState({ croppingId: page.id })}>Set corners</button>
        <button type="button" className="btn" onClick={() => cropToFullPhoto(page.id)}>Use full photo</button>
      </div>
    </div>
  );
}

function Tools({ page }: { page: Page }) {
  const several = useStore((s) => s.pages.length > 1);
  return (
    <aside aria-label="Page tools" className="shrink-0 space-y-6 overflow-auto border-t border-line bg-white p-5 lg:border-t-0 lg:border-l">
      <section>
        <h3 className="mb-2 text-sm">Page</h3>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-primary col-span-2" disabled={!page.width} onClick={() => useStore.setState({ croppingId: page.id })}>Adjust corners</button>
          <button type="button" className="btn px-1" disabled={!page.corners} onClick={() => rotatePage(page.id, -90)}><span aria-hidden="true">↺</span> Rotate left</button>
          <button type="button" className="btn px-1" disabled={!page.corners} onClick={() => rotatePage(page.id, 90)}><span aria-hidden="true">↻</span> Rotate right</button>
          <FileButton multiple={false} className="btn px-1" onFiles={([f]) => f && replacePhoto(page.id, f)}>Replace photo</FileButton>
          <button type="button" className="btn text-bad" onClick={() => confirm(`Remove ${page.file.name}?`) && removePage(page.id)}>Remove</button>
          {page.cropBy !== 'auto' && page.detection?.accepted && (
            <button type="button" className="btn col-span-2" onClick={() => setCrop(page.id, page.detection!.corners!, page.rotation, 'auto')}>Back to detected corners</button>
          )}
        </div>
      </section>
      <fieldset disabled={!page.corners} className="disabled:opacity-50">
        <legend className="mb-2 text-sm font-semibold text-navy">Look</legend>
        <div className="space-y-1">
          {ENHANCE_MODES.toSorted((a, b) => Number(b === 'auto') - Number(a === 'auto')).map((mode) => (
            <label key={mode} className="flex min-h-11 items-center gap-3 rounded-md px-2.5 py-1 hover:bg-table has-checked:bg-sky">
              <input type="radio" name="mode" className="size-4 accent-blue" checked={page.mode === mode} onChange={() => setMode(page.id, mode)} />
              <span className="leading-tight">
                <span className="block text-sm font-medium text-navy">{MODE_LABELS[mode].name}</span>
                <span className="text-xs text-muted">{MODE_LABELS[mode].hint}</span>
              </span>
            </label>
          ))}
        </div>
        {several && <button type="button" className="btn mt-3 w-full" onClick={() => setModeForAll(page.mode)}>Use this look on all pages</button>}
      </fieldset>
    </aside>
  );
}
