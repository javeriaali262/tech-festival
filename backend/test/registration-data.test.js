import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import {
  Entry, Invitation, Notice, RegistrationSerialization, Team,
} from '../src/models.js'
import { createNotices } from '../src/notices.js'
import { withRegistrationTransaction } from '../src/registrationTransactions.js'

const id = () => new mongoose.Types.ObjectId()

test('registration models enforce the required statuses and partial uniqueness indexes', () => {
  assert.deepEqual(Entry.schema.path('type').enumValues, ['individual', 'team'])
  assert.deepEqual(Entry.schema.path('status').enumValues, ['Confirmed', 'Waiting', 'Withdrawn', 'Expired'])
  assert.deepEqual(Invitation.schema.path('outcome').enumValues, ['Pending', 'Accepted', 'Declined', 'Revoked', 'Expired'])

  const entryIndex = Entry.schema.indexes().find(([keys]) =>
    keys.event === 1 && keys['rosterSnapshot.participant'] === 1)
  assert.equal(entryIndex[1].unique, true)
  assert.deepEqual(entryIndex[1].partialFilterExpression, {
    $or: [{ status: 'Confirmed' }, { status: 'Waiting' }],
  })

  const teamIndex = Team.schema.indexes().find(([keys]) =>
    keys.competitionCode === 1 && keys.acceptedMembers === 1)
  assert.equal(teamIndex[1].unique, true)

  const invitationIndex = Invitation.schema.indexes().find(([keys]) =>
    keys.team === 1 && keys.recipient === 1)
  assert.equal(invitationIndex[1].unique, true)
  assert.deepEqual(invitationIndex[1].partialFilterExpression, { outcome: 'Pending' })
})

test('team and entry snapshots retain the entrant roster at submission', async () => {
  const captain = id()
  const member = id()
  const team = new Team({
    name: 'Team One',
    competitionCode: 'COMP1',
    captain,
  })
  await team.validate()
  assert.deepEqual(team.acceptedMembers.map(String), [String(captain)])

  const entry = new Entry({
    event: id(),
    type: 'team',
    team: team._id,
    entrant: captain,
    rosterSnapshot: [
      { participant: captain, name: 'Captain', role: 'Captain' },
      { participant: member, name: 'Member', role: 'Member' },
    ],
    divisionSnapshot: 'B',
    submitSeq: 1,
    status: 'Waiting',
  })
  await entry.validate()
  assert.equal(entry.rosterSnapshot.length, 2)

  const invalidIndividual = new Entry({
    event: id(),
    type: 'individual',
    entrant: captain,
    rosterSnapshot: [{ participant: member, name: 'Other', role: 'Entrant' }],
    divisionSnapshot: 'A',
    submitSeq: 2,
    status: 'Confirmed',
  })
  await assert.rejects(invalidIndividual.validate(), /snapshot must contain its entrant/)
})

test('createNotices inserts once per unique recipient within the transaction', async () => {
  const recipient = id()
  const otherRecipient = id()
  const team = id()
  const originalInsertMany = Notice.insertMany
  const session = { inTransaction: () => true }
  let inserted
  Notice.insertMany = async (documents, options) => {
    inserted = { documents, options }
    return documents
  }

  try {
    const result = await createNotices({
      recipients: [recipient, recipient, { _id: otherRecipient }],
      eventCode: 'COMP1',
      action: 'Team updated',
      team,
      session,
    })
    assert.equal(result.length, 2)
    assert.deepEqual(inserted.documents.map(item => String(item.recipient)), [
      String(recipient), String(otherRecipient),
    ])
    assert.equal(inserted.options.session, session)
    await assert.rejects(createNotices({
      recipients: [recipient],
      eventCode: 'COMP1',
      action: 'Team updated',
      team,
    }), /inside a transaction/)
  } finally {
    Notice.insertMany = originalInsertMany
  }
})

test('each registration transaction increments the shared sequence inside its session', async () => {
  const originals = {
    updateOne: RegistrationSerialization.updateOne,
    findOneAndUpdate: RegistrationSerialization.findOneAndUpdate,
    startSession: mongoose.startSession,
  }
  const session = {
    inTransaction: () => true,
    withTransaction: async callback => {
      await callback()
      return callback()
    },
    endSession: async () => {},
  }
  const updates = []
  let sequence = 0
  RegistrationSerialization.updateOne = async () => ({ acknowledged: true })
  RegistrationSerialization.findOneAndUpdate = async (filter, update, options) => {
    updates.push({ filter, update, options })
    sequence += update.$inc.sequence
    return { sequence }
  }
  mongoose.startSession = async () => session

  try {
    const sequences = []
    const result = await withRegistrationTransaction(async ({ submitSeq }) => {
      sequences.push(submitSeq)
      return submitSeq
    })
    assert.deepEqual(sequences, [1, 2])
    assert.equal(result, 2)
    assert.equal(updates.length, 2)
    assert.ok(updates.every(update => update.options.session === session))
    assert.ok(updates.every(update => update.update.$inc.sequence === 1))
  } finally {
    RegistrationSerialization.updateOne = originals.updateOne
    RegistrationSerialization.findOneAndUpdate = originals.findOneAndUpdate
    mongoose.startSession = originals.startSession
  }
})
