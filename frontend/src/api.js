export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status }
}

export async function api(url, options = {}) {
  const response = await fetch(url, {
    method: options.method || 'GET',
    credentials: 'same-origin',
    headers: options.body ? { 'Content-Type': 'application/json' } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new ApiError(data.error || `Request failed (${response.status})`, response.status)
  return data
}
