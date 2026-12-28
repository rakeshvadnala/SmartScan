import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { movePage, removePage, rotatePage, useStore, type Page } from '../state/store.ts';
import { pageStatus, TONE_CLASS } from './labels.ts';

/** Thumbnails in page order. `grid` is the full overview, otherwise a side rail or mobile strip. */
export function PageList({ grid = false }: { grid?: boolean }) {
  const pages = useStore((s) => s.pages);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent): void => {
    if (over && over.id !== active.id) movePage(pages.findIndex((p) => p.id === active.id), pages.findIndex((p) => p.id === over.id));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={pages} strategy={rectSortingStrategy}>
        <ol aria-label="Pages" className={grid ? 'grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-5' : 'flex gap-3 p-3 lg:flex-col'}>
          {pages.map((p, i) => (
            <Thumb key={p.id} page={p} index={i} count={pages.length} grid={grid} />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function Thumb({ page, index, count, grid }: { page: Page; index: number; count: number; grid: boolean }) {
  const selected = useStore((s) => s.selectedId === page.id);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: page.id });
  const status = pageStatus(page);
  const n = index + 1;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`shrink-0 rounded-md bg-white ${grid ? '' : 'w-40 lg:w-full'} ${isDragging ? 'z-10 shadow-lg' : ''} ${selected && !grid ? 'ring-2 ring-blue' : 'ring-1 ring-line'}`}
    >
      <button
        type="button"
        className="block w-full rounded-t-md"
        aria-current={selected && !grid ? 'true' : undefined}
        aria-label={`Open page ${n}, ${page.file.name}, ${status.text}`}
        onClick={() => useStore.setState({ selectedId: page.id, screen: 'edit' })}
      >
        <span className={`flex items-center justify-center p-2 ${grid ? 'h-56' : 'h-28 lg:h-36'}`}>
          {(page.scanUrl ?? page.thumbUrl) ? (
            <img src={(page.scanUrl ?? page.thumbUrl)!} alt="" loading="lazy" decoding="async" className="max-h-full max-w-full object-contain shadow-sm" />
          ) : (
            <span className="text-xs text-muted">{status.text}</span>
          )}
        </span>
      </button>
      <div className="flex items-center gap-1 px-2 pb-1 text-xs">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Move page ${n}`}
          className="grid h-8 min-w-8 touch-none cursor-grab place-items-center rounded text-sm font-semibold text-navy tabular-nums hover:bg-sky"
          title="Drag to reorder"
        >
          <span><span aria-hidden="true" className="mr-1 text-muted">⠿</span>{n}</span>
        </button>
        <span className={`truncate rounded px-1.5 py-0.5 ${TONE_CLASS[status.tone]}`}>{status.text}</span>
      </div>
      {grid && (
        <div className="flex justify-between border-t border-line px-1 py-1">
          <Icon label={`Move page ${n} earlier`} disabled={index === 0} onClick={() => movePage(index, index - 1)}>←</Icon>
          <Icon label={`Move page ${n} later`} disabled={n === count} onClick={() => movePage(index, n)}>→</Icon>
          <Icon label={`Rotate page ${n} right`} disabled={!page.corners} onClick={() => rotatePage(page.id, 90)}>↻</Icon>
          <Icon label={`Remove page ${n}`} onClick={() => confirm(`Remove page ${n} (${page.file.name})?`) && removePage(page.id)}>✕</Icon>
        </div>
      )}
    </li>
  );
}

function Icon({ label, children, ...rest }: { label: string; children: string; disabled?: boolean; onClick(): void }) {
  return (
    <button type="button" aria-label={label} title={label} className="grid size-9 place-items-center rounded text-base text-navy hover:bg-sky disabled:opacity-30" {...rest}>
      {children}
    </button>
  );
}
