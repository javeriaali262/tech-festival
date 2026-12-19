import test from 'node:test'
import assert from 'node:assert/strict'
import bcrypt from 'bcrypt'
import mongoose from 'mongoose'

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = `test-only-${'x'.repeat(40)}`

const [{ default: app }, { Entry, Event, Festival, RegistrationSerialization, User }] = await Promise.all([
  import('../src/app.js'),
  import('../src/models.js'),
])

const query = value => ({
  sort() { return this },
  session() { return this },
  populate() { return this },
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject) },
})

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
  const password = `test-${'x'.repeat(12)}`
  const passwordHash = await bcrypt.hash(password, 4)
  records.forEach(record => { record.passwordHash = passwordHash })

  const testFestival = {
    title: 'Test Festival',
    firstDate: new Date('2027-01-15T00:00:00+05:00'),
    clock: new Date('2027-01-07T04:00:00Z'),
    datesLocked: true,
    save: async () => {},
  }
  const testEvent = {
    _id: 'event-test-id',
    code: 'WEBLAB1',
    title: 'Web Lab',
    description: 'Public event details test.',
    format: 'Workshop',
    capacity: 5,
    fee: 0,
    opening: new Date('2027-01-07T04:00:00Z'),
    closing: new Date('2027-01-07T05:00:00Z'),
    published: true,
    organizer: { name: 'Test Organizer' },
  }
  const originalMethods = {
    userFindOne: User.findOne,
    userFindById: User.findById,
    userAggregate: User.aggregate,
    eventFind: Event.find,
    eventFindOne: Event.findOne,
    entryFind: Entry.find,
    festivalFindById: Festival.findById,
    festivalFindByIdAndUpdate: Festival.findByIdAndUpdate,
    serializationUpdateOne: RegistrationSerialization.updateOne,
    serializationFindOneAndUpdate: RegistrationSerialization.findOneAndUpdate,
    startSession: mongoose.startSession,
  }
  const serializationUpdates = []
  const closingQueries = []
  const festivalSaveOptions = []
  const transactionSession = {
    withTransaction: async action => action(),
    endSession: async () => {},
  }
  testFestival.save = async options => { festivalSaveOptions.push(options) }

  User.findOne = query => ({
    select: async () => records.find(record => record.email === query.email) || null,
  })
  User.findById = async id => records.find(record => record._id === String(id)) || null
  User.aggregate = async () => roles.map(role => ({ _id: role, count: 1 }))
  Event.find = filter => {
    if (filter?.closing) closingQueries.push(filter)
    return query([])
  }
  Event.findOne = () => query(testEvent)
  Entry.find = () => query([])
  Festival.findById = () => query(testFestival)
  Festival.findByIdAndUpdate = async () => testFestival
  RegistrationSerialization.updateOne = async () => ({ acknowledged: true })
  RegistrationSerialization.findOneAndUpdate = async (filter, update, options) => {
    serializationUpdates.push({ filter, update, options })
    return { sequence: serializationUpdates.length }
  }
  mongoose.startSession = async () => transactionSession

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
    const catalogResponse = await fetch(`${baseUrl}/api/events`)
    assert.equal(catalogResponse.status, 200)
    const detailsResponse = await fetch(`${baseUrl}/api/events/${testEvent.code}`)
    assert.equal(detailsResponse.status, 200)
    assert.equal((await detailsResponse.json()).event.code, testEvent.code)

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

      if (role === 'Admin') {
        const clockUpdate = async clock => fetch(`${baseUrl}/api/admin/festival/clock`, {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({ clock }),
        })
        const advanced = await clockUpdate('2027-01-07T09:30')
        assert.equal(advanced.status, 200)
        assert.equal((await advanced.json()).festival.clock, '2027-01-07T04:30:00.000Z')
        assert.equal(serializationUpdates[0].filter._id, 'registration')
        assert.equal(serializationUpdates[0].update.$inc.sequence, 1)
        assert.equal(serializationUpdates[0].options.session, transactionSession)
        assert.deepEqual(closingQueries[0].closing, {
          $gt: new Date('2027-01-07T04:00:00.000Z'),
          $lte: new Date('2027-01-07T04:30:00.000Z'),
        })
        assert.equal(festivalSaveOptions[0].session, transactionSession)

        for (const clock of ['2027-01-07T09:30', '2027-01-07T09:29']) {
          const rejected = await clockUpdate(clock)
          assert.equal(rejected.status, 400)
          assert.match((await rejected.json()).error, /later than the current stored clock/)
          assert.equal(testFestival.clock.toISOString(), '2027-01-07T04:30:00.000Z')
        }

        const save = await fetch(`${baseUrl}/api/admin/festival`, {
          method: 'PATCH',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Updated Test Festival',
            firstDate: '2027-01-15',
            clock: '2027-01-07T10:00',
          }),
        })
        assert.equal(save.status, 200)
        assert.equal((await save.json()).festival.clock, '2027-01-07T04:30:00.000Z')
        assert.equal(testFestival.clock.toISOString(), '2027-01-07T04:30:00.000Z')

        const removedEndpoint = await fetch(`${baseUrl}/api/admin/festival/advance`, {
          method: 'POST',
          headers: { Cookie: cookie },
        })
        assert.equal(removedEndpoint.status, 404)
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
    Event.findOne = originalMethods.eventFindOne
    Entry.find = originalMethods.entryFind
    Festival.findById = originalMethods.festivalFindById
    Festival.findByIdAndUpdate = originalMethods.festivalFindByIdAndUpdate
    RegistrationSerialization.updateOne = originalMethods.serializationUpdateOne
    RegistrationSerialization.findOneAndUpdate = originalMethods.serializationFindOneAndUpdate
    mongoose.startSession = originalMethods.startSession
  }
})
