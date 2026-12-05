import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // «@/components/ui/button» — как в shadcn
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@catalog': fileURLToPath(new URL('../backend/src/catalog/directions.ts', import.meta.url)),
      // Формулы оценки автомобиля — один исходник на сервер и экран (docs/EXPERTISE_PLAN.md, часть В)
      '@expertise-valuation': fileURLToPath(new URL('../backend/src/industries/expertise/valuation/index.ts', import.meta.url)),
    },
  },
  build: {
    rollupOptions: {
      treeshake: {
        // У файлов проекта нет package.json sideEffects, и Rollup считает побочным эффектом
        // каждый реэкспорт. Из-за этого оболочка тянула календарь и экраны через вход раздела.
        moduleSideEffects(id) {
          if (id.endsWith('.css') || id.includes('/node_modules/')) return true;
          return false;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
