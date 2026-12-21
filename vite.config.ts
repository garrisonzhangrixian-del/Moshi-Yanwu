import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ['**/tools/**', '**/screenshots/**', '**/dist/**'],
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    // The public play link is served through a temporary trycloudflare.com
    // quick tunnel; allow only that hostname family in addition to localhost.
    allowedHosts: ['.trycloudflare.com'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    // PeerJS + Three.js make the single game bundle roughly 800 kB; keep the
    // warning threshold above it so builds stay clean.
    chunkSizeWarningLimit: 1000,
  },
});
