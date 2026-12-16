import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  // Keep the embedded font subset on the same origin under the hosted CSP.
  build: { assetsInlineLimit: 0 },
  server: {
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
})
