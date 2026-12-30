import { defineConfig } from 'vite';

export default defineConfig({
  root: 'frontend',
  server: {
    port: 5190,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:5191',
    },
  },
  build: {
    outDir: '../dist/vantage',
    emptyOutDir: true,
  },
});
