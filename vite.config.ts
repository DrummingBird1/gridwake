import { defineConfig } from 'vite';

// Fixed port on the loopback address: saves live in localStorage, which is per origin.
export default defineConfig({
  server: { host: '127.0.0.1', port: 5191, strictPort: true },
  preview: { host: '127.0.0.1', port: 4191, strictPort: true },
  // Three.js goes in its own chunk (about 550 kB minified, cached apart from the game code).
  build: {
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] },
      },
    },
  },
});
