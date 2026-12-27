import { defineConfig } from 'vite'
import { existsSync, readFileSync } from 'node:fs'

// `--mode https` serves over TLS with the self-signed certificate created by
// scripts/make-cert.mjs so that phones on the LAN get a secure origin
// (getUserMedia requires one). `--mode e2e` enables the development-only
// synthetic pose provider in a production build for browser smoke tests.
export default defineConfig(({ mode }) => {
  const https =
    mode === 'https' && existsSync('.cert/key.pem') && existsSync('.cert/cert.pem')
      ? { key: readFileSync('.cert/key.pem'), cert: readFileSync('.cert/cert.pem') }
      : undefined
  return {
    base: './',
    server: { https, port: 5173, strictPort: false },
    preview: { https, port: 4173 },
    define: {
      __TEST_MODE_ALLOWED__: JSON.stringify(mode !== 'production' && mode !== 'https'),
    },
    build: {
      target: 'es2022',
      sourcemap: true,
      chunkSizeWarningLimit: 1200,
    },
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
  }
})
