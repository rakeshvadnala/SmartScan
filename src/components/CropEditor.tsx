import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { isConvexQuad, rotateBy } from '../core/geometry.ts';
import type { Point, Quad } from '../core/types.ts';
import { job, setCrop, useStore, type Page } from '../state/store.ts';
import { renderPage } from '../worker/client.ts';

const NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];

/** Where editing starts: the current crop, else the best guess, else a frame inside the photo. */
const detectedCorners = (p: Page): Quad => p.detection?.corners ?? insetFrame(p.width, p.height);
function insetFrame(w: number, h: number): Quad {
  const [x, y] = [w * 0.08, h * 0.08];
  return [{ x, y }, { x: w - x, y }, { x: w - x, y: h - y }, { x, y: h - y }];
}

export function CropEditor({ page }: { page: Page }) {
  const within = (p: Point): Point => ({ x: Math.max(0, Math.min(page.width, p.x)), y: Math.max(0, Math.min(page.height, p.y)) });
  const [corners, setCorners] = useState<Quad>(() => (page.corners ?? detectedCorners(page)).map(within) as Quad);
  const [rotation, setRotation] = useState(page.rotation);
  const [zoom, setZoom] = useState(1);
  const [dragging, setDragging] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ url: string } | { error: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const photo = useRef<HTMLDivElement>(null);
  const valid = isConvexQuad(corners);
  const close = (): void => useStore.setState({ croppingId: null });

  useEffect(() => dialog.current?.showModal(), []);

  // Live preview, rendered by the same code as the final scan. Waits until the corner is let go.
  useEffect(() => {
    if (dragging !== null || !valid) return;
    let stale = false;
    let url: string | null = null;
    const timer = setTimeout(() => {
      renderPage({ ...job(page), corners, rotation, maxSide: 700, quality: 0.8 }).then(
        ({ jpeg }) => {
          if (stale) return;
          url = URL.createObjectURL(jpeg);
          setPreview({ url });
        },
        (error: Error) => !stale && setPreview({ error: error.message }),
      );
    }, 150);
    return () => {
      stale = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [corners, rotation, dragging, valid, page]);

  const move = (i: number, to: Point): void => setCorners((q) => q.map((p, k) => (k === i ? within(to) : p)) as Quad);
  const onPointerMove = (i: number) => (e: PointerEvent): void => {
    if (dragging !== i) return;
    const box = photo.current!.getBoundingClientRect();
    move(i, { x: ((e.clientX - box.left) / box.width) * page.width, y: ((e.clientY - box.top) / box.height) * page.height });
  };
  const onKeyDown = (i: number) => (e: KeyboardEvent): void => {
    const step = (Math.max(page.width, page.height) / 1000) * (e.shiftKey ? 10 : 1);
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!by) return;
    e.preventDefault();
    move(i, { x: corners[i]!.x + by[0]!, y: corners[i]!.y + by[1]! });
  };
  const points = corners.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <dialog ref={dialog} onClose={close} aria-label="Adjust corners" className="m-auto h-dvh max-h-none w-full max-w-none bg-table text-ink sm:h-[94dvh] sm:w-[96vw] sm:rounded-lg">
      <div className="flex h-full flex-col">
        <header className="flex flex-wrap items-center gap-2 border-b border-line bg-white px-4 py-3">
          <h2 className="mr-auto text-lg">Adjust corners</h2>
          <button type="button" className="btn" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z - 0.5))}>−</button>
          <output className="w-12 text-center text-sm tabular-nums">{Math.round(zoom * 100)}%</output>
          <button type="button" className="btn" aria-label="Zoom in" disabled={zoom >= 5} onClick={() => setZoom((z) => Math.min(5, z + 0.5))}>+</button>
          <button type="button" className="btn" onClick={() => setRotation((r) => rotateBy(r, -90))}><span aria-hidden="true">↺</span> Rotate left</button>
          <button type="button" className="btn" onClick={() => setRotation((r) => rotateBy(r, 90))}><span aria-hidden="true">↻</span> Rotate right</button>
          <button type="button" className="btn" onClick={() => { setCorners(detectedCorners(page).map(within) as Quad); setRotation(0); }}>Reset</button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div className="min-h-0 min-w-0 flex-1 overflow-auto p-6 [container-type:size]">
            {/* Fits at 100%. Zooming enlarges the photo and the container scrolls. */}
            <div
              ref={photo}
              className="relative mx-auto select-none"
              style={{ aspectRatio: `${page.width} / ${page.height}`, width: `calc(${zoom} * min(100cqh * ${page.width / page.height}, 100cqw))` }}
            >
              <img src={page.photoUrl} alt="Photo with adjustable page corners" draggable={false} className="size-full" />
              <svg aria-hidden="true" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
                <path d={`M0 0H${page.width}V${page.height}H0ZM${points.replaceAll(' ', 'L')}Z`} fill="var(--color-navy)" fillOpacity="0.5" fillRule="evenodd" />
                <polygon points={points} fill="none" stroke={valid ? '#4d8dff' : '#e5484d'} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
              </svg>
              {corners.map((p, i) => (
                <button
                  key={NAMES[i]}
                  type="button"
                  aria-label={`${NAMES[i]} corner. Use the arrow keys to move it, with Shift for bigger steps.`}
                  data-corner={i}
                  className="absolute grid size-11 -translate-1/2 cursor-move touch-none place-items-center rounded-full"
                  style={{ left: `${(p.x / page.width) * 100}%`, top: `${(p.y / page.height) * 100}%` }}
                  onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDragging(i); }}
                  onPointerMove={onPointerMove(i)}
                  onPointerUp={() => setDragging(null)}
                  onPointerCancel={() => setDragging(null)}
                  onKeyDown={onKeyDown(i)}
                >
                  {/* Hollow, so the paper corner stays visible under it. */}
                  <span className={`size-6 rounded-full border-3 border-blue bg-white/25 ring-2 ring-white ${dragging === i ? 'scale-125' : ''}`} />
                </button>
              ))}
            </div>
          </div>
          <section aria-label="Result" className="flex h-44 shrink-0 flex-col items-center gap-2 border-t border-line bg-white p-4 md:h-auto md:w-80 md:border-t-0 md:border-l">
            <h3 className="self-start text-sm">Result</h3>
            <div className="flex min-h-0 flex-1 items-center">
              {!valid ? (
                <p role="alert" className="text-sm text-bad">The corners cross over each other. Move them so they form a four-sided page.</p>
              ) : preview && 'url' in preview ? (
                <img src={preview.url} alt="Straightened result" className="max-h-full max-w-full object-contain shadow-md" />
              ) : (
                <p className="text-sm text-muted">{preview?.error ?? 'Preparing preview…'}</p>
              )}
            </div>
          </section>
        </div>
        <footer className="flex justify-end gap-2 border-t border-line bg-white px-4 py-3">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!valid} onClick={() => { setCrop(page.id, corners, rotation); close(); }}>Apply crop</button>
        </footer>
      </div>
    </dialog>
  );
}
