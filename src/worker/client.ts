import type { OpenRequest, OpenResult, RenderRequest, RenderResult, Request, Response } from './scan.worker.ts';

interface Job {
  request: Request;
  resolve(value: never): void;
  reject(error: Error): void;
}

let worker: Worker | null = null;
let active: Job | null = null;
const queue: Job[] = [];

function start(): Worker {
  const w = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }: MessageEvent<Response>) => finish(data);
  w.onerror = (event) => {
    console.error('[scan worker] crashed', event.message);
    finish({ ok: false, fatal: true, message: 'The image processor could not run. Reload the page and try again.' });
  };
  return w;
}

function finish(response: Response): void {
  const job = active;
  active = null;
  if (!response.ok && response.fatal) {
    worker?.terminate();
    worker = null;
  }
  if (response.ok) job?.resolve(response.value as never);
  else job?.reject(new Error(response.message));
  next();
}

function next(): void {
  if (active || !queue.length) return;
  active = queue.shift()!;
  worker ??= start();
  worker.postMessage(active.request);
}

/** Runs one job at a time, so only one full-size photo is decoded at once. */
function send<T>(request: Request, urgent: boolean): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue[urgent ? 'unshift' : 'push']({ request, resolve: resolve as Job['resolve'], reject });
    next();
  });
}

export const warmUp = (): void => void (worker ??= start());
export const openPhoto = (r: Omit<OpenRequest, 'op'>): Promise<OpenResult> => send({ op: 'open', ...r }, false);
/** Renders jump ahead of photos still waiting to be imported: the user is looking at them. */
export const renderPage = (r: Omit<RenderRequest, 'op'>): Promise<RenderResult> => send({ op: 'render', ...r }, true);
