// Vitest loads packages with `await import()`, which never settles for OpenCV.js because the module
// exports its own `then`. Wrapping it in a default export hides that.
import { createRequire } from 'node:module';

export default createRequire(import.meta.url)('@techstark/opencv-js') as object;
