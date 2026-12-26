import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  build: { outDir: 'dist', target: 'chrome120', chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
});
