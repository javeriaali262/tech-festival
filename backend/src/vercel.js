export function routeVercelApiRequest(app, req, res) {
  const url = new URL(req.url, 'http://localhost')
  const path = url.searchParams.get('__path')
  if (!path || !path.startsWith('/api/')) return res.status(400).json({ error: 'API route is invalid.' })

  url.searchParams.delete('__path')
  req.url = `${path}${url.search}`
  return app(req, res)
}
