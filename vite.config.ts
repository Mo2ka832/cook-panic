import { defineConfig } from 'vite';

export default defineConfig({
  root: 'client',
  base: './',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2020' },
  server: { host: true },
});
