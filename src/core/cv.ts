import * as opencv from '@techstark/opencv-js';

export type CV = typeof opencv;
export type Mat = opencv.Mat;

let ready: Promise<{ cv: CV }> | undefined;

/**
 * Waits for the OpenCV.js WASM runtime. The module object has its own `then`, so it must never be
 * awaited or returned from an async function directly (that hangs forever). Hence the static import
 * and the `{ cv }` wrapper.
 */
export function loadCv(): Promise<{ cv: CV }> {
  ready ??= new Promise((resolve) => {
    const cv = ((opencv as unknown as { default?: CV }).default ?? opencv) as CV;
    if (typeof cv.Mat === 'function') resolve({ cv });
    else (cv as unknown as { onRuntimeInitialized: () => void }).onRuntimeInitialized = () => resolve({ cv });
  });
  return ready;
}

/**
 * Runs `fn` with a `track` function that registers OpenCV objects, and frees every one of them
 * afterwards. WASM memory is not garbage collected, so all Mats must go through here.
 */
export function withMats<T>(fn: (track: <M extends { delete(): void }>(mat: M) => M) => T): T {
  const owned: { delete(): void }[] = [];
  try {
    return fn((mat) => {
      owned.push(mat);
      return mat;
    });
  } finally {
    for (const mat of owned.reverse()) mat.delete();
  }
}
