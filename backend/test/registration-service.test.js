import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import {
  Allocation, Entry, Event, Festival, Invoice, Notice, RegistrationSerialization,
} from '../src/models.js'
import { registerEntry } from '../src/registrationService.js'

const clock = new Date('2027-01-07T05:00:00.000Z')
const objectId = () => new mongoose.Types.ObjectId()

function query(value) {
  return {
    session() { return this },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject) },
  }
}

async function withRegistrationMocks({ occupancy = 0, confirmedEntries = [], existing = null }, action) {
  const originals = {
    eventFindOne: Event.findOne,
    eventFind: Event.find,
    festivalFindById: Festival.findById,
    entryFindOne: Entry.findOne,
    entryFind: Entry.find,
    entryCountDocuments: Entry.countDocuments,
    entrySave: Entry.prototype.save,
    noticeInsertMany: Notice.insertMany,
    serializationUpdateOne: RegistrationSerialization.updateOne,
    serializationFindOneAndUpdate: RegistrationSerialization.findOneAndUpdate,
    startSession: mongoose.startSession,
    allocationFindOne: Allocation.findOne,
    invoiceFindOne: Invoice.findOne,
    invoiceCreate: Invoice.create,
  }
  const actor = { _id: objectId(), name: 'Participant One', division: 'A', role: 'Participant' }
  const event = {
    _id: objectId(),
    code: 'WORK1',
    title: 'Workshop One',
    format: 'Workshop',
    capacity: 1,
    fee: 100,
    opening: new Date(clock.getTime() - 60_000),
    closing: new Date(clock.getTime() + 60_000),
    published: true,
  }
  const festival = { clock }
  const savedEntries = []
  const notices = []
  let sequence = 0
  const seededConfirmedEntries = confirmedEntries.map(entry => ({
    ...entry,
    rosterSnapshot: entry.rosterSnapshot.map(member => ({
      ...member,
      participant: member.participant === 'participant-one' ? actor._id : member.participant,
    })),
  }))
  const session = {
    inTransaction: () => true,
    withTransaction: async callback => callback(),
    endSession: async () => {},
  }

  Event.findOne = () => query(event)
  Event.find = () => query([])
  Festival.findById = () => query(festival)
  Entry.findOne = () => query(existing)
  Entry.find = () => query(seededConfirmedEntries)
  Entry.countDocuments = () => query(occupancy)
  Entry.prototype.save = async function (options) {
    await this.validate()
    savedEntries.push({ entry: this, options })
    return this
  }
  Notice.insertMany = async (documents, options) => {
    notices.push({ documents, options })
    return documents
  }
  RegistrationSerialization.updateOne = async () => ({ acknowledged: true })
  RegistrationSerialization.findOneAndUpdate = async () => ({ sequence: ++sequence })
  mongoose.startSession = async () => session
  Allocation.findOne = () => query(null)
  Invoice.findOne = () => query(null)
  Invoice.create = async docs => docs

  try {
    return await action({ actor, event, festival, savedEntries, notices, session })
  } finally {
    Event.findOne = originals.eventFindOne
    Event.find = originals.eventFind
    Festival.findById = originals.festivalFindById
    Entry.findOne = originals.entryFindOne
    Entry.find = originals.entryFind
    Entry.countDocuments = originals.entryCountDocuments
    Entry.prototype.save = originals.entrySave
    Notice.insertMany = originals.noticeInsertMany
    RegistrationSerialization.updateOne = originals.serializationUpdateOne
    RegistrationSerialization.findOneAndUpdate = originals.serializationFindOneAndUpdate
    mongoose.startSession = originals.startSession
    Allocation.findOne = originals.allocationFindOne
    Invoice.findOne = originals.invoiceFindOne
    Invoice.create = originals.invoiceCreate
  }
}

test('a Workshop entry is confirmed directly when a vacancy exists and no eligible waiter is ahead', async () => {
  await withRegistrationMocks({}, async ({ actor, festival, savedEntries, notices, session }) => {
    const result = await registerEntry({ code: 'WORK1', actor })

    assert.equal(result.duplicate, false)
    assert.equal(result.entry.status, 'Confirmed')
    assert.equal(result.entry.confirmedAt.getTime(), festival.clock.getTime())
    assert.equal(result.entry.submitSeq, 1)
    assert.equal(savedEntries.length, 1)
    assert.equal(notices.length, 1)
    assert.equal(notices[0].documents.length, 1)
    assert.equal(notices[0].options.session, session)
  })
})

test('a full Workshop event queues an applicant already at the allowance limit', async () => {
  await withRegistrationMocks({
    occupancy: 1,
    confirmedEntries: Array.from({ length: 4 }, (_, index) => ({
      status: 'Confirmed',
      rosterSnapshot: [{ participant: 'participant-one' }],
      _id: `confirmed-${index}`,
    })),
  }, async ({ actor, savedEntries }) => {
    const result = await registerEntry({ code: 'WORK1', actor })
    assert.equal(result.entry.status, 'Waiting')
    assert.equal(savedEntries.length, 1)
  })
})

test('a vacancy rejects an at-limit applicant without saving or creating a notice', async () => {
  await withRegistrationMocks({
    confirmedEntries: Array.from({ length: 4 }, (_, index) => ({
      status: 'Confirmed',
      rosterSnapshot: [{ participant: 'participant-one' }],
      _id: `confirmed-${index}`,
    })),
  }, async ({ actor, savedEntries, notices }) => {
    await assert.rejects(registerEntry({ code: 'WORK1', actor }), error =>
      error.status === 409 && /four-entry limit/.test(error.message))
    assert.equal(savedEntries.length, 0)
    assert.equal(notices.length, 0)
  })
})

test('a duplicate active submission returns the existing entry without a notice', async () => {
  const existing = { _id: objectId(), status: 'Waiting' }
  await withRegistrationMocks({ existing }, async ({ actor, savedEntries, notices }) => {
    const result = await registerEntry({ code: 'WORK1', actor })
    assert.equal(result.entry, existing)
    assert.equal(result.duplicate, true)
    assert.equal(savedEntries.length, 0)
    assert.equal(notices.length, 0)
  })
})
