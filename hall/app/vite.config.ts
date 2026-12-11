import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

// Экран кассы на Solid. Собирается в app/dist и вшивается в программу «Касса Tillo» (Tauri, src-tauri/).
// При разработке (npm run dev) запросы /api уходят на запущенный рядом сервер зала (HALL_URL, по умолчанию — 4780).
export default defineConfig({
  plugins: [solid(), tailwindcss()],
  // Программа Tauri открывает файлы из себя, поэтому пути — относительные
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
  server: { port: 4782, strictPort: true, proxy: { '/api': process.env.HALL_URL ?? 'http://localhost:4780' } },
});
