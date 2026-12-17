import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

const frontendRoot = fileURLToPath(new URL('.', import.meta.url))
const buildOutput = fileURLToPath(new URL('../public', import.meta.url))

export default defineConfig({
  root: frontendRoot,
  plugins: [react()],
  build: {
    outDir: buildOutput,
    emptyOutDir: true,
  },
  server: {
    proxy: { '/api': 'http://localhost:3000' },
  },
})
