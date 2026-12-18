import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { Entry, Event } from '../src/models.js'
import {
  getEventParticipation, getOrganizerEventRegistrations,
} from '../src/registrationService.js'

const objectId = () => new mongoose.Types.ObjectId()
const idOf = value => String(value?._id ?? value)

function query(value) {
  return {
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject) },
  }
}

function makeEntry({ event, participant, status, division = 'A', submitSeq, roster = null }) {
  return {
    _id: objectId(),
    event,
    type: 'individual',
    team: null,
    entrant: participant,
    rosterSnapshot: roster || [{ participant, name: String(participant), role: 'Entrant' }],
    divisionSnapshot: division,
    submittedAt: new Date(`2027-01-07T04:${String(submitSeq).padStart(2, '0')}:00Z`),
    submitSeq,
    confirmedAt: status === 'Confirmed' ? new Date('2027-01-07T05:00:00Z') : null,
    status,
    withdrawalReason: '',
    withdrawnBy: null,
  }
}

test('event summaries show occupancy, vacancies, queue size, and participant status', async () => {
  const eventId = objectId()
  const participant = objectId()
  const event = { _id: eventId, capacity: 3 }
  const entries = [
    makeEntry({ event: eventId, participant, status: 'Confirmed', submitSeq: 1 }),
    makeEntry({ event: eventId, participant: objectId(), status: 'Waiting', submitSeq: 2 }),
  ]
  const originalFind = Entry.find
  Entry.find = () => query(entries)
  try {
    const summaries = await getEventParticipation([event], participant)
    assert.deepEqual(summaries.get(idOf(eventId)), {
      occupancy: 1,
      vacancies: 2,
      queueSize: 1,
      myStatus: 'Confirmed',
      myEntryId: idOf(entries[0]._id),
      canWithdraw: true,
    })
    const publicSummary = await getEventParticipation([event])
    assert.equal(publicSummary.get(idOf(eventId)).myStatus, null)
  } finally {
    Entry.find = originalFind
  }
})

test('organizer registration view orders the waiting queue and identifies every allowance blocker', async () => {
  const eventId = objectId()
  const organizerId = objectId()
  const capped = objectId()
  const secondCapped = objectId()
  const free = objectId()
  const event = {
    _id: eventId,
    code: 'COMP1',
    title: 'Competition One',
    format: 'Competition',
    capacity: 2,
    fee: 100,
    closing: new Date('2027-01-08T05:00:00Z'),
    organizer: organizerId,
  }
  const confirmed = makeEntry({ event: eventId, participant: objectId(), status: 'Confirmed', submitSeq: 1 })
  const waitingB = makeEntry({
    event: eventId, participant: free, status: 'Waiting', division: 'B', submitSeq: 2,
    roster: [
      { participant: capped, name: 'Capped One', role: 'Captain' },
      { participant: secondCapped, name: 'Capped Two', role: 'Member' },
      { participant: free, name: 'Eligible Member', role: 'Member' },
    ],
  })
  const waitingA = makeEntry({ event: eventId, participant: objectId(), status: 'Waiting', division: 'A', submitSeq: 3 })
  const oldConfirmed = Array.from({ length: 4 }, (_, index) =>
    makeEntry({ event: objectId(), participant: capped, status: 'Confirmed', submitSeq: index + 10 }))
  const secondOldConfirmed = Array.from({ length: 4 }, (_, index) =>
    makeEntry({ event: objectId(), participant: secondCapped, status: 'Confirmed', submitSeq: index + 20 }))
  const allEntries = [confirmed, waitingB, waitingA, ...oldConfirmed, ...secondOldConfirmed]
  const originals = { eventFindOne: Event.findOne, entryFind: Entry.find }
  Event.findOne = filter => query(filter.code === event.code && idOf(filter.organizer) === idOf(organizerId) ? event : null)
  Entry.find = filter => query(filter.event ? allEntries.filter(entry => idOf(entry.event) === idOf(filter.event)) : allEntries.filter(entry => entry.status === filter.status))
  try {
    const view = await getOrganizerEventRegistrations('COMP1', organizerId)
    assert.deepEqual(
      view.entries.filter(entry => entry.status === 'Waiting').map(entry => entry.id),
      [waitingA, waitingB].map(entry => idOf(entry._id)),
    )
    assert.equal(view.event.occupancy, 1)
    assert.equal(view.event.vacancies, 1)
    assert.equal(view.event.queueSize, 2)
    assert.equal(view.entries.find(entry => entry.id === idOf(waitingB._id)).queuePosition, 2)
    assert.deepEqual(
      view.entries.find(entry => entry.id === idOf(waitingB._id)).blockingMembers.map(member => member.name),
      ['Capped One', 'Capped Two'],
    )
    await assert.rejects(getOrganizerEventRegistrations('COMP1', objectId()), error =>
      error.status === 404 && /Event not found/.test(error.message))
  } finally {
    Event.findOne = originals.eventFindOne
    Entry.find = originals.entryFind
  }
})
