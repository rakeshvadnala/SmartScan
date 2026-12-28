import { layoutPage, PAPER_SIZES, type ExportSettings } from '../core/pdf.ts';
import { canExport, cancelExport, clearAll, exportPdf, needsReview, useStore } from '../state/store.ts';

const set = (change: Partial<ExportSettings>): void => useStore.setState((s) => ({ settings: { ...s.settings, ...change } }));

export function ExportSettingsScreen() {
  const { pages, settings: s, progress, exportError } = useStore();
  const blocked = pages.map((p, i) => ({ p, n: i + 1 })).filter(({ p }) => needsReview(p) || p.error);
  const busy = pages.some((p) => p.busy);
  return (
    <main className="mx-auto grid w-full max-w-5xl flex-1 content-start gap-10 px-6 py-8 md:grid-cols-[1fr_1fr]">
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void exportPdf();
        }}
      >
        <h1 className="text-2xl">Export PDF</h1>
        <fieldset disabled={progress !== null} className="space-y-5">
          <Field label="File name">
            <input className="field" value={s.filename} maxLength={120} onChange={(e) => set({ filename: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Choice label="Paper size" value={s.paper} onChange={(paper) => set({ paper })} options={Object.entries(PAPER_SIZES).map(([k, v]) => [k as ExportSettings['paper'], v.label])} />
            <Choice label="Orientation" value={s.orientation} disabled={s.paper === 'original'} onChange={(orientation) => set({ orientation })} options={[['portrait', 'Portrait'], ['landscape', 'Landscape']]} />
          </div>
          {s.paper === 'original' && <p className="text-sm text-muted">Each PDF page takes the size and orientation of its scan.</p>}
          <Field label={`Margin: ${s.marginMm} mm`}>
            <input type="range" min="0" max="30" className="w-full accent-blue" value={s.marginMm} onChange={(e) => set({ marginMm: Number(e.target.value) })} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Choice label="Image quality" value={s.quality} onChange={(quality) => set({ quality })} options={[['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]} />
            <Choice label="Compression" value={s.compression} onChange={(compression) => set({ compression })} options={[['none', 'None, full detail'], ['balanced', 'Balanced, 200 dpi'], ['strong', 'Strong, 120 dpi']]} />
          </div>
        </fieldset>

        {blocked.length > 0 && (
          <div role="alert" className="rounded-md bg-warn-bg px-4 py-3 text-sm text-warn">
            <p><strong>{blocked.length === 1 ? '1 page needs' : `${blocked.length} pages need`} your attention first.</strong></p>
            <div className="mt-2 flex flex-wrap gap-2">
              {blocked.map(({ p, n }) => (
                <button key={p.id} type="button" className="btn" onClick={() => useStore.setState({ screen: 'edit', selectedId: p.id })}>Open page {n}</button>
              ))}
            </div>
          </div>
        )}
        {exportError && <p role="alert" className="rounded-md bg-bad-bg px-4 py-3 text-sm text-bad">{exportError}</p>}

        {progress ? (
          <div className="space-y-2">
            <p role="status" className="text-sm">{progress.done < progress.total ? `Adding page ${progress.done + 1} of ${progress.total}` : 'Saving the PDF'}</p>
            <progress className="h-2 w-full accent-blue" value={progress.done} max={progress.total} aria-label="Export progress" />
            <button type="button" className="btn" onClick={cancelExport}>Cancel</button>
          </div>
        ) : (
          <button type="submit" className="btn btn-primary min-h-12 w-full text-base" disabled={!canExport(pages)}>
            {busy ? 'Waiting for pages to finish' : `Create PDF with ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`}
          </button>
        )}
      </form>
      <FirstPage />
    </main>
  );
}

/** Shows the first page exactly as the PDF will place it, using the same layout function. */
function FirstPage() {
  const { pages, settings } = useStore();
  const page = pages.find((p) => p.scanUrl && p.scanSize);
  if (!page) return null;
  const l = layoutPage(page.scanSize!.width, page.scanSize!.height, settings);
  return (
    <figure className="flex flex-col items-center gap-3">
      <svg viewBox={`0 0 ${l.pageWidth} ${l.pageHeight}`} className="max-h-[60vh] w-full" role="img" aria-label="How the first page sits on the paper">
        <rect width={l.pageWidth} height={l.pageHeight} fill="#fff" stroke="var(--color-line)" vectorEffect="non-scaling-stroke" />
        <image href={page.scanUrl!} x={l.x} y={l.y} width={l.width} height={l.height} preserveAspectRatio="none" />
      </svg>
      <figcaption className="text-sm text-muted">How a page sits on the paper</figcaption>
    </figure>
  );
}

export function Done() {
  const result = useStore((s) => s.result);
  if (!result) return null;
  const size = result.bytes > 1e6 ? `${(result.bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(result.bytes / 1e3)} KB`;
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 px-6 py-12">
      <div role="status"><h1 className="text-3xl">Your PDF is ready</h1></div>
      <p className="text-lg break-words">{result.filename}<span className="block text-base text-muted">{result.pages} {result.pages === 1 ? 'page' : 'pages'}, {size}</span></p>
      <div className="flex flex-wrap gap-3">
        <a className="btn btn-primary min-h-12 px-6 text-base" href={result.url} download={result.filename}>Download PDF</a>
        <a className="btn min-h-12" href={result.url} target="_blank" rel="noreferrer">Open in a new tab</a>
      </div>
      <div className="flex flex-wrap gap-3 border-t border-line pt-6">
        <button type="button" className="btn" onClick={() => useStore.setState({ screen: 'edit' })}>Keep editing</button>
        <button type="button" className="btn" onClick={() => confirm('Start over? This removes all pages.') && clearAll()}>Start a new scan</button>
      </div>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-navy">{label}</span>
      {children}
    </label>
  );
}

function Choice<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: [T, string][]; onChange(v: T): void; disabled?: boolean }) {
  return (
    <Field label={label}>
      <select className="field disabled:opacity-50" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </Field>
  );
}
