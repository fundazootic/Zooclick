import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    // heic2any (~1,3 MB) solo se descarga bajo demanda en el panel admin al cargar fotos HEIC.
    chunkSizeWarningLimit: 1500,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules')) {
            if (id.includes('@supabase')) return 'supabase';
            if (id.includes('motion') || id.includes('framer')) return 'motion';
            if (id.includes('react')) return 'react';
          }
          return undefined;
        },
      },
    },
  },
  server: { port: 5173, host: true },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    environment: 'node',
  },
});
