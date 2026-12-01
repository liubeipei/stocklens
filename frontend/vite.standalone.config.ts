import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: path.resolve(__dirname, 'standalone'),
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname) },
  },
  define: {
    'process.env.NEXT_PUBLIC_API_BASE_URL': JSON.stringify(''),
  },
  build: {
    outDir: path.resolve(__dirname, '../deploy/site'),
    emptyOutDir: true,
  },
});
