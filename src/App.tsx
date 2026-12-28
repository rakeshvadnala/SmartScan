import { useEffect, useState } from 'react';
import { CropEditor } from './components/CropEditor.tsx';
import { Done, ExportSettingsScreen } from './components/Export.tsx';
import { FileButton } from './components/files.tsx';
import { PageList } from './components/PageList.tsx';
import { Upload } from './components/Upload.tsx';
import { Workspace } from './components/Workspace.tsx';
import { addFiles, clearAll, useStore, type Screen } from './state/store.ts';

const TABS: [Screen, string][] = [['edit', 'Edit'], ['pages', 'All pages'], ['export', 'Export']];

export function App() {
  const { pages, screen, croppingId, notices } = useStore();
  const over = useFileDrop();
  const cropping = pages.find((p) => p.id === croppingId);
  const empty = pages.length === 0;

  // Pages live only in memory, so warn before the tab closes with work in it.
  useEffect(() => {
    if (empty) return;
    const warn = (e: BeforeUnloadEvent): void => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [empty]);

  return (
    <div className={`flex min-h-full flex-col ${screen === 'edit' && !empty ? 'lg:h-full' : ''}`}>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 bg-navy px-5 py-2.5 text-white">
        <span className="flex items-center gap-2.5 text-lg font-semibold [font-stretch:115%]"><img src="./icon.svg" alt="" className="size-7 rounded ring-1 ring-white/30" />SmartScan</span>
        {!empty && (
          <>
            <nav aria-label="Steps" className="flex gap-1">
              {TABS.map(([id, label]) => (
                <button key={id} type="button" aria-current={screen === id ? 'page' : undefined} onClick={() => useStore.setState({ screen: id })} className="min-h-10 rounded-md px-3 text-sm font-medium text-white/85 outline-white hover:bg-white/10 aria-[current=page]:bg-white aria-[current=page]:text-navy">
                  {label}
                </button>
              ))}
            </nav>
            <div className="flex gap-2 sm:ml-auto">
              <FileButton onFiles={addFiles}>Add photos</FileButton>
              <button type="button" className="btn border-white/40 bg-transparent text-white hover:border-white" onClick={() => confirm('Remove all pages? This cannot be undone.') && clearAll()}>Clear all</button>
            </div>
          </>
        )}
      </header>
      {notices.length > 0 && (
        <div role="alert" className="flex items-start gap-3 bg-bad-bg px-5 py-3 text-sm text-bad">
          <ul className="flex-1">{notices.map((n, i) => <li key={i}>{n}</li>)}</ul>
          <button type="button" className="btn" onClick={() => useStore.setState({ notices: [] })}>Dismiss</button>
        </div>
      )}
      {empty ? <Upload over={over} /> : screen === 'edit' ? <Workspace /> : screen === 'export' ? <ExportSettingsScreen /> : screen === 'done' ? <Done /> : (
        <main className="flex-1 px-6 py-7">
          <h1 className="mb-1 text-2xl">All pages</h1>
          <p className="mb-6 text-sm text-muted">The PDF follows this order. Drag a page by its number to move it.</p>
          <PageList grid />
        </main>
      )}
      {over && !empty && <div className="pointer-events-none fixed inset-3 z-20 grid place-items-center rounded-lg border-3 border-dashed border-blue bg-sky/90 text-2xl font-semibold text-navy">Drop to add photos</div>}
      {cropping && <CropEditor key={cropping.id} page={cropping} />}
    </div>
  );
}

/** Accepts photos dropped anywhere in the window. True while files are held over it. */
function useFileDrop(): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') ?? false;
    const track = (delta: number) => (e: DragEvent): void => {
      if (hasFiles(e)) setOver((depth += delta) > 0);
    };
    const [enter, leave] = [track(1), track(-1)];
    const allow = (e: DragEvent): void => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent): void => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      addFiles(e.dataTransfer!.files);
    };
    addEventListener('dragenter', enter);
    addEventListener('dragleave', leave);
    addEventListener('dragover', allow);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('dragenter', enter);
      removeEventListener('dragleave', leave);
      removeEventListener('dragover', allow);
      removeEventListener('drop', drop);
    };
  }, []);
  return over;
}
