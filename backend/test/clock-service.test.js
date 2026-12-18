import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { Entry, Event, Invitation, Notice, Team } from '../src/models.js'
import { processClosingsBetween } from '../src/clockService.js'

const objectId = () => new mongoose.Types.ObjectId()
const idOf = value => String(value?._id ?? value)

function query(value) {
  return {
    sort() { return this },
    session() { return this },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject) },
  }
}

test('one clock jump expires every crossed competition invitation and waiting entry exactly once', async () => {
  const previousClock = new Date('2027-01-01T00:00:00.000Z')
  const nextClock = new Date('2027-01-10T00:00:00.000Z')
  const competition = {
    _id: objectId(),
    code: 'COMP1',
    format: 'Competition',
    closing: new Date('2027-01-03T00:00:00.000Z'),
  }
  const workshop = {
    _id: objectId(),
    code: 'WORK1',
    format: 'Workshop',
    closing: new Date('2027-01-05T00:00:00.000Z'),
  }
  const future = {
    _id: objectId(),
    code: 'FUTURE1',
    format: 'Competition',
    closing: new Date('2027-01-11T00:00:00.000Z'),
  }
  const teamId = objectId()
  const team = { _id: teamId, locked: true, save: async () => {} }
  const participants = [objectId(), objectId()]
  const entries = [
    {
      _id: objectId(), event: competition._id, team: teamId, status: 'Waiting',
      rosterSnapshot: participants.map(participant => ({ participant })),
      save: async () => {},
    },
    {
      _id: objectId(), event: workshop._id, team: null, status: 'Waiting',
      rosterSnapshot: [{ participant: objectId() }],
      save: async () => {},
    },
    {
      _id: objectId(), event: competition._id, team: null, status: 'Confirmed',
      rosterSnapshot: [{ participant: objectId() }],
      save: async () => {},
    },
  ]
  const invitations = [
    { competition: 'COMP1', outcome: 'Pending' },
    { competition: 'COMP1', outcome: 'Accepted' },
    { competition: 'WORK1', outcome: 'Pending' },
  ]
  const originalMethods = {
    eventFind: Event.find,
    entryFind: Entry.find,
    invitationUpdateMany: Invitation.updateMany,
    teamFindById: Team.findById,
    noticeInsertMany: Notice.insertMany,
  }
  const updates = []
  const notices = []
  const session = { inTransaction: () => true }

  Event.find = filter => query([
    competition, workshop, future,
  ].filter(event => event.closing > filter.closing.$gt && event.closing <= filter.closing.$lte))
  Entry.find = filter => query(entries.filter(entry =>
    idOf(entry.event) === idOf(filter.event) && entry.status === filter.status))
  Invitation.updateMany = async (filter, update, options) => {
    updates.push({ filter, update, options })
    let modifiedCount = 0
    for (const invitation of invitations) {
      if (invitation.competition === filter.competition && invitation.outcome === 'Pending') {
        invitation.outcome = update.$set.outcome
        invitation.resolvedAt = update.$set.resolvedAt
        modifiedCount += 1
      }
    }
    return { modifiedCount }
  }
  Team.findById = id => query(idOf(id) === idOf(team._id) ? team : null)
  Notice.insertMany = async (documents, options) => {
    notices.push({ documents, options })
    return documents
  }

  try {
    await processClosingsBetween(previousClock, nextClock, session)
    assert.equal(entries[0].status, 'Expired')
    assert.equal(entries[1].status, 'Expired')
    assert.equal(entries[2].status, 'Confirmed')
    assert.equal(team.locked, false)
    assert.equal(invitations[0].outcome, 'Expired')
    assert.equal(invitations[0].resolvedAt.getTime(), competition.closing.getTime())
    assert.equal(invitations[1].outcome, 'Accepted')
    assert.equal(invitations[2].outcome, 'Pending')
    assert.equal(notices.flatMap(batch => batch.documents).length, 3)
    assert.ok(notices.flatMap(batch => batch.documents).every(notice =>
      notice.action === 'Waiting entry expired' && notice.createdAt instanceof Date))
    assert.equal(notices[0].documents.length, 2)
    assert.equal(notices[0].documents[0].eventCode, competition.code)
    assert.equal(notices[0].documents[0].createdAt.getTime(), competition.closing.getTime())
    assert.equal(notices[0].options.session, session)

    await processClosingsBetween(previousClock, nextClock, session)
    assert.equal(notices.flatMap(batch => batch.documents).length, 3)
    assert.equal(updates.length, 2)
  } finally {
    Event.find = originalMethods.eventFind
    Entry.find = originalMethods.entryFind
    Invitation.updateMany = originalMethods.invitationUpdateMany
    Team.findById = originalMethods.teamFindById
    Notice.insertMany = originalMethods.noticeInsertMany
  }
})
