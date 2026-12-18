import test from 'node:test'
import assert from 'node:assert/strict'
import bcrypt from 'bcrypt'

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = 'test-only-secret-that-is-at-least-thirty-two-characters'

const [{ default: app }, { Event, Festival, User }] = await Promise.all([
  import('../src/app.js'),
  import('../src/models.js'),
])

test('login cookies expose only the matching role endpoints and sign out clears access', async () => {
  const roles = ['Participant', 'Organizer', 'Admin', 'Judge']
  const records = roles.map(role => ({
    _id: `${role.toLowerCase()}-test-id`,
    name: `${role} Test`,
    email: `${role.toLowerCase()}@example.test`,
    passwordHash: null,
    role,
    university: 'Test University',
    division: 'A',
  }))
  const password = 'test-password'
  const passwordHash = await bcrypt.hash(password, 4)
  records.forEach(record => { record.passwordHash = passwordHash })

  const originalMethods = {
    userFindOne: User.findOne,
    userFindById: User.findById,
    userAggregate: User.aggregate,
    eventFind: Event.find,
    festivalFindById: Festival.findById,
  }

  User.findOne = query => ({
    select: async () => records.find(record => record.email === query.email) || null,
  })
  User.findById = async id => records.find(record => record._id === String(id)) || null
  User.aggregate = async () => roles.map(role => ({ _id: role, count: 1 }))
  Event.find = async () => []
  Festival.findById = async () => ({
    title: 'Test Festival',
    firstDate: new Date('2027-01-15T00:00:00+05:00'),
    clock: new Date('2027-01-07T04:00:00Z'),
    datesLocked: true,
  })

  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const endpoints = {
    Participant: '/api/participant/dashboard',
    Organizer: '/api/organizer/dashboard',
    Admin: '/api/admin/dashboard',
    Judge: '/api/judge/identity',
  }

  try {
    for (const role of roles) {
      const login = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${role.toLowerCase()}@example.test`, password }),
      })
      assert.equal(login.status, 200, `${role} login`)
      const cookie = login.headers.get('set-cookie')?.split(';', 1)[0]
      assert.ok(cookie, `${role} receives an auth cookie`)
      assert.match(login.headers.get('set-cookie'), /HttpOnly/i)

      const session = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } })
      assert.equal((await session.json()).user.role, role)

      for (const [requiredRole, endpoint] of Object.entries(endpoints)) {
        const response = await fetch(`${baseUrl}${endpoint}`, { headers: { Cookie: cookie } })
        assert.equal(response.status, role === requiredRole ? 200 : 403, `${role} access to ${endpoint}`)
      }

      const logout = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Cookie: cookie },
      })
      assert.equal(logout.status, 200)
      assert.match(logout.headers.get('set-cookie'), /expires=/i)
      const deniedAfterLogout = await fetch(`${baseUrl}${endpoints[role]}`, { method: 'GET' })
      assert.equal(deniedAfterLogout.status, 401, `${role} access after signing out`)
    }
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    User.findOne = originalMethods.userFindOne
    User.findById = originalMethods.userFindById
    User.aggregate = originalMethods.userAggregate
    Event.find = originalMethods.eventFind
    Festival.findById = originalMethods.festivalFindById
  }
})
