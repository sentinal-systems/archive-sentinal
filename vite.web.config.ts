import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

/**
 * Web build — static bundle of the renderer + browser archiveApi.
 * Output: web/dist-archive-web/  (estate pattern: committed bundle,
 * VPS pulls + serves read-only; see SentinalHall web/DEPLOY.md model).
 *
 *   npm run build:web
 */
export default defineConfig({
  root: 'src/renderer',
  base: './',
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
    },
  },
  plugins: [react()],
  build: {
    outDir: resolve(__dirname, 'web/dist-archive-web'),
    emptyOutDir: true,
    sourcemap: false,
    minify: true,
    rollupOptions: {
      input: resolve(__dirname, 'src/renderer/web.html'),
    },
  },
})
