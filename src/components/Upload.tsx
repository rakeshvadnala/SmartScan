import { addFiles } from '../state/store.ts';
import { FileButton } from './files.tsx';

export function Upload({ over }: { over: boolean }) {
  return (
    <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 px-6 py-12 lg:grid-cols-[1fr_1.05fr]">
      <div>
        <h1 className="text-4xl leading-tight sm:text-5xl">Straight, clean PDFs from phone photos</h1>
        <p className="mt-5 max-w-md text-lg text-muted">
          SmartScan finds the edges of each page, flattens it, evens out the light and puts every page in one PDF. If it is not sure about an edge, it asks you.
        </p>
        <p className="mt-6 max-w-md border-l-2 border-blue pl-4 text-sm">Your photos stay on this device. Nothing is uploaded.</p>
      </div>
      <div className="px-4 py-6">
        <div className="sheet relative grid aspect-[4/5] max-h-[62vh] w-full place-items-center bg-white shadow-xl" data-over={over}>
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full overflow-visible">
            <rect width="100%" height="100%" fill="none" stroke="var(--color-blue)" strokeWidth="2.5" />
            {['0 0', '100% 0', '100% 100%', '0 100%'].map((p) => {
              const [x, y] = p.split(' ');
              return <circle key={p} cx={x} cy={y} r="10" fill="#fff" stroke="var(--color-blue)" strokeWidth="3" />;
            })}
          </svg>
          <div className="px-6 text-center">
            <p className="text-xl font-semibold text-navy">{over ? 'Drop to add' : 'Drop photos here'}</p>
            <FileButton onFiles={addFiles} className="btn btn-primary mt-5 min-h-12 px-6 text-base">Choose photos</FileButton>
            <p className="mt-5 text-sm text-muted">JPG, PNG, WEBP or HEIC. Add as many pages as you need.</p>
          </div>
        </div>
      </div>
    </main>
  );
}
