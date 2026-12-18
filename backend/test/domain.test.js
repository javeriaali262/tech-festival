import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assertCompetitionLimit, canAccessEvent, catalogEvents, eventState,
  hasRole, parsePakistanDate, parsePakistanDateTime, validateEventInput, windowsOverlap,
} from '../src/domain.js'

const firstDate = parsePakistanDate('2027-01-15')

function event(code, opening, closing, extra = {}) {
  return {
    code, title:code, description:'Description', format:'Workshop', fee:100, capacity:10,
    opening:new Date(opening), closing:new Date(closing), published:true, ...extra,
  }
}

test('Pakistan timestamps parse at minute precision and reject invalid precision', () => {
  assert.equal(parsePakistanDateTime('2027-01-08T10:15').toISOString(), '2027-01-08T05:15:00.000Z')
  assert.throws(() => parsePakistanDateTime('2027-01-08T10:15:30'), /minute precision/)
  assert.throws(() => parsePakistanDateTime('2027-02-30T10:15'), /invalid/)
})

test('festival event windows must open before closing and close before first-date midnight', () => {
  const valid = validateEventInput({
    code:'WEB1', title:' Web workshop ', description:' Details ', format:'Workshop',
    capacity:'22', fee:'0', opening:'2027-01-14T22:00', closing:'2027-01-14T23:59',
  }, firstDate)
  assert.equal(valid.title, 'Web workshop')
  assert.equal(valid.capacity, 22)
  assert.throws(() => validateEventInput({
    code:'LATE1', title:'Late', description:'Details', format:'Workshop', capacity:1, fee:0,
    opening:'2027-01-14T23:00', closing:'2027-01-15T00:00',
  }, firstDate), /strictly before/)
  assert.throws(() => validateEventInput({
    code:'BAD1', title:'Bad', description:'Details', format:'Workshop', capacity:1, fee:0,
    opening:'2027-01-14T14:00', closing:'2027-01-14T13:00',
  }, firstDate), /Opening must precede/)
})

test('capacity and fee reject empty, null, non-numeric and fractional values', () => {
  const base = {
    code:'VALID1', title:'Valid event', description:'Details', format:'Workshop',
    capacity:10, fee:100, opening:'2027-01-14T22:00', closing:'2027-01-14T23:00',
  }
  for (const field of ['capacity', 'fee']) {
    for (const value of ['', null, 'not-a-number', '1.5']) {
      assert.throws(() => validateEventInput({ ...base, [field]:value }, firstDate), /whole number/)
    }
  }
  assert.equal(validateEventInput({ ...base, capacity:'22', fee:'0' }, firstDate).capacity, 22)
  assert.equal(validateEventInput({ ...base, capacity:'22', fee:'0' }, firstDate).fee, 0)
})

test('states use exact opening and closing boundaries from stored clock', () => {
  const item = event('BOUNDARY', '2027-01-08T10:00:00Z', '2027-01-08T11:00:00Z')
  assert.equal(eventState(item, '2027-01-08T09:59:00Z'), 'Upcoming')
  assert.equal(eventState(item, '2027-01-08T10:00:00Z'), 'Open')
  assert.equal(eventState(item, '2027-01-08T10:59:00Z'), 'Open')
  assert.equal(eventState(item, '2027-01-08T11:00:00Z'), 'Closed')
})

test('competition sweep allows separated pairwise overlaps but rejects three concurrent windows', () => {
  const a = event('A', '2027-01-08T01:00:00Z', '2027-01-08T03:00:00Z', { format:'Competition' })
  const b = event('B', '2027-01-08T05:00:00Z', '2027-01-08T07:00:00Z', { format:'Competition' })
  const c = event('C', '2027-01-08T02:00:00Z', '2027-01-08T06:00:00Z', { format:'Competition' })
  assert.doesNotThrow(() => assertCompetitionLimit(c, [a, b]))

  const overlappingA = event('OA', '2027-01-08T01:00:00Z', '2027-01-08T04:00:00Z', { format:'Competition' })
  const overlappingB = event('OB', '2027-01-08T02:00:00Z', '2027-01-08T05:00:00Z', { format:'Competition' })
  const overlappingC = event('OC', '2027-01-08T03:00:00Z', '2027-01-08T06:00:00Z', { format:'Competition' })
  assert.throws(() => assertCompetitionLimit(overlappingC, [overlappingA, overlappingB]), /At most two/)
})

test('competition windows touching at endpoints do not overlap', () => {
  const a = event('A', '2027-01-08T01:00:00Z', '2027-01-08T03:00:00Z', { format:'Competition' })
  const b = event('B', '2027-01-08T03:00:00Z', '2027-01-08T05:00:00Z', { format:'Competition' })
  const c = event('C', '2027-01-08T05:00:00Z', '2027-01-08T07:00:00Z', { format:'Competition' })
  assert.equal(windowsOverlap(a, b), false)
  assert.doesNotThrow(() => assertCompetitionLimit(b, [a, c]))
  assert.doesNotThrow(() => assertCompetitionLimit({ ...b, format:'Workshop' }, [a, c]))
})

test('draft visibility and event management are role and ownership restricted', () => {
  const draft = event('DRAFT', '2027-01-08T08:00:00Z', '2027-01-08T09:00:00Z', { published:false, organizer:'owner-id' })
  assert.equal(canAccessEvent(null, draft), false)
  assert.equal(canAccessEvent({ role:'Participant', id:'owner-id' }, draft), false)
  assert.equal(canAccessEvent({ role:'Organizer', id:'owner-id' }, draft), true)
  assert.equal(canAccessEvent({ role:'Organizer', id:'other-id' }, draft), false)
  assert.equal(canAccessEvent({ role:'Admin', id:'admin-id' }, draft), true)
  assert.equal(canAccessEvent(null, { ...draft, published:true }), true)
  assert.equal(hasRole({ role:'Organizer' }, ['Organizer']), true)
  assert.equal(hasRole({ role:'Judge' }, ['Organizer','Admin']), false)
  assert.equal(hasRole(null, ['Admin']), false)
})

test('catalog filtering, state order, tie breaks and six-result pagination are exact', () => {
  const clock = '2027-01-08T10:00:00Z'
  const events = [
    event('A', '2027-01-08T08:00:00Z', '2027-01-08T12:00:00Z', { format:'Workshop', fee:10 }),
    event('Z', '2027-01-07T08:00:00Z', '2027-01-08T11:00:00Z', { format:'Competition', fee:30 }),
    event('B', '2027-01-08T11:00:00Z', '2027-01-08T13:00:00Z', { format:'Competition', fee:10 }),
    ...Array.from({ length:7 }, (_,i) => event(`P${i}`, '2027-01-08T12:00:00Z', `2027-01-09T0${i}:00:00Z`, { fee:100+i })),
    event('HIDDEN', '2027-01-08T08:00:00Z', '2027-01-08T09:00:00Z', { published:false }),
  ]
  const ordered = catalogEvents(events, { clock })
  assert.equal(ordered.total, 10)
  assert.deepEqual(ordered.events.slice(0,3).map(e => e.code), ['Z','A','B'])
  const searched = catalogEvents(events, { clock, search:'  a  ', format:'Workshop' })
  assert.deepEqual(searched.events.map(e => e.code), ['A'])
  const feeOrdered = catalogEvents(events, { clock, sort:'fee-asc' })
  assert.deepEqual(feeOrdered.events.slice(0,3).map(e => e.code), ['B','A','Z'])
  const pageTwo = catalogEvents(events, { clock, sort:'closing-asc', page:2, limit:6 })
  assert.equal(pageTwo.page, 2)
  assert.equal(pageTwo.events.length, 4)
  assert.equal(pageTwo.total, 10)
})
