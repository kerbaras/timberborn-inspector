import { defineConfig } from 'vite';

export default defineConfig({
  build: { chunkSizeWarningLimit: 800 },
  preview: { allowedHosts: true },
  server: { allowedHosts: true },
});
