import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { Entry, Event, Festival, Notice, RegistrationSerialization, Team } from '../src/models.js'
import { withdrawEntry } from '../src/registrationService.js'

const objectId = () => new mongoose.Types.ObjectId()
const clock = new Date('2027-01-07T05:00:00.000Z')

function query(value) {
  return {
    session() { return this },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject) },
  }
}

async function withWithdrawalMocks({ entry, event, team, actor }, action) {
  const originals = {
    entryFindById: Entry.findById,
    entrySave: Entry.prototype.save,
    eventFindById: Event.findById,
    eventFind: Event.find,
    festivalFindById: Festival.findById,
    teamFindById: Team.findById,
    teamSave: Team.prototype.save,
    noticeInsertMany: Notice.insertMany,
    serializationUpdateOne: RegistrationSerialization.updateOne,
    serializationFindOneAndUpdate: RegistrationSerialization.findOneAndUpdate,
    startSession: mongoose.startSession,
  }
  const notices = []
  let sequence = 0
  const session = {
    inTransaction: () => true,
    withTransaction: async callback => callback(),
    endSession: async () => {},
  }
  Entry.findById = () => query(entry)
  Entry.prototype.save = async function () { return this }
  Event.findById = () => query(event)
  Event.find = () => query([])
  Festival.findById = () => query({ clock })
  Team.findById = () => query(team)
  Team.prototype.save = async function () { return this }
  Notice.insertMany = async (documents, options) => {
    notices.push({ documents, options })
    return documents
  }
  RegistrationSerialization.updateOne = async () => ({ acknowledged: true })
  RegistrationSerialization.findOneAndUpdate = async () => ({ sequence: ++sequence })
  mongoose.startSession = async () => session

  try {
    return await action({ notices, session })
  } finally {
    Entry.findById = originals.entryFindById
    Entry.prototype.save = originals.entrySave
    Event.findById = originals.eventFindById
    Event.find = originals.eventFind
    Festival.findById = originals.festivalFindById
    Team.findById = originals.teamFindById
    Team.prototype.save = originals.teamSave
    Notice.insertMany = originals.noticeInsertMany
    RegistrationSerialization.updateOne = originals.serializationUpdateOne
    RegistrationSerialization.findOneAndUpdate = originals.serializationFindOneAndUpdate
    mongoose.startSession = originals.startSession
  }
}

function withdrawalFixture() {
  const captain = objectId()
  const teamId = objectId()
  const event = {
    _id: objectId(),
    code: 'COMP1',
    organizer: objectId(),
    closing: new Date(clock.getTime() + 60_000),
  }
  const entry = {
    _id: objectId(),
    event: event._id,
    team: teamId,
    entrant: captain,
    status: 'Confirmed',
    rosterSnapshot: [{ participant: captain }],
    withdrawalReason: '',
    withdrawnBy: null,
    save: async () => {},
  }
  const team = { _id: teamId, locked: true, save: async () => {} }
  const actor = { _id: captain, role: 'Participant' }
  return { entry, event, team, actor }
}

test('a captain withdrawal unlocks the team and repeating it sends no second notice', async () => {
  const fixture = withdrawalFixture()
  await withWithdrawalMocks(fixture, async ({ notices }) => {
    const first = await withdrawEntry({ id: String(fixture.entry._id), actor: fixture.actor })
    assert.equal(first.changed, true)
    assert.equal(fixture.entry.status, 'Withdrawn')
    assert.equal(fixture.entry.withdrawnBy, fixture.actor._id)
    assert.equal(fixture.team.locked, false)
    assert.equal(notices.length, 1)

    const repeated = await withdrawEntry({ id: String(fixture.entry._id), actor: fixture.actor })
    assert.equal(repeated.changed, false)
    assert.equal(notices.length, 1)
  })
})

test('an event owner must supply a withdrawal reason', async () => {
  const fixture = withdrawalFixture()
  const ownerId = objectId()
  fixture.event.organizer = ownerId
  const owner = { _id: ownerId, role: 'Organizer' }

  await withWithdrawalMocks(fixture, async ({ notices }) => {
    await assert.rejects(withdrawEntry({ id: String(fixture.entry._id), actor: owner }), error =>
      error.status === 400 && /must provide a withdrawal reason/.test(error.message))
    assert.equal(fixture.entry.status, 'Confirmed')
    assert.equal(notices.length, 0)
  })
})
