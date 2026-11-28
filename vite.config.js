import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The client lives in ./client and is built into ./dist, which the Express
// server serves in production. During `npm run dev` the API is proxied to the
// local Node server on port 3000.
export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    sourcemap: false
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true
      }
    }
  }
});
