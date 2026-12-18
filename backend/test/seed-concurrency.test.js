import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import mongoose from 'mongoose'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import { seed } from '../scripts/seed.js'
import {
  Entry, Event, Festival, Invitation, Notice, RegistrationSerialization, Team, User,
} from '../src/models.js'
import { eventState } from '../src/domain.js'
import { registerEntry, withdrawEntry } from '../src/registrationService.js'
import {
  createTeam, inviteToTeam, respondToInvitation,
} from '../src/teamService.js'

const models = [Entry, Event, Festival, Invitation, Notice, RegistrationSerialization, Team, User]
const testPasswordHash = 'test-hash-not-a-login-credential'
const storedClock = new Date('2027-01-07T04:00:00.000Z')
let replicaSet
let testUri
let testDbPath
let organizer

before(async () => {
  const testDbRoot = process.env.MONGOMS_TEST_DB_DIR || tmpdir()
  await mkdir(testDbRoot, { recursive: true })
  testDbPath = await mkdtemp(join(testDbRoot, 'tech-festival-mongo-'))
  replicaSet = await MongoMemoryReplSet.create({
    instanceOpts: [{ dbPath: testDbPath }],
    replSet: { count: 1 },
  })
  testUri = replicaSet.getUri('stage67_isolated')
  await mongoose.connect(testUri)
  await Promise.all(models.map(model => model.syncIndexes()))
})

beforeEach(async () => {
  if (mongoose.connection.readyState !== 1) await mongoose.connect(testUri)
  await Promise.all(models.map(model => model.deleteMany({})))
  organizer = await User.create({
    name: 'Test Organizer',
    email: 'organizer@isolated.test',
    passwordHash: testPasswordHash,
    role: 'Organizer',
  })
})

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect()
  await replicaSet?.stop()
  if (testDbPath) await rm(testDbPath, { recursive: true, force: true })
})

function participant(email, division = 'A') {
  return User.create({
    name: email,
    email,
    passwordHash: testPasswordHash,
    role: 'Participant',
    division,
  })
}

function makeEvent(code, capacity = 1, {
  opening = new Date(storedClock.getTime() - 60_000),
  closing = new Date(storedClock.getTime() + 60_000),
  format = 'Workshop',
} = {}) {
  return Event.create({
    code,
    title: `Event ${code}`,
    description: 'Isolated transaction test event',
    format,
    capacity,
    fee: 100,
    opening,
    closing,
    published: true,
    organizer: organizer._id,
  })
}

async function setupFestival() {
  return Festival.create({
    _id: 'festival',
    title: 'Isolated Test Festival',
    firstDate: new Date('2027-01-14T19:00:00.000Z'),
    clock: storedClock,
    datesLocked: true,
  })
}

test('seed uses environment credentials and is idempotent on an isolated replica set', async () => {
  await User.deleteOne({ _id: organizer._id })
  const testPassword = `seed-${'x'.repeat(12)}`
  const env = {
    MONGODB_URI: testUri,
    ADMIN_EMAIL: 'admin@isolated.test',
    ADMIN_PASSWORD: testPassword,
    ORGANIZER_ONE_EMAIL: 'organizer-one@isolated.test',
    ORGANIZER_ONE_PASSWORD: testPassword,
    ORGANIZER_TWO_EMAIL: 'organizer-two@isolated.test',
    ORGANIZER_TWO_PASSWORD: testPassword,
    PARTICIPANT_A_EMAIL: 'participant-a@isolated.test',
    PARTICIPANT_A_PASSWORD: testPassword,
    PARTICIPANT_B_EMAIL: 'participant-b@isolated.test',
    PARTICIPANT_B_PASSWORD: testPassword,
    PARTICIPANT_C_EMAIL: 'participant-c@isolated.test',
    PARTICIPANT_C_PASSWORD: testPassword,
  }
  await seed(env)
  await seed(env)
  if (mongoose.connection.readyState !== 1) await mongoose.connect(testUri)

  assert.equal(await User.countDocuments({}), 6)
  assert.equal(await Event.countDocuments({ published: true }), 7)
  const participants = await User.find({ role: 'Participant' }).sort({ division: 1 })
  assert.deepEqual(participants.map(user => user.division), ['A', 'B', 'C'])
  assert.equal(participants[0].email, env.PARTICIPANT_A_EMAIL)
  assert.equal(await Team.countDocuments({}), 0)
  assert.equal(await Entry.countDocuments({}), 0)
  const festival = await Festival.findById('festival')
  assert.ok(festival.firstDate.getTime() - festival.clock.getTime() >= 7 * 24 * 60 * 60 * 1000)
  const events = await Event.find({ published: true })
  const openWorkshops = events.filter(event =>
    event.format === 'Workshop' && eventState(event, festival.clock) === 'Open')
  const openCompetitions = events.filter(event =>
    event.format === 'Competition' && eventState(event, festival.clock) === 'Open')
  assert.ok(openWorkshops.some(event => event.capacity > 0))
  assert.ok(openCompetitions.some(event => event.capacity > 0))
})

test('parallel requests for the last place confirm exactly one entry and queue the other', async () => {
  await setupFestival()
  const [first, second] = await Promise.all([
    participant('first@isolated.test'),
    participant('second@isolated.test'),
  ])
  const event = await makeEvent('LAST1')

  const results = await Promise.all([
    registerEntry({ code: event.code, actor: first }),
    registerEntry({ code: event.code, actor: second }),
  ])
  const entries = await Entry.find({ event: event._id })
  assert.equal(results.filter(result => result.entry.status === 'Confirmed').length, 1)
  assert.equal(results.filter(result => result.entry.status === 'Waiting').length, 1)
  assert.equal(entries.filter(entry => entry.status === 'Confirmed').length, 1)
  assert.equal(entries.filter(entry => entry.status === 'Waiting').length, 1)
  assert.equal(await Notice.countDocuments({ eventCode: event.code }), 2)
})

test('parallel duplicate submissions return one active entry and create one notice', async () => {
  await setupFestival()
  const actor = await participant('duplicate@isolated.test')
  const event = await makeEvent('DUP1')

  const results = await Promise.all([
    registerEntry({ code: event.code, actor }),
    registerEntry({ code: event.code, actor }),
  ])
  assert.equal(new Set(results.map(result => String(result.entry._id))).size, 1)
  assert.equal(results.filter(result => result.duplicate).length, 1)
  assert.equal(await Entry.countDocuments({ event: event._id, status: { $in: ['Confirmed', 'Waiting'] } }), 1)
  assert.equal(await Notice.countDocuments({ eventCode: event.code, recipient: actor._id }), 1)
})

test('parallel entries cannot exceed four confirmed entries for one participant', async () => {
  await setupFestival()
  const actor = await participant('allowance@isolated.test')
  const historicalEvents = await Promise.all(Array.from({ length: 3 }, (_, index) =>
    makeEvent(`OLD${index + 1}`, 1, {
      opening: new Date(storedClock.getTime() - 120_000),
      closing: new Date(storedClock.getTime() - 60_000),
    })))
  await Entry.create(historicalEvents.map((event, index) => ({
    event: event._id,
    type: 'individual',
    entrant: actor._id,
    rosterSnapshot: [{ participant: actor._id, name: actor.name, role: 'Entrant' }],
    divisionSnapshot: actor.division,
    submittedAt: new Date(storedClock.getTime() - (30_000 + index)),
    submitSeq: index + 1,
    confirmedAt: new Date(storedClock.getTime() - 60_000),
    status: 'Confirmed',
  })))
  await RegistrationSerialization.create({ _id: 'registration', sequence: 3 })
  const [firstEvent, secondEvent] = await Promise.all([
    makeEvent('ALLOW1'),
    makeEvent('ALLOW2'),
  ])

  const results = await Promise.allSettled([
    registerEntry({ code: firstEvent.code, actor }),
    registerEntry({ code: secondEvent.code, actor }),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const rejected = results.find(result => result.status === 'rejected')
  assert.equal(rejected.reason.status, 409)
  assert.match(rejected.reason.message, /four-entry limit/)
  assert.equal(await Entry.countDocuments({
    'rosterSnapshot.participant': actor._id,
    status: 'Confirmed',
  }), 4)
  assert.equal(await Entry.countDocuments({
    event: { $in: [firstEvent._id, secondEvent._id] },
  }), 1)
})

test('team form, invitations, entry, owner withdrawal, promotion, and notices work transactionally', async () => {
  await setupFestival()
  const competition = await makeEvent('FLOW1', 1, { format: 'Competition' })
  const [captainA, memberA1, memberA2, extraInvitee, captainB, memberB1, memberB2] =
    await Promise.all([
      participant('captain-a@isolated.test'),
      participant('member-a1@isolated.test'),
      participant('member-a2@isolated.test'),
      participant('extra@isolated.test'),
      participant('captain-b@isolated.test'),
      participant('member-b1@isolated.test'),
      participant('member-b2@isolated.test'),
    ])

  const firstTeam = await createTeam({ code: competition.code, actor: captainA, name: 'First Team' })
  const firstInvitations = await Promise.all([memberA1, memberA2, extraInvitee].map(member =>
    inviteToTeam({ teamId: firstTeam.team._id, actor: captainA, email: member.email })))
  await Promise.all(firstInvitations.slice(0, 2).map(result =>
    respondToInvitation({ invitationId: result.invitation._id, actor: [memberA1, memberA2].find(
      member => String(member._id) === String(result.invitation.recipient),
    ), outcome: 'Accepted' })))

  const firstEntry = await registerEntry({
    code: competition.code,
    actor: captainA,
    teamId: firstTeam.team._id,
  })
  assert.equal(firstEntry.entry.status, 'Confirmed')
  assert.equal((await Invitation.findById(firstInvitations[2].invitation._id)).outcome, 'Expired')
  assert.equal((await Team.findById(firstTeam.team._id)).locked, true)

  const secondTeam = await createTeam({ code: competition.code, actor: captainB, name: 'Second Team' })
  const secondInvitations = await Promise.all([memberB1, memberB2].map(member =>
    inviteToTeam({ teamId: secondTeam.team._id, actor: captainB, email: member.email })))
  await Promise.all(secondInvitations.map(result =>
    respondToInvitation({ invitationId: result.invitation._id, actor: [memberB1, memberB2].find(
      member => String(member._id) === String(result.invitation.recipient),
    ), outcome: 'Accepted' })))
  const waitingEntry = await registerEntry({
    code: competition.code,
    actor: captainB,
    teamId: secondTeam.team._id,
  })
  assert.equal(waitingEntry.entry.status, 'Waiting')

  const withdrawn = await withdrawEntry({
    id: String(firstEntry.entry._id),
    actor: organizer,
    reason: 'Release the confirmed place for settlement.',
  })
  assert.equal(withdrawn.changed, true)
  const settledFirst = await Entry.findById(firstEntry.entry._id)
  const settledWaiting = await Entry.findById(waitingEntry.entry._id)
  assert.equal(settledFirst.status, 'Withdrawn')
  assert.equal(settledWaiting.status, 'Confirmed')
  assert.equal(settledWaiting.confirmedAt.getTime(), storedClock.getTime())
  assert.equal((await Team.findById(firstTeam.team._id)).locked, false)
  assert.equal((await Team.findById(secondTeam.team._id)).locked, true)
  assert.equal(await Notice.countDocuments({ entry: firstEntry.entry._id, action: 'Entry confirmed' }), 3)
  assert.equal(await Notice.countDocuments({ entry: firstEntry.entry._id, action: 'Entry withdrawn' }), 3)
  assert.equal(await Notice.countDocuments({ entry: waitingEntry.entry._id, action: 'Added to waiting list' }), 3)
  assert.equal(await Notice.countDocuments({ entry: waitingEntry.entry._id, action: 'Promoted from waiting list' }), 3)
})
