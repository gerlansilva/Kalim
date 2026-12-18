import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Em GitHub Pages de projeto (usuario.github.io/litspace-drive/) o workflow define VITE_BASE=/${{ repo }}/.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  server: { port: 5173 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
