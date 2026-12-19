import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import mongoose from 'mongoose'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import {
  Allocation, Appeal, Attendance, AuditLog, Entry, Evaluation, Event, Festival,
  Invitation, Invoice, Notice, Payment, Publication, RefundInstallment,
  RegistrationSerialization, Team, User, Venue,
} from '../src/models.js'
import { parsePakistanDate, parsePakistanDateTime } from '../src/domain.js'
import { registerEntry } from '../src/registrationService.js'
import {
  allocateEvent, assignJudges, cancelEvent, decidePayment, finalizeAttendance,
  getProgram, getResults, listPendingPayments, markAttendance, openAttendance,
  payRefundInstallment, publishResults, ruleAppeal, saveEvaluation,
  submitAppeal, submitPayment, upsertVenue,
} from '../src/task3Service.js'

const models = [Allocation, Appeal, Attendance, AuditLog, Entry, Evaluation, Event,
  Festival, Invitation, Invoice, Notice, Payment, Publication, RefundInstallment,
  RegistrationSerialization, Team, User, Venue]
let replicaSet
let testDbPath

before(async () => {
  const root = process.env.MONGOMS_TEST_DB_DIR || tmpdir()
  await mkdir(root, { recursive: true })
  testDbPath = await mkdtemp(join(root, 'task3-mongo-'))
  replicaSet = await MongoMemoryReplSet.create({ instanceOpts: [{ dbPath: testDbPath }], replSet: { count: 1 } })
  await mongoose.connect(replicaSet.getUri('task3_isolated'))
  await Promise.all(models.map(model => model.syncIndexes()))
})

after(async () => {
  await mongoose.disconnect()
  await replicaSet?.stop()
  if (testDbPath) await rm(testDbPath, { recursive: true, force: true })
})

const makeUser = (email, role, division = 'A') => User.create({
  name: email, email, passwordHash: 'test-hash', role, division,
})

test('Task 3 flow: venue, schedule, invoice, payment, attendance, judging, publish, appeal, cancel', async () => {
  const admin = await makeUser('admin@test.local', 'Admin')
  const organizer = await makeUser('org@test.local', 'Organizer')
  const captain = await makeUser('cap@test.local', 'Participant', 'A')
  const member2 = await makeUser('m2@test.local', 'Participant', 'B')
  const member3 = await makeUser('m3@test.local', 'Participant', 'C')
  const judges = []
  for (let i = 1; i <= 3; i += 1) judges.push(await makeUser(`judge${i}@test.local`, 'Judge'))
  await Festival.create({
    _id: 'festival', title: 'University Technology Festival',
    firstDate: parsePakistanDate('2027-01-15'),
    clock: parsePakistanDateTime('2027-01-07T09:00', 'clock'), datesLocked: true,
  })
  const competition = await Event.create({
    code: 'HACK1', title: 'Hackathon', description: 'Team event', format: 'Competition',
    capacity: 10, fee: 1000, opening: parsePakistanDateTime('2027-01-06T08:00', 'opening'),
    closing: parsePakistanDateTime('2027-01-08T12:00', 'closing'), published: true, organizer: organizer._id,
  })
  await Event.create({
    code: 'WORK1', title: 'Workshop', description: 'Solo', format: 'Workshop',
    capacity: 20, fee: 500, opening: parsePakistanDateTime('2027-01-06T08:00', 'opening'),
    closing: parsePakistanDateTime('2027-01-08T12:00', 'closing'), published: true, organizer: organizer._id,
  })

  await upsertVenue({ actor: admin, code: 'HALLA', name: 'Main Hall', seats: 100 })
  const scheduled = await allocateEvent({
    actor: organizer, code: 'HACK1', venueCode: 'HALLA', day: '2027-01-15',
    startMinutes: 540, endMinutes: 720, expectedVersion: 0,
  })
  assert.equal(scheduled.allocation.version, 1)
  await assert.rejects(() => allocateEvent({
    actor: organizer, code: 'WORK1', venueCode: 'HALLA', day: '2027-01-15',
    startMinutes: 600, endMinutes: 660, expectedVersion: 0,
  }), /conflicts/)
  await assert.rejects(() => allocateEvent({
    actor: organizer, code: 'HACK1', venueCode: 'HALLA', day: '2027-01-15',
    startMinutes: 780, endMinutes: 840, expectedVersion: 0,
  }), /changed since/)

  const program = await getProgram({})
  assert.equal(program.events.find(e => e.code === 'HACK1').scheduled, true)
  assert.equal(program.events.find(e => e.code === 'WORK1').scheduled, false)

  const team = await Team.create({
    name: 'Alpha', competitionCode: 'HACK1', captain: captain._id,
    acceptedMembers: [captain._id, member2._id, member3._id],
  })
  const { entry } = await registerEntry({ code: 'HACK1', actor: captain, teamId: team._id })
  assert.equal(entry.status, 'Confirmed')
  const invoice = await Invoice.findOne({ entry: entry._id })
  assert.equal(invoice.charge, 850) // 15% early discount

  const paid = await submitPayment({ actor: captain, entryId: entry._id, reference: 'REF-1' })
  assert.equal(paid.statement.balance, 850)
  const duplicatePayment = await submitPayment({ actor: captain, entryId: entry._id, reference: 'ref-1' })
  assert.equal(duplicatePayment.duplicate, true)
  await assert.rejects(() => submitPayment({ actor: captain, entryId: entry._id, reference: 'REF-OTHER' }), /already pending/)
  const [pending] = await listPendingPayments()
  await decidePayment({ actor: admin, paymentId: pending.id, decision: 'Verified' })

  await assignJudges({ actor: organizer, code: 'HACK1', judgeIds: judges.map(j => j._id) })

  // Move clock past closing for attendance.
  await Festival.updateOne({ _id: 'festival' }, { clock: parsePakistanDateTime('2027-01-09T09:00', 'clock') })
  await openAttendance({ actor: organizer, code: 'HACK1' })
  for (const member of [captain, member2, member3]) {
    await markAttendance({ actor: organizer, code: 'HACK1', entryId: entry._id, participantId: member._id, present: true })
  }
  await finalizeAttendance({ actor: organizer, code: 'HACK1' })

  for (const judge of judges) {
    await saveEvaluation({
      actor: judge, code: 'HACK1', entryId: entry._id,
      design: 80, execution: 90, impact: 70, submit: true,
    })
  }
  const published = await publishResults({ actor: organizer, code: 'HACK1' })
  assert.equal(published.version, 1)
  const results = await getResults({ code: 'HACK1', viewer: captain })
  assert.equal(results.rankings[0].total, 81) // 16 + 40.5 + 24.5

  const appeal = await submitAppeal({ actor: captain, code: 'HACK1', criterion: 'impact', grounds: 'Impact undervalued' })
  const ruled = await ruleAppeal({
    actor: admin, appealId: appeal.appealId, decision: 'Accepted',
    reason: 'Reviewed', certifiedScore: 90, reviewedVersion: 1,
  })
  assert.equal(ruled.newVersion, 2)
  const v2 = await getResults({ code: 'HACK1', version: 2, viewer: captain })
  assert.equal(v2.rankings[0].total, 88)
  const v1 = await getResults({ code: 'HACK1', version: 1, viewer: captain })
  assert.equal(v1.rankings[0].total, 81)

  // Cancellation of the workshop event with a paid entry -> full refund.
  const solo = await makeUser('solo@test.local', 'Participant')
  await Festival.updateOne({ _id: 'festival' }, { clock: parsePakistanDateTime('2027-01-07T10:00', 'clock') })
  const soloEntry = (await registerEntry({ code: 'WORK1', actor: solo })).entry
  await submitPayment({ actor: solo, entryId: soloEntry._id, reference: 'REF-2' })
  const [pending2] = await listPendingPayments()
  await decidePayment({ actor: admin, paymentId: pending2.id, decision: 'Verified' })
  await cancelEvent({ actor: admin, code: 'WORK1', reason: 'Venue unavailable' })
  const soloInvoice = await Invoice.findOne({ entry: soloEntry._id })
  assert.equal(soloInvoice.refundEntitlement, 500)
  const refund = await payRefundInstallment({
    actor: admin, entryId: soloEntry._id, amount: 500, transactionId: 'TXN-1',
  })
  assert.equal(refund.statement.refundDue, 0)
  const repeat = await payRefundInstallment({
    actor: admin, entryId: soloEntry._id, amount: 500, transactionId: 'TXN-1',
  })
  assert.equal(repeat.duplicate, true)
  assert.ok(await AuditLog.countDocuments({}) > 5)
  assert.ok(competition)
})
