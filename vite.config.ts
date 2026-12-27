import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // Serve the same bundle at the domain root and under a Pages project path.
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'content-security-policy',
      apply: 'build',
      transformIndexHtml() {
        return [
          {
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content:
                "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' wss://0.peerjs.com wss://relay.primal.net wss://nos.lol; font-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src blob:; base-uri 'none'; form-action 'none'",
            },
            injectTo: 'head-prepend',
          },
        ]
      },
    },
  ],
  build: { license: { fileName: 'licenses.txt' } },
  worker: { format: 'es' },
  optimizeDeps: {
    include: ['utif2', 'gifenc', 'fflate', 'wasm-feature-detect'],
    exclude: ['onnxruntime-web', '@jsquash/webp', 'heifer-js', 'elheif'],
  },
})
