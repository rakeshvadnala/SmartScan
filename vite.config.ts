import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Emits a service worker that stores every built file on the first visit, so the app then runs
 * offline. The cache name comes from the hashed file names, so a new build replaces the old one.
 */
function offline(): Plugin {
  return {
    name: 'smartscan-offline',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = ['./', './icon.svg', ...Object.keys(bundle).filter((f) => f !== 'index.html').map((f) => `./${f}`)];
      const version = files.join('').split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `const CACHE = 'smartscan-${version}';
addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(${JSON.stringify(files)})).then(() => skipWaiting())));
addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('smartscan-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => clients.claim())));
// Hosts often send Vary: Origin, which would hide the stored scripts from the page. They are the same for everyone.
const any = { ignoreVary: true };
addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // Pages come from the network when possible, so an update is picked up. Hashed files never change.
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.match('./', any)));
  else e.respondWith(caches.match(e.request, any).then((hit) => hit ?? fetch(e.request)));
});
`,
      });
    },
  };
}

export default defineConfig({
  // Relative base so the build works from any path, including GitHub Pages project sites.
  base: './',
  plugins: [react(), tailwindcss(), offline()],
  worker: { format: 'es' },
  optimizeDeps: { include: ['@techstark/opencv-js', 'libheif-js/wasm-bundle'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 12000 },
  test: { include: ['tests/unit/**/*.test.ts'], testTimeout: 60_000, alias: { '@techstark/opencv-js': new URL('./tests/opencv-shim.ts', import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/i, '') } },
});
