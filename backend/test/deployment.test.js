import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../../', import.meta.url)

test('Vercel forwards API requests to Render before applying the SPA fallback', async () => {
  const config = JSON.parse(await readFile(new URL('vercel.json', root), 'utf8'))
  assert.deepEqual(config.rewrites.map(rule => rule.source), ['/api/:path*', '/(.*)'])
  assert.equal(
    config.rewrites[0].destination,
    'https://university-technology-festival-p26-api.onrender.com/api/:path*',
  )
  assert.equal(config.rewrites[1].destination, '/index.html')
  assert.equal(config.outputDirectory, 'public')
})

test('Render blueprint starts the API with production-secure cookies and a health check', async () => {
  const config = await readFile(new URL('render.yaml', root), 'utf8')
  assert.match(config, /name: university-technology-festival-p26-api/)
  assert.match(config, /buildCommand: npm ci --omit=dev/)
  assert.match(config, /startCommand: npm start/)
  assert.match(config, /healthCheckPath: \/api\/health/)
  assert.match(config, /key: NODE_ENV\s+value: production/)
  assert.match(config, /key: COOKIE_SECURE\s+value: "true"/)
  assert.match(config, /key: MONGODB_URI\s+sync: false/)
  assert.match(config, /key: JWT_SECRET\s+sync: false/)
})
