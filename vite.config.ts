import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const factorySource = readFileSync(new URL('./server/factory.ts', import.meta.url), 'utf8');
const ordinance = factorySource.match(/export const RAW_V2_STATUTORY_TEXT = `([^\x60]+)`/)?.[1].trim();
if (!ordinance) throw new Error('Could not locate the statutory text in server/factory.ts.');

export default defineConfig({
  root: fileURLToPath(new URL('./src', import.meta.url)),
  plugins: [react(), tailwindcss()],
  define: { __CITYHALL_ORDINANCE__: JSON.stringify(ordinance) },
  build: { outDir: '../dist', emptyOutDir: true },
  server: {
    fs: { allow: [fileURLToPath(new URL('./', import.meta.url))] },
    proxy: { '^/api/': 'http://localhost:3001' },
  },
});
