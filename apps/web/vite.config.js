import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import http from 'node:http'
import tailwindcss from '@tailwindcss/vite'
import { existsSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

const resolvePkg = (pkg) => {
  const local = fileURLToPath(new URL(`./node_modules/${pkg}`, import.meta.url))
  return existsSync(local) ? local : fileURLToPath(new URL(`../../node_modules/${pkg}`, import.meta.url))
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        shareWorker: fileURLToPath(new URL('./share-worker.html', import.meta.url)),
      },
    },
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'react': resolvePkg('react'),
      'react-dom': resolvePkg('react-dom'),
    },
  },
  server: {
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        ws: true,
        xfwd: false,
        // SSE through the proxy hangs when http-proxy reuses a keep-alive
        // socket whose upstream side the backend already closed. Fresh
        // connection per request removes the race.
        agent: new http.Agent({ keepAlive: false }),
        configure: (proxy) => {
          proxy.on('error', (err) => {
            console.error('[proxy]', err.message)
          })
        },
      },
    },
  },
// trigger restart
})
