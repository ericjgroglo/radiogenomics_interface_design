/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// A project Pages site is served from /<repo>/, a local dev server from /.
// BASE_PATH lets the deploy script pick the prefix without changing anything else.
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  server: { port: 5173, open: false },
  build: {
    rollupOptions: {
      output: {
        // d3 and recharts are each used by one screen; splitting them keeps the initial
        // payload to what the workspace actually needs.
        manualChunks: {
          charts: ['recharts'],
          d3: ['d3'],
          vendor: ['react', 'react-dom', 'react-router-dom', 'zustand'],
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
});
