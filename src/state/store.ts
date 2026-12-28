import { create } from 'zustand';
import { fullFrame, rotateBy } from '../core/geometry.ts';
import { buildPdf, DEFAULT_EXPORT, layoutPage, pixelLimit, QUALITY, safeFilename, type ExportSettings, type PdfPage } from '../core/pdf.ts';
import type { DetectionResult, EnhanceMode, Quad, Rotation } from '../core/types.ts';
import { openPhoto, renderPage } from '../worker/client.ts';

export interface Page {
  id: string;
  /** The user's file, never modified. */
  file: File;
  /** What the browser shows and the worker reads: the file itself, or a JPEG copy of a HEIC. */
  photo: Blob;
  photoUrl: string;
  thumbUrl: string | null;
  width: number;
  height: number;
  detection: DetectionResult | null;
  /** Null until detection is confident or the user decides. Such pages cannot be exported. */
  corners: Quad | null;
  cropBy: 'auto' | 'manual' | 'full' | null;
  rotation: Rotation;
  mode: EnhanceMode;
  scanUrl: string | null;
  /** Full-resolution size of the straightened page. */
  scanSize: { width: number; height: number } | null;
  busy: boolean;
  error: string | null;
  /** Raised by every change, so results of older jobs are dropped. */
  revision: number;
}

export type Screen = 'edit' | 'pages' | 'export' | 'done';

interface State {
  pages: Page[];
  selectedId: string | null;
  croppingId: string | null;
  screen: Screen;
  notices: string[];
  settings: ExportSettings;
  progress: { done: number; total: number } | null;
  exportError: string | null;
  result: { url: string; filename: string; bytes: number; pages: number } | null;
}

export const useStore = create<State>(() => ({
  pages: [],
  selectedId: null,
  croppingId: null,
  screen: 'edit',
  notices: [],
  settings: DEFAULT_EXPORT,
  progress: null,
  exportError: null,
  result: null,
}));

const { getState: get, setState: set } = useStore;
const PREVIEW_SIDE = 1200;
const SUPPORTED = /\.(jpe?g|png|webp|heic|heif)$/i;
export const ACCEPT = '.jpg,.jpeg,.png,.webp,.heic,.heif';

export const needsReview = (p: Page): boolean => !p.busy && !p.corners && p.width > 0;
export const canExport = (pages: Page[]): boolean => pages.length > 0 && pages.every((p) => p.corners && !p.busy && !p.error);

const find = (id: string): Page | undefined => get().pages.find((p) => p.id === id);
const patch = (id: string, change: Partial<Page>): void =>
  set((s) => ({ pages: s.pages.map((p) => (p.id === id ? { ...p, ...change } : p)) }));

function release(p: Page): void {
  for (const url of new Set([p.photoUrl, p.thumbUrl, p.scanUrl])) if (url) URL.revokeObjectURL(url);
}

function blankPage(id: string, file: File, revision: number): Page {
  return {
    id, file, photo: file, photoUrl: URL.createObjectURL(file), thumbUrl: null, width: 0, height: 0, detection: null, corners: null,
    cropBy: null, rotation: 0, mode: 'auto', scanUrl: null, scanSize: null, busy: true, error: null, revision,
  };
}

/** Splits off files the app cannot read and says which ones they were. */
function supported(files: Iterable<File>): File[] {
  const all = [...files];
  const bad = all.filter((f) => !SUPPORTED.test(f.name));
  if (bad.length) set((s) => ({ notices: [...s.notices, `Skipped ${bad.map((f) => f.name).join(', ')}. Use JPG, PNG, WEBP or HEIC photos.`] }));
  return all.filter((f) => SUPPORTED.test(f.name));
}

export function addFiles(files: Iterable<File>): void {
  const pages = supported(files).map((f) => blankPage(crypto.randomUUID(), f, 0));
  if (!pages.length) return;
  set((s) => ({ pages: [...s.pages, ...pages], selectedId: s.selectedId ?? pages[0]!.id, screen: s.screen === 'done' ? 'edit' : s.screen }));
  for (const p of pages) void importPhoto(p.id);
}

export function replacePhoto(id: string, file: File): void {
  const old = find(id);
  if (!old || !supported([file]).length) return;
  release(old);
  patch(id, { ...blankPage(id, file, old.revision + 1), mode: old.mode });
  void importPhoto(id);
}

async function importPhoto(id: string): Promise<void> {
  const { file, photoUrl, revision } = find(id)!;
  try {
    const opened = await openPhoto({ key: photoUrl, file });
    const page = find(id);
    if (page?.revision !== revision) return;
    const change: Partial<Page> = {
      width: opened.width, height: opened.height, detection: opened.detection, thumbUrl: URL.createObjectURL(opened.thumb), busy: false,
    };
    if (opened.converted) {
      URL.revokeObjectURL(page.photoUrl);
      change.photo = opened.converted;
      change.photoUrl = URL.createObjectURL(opened.converted);
    }
    patch(id, change);
    // Below the confidence limit the page waits for the user. It is never cropped on a guess.
    if (opened.detection.accepted) await update(id, { corners: opened.detection.corners, cropBy: 'auto' });
  } catch (error) {
    if (find(id)?.revision === revision) patch(id, { busy: false, error: (error as Error).message });
  }
}

/** Applies an edit and renders the scan again. */
async function update(id: string, change: Partial<Page>): Promise<void> {
  const before = find(id);
  if (!before) return;
  const revision = before.revision + 1;
  const page = { ...before, ...change };
  patch(id, { ...change, revision, busy: page.corners !== null, error: null });
  if (!page.corners) return;
  try {
    const r = await renderPage({ ...job(page), maxSide: PREVIEW_SIDE, quality: 0.85 });
    const now = find(id);
    if (now?.revision !== revision) return;
    if (now.scanUrl) URL.revokeObjectURL(now.scanUrl);
    patch(id, { scanUrl: URL.createObjectURL(r.jpeg), scanSize: { width: r.width, height: r.height }, busy: false });
  } catch (error) {
    if (find(id)?.revision === revision) patch(id, { busy: false, error: (error as Error).message });
  }
}

/** The parts of a render job that come from the page. The photo URL identifies its pixels. */
export const job = (p: Page) => ({ key: p.photoUrl, photo: p.photo, corners: p.corners!, rotation: p.rotation, mode: p.mode });

export const retry = (id: string): void => {
  const p = find(id);
  if (!p) return;
  if (p.width) return void update(id, {});
  patch(id, { busy: true, error: null });
  void importPhoto(id);
};
export const setCrop = (id: string, corners: Quad, rotation: Rotation, cropBy: 'auto' | 'manual' = 'manual'): void => void update(id, { corners, rotation, cropBy });
export const useFullPhoto = (id: string): void => {
  const p = find(id);
  if (p) void update(id, { corners: fullFrame(p.width, p.height), cropBy: 'full' });
};
export const rotatePage = (id: string, delta: 90 | -90): void => {
  const p = find(id);
  if (p) void update(id, { rotation: rotateBy(p.rotation, delta) });
};
export const setMode = (id: string, mode: EnhanceMode): void => void update(id, { mode });
export const setModeForAll = (mode: EnhanceMode): void => get().pages.forEach((p) => p.mode !== mode && setMode(p.id, mode));

export function removePage(id: string): void {
  const { pages, selectedId } = get();
  const index = pages.findIndex((p) => p.id === id);
  if (index < 0) return;
  release(pages[index]!);
  const rest = pages.filter((p) => p.id !== id);
  set({ pages: rest, selectedId: selectedId === id ? (rest[Math.min(index, rest.length - 1)]?.id ?? null) : selectedId });
  if (!rest.length) set({ screen: 'edit' });
}

export function clearAll(): void {
  get().pages.forEach(release);
  closeResult();
  set({ pages: [], selectedId: null, croppingId: null, screen: 'edit', notices: [], exportError: null });
}

export function movePage(from: number, to: number): void {
  const pages = [...get().pages];
  if (to < 0 || to >= pages.length) return;
  pages.splice(to, 0, ...pages.splice(from, 1));
  set({ pages });
}

function closeResult(): void {
  const { result } = get();
  if (result) URL.revokeObjectURL(result.url);
  set({ result: null });
}

let cancelled = false;
export const cancelExport = (): void => void (cancelled = true);

export async function exportPdf(): Promise<void> {
  const { pages, settings, progress } = get();
  if (progress || !canExport(pages)) return;
  cancelled = false;
  closeResult();
  set({ progress: { done: 0, total: pages.length }, exportError: null });
  try {
    const filename = safeFilename(settings.filename);
    const bytes = await buildPdf(exportPages(pages, settings), filename.replace(/\.pdf$/, ''));
    if (cancelled) throw new Error('cancelled');
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }));
    set({ result: { url, filename, bytes: bytes.length, pages: pages.length }, screen: 'done' });
  } catch (error) {
    console.error('[export]', error);
    if (!cancelled) set({ exportError: `The PDF was not created. ${(error as Error).message}` });
  } finally {
    set({ progress: null });
  }
}

async function* exportPages(pages: Page[], settings: ExportSettings): AsyncGenerator<PdfPage> {
  for (const [i, page] of pages.entries()) {
    if (cancelled) throw new Error('cancelled');
    const layout = layoutPage(page.scanSize!.width, page.scanSize!.height, settings);
    const { jpeg } = await renderPage({ ...job(page), maxSide: pixelLimit(layout, settings.compression), quality: QUALITY[settings.quality] }).catch(
      (error: Error) => Promise.reject(new Error(`Page ${i + 1} (${page.file.name}): ${error.message}`)),
    );
    yield { jpeg: new Uint8Array(await jpeg.arrayBuffer()), layout };
    set({ progress: { done: i + 1, total: pages.length } });
  }
}
