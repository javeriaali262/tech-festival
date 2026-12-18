import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compareWaitingEntries, countConfirmedByParticipant, entryIsEligible,
  newEntryStatus, planWaitingPromotions,
} from '../src/registrationRules.js'

function entry(id, divisionSnapshot, submitSeq, participants, status = 'Waiting', eventId = 'event-1') {
  return {
    _id: id,
    divisionSnapshot,
    submitSeq,
    status,
    event: eventId,
    rosterSnapshot: participants.map(participant => ({ participant })),
  }
}

function event(id, code, fee, capacity = 1) {
  return { _id: id, code, fee, capacity }
}

test('waiting-list order is A, C, B, then submitSeq and ignores submission minutes', () => {
  const entries = [
    { ...entry('b-late', 'B', 1, ['p1']), submittedAt: new Date('2027-01-01T00:00:00Z') },
    { ...entry('c-old', 'C', 1, ['p2']), submittedAt: new Date('2026-01-01T00:00:00Z') },
    { ...entry('a-late', 'A', 9, ['p3']), submittedAt: new Date('2027-01-03T00:00:00Z') },
    { ...entry('a-first', 'A', 2, ['p4']), submittedAt: new Date('2027-01-04T00:00:00Z') },
  ]

  assert.deepEqual(entries.sort(compareWaitingEntries).map(item => item._id), [
    'a-first', 'a-late', 'c-old', 'b-late',
  ])
})

test('waiting claims submitted in the same minute are ordered by submitSeq', () => {
  const submittedAt = new Date('2027-01-07T04:30:00.000Z')
  const entries = [
    { ...entry('later-sequence', 'A', 9, ['p1']), submittedAt },
    { ...entry('earlier-sequence', 'A', 2, ['p2']), submittedAt },
  ]
  assert.deepEqual(entries.sort(compareWaitingEntries).map(item => item._id), [
    'earlier-sequence', 'later-sequence',
  ])
})

test('an eligible waiter gets a free place before a new applicant', () => {
  const openEvent = event('event-1', 'EV1', 100)
  const waiting = entry('waiting', 'C', 1, ['eligible'])
  const promotions = planWaitingPromotions([openEvent], [waiting], new Map())

  assert.deepEqual(promotions.map(item => item.entry._id), ['waiting'])
  assert.equal(newEntryStatus(openEvent.capacity - promotions.length, true), 'Waiting')
})

test('a full event accepts an at-limit request into its ranked waiting list', () => {
  assert.equal(newEntryStatus(0, false), 'Waiting')
})

test('a vacancy rejects an at-limit applicant without creating an entry', () => {
  assert.equal(newEntryStatus(1, false), 'Rejected')
})

test('global settlement prefers higher-fee open events and recomputes eligibility', () => {
  const highFee = event('event-high', 'HIGH', 900)
  const lowFee = event('event-low', 'LOW', 500)
  const waiting = [
    entry('high-wait', 'B', 2, ['shared'], 'Waiting', 'event-high'),
    entry('low-wait', 'A', 1, ['shared'], 'Waiting', 'event-low'),
  ]
  const counts = new Map([['shared', 3]])

  const promotions = planWaitingPromotions([lowFee, highFee], waiting, counts)

  assert.deepEqual(promotions.map(item => item.entry._id), ['high-wait'])
  assert.equal(counts.get('shared'), 3)
})

test('equal-fee settlement breaks ties by ascending event code', () => {
  const zulu = event('event-zulu', 'ZULU', 500)
  const alpha = event('event-alpha', 'ALPHA', 500)
  const waiting = [
    entry('zulu-wait', 'A', 1, ['p-zulu'], 'Waiting', 'event-zulu'),
    entry('alpha-wait', 'A', 2, ['p-alpha'], 'Waiting', 'event-alpha'),
  ]
  const promotions = planWaitingPromotions([zulu, alpha], waiting, new Map())
  assert.deepEqual(promotions.map(item => item.event.code), ['ALPHA', 'ZULU'])
})

test('a blocked claim stays queued in its original rank until it becomes eligible', () => {
  const openEvent = event('event-1', 'EV1', 100)
  const blocked = entry('blocked-first', 'A', 1, ['at-limit'])
  const eligible = entry('eligible-second', 'A', 2, ['eligible'])
  const later = entry('later-division', 'C', 3, ['later'])
  const counts = new Map([['at-limit', 4]])
  const firstSettlement = planWaitingPromotions(
    [openEvent], [blocked, eligible, later], counts,
  )

  assert.deepEqual(firstSettlement.map(item => item.entry._id), ['eligible-second'])
  assert.equal(blocked.status, 'Waiting')
  assert.equal(blocked.submitSeq, 1)

  const nextSettlement = planWaitingPromotions(
    [openEvent], [blocked, later], new Map(),
  )
  assert.deepEqual(nextSettlement.map(item => item.entry._id), ['blocked-first'])
})

test('team confirmations count for every roster member toward the four-entry limit', () => {
  const confirmed = [
    { ...entry('confirmed-one', 'A', 1, ['captain', 'member'], 'Confirmed') },
    { ...entry('confirmed-two', 'A', 2, ['member'], 'Confirmed') },
    { ...entry('confirmed-three', 'A', 3, ['member'], 'Confirmed') },
    { ...entry('confirmed-four', 'A', 4, ['member'], 'Confirmed') },
  ]
  const counts = countConfirmedByParticipant(confirmed)

  assert.equal(counts.get('captain'), 1)
  assert.equal(counts.get('member'), 4)
  assert.equal(entryIsEligible(entry('blocked', 'A', 5, ['captain', 'member']), counts), false)
})
