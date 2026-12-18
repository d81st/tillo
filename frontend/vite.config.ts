import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import solid from 'vite-plugin-solid';
import tailwindcss from '@tailwindcss/vite';

const SOLID = /\.solid\.tsx$/;
// Библиотеки Solid (Kobalte и др.) поставляются исходниками JSX — их тоже собирает Solid, а не React
const SOLID_LIBS = /\/node_modules\/.+\.jsx$/;

export default defineConfig({
  // Переход на Solid по разделам (docs/STACK_REVIEW.md, раздел 7): файлы *.solid.tsx собирает Solid, остальные — React.
  // Страница на Solid встраивается в оболочку React через solid/island.tsx.
  plugins: [react({ exclude: [SOLID, /\/node_modules\//] }), solid({ include: [SOLID, SOLID_LIBS] }), tailwindcss()],
  resolve: {
    // «@/components/ui/button» — как в shadcn
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@modules': fileURLToPath(new URL('../modules', import.meta.url)),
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
