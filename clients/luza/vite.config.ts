import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

export default defineConfig({
  plugins: [solid()],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
  // npm run start держит данные, vite — страницы при вёрстке
  server: { port: 4801, proxy: { '/api': 'http://localhost:4800' } },
});
