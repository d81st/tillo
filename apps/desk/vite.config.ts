import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';
import tailwindcss from '@tailwindcss/vite';

const SOLID = /\.solid\.tsx$/;
/**
 * Номер сборки экранов (учебник, глава 30): тот же лежит рядом с файлами (dist/build.txt), сервер прикладывает его
 * к каждому ответу API, и вкладка со старой сборкой узнаёт, что вышла новая. На Render — коммит, иначе — время сборки
 */
const BUILD = (process.env.RENDER_GIT_COMMIT || Date.now().toString(36)).slice(0, 12);
// Библиотеки Solid (Kobalte, TanStack Router и др.) поставляются исходниками JSX — их тоже собирает Solid
const SOLID_LIBS = /\/node_modules\/.+\.jsx$/;

export default defineConfig({
  // Экраны — Solid (учебник, глава 26): разметка живёт в файлах *.solid.tsx, остальное — обычный TypeScript
  plugins: [
    solid({ include: [SOLID, SOLID_LIBS] }),
    tailwindcss(),
    { name: 'tillo-build', generateBundle() { this.emitFile({ type: 'asset', fileName: 'build.txt', source: BUILD }); } },
  ],
  define: { __TILLO_BUILD__: JSON.stringify(BUILD) },
  resolve: {
    // «@/components/ui/button» — как в shadcn
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@modules': fileURLToPath(new URL('../../modules', import.meta.url)),
      '@catalog': fileURLToPath(new URL('../hub/src/catalog/directions.ts', import.meta.url)),
      // Формулы оценки автомобиля — один исходник на сервер и экран (docs/EXPERTISE_PLAN.md, часть В)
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
