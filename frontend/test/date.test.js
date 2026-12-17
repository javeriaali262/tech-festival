import test from 'node:test'
import assert from 'node:assert/strict'
import { addCalendarDays } from '../src/date.js'

test('festival end date is two Pakistan calendar days after the first date', () => {
  assert.equal(addCalendarDays('2027-01-15', 2), '2027-01-17')
  assert.equal(addCalendarDays('2027-12-31', 1), '2028-01-01')
})
