import { defineConfig } from 'vite';

// Relative base, so the site works at https://<user>.github.io/geomata/ and on any other host.
export default defineConfig({ base: './', worker: { format: 'es' }, build: { target: 'es2022', chunkSizeWarningLimit: 1500, rollupOptions: { input: ['index.html', 'site.html', 'explore.html'] } } });
