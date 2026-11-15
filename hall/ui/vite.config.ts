import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Экран кассы собирается в ui/dist, сервер зала отдаёт его со своего порта.
// При разработке (npm run dev) запросы /api уходят на запущенный рядом сервер зала.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 800 },
  server: { port: 4781, proxy: { '/api': 'http://localhost:4780' } },
});
