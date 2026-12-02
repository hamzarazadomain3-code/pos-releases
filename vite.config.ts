import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';

const rendererRoot = path.resolve(__dirname, 'src/renderer');

export default defineConfig({
  root: rendererRoot,
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@renderer': path.resolve(rendererRoot, 'src'),
      '@components': path.resolve(rendererRoot, 'src/components'),
      '@hooks': path.resolve(rendererRoot, 'src/hooks'),
      '@utils': path.resolve(rendererRoot, 'src/utils'),
      '@pages': path.resolve(rendererRoot, 'src/pages'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        main: path.resolve(rendererRoot, 'index.html'),
        customerDisplay: path.resolve(rendererRoot, 'customer-display.html'),
      },
      output: {
        manualChunks: {
          'react': ['react', 'react-dom'],
          'recharts': ['recharts'],
          'xlsx': ['xlsx'],
        }
      }
    }
  },
  server: {
    port: 5173,
    strictPort: true,
    host: true,
  },
});
