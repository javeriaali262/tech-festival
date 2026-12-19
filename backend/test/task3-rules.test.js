import test from 'node:test'
import assert from 'node:assert/strict'
import {
  appealWindowOpen, invoiceAmounts, rankTeams, refundForWithdrawal,
  seatsNeeded, sessionsOverlap, teamQualifies, validateSession,
} from '../src/task3Rules.js'

test('invoice discount strictly before midpoint, halves up', () => {
  const opening = new Date('2027-01-01T00:00:00Z')
  const closing = new Date('2027-01-03T00:00:00Z')
  assert.equal(invoiceAmounts({ fee: 1050, opening, closing, confirmedAt: new Date('2027-01-01T12:00:00Z') }).charge, 893)
  assert.equal(invoiceAmounts({ fee: 1050, opening, closing, confirmedAt: new Date('2027-01-02T00:00:00Z') }).charge, 1050)
})

test('venue seats: workshop capacity, competition five per team', () => {
  assert.equal(seatsNeeded({ format: 'Workshop', capacity: 20 }), 20)
  assert.equal(seatsNeeded({ format: 'Competition', capacity: 12 }), 60)
})

test('sessions half-hour 09:00-18:00 and back-to-back allowed', () => {
  const days = ['2027-01-15']
  validateSession({ day: '2027-01-15', startMinutes: 540, endMinutes: 630 }, days)
  assert.throws(() => validateSession({ day: '2027-01-15', startMinutes: 545, endMinutes: 630 }, days))
  assert.equal(sessionsOverlap(
    { day: '2027-01-15', startMinutes: 540, endMinutes: 630 },
    { day: '2027-01-15', startMinutes: 630, endMinutes: 720 }), false)
})

test('qualification needs captain and ceil 75 percent', () => {
  assert.equal(teamQualifies({ rosterSize: 5, presentIds: ['c', 'a', 'b', 'd'], captainId: 'c' }), true)
  assert.equal(teamQualifies({ rosterSize: 5, presentIds: ['c', 'a', 'b'], captainId: 'c' }), false)
  assert.equal(teamQualifies({ rosterSize: 4, presentIds: ['a', 'b', 'd'], captainId: 'c' }), false)
})

test('ranking weights and tie breaks', () => {
  const rows = rankTeams([
    { entryId: '1', submitSeq: 2, design: 80, execution: 80, impact: 80 },
    { entryId: '2', submitSeq: 1, design: 100, execution: 60, impact: 100 },
  ])
  assert.equal(rows[0].total, 82)
  assert.equal(rows[0].rank, 1)
})

test('appeal window excludes closing instant', () => {
  const published = new Date('2027-01-15T04:00:00Z')
  assert.equal(appealWindowOpen(published, new Date('2027-01-15T15:59:00Z')), true)
  assert.equal(appealWindowOpen(published, new Date('2027-01-15T16:00:00Z')), false)
})

test('refund percentages halves up', () => {
  assert.equal(refundForWithdrawal(1050, false), 840)
  assert.equal(refundForWithdrawal(1050, true), 1050)
})
