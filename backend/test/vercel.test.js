import test from 'node:test'
import assert from 'node:assert/strict'
import { routeVercelApiRequest } from '../src/vercel.js'

test('Vercel API gateway restores nested paths and keeps query parameters', () => {
  const request = { url: '/api?__path=%2Fapi%2Fauth%2Fme&search=festival&page=2' }
  let dispatchedUrl
  const app = req => { dispatchedUrl = req.url }
  routeVercelApiRequest(app, request, {})
  assert.equal(dispatchedUrl, '/api/auth/me?search=festival&page=2')
})

test('Vercel API gateway rejects missing or non-API rewrite paths', () => {
  for (const url of ['/api', '/api?__path=%2Fadmin']) {
    let status
    let body
    const response = {
      status(value) { status = value; return this },
      json(value) { body = value; return this },
    }
    routeVercelApiRequest(() => assert.fail('Invalid API path reached Express'), { url }, response)
    assert.equal(status, 400)
    assert.equal(body.error, 'API route is invalid.')
  }
})
