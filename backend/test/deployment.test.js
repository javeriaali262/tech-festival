import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../../', import.meta.url)

test('Vercel builds the SPA and leaves API requests on the Express deployment', async () => {
  const config = JSON.parse(await readFile(new URL('vercel.json', root), 'utf8'))
  assert.equal(config.buildCommand, 'npm run build')
  assert.equal(config.outputDirectory, 'public')
  assert.deepEqual(config.rewrites, [
    { source: '/api/:path*', destination: '/api/gateway?__path=/api/:path*' },
    { source: '/:path((?!api/).*)', destination: '/index.html' },
  ])
  assert.match(await readFile(new URL('src/index.js', root), 'utf8'), /export default app/)
  assert.match(await readFile(new URL('api/gateway.js', root), 'utf8'), /routeVercelApiRequest/)
})
